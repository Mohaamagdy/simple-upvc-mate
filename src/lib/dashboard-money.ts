import type { AppState } from "./types";
import { cashForecast, equitySnapshot, inPeriod, isEarned, isOpen, isSold, type Period } from "./finance";

/**
 * The dashboard in plain words: what we have, what customers owe us, what we
 * owe, and what is left if all of it is collected and paid. Built only from
 * finance.ts so it always agrees with the reports.
 */
export interface MoneyPicture {
  cashNow: number;
  /** Left to collect on every contract, finished or not. */
  owedToUs: number;
  /** Contracts that still have money left on them. */
  owedContracts: number;
  suppliersDue: number;
  salariesDue: number;
  weOwe: number;
  /** cash + owed to us − materials still to buy − what we owe. */
  willRemain: number;
  /** Open contracts with no expected material cost: willRemain may be lower by that much. */
  noCostContracts: number;
  monthContracts: { count: number; amount: number };
  openQuotes: { count: number; amount: number };
  pendingCollections: { count: number; amount: number };
}

export function moneyPicture(s: AppState, period: Period): MoneyPicture {
  const fc = cashForecast(s);
  const eq = equitySnapshot(s);
  const left = (o: { total: number; paid: number }) => Math.max(0, o.total - o.paid);
  const owing = s.orders.filter((o) => (isOpen(o) || isEarned(o)) && left(o) > 0.005);
  const month = s.orders.filter((o) => isSold(o) && inPeriod(o.date, period));
  const quotes = s.orders.filter((o) => o.status === "quotation");
  const pending = (s.paymentRequests ?? []).filter((p) => (p as { status?: string }).status === "pending");
  return {
    cashNow: fc.cashNow,
    owedToUs: fc.toCollect + eq.receivables,
    owedContracts: owing.length,
    suppliersDue: fc.suppliersDue,
    salariesDue: fc.salariesDue,
    weOwe: fc.suppliersDue + fc.salariesDue,
    willRemain: fc.projectedCash + eq.receivables,
    noCostContracts: fc.unbudgetedCount,
    monthContracts: { count: month.length, amount: month.reduce((a, o) => a + o.total, 0) },
    openQuotes: { count: quotes.length, amount: quotes.reduce((a, o) => a + o.total, 0) },
    pendingCollections: { count: pending.length, amount: pending.reduce((a, p) => a + p.amount, 0) },
  };
}
