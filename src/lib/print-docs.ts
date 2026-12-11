/**
 * Printable business documents: cash receipt, customer statement, supplier
 * statement. Each builds a self-contained HTML page and opens the browser's
 * print dialog (where it can be saved as PDF) — same approach as the payroll
 * report, no dependencies.
 */
import type { AppState, EmployeeAdvance, Order, Payment } from "./types";
import { MIX, groupsOf, lineArea, lineTotal, quoteConfig, quoteTotals } from "./quote";
import { MESH_KEY, QUOTE_T } from "./i18n-quote";
import { SUPPLIER_LOGOS } from "./supplier-logos";
import { monthsFor } from "./advances";
import { isSold } from "./finance";
import { arabicAmountWords, englishAmountWords } from "./amount-words";
import { PRINT_MARK, brandName } from "./brand";

type T = (k: string) => string;

export const esc = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );

export const money = (n: number, lang: "ar" | "en") =>
  `${n.toLocaleString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${lang === "ar" ? "ج.م" : "EGP"}`;

export const day = (d: string, lang: "ar" | "en") =>
  new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
    day: "numeric", month: "long", year: "numeric",
  });

export function page(lang: "ar" | "en", title: string, body: string, s: AppState, size: "A4" | "A5" | "A4 landscape" = "A4"): string {
  const rtl = lang === "ar";
  const c = s.company;
  return `<!doctype html>
<html lang="${lang}" dir="${rtl ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8" />
<title>${esc(title)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700&display=swap" rel="stylesheet" />
<style>
  * { box-sizing: border-box; }
  body { font-family: Cairo, system-ui, sans-serif; color: #111827; margin: 0; font-size: 12px; }
  .doc { padding: 10mm 12mm; }
  header { display: flex; justify-content: space-between; align-items: flex-start;
           border-bottom: 2px solid #D4A23A; padding-bottom: 8px; margin-bottom: 12px; }
  .brand { display: flex; align-items: center; gap: 10px; }
  .brand img { height: 44px; width: auto; }
  .brand .nm { font-size: 17px; font-weight: 700; line-height: 1.25; }
  .contact { color: #6B7280; font-size: 11px; line-height: 1.5; text-align: ${rtl ? "left" : "right"}; }
  h1 { font-size: 16px; margin: 0 0 10px; display: flex; justify-content: space-between; }
  h1 .no { color: #B45309; }
  .row { display: flex; gap: 8px; margin: 6px 0; }
  .row .k { color: #6B7280; min-width: 110px; }
  .row .v { font-weight: 600; border-bottom: 1px dotted #9CA3AF; flex: 1; padding-bottom: 2px; }
  .amount { font-size: 20px; font-weight: 700; border: 2px solid #111827; padding: 6px 12px; display: inline-block; margin: 6px 0; }
  .words { background: #F7F8FA; padding: 6px 10px; border-radius: 4px; }
  .sign { display: flex; justify-content: space-between; margin-top: 26px; }
  .sign div { width: 40%; border-top: 1px solid #111827; text-align: center; padding-top: 4px; color: #374151; }
  .sign.three div { width: 28%; }
  .lines td.k { color: #374151; }
  .lines tr.net td { font-weight: 700; background: #FEF7E6; }
  .slip { page-break-after: always; }
  .slip:last-child { page-break-after: auto; }
  .copy { font-size: 10px; color: #6B7280; text-align: center; margin-top: 6px; }
  .cut { border-top: 1px dashed #9CA3AF; margin: 6mm 0; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; }
  th, td { border: 1px solid #E5E7EB; padding: 5px 7px; text-align: ${rtl ? "right" : "left"}; }
  th { background: #F7F8FA; font-weight: 600; }
  td.n { font-variant-numeric: tabular-nums; white-space: nowrap; }
  tfoot td { font-weight: 700; background: #FEF7E6; }
  .summary { display: flex; gap: 10px; margin: 8px 0; }
  .summary div { flex: 1; border: 1px solid #E5E7EB; border-radius: 6px; padding: 6px 10px; }
  .summary b { display: block; font-size: 15px; }
  .muted { color: #6B7280; }
  @page { size: ${size}; margin: 0; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
</style>
</head>
<body>
${body.replaceAll("%%HEADER%%", `<header>
  <div class="brand"><img src="${PRINT_MARK}" alt="" /><span class="nm">${esc(brandName(lang))}</span></div>
  <div class="contact">${esc(c.address)}${c.phone ? `<br />${esc(c.phone)}` : ""}</div>
</header>`)}
<script>window.addEventListener('load', function () { setTimeout(function () { window.print(); }, 500); });<\/script>
</body>
</html>`;
}

