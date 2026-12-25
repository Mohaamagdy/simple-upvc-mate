import type { AppState, Expense, FixedObligation, Order } from "./types";
import { isOpen, jobPurchaseLines, orderCost, overheadLines } from "./finance";
import { accountBalances, buildLedger, unassigned } from "./treasury";
import { employeeAdvanceBalance, payrollNet, suggestedAdvanceDeduction } from "./advances";
import { addMonths, dueRows, isSalaryCategory, obligationCategory } from "./obligations";
import { lateParts } from "./aging";
import { quoteConfig } from "./quote";
import { expectedCost } from "./bom";
import { customerAdvanceLeft, supplierAdvanceLeft } from "./prepayments";
import { addDaysISO, cairoDay, todayISO } from "./format";

/**
 * Where the cash goes in the next 8 weeks, from what is already recorded.
 * PURE: no guess by an AI, and what is not known is said, not filled in.
 *
 *   in   the rest of each open job, on its delivery date. Money that already
 *        fell due and was not paid is listed apart and never counted; so is a
 *        job with no delivery date, or one whose date has passed.
 *   out  fixed obligations on their day, salaries on the usual pay day, what
 *        we owe suppliers (bills carry no due date, so now), the materials the
 *        open jobs still need, and the running expenses at their average.
 *
 * Nothing is counted twice: materials already on the shelf are not bought
 * again (their bill is in what we owe), an advance to a supplier or from a
 * customer lowers what is left, an advance installment lowers the salary, and
 * an expense of a kind that is a fixed obligation is not in the average.
 *
 * A job with no material cost entered has only an estimate (the customer's
 * money not spent on it yet). It is not in the weeks or the shortfall: it is
 * given on its own, and held back from what the partners can share out.
 */

export const FORECAST_WEEKS = 8;
/** Materials are bought this long before the delivery date (or now, when that is sooner). */
export const MATERIALS_LEAD_DAYS = 14;
const EPS = 0.005;
const r2 = (n: number) => Math.round(n * 100) / 100;

export type CashKind = "collect" | "obligation" | "salary" | "supplier" | "materials" | "running" | "whatIf";

export interface CashEvent {
  date: string;
  kind: CashKind;
  /** + in, − out. */
  amount: number;
  /** A name from the records; "" for the kinds that need none. */
  label: string;
  /** salary: the month it is for. */
  month?: string;
  supplierId?: string;
  orderId?: string;
}

export interface CashWeek {
  no: number;
  from: string;
  to: string;
  in: number;
  out: number;
  /** Cash at the end of the week. */
  end: number;
  /** The lowest it gets on any day of it. */
  low: number;
  events: CashEvent[];
}

export interface DueCustomer {
  customerId: string;
  name: string;
  phone: string;
  amount: number;
  /** Since the oldest part fell due. */
  days: number;
  orders: string[];
}

export interface JobNote {
  orderId: string;
  label: string;
  amount: number;
  date?: string;
}

export interface CashForecast {
  today: string;
  until: string;
  /** Active accounts without custody. */
  cash: number;
  /** With employees: not ours to pay a bill or share out until they return or spend it. */
  custody: number;
  weeks: CashWeek[];
  events: CashEvent[];
  low: { amount: number; date: string; week: number };
  shortfall: { week: number; date: string; amount: number; causes: CashEvent[] } | null;
  /** Fell due and not paid: not counted. */
  due: DueCustomer[];
  dueTotal: number;
  /** Not counted either: no delivery date, or it has passed. */
  undated: JobNote[];
  overdue: JobNote[];
  undatedTotal: number;
  /** Delivered after the 8 weeks: what comes then, and the materials bought then. */
  laterIn: number;
  laterMaterials: number;
  /** No expected material cost entered: `amount` = the customer's money not spent on it yet (0 = nothing). Not in the weeks. */
  unpriced: JobNote[];
  /** All of `unpriced`, and the lowest cash if every bit of it is spent when its materials are bought. */
  estimate: { total: number; low: number };
  /** The materials file has lines with no price: the job's cost is short by them. */
  partlyPriced: JobNote[];
  running: { perMonth: number; months: number; days: number } | null;
  /** The usual pay day, in days from the month's end (0 = its last day); guessed = no paid salary to learn from. */
  payDay: { offset: number; guessed: boolean };
  noObligations: boolean;
  noEmployees: boolean;
  /** Recorded and waiting for approval: they count once approved. */
  pendingBills: number;
  pendingIn: number;
  /** Movements with no account: the cash itself is off by them. */
  noAccount: number;
}

