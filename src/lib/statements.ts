import type { AppState, Order, Payment } from "./types";
import { isSold } from "./finance";
import { referrerLabel } from "./referrers";

/**
 * Customer and supplier statements (كشف حساب): every invoice and payment of
 * one party, balance brought forward at the start of the period, the running
 * balance after each line, and the closing balance. Debit is what they were
 * invoiced (customer) / what we bought (supplier); credit is what was paid.
 */
type T = (k: string) => string;

export interface PartyLine {
  id: string;
  date: string;
  kind: "invoice" | "payment";
  text: string;
  /** Order number, receipt / voucher number, supplier invoice number. */
  ref: string;
  /** Customer lines: the job this line belongs to. */
  orderId?: string;
  /**
   * Part of an advance applied to this job (0072). Shown only when the
   * statement is filtered to one job: on the full statement the advance
   * itself is already the credit, so showing this too would count it twice.
   */
  jobOnly?: boolean;
  debit: number;
  credit: number;
}

export interface PartyStatement {
  opening: number;
  lines: (PartyLine & { running: number })[];
  debit: number;
  credit: number;
  closing: number;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

export function customerLines(s: AppState, customerId: string, t: T): PartyLine[] {
  const orders = s.orders.filter((o) => o.customerId === customerId && isSold(o));
  // Money in shows from the day it came: a deposit on an open quotation too,
  // not only once the quotation became a job.
  const quotes = s.orders.filter((o) => o.customerId === customerId && o.status === "quotation");
  const ids = new Set([...orders, ...quotes].map((o) => o.id));
  const num = new Map([...orders, ...quotes].map((o) => [o.id, o.number]));
  const isQuote = new Set(quotes.map((o) => o.id));
  const receiptOf = new Map(s.payments.map((p) => [p.id, p.receiptNo]));
  const office = (id: string) => referrerLabel((s.referrers ?? []).find((r) => r.id === id));
  return [
    ...orders.map<PartyLine>((o) => ({
      id: `o-${o.id}`, date: o.date, kind: "invoice", text: `${t("orderNumber")} ${o.number}`,
      ref: o.number, orderId: o.id, debit: o.total, credit: 0,
    })),
    // Paid before go-live (0032): no receipt from this system, but it was paid.
    ...orders
      .filter((o) => (o.openingPaid ?? 0) > 0)
      .map<PartyLine>((o) => ({
        id: `op-${o.id}`, date: o.date, kind: "payment", text: t("openingPaid"),
        ref: o.number, orderId: o.id, debit: 0, credit: o.openingPaid ?? 0,
      })),
    ...s.payments
      .filter((p): p is typeof p & { orderId: string } => !!p.orderId && ids.has(p.orderId))
      .map<PartyLine>((p) => ({
        id: `p-${p.id}`, date: p.date, kind: "payment",
        text: [
          `${t("receiptNo")} ${p.receiptNo ?? "—"}`,
          isQuote.has(p.orderId) ? `${t("quoteDeposit")} ${num.get(p.orderId) ?? ""}` : "",
          // Paid by the engineer / office for this customer (0063), unless the note already says so.
          p.paidByReferrer && office(p.paidByReferrer) && !p.note.includes(office(p.paidByReferrer))
            ? `${t("paidByWho")} ${office(p.paidByReferrer)}`
            : "",
          p.note,
        ].filter(Boolean).join(" · "),
        ref: num.get(p.orderId) ?? "", orderId: p.orderId, debit: 0, credit: p.amount,
      })),
    // Advances (0072): the customer's money before there was a job.
    ...s.payments
      .filter((p) => !p.orderId && p.customerId === customerId)
      .map<PartyLine>((p) => ({
        id: `p-${p.id}`, date: p.date, kind: "payment",
        text: [`${t("receiptNo")} ${p.receiptNo ?? "—"}`, t("advancePayment"), p.note].filter(Boolean).join(" · "),
        ref: "", debit: 0, credit: p.amount,
      })),
    ...(s.paymentAllocations ?? [])
      .filter((a) => ids.has(a.orderId))
      .map<PartyLine>((a) => ({
        id: `pa-${a.id}`, date: a.date, kind: "payment",
        text: [`${t("fromAdvance")} ${t("receiptNo")} ${receiptOf.get(a.paymentId) ?? "—"}`, a.note].filter(Boolean).join(" · "),
        ref: num.get(a.orderId) ?? "", orderId: a.orderId, debit: 0, credit: a.amount, jobOnly: true,
      })),
  ];
}

/** One job's lines, or the full statement (where an applied advance counts once). */
export function linesFor(lines: PartyLine[], orderId?: string): PartyLine[] {
  return orderId ? lines.filter((l) => l.orderId === orderId) : lines.filter((l) => !l.jobOnly);
}

export function supplierLines(s: AppState, supplierId: string, t: T): PartyLine[] {
  const purchases = s.purchases.filter((p) => p.supplierId === supplierId);
  const byId = new Map(purchases.map((p) => [p.id, p]));
  return [
    ...purchases.map<PartyLine>((p) => ({
      id: `pu-${p.id}`, date: p.date, kind: "invoice",
      text: p.isOpening ? t("openingBalanceTag") : [t("purchase"), p.notes.split("\n")[0]].filter(Boolean).join(" · "),
      ref: p.invoiceNo ?? "", debit: p.total, credit: 0,
    })),
    ...s.supplierPayments
      .filter((sp) => (sp.purchaseId ? byId.has(sp.purchaseId) : sp.supplierId === supplierId))
      .map<PartyLine>((sp) => {
        if (!sp.purchaseId) {
          // Advance (0072): paid before his invoice.
          return {
            id: `sp-${sp.id}`, date: sp.date, kind: "payment",
            text: [sp.voucherNo ? `${t("payment")} ${sp.voucherNo}` : t("payment"), t("advancePayment"), sp.note].filter(Boolean).join(" · "),
            ref: "", debit: 0, credit: sp.amount,
          };
        }
        const inv = byId.get(sp.purchaseId)?.invoiceNo;
        return {
          id: `sp-${sp.id}`, date: sp.date, kind: "payment",
          text: [sp.voucherNo ? `${t("payment")} ${sp.voucherNo}` : t("payment"), sp.note].filter(Boolean).join(" · "),
          ref: inv ? `${t("invoiceNoShort")} ${inv}` : "", debit: 0, credit: sp.amount,
        };
      }),
  ];
}

/**
 * `from`/`to` are YYYY-MM-DD, inclusive; an empty `from` means from the very
 * first line. Same day: invoices before payments, so the balance never dips
 * below zero for a job paid the day it was sold.
 */
export function partyStatement(all: PartyLine[], from: string, to: string): PartyStatement {
  const sorted = [...all].sort(
    (a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.kind === "invoice" ? 0 : 1) - (b.kind === "invoice" ? 0 : 1)),
  );
  let opening = 0;
  let running = 0;
  let debit = 0;
  let credit = 0;
  const lines: PartyStatement["lines"] = [];
  for (const l of sorted) {
    if (from && l.date < from) {
      opening += l.debit - l.credit;
      running = opening;
      continue;
    }
    if (to && l.date > to) continue;
    running += l.debit - l.credit;
    debit += l.debit;
    credit += l.credit;
    lines.push({ ...l, running: r2(running) });
  }
  opening = r2(opening);
  return { opening, lines, debit: r2(debit), credit: r2(credit), closing: r2(opening + debit - credit) };
}

