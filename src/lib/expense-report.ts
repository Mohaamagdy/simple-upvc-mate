import type { AppState, Expense, PayrollEntry } from "./types";
import { inPeriod, overheadLines, type Period } from "./finance";
import { payrollSplit } from "./payroll-split";

/**
 * Where the money went in a period, item by item: every expense category
 * with its total, how many times, its share, and how much of it was charged
 * to a job. Salaries are not expenses here (they come from the payroll,
 * a cost of the month they belong to) and are reported per employee below.
 */
export interface CategoryRow {
  category: string;
  total: number;
  count: number;
  /** 0..1 of all expenses in the period. */
  share: number;
  /** Part of the total charged to a job (transport, installation…). */
  onJobs: number;
  items: Expense[];
}

export interface ExpenseBreakdown {
  rows: CategoryRow[];
  total: number;
  count: number;
  onJobs: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function expensesByCategory(
  s: Pick<AppState, "expenses"> & Partial<Pick<AppState, "purchases" | "suppliers">>,
  p: Period,
): ExpenseBreakdown {
  const m = new Map<string, CategoryRow>();
  let total = 0;
  let count = 0;
  let onJobs = 0;
  // Service-supplier bill lines charged to an expense item belong here too.
  const fromBills = overheadLines({ purchases: s.purchases ?? [], suppliers: s.suppliers ?? [] });
  for (const e of [...s.expenses, ...fromBills]) {
    if (!inPeriod(e.date, p)) continue;
    const key = (e.category ?? "").trim() || "—";
    const row = m.get(key) ?? { category: key, total: 0, count: 0, share: 0, onJobs: 0, items: [] };
    row.total += e.amount;
    row.count++;
    if (e.orderId) row.onJobs += e.amount;
    row.items.push(e);
    m.set(key, row);
    total += e.amount;
    count++;
    if (e.orderId) onJobs += e.amount;
  }
  const rows = [...m.values()]
    .map((r) => ({
      ...r,
      total: r2(r.total),
      onJobs: r2(r.onJobs),
      share: total > 0 ? r.total / total : 0,
      items: [...r.items].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)),
    }))
    .sort((a, b) => b.total - a.total || a.category.localeCompare(b.category));
  return { rows, total: r2(total), count, onJobs: r2(onJobs) };
}

/** One employee's payroll over the payroll months in a period. */
export interface EmployeePay {
  employeeId: string;
  name: string;
  months: number;
  base: number;
  overtime: number;
  otMin: number;
  otherAdd: number;
  late: number;
  lateMin: number;
  otherDeduction: number;
  /** salary + bonus − deduction: what the P&L charges. */
  cost: number;
  /** Repaid toward advances from these salaries (not a cost). */
  advance: number;
  /** What was (or is to be) handed over: cost − advance. */
  net: number;
  /** Months still unpaid. */
  unpaid: number;
}

export function payrollByEmployee(s: Pick<AppState, "employees">, rows: PayrollEntry[]): EmployeePay[] {
  const m = new Map<string, EmployeePay>();
  for (const r of rows) {
    const x = payrollSplit(r);
    const e = m.get(r.employeeId) ?? {
      employeeId: r.employeeId,
      name: s.employees.find((y) => y.id === r.employeeId)?.name ?? "—",
      months: 0, base: 0, overtime: 0, otMin: 0, otherAdd: 0, late: 0, lateMin: 0,
      otherDeduction: 0, cost: 0, advance: 0, net: 0, unpaid: 0,
    };
    e.months++;
    e.base += x.base;
    e.overtime += x.overtime;
    e.otMin += x.otMin;
    e.otherAdd += x.otherAdd;
    e.late += x.late;
    e.lateMin += x.lateMin;
    e.otherDeduction += x.otherDeduction;
    e.cost += r.salary + r.bonus - r.deduction;
    e.advance += x.advance;
    e.net += x.net;
    if (!r.paidAt) e.unpaid++;
    m.set(r.employeeId, e);
  }
  return [...m.values()]
    .map((e) => ({
      ...e,
      base: r2(e.base), overtime: r2(e.overtime), otherAdd: r2(e.otherAdd), late: r2(e.late),
      otherDeduction: r2(e.otherDeduction), cost: r2(e.cost), advance: r2(e.advance), net: r2(e.net),
    }))
    .sort((a, b) => b.cost - a.cost || a.name.localeCompare(b.name));
}