// ---------- pieces shared with the partners' shares ----------

export const jobName = (s: AppState, o: Order) => {
  const c = s.customers.find((x) => x.id === o.customerId)?.name.trim();
  return c ? `${c} (${o.number})` : o.number;
};

/**
 * Paid as a plain expense and never linked to its obligation: the same item and
 * the same amount in that month. Without this the rent would be due twice.
 */
export function paidUnlinked(s: AppState, o: FixedObligation, month: string, left: number): boolean {
  const cat = obligationCategory(o, s.expenseCategories);
  return s.expenses.some((e) => !e.obligationId && !e.orderId && e.date.slice(0, 7) === month && e.category === cat && Math.abs(e.amount - left) < 1);
}

/** Obligations of a month still to be paid, whichever way they were paid. */
export const unpaidObligations = (s: AppState, month: string) =>
  dueRows(s, month).filter((r) => r.left > EPS && !paidUnlinked(s, r.obligation, month, r.left));

/** Overhead that is not a fixed obligation and not a salary: what the month's average is made of. */
function runningExpenses(s: AppState): Expense[] {
  const covered = new Set(
    s.fixedObligations
      // «أخرى» is where anything goes, so it never hides the other expenses in it.
      .filter((o) => o.active && (o.kind !== "other" || (!!o.category && s.expenseCategories.includes(o.category))))
      .map((o) => obligationCategory(o, s.expenseCategories)),
  );
  return [...s.expenses.filter((e) => !e.orderId && !e.obligationId), ...overheadLines(s)].filter((e) => !isSalaryCategory(e.category) && !covered.has(e.category));
}

/** The average of the last 3 finished months, or of the days so far in a first month (two weeks at least). */
export function runningAverage(s: AppState, today: string): CashForecast["running"] {
  const rows = runningExpenses(s);
  const first = [...s.expenses, ...overheadLines(s)].map((e) => cairoDay(e.date)).sort()[0];
  if (!first) return null;
  const cur = today.slice(0, 7);
  // A month the app was not used from its start would make the average look small.
  const from = first.slice(8, 10) <= "05" ? first.slice(0, 7) : addMonths(first.slice(0, 7), 1);
  const months = [3, 2, 1].map((i) => addMonths(cur, -i)).filter((m) => m >= from);
  if (months.length) {
    const total = rows.filter((e) => months.includes(e.date.slice(0, 7))).reduce((a, e) => a + e.amount, 0);
    return { perMonth: r2(total / months.length), months: months.length, days: 0 };
  }
  const days = Math.round((Date.parse(today) - Date.parse(first)) / 86_400_000) + 1;
  if (days < 14) return null;
  const total = rows.filter((e) => cairoDay(e.date) <= today).reduce((a, e) => a + e.amount, 0);
  return { perMonth: r2((total / days) * 30), months: 0, days };
}

const lastDay = (month: string) => addDaysISO(`${addMonths(month, 1)}-01`, -1);

/** How long after (or before) the month's end salaries are usually paid: the middle of the last ones. */
function usualPayDay(s: AppState): CashForecast["payDay"] {
  const paid = s.payroll
    .filter((r) => r.paidAt)
    .map((r) => ({ month: r.month, off: Math.round((Date.parse(cairoDay(r.paidAt!)) - Date.parse(lastDay(r.month))) / 86_400_000) }))
    .filter((x) => x.off >= -27 && x.off <= 20)
    .sort((a, b) => (a.month < b.month ? 1 : -1))
    .slice(0, 30)
    .map((x) => x.off)
    .sort((a, b) => a - b);
  return paid.length ? { offset: paid[Math.floor(paid.length / 2)], guessed: false } : { offset: 0, guessed: true };
}

/**
 * What each open job still needs bought. Its own list is checked against the
 * shelf: first what is reserved for it, then what is free, the soonest delivery
 * first, so one bar on the shelf never covers two jobs.
 */
