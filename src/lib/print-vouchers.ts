/**
 * Payment vouchers and receipts (0039), each kind with its own serial number:
 * expense voucher (إذن صرف), supplier voucher, salary receipt and custody
 * receipt. Same page layout as the customer receipt (print-docs): two copies
 * on one A4, one for whoever receives the money and one for the office.
 * Customer receipts and advance forms stay in print-docs.
 */
import type { AccountTransfer, AppState, Expense, PayrollEntry } from "./types";
import { arabicAmountWords, englishAmountWords } from "./amount-words";
import { day, esc, money, open, page } from "./print-docs";
import { hoursText, payrollSplit } from "./payroll-split";

type Lang = "ar" | "en";

const V = {
  ar: {
    expenseVoucher: "إذن صرف نقدية",
    supplierVoucher: "إذن صرف لمورد",
    salaryReceipt: "إيصال استلام مرتب",
    custodyOut: "إيصال تسليم عهدة",
    custodyBack: "إيصال رد عهدة",
    no: "رقم",
    date: "التاريخ",
    paidTo: "البيان",
    category: "التصنيف",
    job: "على شغلانة",
    obligation: "الالتزام",
    fromAccount: "من حساب",
    toAccount: "إلى حساب",
    custodyOf: "عهدة",
    supplier: "المورد",
    invoice: "الفاتورة",
    invoiceTotal: "قيمة الفاتورة",
    paidNow: "المدفوع بهذا الإذن",
    total: "الإجمالي",
    supplierLeft: "المتبقي للمورد بعد هذا الإذن",
    employee: "الموظف",
    role: "الوظيفة",
    month: "عن شهر",
    daysPresent: "أيام الحضور",
    base: "المرتب الأساسي",
    overtime: "أوفر تايم",
    otherAdd: "إضافات أخرى",
    late: "خصم تأخير",
    otherDeduction: "خصومات أخرى",
    advance: "قسط سلفة",
    net: "الصافي المستلم",
    paidOn: "تاريخ الصرف",
    holder: "صاحب العهدة",
    balanceAfter: "الباقي في العهدة بعدها",
    note: "ملاحظات",
    receiver: "توقيع المستلم",
    accountant: "المحاسب",
    partner: "الشريك",
    employeeSign: "توقيع الموظف",
    holderSign: "توقيع صاحب العهدة",
    officeCopy: "نسخة المكتب",
    receiverCopy: "نسخة المستلم",
  },
  en: {
    expenseVoucher: "Payment voucher",
    supplierVoucher: "Supplier payment voucher",
    salaryReceipt: "Salary receipt",
    custodyOut: "Custody handover receipt",
    custodyBack: "Custody return receipt",
    no: "No.",
    date: "Date",
    paidTo: "Description",
    category: "Category",
    job: "For job",
    obligation: "Obligation",
    fromAccount: "From account",
    toAccount: "To account",
    custodyOf: "Custody",
    supplier: "Supplier",
    invoice: "Invoice",
    invoiceTotal: "Invoice total",
    paidNow: "Paid by this voucher",
    total: "Total",
    supplierLeft: "Still owed to the supplier after this voucher",
    employee: "Employee",
    role: "Role",
    month: "For month",
    daysPresent: "Days present",
    base: "Base salary",
    overtime: "Overtime",
    otherAdd: "Other additions",
    late: "Lateness deduction",
    otherDeduction: "Other deductions",
    advance: "Advance installment",
    net: "Net received",
    paidOn: "Paid on",
    holder: "Custody holder",
    balanceAfter: "Left in custody after it",
    note: "Notes",
    receiver: "Receiver's signature",
    accountant: "Accountant",
    partner: "Partner",
    employeeSign: "Employee's signature",
    holderSign: "Holder's signature",
    officeCopy: "Office copy",
    receiverCopy: "Receiver's copy",
  },
} as const;

