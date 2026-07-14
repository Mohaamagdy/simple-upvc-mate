import type { AppState, Order, Stocktake } from "./types";
import { inPeriod, isOpen, stocktakeVariance, type Period } from "./finance";

/**
 * Production & warehouse truth (Phase 3).
 *
 * Two assumptions this replaces with facts:
 *   - "the job is made because we sold it" → the production log says otherwise
 *   - "stock is what the app says"          → the stocktake says otherwise
 */

// ---------- production ----------

export interface Progress {
  order: Order;
  /** m² the contract covers. */
  contractedArea: number;
  /** m² actually made. */
  producedArea: number;
  producedUnits: number;
  /** 0–1. Undefined contract area means we cannot express a percentage. */
  ratio: number;
  remainingArea: number;
}

export function producedByOrder(s: AppState): Map<string, { area: number; units: number }> {
  const map = new Map<string, { area: number; units: number }>();
  for (const p of s.productionLogs) {
    const cur = map.get(p.orderId) ?? { area: 0, units: 0 };
    cur.area += p.area;
    cur.units += p.units;
    map.set(p.orderId, cur);
  }
  return map;
}

export function orderProgress(s: AppState, order: Order): Progress {
  const made = producedByOrder(s).get(order.id) ?? { area: 0, units: 0 };
  const contractedArea = order.totalArea ?? 0;
  return {
    order,
    contractedArea,
    producedArea: made.area,
    producedUnits: made.units,
    ratio: contractedArea > 0 ? made.area / contractedArea : 0,
    remainingArea: Math.max(0, contractedArea - made.area),
  };
}

/** Every job that is agreed but not finished — the shop floor's real queue. */
export function openJobsProgress(s: AppState): Progress[] {
  const made = producedByOrder(s);
  return s.orders
    .filter(isOpen)
    .map((order) => {
      const m = made.get(order.id) ?? { area: 0, units: 0 };
      const contractedArea = order.totalArea ?? 0;
      return {
        order,
        contractedArea,
        producedArea: m.area,
        producedUnits: m.units,
        ratio: contractedArea > 0 ? m.area / contractedArea : 0,
        remainingArea: Math.max(0, contractedArea - m.area),
      };
    })
    .sort((a, b) => b.ratio - a.ratio);
}

/** m² and pieces made in a window — what the workshop actually produced. */
export function producedInPeriod(s: AppState, p: Period) {
  const logs = s.productionLogs.filter((l) => inPeriod(l.date, p));
  return {
    area: logs.reduce((a, l) => a + l.area, 0),
    units: logs.reduce((a, l) => a + l.units, 0),
    entries: logs.length,
  };
}

// ---------- stocktake ----------

export interface StocktakeSummary {
  stocktake: Stocktake;
  /** Positive = the shelf held MORE than the app thought. */
  quantityDiff: number;
  /** Value of the difference. Negative = a real loss. */
  valueDiff: number;
  itemsCounted: number;
  itemsWrong: number;
}

export function summariseStocktake(st: Stocktake): StocktakeSummary {
  const v = stocktakeVariance(st);
  return {
    stocktake: st,
    quantityDiff: v.quantityDiff,
    valueDiff: v.valueDiff,
    itemsCounted: v.itemsCounted,
    itemsWrong: v.itemsWrong,
  };
}
