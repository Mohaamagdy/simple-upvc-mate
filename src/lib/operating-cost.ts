import type { AppState, Order } from "./types";
import { earnedAt, isEarned, orderCost, overheadLines } from "./finance";
import { assetObligationIds, depreciationIn } from "./fixed-assets";
import { monthISO } from "./format";
import { addMonths } from "./obligations";
import { payrollSplit } from "./payroll-split";
import { madeForOthers } from "./production";

/**
 * Operating cost per job (تكلفة التشغيل). Wages, rent, electricity and the
 * machines' depreciation are spent so the workshop can produce, so every m²
 * delivered carries a share of them. A management view only: the P&L already
 * counts these costs in their month, so nothing here changes the books.
 *
 * Rate per m² = (payroll + overhead expenses + depreciation) of the last 3
 * finished months ÷ m² of the jobs closed «completed» in those months. Three
 * months so one quiet month does not make a metre look ten times dearer.
 * Windows made for others (0078) used the same wages, rent and electricity, so
 * their m² share the rate too; they have no sale price or direct cost here, so
 * the averages per m² sold leave them out.
 * Selling costs (social media, commissions) are left out: they win jobs, they
 * do not build them. Installment interest is financing, also left out.
 */

export const OPERATING_WINDOW_MONTHS = 3;

/** Expense items that are selling costs, not operating costs. */
export const isSellingCost = (category: string) => /سوشيال|social|عمول|commission/i.test(category ?? "");

/** A rate typed by a partner, used until delivered jobs give a real one. */
export const manualOperatingRate = (s: Pick<AppState, "company">): number => {
  const v = Number((s.company?.quoteConfig as Record<string, unknown> | undefined)?.operatingRatePerM2 ?? 0);
  return v > 0 ? v : 0;
};

const monthSpan = (m: string) => {
  const [y, mo] = m.split("-").map(Number);
  return { start: new Date(y, mo - 1, 1), end: new Date(y, mo, 0, 23, 59, 59, 999) };
};

export interface OperatingRate {
  /** The finished months used, oldest first. */
  months: string[];
  payroll: number;
  overhead: number;
  depreciation: number;
  /** Part of payroll paid to production technicians (0066); 0 when nobody is marked. */
  techPayroll: number;
  /** payroll + overhead + depreciation of those months. */
  pool: number;
  /** m² of the jobs closed «completed» in those months. */
  area: number;
  jobsCount: number;
  /** m² made for others in those months: they carry their share of the pool (0078). */
  othersArea: number;
  /** The rate used per m² (null: no data and no manual rate). */
  rate: number | null;
  /**
   * The rate without the technicians' wages (0066), used when a job carries its
   * own labor. Equal to `rate` when nobody is marked or the rate is typed.
   */
  overheadRate: number | null;
  /** True when overheadRate still includes the technicians' wages. */
  overheadHasWages: boolean;
  source: "actual" | "manual" | null;
  /** The pool's monthly average: what the workshop costs to keep open. */
  monthlyPool: number;
  /** Average selling price per m² of those jobs. */
  pricePerM2: number | null;
  /** Average direct cost (materials, bought for the job, job expenses) per m². */
  directPerM2: number | null;
  /** Below this price per m² a job loses money once its share is counted. */
  minPricePerM2: number | null;
  /** m² to deliver each month to cover the workshop's monthly cost. */
  breakevenM2: number | null;
}

export function operatingRate(s: AppState, today = new Date()): OperatingRate {
  const cur = monthISO(today);
  const months = Array.from({ length: OPERATING_WINDOW_MONTHS }, (_, i) => addMonths(cur, i - OPERATING_WINDOW_MONTHS));
  const inWindow = new Set(months);
  const monthOf = (iso: string) => monthISO(new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso));

  const payroll = s.payroll
    .filter((r) => inWindow.has(r.month))
    .reduce((a, r) => a + r.salary + r.bonus - r.deduction, 0);
  const techs = productionTechIds(s);
  const techPayroll = s.payroll
    .filter((r) => inWindow.has(r.month) && techs.has(r.employeeId))
    .reduce((a, r) => a + r.salary + r.bonus - r.deduction, 0);

  const assetObl = assetObligationIds(s);
  const overhead =
    s.expenses
      .filter(
        (e) =>
          !e.orderId &&
          !(e.obligationId && assetObl.has(e.obligationId)) &&
          !isSellingCost(e.category) &&
          inWindow.has(monthOf(e.date)),
      )
      .reduce((a, e) => a + e.amount, 0) +
    overheadLines(s)
      .filter((e) => !isSellingCost(e.category) && inWindow.has(monthOf(e.date)))
      .reduce((a, e) => a + e.amount, 0);

  const depreciation = months.reduce(
    (a, m) => a + (s.fixedAssets ?? []).reduce((t, x) => t + depreciationIn(x, monthSpan(m)), 0),
    0,
  );

  const delivered = s.orders.filter((o) => isEarned(o) && inWindow.has(monthOf(earnedAt(o))) && (o.totalArea ?? 0) > 0);
  const area = delivered.reduce((a, o) => a + (o.totalArea ?? 0), 0);
  const revenue = delivered.reduce((a, o) => a + o.total, 0);
  const direct = delivered.reduce((a, o) => a + orderCost(s, o.id).spent, 0);

  const othersArea = madeForOthers(s, (d) => inWindow.has(d.slice(0, 7))).area;
  const pool = payroll + overhead + depreciation;
  const manual = manualOperatingRate(s);
  const rate = area > 0 ? pool / (area + othersArea) : manual > 0 ? manual : null;
  const source = area > 0 ? "actual" : manual > 0 ? "manual" : null;
  // Labor is carried by each job once technicians are marked and the rate is measured.
  const splitWages = techs.size > 0 && source === "actual";
  const overheadRate = splitWages ? Math.max(0, pool - techPayroll) / (area + othersArea) : rate;
  const pricePerM2 = area > 0 ? revenue / area : null;
  const directPerM2 = area > 0 ? direct / area : null;
  const monthlyPool = pool / OPERATING_WINDOW_MONTHS;
  const contribution = pricePerM2 != null && directPerM2 != null ? pricePerM2 - directPerM2 : null;

  return {
    months,
    payroll,
    overhead,
    depreciation,
    techPayroll,
    pool,
    area,
    jobsCount: delivered.length,
    othersArea,
    rate,
    overheadRate,
    overheadHasWages: !splitWages,
    source,
    monthlyPool,
    pricePerM2,
    directPerM2,
    minPricePerM2: rate != null && directPerM2 != null ? directPerM2 + rate : null,
    breakevenM2: contribution && contribution > 0 && monthlyPool > 0 ? monthlyPool / contribution : null,
  };
}

