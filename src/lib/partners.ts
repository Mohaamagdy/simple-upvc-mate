import type { AppState, PartnerSetup, PartnerShare } from "./types";
import { profitAndLoss, type ProfitAndLoss } from "./finance";
import { assetObligationIds } from "./fixed-assets";
import { addMonths, liquidity } from "./obligations";
import { forecast, unpaidObligations, type CashForecast } from "./cash-forecast";
import { matchNames, norm } from "./money-bot";
import { todayISO } from "./format";

/**
 * What each partner is owed (0079). PURE.
 *
 *   his balance = what he was owed on the first day of the start month
 *               + his percent of the profit since
 *               − what he drew since
 *
 * Profit is the reports' net profit: a job counts the day it is handed over, so
 * a customer's deposit is never profit. Salaries and obligations of the months
 * so far that nobody recorded yet are taken off here, or the profit would look
 * better than it is until the month is written up. Capital a partner puts in is
 * shown apart: it is his, and it is not profit.
 */

const r2 = (n: number) => Math.round(n * 100) / 100;
const tidy = (x: string) => x.replace(/\s+/g, " ").trim();
const monthOf = (iso: string) => iso.slice(0, 7);
const curMonth = () => monthOf(todayISO());

// ---------- names ----------

/** The partners as entered in the split; empty until it is. A drawing goes to one of them and to no other spelling. */
export function splitNames(s: AppState): string[] {
  const set = s.partnerSetup?.partners.map((p) => p.name).filter(Boolean) ?? [];
  return set.length ? set : (s.partnerNames ?? []);
}

/** The names a drawing can go to: the split's, else the ones already used. */
export function partnerNames(s: AppState): string[] {
  const set = splitNames(s);
  if (set.length) return set;
  return [...new Set(s.capitalMovements.map((c) => tidy(c.partnerName)).filter(Boolean))];
}

/** Whose movement it is: his name exactly, or a spelling a partner linked to him. A look-alike is only suggested. */
export const partnerOf = (setup: Pick<PartnerSetup, "partners">, name: string): PartnerShare | null =>
  setup.partners.find((p) => [p.name, ...p.aliases].some((x) => tidy(x) === tidy(name))) ?? null;

export interface LooseName {
  name: string;
  count: number;
  out: number;
  in: number;
  /** Who it looks like; a partner decides. */
  like: string | null;
}

/** Names on the movements that belong to nobody in the split. "" = a movement with no name. */
export function looseNames(s: AppState, setup: Pick<PartnerSetup, "partners">, from = ""): LooseName[] {
  const m = new Map<string, LooseName>();
  for (const c of s.capitalMovements) {
    if (c.date < from || partnerOf(setup, c.partnerName)) continue;
    const name = tidy(c.partnerName);
    const row = m.get(name) ?? { name, count: 0, out: 0, in: 0, like: null };
    row.count++;
    row[c.direction] = r2(row[c.direction] + c.amount);
    m.set(name, row);
  }
  const named = setup.partners.filter((p) => p.name.trim());
  for (const row of m.values()) {
    if (!row.name) continue;
    const same = named.filter((p) => norm(p.name) === norm(row.name));
    const hits = same.length ? same : named.filter((p) => matchNames(row.name, [p], (x) => x.name).length || matchNames(p.name, [row], (x) => x.name).length);
    row.like = hits.length === 1 ? hits[0].id : null;
  }
  return [...m.values()].sort((a, b) => b.out + b.in - a.out - a.in);
}

// ---------- the split itself ----------

export type SetupProblem = "none" | "names" | "same" | "sum" | "shares" | "month";

/** What stops the split from being saved (and from being trusted when read). */
export function setupProblem(x: PartnerSetup): SetupProblem | null {
  if (!x.partners.length) return "none";
  if (x.partners.some((p) => !p.name.trim())) return "names";
  if (new Set(x.partners.map((p) => norm(p.name))).size !== x.partners.length) return "same";
  if (x.partners.some((p) => !(p.share > 0))) return "shares";
  if (Math.abs(x.partners.reduce((a, p) => a + p.share, 0) - 100) > 0.011) return "sum";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(x.startMonth) || x.startMonth > curMonth()) return "month";
  return null;
}

