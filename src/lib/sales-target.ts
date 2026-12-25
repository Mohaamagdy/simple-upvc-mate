import type { AppState, Order, SalesTarget } from "./types";
import { earnedAt, isEarned, isOpen, isSold, orderCost } from "./finance";
import { assetLoan, assetObligationIds, depreciationIn } from "./fixed-assets";
import { addMonths, isDueIn } from "./obligations";
import { runningAverage } from "./cash-forecast";
import { monthSpan, profitToShare } from "./partners";
import { addDaysISO, cairoDay, todayISO } from "./format";

/**
 * The quarter's target (0080). PURE.
 *
 *   sales needed = (fixed costs of the 3 months + day-to-day expenses + the
 *                   profit wanted − other income of the quarter)
 *                  ÷ the share of a sale left after its materials
 *
 * Fixed costs are the obligations and the salaries. What we owe suppliers and
 * materials are in the share, not here; an installment that pays for a machine
 * in the assets repays a loan, so its interest and the machine's depreciation
 * are here instead, as in the reports.
 *
 * Profit counts on delivery, so what was sold and what was delivered are two
 * separate follow-ups against the same figure.
 */

const r2 = (n: number) => Math.round(n * 100) / 100;
const EPS = 0.005;

/** The first quarter a target can be set for. */
export const FIRST_QUARTER = "2027-Q1";
/** Delivered jobs with their cost recorded before the measured share replaces the typed one. */
export const ENOUGH_JOBS = 5;
/** Contracts signed before an average metre price or contract value is trusted. */
export const ENOUGH_CONTRACTS = 3;
/** How far back the share and the averages look. */
const LOOK_BACK = 6;

// ---------- quarters ----------

export const quarterOf = (iso: string) => `${iso.slice(0, 4)}-Q${Math.floor((Number(iso.slice(5, 7)) - 1) / 3) + 1}`;
export const quarterMonths = (q: string): [string, string, string] => {
  const first = `${q.slice(0, 4)}-${String((Number(q.slice(6)) - 1) * 3 + 1).padStart(2, "0")}`;
  return [first, addMonths(first, 1), addMonths(first, 2)];
};
export const addQuarters = (q: string, n: number) => quarterOf(`${addMonths(quarterMonths(q)[0], n * 3)}-01`);
/** The quarter to open on: this one, or the first there is. */
export const defaultQuarter = (today = todayISO()) => (quarterOf(today) < FIRST_QUARTER ? FIRST_QUARTER : quarterOf(today));

const spanOf = (q: string) => {
  const m = quarterMonths(q);
  return { start: `${m[0]}-01`, end: addDaysISO(`${addMonths(m[2], 1)}-01`, -1) };
};
const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

/** The day a contract was signed: its first approval, which can fall after the quotation's own date. */
export const soldOn = (o: Order) => {
  const at = o.statusHistory.filter((h) => h.status === "approved").map((h) => cairoDay(h.at)).sort()[0];
  return at || cairoDay(o.date);
};
export const deliveredOn = (o: Order) => cairoDay(earnedAt(o));

// ---------- the share left after materials ----------

export interface Margin {
  /** Percent used (null: nothing typed and not enough recorded). */
  used: number | null;
  source: "measured" | "typed" | null;
  typed: number | null;
  /** Of the delivered jobs with their cost recorded, whatever their number (null: none). */
  measured: number | null;
  /** Those jobs. */
  jobs: number;
  /** Delivered with no material cost, or with less than half of what was expected: not in the measure. */
  leftOut: number;
}

