/**
 * One report model, two outputs: a printable page (→ Save as PDF) and an
 * Excel workbook (one sheet per section). Screens build the model from the
 * same numbers they show, so the printout and the file always match the screen.
 */
import * as XLSX from "xlsx";
import { PRINT_MARK, brandName } from "./brand";

export type Cell = string | number | null;

export interface ReportSection {
  title: string;
  /** Label → value pairs (a summary block). Numbers are formatted as money. */
  kv?: [string, Cell][];
  /** A table. Number cells are formatted as money unless the column is listed in `plain`. */
  table?: { headers: string[]; rows: Cell[][]; footer?: Cell[]; plain?: number[] };
  note?: string;
}

export interface ReportModel {
  title: string;
  /** e.g. the period: "1 نوفمبر – 30 نوفمبر 2026" */
  subtitle: string;
  sections: ReportSection[];
  /** For the Excel file name, ASCII: "pnl-2026-11". */
  fileName: string;
}

const esc = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] as string,
  );

const fmtNum = (n: number, lang: "ar" | "en") =>
  n.toLocaleString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

const fmtPlain = (n: number, lang: "ar" | "en") => n.toLocaleString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-US");

function cellHtml(v: Cell, lang: "ar" | "en", plain: boolean): string {
  if (v === null || v === "") return "";
  if (typeof v === "number") {
    const s = plain ? fmtPlain(v, lang) : fmtNum(v, lang);
    return `<span class="${v < 0 ? "neg" : ""}">${esc(s)}</span>`;
  }
  return esc(v);
}

export function reportHtml(m: ReportModel, lang: "ar" | "en"): string {
  const rtl = lang === "ar";
  const generated = new Date().toLocaleString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", {
    day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit",
  });
  const sections = m.sections.map((s) => {
    const kv = s.kv
      ? `<table class="kv">${s.kv.map(([k, v]) => `<tr><th>${esc(k)}</th><td class="n">${cellHtml(v, lang, false)}</td></tr>`).join("")}</table>`
      : "";
    const plain = new Set(s.table?.plain ?? []);
    const tb = s.table
      ? `<table class="grid"><thead><tr>${s.table.headers.map((h) => `<th>${esc(h)}</th>`).join("")}</tr></thead>
         <tbody>${s.table.rows.map((r) => `<tr>${r.map((c, i) => `<td class="${typeof c === "number" ? "n" : ""}">${cellHtml(c, lang, plain.has(i))}</td>`).join("")}</tr>`).join("")}</tbody>
         ${s.table.footer ? `<tfoot><tr>${s.table.footer.map((c, i) => `<td class="${typeof c === "number" ? "n" : ""}">${cellHtml(c, lang, plain.has(i))}</td>`).join("")}</tr></tfoot>` : ""}
         </table>`
      : "";
    const empty = s.table && s.table.rows.length === 0 ? `<p class="muted">—</p>` : "";
    return `<section><h2>${esc(s.title)}</h2>${kv}${s.table && s.table.rows.length ? tb : empty}${s.note ? `<p class="muted">${esc(s.note)}</p>` : ""}</section>`;
  }).join("");

  return `<!doctype html>
<html lang="${lang}" dir="${rtl ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8" />
<title>${esc(m.title)} — ${esc(m.subtitle)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;600;700&display=swap" rel="stylesheet" />
<style>
  * { box-sizing: border-box; }
  body { font-family: Cairo, system-ui, sans-serif; color: #111827; margin: 0; font-size: 11px; }
  .doc { padding: 0; }
  @media screen { .doc { padding: 10mm 12mm; max-width: 210mm; margin: 0 auto; } }
  header { display: flex; justify-content: space-between; align-items: center;
           border-bottom: 2px solid #D4A23A; padding-bottom: 8px; margin-bottom: 10px; }
  .brand { display: flex; align-items: center; gap: 10px; }
  .brand img { height: 40px; }
  .brand .nm { font-size: 15px; font-weight: 700; }
  .meta { text-align: ${rtl ? "left" : "right"}; color: #6B7280; font-size: 10px; line-height: 1.5; }
  h1 { font-size: 16px; margin: 0; color: #111827; }
  .sub { color: #374151; font-weight: 600; }
  h2 { font-size: 13px; margin: 14px 0 6px; border-${rtl ? "right" : "left"}: 3px solid #D4A23A; padding-${rtl ? "right" : "left"}: 6px; }
  table { width: 100%; border-collapse: collapse; }
  .grid th, .grid td { border: 1px solid #E5E7EB; padding: 4px 6px; text-align: ${rtl ? "right" : "left"}; }
  .grid th { background: #F7F8FA; font-weight: 600; }
  .grid tfoot td { font-weight: 700; background: #FEF7E6; }
  .kv { width: auto; min-width: 55%; margin-bottom: 10px; }
  .kv th { text-align: ${rtl ? "right" : "left"}; font-weight: 400; color: #374151; padding: 3px 12px 3px 0; border-bottom: 1px dotted #E5E7EB; }
  .kv td { font-weight: 700; padding: 3px 0; border-bottom: 1px dotted #E5E7EB; }
  td.n { font-variant-numeric: tabular-nums; white-space: nowrap; }
  .neg { color: #B91C1C; }
  .muted { color: #6B7280; font-size: 10px; margin: 4px 0; }
  h2 { page-break-after: avoid; }
  thead { display: table-header-group; }
  tr { page-break-inside: avoid; }
  @page { size: A4; margin: 10mm 12mm; }
</style>
</head>
<body><div class="doc">
<header>
  <div class="brand"><img src="${PRINT_MARK}" alt="" /><span class="nm">${esc(brandName(lang))}</span></div>
  <div class="meta"><h1>${esc(m.title)}</h1><div class="sub">${esc(m.subtitle)}</div><div>${esc(generated)}</div></div>
</header>
${sections}
</div>
<script>window.addEventListener('load', function () { setTimeout(function () { window.print(); }, 500); });<\/script>
</body></html>`;
}