/** Employees marked as production technicians (0066). */
export const productionTechIds = (s: Pick<AppState, "employees">) =>
  new Set((s.employees ?? []).filter((e) => e.worksInProduction).map((e) => e.id));

const monthOfIso = (iso: string) => monthISO(new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso));

export interface LaborMonth {
  month: string;
  /** Technicians' payroll of the month (salary + overtime + bonus − deductions). */
  pool: number;
  overtime: number;
  /** m² that finished production in the month, made for others included (0078). */
  area: number;
  rate: number | null;
  /** The month's payroll is in and something was produced: the rate is real. */
  final: boolean;
}

/** One month's labor per m²: the technicians' payroll ÷ m² produced that month (0066). */
export function laborMonth(s: AppState, month: string): LaborMonth {
  const techs = productionTechIds(s);
  const rows = s.payroll.filter((r) => r.month === month && techs.has(r.employeeId));
  const pool = rows.reduce((a, r) => a + r.salary + r.bonus - r.deduction, 0);
  const overtime = rows.reduce((a, r) => a + payrollSplit(r).overtime, 0);
  const area = Math.round(
    (s.orders.filter((o) => o.productionEndedAt && monthOfIso(o.productionEndedAt) === month).reduce((a, o) => a + (o.totalArea ?? 0), 0) +
      madeForOthers(s, (d) => d.startsWith(month)).area) *
      100,
  ) / 100;
  const final = rows.length > 0 && area > 0;
  return { month, pool, overtime, area, rate: final ? pool / area : null, final };
}

export interface JobLabor {
  area: number;
  rate: number;
  amount: number;
  /** The month the job finished production (null: not finished yet). */
  month: string | null;
  /** The month whose rate was used. */
  rateMonth: string;
  /** False: an estimate at the last known month's rate, until this month's payroll is in. */
  final: boolean;
}

/** A job's share of the technicians' wages (0066). Null when nobody is marked, its area or any rate is unknown. */
export function jobLabor(s: AppState, o: Order, today = new Date()): JobLabor | null {
  if (productionTechIds(s).size === 0) return null;
  const area = o.totalArea ?? 0;
  if (!(area > 0)) return null;
  const month = o.productionEndedAt ? monthOfIso(o.productionEndedAt) : null;
  if (month) {
    const m = laborMonth(s, month);
    if (m.final && m.rate != null) return { area, rate: m.rate, amount: area * m.rate, month, rateMonth: month, final: true };
  }
  // Estimate with the latest month that has a real rate (up to a year back).
  const from = month ?? monthISO(today);
  for (let i = 1; i <= 12; i++) {
    const m = laborMonth(s, addMonths(from, -i));
    if (m.final && m.rate != null) return { area, rate: m.rate, amount: area * m.rate, month, rateMonth: m.month, final: false };
  }
  return null;
}

/**
 * One job's share of the operating cost, and its profit after it. Once
 * technicians are marked (0066) the job carries its own labor and the rest of
 * the running cost by m²; a closed job keeps the rate it was closed with.
 * Null when its area or the rate is unknown.
 */
export function jobOperatingCost(s: AppState, o: Order, op: Pick<OperatingRate, "rate" | "overheadRate" | "overheadHasWages">, grossProfit: number) {
  const area = o.totalArea ?? 0;
  if (!(area > 0)) return null;
  const snap = o.closedAt ? o.closeSnapshot : null;
  const hasWages = snap ? snap.overheadHasWages : op.overheadHasWages;
  const labor = hasWages ? null : jobLabor(s, o);
  const overheadRate = snap ? snap.overheadRate : hasWages ? op.rate : op.overheadRate;
  if (overheadRate == null && !labor) return null;
  const overhead = overheadRate != null ? area * overheadRate : 0;
  const operating = overhead + (labor?.amount ?? 0);
  const gross = snap ? snap.revenue - snap.spent : grossProfit;
  const revenue = snap ? snap.revenue : o.total;
  const netProfit = gross - operating;
  return { area, labor, overhead, overheadRate, overheadHasWages: hasWages, operating, netProfit, netMargin: revenue > 0 ? netProfit / revenue : 0 };
}
