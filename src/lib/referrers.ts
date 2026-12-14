import type { AppState, Referrer } from "./types";
import { isPipeline, isSold } from "./finance";

/**
 * Engineers and design offices (0045). We quote them a lower price and they
 * resell, so there is no commission: what matters is knowing, for every
 * customer, whose customer it is, and how much work each one brings.
 */

/** "م. أحمد" / "مكتب الريادة" — how the tag reads next to a customer. */
export function referrerLabel(r: Pick<Referrer, "name" | "kind"> | null | undefined, lang: "ar" | "en" = "ar"): string {
  if (!r) return "";
  if (lang === "en") return r.kind === "office" ? `${r.name} (office)` : `Eng. ${r.name}`;
  if (r.kind === "office") return /^مكتب/.test(r.name) ? r.name : `مكتب ${r.name}`;
  return /^(م\.|م\/|مهندس|المهندس|د\.)/.test(r.name) ? r.name : `م. ${r.name}`;
}

export const referrerOf = (s: Pick<AppState, "referrers" | "customers">, customerId: string | null | undefined) => {
  const c = customerId ? s.customers.find((x) => x.id === customerId) : null;
  return c?.referrerId ? s.referrers.find((r) => r.id === c.referrerId) ?? null : null;
};

export interface ReferrerStats {
  customers: number;
  jobs: number;
  sold: number;
  paid: number;
  left: number;
  openQuotes: number;
  openQuotesValue: number;
  /** Latest order date, "" when none. */
  lastOrder: string;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function referrerStats(s: Pick<AppState, "customers" | "orders">, referrerId: string): ReferrerStats {
  const ids = new Set(s.customers.filter((c) => c.referrerId === referrerId).map((c) => c.id));
  const os = s.orders.filter((o) => ids.has(o.customerId));
  const sold = os.filter(isSold);
  const open = os.filter(isPipeline);
  return {
    customers: ids.size,
    jobs: sold.length,
    sold: r2(sold.reduce((a, o) => a + o.total, 0)),
    paid: r2(sold.reduce((a, o) => a + o.paid, 0)),
    left: r2(sold.reduce((a, o) => a + o.total - o.paid, 0)),
    openQuotes: open.length,
    openQuotesValue: r2(open.reduce((a, o) => a + o.total, 0)),
    lastOrder: os.reduce((a, o) => (o.date > a ? o.date : a), ""),
  };
}
