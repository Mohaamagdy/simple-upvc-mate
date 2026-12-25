/**
 * Helpers around the money assistant that are not about reading a message:
 * what a saved card can print / share / undo, the morning brief, finding a
 * voucher by its number and a person's recent movements.
 */
import type { AppState } from "./types";
import { isSold } from "./finance";
import { addMonths, dueRows, salariesLeft } from "./obligations";
import { shortages, waitingWithStock } from "./materials";
import { arabicAmountWords, englishAmountWords } from "./amount-words";
import { payrollNet } from "./advances";
import { custodyAccountOf, custodyBalance, orderLabel, type MoneyKind } from "./money-bot";
import { brandName } from "./brand";
import { addDaysISO, cairoDay, fmtDate, fmtMoney, todayISO } from "./format";

type Lang = "ar" | "en";

// ---------- print / share references ----------

/** What a saved card can print: the record is looked up again at print time. */
export type PrintRef =
  | { doc: "receipt"; id: string }
  | { doc: "advance"; id: string }
  | { doc: "expense"; id: string }
  | { doc: "supplier"; id: string }
  | { doc: "custody"; id: string }
  | { doc: "salary"; ids: string[] };

/** What a saved card created, so it can be taken back. */
export type UndoRef =
  | { t: "expense"; id: string }
  | { t: "payment"; id: string }
  | { t: "supplierPayments"; ids: string[] }
  | { t: "transfer"; id: string }
  | { t: "advance"; id: string }
  | { t: "obligation"; id: string }
  /** paid = rows that existed and were marked paid; created = rows the card added. */
  | { t: "salary"; paid: string[]; created: string[] }
  | { t: "purchase"; id: string; payments: string[] }
  | { t: "supplier"; id: string }
  | { t: "drawing"; id: string };

export interface UndoEntry {
  /** The chat message (card) it came from. */
  key: string;
  kind: MoneyKind;
  label: string;
  at: string;
  ref: UndoRef;
  undone?: boolean;
}

const UNDO_MAX = 40;

export function loadUndo(storageKey: string): UndoEntry[] {
  try {
    return (JSON.parse(localStorage.getItem(storageKey) ?? "null") as UndoEntry[] | null) ?? [];
  } catch {
    return [];
  }
}

export function saveUndo(storageKey: string, list: UndoEntry[]) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(list.slice(-UNDO_MAX)));
  } catch {
    /* storage full: undo just won't reach that far */
  }
}

/** Is what the entry created still in the data (not deleted from its page meanwhile)? */
export function undoStillThere(s: AppState, r: UndoRef): boolean {
  switch (r.t) {
    case "expense":
      return s.expenses.some((x) => x.id === r.id);
    case "payment":
      return s.payments.some((x) => x.id === r.id);
    case "supplierPayments":
      return r.ids.some((id) => s.supplierPayments.some((x) => x.id === id));
    case "transfer":
      return s.transfers.some((x) => x.id === r.id);
    case "advance":
      return s.advances.some((x) => x.id === r.id);
    case "obligation":
      return s.fixedObligations.some((x) => x.id === r.id);
    case "salary":
      return [...r.paid, ...r.created].some((id) => s.payroll.some((x) => x.id === id && x.paidAt));
    case "purchase":
      return s.purchases.some((x) => x.id === r.id);
    case "supplier":
      return s.suppliers.some((x) => x.id === r.id);
    case "drawing":
      return s.capitalMovements.some((x) => x.id === r.id);
  }
}

/** Which kinds "امسح آخر مصروف" etc. may pick. */
export const UNDO_FAMILY: Record<string, MoneyKind[]> = {
  expense: ["expense", "obligationPay", "custodySpend"],
  collect: ["collect"],
  supplier: ["supplier", "purchase", "supplierAdd"],
  custody: ["custodyOut", "custodyBack", "custodySpend"],
  advance: ["advance"],
  drawing: ["drawing"],
  salary: ["salary"],
  purchase: ["purchase"],
  obligation: ["obligationAdd", "obligationPay"],
};