const words = (n: number, lang: Lang) => (lang === "ar" ? arabicAmountWords(n) : englishAmountWords(n));
const row = (k: string, v: string) => `<div class="row"><span class="k">${esc(k)}</span><span class="v">${v}</span></div>`;
const monthName = (m: string, lang: Lang) =>
  new Date(`${m}-01T00:00:00`).toLocaleDateString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { month: "long", year: "numeric" });
const accountLabel = (s: AppState, id: string | null | undefined, lang: Lang) => {
  const a = s.accounts.find((x) => x.id === id);
  if (!a) return "—";
  return a.kind === "custody" ? `${V[lang].custodyOf} ${a.holder || a.name}` : a.name;
};

/** Two copies (receiver, office) of one document, with a cut line between. */
function twoCopies(lang: Lang, one: (copy: string) => string): string {
  return `${one(V[lang].receiverCopy)}<div class="cut"></div>${one(V[lang].officeCopy)}`;
}

// ---------- expense voucher ----------

export function expenseVoucherHtml(s: AppState, e: Expense, lang: Lang): string | null {
  if (e.voucherNo == null) return null;
  const v = V[lang];
  const order = s.orders.find((o) => o.id === e.orderId);
  const customer = order ? s.customers.find((c) => c.id === order.customerId) : undefined;
  const obligation = s.fixedObligations.find((o) => o.id === e.obligationId);
  const fromCustody = s.accounts.find((a) => a.id === e.accountId)?.kind === "custody";
  const one = (copy: string) => `<div class="doc">
  %%HEADER%%
  <h1><span>${esc(v.expenseVoucher)}</span><span class="no">${esc(v.no)} ${e.voucherNo}</span></h1>
  ${row(v.date, esc(day(e.date, lang)))}
  ${row(v.paidTo, esc(e.description || "—"))}
  ${row(v.category, esc(e.category))}
  ${order ? row(v.job, `${esc(order.number)}${customer ? ` — ${esc(customer.name)}` : ""}`) : ""}
  ${obligation ? row(v.obligation, `${esc(obligation.name)}${e.obligationMonth ? ` — ${esc(monthName(e.obligationMonth, lang))}` : ""}`) : ""}
  ${row(v.fromAccount, esc(accountLabel(s, e.accountId, lang)))}
  <div class="amount">${esc(money(e.amount, lang))}</div>
  <div class="words">${esc(words(e.amount, lang))}</div>
  ${fromCustody
    ? `<div class="sign"><div>${esc(v.holderSign)}</div><div>${esc(v.accountant)}</div></div>`
    : `<div class="sign three"><div>${esc(v.receiver)}</div><div>${esc(v.accountant)}</div><div>${esc(v.partner)}</div></div>`}
  <div class="copy">${esc(copy)}</div>
</div>`;
  return page(lang, `${v.expenseVoucher} ${e.voucherNo}`, twoCopies(lang, one), s);
}

// ---------- supplier voucher ----------

