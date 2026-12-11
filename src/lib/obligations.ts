import type { AppState, FixedObligation } from "./types";
import { isOpen } from "./finance";
import { accountBalances } from "./treasury";
import { payrollNet, suggestedAdvanceDeduction } from "./advances";
import { monthISO } from "./format";

/**
 * Fixed monthly obligations (0037) and the "can our cash cover what is due?"
 * check. Salaries are not obligations rows: they come from the employees
 * (this month's payroll row if there is one, else the base salary).
 */

export const thisMonth = () => monthISO(new Date());
export const addMonths = (month: string, n: number) => {
  const [y, m] = month.split("-").map(Number);
  return monthISO(new Date(y, m - 1 + n, 1));
};

export const isDueIn = (o: FixedObligation, month: string) =>
  o.active && o.startMonth <= month && (!o.endMonth || month <= o.endMonth);

/** What has been paid toward one obligation for one month. */
export const paidFor = (s: Pick<AppState, "expenses">, obligationId: string, month: string) =>
  s.expenses
    .filter((e) => e.obligationId === obligationId && e.obligationMonth === month)
    .reduce((a, e) => a + e.amount, 0);

export interface DueRow {
  obligation: FixedObligation;
  month: string;
  paid: number;
  left: number;
  /** YYYY-MM-DD, the due day clamped to the month's length. */
  dueDate: string;
}

export function dueDate(o: FixedObligation, month: string) {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  return `${month}-${String(Math.min(o.dueDay, last)).padStart(2, "0")}`;
}

export function dueRows(s: AppState, month: string): DueRow[] {
  return s.fixedObligations
    .filter((o) => isDueIn(o, month))
    .map((o) => {
      const paid = paidFor(s, o.id, month);
      return { obligation: o, month, paid, left: Math.max(0, o.amount - paid), dueDate: dueDate(o, month) };
    })
    .sort((a, b) => (a.dueDate < b.dueDate ? -1 : 1));
}

/** Installments left after this month (inclusive of `from`), or null when open-ended. */
export function installmentsLeft(o: FixedObligation, from = thisMonth()): number | null {
  if (!o.endMonth) return null;
  const start = from > o.startMonth ? from : o.startMonth;
  if (start > o.endMonth) return 0;
  const [y1, m1] = start.split("-").map(Number);
  const [y2, m2] = o.endMonth.split("-").map(Number);
  return (y2 - y1) * 12 + (m2 - m1) + 1;
}

/** Salaries of a month still to be paid: unpaid payroll rows, plus base salary for employees with no row yet. */
export function salariesLeft(s: AppState, month: string) {
  let total = 0;
  for (const e of s.employees.filter((x) => x.active)) {
    const row = s.payroll.find((r) => r.employeeId === e.id && r.month === month);
    if (row) {
      if (!row.paidAt) total += Math.max(0, payrollNet(row));
    } else {
      total += Math.max(0, e.baseSalary - suggestedAdvanceDeduction(s, e.id, month));
    }
  }
  return total;
}

export const baseSalaries = (s: AppState) =>
  s.employees.filter((e) => e.active).reduce((a, e) => a + e.baseSalary, 0);

export interface Liquidity {
  month: string;
  cash: number;
  obligationsLeft: number;
  obligationRows: { name: string; left: number; dueDate: string }[];
  salariesLeft: number;
  payables: number;
  needed: number;
  /** cash − needed: negative is a shortfall. */
  gap: number;
  /** Fixed cost of one month: obligations + base salaries. */
  monthlyFixed: number;
  /** How many months of fixed cost the cash covers. */
  monthsCovered: number;
  nextMonth: string;
  nextFixed: number;
  /** Still to collect on open jobs (not dated: when it comes is not known). */
  toCollect: number;
}

export function liquidity(s: AppState, month = thisMonth()): Liquidity {
  const bal = accountBalances(s);
  const cash = s.accounts.filter((a) => a.active).reduce((a, x) => a + (bal.get(x.id)?.balance ?? 0), 0);
  const rows = dueRows(s, month).filter((r) => r.left > 0.005);
  const obligationsLeft = rows.reduce((a, r) => a + r.left, 0);
  const sal = salariesLeft(s, month);
  const payables = s.purchases.reduce((a, p) => a + Math.max(0, p.total - p.paid), 0);
  const needed = obligationsLeft + sal + payables;
  const next = addMonths(month, 1);
  const fixedOf = (m: string) => s.fixedObligations.filter((o) => isDueIn(o, m)).reduce((a, o) => a + o.amount, 0) + baseSalaries(s);
  const monthlyFixed = fixedOf(month);
  return {
    month,
    cash,
    obligationsLeft,
    obligationRows: rows.map((r) => ({ name: r.obligation.name, left: r.left, dueDate: r.dueDate })),
    salariesLeft: sal,
    payables,
    needed,
    gap: cash - needed,
    monthlyFixed,
    monthsCovered: monthlyFixed > 0 ? Math.max(0, cash) / monthlyFixed : 0,
    nextMonth: next,
    nextFixed: fixedOf(next),
    toCollect: s.orders.filter(isOpen).reduce((a, o) => a + Math.max(0, o.total - o.paid), 0),
  };
}

/** The expense category an obligation is paid under. */
export function obligationCategory(o: FixedObligation, cats: string[]) {
  if (o.category && cats.includes(o.category)) return o.category;
  const want = o.kind === "rent" ? /ايجار|إيجار/ : o.kind === "installment" ? /قسط|اقساط|أقساط/ : o.kind === "subscription" ? /اشتراك/ : null;
  return (want && cats.find((c) => want.test(c))) || cats.find((c) => /أخرى|اخرى/.test(c)) || cats[0] || "";
}