/** An amount split by percent, to the piaster: what rounding leaves goes to the last one. */
export function byShare(partners: PartnerShare[], amount: number): number[] {
  const total = partners.reduce((a, p) => a + p.share, 0) || 1;
  const parts = partners.map((p) => r2((amount * p.share) / total));
  if (parts.length) parts[parts.length - 1] = r2(parts[parts.length - 1] + r2(amount) - parts.reduce((a, x) => a + x, 0));
  return parts;
}

// ---------- profit ----------

export interface ProfitToShare {
  pl: ProfitAndLoss;
  /** The reports' net profit. */
  books: number;
  /** Of the months so far, spent or due and not recorded: taken off. */
  salaries: number;
  obligations: number;
  profit: number;
}

export function monthSpan(from: string, to = from) {
  const [y1, m1] = from.split("-").map(Number);
  const [y2, m2] = to.split("-").map(Number);
  return { start: new Date(y1, m1 - 1, 1), end: new Date(y2, m2, 0, 23, 59, 59, 999) };
}

/** Net profit of whole months, `from` to `to`. */
export function profitToShare(s: AppState, from: string, to = from): ProfitToShare {
  const pl = profitAndLoss(s, monthSpan(from, to));
  const cur = curMonth();
  const loans = assetObligationIds(s);
  let salaries = 0;
  let obligations = 0;
  for (let m = from; m <= to && m <= cur; m = addMonths(m, 1)) {
    const rows = s.payroll.filter((r) => r.month === m);
    // An older month with some salaries is written up: who has none was not here then.
    if (!rows.length || m === cur) salaries += s.employees.filter((e) => e.active && !rows.some((r) => r.employeeId === e.id)).reduce((a, e) => a + e.baseSalary, 0);
    // An installment on a machine repays a loan: it is not a cost.
    obligations += unpaidObligations(s, m).filter((r) => !loans.has(r.obligation.id)).reduce((a, r) => a + r.left, 0);
  }
  const books = r2(pl.netProfit);
  return { pl, books, salaries: r2(salaries), obligations: r2(obligations), profit: r2(books - salaries - obligations) };
}

// ---------- shares ----------

export interface PartnerRow {
  partner: PartnerShare;
  /** His part of the profit. */
  profit: number;
  drawings: number;
  /** Capital he put in: shown, never in the balance. */
  capitalIn: number;
  /** opening + profit − drawings; negative: he drew more than his share. */
  balance: number;
}

export interface PartnerShares {
  setup: PartnerSetup;
  /** The last month counted. */
  to: string;
  profit: ProfitToShare;
  rows: PartnerRow[];
  /** Movements since the start under names nobody claimed: off everybody's profit, on nobody's row. */
  loose: LooseName[];
  looseOut: number;
  /** Profit nobody took yet: every balance, less the drawings nobody claimed. */
  undistributed: number;
  /** Plain expenses that read like a partner's drawing: they lowered the profit instead. */
  asExpense: { count: number; amount: number };
}

/** The split as it stands at the end of `to` (this month: until now). Null until it is entered. */
export function partnerShares(s: AppState, to = curMonth()): PartnerShares | null {
  const setup = s.partnerSetup;
  if (!setup || setupProblem(setup) || to < setup.startMonth) return null;
  const from = `${setup.startMonth}-01`;
  const until = `${to}-31`;
  const profit = profitToShare(s, setup.startMonth, to);
  const parts = byShare(setup.partners, profit.profit);
  const moves = s.capitalMovements.filter((c) => c.date >= from && c.date <= until);
  const rows = setup.partners.map((partner, i) => {
    const own = moves.filter((c) => partnerOf(setup, c.partnerName)?.id === partner.id);
    const total = (d: "in" | "out") => r2(own.filter((c) => c.direction === d).reduce((a, c) => a + c.amount, 0));
    const drawings = total("out");
    return { partner, profit: parts[i], drawings, capitalIn: total("in"), balance: r2(partner.opening + parts[i] - drawings) };
  });
  const loose = looseNames({ ...s, capitalMovements: moves }, setup);
  const looseOut = r2(loose.reduce((a, x) => a + x.out, 0));
  const names = setup.partners.flatMap((p) => [p.name, ...p.aliases]).map((n) => ({ n }));
  const taken = s.expenses.filter((e) => {
    const text = norm(`${e.category} ${e.description}`);
    return e.date >= from && e.date <= until && !e.obligationId && !e.orderId && /(^|\s)(سحب|مسحوبات|مسحوب)(\s|$)/.test(text) && (/(شريك|شركا|شخصي)/.test(text) || matchNames(text, names, (x) => x.n).length > 0);
  });
  return {
    setup,
    to,
    profit,
    rows,
    loose,
    looseOut,
    undistributed: r2(rows.reduce((a, r) => a + r.balance, 0) - looseOut),
    asExpense: { count: taken.length, amount: r2(taken.reduce((a, e) => a + e.amount, 0)) },
  };
}