function materialsToBuy(s: AppState, jobs: Order[]) {
  const free = new Map(s.inventory.filter((i) => i.counted !== false).map((i) => [i.id, i.quantity]));
  const reserved = new Map<string, number>();
  for (const r of s.materialReservations) {
    free.set(r.itemId, (free.get(r.itemId) ?? 0) - r.reserved);
    reserved.set(`${r.orderId}|${r.itemId}`, (reserved.get(`${r.orderId}|${r.itemId}`) ?? 0) + r.reserved);
  }
  const priceOf = (id: string) => s.inventory.find((i) => i.id === id)?.purchasePrice ?? 0;
  const service = new Set(s.suppliers.filter((x) => x.kind === "service").map((x) => x.id));
  const out = new Map<string, { buy: number; known: boolean; partly: boolean }>();
  for (const o of jobs) {
    const exp = expectedCost(s, o);
    const spent =
      s.orderMaterials.filter((m) => m.orderId === o.id).reduce((a, m) => a + m.quantity * m.unitCost, 0) +
      jobPurchaseLines(s, o.id).filter((l) => !service.has(l.supplierId)).reduce((a, l) => a + l.cost, 0);
    let covered = 0;
    if (exp.fromFile) {
      for (const l of o.materialList!.lines) {
        if (!l.itemId) continue;
        let need = l.qty - s.orderMaterials.filter((m) => m.orderId === o.id && m.itemId === l.itemId).reduce((a, m) => a + m.quantity, 0);
        if (need <= 0) continue;
        const own = Math.min(need, reserved.get(`${o.id}|${l.itemId}`) ?? 0);
        need -= own;
        const shelf = Math.min(need, Math.max(0, free.get(l.itemId) ?? 0));
        if (shelf > 0) free.set(l.itemId, free.get(l.itemId)! - shelf);
        covered += (own + shelf) * priceOf(l.itemId);
      }
    } else {
      for (const r of s.materialReservations) if (r.orderId === o.id) covered += r.reserved * priceOf(r.itemId);
    }
    // What was spent before the system is part of the typed budget too.
    const left = Math.max(0, exp.total - spent - (o.openingCost ?? 0));
    out.set(o.id, { buy: r2(Math.max(0, left - covered)), known: exp.total > 0, partly: exp.unpriced + exp.missing > 0 });
  }
  return out;
}

/** Made already: nothing more to buy for it. */
const isMade = (o: Order) => o.status === "ready_for_installation" || o.status === "installing";

// ---------- the forecast ----------

export interface ExtraMove {
  amount: number;
  date: string;
  label: string;
}

