import type { AppState, Order } from "./types";
import { earnedAt, isEarned, orderCost, overheadLines } from "./finance";
import { assetObligationIds, depreciationIn } from "./fixed-assets";
import { monthISO } from "./format";
import { addMonths } from "./obligations";

/**
 * Operating cost per job (تكلفة التشغيل). Wages, rent, electricity and the
 * machines' depreciation are spent so the workshop can produce, so every m²
 * delivered carries a share of them. A management view only: the P&L already
 * counts these costs in their month, so nothing here changes the books.
 *
 * Rate per m² = (payroll + overhead expenses + depreciation) of the last 3
 * finished months ÷ m² of the jobs closed «completed» in those months. Three
 * months so one quiet month does not make a metre look ten times dearer.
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
  /** payroll + overhead + depreciation of those months. */
  pool: number;
  /** m² of the jobs closed «completed» in those months. */
  area: number;
  jobsCount: number;
  /** The rate used per m² (null: no data and no manual rate). */
  rate: number | null;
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

  const pool = payroll + overhead + depreciation;
  const manual = manualOperatingRate(s);
  const rate = area > 0 ? pool / area : manual > 0 ? manual : null;
  const source = area > 0 ? "actual" : manual > 0 ? "manual" : null;
  const pricePerM2 = area > 0 ? revenue / area : null;
  const directPerM2 = area > 0 ? direct / area : null;
  const monthlyPool = pool / OPERATING_WINDOW_MONTHS;
  const contribution = pricePerM2 != null && directPerM2 != null ? pricePerM2 - directPerM2 : null;

  return {
    months,
    payroll,
    overhead,
    depreciation,
    pool,
    area,
    jobsCount: delivered.length,
    rate,
    source,
    monthlyPool,
    pricePerM2,
    directPerM2,
    minPricePerM2: rate != null && directPerM2 != null ? directPerM2 + rate : null,
    breakevenM2: contribution && contribution > 0 && monthlyPool > 0 ? monthlyPool / contribution : null,
  };
}

/** One job's share of the operating cost, and its profit after it. Null when its area or the rate is unknown. */
export function jobOperatingCost(o: Order, rate: number | null, grossProfit: number) {
  const area = o.totalArea ?? 0;
  if (rate == null || !(area > 0)) return null;
  const operating = area * rate;
  const netProfit = grossProfit - operating;
  return { area, operating, netProfit, netMargin: o.total > 0 ? netProfit / o.total : 0 };
}