/**
 * The figures on a customer / supplier card: the same lines as the full
 * statement, so the card always matches it. `balance` is what they still owe
 * (customer) / what we still owe (supplier); below zero means money in credit,
 * e.g. an advance not yet applied or a deposit on an open quotation.
 */
export function partyTotals(lines: PartyLine[]) {
  const full = linesFor(lines);
  const debit = full.reduce((a, l) => a + l.debit, 0);
  const credit = full.reduce((a, l) => a + l.credit, 0);
  return { lines: full.length, debit: r2(debit), credit: r2(credit), balance: r2(debit - credit) };
}

/**
 * partyTotals of every customer in one pass: each one's own orders and payments
 * go through customerLines, not the whole book once per customer.
 */
export function customerTotals(s: AppState): Map<string, ReturnType<typeof partyTotals>> {
  const own = new Map<string, { orders: Order[]; payments: Payment[] }>(s.customers.map((c) => [c.id, { orders: [], payments: [] }]));
  const owner = new Map(s.orders.map((o) => [o.id, o.customerId]));
  for (const o of s.orders) own.get(o.customerId)?.orders.push(o);
  for (const p of s.payments) own.get((p.orderId ? owner.get(p.orderId) : p.customerId) ?? "")?.payments.push(p);
  // Applied advances are left out: they only show on a single job's statement.
  return new Map([...own].map(([id, x]) => [id, partyTotals(customerLines({ ...s, ...x, paymentAllocations: [] }, id, (k) => k))]));
}

/** A customer's sold jobs: value, paid, left — newest first. */
export function customerOrders(s: AppState, customerId: string) {
  return s.orders
    .filter((o) => o.customerId === customerId && isSold(o))
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .map((o) => ({ id: o.id, number: o.number, date: o.date, total: o.total, paid: o.paid, left: r2(o.total - o.paid) }));
}
