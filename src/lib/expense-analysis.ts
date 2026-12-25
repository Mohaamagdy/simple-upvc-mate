import type { AppState, Expense, Order } from "./types";
import { earnedAt, isEarned, isOpen, orderCost, overheadLines } from "./finance";
import { expensesByCategory } from "./expense-report";
import { operatingRate, type OperatingRate } from "./operating-cost";
import { addMonths, dueRows } from "./obligations";
import { madeForOthers } from "./production";
import { jobName } from "./cash-forecast";
import { monthSpan, profitToShare } from "./partners";
import { norm } from "./money-bot";
import { cairoDay, todayISO } from "./format";

/**
 * Two questions about a month, from what is recorded: which expenses rose
 * against the 3 months before (and which look recorded twice), and whether the
 * month covers its cost. PURE.
 */

const r2 = (n: number) => Math.round(n * 100) / 100;
const DAY = 86_400_000;

/** A rise worth a look: a fifth more than usual, and not a few pounds. */
export const RISE = 0.2;
const RISE_MIN = 200;

export interface CategoryChange {
  category: string;
  now: number;
  avg: number;
  diff: number;
  /** Null: not seen in the months before. */
  pct: number | null;
  up: boolean;
}

export interface ExpenseAnalysis {
  month: string;
  /** This month is not over: every month is compared up to this day. */
  day: number | null;
  total: number;
  avgTotal: number;
  /** The months compared with, oldest first (0 to 3: only months the app was in use). */
  months: string[];
  rows: CategoryChange[];
  /** Pairs that look like one expense entered twice. */
  twice: { a: Expense; b: Expense; why: "same" | "obligation" }[];
  /** Overhead (not charged to a job) ÷ m² handed over that month. */
  overhead: number;
  area: number;
  perM2: number | null;
  /** The same over the months compared with. */
  avgPerM2: number | null;
}

const inMonth = (iso: string, m: string) => cairoDay(iso).slice(0, 7) === m;

/** m² handed over in a month, windows made for others included: they used the same rent. */
export const deliveredIn = (s: AppState, month: string) => {
  const jobs = s.orders.filter((o) => isEarned(o) && inMonth(earnedAt(o), month));
  return { area: r2(jobs.reduce((a, o) => a + (o.totalArea ?? 0), 0)), others: madeForOthers(s, (d) => d.startsWith(month)).area, jobs };
};

export function analyseExpenses(s: AppState, month: string, today = todayISO()): ExpenseAnalysis {
  const day = month === today.slice(0, 7) ? Number(today.slice(8, 10)) : null;
  const spanOf = (m: string) => {
    const { start, end } = monthSpan(m);
    const cut = day ? new Date(start.getFullYear(), start.getMonth(), day, 23, 59, 59, 999) : end;
    return { start, end: cut < end ? cut : end };
  };
  const first = [...s.expenses, ...overheadLines(s)].map((e) => cairoDay(e.date)).sort()[0] ?? "";
  // A month the app was not used from its start is not a month to compare with.
  const from = !first ? "9999-12" : first.slice(8, 10) <= "05" ? first.slice(0, 7) : addMonths(first.slice(0, 7), 1);
  const months = [3, 2, 1].map((i) => addMonths(month, -i)).filter((m) => m >= from);
  const now = expensesByCategory(s, spanOf(month));
  const before = months.map((m) => expensesByCategory(s, spanOf(m)));
  const avgOf = (c: string) => (months.length ? before.reduce((a, b) => a + (b.rows.find((r) => r.category === c)?.total ?? 0), 0) / months.length : 0);
  const cats = [...new Set([now, ...before].flatMap((b) => b.rows.map((r) => r.category)))];
  const rows = cats
    .map((category): CategoryChange => {
      const n = now.rows.find((r) => r.category === category)?.total ?? 0;
      const avg = r2(avgOf(category));
      const diff = r2(n - avg);
      return { category, now: n, avg, diff, pct: avg > 0 ? diff / avg : null, up: months.length > 0 && diff >= RISE_MIN && (avg === 0 || diff / avg >= RISE) };
    })
    .sort((a, b) => Number(b.up) - Number(a.up) || (b.up ? b.diff - a.diff : b.now - a.now));

  const overheadOf = (m: string) =>
    r2([...s.expenses.filter((e) => !e.orderId), ...overheadLines(s)].filter((e) => inMonth(e.date, m)).reduce((a, e) => a + e.amount, 0));
  const areaOf = (m: string) => {
    const d = deliveredIn(s, m);
    return r2(d.area + d.others);
  };
  const overhead = overheadOf(month);
  const area = areaOf(month);
  const pastArea = months.reduce((a, m) => a + areaOf(m), 0);
  return {
    month,
    day,
    total: now.total,
    avgTotal: r2(before.reduce((a, b) => a + b.total, 0) / (months.length || 1)),
    months,
    rows,
    twice: enteredTwice(s, month),
    overhead,
    area,
    perM2: area > 0 ? r2(overhead / area) : null,
    avgPerM2: pastArea > 0 ? r2(months.reduce((a, m) => a + overheadOf(m), 0) / pastArea) : null,
  };
}