export function printReport(m: ReportModel, lang: "ar" | "en"): boolean {
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.open();
  w.document.write(reportHtml(m, lang));
  w.document.close();
  return true;
}

/** Excel sheet names: ≤31 chars, none of : \ / ? * [ ], and unique. */
function sheetName(title: string, used: Set<string>): string {
  let base = title.replace(/[:\\/?*[\]]/g, " ").trim().slice(0, 28) || "Sheet";
  let name = base;
  let i = 2;
  while (used.has(name)) name = `${base.slice(0, 26)} ${i++}`;
  used.add(name);
  return name;
}

export function reportWorkbook(m: ReportModel, lang: "ar" | "en"): XLSX.WorkBook {
  const wb = XLSX.utils.book_new();
  const used = new Set<string>();
  // A cover sheet with every summary block, so the file opens on the headline.
  const cover: Cell[][] = [[brandName(lang)], [m.title], [m.subtitle], []];
  for (const s of m.sections) {
    if (!s.kv) continue;
    cover.push([s.title]);
    for (const [k, v] of s.kv) cover.push([k, v]);
    cover.push([]);
  }
  const coverWs = XLSX.utils.aoa_to_sheet(cover);
  coverWs["!cols"] = [{ wch: 36 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, coverWs, sheetName(m.title, used));

  for (const s of m.sections) {
    if (!s.table) continue;
    const aoa: Cell[][] = [s.table.headers, ...s.table.rows];
    if (s.table.footer) aoa.push(s.table.footer);
    if (s.note) aoa.push([], [s.note]);
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = s.table.headers.map((h, i) => {
      const longest = Math.max(h.length, ...s.table!.rows.map((r) => String(r[i] ?? "").length));
      return { wch: Math.min(48, Math.max(10, longest + 2)) };
    });
    XLSX.utils.book_append_sheet(wb, ws, sheetName(s.title, used));
  }
  // Right-to-left sheets for Arabic.
  if (lang === "ar") wb.Workbook = { ...(wb.Workbook ?? {}), Views: [{ RTL: true }] };
  return wb;
}

export function exportReportXlsx(m: ReportModel, lang: "ar" | "en"): void {
  XLSX.writeFile(reportWorkbook(m, lang), `${m.fileName}.xlsx`);
}

/** "1 نوفمبر 2026 – 30 نوفمبر 2026" from two dates. */
export function periodLabel(start: Date, end: Date, lang: "ar" | "en"): string {
  const f = (d: Date) =>
    d.toLocaleDateString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { day: "numeric", month: "long", year: "numeric" });
  return start.getTime() <= 0 ? `${lang === "ar" ? "حتى" : "Up to"} ${f(end)}` : `${f(start)} – ${f(end)}`;
}

/** Local YYYY-MM-DD, for file names. */
export const isoDay = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