export function open(html: string): boolean {
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.open();
  w.document.write(html);
  w.document.close();
  return true;
}

// ---------------------------------------------------------------------------
// Cash receipt — two copies on one A4: original for the customer, copy for us.
// ---------------------------------------------------------------------------
export function printReceipt(s: AppState, p: Payment, t: T, lang: "ar" | "en"): boolean {
  const html = receiptHtml(s, p, t, lang);
  return html ? open(html) : false;
}

export function receiptHtml(s: AppState, p: Payment, t: T, lang: "ar" | "en"): string | null {
  if (p.status !== "confirmed" || !p.receiptNo) return null;
  const order = s.orders.find((o) => o.id === p.orderId);
  const customer = s.customers.find((c) => c.id === order?.customerId);
  const account = s.accounts.find((a) => a.id === p.accountId);
  const receivedBy = s.users.find((u) => u.id === (p.reviewedBy ?? p.createdBy))?.name ?? "";
  // Remaining AS OF this payment, so a reprint months later shows the same
  // figure the customer was given that day.
  const paidUpTo = s.payments
    .filter((x) => x.orderId === p.orderId && x.receiptNo != null && x.receiptNo <= p.receiptNo!)
    .reduce((a, x) => a + x.amount, 0);
  const remaining = order ? Math.max(0, order.total - paidUpTo - (order.openingPaid ?? 0)) : 0;
  const words = lang === "ar" ? arabicAmountWords(p.amount) : englishAmountWords(p.amount);

  const one = (copy: string) => `<div class="doc">
  %%HEADER%%
  <h1><span>${esc(t("cashReceipt"))}</span><span class="no">${esc(t("receiptNo"))} ${p.receiptNo}</span></h1>
  <div class="row"><span class="k">${esc(t("date"))}</span><span class="v">${esc(day(p.date, lang))}</span></div>
  <div class="row"><span class="k">${esc(t("receivedFrom"))}</span><span class="v">${esc(customer?.name ?? "—")}${customer?.customerNo ? ` — ${esc(t("customerNo"))} ${customer.customerNo}` : ""}${customer?.mobile ? ` — ${esc(customer.mobile)}` : ""}</span></div>
  <div class="amount">${esc(money(p.amount, lang))}</div>
  <div class="words">${esc(words)}</div>
  <div class="row"><span class="k">${esc(t("forOrder"))}</span><span class="v">${esc(order?.number ?? "—")}${order ? ` — ${esc(t("orderTotal"))}: ${esc(money(order.total, lang))} · ${esc(t("remaining"))}: ${esc(money(remaining, lang))}` : ""}</span></div>
  <div class="row"><span class="k">${esc(t("paymentMethod"))}</span><span class="v">${esc(account ? `${account.name}` : "—")}</span></div>
  ${p.note ? `<div class="row"><span class="k">${esc(t("notes"))}</span><span class="v">${esc(p.note)}</span></div>` : ""}
  <div class="sign"><div>${esc(t("receiver"))}${receivedBy ? `: ${esc(receivedBy)}` : ""}</div><div>${esc(t("customerSignature"))}</div></div>
  <div class="copy">${esc(copy)}</div>
</div>`;

  return page(lang, `${t("cashReceipt")} ${p.receiptNo}`,
    `${one(t("originalCopy"))}<div class="cut"></div>${one(t("officeCopy"))}`, s);
}

// ---------------------------------------------------------------------------
// Statements: dated lines with a running balance.
// ---------------------------------------------------------------------------
interface Line { date: string; text: string; debit: number; credit: number }