export function lastUndoable(s: AppState, list: UndoEntry[], family: string | null): UndoEntry | null {
  const kinds = family ? UNDO_FAMILY[family] : null;
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i];
    if (e.undone) continue;
    if (kinds && !kinds.includes(e.kind)) continue;
    if (undoStillThere(s, e.ref)) return e;
  }
  return null;
}

// ---------- WhatsApp ----------

/** Egyptian mobile → international digits for wa.me ("01001234567" → "201001234567"). */
export function waPhone(phone: string | null | undefined): string | null {
  const d = (phone ?? "").replace(/[^\d]/g, "");
  if (!d) return null;
  if (/^01\d{9}$/.test(d)) return `2${d}`;
  if (/^1\d{9}$/.test(d)) return `20${d}`;
  if (/^0020\d+$/.test(d)) return d.slice(2);
  return d.length >= 10 ? d : null;
}

/** A WhatsApp link with the text ready; with no number WhatsApp asks whom to send it to. */
export function waLink(phone: string | null, text: string): string {
  const p = waPhone(phone);
  return `https://wa.me/${p ?? ""}?text=${encodeURIComponent(text)}`;
}

const W = {
  ar: {
    receipt: "إيصال استلام نقدية رقم",
    gotFrom: "استلمنا من",
    forOrder: "عن تعاقد",
    orderLeft: "المتبقي على التعاقد",
    supplier: "إذن صرف لمورد رقم",
    paidTo: "دفعنا لـ",
    supplierLeft: "المتبقي لكم بعد الدفعة دي",
    expense: "إذن صرف نقدية رقم",
    about: "البيان",
    salary: "إيصال استلام مرتب رقم",
    month: "عن شهر",
    net: "الصافي",
    custodyOut: "إيصال تسليم عهدة رقم",
    custodyBack: "إيصال رد عهدة رقم",
    to: "لـ",
    from: "من",
    custodyLeft: "الباقي في العهدة",
    advance: "سلفة رقم",
    installment: "بتتخصم شهرياً",
    amount: "المبلغ",
    date: "التاريخ",
    thanks: "شكراً لتعاملكم معنا",
  },
  en: {
    receipt: "Cash receipt no.",
    gotFrom: "Received from",
    forOrder: "For order",
    orderLeft: "Remaining on the order",
    supplier: "Supplier payment voucher no.",
    paidTo: "Paid to",
    supplierLeft: "Remaining to you after this payment",
    expense: "Expense voucher no.",
    about: "For",
    salary: "Salary receipt no.",
    month: "Month",
    net: "Net",
    custodyOut: "Custody handover no.",
    custodyBack: "Custody return no.",
    to: "to",
    from: "from",
    custodyLeft: "Left in custody",
    advance: "Advance no.",
    installment: "Deducted monthly",
    amount: "Amount",
    date: "Date",
    thanks: "Thank you for dealing with us",
  },
};

const words = (n: number, lang: Lang) => (lang === "ar" ? arabicAmountWords(n) : englishAmountWords(n));

