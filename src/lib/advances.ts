import type { AppState, EmployeeAdvance, PayrollEntry } from "./types";

/**
 * Employee advances maths (0033). PURE — same rule as treasury.ts.
 *
 * Cash repayments belong to one advance. Salary installments are recorded on
 * the payroll row (advanceDeduction) and settle the employee's advances oldest
 * first: salary-method advances before cash-method ones.
 */

/** What the employee is owed for the month before the advance installment. */
export const payrollGross = (r: PayrollEntry) => r.salary + r.bonus - r.deduction;

/** What actually leaves the treasury for this salary. */
export const payrollNet = (r: PayrollEntry) => payrollGross(r) - (r.advanceDeduction ?? 0);

export interface SalaryLine {
  payrollId: string;
  month: string;
  amount: number;
}

export interface AdvanceStatus {
  advance: EmployeeAdvance;
  cashRepaid: number;
  salaryRepaid: number;
  salaryLines: SalaryLine[];
  remaining: number;
  settled: boolean;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

const order = (a: EmployeeAdvance, b: EmployeeAdvance) =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : a.advanceNo - b.advanceNo;

export function advanceStatuses(s: Pick<AppState, "advances" | "advanceRepayments" | "payroll">): Map<string, AdvanceStatus> {
  const result = new Map<string, AdvanceStatus>();
  const cash = new Map<string, number>();
  for (const r of s.advanceRepayments) cash.set(r.advanceId, (cash.get(r.advanceId) ?? 0) + r.amount);

  const byEmployee = new Map<string, EmployeeAdvance[]>();
  for (const a of s.advances) {
    const c = cash.get(a.id) ?? 0;
    result.set(a.id, {
      advance: a, cashRepaid: c, salaryRepaid: 0, salaryLines: [],
      remaining: r2(a.amount - c), settled: false,
    });
    const list = byEmployee.get(a.employeeId) ?? [];
    list.push(a);
    byEmployee.set(a.employeeId, list);
  }

  // Salary-method advances first, each group oldest first.
  for (const list of byEmployee.values()) {
    list.sort((a, b) =>
      a.repayMethod === b.repayMethod ? order(a, b) : a.repayMethod === "salary" ? -1 : 1);
  }

  const rows = s.payroll
    .filter((p) => (p.advanceDeduction ?? 0) > 0)
    .sort((a, b) => (a.month < b.month ? -1 : a.month > b.month ? 1 : 0));
  for (const p of rows) {
    let pool = p.advanceDeduction;
    for (const a of byEmployee.get(p.employeeId) ?? []) {
      if (pool <= 0.004) break;
      const st = result.get(a.id)!;
      const take = r2(Math.min(pool, st.remaining));
      if (take <= 0) continue;
      st.salaryRepaid = r2(st.salaryRepaid + take);
      st.remaining = r2(st.remaining - take);
      st.salaryLines.push({ payrollId: p.id, month: p.month, amount: take });
      pool = r2(pool - take);
    }
  }

  for (const st of result.values()) st.settled = st.remaining <= 0.004;
  return result;
}

/** Everything the employee still owes across all advances. */
export function employeeAdvanceBalance(s: Pick<AppState, "advances" | "advanceRepayments" | "payroll">, employeeId: string): number {
  let total = 0;
  for (const st of advanceStatuses(s).values()) {
    if (st.advance.employeeId === employeeId) total += Math.max(0, st.remaining);
  }
  return r2(total);
}

/** Total owed to the business by all employees (an asset). */
export function outstandingAdvances(s: Pick<AppState, "advances" | "advanceRepayments" | "payroll">): number {
  let total = 0;
  for (const st of advanceStatuses(s).values()) total += Math.max(0, st.remaining);
  return r2(total);
}

/**
 * The installment to take from `employeeId`'s salary for `month`: for every
 * salary-method advance already started by that month, the installment or
 * whatever is left of it, whichever is smaller. That month's own payroll row
 * is ignored so re-saving a month gives the same answer. A shortfall (salary
 * too small) simply leaves the balance for the next month.
 */
export function suggestedAdvanceDeduction(
  s: Pick<AppState, "advances" | "advanceRepayments" | "payroll">,
  employeeId: string,
  month: string,
): number {
  const without = {
    ...s,
    payroll: s.payroll.filter((p) => !(p.employeeId === employeeId && p.month === month)),
  };
  let total = 0;
  for (const st of advanceStatuses(without).values()) {
    const a = st.advance;
    if (a.employeeId !== employeeId || a.repayMethod !== "salary") continue;
    if (!a.startMonth || a.startMonth > month || st.remaining <= 0) continue;
    total += Math.min(a.installment ?? 0, st.remaining);
  }
  return r2(total);
}

/** The most that may be deducted for advances this month (the whole balance). */
export function maxAdvanceDeduction(
  s: Pick<AppState, "advances" | "advanceRepayments" | "payroll">,
  employeeId: string,
  month: string,
): number {
  return employeeAdvanceBalance(
    { ...s, payroll: s.payroll.filter((p) => !(p.employeeId === employeeId && p.month === month)) },
    employeeId,
  );
}

/** Installment the form shows when the user enters a number of months. */
export const installmentFor = (amount: number, months: number) =>
  months > 0 ? Math.ceil((amount / months) * 100) / 100 : 0;

/** Months it takes to repay at a given installment. */
export const monthsFor = (amount: number, installment: number) =>
  installment > 0 ? Math.ceil(amount / installment - 1e-9) : 0;
