import type { AppState, PayrollEntry } from "./types";
import { payrollSplit } from "./payroll-split";
import { productionReport } from "./production";
import { addMonths } from "./obligations";

/**
 * Payroll as a cost, split into its parts (0039): base wages, overtime,
 * lateness and other additions/deductions. The cost of a month is what the
 * P&L charges: salary + bonus − deduction (an advance repaid from salary is
 * not a cost, the advance itself already left the till).
 */
export interface PayrollTotals {
  base: number;
  overtime: number;
  otherAdd: number;
  late: number;
  otherDeduction: number;
  cost: number;
  otMin: number;
  lateMin: number;
  /** Rows whose overtime/lateness came from a saved fingerprint sheet. */
  fromAttendance: number;
  rows: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function payrollTotals(rows: PayrollEntry[]): PayrollTotals {
  const t: PayrollTotals = { base: 0, overtime: 0, otherAdd: 0, late: 0, otherDeduction: 0, cost: 0, otMin: 0, lateMin: 0, fromAttendance: 0, rows: rows.length };
  for (const r of rows) {
    const x = payrollSplit(r);
    t.base += x.base;
    t.overtime += x.overtime;
    t.otherAdd += x.otherAdd;
    t.late += x.late;
    t.otherDeduction += x.otherDeduction;
    t.cost += r.salary + r.bonus - r.deduction;
    t.otMin += x.otMin;
    t.lateMin += x.lateMin;
    if (r.fromAttendance) t.fromAttendance++;
  }
  for (const k of ["base", "overtime", "otherAdd", "late", "otherDeduction", "cost"] as const) t[k] = r2(t[k]);
  return t;
}

/** Payroll months whose first day is inside the period — the same rule as the P&L. */
export function payrollRowsIn(s: AppState, p: { start: Date; end: Date }): PayrollEntry[] {
  return s.payroll.filter((r) => {
    const monthStart = new Date(`${r.month}-01T00:00:00`);
    return monthStart >= p.start && monthStart <= p.end;
  });
}

export interface PayrollMonth extends PayrollTotals {
  month: string;
  /** m² that finished production that month. */
  area: number;
  /** Overtime money per finished m² (0 when nothing finished). */
  otPerM2: number;
}

/** The last `n` months up to `month`, oldest first: cost, overtime and production side by side. */
export function payrollMonths(s: AppState, month: string, n = 6): PayrollMonth[] {
  const out: PayrollMonth[] = [];
  for (let i = n - 1; i >= 0; i--) {
    const m = addMonths(month, -i);
    const tot = payrollTotals(s.payroll.filter((r) => r.month === m));
    const area = productionReport(s, m).area;
    out.push({ ...tot, month: m, area, otPerM2: area > 0 ? r2(tot.overtime / area) : 0 });
  }
  return out;
}

export interface EmployeeHours {
  employeeId: string;
  name: string;
  minutes: number;
  amount: number;
}

/** Who did the most overtime / came late the most in these rows (top `n`, nonzero only). */
export function topHours(s: AppState, rows: PayrollEntry[], by: "ot" | "late", n = 5): EmployeeHours[] {
  const m = new Map<string, EmployeeHours>();
  for (const r of rows) {
    if (!r.fromAttendance) continue;
    const x = payrollSplit(r);
    const minutes = by === "ot" ? x.otMin : x.lateMin;
    const amount = by === "ot" ? x.overtime : x.late;
    if (minutes <= 0 && amount <= 0) continue;
    const e = m.get(r.employeeId) ?? {
      employeeId: r.employeeId,
      name: s.employees.find((y) => y.id === r.employeeId)?.name ?? "—",
      minutes: 0,
      amount: 0,
    };
    e.minutes += minutes;
    e.amount = r2(e.amount + amount);
    m.set(r.employeeId, e);
  }
  return [...m.values()].sort((a, b) => b.minutes - a.minutes).slice(0, n);
}