/** What delivered jobs really left, by value. A job counts only when its materials are recorded. */
export function marginOf(s: AppState, typed: number | null, until = todayISO()): Margin {
  const from = `${addMonths(until.slice(0, 7), -LOOK_BACK)}${until.slice(7)}`;
  const done = s.orders.filter((o) => isEarned(o) && o.total > 0 && deliveredOn(o) >= from && deliveredOn(o) <= until);
  let revenue = 0;
  let spent = 0;
  let jobs = 0;
  for (const o of done) {
    const c = orderCost(s, o.id);
    const materials = c.spent - c.expensesCost - c.serviceCost;
    if (!(materials > EPS) || materials < c.budget / 2) continue;
    jobs++;
    revenue += o.total;
    spent += c.spent;
  }
  const measured = jobs ? r2(((revenue - spent) / revenue) * 100) : null;
  const enough = jobs >= ENOUGH_JOBS;
  return { used: enough ? measured : typed, source: enough ? "measured" : typed != null ? "typed" : null, typed, measured, jobs, leftOut: done.length - jobs };
}

// ---------- costs ----------

export interface QuarterCosts {
  obligations: number;
  salaries: number;
  /** Assets losing value, and the interest on their installments. */
  assets: number;
  /** obligations + salaries + assets. */
  fixed: number;
  /** Day-to-day expenses at their average; 0 when left out or not known yet. */
  running: number;
  runningBasis: ReturnType<typeof runningAverage>;
}

export function quarterCosts(s: AppState, q: string, withRunning: boolean, today = todayISO()): QuarterCosts {
  const months = quarterMonths(q);
  const cur = today.slice(0, 7);
  const loans = assetObligationIds(s);
  let obligations = 0;
  let salaries = 0;
  let assets = 0;
  for (const m of months) {
    obligations += s.fixedObligations.filter((o) => isDueIn(o, m) && !loans.has(o.id)).reduce((a, o) => a + o.amount, 0);
    const rows = s.payroll.filter((r) => r.month === m);
    salaries += rows.reduce((a, r) => a + r.salary + r.bonus - r.deduction, 0);
    // A finished month with its salaries written up is complete: who has none was not here then.
    if (!rows.length || m >= cur) salaries += s.employees.filter((e) => e.active && !rows.some((r) => r.employeeId === e.id)).reduce((a, e) => a + e.baseSalary, 0);
    for (const a of s.fixedAssets ?? []) {
      assets += depreciationIn(a, monthSpan(m));
      const loan = assetLoan(s, a);
      const o = loan && s.fixedObligations.find((x) => x.id === a.obligationId);
      if (o && loan.totalInstallments && isDueIn(o, m)) assets += (o.amount * loan.totalInterest) / loan.totalInstallments;
    }
  }
  // A quarter that ended keeps its own three months, whenever it is looked at.
  const after = `${addMonths(months[2], 1)}-01`;
  const runningBasis = runningAverage(s, today < after ? today : after);
  return {
    obligations: r2(obligations),
    salaries: r2(salaries),
    assets: r2(assets),
    fixed: r2(obligations + salaries + assets),
    running: withRunning && runningBasis ? r2(runningBasis.perMonth * 3) : 0,
    runningBasis,
  };
}

// ---------- averages ----------

export interface Averages {
  /** Contracts signed in the last 6 months. */
  contracts: number;
  perContract: number | null;
  /** Of those with an area. */
  withArea: number;
  perM2: number | null;
  /** One contract is a third or more of all of them: the average without it. */
  big: { total: number; without: number } | null;
}

export function averagesOf(s: AppState, until = todayISO()): Averages {
  const from = `${addMonths(until.slice(0, 7), -LOOK_BACK)}${until.slice(7)}`;
  const list = s.orders.filter((o) => isSold(o) && o.total > 0 && soldOn(o) >= from && soldOn(o) <= until);
  const total = list.reduce((a, o) => a + o.total, 0);
  const sized = list.filter((o) => (o.totalArea ?? 0) > 0);
  const top = Math.max(0, ...list.map((o) => o.total));
  return {
    contracts: list.length,
    perContract: list.length >= ENOUGH_CONTRACTS ? r2(total / list.length) : null,
    withArea: sized.length,
    perM2: sized.length >= ENOUGH_CONTRACTS ? r2(sized.reduce((a, o) => a + o.total, 0) / sized.reduce((a, o) => a + (o.totalArea ?? 0), 0)) : null,
    big: list.length > ENOUGH_CONTRACTS && top >= total / 3 ? { total: top, without: r2((total - top) / (list.length - 1)) } : null,
  };
}

