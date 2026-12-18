import type { AppState } from "./types";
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
  const ids = new Set(orders.map((o) => o.id));
  const num = new Map(orders.map((o) => [o.id, o.number]));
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
      .filter((p) => ids.has(p.orderId))
      .map<PartyLine>((p) => ({
        id: `p-${p.id}`, date: p.date, kind: "payment",
        text: [
          `${t("receiptNo")} ${p.receiptNo ?? "—"}`,
          // Paid by the engineer / office for this customer (0063), unless the note already says so.
          p.paidByReferrer && office(p.paidByReferrer) && !p.note.includes(office(p.paidByReferrer))
            ? `${t("paidByWho")} ${office(p.paidByReferrer)}`
            : "",
          p.note,
        ].filter(Boolean).join(" · "),
        ref: num.get(p.orderId) ?? "", orderId: p.orderId, debit: 0, credit: p.amount,
      })),
  ];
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
      .filter((sp) => byId.has(sp.purchaseId))
      .map<PartyLine>((sp) => {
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

/** A customer's sold jobs: value, paid, left — newest first. */
export function customerOrders(s: AppState, customerId: string) {
  return s.orders
    .filter((o) => o.customerId === customerId && isSold(o))
    .sort((a, b) => (a.date < b.date ? 1 : -1))
    .map((o) => ({ id: o.id, number: o.number, date: o.date, total: o.total, paid: o.paid, left: r2(o.total - o.paid) }));
}