/** The text and the number to send a saved document to on WhatsApp, or null if it's gone. */
export function shareOf(s: AppState, ref: PrintRef, lang: Lang): { phone: string | null; text: string } | null {
  const w = W[lang];
  const sign = brandName(lang);
  const amountLine = (n: number) => `${w.amount}: ${fmtMoney(n)} (${words(n, lang)})`;
  switch (ref.doc) {
    case "receipt": {
      const p = s.payments.find((x) => x.id === ref.id);
      if (!p) return null;
      const o = s.orders.find((x) => x.id === p.orderId);
      const c = o ? s.customers.find((x) => x.id === o.customerId) : undefined;
      return {
        phone: c?.mobile ?? null,
        text: [
          `${w.receipt} ${p.receiptNo ?? "—"}`,
          `${w.gotFrom}: ${c?.name ?? "—"}`,
          amountLine(p.amount),
          o ? `${w.forOrder}: ${o.number}` : "",
          `${w.date}: ${fmtDate(p.date)}`,
          o ? `${w.orderLeft}: ${fmtMoney(Math.max(0, o.total - o.paid))}` : "",
          "",
          `${w.thanks} — ${sign}`,
        ].filter((x, i, a) => x !== "" || a[i - 1] !== "").join("\n"),
      };
    }
    case "supplier": {
      const first = s.supplierPayments.find((x) => x.id === ref.id);
      if (!first) return null;
      const parts = first.voucherNo ? s.supplierPayments.filter((x) => x.voucherNo === first.voucherNo) : [first];
      const pur = s.purchases.find((x) => x.id === first.purchaseId);
      const sup = pur ? s.suppliers.find((x) => x.id === pur.supplierId) : undefined;
      const left = sup ? s.purchases.filter((x) => x.supplierId === sup.id).reduce((a, x) => a + Math.max(0, x.total - x.paid), 0) : 0;
      const total = parts.reduce((a, x) => a + x.amount, 0);
      return {
        phone: sup?.phone ?? null,
        text: [
          `${w.supplier} ${first.voucherNo ?? "—"}`,
          `${w.paidTo}${sup?.name ?? "—"}`,
          amountLine(total),
          `${w.date}: ${fmtDate(first.date)}`,
          `${w.supplierLeft}: ${fmtMoney(left)}`,
          "",
          sign,
        ].join("\n"),
      };
    }
    case "expense": {
      const e = s.expenses.find((x) => x.id === ref.id);
      if (!e) return null;
      return {
        phone: null,
        text: [`${w.expense} ${e.voucherNo ?? "—"}`, `${w.about}: ${[e.category, e.description].filter(Boolean).join(" — ")}`, amountLine(e.amount), `${w.date}: ${fmtDate(e.date)}`, "", sign].join("\n"),
      };
    }
    case "custody": {
      const tr = s.transfers.find((x) => x.id === ref.id);
      if (!tr) return null;
      const to = s.accounts.find((a) => a.id === tr.toAccountId);
      const from = s.accounts.find((a) => a.id === tr.fromAccountId);
      const out = to?.kind === "custody";
      const holderAcct = out ? to : from;
      return {
        phone: null,
        text: [
          `${out ? w.custodyOut : w.custodyBack} ${tr.voucherNo ?? "—"}`,
          `${out ? w.to : w.from} ${holderAcct?.holder || holderAcct?.name || "—"}`,
          amountLine(tr.amount),
          `${w.date}: ${fmtDate(tr.date)}`,
          holderAcct ? `${w.custodyLeft}: ${fmtMoney(custodyBalance(s, holderAcct.id))}` : "",
          "",
          sign,
        ].join("\n"),
      };
    }
    case "advance": {
      const a = s.advances.find((x) => x.id === ref.id);
      if (!a) return null;
      const e = s.employees.find((x) => x.id === a.employeeId);
      return {
        phone: null,
        text: [`${w.advance} ${a.advanceNo}`, `${e?.name ?? "—"}`, amountLine(a.amount), a.installment ? `${w.installment}: ${fmtMoney(a.installment)}` : "", `${w.date}: ${fmtDate(a.date)}`, "", sign].filter(Boolean).join("\n"),
      };
    }
    case "salary": {
      const rows = s.payroll.filter((x) => ref.ids.includes(x.id) && x.paidAt);
      if (!rows.length) return null;
      const lines = rows.map((r) => {
        const e = s.employees.find((x) => x.id === r.employeeId);
        return `${w.salary} ${r.voucherNo ?? "—"} — ${e?.name ?? "—"} — ${w.net}: ${fmtMoney(Math.max(0, payrollNet(r)))}`;
      });
      return { phone: null, text: [...lines, `${w.month}: ${rows[0].month}`, "", sign].join("\n") };
    }
  }
}

// ---------- morning brief ----------

