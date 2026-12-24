import type { Customer, Order } from "@/lib/types";
import { orderUrgency } from "@/lib/production";

/** The extra filters above the quotations / contracts list (status stays on its own). */
export interface ListFilters {
  /** yyyy-mm-dd, inclusive, on the document's own date. "" = open. */
  from: string;
  to: string;
  search: string;
  /** "" = all, "none" = direct customers, else a referrer id. */
  referrer: string;
  /** "" = all, else the user responsible for the customer. */
  owner: string;
}

export const NO_FILTERS: ListFilters = { from: "", to: "", search: "", referrer: "", owner: "" };

export const hasDates = (f: ListFilters) => !!(f.from || f.to);
export const hasFilters = (f: ListFilters) => !!(f.from || f.to || f.search.trim() || f.referrer || f.owner);

/** Arabic-insensitive lowercase: أ/إ/آ → ا, ة → ه, ى → ي, no tashkeel. */
export function normText(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\u064B-\u0652\u0640]/g, "")
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")
    .trim();
}

const digits = (s: string) => s.replace(/\D/g, "");

export function matchesFilters(order: Order, customer: Customer | undefined, f: ListFilters): boolean {
  if (f.from && order.date < f.from) return false;
  if (f.to && order.date > f.to) return false;
  if (f.referrer) {
    const ref = customer?.referrerId ?? null;
    if (f.referrer === "none" ? ref !== null : ref !== f.referrer) return false;
  }
  if (f.owner && (customer?.assignedTo ?? "") !== f.owner) return false;
  const q = normText(f.search);
  if (q) {
    const qDigits = digits(q);
    const hit =
      normText(customer?.name ?? "").includes(q) ||
      normText(order.number ?? "").includes(q) ||
      (qDigits.length > 0 &&
        (String(customer?.customerNo ?? "") === qDigits.replace(/^0+/, "") ||
          (qDigits.length >= 3 && digits(customer?.mobile ?? "").includes(qDigits)) ||
          digits(order.number ?? "").includes(qDigits)));
    if (!hit) return false;
  }
  return true;
}

/** Quotations: newest date first. */
export const sortQuotes = (orders: Order[]): Order[] =>
  [...orders].sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt));

/** Contracts: delayed first, then the nearest delivery date, then the rest newest first. */
export function sortJobs(orders: Order[]): Order[] {
  return orders
    .map((o) => ({ o, u: orderUrgency(o) }))
    .sort((a, b) => {
      if (a.u !== b.u) return a.u - b.u;
      // Finished jobs keep their old delivery date: it no longer orders them.
      if (a.u < 2 && a.o.expectedDate !== b.o.expectedDate) return (a.o.expectedDate ?? "").localeCompare(b.o.expectedDate ?? "");
      return b.o.createdAt.localeCompare(a.o.createdAt);
    })
    .map((x) => x.o);
}

export const orderItemCount = (o: Order) => o.itemCount ?? o.items.reduce((n, item) => n + item.quantity, 0);

export interface ListTotals {
  count: number;
  items: number;
  area: number;
  amount: number;
}

export function listTotals(orders: Order[]): ListTotals {
  let items = 0;
  let area = 0;
  let amount = 0;
  for (const o of orders) {
    items += orderItemCount(o);
    area += Number(o.totalArea) || 0;
    amount += Number(o.total) || 0;
  }
  return { count: orders.length, items, area: Math.round((area + Number.EPSILON) * 1000) / 1000, amount: Math.round(amount * 100) / 100 };
}

/** First and last day of this month (back = 0) or last month (back = 1), from a yyyy-mm-dd day. */
export function monthRange(today: string, back: 0 | 1): { from: string; to: string } {
  let y = Number(today.slice(0, 4));
  let m = Number(today.slice(5, 7)) - back;
  if (m < 1) {
    m += 12;
    y -= 1;
  }
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, "0");
  return { from: `${y}-${mm}-01`, to: `${y}-${mm}-${String(last).padStart(2, "0")}` };
}