// ---------- follow-up ----------

export type Phase = "before" | "running" | "over";

export interface Pace {
  target: number;
  done: number;
  left: number;
  /** What should be done by now for an even pace over the quarter. */
  due: number;
  /** done − due: negative is behind. */
  ahead: number;
  /** To sell a month from here to reach it; null when reached, over, or under a month is left. */
  monthly: number | null;
}

export function phaseOf(q: string, today = todayISO()): Phase {
  const { start, end } = spanOf(q);
  return today < start ? "before" : today > end ? "over" : "running";
}

export function paceOf(q: string, target: number, done: number, today = todayISO()): Pace {
  const { start, end } = spanOf(q);
  const all = daysBetween(start, end) + 1;
  const gone = Math.min(all, Math.max(0, daysBetween(start, today) + 1));
  const due = r2((target * gone) / all);
  const left = r2(Math.max(0, target - done));
  const rest = all - gone;
  return { target, done: r2(done), left, due, ahead: r2(done - due), monthly: left > 0 && rest >= 30 ? r2((left / rest) * 30) : null };
}

export interface Track extends Pace {
  area: number;
  contracts: number;
}

const inQuarter = (day: string, q: string) => quarterOf(day) === q;
const sumOf = (list: Order[]) => ({ value: r2(list.reduce((a, o) => a + o.total, 0)), area: r2(list.reduce((a, o) => a + (o.totalArea ?? 0), 0)), contracts: list.length });

/** Contracts signed in the quarter, as they stand now (a cancelled one is out). */
export const soldIn = (s: Pick<AppState, "orders">, q: string) => s.orders.filter((o) => isSold(o) && inQuarter(soldOn(o), q));

// ---------- the whole answer ----------

export interface PersonTrack extends Pace {
  id: string;
  name: string;
}

export interface TargetPlan {
  quarter: string;
  phase: Phase;
  profit: number;
  costs: QuarterCosts;
  /** Scrap, windows made for others…: recorded in the quarter, lowers what the contracts must bring. */
  otherIncome: number;
  margin: Margin;
  /** What the contracts must leave after their materials. */
  toEarn: number;
  /** Null: no share to divide by, or materials cost as much as the sale. */
  need: number | null;
  noNeed: "margin" | "loss" | "costs" | null;
  averages: Averages;
  monthly: { sales: number; m2: number | null; contracts: number | null; contractsWithoutBig: number | null } | null;
  sold: Track | null;
  delivered: Track | null;
  /** Signed and not delivered yet, whenever it was signed. */
  backlog: { value: number; contracts: number };
  /** The quarter's profit so far as the partners' split counts it; null before it starts. */
  earned: number | null;
  /** Delivered in the quarter with no cost recorded: that profit is too high by it. */
  costless: number;
  people: PersonTrack[];
  peopleTotal: number;
  /** Signed for customers of nobody with a target. */
  restSold: number;
}