/** Every part of the payment that carries this voucher number. */
export function supplierVoucherHtml(s: AppState, voucherNo: number, lang: Lang): string | null {
  const v = V[lang];
  const parts = s.supplierPayments.filter((p) => p.voucherNo === voucherNo);
  if (!parts.length) return null;
  const purchase = (id: string | null) => (id ? s.purchases.find((p) => p.id === id) : undefined);
  // An advance (0072) has its supplier and no invoice.
  const supplierId = parts[0].supplierId ?? purchase(parts[0].purchaseId)?.supplierId;
  const supplier = s.suppliers.find((x) => x.id === supplierId);
  const total = parts.reduce((a, p) => a + p.amount, 0);
  const date = parts[0].date;
  // Owed as of this voucher: its purchases up to that day, less every payment up to this number.
  const theirs = s.purchases.filter((p) => p.supplierId === supplierId);
  const ids = new Set(theirs.map((p) => p.id));
  const bought = theirs.filter((p) => p.date <= date).reduce((a, p) => a + p.total, 0);
  const paid = s.supplierPayments
    .filter((p) => (p.purchaseId ? ids.has(p.purchaseId) : p.supplierId === supplierId) && p.voucherNo != null && p.voucherNo <= voucherNo)
    .reduce((a, p) => a + p.amount, 0);
  const lines = parts
    .map((p) => {
      const pu = purchase(p.purchaseId);
      if (!pu && !p.purchaseId) {
        return `<tr><td class="n">${esc(lang === "ar" ? "دفعة مقدمة" : "Advance")}</td><td class="n">—</td><td class="n">${esc(money(p.amount, lang))}</td></tr>`;
      }
      return `<tr><td class="n">${esc(pu ? day(pu.date, lang) : "—")}</td><td class="n">${esc(money(pu?.total ?? 0, lang))}</td><td class="n">${esc(money(p.amount, lang))}</td></tr>`;
    })
    .join("");
  const note = parts.find((p) => p.note)?.note ?? "";
  const one = (copy: string) => `<div class="doc">
  %%HEADER%%
  <h1><span>${esc(v.supplierVoucher)}</span><span class="no">${esc(v.no)} ${voucherNo}</span></h1>
  ${row(v.date, esc(day(date, lang)))}
  ${row(v.supplier, esc(supplier?.name ?? "—"))}
  ${row(v.fromAccount, esc(accountLabel(s, parts[0].accountId, lang)))}
  <div class="amount">${esc(money(total, lang))}</div>
  <div class="words">${esc(words(total, lang))}</div>
  <table><thead><tr><th>${esc(v.invoice)}</th><th>${esc(v.invoiceTotal)}</th><th>${esc(v.paidNow)}</th></tr></thead>
  <tbody>${lines}</tbody></table>
  ${row(v.supplierLeft, esc(money(Math.max(0, bought - paid), lang)))}
  ${note ? row(v.note, esc(note)) : ""}
  <div class="sign three"><div>${esc(v.receiver)}</div><div>${esc(v.accountant)}</div><div>${esc(v.partner)}</div></div>
  <div class="copy">${esc(copy)}</div>
</div>`;
  return page(lang, `${v.supplierVoucher} ${voucherNo}`, twoCopies(lang, one), s);
}

// ---------- salary receipts ----------

/** One page (two copies) per paid salary; unpaid rows have no number and are skipped. */
export function salaryReceiptsHtml(s: AppState, entries: PayrollEntry[], lang: Lang): string | null {
  const v = V[lang];
  const paid = entries.filter((r) => r.voucherNo != null).sort((a, b) => (a.voucherNo ?? 0) - (b.voucherNo ?? 0));
  if (!paid.length) return null;
  const slip = (r: PayrollEntry) => {
    const e = s.employees.find((x) => x.id === r.employeeId);
    const sp = payrollSplit(r);
    const line = (k: string, amount: number, sign: "+" | "−" | "", extra = "") =>
      `<tr><td class="k">${esc(k)}${extra ? ` <span class="muted">(${esc(extra)})</span>` : ""}</td><td class="n">${sign && amount ? `${sign} ` : ""}${esc(money(amount, lang))}</td></tr>`;
    const lines = [
      line(v.base, sp.base, ""),
      sp.overtime ? line(v.overtime, sp.overtime, "+", hoursText(sp.otMin, lang)) : "",
      sp.otherAdd ? line(v.otherAdd, sp.otherAdd, "+") : "",
      sp.late ? line(v.late, sp.late, "−", hoursText(sp.lateMin, lang)) : "",
      sp.otherDeduction ? line(v.otherDeduction, sp.otherDeduction, "−") : "",
      sp.advance ? line(v.advance, sp.advance, "−") : "",
    ].join("");
    const one = (copy: string) => `<div class="doc">
  %%HEADER%%
  <h1><span>${esc(v.salaryReceipt)}</span><span class="no">${esc(v.no)} ${r.voucherNo}</span></h1>
  ${row(v.employee, esc(e?.name ?? "—"))}
  ${e?.role ? row(v.role, esc(e.role)) : ""}
  ${row(v.month, esc(monthName(r.month, lang)))}
  ${r.fromAttendance && r.daysPresent != null ? row(v.daysPresent, esc(r.daysPresent)) : ""}
  <table class="lines"><tbody>${lines}<tr class="net"><td>${esc(v.net)}</td><td class="n">${esc(money(sp.net, lang))}</td></tr></tbody></table>
  <div class="words" style="margin-top:6px">${esc(words(sp.net, lang))}</div>
  ${row(v.paidOn, `${esc(r.paidAt ? day(r.paidAt, lang) : "—")} — ${esc(v.fromAccount)}: ${esc(accountLabel(s, r.accountId, lang))}`)}
  <div class="sign"><div>${esc(v.employeeSign)}</div><div>${esc(v.accountant)}</div></div>
  <div class="copy">${esc(copy)}</div>
</div>`;
    return `<div class="slip">${twoCopies(lang, one)}</div>`;
  };
  const title = paid.length === 1 ? `${v.salaryReceipt} ${paid[0].voucherNo}` : `${v.salaryReceipt} — ${monthName(paid[0].month, lang)}`;
  return page(lang, title, paid.map(slip).join(""), s);
}