export interface Brief {
  obligations: { id: string; name: string; left: number; dueDate: string; month: string; overdue: boolean }[];
  salaries: { month: string; amount: number } | null;
  customers: { orderId: string; label: string; owe: number }[];
  customersCount: number;
  customersTotal: number;
  shortages: number;
  waiting: number;
  pendingRequests: number;
}

/** What needs doing soon: shown once a day when the assistant opens, and on request. */
export function morningBrief(s: AppState, today = todayISO()): Brief {
  const month = today.slice(0, 7);
  const soon = new Date(`${today}T00:00:00`);
  soon.setDate(soon.getDate() + 7);
  const soonISO = `${soon.getFullYear()}-${String(soon.getMonth() + 1).padStart(2, "0")}-${String(soon.getDate()).padStart(2, "0")}`;
  const months = soonISO.slice(0, 7) === month ? [addMonths(month, -1), month] : [addMonths(month, -1), month, soonISO.slice(0, 7)];
  const obligations = months
    .flatMap((m) => dueRows(s, m))
    .filter((r) => r.left > 0.005 && r.dueDate <= soonISO && r.obligation.startMonth <= r.month)
    .map((r) => ({ id: r.obligation.id, name: r.obligation.name, left: r.left, dueDate: r.dueDate, month: r.month, overdue: r.dueDate < today }));

  const prev = addMonths(month, -1);
  const hasPrevPayroll = s.payroll.some((r) => r.month === prev);
  const left = hasPrevPayroll ? salariesLeft(s, prev) : 0;

  // Installed (or installing) and still owing: the money we should be chasing.
  const owing = s.orders
    .filter((o) => isSold(o) && (o.status === "completed" || o.status === "installing") && o.total - o.paid > 0.005)
    .map((o) => ({ orderId: o.id, label: orderLabel(s, o), owe: o.total - o.paid }))
    .sort((a, b) => b.owe - a.owe);

  return {
    obligations,
    salaries: left > 0.005 ? { month: prev, amount: left } : null,
    customers: owing.slice(0, 5),
    customersCount: owing.length,
    customersTotal: owing.reduce((a, x) => a + x.owe, 0),
    shortages: shortages(s).length,
    waiting: waitingWithStock(s).length,
    pendingRequests: s.paymentRequests.filter((p) => p.status === "pending").length,
  };
}

export const briefEmpty = (b: Brief) =>
  !b.obligations.length && !b.salaries && !b.customersCount && !b.shortages && !b.waiting && !b.pendingRequests;

// ---------- documents by number, a person's movements ----------

export type DocKind = "expense" | "supplier" | "salary" | "custody" | "receipt" | "advance";

export interface DocRow {
  date: string;
  label: string;
  amount: number;
  /** In (to us) or out. */
  dir: "in" | "out";
  ref: PrintRef;
}

const D = {
  ar: { expense: "إذن صرف", supplier: "إذن مورد", salary: "إيصال مرتب", custodyOut: "تسليم عهدة", custodyBack: "رد عهدة", receipt: "إيصال تحصيل", advance: "سلفة" },
  en: { expense: "Expense voucher", supplier: "Supplier voucher", salary: "Salary receipt", custodyOut: "Custody handover", custodyBack: "Custody return", receipt: "Receipt", advance: "Advance" },
};

function expenseRow(s: AppState, id: string, lang: Lang): DocRow | null {
  const e = s.expenses.find((x) => x.id === id);
  if (!e) return null;
  return { date: e.date, label: `${D[lang].expense} ${e.voucherNo ?? ""} · ${[e.category, e.description].filter(Boolean).join(" — ")}`, amount: e.amount, dir: "out", ref: { doc: "expense", id: e.id } };
}

function custodyRow(s: AppState, id: string, lang: Lang): DocRow | null {
  const tr = s.transfers.find((x) => x.id === id);
  if (!tr) return null;
  const to = s.accounts.find((a) => a.id === tr.toAccountId);
  const out = to?.kind === "custody";
  const holder = (out ? to : s.accounts.find((a) => a.id === tr.fromAccountId))?.holder ?? "";
  return { date: tr.date, label: `${out ? D[lang].custodyOut : D[lang].custodyBack} ${tr.voucherNo ?? ""} · ${holder}`, amount: tr.amount, dir: out ? "out" : "in", ref: { doc: "custody", id: tr.id } };
}

