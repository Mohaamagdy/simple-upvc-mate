import { getState } from "./store";

/** Whole pounds, no piasters: for the dashboard, where a glance matters more than the last 50 piasters. */
export function fmtMoneyWhole(n: number): string {
  const cur = getState().company.currency || "";
  const v = Math.round(n || 0).toLocaleString("en-US", { maximumFractionDigits: 0 });
  return `${v} ${cur}`.trim();
}

export function fmtMoney(n: number): string {
  const cur = getState().company.currency || "";
  const v = (n || 0).toLocaleString("en-US", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `${v} ${cur}`.trim();
}

/** The workshop's calendar: every "today" and every day of a stamp is read in Cairo, whatever the device says. */
export const APP_TZ = "Africa/Cairo";
const cairoParts = new Intl.DateTimeFormat("en-US", { timeZone: APP_TZ, year: "numeric", month: "2-digit", day: "2-digit" });

/** YYYY-MM-DD of a moment on the Cairo calendar. A plain date (YYYY-MM-DD) is already a day and is kept as is. */
export function cairoDay(d: string | Date = new Date()): string {
  if (typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
  const dt = typeof d === "string" ? new Date(d) : d;
  if (isNaN(dt.getTime())) return "";
  const get = (t: string) => cairoParts.formatToParts(dt).find((x) => x.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** A YYYY-MM-DD moved by whole days (no time zone involved). */
export function addDaysISO(iso: string, n: number): string {
  const d = new Date(`${iso.slice(0, 10)}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function fmtDate(d: string | Date): string {
  return cairoDay(d);
}

/** Today in Cairo (between midnight and 2 am, UTC is still on yesterday). */
export function todayISO(): string {
  return cairoDay(new Date());
}

/**
 * YYYY-MM. With no argument: this month in Cairo. A Date the caller built
 * (new Date(y, m, 1), "…T00:00:00") is read on the device calendar it was built on.
 */
export function monthISO(d?: Date): string {
  if (!d) return todayISO().slice(0, 7);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

export function startOfWeek(d = new Date()): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - x.getDay());
  return x;
}

export function startOfMonth(d = new Date()): Date {
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

/** A count in the reader's digits: «٠ يوم», never a Latin 0 that reads as ٥. */
export function fmtCount(n: number, lang: string): string {
  return new Intl.NumberFormat(lang === "ar" ? "ar-EG" : "en-US").format(n);
}
