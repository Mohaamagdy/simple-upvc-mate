/**
 * Printable business documents: cash receipt, customer statement, supplier
 * statement. Each builds a self-contained HTML page and opens the browser's
 * print dialog (where it can be saved as PDF) — same approach as the payroll
 * report, no dependencies.
 */
import { todayISO } from "./format";
import type { AppState, EmployeeAdvance, Order, Payment, Quote, QuoteConfig } from "./types";
import { MIX, fmtArea, groupsOf, hasHandle, lineArea, lineTotal, looseText, quoteConfig, quoteTotals } from "./quote";
import { printedOptions } from "./quote-options";
import { EXTRA_KEY, HANDLE_KEY, MESH_KEY, QUOTE_T, TURN_KEY } from "./i18n-quote";
import { LOGO_EMAPEN, LOGO_SAINT_GOBAIN, LOGO_VORNE } from "./supplier-logos";
import { drawClearanceOf, layoutOf, straightOf, withClearance } from "./window-shape";
import { windowSvg } from "./window-svg";
import { monthsFor } from "./advances";
import { arabicAmountWords, englishAmountWords } from "./amount-words";
import { customerLines, customerOrders, linesFor, partyStatement, supplierLines, type PartyStatement } from "./statements";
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
  const order = p.orderId ? s.orders.find((o) => o.id === p.orderId) : undefined;
  // An advance (0072) has its customer and no job.
  const customer = s.customers.find((c) => c.id === (p.customerId ?? order?.customerId));
  const account = s.accounts.find((a) => a.id === p.accountId);
  const receivedBy = s.users.find((u) => u.id === (p.reviewedBy ?? p.createdBy))?.name ?? "";
  // Remaining AS OF this payment, so a reprint months later shows the same
  // figure the customer was given that day.
  const paidUpTo = s.payments
    .filter((x) => !!p.orderId && x.orderId === p.orderId && x.receiptNo != null && x.receiptNo <= p.receiptNo!)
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
  <div class="row"><span class="k">${esc(t("forOrder"))}</span><span class="v">${esc(order?.number ?? (p.orderId ? "—" : t("advancePayment")))}${order ? ` — ${esc(t("orderTotal"))}: ${esc(money(order.total, lang))} · ${esc(t("remaining"))}: ${esc(money(remaining, lang))}` : ""}</span></div>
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
export interface StatementOpts {
  /** YYYY-MM-DD, inclusive; empty = from the first line. */
  from?: string;
  to?: string;
  /** Customer only: one job. */
  orderId?: string;
}

function statement(
  s: AppState, t: T, lang: "ar" | "en",
  title: string, party: string, partyContact: string,
  debitLabel: string, creditLabel: string, st: PartyStatement, opts: StatementOpts, extra = "",
): string {
  const rows = st.lines.map((l) => `<tr>
      <td class="n">${esc(day(l.date, lang))}</td>
      <td>${esc(l.text)}${l.ref && !l.text.includes(l.ref) ? ` <span class="muted"><bdi>(${esc(l.ref)})</bdi></span>` : ""}</td>
      <td class="n">${l.debit ? esc(money(l.debit, lang)) : ""}</td>
      <td class="n">${l.credit ? esc(money(l.credit, lang)) : ""}</td>
      <td class="n">${esc(money(l.running, lang))}</td>
    </tr>`).join("");
  const today = todayISO();
  const period = opts.from || opts.to
    ? `${opts.from ? day(opts.from, lang) : "…"} — ${day(opts.to || today, lang)}`
    : "";
  const openingRow = opts.from
    ? `<tr><td></td><td><b>${esc(t("periodOpening"))}</b></td><td></td><td></td><td class="n"><b>${esc(money(st.opening, lang))}</b></td></tr>`
    : "";

  return page(lang, `${title} — ${party}`, `<div class="doc">
  %%HEADER%%
  <h1><span>${esc(title)}</span><span class="muted">${esc(day(today, lang))}</span></h1>
  <div class="row"><span class="k">${esc(t("name"))}</span><span class="v">${esc(party)}${partyContact ? ` — ${esc(partyContact)}` : ""}</span></div>
  ${period ? `<div class="row"><span class="k">${esc(t("period"))}</span><span class="v">${esc(period)}</span></div>` : ""}
  <div class="summary">
    ${opts.from ? `<div>${esc(t("periodOpening"))}<b>${esc(money(st.opening, lang))}</b></div>` : ""}
    <div>${esc(debitLabel)}<b>${esc(money(st.debit, lang))}</b></div>
    <div>${esc(creditLabel)}<b>${esc(money(st.credit, lang))}</b></div>
    <div>${esc(t("balanceDue"))}<b>${esc(money(st.closing, lang))}</b></div>
  </div>
  ${st.lines.length === 0 && !opts.from ? `<p class="muted">${esc(t("noMovements"))}</p>` : `<table>
    <thead><tr><th>${esc(t("date"))}</th><th>${esc(t("description"))}</th><th>${esc(debitLabel)}</th><th>${esc(creditLabel)}</th><th>${esc(t("balance"))}</th></tr></thead>
    <tbody>${openingRow}${rows}</tbody>
    <tfoot><tr><td colspan="2">${esc(t("total"))}</td><td class="n">${esc(money(st.debit, lang))}</td><td class="n">${esc(money(st.credit, lang))}</td><td class="n">${esc(money(st.closing, lang))}</td></tr></tfoot>
  </table>`}
  ${extra}
</div>`, s);
}