export function forecast(s: AppState, extra: ExtraMove[] = [], today = todayISO()): CashForecast {
  const until = addDaysISO(today, FORECAST_WEEKS * 7 - 1);
  const bal = accountBalances(s);
  const sum = (custody: boolean) => r2(s.accounts.filter((a) => a.active && (a.kind === "custody") === custody).reduce((a, x) => a + (bal.get(x.id)?.balance ?? 0), 0));
  const cash = sum(false);
  const events: CashEvent[] = [];
  const on = (date: string) => (date < today ? today : date);
  const push = (e: CashEvent) => {
    if (Math.abs(e.amount) > EPS && e.date <= until) events.push({ ...e, amount: r2(e.amount) });
  };

  // ---- in: the open jobs, and what fell due ----
  const split = quoteConfig(s.company).defaultSplit;
  const noon = new Date(`${today}T12:00:00`);
  const credit = new Map(s.customers.map((c) => [c.id, Math.max(0, customerAdvanceLeft(s, c.id))]));
  const dueBy = new Map<string, DueCustomer>();
  const undated: JobNote[] = [];
  const overdue: JobNote[] = [];
  let laterIn = 0;
  const jobs = s.orders.filter(isOpen).sort((a, b) => ((a.expectedDate ?? "9999") < (b.expectedDate ?? "9999") ? -1 : 1));
  for (const o of [...s.orders.filter((x) => x.status === "completed"), ...jobs]) {
    let left = r2(o.total - o.paid);
    if (left <= EPS) continue;
    // Money he paid ahead that is not on a job yet pays this one first.
    const use = Math.min(left, credit.get(o.customerId) ?? 0);
    credit.set(o.customerId, (credit.get(o.customerId) ?? 0) - use);
    left = r2(left - use);
    const parts = lateParts(use > 0 ? { ...o, paid: o.paid + use } : o, split, noon);
    const late = Math.min(left, r2(parts.reduce((a, p) => a + p.amount, 0)));
    if (late > EPS) {
      const c = s.customers.find((x) => x.id === o.customerId);
      const row = dueBy.get(o.customerId) ?? { customerId: o.customerId, name: c?.name.trim() ?? "—", phone: c?.mobile ?? "", amount: 0, days: 0, orders: [] };
      row.amount = r2(row.amount + late);
      row.days = Math.max(row.days, ...parts.map((p) => p.days));
      row.orders.push(o.number);
      dueBy.set(o.customerId, row);
    }
    const rest = r2(left - late);
    if (rest <= EPS || o.status === "completed") continue;
    const note = { orderId: o.id, label: jobName(s, o), amount: rest, date: o.expectedDate ?? undefined };
    if (!o.expectedDate) undated.push(note);
    else if (o.expectedDate < today) overdue.push(note);
    else if (o.expectedDate > until) laterIn += rest;
    else push({ date: o.expectedDate, kind: "collect", amount: rest, label: note.label, orderId: o.id });
  }

  // ---- out: materials of the open jobs ----
  const buy = materialsToBuy(s, jobs.filter((o) => !isMade(o)));
  const unpriced: JobNote[] = [];
  const partlyPriced: JobNote[] = [];
  const estimates: CashEvent[] = [];
  let laterMaterials = 0;
  for (const o of jobs) {
    const m = buy.get(o.id);
    if (!m) continue;
    const label = jobName(s, o);
    const date = on(o.expectedDate ? addDaysISO(o.expectedDate, -MATERIALS_LEAD_DAYS) : today);
    if (!m.known) {
      // Nobody entered what it will cost: the part of his money not spent on it yet is not free, but it is no more than a guess.
      const amount = r2(Math.max(0, o.paid - orderCost(s, o.id).spent));
      unpriced.push({ orderId: o.id, label, amount });
      if (date <= until) estimates.push({ date, kind: "materials", amount: -amount, label, orderId: o.id });
      continue;
    }
    if (m.partly) partlyPriced.push({ orderId: o.id, label, amount: m.buy });
    if (date > until) laterMaterials += m.buy;
    else push({ date, kind: "materials", amount: -m.buy, label, orderId: o.id });
  }

  // ---- out: suppliers ----
  // All of his bills together: what was overpaid on one comes off the others.
  const owed = new Map<string, number>();
  for (const p of s.purchases) owed.set(p.supplierId, (owed.get(p.supplierId) ?? 0) + p.total - p.paid);
  for (const [supplierId, amount] of owed) {
    const left = amount - Math.max(0, supplierAdvanceLeft(s, supplierId));
    push({ date: today, kind: "supplier", amount: -Math.max(0, left), label: s.suppliers.find((x) => x.id === supplierId)?.name.trim() ?? "—", supplierId });
  }

  // ---- out: obligations and salaries, last month's leftovers included ----
  const cur = today.slice(0, 7);
  const months: string[] = [];
  for (let m = addMonths(cur, -1); m <= until.slice(0, 7); m = addMonths(m, 1)) months.push(m);
  for (const m of months) for (const r of unpaidObligations(s, m)) push({ date: on(r.dueDate), kind: "obligation", amount: -r.left, label: r.obligation.name });

  const payDay = usualPayDay(s);
  const staff = s.employees.filter((e) => e.active);
  const advanceLeft = new Map(staff.map((e) => [e.id, employeeAdvanceBalance(s, e.id)]));
  // Last month counts only once the payroll is kept here.
  for (const m of months.filter((x) => x >= cur || s.payroll.some((r) => r.month <= x))) {
    let total = 0;
    for (const e of staff) {
      const row = s.payroll.find((r) => r.employeeId === e.id && r.month === m);
      if (row) {
        if (!row.paidAt) total += Math.max(0, payrollNet(row));
        continue;
      }
      const cut = Math.max(0, Math.min(suggestedAdvanceDeduction(s, e.id, m), advanceLeft.get(e.id)!, e.baseSalary));
      advanceLeft.set(e.id, advanceLeft.get(e.id)! - cut);
      total += e.baseSalary - cut;
    }
    push({ date: on(addDaysISO(lastDay(m), payDay.offset)), kind: "salary", amount: -total, label: "", month: m });
  }

  // ---- out: the running expenses, a week at a time ----
  const running = runningAverage(s, today);
  if (running) for (let w = 0; w < FORECAST_WEEKS; w++) push({ date: addDaysISO(today, w * 7), kind: "running", amount: -(running.perMonth / 30) * 7, label: "" });

  for (const x of extra) push({ date: on(x.date), kind: "whatIf", amount: x.amount, label: x.label });

  const line = walk(cash, events, today);
  const due = [...dueBy.values()].sort((a, b) => b.amount - a.amount);
  const all = (list: JobNote[]) => list.reduce((a, x) => a + x.amount, 0);
  return {
    today,
    until,
    cash,
    custody: sum(true),
    ...line,
    due,
    dueTotal: r2(due.reduce((a, x) => a + x.amount, 0)),
    undated,
    overdue,
    undatedTotal: r2(all(undated) + all(overdue)),
    laterIn: r2(laterIn),
    laterMaterials: r2(laterMaterials),
    unpriced,
    estimate: { total: r2(all(unpriced)), low: walk(cash, [...events, ...estimates], today).low.amount },
    partlyPriced,
    running,
    payDay,
    noObligations: !s.fixedObligations.some((o) => o.active),
    noEmployees: !staff.length,
    pendingBills: r2((s.pendingPurchases ?? []).reduce((a, p) => a + p.total, 0)),
    pendingIn: r2((s.paymentRequests ?? []).filter((p) => p.status === "pending").reduce((a, p) => a + p.amount, 0)),
    noAccount: unassigned(buildLedger(s)).length,
  };
}