function supplierRow(s: AppState, voucherNo: number | null | undefined, firstId: string, lang: Lang): DocRow | null {
  const first = s.supplierPayments.find((x) => x.id === firstId);
  if (!first) return null;
  const parts = voucherNo ? s.supplierPayments.filter((x) => x.voucherNo === voucherNo) : [first];
  const pur = s.purchases.find((x) => x.id === first.purchaseId);
  const sup = pur ? s.suppliers.find((x) => x.id === pur.supplierId) : undefined;
  return { date: first.date, label: `${D[lang].supplier} ${voucherNo ?? ""} · ${sup?.name ?? "—"}`, amount: parts.reduce((a, x) => a + x.amount, 0), dir: "out", ref: { doc: "supplier", id: first.id } };
}

function receiptRow(s: AppState, id: string, lang: Lang): DocRow | null {
  const p = s.payments.find((x) => x.id === id);
  if (!p) return null;
  const o = p.orderId ? s.orders.find((x) => x.id === p.orderId) : undefined;
  const advanceOf = !p.orderId ? s.customers.find((c) => c.id === p.customerId)?.name : undefined;
  return { date: p.date, label: `${D[lang].receipt} ${p.receiptNo ?? ""} · ${o ? orderLabel(s, o) : advanceOf ? `${advanceOf} · ${lang === "ar" ? "دفعة مقدمة" : "advance"}` : "—"}`, amount: p.amount, dir: "in", ref: { doc: "receipt", id: p.id } };
}

function salaryRow(s: AppState, id: string, lang: Lang): DocRow | null {
  const r = s.payroll.find((x) => x.id === id);
  if (!r?.paidAt) return null;
  const e = s.employees.find((x) => x.id === r.employeeId);
  return { date: cairoDay(r.paidAt), label: `${D[lang].salary} ${r.voucherNo ?? ""} · ${e?.name ?? "—"} · ${r.month}`, amount: Math.max(0, payrollNet(r)), dir: "out", ref: { doc: "salary", ids: [r.id] } };
}

function advanceRow(s: AppState, id: string, lang: Lang): DocRow | null {
  const a = s.advances.find((x) => x.id === id);
  if (!a || a.isOpening) return null;
  const e = s.employees.find((x) => x.id === a.employeeId);
  return { date: a.date, label: `${D[lang].advance} ${a.advanceNo} · ${e?.name ?? "—"}`, amount: a.amount, dir: "out", ref: { doc: "advance", id: a.id } };
}

/** "إيصال مصروف 15" → the document(s) with that number. */
export function findDoc(s: AppState, doc: DocKind, no: number, lang: Lang): DocRow[] {
  const keep = (r: DocRow | null): r is DocRow => !!r;
  switch (doc) {
    case "expense":
      return s.expenses.filter((x) => x.voucherNo === no).map((x) => expenseRow(s, x.id, lang)).filter(keep);
    case "supplier": {
      const first = s.supplierPayments.find((x) => x.voucherNo === no);
      return first ? [supplierRow(s, no, first.id, lang)].filter(keep) : [];
    }
    case "salary":
      return s.payroll.filter((x) => x.voucherNo === no).map((x) => salaryRow(s, x.id, lang)).filter(keep);
    case "custody":
      return s.transfers.filter((x) => x.voucherNo === no).map((x) => custodyRow(s, x.id, lang)).filter(keep);
    case "receipt":
      return s.payments.filter((x) => x.receiptNo === no && x.status === "confirmed").map((x) => receiptRow(s, x.id, lang)).filter(keep);
    case "advance":
      return s.advances.filter((x) => x.advanceNo === no).map((x) => advanceRow(s, x.id, lang)).filter(keep);
  }
}

