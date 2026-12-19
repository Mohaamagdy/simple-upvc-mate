import type { Customer, CustomerActivity, CustomerStage } from "./types";
import { todayISO } from "./format";

/** Stages where the deal is still being worked. */
export const OPEN_STAGES: CustomerStage[] = ["lead", "inspection", "quoted", "negotiating"];
export const ALL_STAGES: CustomerStage[] = [...OPEN_STAGES, "won", "lost"];

export const isOpen = (c: Customer) => OPEN_STAGES.includes(c.stage ?? "lead");

/** Local calendar date as YYYY-MM-DD (the user's day, not UTC's). */
/**
 * YYYY-MM-DD. With no argument: today in Cairo (the workshop's calendar, whatever
 * the phone says). A Date the caller built is read on the calendar it was built on.
 */
export function localDay(d?: Date): string {
  if (!d) return todayISO();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function addDays(day: string, n: number): string {
  const d = new Date(`${day}T00:00:00`);
  d.setDate(d.getDate() + n);
  return localDay(d);
}

export interface CrmAlerts {
  /** A planned action whose date has passed. */
  overdue: Customer[];
  /** A planned action for today. */
  today: Customer[];
  /** Planned in the next 7 days (after today). */
  upcoming: Customer[];
  /** Still open, and nothing has ever been logged on them. */
  uncontacted: Customer[];
}

/**
 * The follow-up alerts. Works on whatever the user can see — RLS already
 * limits a salesperson to their own customers; partners see everyone's.
 */
export function crmAlerts(
  customers: Customer[],
  activities: CustomerActivity[],
  today = localDay(),
): CrmAlerts {
  const contacted = new Set(activities.map((a) => a.customerId));
  const week = addDays(today, 7);
  const byDate = (a: Customer, b: Customer) =>
    (a.nextActionDate ?? "").localeCompare(b.nextActionDate ?? "");

  const open = customers.filter(isOpen);
  const planned = open.filter((c) => c.nextActionDate);

  return {
    overdue: planned.filter((c) => c.nextActionDate! < today).sort(byDate),
    today: planned.filter((c) => c.nextActionDate === today),
    upcoming: planned
      .filter((c) => c.nextActionDate! > today && c.nextActionDate! <= week)
      .sort(byDate),
    uncontacted: open.filter((c) => !contacted.has(c.id)),
  };
}

/** What needs doing now: the number on the sidebar badge. */
export function crmAttentionCount(customers: Customer[], activities: CustomerActivity[]): number {
  const a = crmAlerts(customers, activities);
  const ids = new Set([...a.overdue, ...a.today, ...a.uncontacted].map((c) => c.id));
  return ids.size;
}

/** A name as people type it: Arabic letter forms, diacritics, spaces and case don't matter. */
export function nameKey(name: string): string {
  return name
    .normalize("NFKC")
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/** Saved customers with the same name: with no mobile there is nothing else to tell a repeat by. */
export function sameNameCustomers<C extends { id: string; name: string }>(name: string, customers: C[], exceptId?: string): C[] {
  const key = nameKey(name);
  if (key.length < 2) return [];
  return customers.filter((c) => c.id !== exceptId && nameKey(c.name) === key);
}

/** "#101 Ahmed, #205 Ahmed" for the same-name warning. */
export function sameNameList(cs: { name: string; customerNo?: number | null }[]): string {
  return cs
    .slice(0, 3)
    .map((c) => `${c.customerNo ? `#${c.customerNo} ` : ""}${c.name}`)
    .join("، ");
}