/** The cash day by day: on one day what goes out goes first, so a tight day is never hidden. */
export function walk(cash: number, list: CashEvent[], today: string): Pick<CashForecast, "weeks" | "events" | "low" | "shortfall"> {
  const events = [...list].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.amount - b.amount));
  const weeks: CashWeek[] = [];
  let now = cash;
  let low = { amount: cash, date: today, week: 1 };
  let first: { week: number; date: string } | null = cash < -EPS ? { week: 1, date: today } : null;
  for (let w = 0; w < FORECAST_WEEKS; w++) {
    const from = addDaysISO(today, w * 7);
    const to = addDaysISO(from, 6);
    const own = events.filter((e) => e.date >= from && e.date <= to);
    let weekLow = now;
    for (const e of own) {
      now = r2(now + e.amount);
      weekLow = Math.min(weekLow, now);
      if (now < low.amount) low = { amount: now, date: e.date, week: w + 1 };
      if (now < -EPS && !first) first = { week: w + 1, date: e.date };
    }
    weeks.push({
      no: w + 1,
      from,
      to,
      in: r2(own.reduce((a, e) => a + Math.max(0, e.amount), 0)),
      out: r2(own.reduce((a, e) => a + Math.max(0, -e.amount), 0)),
      end: now,
      low: weekLow,
      events: own,
    });
  }
  const at = first ? weeks[first.week - 1] : null;
  return {
    weeks,
    events,
    low,
    shortfall:
      first && at
        ? { ...first, amount: r2(-at.low), causes: at.events.filter((e) => e.amount < 0).sort((a, b) => a.amount - b.amount).slice(0, 3) }
        : null,
  };
}

// ---------- closing a shortfall ----------

export interface GapPlan {
  /** The deepest the cash goes below zero. */
  need: number;
  /** Who to ask first: the largest due amounts. `after` = what is still missing once he pays too. */
  collect: (DueCustomer & { after: number })[];
  /** Supplier payments that could wait, the largest first, and the day the cash can take each. */
  postpone: { supplierId: string; name: string; amount: number; to: string; week: number }[];
  /** The lowest point once these are postponed. */
  lowAfterPostpone: number;
  /** What is missing after everybody due pays and all of these wait. */
  still: number;
}

export function gapPlan(f: CashForecast): GapPlan | null {
  if (!f.shortfall) return null;
  const need = r2(-f.low.amount);
  let after = need;
  const collect = f.due.map((d) => {
    after = r2(Math.max(0, after - d.amount));
    return { ...d, after };
  });
  // Each payment moved to the first week that takes it without going under; if none does, to the one that helps most.
  let events = f.events;
  let low = f.low.amount;
  const postpone: GapPlan["postpone"] = [];
  for (const e of f.events.filter((x) => x.kind === "supplier").sort((a, b) => a.amount - b.amount)) {
    if (low >= -EPS) break;
    let best: { week: number; low: number; events: CashEvent[] } | null = null;
    for (let w = 2; w <= FORECAST_WEEKS; w++) {
      const moved = events.map((x) => (x.kind === "supplier" && x.supplierId === e.supplierId ? { ...x, date: f.weeks[w - 1].from } : x));
      const l = walk(f.cash, moved, f.today).low.amount;
      if (!best || l > best.low + EPS) best = { week: w, low: l, events: moved };
      if (l >= -EPS) break;
    }
    if (!best || best.low <= low + EPS) continue;
    postpone.push({ supplierId: e.supplierId!, name: e.label, amount: r2(-e.amount), to: f.weeks[best.week - 1].from, week: best.week });
    events = best.events;
    low = best.low;
  }
  return { need, collect, postpone, lowAfterPostpone: r2(low), still: r2(Math.max(0, -low - f.dueTotal)) };
}