export type Party = { type: "customer" | "supplier" | "employee"; id: string; name: string };

/** The last movements with someone, newest first, each printable. */
export function partyMoves(s: AppState, party: Party, lang: Lang, limit = 10): DocRow[] {
  const rows: (DocRow | null)[] = [];
  if (party.type === "customer") {
    const orders = new Set(s.orders.filter((o) => o.customerId === party.id).map((o) => o.id));
    for (const p of s.payments)
      if ((p.orderId ? orders.has(p.orderId) : p.customerId === party.id) && p.status === "confirmed") rows.push(receiptRow(s, p.id, lang));
  } else if (party.type === "supplier") {
    const purchases = new Set(s.purchases.filter((p) => p.supplierId === party.id).map((p) => p.id));
    const seen = new Set<string>();
    for (const p of s.supplierPayments) {
      if (!(p.purchaseId ? purchases.has(p.purchaseId) : p.supplierId === party.id)) continue;
      const k = p.voucherNo ? `v${p.voucherNo}` : p.id;
      if (seen.has(k)) continue;
      seen.add(k);
      rows.push(supplierRow(s, p.voucherNo, p.id, lang));
    }
  } else {
    for (const a of s.advances) if (a.employeeId === party.id) rows.push(advanceRow(s, a.id, lang));
    for (const r of s.payroll) if (r.employeeId === party.id) rows.push(salaryRow(s, r.id, lang));
    const acct = custodyAccountOf(s, party.name);
    if (acct) {
      for (const tr of s.transfers) if (tr.voucherNo && (tr.toAccountId === acct.id || tr.fromAccountId === acct.id)) rows.push(custodyRow(s, tr.id, lang));
      for (const e of s.expenses) if (e.accountId === acct.id) rows.push(expenseRow(s, e.id, lang));
    }
  }
  return rows
    .filter((r): r is DocRow => !!r)
    .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
    .slice(0, limit);
}

// ---------- frequent shortcuts ----------

export interface Shortcut {
  key: string;
  kind: "expense" | "supplier";
  /** expense: the category; supplier: the supplier id. */
  value: string;
  label: string;
}

/** The movements typed most in the last 60 days, as one-tap buttons. */
export function frequentShortcuts(s: AppState, lang: Lang, today = todayISO()): Shortcut[] {
  const sinceISO = addDaysISO(today, -60);
  const custody = new Set(s.accounts.filter((a) => a.kind === "custody").map((a) => a.id));
  const cats = new Map<string, number>();
  for (const e of s.expenses) {
    if (e.date < sinceISO || e.obligationId || (e.accountId && custody.has(e.accountId)) || !e.category) continue;
    cats.set(e.category, (cats.get(e.category) ?? 0) + 1);
  }
  const sups = new Map<string, number>();
  const seen = new Set<string>();
  for (const p of s.supplierPayments) {
    if (p.date < sinceISO) continue;
    const k = p.voucherNo ? `v${p.voucherNo}` : p.id;
    if (seen.has(k)) continue;
    seen.add(k);
    const sup = s.purchases.find((x) => x.id === p.purchaseId)?.supplierId;
    if (sup) sups.set(sup, (sups.get(sup) ?? 0) + 1);
  }
  const top = (m: Map<string, number>, n: number) => [...m.entries()].filter(([, c]) => c >= 2).sort((a, b) => b[1] - a[1]).slice(0, n);
  return [
    ...top(cats, 3).map(([cat]) => ({ key: `e:${cat}`, kind: "expense" as const, value: cat, label: lang === "ar" ? `مصروف ${cat}` : `${cat} expense` })),
    ...top(sups, 2).map(([id]) => {
      const name = s.suppliers.find((x) => x.id === id)?.name ?? "—";
      return { key: `s:${id}`, kind: "supplier" as const, value: id, label: lang === "ar" ? `دفعة لـ${name}` : `Pay ${name}` };
    }),
  ];
}

