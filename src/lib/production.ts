import type { AppState, Order, Stocktake } from "./types";
import { inPeriod, stocktakeVariance, type Period } from "./finance";
import { todayISO } from "./format";

/**
 * Production & warehouse truth.
 *
 * Production is STAMPED, not typed: the technician presses Start and End, and
 * everything below is derived from those two moments. Nobody estimates how long
 * a job took or how much was made — the data already knows.
 *
 * A job counts as "produced" when its production actually ENDED. That is why
 * "m² produced" can differ from "m² contracted" in any given month: contracting
 * work is not the same as making it.
 */

// ---------- the shop floor ----------

/** Approved, waiting for someone to press Start. */
export const isWaitingToStart = (o: Order) => o.status === "approved";

/** Start pressed, End not yet. */
export const isInProduction = (o: Order) => o.status === "in_production";

/** Made, waiting for the installation crew. */
export const isReadyToInstall = (o: Order) => o.status === "ready_for_installation";

export const isInstalling = (o: Order) => o.status === "installing";

export const isInstalled = (o: Order) => o.status === "completed";

/** Still open — work is owed on it (not delivered, not cancelled). */
export const isOpenJob = (o: Order) =>
  o.status !== "completed" && o.status !== "cancelled" && o.status !== "rejected";

/**
 * Delayed = a promised date that has already passed while the job is still
 * open. Jobs with no promised date can't be judged late, so they never count
 * as delayed. Quotations count too: a quote promised for a date that slipped
 * is exactly the kind of thing an owner wants flagged.
 */
export const isDelayed = (o: Order) =>
  !!o.expectedDate && isOpenJob(o) && o.expectedDate < todayISO();

/**
 * How the order list should be prioritised: delayed first, then by soonest
 * promised date, then most recent. Dated jobs sort ahead of undated ones.
 */
export function orderUrgency(o: Order): number {
  if (isDelayed(o)) return 0;
  if (o.expectedDate && isOpenJob(o)) return 1;
  return 2;
}

/** Milliseconds between two stamps, or null if one of them is missing. */
export function durationMs(from?: string | null, to?: string | null): number | null {
  if (!from) return null;
  const start = new Date(from).getTime();
  const end = to ? new Date(to).getTime() : Date.now();
  if (isNaN(start) || isNaN(end)) return null;
  return Math.max(0, end - start);
}

/** "3d 4h" / "5h 20m" / "12m" — a duration a human can read at a glance. */
export function fmtDuration(ms: number | null): string {
  if (ms === null) return "—";
  const minutes = Math.floor(ms / 60000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);
  if (days > 0) return `${days}d ${hours % 24}h`;
  if (hours > 0) return `${hours}h ${minutes % 60}m`;
  return `${minutes}m`;
}

/** How long this job spent (or has spent so far) being made. */
export const productionTime = (o: Order) =>
  durationMs(o.productionStartedAt, o.productionEndedAt);

/** How long from the end of production to the job being installed. */
export const installationTime = (o: Order) =>
  durationMs(o.installationStartedAt, o.installedAt);

// ---------- what the workshop actually made ----------

/**
 * m² and jobs whose production ENDED inside this window. Not what was sold,
 * not what was promised: what came off the floor finished.
 */
export function producedInPeriod(s: AppState, p: Period) {
  const done = s.orders.filter(
    (o) => o.productionEndedAt && inPeriod(o.productionEndedAt, p),
  );
  return {
    area: done.reduce((a, o) => a + (o.totalArea ?? 0), 0),
    jobs: done.length,
    /** Average time on the floor, across jobs finished in this window. */
    avgProductionMs:
      done.length > 0
        ? done.reduce((a, o) => a + (productionTime(o) ?? 0), 0) / done.length
        : null,
  };
}

/** Jobs installed (fully finished for the customer) inside this window. */
export function installedInPeriod(s: AppState, p: Period) {
  const done = s.orders.filter((o) => o.installedAt && inPeriod(o.installedAt, p));
  return {
    area: done.reduce((a, o) => a + (o.totalArea ?? 0), 0),
    jobs: done.length,
  };
}

/** Work agreed but not yet made — the queue the shop floor still owes. */
export function backlogArea(s: AppState): number {
  return s.orders
    .filter((o) => isWaitingToStart(o) || isInProduction(o))
    .reduce((a, o) => a + (o.totalArea ?? 0), 0);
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
