import type { AppState, Order, OrderStatus } from "./types";
import { earnedAt } from "./finance";
import { quoteConfig } from "./quote";

/**
 * Receivables aging (أعمار المديونيات). A job is paid in three parts (the
 * quotation's split, 70/20/10 by default):
 *   advance     — due when the job is approved
 *   preInstall  — due when it is ready for installation
 *   final       — due when it is closed «completed»
 * Each date comes from the job's status history. Payments settle the oldest
 * part first; whatever is left of a part that fell due is late by the days
 * since its due date. Parts not reached yet are not due.
 *
 * A follow-up view: the balance sheet still counts only delivered jobs.
 */

export type Milestone = "advance" | "preInstall" | "final";

const SOLD: OrderStatus[] = ["approved", "in_production", "ready_for_installation", "installing", "completed"];
const PRE_INSTALL_REACHED: OrderStatus[] = ["ready_for_installation", "installing", "completed"];

export const AGING_BUCKETS = ["b0", "b30", "b60", "b90"] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];
export const bucketOf = (days: number): AgingBucket => (days <= 30 ? "b0" : days <= 60 ? "b30" : days <= 90 ? "b60" : "b90");

const DAY = 86_400_000;
const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const toDate = (iso: string) => new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso);

/** When the job first reached one of these statuses (null if the history doesn't say). */
function firstReached(o: Order, statuses: OrderStatus[]): string | null {
  const at = o.statusHistory
    .filter((h) => statuses.includes(h.status))
    .map((h) => h.at)
    // By the moment, not the text: stamps can carry different offsets (Z, +02:00, +03:00).
    .sort((x, y) => new Date(x).getTime() - new Date(y).getTime());
  return at[0] ?? null;
}

export interface DuePart {
  milestone: Milestone;
  amount: number;
  /** Null: not reached yet, so not due. */
  dueAt: string | null;
}

/** The job's three payments and when each fell due. */
export function paymentSchedule(o: Order, defaultSplit: [number, number, number]): DuePart[] {
  if (!SOLD.includes(o.status)) return [];
  const raw = o.quote?.split ?? o.paySplit ?? defaultSplit;
  const sum = raw.reduce((a, x) => a + (Number(x) || 0), 0);
  const split = sum > 0 ? raw.map((x) => (Number(x) || 0) / sum) : [1, 0, 0];
  const advance = Math.round(o.total * split[0] * 100) / 100;
  const preInstall = Math.round(o.total * split[1] * 100) / 100;
  const final = Math.round((o.total - advance - preInstall) * 100) / 100;

  const approvedAt = firstReached(o, SOLD) ?? o.date;
  const completed = o.status === "completed";
  const preAt = PRE_INSTALL_REACHED.includes(o.status)
    ? firstReached(o, PRE_INSTALL_REACHED) ?? (completed ? earnedAt(o) : approvedAt)
    : null;
  return [
    { milestone: "advance", amount: advance, dueAt: approvedAt },
    { milestone: "preInstall", amount: preInstall, dueAt: preAt },
    { milestone: "final", amount: final, dueAt: completed ? earnedAt(o) : null },
  ];
}

export interface LatePart {
  order: Order;
  milestone: Milestone;
  /** What is still unpaid of this part. */
  amount: number;
  dueAt: string;
  days: number;
}

/** What is due and unpaid on one job, oldest part first (payments settle the oldest first). */
export function lateParts(o: Order, defaultSplit: [number, number, number], today = new Date()): LatePart[] {
  let paid = o.paid;
  const out: LatePart[] = [];
  const t0 = dayStart(today).getTime();
  for (const part of paymentSchedule(o, defaultSplit)) {
    const covered = Math.min(paid, part.amount);
    paid -= covered;
    const left = Math.round((part.amount - covered) * 100) / 100;
    if (left <= 0.005 || !part.dueAt) continue;
    const due = dayStart(toDate(part.dueAt)).getTime();
    if (due > t0) continue; // dated in the future: not due yet
    out.push({ order: o, milestone: part.milestone, amount: left, dueAt: part.dueAt, days: Math.round((t0 - due) / DAY) });
  }
  return out;
}

/**
 * What the customer card shows. A part that fell due TODAY (the advance on a
 * job approved this morning) is due, not late: «متأخر» starts the next day.
 */
export function dueBadges(parts: LatePart[]): {
  late: { amount: number; days: number } | null;
  dueToday: { amount: number; milestones: Milestone[] } | null;
} {
  const late = parts.filter((p) => p.days >= 1);
  const today = parts.filter((p) => p.days < 1);
  const sum = (xs: LatePart[]) => Math.round(xs.reduce((a, p) => a + p.amount, 0) * 100) / 100;
  return {
    late: late.length ? { amount: sum(late), days: Math.max(...late.map((p) => p.days)) } : null,
    dueToday: today.length ? { amount: sum(today), milestones: [...new Set(today.map((p) => p.milestone))] } : null,
  };
}

export interface AgingRow {
  customerId: string;
  total: number;
  buckets: Record<AgingBucket, number>;
  /** Days since the oldest unpaid part fell due. */
  oldestDays: number;
  lastPaymentDate: string | null;
  parts: LatePart[];
}

export interface Aging {
  rows: AgingRow[];
  total: number;
  buckets: Record<AgingBucket, number>;
  /** Late more than 30 days: amount and how many customers. */
  over30: number;
  over30Customers: number;
}

const emptyBuckets = (): Record<AgingBucket, number> => ({ b0: 0, b30: 0, b60: 0, b90: 0 });

export function receivablesAging(s: AppState, today = new Date()): Aging {
  const split = quoteConfig(s.company).defaultSplit;
  const byCustomer = new Map<string, AgingRow>();
  for (const o of s.orders) {
    for (const p of lateParts(o, split, today)) {
      let row = byCustomer.get(o.customerId);
      if (!row) {
        row = { customerId: o.customerId, total: 0, buckets: emptyBuckets(), oldestDays: 0, lastPaymentDate: null, parts: [] };
        byCustomer.set(o.customerId, row);
      }
      row.total += p.amount;
      row.buckets[bucketOf(p.days)] += p.amount;
      row.oldestDays = Math.max(row.oldestDays, p.days);
      row.parts.push(p);
    }
  }
  const orderCustomer = new Map(s.orders.map((o) => [o.id, o.customerId]));
  for (const pay of s.payments) {
    const row = byCustomer.get((pay.orderId ? orderCustomer.get(pay.orderId) : pay.customerId) ?? "");
    if (row && (!row.lastPaymentDate || pay.date > row.lastPaymentDate)) row.lastPaymentDate = pay.date;
  }
  const rows = [...byCustomer.values()]
    .map((r) => ({ ...r, parts: r.parts.sort((a, b) => b.days - a.days) }))
    .sort((a, b) => b.oldestDays - a.oldestDays || b.total - a.total);
  const buckets = emptyBuckets();
  for (const r of rows) for (const k of AGING_BUCKETS) buckets[k] += r.buckets[k];
  const over30Rows = rows.filter((r) => r.total - r.buckets.b0 > 0.005);
  return {
    rows,
    total: rows.reduce((a, r) => a + r.total, 0),
    buckets,
    over30: over30Rows.reduce((a, r) => a + r.total - r.buckets.b0, 0),
    over30Customers: over30Rows.length,
  };
}