function statement(
  s: AppState, t: T, lang: "ar" | "en",
  title: string, party: string, partyContact: string,
  debitLabel: string, creditLabel: string, lines: Line[],
): string {
  lines.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  let bal = 0;
  const rows = lines.map((l) => {
    bal += l.debit - l.credit;
    return `<tr>
      <td class="n">${esc(day(l.date, lang))}</td>
      <td>${esc(l.text)}</td>
      <td class="n">${l.debit ? esc(money(l.debit, lang)) : ""}</td>
      <td class="n">${l.credit ? esc(money(l.credit, lang)) : ""}</td>
      <td class="n">${esc(money(bal, lang))}</td>
    </tr>`;
  }).join("");
  const debit = lines.reduce((a, l) => a + l.debit, 0);
  const credit = lines.reduce((a, l) => a + l.credit, 0);
  const today = new Date().toISOString().slice(0, 10);

  return page(lang, `${title} — ${party}`, `<div class="doc">
  %%HEADER%%
  <h1><span>${esc(title)}</span><span class="muted">${esc(day(today, lang))}</span></h1>
  <div class="row"><span class="k">${esc(t("name"))}</span><span class="v">${esc(party)}${partyContact ? ` — ${esc(partyContact)}` : ""}</span></div>
  <div class="summary">
    <div>${esc(debitLabel)}<b>${esc(money(debit, lang))}</b></div>
    <div>${esc(creditLabel)}<b>${esc(money(credit, lang))}</b></div>
    <div>${esc(t("balanceDue"))}<b>${esc(money(debit - credit, lang))}</b></div>
  </div>
  ${lines.length === 0 ? `<p class="muted">${esc(t("noMovements"))}</p>` : `<table>
    <thead><tr><th>${esc(t("date"))}</th><th>${esc(t("description"))}</th><th>${esc(debitLabel)}</th><th>${esc(creditLabel)}</th><th>${esc(t("balance"))}</th></tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr><td colspan="2">${esc(t("total"))}</td><td class="n">${esc(money(debit, lang))}</td><td class="n">${esc(money(credit, lang))}</td><td class="n">${esc(money(debit - credit, lang))}</td></tr></tfoot>
  </table>`}
</div>`, s);
}

/** What the customer was invoiced (sold jobs) against what they paid (confirmed). */
export function printCustomerStatement(s: AppState, customerId: string, t: T, lang: "ar" | "en"): boolean {
  const html = customerStatementHtml(s, customerId, t, lang);
  return html ? open(html) : false;
}

export function customerStatementHtml(s: AppState, customerId: string, t: T, lang: "ar" | "en"): string | null {
  const c = s.customers.find((x) => x.id === customerId);
  if (!c) return null;
  const orders = s.orders.filter((o) => o.customerId === customerId && isSold(o));
  const orderIds = new Set(orders.map((o) => o.id));
  const lines: Line[] = [
    ...orders.map((o) => ({ date: o.date, text: `${t("orderNumber")} ${o.number}`, debit: o.total, credit: 0 })),
    // Paid before go-live (0032): no receipt from this system, but it was paid.
    ...orders
      .filter((o) => (o.openingPaid ?? 0) > 0)
      .map((o) => ({ date: o.date, text: `${t("openingPaid")} · ${o.number}`, debit: 0, credit: o.openingPaid ?? 0 })),
    ...s.payments
      .filter((p) => orderIds.has(p.orderId))
      .map((p) => ({
        date: p.date,
        text: `${t("receiptNo")} ${p.receiptNo ?? "—"} · ${s.orders.find((o) => o.id === p.orderId)?.number ?? ""}${p.note ? ` · ${p.note}` : ""}`,
        debit: 0,
        credit: p.amount,
      })),
  ];
  const who = c.customerNo ? `${c.name} — ${t("customerNo")} ${c.customerNo}` : c.name;
  return statement(s, t, lang, t("customerStatement"), who, c.mobile, t("invoiced"), t("paid"), lines);
}

