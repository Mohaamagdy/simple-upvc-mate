import type { AppState, AssetCategory, FixedAsset } from "./types";

/**
 * Fixed assets (0050). Pure maths, no queries.
 *
 * Depreciation is straight line: (cost − salvage) ÷ life, one equal amount a
 * month starting with the purchase month. Like payroll, a month counts in a
 * period when its first day falls inside it. A sold or scrapped asset stops
 * depreciating from its sale month; the sale price against what it was still
 * worth is a gain or a loss that month.
 *
 * An asset bought on installments is paid by a fixed obligation (0037). Its
 * paid installments are not an expense: each one repays part of the loan
 * (cost − down payment), and the rest of it is the interest, which is a cost.
 */

/** Below this a purchase is an ordinary expense, not an asset. */
export const ASSET_MIN_COST = 5000;

/** Suggested life in months for each kind. */
export const DEFAULT_LIFE_MONTHS: Record<AssetCategory, number> = {
  machines: 120,
  vehicles: 60,
  tools: 36,
  furniture: 36,
};

export const ASSET_CATEGORIES: AssetCategory[] = ["machines", "vehicles", "tools", "furniture"];

interface Span {
  start: Date;
  end: Date;
}

const monthIndex = (iso: string) => {
  const [y, m] = iso.slice(0, 7).split("-").map(Number);
  return y * 12 + m - 1;
};
const monthStart = (i: number) => new Date(Math.floor(i / 12), i % 12, 1);
const inSpan = (d: Date, p: Span) => d >= p.start && d <= p.end;
const dayInSpan = (iso: string, p: Span) => inSpan(new Date(iso), p);

export const monthlyDepreciation = (a: FixedAsset) => (a.cost - a.salvage) / a.lifeMonths;

/** Months depreciated: [first, end) as month indexes. */
function depreciationMonths(a: FixedAsset): [number, number] {
  const first = monthIndex(a.purchaseDate);
  let end = first + a.lifeMonths;
  if (a.disposedAt) end = Math.min(end, monthIndex(a.disposedAt));
  return [first, Math.max(first, end)];
}

/** Depreciation charged inside a period. */
export function depreciationIn(a: FixedAsset, p: Span): number {
  const [first, end] = depreciationMonths(a);
  let months = 0;
  for (let i = first; i < end; i++) if (inSpan(monthStart(i), p)) months++;
  return months * monthlyDepreciation(a);
}

/** Depreciation charged up to a day (all months that started by then). */
export function accumulatedDepreciation(a: FixedAsset, asOf = new Date()): number {
  const [first, end] = depreciationMonths(a);
  let months = 0;
  for (let i = first; i < end; i++) if (monthStart(i) <= asOf) months++;
  return months * monthlyDepreciation(a);
}

export const isDisposed = (a: FixedAsset, asOf = new Date()) =>
  !!a.disposedAt && new Date(a.disposedAt) <= asOf;

/** What the asset is still worth on the books (0 once sold or scrapped). */
export function bookValue(a: FixedAsset, asOf = new Date()): number {
  if (isDisposed(a, asOf)) return 0;
  return a.cost - accumulatedDepreciation(a, asOf);
}

/** Sale price − book value on the sale day (negative = a loss). */
export function disposalGain(a: FixedAsset): number {
  if (!a.disposedAt) return 0;
  const [first, end] = depreciationMonths(a);
  const worth = a.cost - (end - first) * monthlyDepreciation(a);
  return (a.disposalAmount ?? 0) - worth;
}

// ---------- assets bought on installments ----------

export interface AssetLoan {
  asset: FixedAsset;
  /** cost − down payment: what the installments pay off. */
  financed: number;
  /** All installments of the obligation (null when it has no last month). */
  totalInstallments: number | null;
  /** Total interest: installments − financed (0 when unknown). */
  totalInterest: number;
  paid: number;
  principalPaid: number;
  interestPaid: number;
  remaining: number;
  /** Each paid installment split into loan and interest. */
  payments: { date: string; amount: number; principal: number; interest: number }[];
}

const monthsInclusive = (from: string, to: string) => monthIndex(to) - monthIndex(from) + 1;

export function assetLoan(s: Pick<AppState, "fixedObligations" | "expenses">, a: FixedAsset): AssetLoan | null {
  if (a.funding !== "installment" || !a.obligationId) return null;
  const o = s.fixedObligations.find((x) => x.id === a.obligationId);
  const financed = Math.max(0, a.cost - a.downPayment);
  const count = o?.endMonth ? Math.max(0, monthsInclusive(o.startMonth, o.endMonth)) : null;
  const totalInstallments = o && count != null ? o.amount * count : null;
  // The loan part of every pound paid; open-ended plans pay the loan first.
  const share = totalInstallments && totalInstallments > 0 ? Math.min(1, financed / totalInstallments) : 1;
  const totalInterest = totalInstallments != null ? Math.max(0, totalInstallments - financed) : 0;

  const paidRows = s.expenses
    .filter((e) => e.obligationId === a.obligationId)
    .sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
  let principalPaid = 0;
  const payments = paidRows.map((e) => {
    const principal = Math.max(0, Math.min(e.amount * share, financed - principalPaid));
    principalPaid += principal;
    return { date: e.date, amount: e.amount, principal, interest: e.amount - principal };
  });
  const paid = paidRows.reduce((t, e) => t + e.amount, 0);
  return {
    asset: a,
    financed,
    totalInstallments,
    totalInterest,
    paid,
    principalPaid,
    interestPaid: paid - principalPaid,
    remaining: Math.max(0, financed - principalPaid),
    payments,
  };
}

/** Obligations that pay for an asset: their payments are not expenses. */
export const assetObligationIds = (s: Pick<AppState, "fixedAssets">) =>
  new Set(
    (s.fixedAssets ?? [])
      .filter((a) => a.funding === "installment" && a.obligationId)
      .map((a) => a.obligationId as string),
  );

// ---------- totals ----------

export interface AssetsInPeriod {
  depreciation: number;
  /** Interest part of installments paid in the period. */
  financeCost: number;
  /** Gains minus losses on assets sold or scrapped in the period. */
  disposalGain: number;
}

export function assetsInPeriod(s: Pick<AppState, "fixedAssets" | "fixedObligations" | "expenses">, p: Span): AssetsInPeriod {
  let depreciation = 0;
  let financeCost = 0;
  let gain = 0;
  for (const a of s.fixedAssets ?? []) {
    depreciation += depreciationIn(a, p);
    if (a.disposedAt && dayInSpan(a.disposedAt, p)) gain += disposalGain(a);
    const loan = assetLoan(s, a);
    if (loan) for (const pay of loan.payments) if (dayInSpan(pay.date, p)) financeCost += pay.interest;
  }
  return { depreciation, financeCost, disposalGain: gain };
}

/** Book value of everything still owned, and what is still owed on installments. */
export function assetsPosition(s: Pick<AppState, "fixedAssets" | "fixedObligations" | "expenses">, asOf = new Date()) {
  let value = 0;
  let cost = 0;
  let loans = 0;
  for (const a of s.fixedAssets ?? []) {
    if (!isDisposed(a, asOf)) {
      value += bookValue(a, asOf);
      cost += a.cost;
    }
    loans += assetLoan(s, a)?.remaining ?? 0;
  }
  return { value, cost, accumulated: cost - value, loans };
}
