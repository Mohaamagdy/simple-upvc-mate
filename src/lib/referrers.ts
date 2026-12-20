import type { AppState, OrderStatus, Referrer } from "./types";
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

// ---------- the office / engineer statement (round 7) ----------

/** Which jobs the statement shows: every sold job, one status, or open quotes. */
export type RefStatusFilter = "" | "quotes" | OrderStatus;
export type RefPayer = "" | "office" | "customer";
export type RefSort = "newest" | "oldest" | "left" | "total";

export interface RefFilters {
  /** YYYY-MM-DD, inclusive; empty = no limit. Jobs by their date, payments by theirs. */
  from?: string;
  to?: string;
  customerId?: string;
  status?: RefStatusFilter;
  /** Only jobs with money still owed. */
  owingOnly?: boolean;
  /** Jobs that this payer paid part of, and payments by this payer. */
  payer?: RefPayer;
  sort?: RefSort;
}

export interface RefJob {
  id: string;
  number: string;
  date: string;
  status: OrderStatus;
  customerId: string;
  customerName: string;
  /** false = an open quotation (counts in no money total). */
  sold: boolean;
  total: number;
  paid: number;
  /** Of `paid`: what the office paid for this job (0063). */
  paidByOffice: number;
  /** Of `paid`: what the customer paid (incl. paid before go-live). */
  paidByCustomer: number;
  left: number;
}

export interface RefPayment {
  id: string;
  date: string;
  amount: number;
  orderId: string;
  orderNumber: string;
  customerName: string;
  byOffice: boolean;
  receiptNo: number | null;
  note: string;
}

export interface RefStatement {
  jobs: RefJob[];
  payments: RefPayment[];
  totals: {
    customers: number;
    sold: number;
    paidByOffice: number;
    paidByCustomers: number;
    left: number;
    openQuotes: number;
    openQuotesValue: number;
    /** Sum of the payments shown (by date, in the period). */
    paymentsShown: number;
  };
}

const inPeriod = (d: string, f: RefFilters) => (!f.from || d >= f.from) && (!f.to || d <= f.to);

export function referrerStatement(
  s: Pick<AppState, "customers" | "orders" | "payments">,
  referrerId: string,
  f: RefFilters = {},
): RefStatement {
  const custs = s.customers.filter((c) => c.referrerId === referrerId && (!f.customerId || c.id === f.customerId));
  const name = new Map(custs.map((c) => [c.id, c.name]));
  const orders = s.orders.filter((o) => name.has(o.customerId));
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const officeByOrder = new Map<string, number>();
  for (const p of s.payments) {
    if (p.paidByReferrer === referrerId && p.orderId && orderById.has(p.orderId))
      officeByOrder.set(p.orderId, (officeByOrder.get(p.orderId) ?? 0) + p.amount);
  }
  const statusOk = (o: (typeof orders)[number]) =>
    f.status === "quotes" ? isPipeline(o) : f.status ? o.status === f.status : isSold(o);

  const jobs: RefJob[] = orders
    .filter((o) => statusOk(o) && inPeriod(o.date, f))
    .map((o) => {
      const sold = isSold(o);
      const office = r2(Math.min(officeByOrder.get(o.id) ?? 0, o.paid));
      return {
        id: o.id,
        number: o.number,
        date: o.date,
        status: o.status,
        customerId: o.customerId,
        customerName: name.get(o.customerId) ?? "",
        sold,
        total: r2(o.total),
        paid: sold ? r2(o.paid) : 0,
        paidByOffice: sold ? office : 0,
        paidByCustomer: sold ? r2(o.paid - office) : 0,
        left: sold ? r2(o.total - o.paid) : 0,
      };
    })
    .filter((j) => !f.owingOnly || j.left > 0.005)
    .filter((j) => (f.payer === "office" ? j.paidByOffice > 0.005 : f.payer === "customer" ? j.paidByCustomer > 0.005 : true));

  const sort = f.sort ?? "newest";
  jobs.sort((a, b) =>
    sort === "oldest" ? (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)
    : sort === "left" ? b.left - a.left
    : sort === "total" ? b.total - a.total
    : a.date < b.date ? 1 : a.date > b.date ? -1 : 0,
  );

  const payments: RefPayment[] = s.payments
    .filter((p): p is typeof p & { orderId: string } => {
      const o = p.orderId ? orderById.get(p.orderId) : undefined;
      if (!o || !inPeriod(p.date, f)) return false;
      if (f.status && f.status !== "quotes" && o.status !== f.status) return false;
      const byOffice = p.paidByReferrer === referrerId;
      return f.payer === "office" ? byOffice : f.payer === "customer" ? !byOffice : true;
    })
    .map((p) => {
      const o = orderById.get(p.orderId)!;
      return {
        id: p.id,
        date: p.date,
        amount: p.amount,
        orderId: p.orderId,
        orderNumber: o.number,
        customerName: name.get(o.customerId) ?? "",
        byOffice: p.paidByReferrer === referrerId,
        receiptNo: p.receiptNo ?? null,
        note: p.note,
      };
    })
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));

  const soldJobs = jobs.filter((j) => j.sold);
  const open = orders.filter((o) => isPipeline(o) && inPeriod(o.date, f));
  return {
    jobs,
    payments,
    totals: {
      customers: new Set(jobs.map((j) => j.customerId)).size,
      sold: r2(soldJobs.reduce((a, j) => a + j.total, 0)),
      paidByOffice: r2(soldJobs.reduce((a, j) => a + j.paidByOffice, 0)),
      paidByCustomers: r2(soldJobs.reduce((a, j) => a + j.paidByCustomer, 0)),
      left: r2(soldJobs.reduce((a, j) => a + j.left, 0)),
      openQuotes: open.length,
      openQuotesValue: r2(open.reduce((a, o) => a + o.total, 0)),
      paymentsShown: r2(payments.reduce((a, p) => a + p.amount, 0)),
    },
  };
}

/** Jobs of this office's customers with money owed, oldest first: where an office payment goes. */
export function referrerOwingJobs(s: Pick<AppState, "customers" | "orders">, referrerId: string) {
  const name = new Map(s.customers.filter((c) => c.referrerId === referrerId).map((c) => [c.id, c.name]));
  return s.orders
    .filter((o) => name.has(o.customerId) && isSold(o) && o.total - o.paid > 0.005)
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .map((o) => ({ id: o.id, number: o.number, date: o.date, customerName: name.get(o.customerId) ?? "", left: r2(o.total - o.paid) }));
}

/** Fill the oldest jobs first with `amount`; what does not fit stays out. */
export function splitOldestFirst(jobs: { id: string; left: number }[], amount: number): Record<string, number> {
  let rest = r2(amount);
  const out: Record<string, number> = {};
  for (const j of jobs) {
    if (rest <= 0.005) break;
    const take = r2(Math.min(j.left, rest));
    out[j.id] = take;
    rest = r2(rest - take);
  }
  return out;
}