export function targetPlan(s: AppState, t: Omit<SalesTarget, "people"> & { people?: SalesTarget["people"] }, today = todayISO()): TargetPlan {
  const q = t.quarter;
  const { end } = spanOf(q);
  const months = quarterMonths(q);
  const until = today < end ? today : end;
  const phase = phaseOf(q, today);
  const costs = quarterCosts(s, q, t.withRunning, today);
  const otherIncome = r2((s.otherIncome ?? []).filter((x) => inQuarter(cairoDay(x.date), q)).reduce((a, x) => a + x.amount, 0));
  const margin = marginOf(s, t.margin, until);
  const toEarn = r2(Math.max(0, costs.fixed + costs.running + t.profit - otherIncome));
  // With no rent and no salaries entered the target would look easy: a number here would be a trap.
  const noNeed = !(costs.fixed > 0) ? "costs" : margin.used == null ? "margin" : margin.used <= 0 ? "loss" : null;
  const need = noNeed ? null : r2(toEarn / (margin.used! / 100));
  const averages = averagesOf(s, until);
  const up = (n: number) => Math.ceil(r2(n) - EPS);
  const perMonth = need == null ? 0 : need / 3;

  const sold = soldIn(s, q);
  const done = s.orders.filter((o) => isEarned(o) && inQuarter(deliveredOn(o), q));
  const track = (list: Order[]): Track | null => {
    if (need == null) return null;
    const x = sumOf(list);
    return { ...paceOf(q, need, x.value, today), area: x.area, contracts: x.contracts };
  };
  const open = s.orders.filter(isOpen);

  const ownerOf = new Map(s.customers.map((c) => [c.id, c.assignedTo ?? null]));
  const by = (id: string) => sold.filter((o) => ownerOf.get(o.customerId) === id).reduce((a, o) => a + o.total, 0);
  const people = (t.people ?? []).filter((p) => p.amount > 0).map((p) => ({ id: p.id, name: s.users.find((u) => u.id === p.id)?.name ?? "", ...paceOf(q, p.amount, by(p.id), today) }));

  return {
    quarter: q,
    phase,
    profit: t.profit,
    costs,
    otherIncome,
    margin,
    toEarn,
    need,
    noNeed,
    averages,
    monthly:
      need == null
        ? null
        : {
            sales: r2(perMonth),
            m2: averages.perM2 ? up(perMonth / averages.perM2) : null,
            contracts: averages.perContract ? up(perMonth / averages.perContract) : null,
            contractsWithoutBig: averages.perContract && averages.big ? up(perMonth / averages.big.without) : null,
          },
    sold: track(sold),
    delivered: track(done),
    backlog: { value: sumOf(open).value, contracts: open.length },
    earned: phase === "before" ? null : profitToShare(s, months[0], phase === "over" ? months[2] : today.slice(0, 7)).profit,
    costless: done.filter((o) => !(orderCost(s, o.id).spent > EPS)).length,
    people,
    peopleTotal: r2(people.reduce((a, p) => a + p.target, 0)),
    restSold: r2(sold.reduce((a, o) => a + o.total, 0) - people.reduce((a, p) => a + p.done, 0)),
  };
}

/** What stops a target from being saved. */
export type TargetProblem = "profit" | "margin" | "people";
export function targetProblem(x: SalesTarget): TargetProblem | null {
  if (!Number.isFinite(x.profit) || x.profit < 0) return "profit";
  if (x.margin != null && !(x.margin > 0 && x.margin < 100)) return "margin";
  if (x.people.some((p) => !(p.amount >= 0))) return "people";
  return null;
}

/** An amount in equal parts, to the pound; what rounding leaves goes to the last one. */
export function evenly(amount: number, n: number): number[] {
  if (n <= 0) return [];
  const part = Math.round(amount / n);
  return Array.from({ length: n }, (_, i) => (i < n - 1 ? part : Math.round(amount) - part * (n - 1)));
}

// ---------- a salesperson's own ----------

/** This quarter's own target, else the next one there is. The database gives him nobody else's. */
export function myTarget(s: Pick<AppState, "myTargets" | "orders">, today = todayISO()): (Pace & { quarter: string; phase: Phase; contracts: number }) | null {
  const cur = quarterOf(today);
  const row = (s.myTargets ?? []).filter((x) => x.quarter >= cur && x.amount > 0).sort((a, b) => (a.quarter < b.quarter ? -1 : 1))[0];
  if (!row) return null;
  // Every order he can read belongs to his own customers.
  const mine = sumOf(soldIn(s, row.quarter));
  return { quarter: row.quarter, phase: phaseOf(row.quarter, today), contracts: mine.contracts, ...paceOf(row.quarter, row.amount, mine.value, today) };
}
