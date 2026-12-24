import type { AppState, OtherIncome, Order, Stocktake } from "./types";
import { inPeriod, stocktakeVariance, type Period } from "./finance";
import { hasQuoteItems } from "./quote";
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
 * Windows made for someone else, no installation (تصنيع للغير, 0078). They are
 * an other income, not a job, but the same people made them on the same floor:
 * their m² count in the month (or window) their manufacturing ended.
 */
export function madeForOthers(s: Pick<AppState, "otherIncome">, when: (madeOn: string) => boolean) {
  const done = (s.otherIncome ?? []).filter((x) => x.kind === "for_others" && x.madeOn && when(x.madeOn));
  return {
    area: Math.round(done.reduce((a, x) => a + (x.area ?? 0), 0) * 100) / 100,
    windows: done.reduce((a, x) => a + (x.windows ?? 0), 0),
  };
}

/**
 * What stops a "made for others" entry from being saved: m² without windows
 * (or the reverse), or an end date that has not come yet. Both empty is fine:
 * a deposit, or a later instalment of work already counted.
 */
export function forOthersProblem(x: Pick<OtherIncome, "area" | "windows" | "madeOn">): "forOthersBoth" | "forOthersDate" | null {
  const area = (x.area ?? 0) > 0;
  const windows = (x.windows ?? 0) > 0;
  if (area !== windows) return "forOthersBoth";
  if (area && (!x.madeOn || x.madeOn > todayISO())) return "forOthersDate";
  return null;
}

/**
 * m² and jobs whose production ENDED inside this window. Not what was sold,
 * not what was promised: what came off the floor finished.
 */
export function producedInPeriod(s: AppState, p: Period) {
  const done = s.orders.filter(
    (o) => o.productionEndedAt && inPeriod(o.productionEndedAt, p),
  );
  const others = madeForOthers(s, (d) => inPeriod(`${d}T00:00:00`, p));
  return {
    /** Our jobs and what was made for others. */
    area: done.reduce((a, o) => a + (o.totalArea ?? 0), 0) + others.area,
    /** Of which made for others (0078). */
    othersArea: others.area,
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

// ---------- monthly productivity ----------

/** Windows in a job: the quotation's line counts, else the count typed on the order. */
export const windowsOf = (o: Order) =>
  o.quote?.lines?.length ? o.quote.lines.reduce((a, l) => a + (l.count || 0), 0) : (o.itemCount ?? 0);

/** Working days (Saturday–Thursday) of a month, up to today for the current month. */
export function workingDays(month: string): number {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(y, m, 0).getDate();
  const today = new Date();
  let n = 0;
  for (let d = 1; d <= last; d++) {
    const day = new Date(y, m - 1, d);
    if (day > today) break;
    if (day.getDay() !== 5) n++;
  }
  return n;
}

export interface ProductionReport {
  month: string;
  jobs: number;
  /** Our jobs and what was made for others. */
  area: number;
  windows: number;
  /** Of which made for others, no installation (0078). */
  others: { area: number; windows: number };
  byType: { type: string; windows: number; area: number }[];
  days: number;
  areaPerDay: number;
  /** Active employees. */
  staff: number;
  /** Person-days worked: from the saved fingerprint sheet when there is one, else days × staff. */
  staffDays: number;
  /** staffDays came from saved attendance (0039), not an estimate. */
  fromAttendance: boolean;
  areaPerStaffDay: number;
  /** Jobs whose windows come from the typed count (no quotation built in the app). */
  untyped: number;
}

/** What came off the floor finished in a month (production END stamped in it). */
export function productionReport(s: AppState, month: string): ProductionReport {
  const [y, m] = month.split("-").map(Number);
  const p = { start: new Date(y, m - 1, 1), end: new Date(y, m, 0, 23, 59, 59, 999) };
  const done = s.orders.filter((o) => o.productionEndedAt && inPeriod(o.productionEndedAt, p));
  const types = new Map<string, { windows: number; area: number }>();
  let untyped = 0;
  for (const o of done) {
    if (!o.quote?.lines?.length) {
      // Only separate items (blackout sold on its own): no windows, and none typed.
      if (!hasQuoteItems(o.quote)) untyped++;
      continue;
    }
    for (const l of o.quote.lines) {
      const k = l.type || "—";
      const t = types.get(k) ?? { windows: 0, area: 0 };
      t.windows += l.count || 0;
      t.area += Math.round((l.width * l.height * (l.count || 0)) / 1000) / 1000;
      types.set(k, t);
    }
  }
  const others = madeForOthers(s, (d) => d.startsWith(month));
  const area = Math.round((done.reduce((a, o) => a + (o.totalArea ?? 0), 0) + others.area) * 100) / 100;
  const days = workingDays(month);
  const staff = s.employees.filter((e) => e.active).length;
  // A worked day = present on a workday, or overtime on a Friday/holiday.
  const worked = s.attendanceDays.filter(
    (d) => d.month === month && (d.status === "ok" || (d.dayType !== "work" && d.otMin > 0)),
  ).length;
  const fromAttendance = worked > 0;
  const staffDays = fromAttendance ? worked : days * staff;
  return {
    month,
    jobs: done.length,
    area,
    windows: done.reduce((a, o) => a + windowsOf(o), 0) + others.windows,
    others,
    byType: [...types.entries()].map(([type, v]) => ({ type, windows: v.windows, area: Math.round(v.area * 100) / 100 })).sort((a, b) => b.area - a.area),
    days,
    areaPerDay: days ? Math.round((area / days) * 100) / 100 : 0,
    staff,
    staffDays,
    fromAttendance,
    areaPerStaffDay: staffDays ? Math.round((area / staffDays) * 1000) / 1000 : 0,
    untyped,
  };
}