/** What we bought from the supplier against what we paid them. */
export function printSupplierStatement(s: AppState, supplierId: string, t: T, lang: "ar" | "en"): boolean {
  const sup = s.suppliers.find((x) => x.id === supplierId);
  if (!sup) return false;
  const purchases = s.purchases.filter((p) => p.supplierId === supplierId);
  const ids = new Set(purchases.map((p) => p.id));
  const lines: Line[] = [
    ...purchases.map((p) => ({
      date: p.date,
      text: p.isOpening ? t("openingBalanceTag") : `${t("purchase")}${p.notes ? ` · ${p.notes}` : ""}`,
      debit: p.total,
      credit: 0,
    })),
    ...s.supplierPayments
      .filter((sp) => ids.has(sp.purchaseId))
      .map((sp) => ({ date: sp.date, text: `${t("payment")}${sp.note ? ` · ${sp.note}` : ""}`, debit: 0, credit: sp.amount })),
  ];
  return open(statement(s, t, lang, t("supplierStatement"), sup.name, sup.phone ?? "", t("purchasesLabel"), t("paid"), lines));
}

// ---------------------------------------------------------------------------
// Employee advance form (0033) — one A5 sheet the employee signs on receipt.
// ---------------------------------------------------------------------------
export function printAdvanceForm(s: AppState, a: EmployeeAdvance, t: T, lang: "ar" | "en"): boolean {
  const emp = s.employees.find((e) => e.id === a.employeeId);
  const words = lang === "ar" ? arabicAmountWords(a.amount) : englishAmountWords(a.amount);
  const monthLabel = (m: string) =>
    new Date(`${m}-01T00:00:00`).toLocaleDateString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { month: "long", year: "numeric" });

  const plan = a.repayMethod === "salary"
    ? `${t("repaySalary")} — ${t("installment")}: ${money(a.installment ?? 0, lang)} × ${monthsFor(a.amount, a.installment ?? 0)} — ${t("startMonth")}: ${a.startMonth ? monthLabel(a.startMonth) : "—"}`
    : t("repayCash");
  const consent = a.repayMethod === "salary" ? t("advanceConsentSalary") : t("advanceConsentCash");

  const body = `<div class="doc">
  %%HEADER%%
  <h1><span>${esc(t("advanceForm"))}</span><span class="no">${esc(t("advanceNo"))} ${a.advanceNo}</span></h1>
  <div class="row"><span class="k">${esc(t("date"))}</span><span class="v">${esc(day(a.date, lang))}</span></div>
  <div class="row"><span class="k">${esc(t("name"))}</span><span class="v">${esc(emp?.name ?? "—")}</span></div>
  <div class="row"><span class="k">${esc(t("role"))}</span><span class="v">${esc(emp?.role || "—")}</span></div>
  <div class="amount">${esc(money(a.amount, lang))}</div>
  <div class="words">${esc(words)}</div>
  <div class="row"><span class="k">${esc(t("advanceReason"))}</span><span class="v">${esc(a.reason || "—")}</span></div>
  <div class="row"><span class="k">${esc(t("repayMethod"))}</span><span class="v">${esc(plan)}</span></div>
  <p style="margin:14px 0 0;line-height:1.8">${esc(consent)}</p>
  <div class="sign" style="margin-top:34px">
    <div>${esc(t("employeeSignature"))}<br /><span class="muted">${esc(t("date"))}: ____ / ____ / ________</span></div>
    <div>${esc(t("accountantSignature"))}</div>
  </div>
</div>`;
  return open(page(lang, `${t("advanceForm")} ${a.advanceNo}`, body, s, "A5"));
}

// ---------------------------------------------------------------------------
// Quotation built in the app (0034) — A4 landscape, laid out like the old
// Excel sheet: lines, totals, payment split, terms, notes, material makers.
// ---------------------------------------------------------------------------
/**
 * "lines": price per m² and total on every line.
 * "average": no prices on the lines, only the average price per m² under them.
 */
export type QuotePrintMode = "lines" | "average";