// ---------- custody receipt ----------

/** Handing custody over (into a custody account) or getting it back (out of one). */
export function custodyReceiptHtml(s: AppState, tr: AccountTransfer, lang: Lang): string | null {
  if (tr.voucherNo == null) return null;
  const v = V[lang];
  const to = s.accounts.find((a) => a.id === tr.toAccountId);
  const from = s.accounts.find((a) => a.id === tr.fromAccountId);
  const out = to?.kind === "custody";
  const custody = out ? to : from;
  if (!custody) return null;
  // What the holder had right after this receipt: transfers up to this number,
  // spending dated before this day.
  const moves = s.transfers.filter(
    (x) => (x.toAccountId === custody.id || x.fromAccountId === custody.id) && x.voucherNo != null && x.voucherNo <= tr.voucherNo!,
  );
  const spent = s.expenses.filter((e) => e.accountId === custody.id && e.date < tr.date).reduce((a, e) => a + e.amount, 0);
  const balance =
    custody.openingBalance +
    moves.reduce((a, x) => a + (x.toAccountId === custody.id ? x.amount : -(x.amount + (x.fee ?? 0))), 0) -
    spent;
  const title = out ? v.custodyOut : v.custodyBack;
  const one = (copy: string) => `<div class="doc">
  %%HEADER%%
  <h1><span>${esc(title)}</span><span class="no">${esc(v.no)} ${tr.voucherNo}</span></h1>
  ${row(v.date, esc(day(tr.date, lang)))}
  ${row(v.holder, esc(custody.holder || custody.name))}
  ${row(out ? v.fromAccount : v.toAccount, esc(accountLabel(s, out ? tr.fromAccountId : tr.toAccountId, lang)))}
  <div class="amount">${esc(money(tr.amount, lang))}</div>
  <div class="words">${esc(words(tr.amount, lang))}</div>
  ${row(v.balanceAfter, esc(money(balance, lang)))}
  ${tr.note ? row(v.note, esc(tr.note)) : ""}
  <div class="sign"><div>${esc(v.holderSign)}</div><div>${esc(v.accountant)}</div></div>
  <div class="copy">${esc(copy)}</div>
</div>`;
  return page(lang, `${title} ${tr.voucherNo}`, twoCopies(lang, one), s);
}

/** Opens the print window; false when the browser blocked it (or nothing to print). */
export function printHtml(html: string | null): boolean {
  return html ? open(html) : false;
}