/** What the customer was invoiced (sold jobs) against what they paid (confirmed). */
export function printCustomerStatement(s: AppState, customerId: string, t: T, lang: "ar" | "en", opts: StatementOpts = {}): boolean {
  const html = customerStatementHtml(s, customerId, t, lang, opts);
  return html ? open(html) : false;
}

export function customerStatementHtml(s: AppState, customerId: string, t: T, lang: "ar" | "en", opts: StatementOpts = {}): string | null {
  const c = s.customers.find((x) => x.id === customerId);
  if (!c) return null;
  const lines = linesFor(customerLines(s, customerId, t), opts.orderId);
  const st = partyStatement(lines, opts.from ?? "", opts.to ?? "");
  // Per-job summary: which job still owes what (all jobs, or the one chosen).
  const jobs = customerOrders(s, customerId).filter((o) => !opts.orderId || o.id === opts.orderId);
  const extra = jobs.length > 1
    ? `<h2 style="font-size:13px;margin:16px 0 6px">${esc(t("perOrder"))}</h2><table>
    <thead><tr><th>${esc(t("orderNumber"))}</th><th>${esc(t("date"))}</th><th>${esc(t("total"))}</th><th>${esc(t("paid"))}</th><th>${esc(t("remaining"))}</th></tr></thead>
    <tbody>${jobs.map((o) => `<tr><td>${esc(o.number)}</td><td class="n">${esc(day(o.date, lang))}</td><td class="n">${esc(money(o.total, lang))}</td><td class="n">${esc(money(o.paid, lang))}</td><td class="n">${esc(money(o.left, lang))}</td></tr>`).join("")}</tbody>
  </table>`
    : "";
  const who = c.customerNo ? `${c.name} — ${t("customerNo")} ${c.customerNo}` : c.name;
  return statement(s, t, lang, t("customerStatement"), who, c.mobile, t("invoiced"), t("paid"), st, opts, extra);
}