/** One month alone: its profit split, and what each partner drew in it. */
export function partnerMonth(s: AppState, month: string) {
  const setup = s.partnerSetup;
  if (!setup || setupProblem(setup)) return null;
  const profit = profitToShare(s, month);
  const parts = byShare(setup.partners, profit.profit);
  return {
    profit,
    rows: setup.partners.map((partner, i) => ({
      partner,
      profit: parts[i],
      drawings: r2(s.capitalMovements.filter((c) => c.direction === "out" && monthOf(c.date) === month && partnerOf(setup, c.partnerName)?.id === partner.id).reduce((a, c) => a + c.amount, 0)),
    })),
  };
}

// ---------- how much is safe to share out ----------

export interface SafeLimit {
  /** Null: something needed for it is missing (`blocked`). */
  amount: number | null;
  blocked: "fixed" | null;
  /** Which of the two decided. */
  by: "profit" | "cash" | null;
  undistributed: number;
  /** The lowest cash of the 8 weeks, then what is kept out of it. */
  low: CashForecast["low"];
  reserve: number;
  laterMaterials: number;
  /** Customers' money on jobs with no material cost entered: kept for their materials. */
  estimate: number;
  cashRoom: number;
  /** The amount split so that what stays owed to each follows his percent. */
  parts: { partner: PartnerShare; amount: number }[];
  forecast: CashForecast;
}

/**
 * The lower of two: the profit nobody took yet, and the lowest cash of the next
 * 8 weeks after keeping one month of fixed costs, the materials of jobs
 * delivered later still, and the estimate for the jobs nobody priced (it is not
 * in the forecast's own numbers).
 */
export function safeLimit(s: AppState, shares: PartnerShares, f = forecast(s)): SafeLimit {
  const reserve = r2(liquidity(s, f.today.slice(0, 7)).monthlyFixed);
  const cashRoom = r2(f.low.amount - reserve - f.laterMaterials - f.estimate.total);
  const base = { undistributed: shares.undistributed, low: f.low, reserve, laterMaterials: f.laterMaterials, estimate: f.estimate.total, cashRoom, forecast: f };
  // With no rent and no salaries entered nothing would be kept back: a number here would be a trap.
  if (!(reserve > 0)) return { ...base, amount: null, blocked: "fixed", by: null, parts: [] };
  const amount = r2(Math.max(0, Math.min(shares.undistributed, cashRoom)));
  return { ...base, amount, blocked: null, by: shares.undistributed <= cashRoom ? "profit" : "cash", parts: payout(shares.rows, amount) };
}

/** Who gets how much of `amount`: a partner who drew more gets less, so they end level; nobody gets more than he is owed. */
export function payout(rows: Pick<PartnerRow, "partner" | "balance">[], amount: number): SafeLimit["parts"] {
  let on = rows.filter((r) => r.balance > 0);
  const got = new Map<string, number>();
  while (amount > 0 && on.length) {
    const sum = on.reduce((a, r) => a + r.balance, 0);
    const share = on.reduce((a, r) => a + r.partner.share, 0);
    const keep = Math.max(0, sum - amount);
    const parts = on.map((r) => ({ r, x: r.balance - (keep * r.partner.share) / share }));
    if (parts.every((p) => p.x >= 0)) {
      for (const p of parts) got.set(p.r.partner.id, r2(p.x));
      break;
    }
    // He already had more than the others will after this: nothing for him now.
    on = parts.filter((p) => p.x > 0).map((p) => p.r);
  }
  return rows.map((r) => ({ partner: r.partner, amount: got.get(r.partner.id) ?? 0 }));
}