export function printQuotation(s: AppState, order: Order, t: T, lang: "ar" | "en", mode: QuotePrintMode = "lines"): boolean {
  const q = order.quote;
  if (!q) return false;
  const cfg = quoteConfig(s.company);
  const c = s.customers.find((x) => x.id === order.customerId);
  const tot = quoteTotals(q);
  const m3 = (n: number) => n.toLocaleString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 3 });
  const mm = (n: number) => String(Math.round(n));
  const yes = (b: boolean) => (b ? "✓" : "—");
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const meshText = (m: any) => (m === true ? "✓" : !m || m === "none" ? "—" : QUOTE_T[lang][MESH_KEY[m as keyof typeof MESH_KEY]] ?? "—");
  // Profile and colour are printed once at the top; "mix" prints them above each group (0035).
  const lines0 = q.lines[0];
  const profile = q.profile ?? lines0?.profile ?? "";
  const profileColor = q.profileColor ?? lines0?.profileColor ?? "";
  const mixP = profile === MIX;
  const grouped = mixP || profileColor === MIX;
  const avg = mode === "average";
  const COLS = avg ? 11 : 13;
  const tq = QUOTE_T[lang];

  const row = (l: (typeof q.lines)[number]) => `<tr>
    <td class="n">${l.poz}</td>
    <td>${esc(l.location)}${l.notes ? `<div style="font-size:9px;color:#666">${esc(l.notes)}</div>` : ""}</td>
    <td>${esc(l.type)}</td>
    <td class="n">${mm(l.width)}</td>
    <td class="n">${mm(l.height)}</td>
    <td class="n">${l.count}</td>
    <td class="n">${m3(lineArea(l))}</td>
    <td>${esc(l.glass === "double" ? t("glassDouble") : t("glassSingle"))}</td>
    <td>${esc(l.glassColor)}</td>
    <td class="n">${l.glass === "double" ? yes(l.georgian) : "—"}</td>
    <td class="n">${esc(meshText(l.mesh))}</td>
    ${avg ? "" : `<td class="n">${esc(money(l.price, lang))}</td>
    <td class="n">${esc(money(lineTotal(l), lang))}</td>`}
  </tr>`;
  const rows = grouped
    ? groupsOf(q.lines.map((l) => ({ ...l, group: l.group ?? 0 })))
        .map((g) => {
          const f = q.lines[g.idx[0]];
          const label = [mixP ? f.profile : "", f.profileColor].filter(Boolean).join(" · ");
          return `<tr class="grp"><td colspan="${COLS}">${esc(label)}</td></tr>${g.idx.map((i) => row(q.lines[i])).join("")}`;
        })
        .join("")
    : q.lines.map(row).join("");

  const lines = (text: string) => text.split("\n").map((x) => x.trim()).filter(Boolean);
  const terms = lines(cfg.terms).map((x) => `<li>${esc(x)}</li>`).join("");
  const notes = lines(cfg.notes).map((x) => `<li>${esc(x)}</li>`).join("");
  const payLabels = [t("payAdvance"), t("payBeforeInstall"), t("payAfterInstall")];
  const pays = q.split.map((pct, i) => `<div>${esc(payLabels[i])} (${pct}%)<b>${esc(money(tot.payments[i], lang))}</b></div>`).join("");

  const body = `<div class="doc q">
  <style>
    .q { font-size: 10.5px; padding: 8mm 10mm; }
    .q table th, .q table td { padding: 3px 4px; }
    .q .meta { display: flex; gap: 18px; flex-wrap: wrap; margin-bottom: 6px; }
    .q .meta span b { margin-inline-start: 4px; }
    .q .totals { display: flex; justify-content: space-between; gap: 12px; margin-top: 8px; align-items: flex-start; }
    .q .totals table { width: auto; min-width: 260px; margin: 0; }
    .q ol, .q ul { margin: 4px 0; padding-inline-start: 18px; line-height: 1.6; }
    .q .cols { display: flex; gap: 16px; margin-top: 8px; }
    .q .cols > div { flex: 1; }
    .q .logos { display: flex; gap: 22px; align-items: center; justify-content: center; margin-top: 10px; }
    .q .logos img { height: 30px; width: auto; }
    .q .valid { color: #B91C1C; font-weight: 700; margin-top: 6px; }
    .q tr.grp td { background: #F3F4F6; font-weight: 700; }
  </style>
  %%HEADER%%
  <h1><span>${esc(t("quotationTitle"))}</span><span class="no">${esc(order.number)}</span></h1>
  <div class="meta">
    <span>${esc(t("customer"))}:<b>${esc(c?.name ?? "—")}</b></span>
    ${c?.customerNo ? `<span>${esc(t("customerNo"))}:<b>${c.customerNo}</b></span>` : ""}
    ${c?.mobile ? `<span>${esc(t("mobile"))}:<b>${esc(c.mobile)}</b></span>` : ""}
    ${c?.address ? `<span>${esc(t("address"))}:<b>${esc(c.address)}</b></span>` : ""}
    <span>${esc(t("date"))}:<b>${esc(day(order.date, lang))}</b></span>
    <span>${esc(t("validUntil"))}:<b>${esc(day(q.validUntil, lang))}</b></span>
    ${!mixP && profile ? `<span>${esc(t("profile"))}:<b>${esc(profile)}</b></span>` : ""}
    ${!grouped && profileColor ? `<span>${esc(t("profileColor"))}:<b>${esc(profileColor)}</b></span>` : ""}
  </div>
  <table>
    <thead><tr>
      <th>${esc(t("poz"))}</th><th>${esc(t("location"))}</th><th>${esc(t("windowType"))}</th>
      <th>${esc(t("widthM"))}</th><th>${esc(t("heightM"))}</th><th>${esc(t("count"))}</th><th>${esc(t("area"))}</th>
      <th>${esc(t("glass"))}</th><th>${esc(t("glassColor"))}</th><th>${esc(t("georgian"))}</th>
      <th>${esc(t("mesh"))}</th>
      ${avg ? "" : `<th>${esc(t("pricePerM2"))}</th><th>${esc(t("lineTotal"))}</th>`}
    </tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr>
      <td colspan="5">${esc(t("total"))}</td><td class="n">${tot.count}</td><td class="n">${m3(tot.area)}</td>
      ${avg ? `<td colspan="4"></td>` : `<td colspan="5"></td><td class="n">${esc(money(tot.linesTotal, lang))}</td>`}
    </tr></tfoot>
  </table>
  <div class="totals">
    <div class="summary" style="flex:1">${pays}</div>
    <table>
      ${avg ? `<tr><td>${esc(t("totalArea"))}</td><td class="n">${m3(tot.area)} ${esc(t("sqm"))}</td></tr>
      <tr><td>${esc(tq.avgPerM2)}</td><td class="n">${esc(money(tot.avgPerM2, lang))}</td></tr>` : ""}
      <tr><td>${esc(t("unitsTotal"))}</td><td class="n">${esc(money(tot.linesTotal, lang))}</td></tr>
      ${tot.discount > 0 ? `<tr><td>${esc(tq.discount)}${q.discountType !== "amount" ? ` (${q.discount}%)` : ""}</td><td class="n">− ${esc(money(tot.discount, lang))}</td></tr>` : ""}
      <tr><td>${esc(t("transportInstall"))}</td><td class="n">${esc(money(q.transport || 0, lang))}</td></tr>
      <tr><td><b>${esc(t("grandTotal"))}</b></td><td class="n"><b>${esc(money(tot.grandTotal, lang))}</b></td></tr>
    </table>
  </div>
  <div class="valid">${esc(t("quoteValidNote"))} ${esc(day(q.validUntil, lang))}</div>
  <div class="cols">
    ${terms ? `<div><b>${esc(t("contractTerms"))}</b><ol>${terms}</ol></div>` : ""}
    ${notes ? `<div><b>${esc(t("specNotes"))}</b><ul>${notes}</ul></div>` : ""}
  </div>
  <div class="logos">${SUPPLIER_LOGOS.map((src) => `<img src="${src}" alt="" />`).join("")}</div>
</div>`;
  return open(page(lang, `${t("quotationTitle")} ${order.number}`, body, s, "A4 landscape"));
}