/** What we bought from the supplier against what we paid them. */
export function printSupplierStatement(s: AppState, supplierId: string, t: T, lang: "ar" | "en", opts: StatementOpts = {}): boolean {
  const sup = s.suppliers.find((x) => x.id === supplierId);
  if (!sup) return false;
  const st = partyStatement(supplierLines(s, supplierId, t), opts.from ?? "", opts.to ?? "");
  return open(statement(s, t, lang, t("supplierStatement"), sup.name, sup.phone ?? "", t("purchasesLabel"), t("paid"), st, opts));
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

/** The glass column: سنجل / دبل / بانل. */
const glassWordOf = (t: T, g: string | undefined) => (g === "panel" ? t("glassPanel") : g === "double" ? t("glassDouble") : t("glassSingle"));

/** Which option to print, on a quotation that has them: its id, or "all" (each from a new page). Missing = the main one. */
export type OptionPick = string;

export function printQuotation(s: AppState, order: Order, t: T, lang: "ar" | "en", mode: QuotePrintMode = "lines", pick?: OptionPick): boolean {
  const html = quotationHtml(s, order, t, lang, mode, pick);
  return html ? open(html) : false;
}

export function quotationHtml(s: AppState, order: Order, t: T, lang: "ar" | "en", mode: QuotePrintMode = "lines", pick?: OptionPick): string | null {
  if (!order.quote) return null;
  const c = s.customers.find((x) => x.id === order.customerId);
  const printed = printedOptions(order.quote, QUOTE_T[lang].mix, pick);
  const body = printed.map((x) => quotationBody(s, order, x.quote, x.name, t, lang, mode)).join("");
  // Saved as PDF from the browser, the title is the file name: the customer's name first.
  const what = printed.length === 1 && printed[0].name ? ` - ${printed[0].name}` : "";
  return page(lang, `${c?.name ? `${c.name} - ` : ""}${t("quotationTitle")} ${order.number}${what}`, body, s, "A4 landscape");
}

function quotationBody(s: AppState, order: Order, q: Quote, optionName: string, t: T, lang: "ar" | "en", mode: QuotePrintMode): string {
  const cfg = quoteConfig(s.company);
  const c = s.customers.find((x) => x.id === order.customerId);
  const tot = quoteTotals(q);
  const m3 = (n: number) => fmtArea(n, lang);
  // Sizes on the quotation are in metres (1.80); they are typed and drawn in mm.
  const mm = (n: number) => (Math.round(n) / 1000).toFixed(2);
  const yes = (b: boolean) => (b ? "✓" : "—");
  const glassWord = (l: { glass?: string }) => glassWordOf(t, l.glass);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const meshText = (m: any) => (m === true ? "✓" : !m || m === "none" ? "—" : QUOTE_T[lang][MESH_KEY[m as keyof typeof MESH_KEY]] ?? "—");
  // Profile and colour are printed once at the top; "mix" prints them above each group (0035).
  const lines0 = q.lines[0];
  const profile = q.profile ?? lines0?.profile ?? "";
  const profileColor = q.profileColor ?? lines0?.profileColor ?? "";
  const mixP = profile === MIX;
  const grouped = mixP || profileColor === MIX;
  const avg = mode === "average";
  // The handle column prints only when some window has a jumbo / super jumbo handle; a normal one stays blank.
  const handles = q.lines.some((l) => hasHandle(l.handle));
  const COLS = (avg ? 12 : 14) + (handles ? 1 : 0);
  // A jumbo / super jumbo handle, × how many per window when more than one.
  const handleText = (l: (typeof q.lines)[number]) =>
    hasHandle(l.handle) ? `${QUOTE_T[lang][HANDLE_KEY[l.handle]]}${(l.handleCount || 1) > 1 ? ` × ${l.handleCount}` : ""}` : "";
  const turnText = (x: unknown) => (x === "fixed" || x === "moving" ? QUOTE_T[lang][TURN_KEY[x]] : "—");
  const tq = QUOTE_T[lang];

  // Ruled lines: every second one (within its group) is lightly shaded.
  const row = (l: (typeof q.lines)[number], n: number) => `<tr${n % 2 ? ' class="z"' : ""}>
    <td class="n">${l.poz}</td>
    <td>${esc(l.location)}${l.notes ? `<div style="font-size:9px;color:#666">${esc(l.notes)}</div>` : ""}</td>
    <td class="n">${mm(l.width)}</td>
    <td class="n">${mm(l.height)}</td>
    <td>${esc(l.type)}</td>
    <td>${esc(glassWord(l))}</td>
    <td>${l.glass === "panel" ? "—" : esc(l.glassColor)}</td>
    <td class="n">${l.glass === "double" ? yes(l.georgian) : "—"}</td>
    <td class="n">${esc(meshText(l.mesh))}</td>
    <td class="n">${esc(turnText(l.turn))}</td>
    ${handles ? `<td class="n">${esc(handleText(l))}</td>` : ""}
    <td class="n">${l.count}</td>
    <td class="n">${m3(lineArea(l))}</td>
    ${avg ? "" : `<td class="n">${esc(money(l.price, lang))}</td>
    <td class="n">${esc(money(lineTotal(l), lang))}</td>`}
  </tr>`;
  const rows = grouped
    ? groupsOf(q.lines.map((l) => ({ ...l, group: l.group ?? 0 })))
        .map((g) => {
          const f = q.lines[g.idx[0]];
          const label = [mixP ? f.profile : "", f.profileColor].filter(Boolean).join(" · ");
          return `<tr class="grp"><td colspan="${COLS}">${esc(label)}</td></tr>${g.idx.map((i, n) => row(q.lines[i], n)).join("")}`;
        })
        .join("")
    : q.lines.map((l, n) => row(l, n)).join("");

  // Only separate items (blackout sold on its own): no windows table, and no profile to name.
  const windows = q.lines.length > 0;
  // Plissé, blackout, jumbo handles and Georgian decor: their own table under the windows, so the price per m² does not carry them.
  const extras = tot.extras.length
    ? `<div class="extras"><h3>${esc(tq.extrasTitle)}</h3><table>
    <thead><tr><th>${esc(tq.extraItem)}</th><th>${esc(tq.extraOn)}</th><th>${esc(tq.extraQty)}</th><th>${esc(tq.extraUnit)}</th><th>${esc(tq.extraUnitPrice)}</th><th>${esc(t("total"))}</th></tr></thead>
    <tbody>${tot.extras
      .map(
        (x) => `<tr><td>${esc(tq[EXTRA_KEY[x.kind]])}</td><td class="n">${esc(x.pozs.length ? x.pozs.join(lang === "ar" ? "، " : ", ") : x.loose ? [x.loose.location, looseText(tq.looseSize, x.loose)].filter(Boolean).join(" — ") : "—")}${x.loose?.notes ? `<div style="font-size:9px;color:#666">${esc(x.loose.notes)}</div>` : ""}</td><td class="n">${x.unit === "m2" ? m3(x.qty) : x.qty}</td><td class="n">${esc(x.unit === "m2" ? tq.unitM2 : tq.unitPiece)}</td><td class="n">${esc(money(x.unitPrice, lang))}</td><td class="n">${esc(money(x.total, lang))}</td></tr>`,
      )
      .join("")}</tbody>
    <tfoot><tr><td colspan="5">${esc(tq.extrasTotal)}</td><td class="n">${esc(money(tot.extrasTotal, lang))}</td></tr></tfoot>
  </table></div>`
    : "";
  const lines = (text: string) => text.split("\n").map((x) => x.trim()).filter(Boolean);
  const terms = lines(cfg.terms).map((x) => `<li>${esc(x)}</li>`).join("");
  const notes = lines(cfg.notes).map((x) => `<li>${esc(x)}</li>`).join("");
  const payLabels = [t("payAdvance"), t("payBeforeInstall"), t("payAfterInstall")];
  const pays = q.split.map((pct, i) => `<div>${esc(payLabels[i])} (${pct}%)<b>${esc(money(tot.payments[i], lang))}</b></div>`).join("");
  // The profile's own logo (as on the drawings sheet), one per profile on a mixed
  // quote, then the accessories and glass makers; a profile with no logo prints its name.
  const quoteProfiles = [...new Set((mixP ? q.lines.map((l) => l.profile) : windows ? [profile] : []).filter(Boolean))];
  const profileMarks = quoteProfiles.map((p) => {
    const src = profileLogo(cfg, p);
    return src ? `<img src="${esc(src)}" alt="${esc(p)}" />` : `<b class="profn">${esc(p)}</b>`;
  });

  return `<div class="doc q">
  <style>
    .q { font-size: 10.5px; padding: 8mm 10mm; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
    .q table tbody tr.z td { background: #F2F3F5; }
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
    .q .logos .profn { font-size: 14px; }
    .q .valid { color: #B91C1C; font-weight: 700; margin-top: 6px; }
    .q tr.grp td { background: #FBEFD5; font-weight: 700; }
    .q .extras { margin-top: 8px; }
    .q .extras h3 { font-size: 12px; margin: 0 0 4px; color: #B45309; }
    .q .extras table { width: auto; min-width: 60%; }
    .q .extras thead th { background: #FBEFD5; }
    .q tr.ex td { color: #B45309; font-weight: 700; }
    .doc.q + .doc.q { break-before: page; }
  </style>
  %%HEADER%%
  <h1><span>${esc(t("quotationTitle"))}</span><span class="no">${esc(order.number)}${optionName ? ` · ${esc(optionName)}` : ""}</span></h1>
  <div class="meta">
    <span>${esc(t("customer"))}:<b>${esc(c?.name ?? "—")}</b></span>
    ${c?.customerNo ? `<span>${esc(t("customerNo"))}:<b>${c.customerNo}</b></span>` : ""}
    ${c?.mobile ? `<span>${esc(t("mobile"))}:<b>${esc(c.mobile)}</b></span>` : ""}
    ${c?.address ? `<span>${esc(t("address"))}:<b>${esc(c.address)}</b></span>` : ""}
    <span>${esc(t("date"))}:<b>${esc(day(order.date, lang))}</b></span>
    <span>${esc(t("validUntil"))}:<b>${esc(day(q.validUntil, lang))}</b></span>
    ${windows && !mixP && profile ? `<span>${esc(t("profile"))}:<b>${esc(profile)}</b></span>` : ""}
    ${windows && !grouped && profileColor ? `<span>${esc(t("profileColor"))}:<b>${esc(profileColor)}</b></span>` : ""}
  </div>
  ${windows ? `<table>
    <thead><tr>
      <th>${esc(t("poz"))}</th><th>${esc(t("location"))}</th>
      <th>${esc(tq.widthMetres)}</th><th>${esc(tq.heightMetres)}</th><th>${esc(t("windowType"))}</th>
      <th>${esc(t("glass"))}</th><th>${esc(t("glassColor"))}</th><th>${esc(t("georgian"))}</th>
      <th>${esc(t("mesh"))}</th><th>${esc(QUOTE_T[lang].turn)}</th>${handles ? `<th>${esc(tq.handle)}</th>` : ""}<th>${esc(t("count"))}</th><th>${esc(t("area"))}</th>
      ${avg ? "" : `<th>${esc(t("pricePerM2"))}</th><th>${esc(t("lineTotal"))}</th>`}
    </tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr>
      <td colspan="${handles ? 11 : 10}">${esc(tot.extrasTotal > 0 ? tq.windowsTotal : t("total"))}</td><td class="n">${tot.count}</td><td class="n">${m3(tot.area)}</td>
      ${avg ? "" : `<td></td><td class="n">${esc(money(tot.linesTotal, lang))}</td>`}
    </tr></tfoot>
  </table>` : ""}
  ${extras}
  <div class="totals">
    <div class="summary" style="flex:1">${pays}</div>
    <table>
      ${avg && windows ? `<tr><td>${esc(t("totalArea"))}</td><td class="n">${m3(tot.area)} ${esc(t("sqm"))}</td></tr>
      <tr><td>${esc(tq.avgPerM2)}</td><td class="n">${esc(money(tot.avgPerM2, lang))}</td></tr>
      ${tot.turns > 0 ? `<tr><td>${esc(tq.turn)}</td><td class="n">${esc(money(tot.turns, lang))}</td></tr>` : ""}` : ""}
      ${windows ? `<tr><td>${esc(tot.extrasTotal > 0 ? tq.windowsTotal : t("unitsTotal"))}</td><td class="n">${esc(money(tot.linesTotal, lang))}</td></tr>` : ""}
      ${tot.extrasTotal > 0 ? `<tr class="ex"><td>${esc(tq.extrasShort)}</td><td class="n">${esc(money(tot.extrasTotal, lang))}</td></tr>` : ""}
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
  <div class="logos">${[...profileMarks, ...[LOGO_VORNE, LOGO_SAINT_GOBAIN].map((src) => `<img src="${src}" alt="" />`)].join("")}</div>
</div>`;
}

// ---------------------------------------------------------------------------
// Drawings sheet (0059): one A4 page per Poz, for the customer to sign after
// approval. The drawing comes from the line's size, type and shape.
// ---------------------------------------------------------------------------

/** A profile's logo for the drawings sheet: uploaded on the price lists page, else the known ones. */
export function profileLogo(cfg: Pick<QuoteConfig, "profileLogos">, profile: string): string | null {
  const up = cfg.profileLogos?.[profile];
  if (up && /^data:image\/(png|jpeg|webp);base64,/.test(up)) return up;
  if (/ema\s*pen|[اإأ]يما\s*بن|[اإأ]يمابن/i.test(profile)) return LOGO_EMAPEN;
  return null;
}

export function drawingsHtml(s: AppState, order: Order, t: T, lang: "ar" | "en"): string | null {
  const q = order.quote;
  if (!q || !q.lines?.length) return null;
  const cfg = quoteConfig(s.company);
  const c = s.customers.find((x) => x.id === order.customerId);
  const tq = QUOTE_T[lang];
  const glassWord = (l: { glass?: string }) => glassWordOf(t, l.glass);
  const rtl = lang === "ar";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const meshText = (m: any) => (!m || m === "none" ? "—" : (tq[MESH_KEY[m as keyof typeof MESH_KEY]] ?? "—"));
  const n = q.lines.length;
  // Sizes as the workshop cuts them: the clearance comes off width and height here only.
  const clearance = drawClearanceOf(cfg);
  const pages = q.lines
    .map((saved, i) => {
      const l = withClearance(saved, clearance);
      const logo = profileLogo(cfg, l.profile);
      const straight = straightOf(l);
      const turn = l.turn === "fixed" || l.turn === "moving" ? tq[TURN_KEY[l.turn]] : "";
      const glass = l.glass === "panel" ? glassWord(l) : `${glassWord(l)} ${l.glassColor ?? ""}`.trim();
      const svg = windowSvg(layoutOf(l), {
        boxW: 400,
        boxH: 520,
        id: `d${i}`,
        color: l.profileColor,
        frosted: /مصنفر|frost/i.test(l.glassColor ?? ""),
        panel: l.glass === "panel",
        fanWord: tq.fanWord,
        customWord: tq.customWord,
      });
      return `<section class="pg">
  <div class="top"><span>${esc(tq.sheetContract)}: <i></i></span><span>${esc(tq.sheetApproval)}: <i></i></span><span>${esc(tq.sheetOwner)}: <i></i></span></div>
  <div class="box">
    <div class="logos">
      <div class="brand"><img src="${PRINT_MARK}" alt="" /><b>${esc(brandName(lang))}</b></div>
      ${logo ? `<img class="prof" src="${esc(logo)}" alt="${esc(l.profile)}" />` : `<b class="profn">${esc(l.profile)}</b>`}
    </div>
    <div class="cust">${esc(c?.name ?? "—")}${c?.address ? ` — ${esc(c.address)}` : ""}<small>${esc(tq.sheetOrder)} ${esc(order.number)}</small></div>
    <div class="main">
      <div class="info">
        <div class="poz">Poz ${l.poz}<span>${esc(l.location)}</span></div>
        <table class="dims">
          <tr><th>${esc(tq.sheetCount)}</th><th>${esc(tq.sheetLength)}</th><th>${esc(tq.sheetWidth)}</th></tr>
          <tr><td>${l.count}</td><td>${Math.round(l.height)}</td><td>${Math.round(l.width)}</td></tr>
          <tr><td class="nb"></td><td class="turn">${straight ?? ""}</td><td class="nb"></td></tr>
        </table>
        <div class="color">${esc(l.profileColor)}</div>
        <dl>
          <dt>${esc(tq.sheetProfile)}</dt><dd>${esc(l.profile)}</dd>
          <dt>${esc(t("windowType"))}</dt><dd>${esc(l.type)}</dd>
          <dt>${esc(tq.sheetGlass)}</dt><dd>${esc(glass)}</dd>
          <dt>${esc(tq.sheetMesh)}</dt><dd>${esc(meshText(l.mesh))}</dd>
          ${turn ? `<dt>${esc(tq.turn)}</dt><dd>${esc(turn)}</dd>` : ""}
          ${hasHandle(l.handle) ? `<dt>${esc(tq.handle)}</dt><dd>${esc(tq[HANDLE_KEY[l.handle]])}${(l.handleCount || 1) > 1 ? ` × ${l.handleCount}` : ""}</dd>` : ""}
        </dl>
        ${l.notes || l.georgianDecor ? `<div class="lnote">${esc(l.notes || `${t("georgian")} ${tq.georgianSpecial}`)}</div>` : ""}
      </div>
      <div class="drw">${svg}</div>
    </div>
    <div class="note">${esc(tq.sheetConsent)}</div>
    <div class="foot"><div class="sig">${esc(tq.sheetSign)}</div><div>${esc(tq.sheetPage)} ${i + 1} ${esc(tq.sheetOf)} ${n}</div></div>
  </div>
</section>`;
    })
    .join("");
  return `<!doctype html>
<html lang="${lang}" dir="${rtl ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8" />
<title>${c?.name ? `${esc(c.name)} - ` : ""}${esc(tq.drawings)} ${esc(order.number)}</title>
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700&display=swap" rel="stylesheet" />
<style>
/* A page a little smaller than A4 inside fixed margins: browsers that add
   their own margins (Safari, mobile) still fit one Poz per sheet, no blank pages. */
@page { size: A4; margin: 8mm; }
* { box-sizing: border-box; }
body { margin: 0; font-family: Cairo, system-ui, sans-serif; color: #111827; background: #e5e7eb; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
.pg { width: 190mm; height: 266mm; padding: 4mm 6mm; background: #fff; margin: 0 auto 8mm; break-after: page; page-break-after: always; break-inside: avoid; page-break-inside: avoid; display: flex; flex-direction: column; overflow: hidden; }
.pg:last-child { break-after: auto; page-break-after: auto; }
.top { display: flex; justify-content: space-between; font-size: 12px; font-weight: 600; margin-bottom: 4mm; }
.top i { display: inline-block; width: 32mm; border-bottom: 1px solid #111; }
.box { border: 1.5px solid #111827; flex: 1; display: flex; flex-direction: column; padding: 6mm 7mm; min-height: 0; }
.logos { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #D4A23A; padding-bottom: 4mm; }
.brand { display: flex; align-items: center; gap: 8px; } .brand img { height: 16mm; } .brand b { font-size: 18px; }
.prof { height: 11mm; max-width: 50mm; object-fit: contain; } .profn { font-size: 18px; }
.cust { font-size: 22px; font-weight: 700; margin: 6mm 0 2mm; } .cust small { display: block; font-size: 11px; color: #6B7280; font-weight: 400; }
.main { display: flex; gap: 6mm; flex: 1; align-items: flex-start; margin-top: 4mm; min-height: 0; }
.info { width: 72mm; flex-shrink: 0; }
.poz { font-size: 26px; font-weight: 700; } .poz span { font-size: 16px; color: #B45309; margin-inline-start: 10px; }
table.dims { border-collapse: collapse; margin-top: 3mm; width: 100%; }
.dims th, .dims td { border: 1.4px solid #111827; text-align: center; padding: 3px 6px; font-size: 15px; font-weight: 700; }
.dims th { font-size: 12px; background: #F7F8FA; }
.dims td.nb { border: none; } .dims td.turn { font-size: 15px; height: 24px; }
.color { margin: 7mm 0 2mm; font-size: 22px; font-weight: 700; text-align: center; border-bottom: 3px double #111; padding-bottom: 2px; }
dl { display: grid; grid-template-columns: auto 1fr; gap: 6px 10px; margin-top: 7mm; font-size: 15px; }
dt { color: #6B7280; } dd { margin: 0; font-weight: 700; }
.lnote { margin-top: 5mm; font-size: 13px; color: #374151; border: 1px dashed #9CA3AF; padding: 2mm 3mm; }
.drw { flex: 1; display: flex; justify-content: center; padding-top: 4mm; }
.drw svg { max-width: 100%; height: auto; }
.note { border-top: 1.5px solid #111827; padding-top: 3mm; font-size: 12.5px; font-weight: 600; text-align: center; line-height: 1.7; }
.foot { display: flex; justify-content: space-between; align-items: flex-end; margin-top: 4mm; font-size: 12px; }
.sig { width: 60mm; height: 14mm; border: 1.2px solid #111; display: flex; align-items: flex-end; justify-content: center; color: #6B7280; font-size: 11px; }
@media print { body { background: #fff; } .pg { margin: 0 auto; } }
</style>
</head>
<body>${pages}
<script>window.addEventListener('load', function () { setTimeout(function () { window.print(); }, 500); });<\/script>
</body>
</html>`;
}

export function printDrawings(s: AppState, order: Order, t: T, lang: "ar" | "en"): boolean {
  const html = drawingsHtml(s, order, t, lang);
  return html ? open(html) : false;
}