/**
 * The same item and amount, on the same job, a day apart at most, with nothing
 * written that tells them apart. A trip paid every other day at the same price
 * is a habit, not a mistake: four or more in the month are left alone. An
 * obligation paid beyond its amount for one month is shown too.
 */
export function enteredTwice(s: AppState, month: string): ExpenseAnalysis["twice"] {
  const list = s.expenses.filter((e) => inMonth(e.date, month)).sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const out: ExpenseAnalysis["twice"] = [];
  const key = (e: Expense) => `${e.category}|${e.amount}|${e.orderId ?? ""}`;
  const often = new Map<string, number>();
  for (const e of list) often.set(key(e), (often.get(key(e)) ?? 0) + 1);
  const used = new Set<string>();
  for (const [i, a] of list.entries()) {
    if (used.has(a.id)) continue;
    const b = list.slice(i + 1).find((x) => {
      if (used.has(x.id) || key(x) !== key(a)) return false;
      if (a.obligationId || x.obligationId) return false;
      const days = Math.round((Date.parse(cairoDay(x.date)) - Date.parse(cairoDay(a.date))) / DAY);
      if (days > 1) return false;
      const [p, q] = [norm(a.description ?? ""), norm(x.description ?? "")];
      return (p === q || !p || !q) && (often.get(key(a))! < 4 || (days === 0 && !!p && p === q));
    });
    if (!b) continue;
    used.add(a.id).add(b.id);
    out.push({ a, b, why: "same" });
  }
  for (const r of dueRows(s, month)) {
    if (r.paid <= r.obligation.amount + 1) continue;
    const paid = s.expenses.filter((e) => e.obligationId === r.obligation.id && e.obligationMonth === month).sort((a, b) => (a.date < b.date ? -1 : 1));
    if (paid.length > 1) out.push({ a: paid[paid.length - 2], b: paid[paid.length - 1], why: "obligation" });
  }
  return out;
}

// ---------- are we making money? ----------

export interface CheapJob {
  order: Order;
  label: string;
  pricePerM2: number;
  costPerM2: number;
  /** Its own materials were never entered: the average of delivered jobs stands for them. */
  average: boolean;
}

export interface BreakEven {
  month: string;
  op: OperatingRate;
  /** m² of our jobs handed over in the month. */
  delivered: number;
  others: number;
  need: number | null;
  left: number | null;
  /** The month's net profit so far, salaries and rent not recorded yet taken off. */
  profit: ReturnType<typeof profitToShare>;
  /** Open jobs sold under what a metre costs, the worst first. */
  cheap: CheapJob[];
  /** Open jobs with no area: can't be judged. */
  noArea: string[];
}

export function breakEven(s: AppState, month: string, today = new Date()): BreakEven {
  const op = operatingRate(s, today);
  const d = deliveredIn(s, month);
  const need = op.breakevenM2 != null ? r2(op.breakevenM2) : null;
  const cheap: CheapJob[] = [];
  const noArea: string[] = [];
  for (const o of s.orders.filter(isOpen)) {
    const area = o.totalArea ?? 0;
    if (!(area > 0)) {
      noArea.push(jobName(s, o));
      continue;
    }
    const c = orderCost(s, o.id);
    // With no budget entered, what was spent so far says nothing about the rest.
    const own = c.budget > 0 ? Math.max(c.spent, c.budget + c.expensesCost + c.serviceCost) / area : null;
    const direct = own ?? op.directPerM2;
    if (direct == null) continue;
    const costPerM2 = r2(direct + (op.rate ?? 0));
    const pricePerM2 = r2(o.total / area);
    if (pricePerM2 < costPerM2 - 0.5) cheap.push({ order: o, label: jobName(s, o), pricePerM2, costPerM2, average: own == null });
  }
  return {
    month,
    op,
    delivered: d.area,
    others: d.others,
    need,
    left: need != null ? r2(Math.max(0, need - d.area)) : null,
    profit: profitToShare(s, month),
    cheap: cheap.sort((a, b) => (b.costPerM2 - b.pricePerM2) * (b.order.totalArea ?? 0) - (a.costPerM2 - a.pricePerM2) * (a.order.totalArea ?? 0)),
    noArea,
  };
}
