/**
 * Attendance → printable report. Builds a self-contained HTML document and
 * hands it to the browser's print dialog, where it can be saved as PDF.
 * Kept dependency-free so the workshop tool stays light, and RTL-aware so the
 * Arabic report reads correctly.
 */

export interface ReportDayRow {
  date: string;
  weekday: string;
  type: string;
  inTime: string;
  outTime: string;
  late: string;
  ot: string;
  net: string;
  status: string;
}

export interface ReportEmployee {
  name: string;
  /** Undefined when the source is a saved payroll row (no daily sheet kept). */
  daysWorked?: number;
  totalLate?: number;
  totalOt?: number;
  adjustment: string;
  otherDeduction: string;
  finalSalary: string;
  days: ReportDayRow[];
}

export interface AttendanceReportData {
  company: string;
  month: string;
  rtl: boolean;
  grandTotal: string;
  labels: {
    title: string;
    employee: string;
    daysWorked: string;
    lateMin: string;
    otMin: string;
    adjustment: string;
    otherDeduction: string;
    finalSalary: string;
    total: string;
    day: string;
    dayType: string;
    inTime: string;
    outTime: string;
    dailyNet: string;
    status: string;
  };
  employees: ReportEmployee[];
}

const esc = (v: unknown) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[c] as string,
  );

export function buildAttendanceReportHtml(d: AttendanceReportData): string {
  const L = d.labels;
  const num = (v: number | undefined) => (v == null ? "—" : String(v));
  const summaryRows = d.employees
    .map(
      (e) => `<tr>
        <td class="name">${esc(e.name)}</td>
        <td>${num(e.daysWorked)}</td>
        <td>${num(e.totalLate)}</td>
        <td>${num(e.totalOt)}</td>
        <td>${esc(e.adjustment)}</td>
        <td>${esc(e.otherDeduction)}</td>
        <td class="strong">${esc(e.finalSalary)}</td>
      </tr>`,
    )
    .join("");

  const detail = d.employees
    .map(
      (e) => `<section class="emp">
        <h2>${esc(e.name)}</h2>
        <div class="meta">${esc(L.daysWorked)}: <b>${num(e.daysWorked)}</b> ·
          ${esc(L.lateMin)}: <b>${num(e.totalLate)}</b> ·
          ${esc(L.otMin)}: <b>${num(e.totalOt)}</b> ·
          ${esc(L.adjustment)}: <b>${esc(e.adjustment)}</b> ·
          ${esc(L.finalSalary)}: <b>${esc(e.finalSalary)}</b></div>
        ${e.days.length > 0 ? `<table>
          <thead><tr>
            <th>${esc(L.day)}</th><th>${esc(L.dayType)}</th><th>${esc(L.inTime)}</th>
            <th>${esc(L.outTime)}</th><th>${esc(L.lateMin)}</th><th>${esc(L.otMin)}</th>
            <th>${esc(L.dailyNet)}</th><th>${esc(L.status)}</th>
          </tr></thead>
          <tbody>${e.days
            .map(
              (r) => `<tr>
              <td>${esc(r.date)}<span class="dim"> ${esc(r.weekday)}</span></td>
              <td>${esc(r.type)}</td><td>${esc(r.inTime)}</td><td>${esc(r.outTime)}</td>
              <td>${esc(r.late)}</td><td>${esc(r.ot)}</td><td>${esc(r.net)}</td>
              <td class="dim">${esc(r.status)}</td>
            </tr>`,
            )
            .join("")}</tbody>
        </table>` : `<table class="employee-summary">
          <thead><tr>
            <th>${esc(L.adjustment)}</th><th>${esc(L.otherDeduction)}</th><th>${esc(L.finalSalary)}</th>
          </tr></thead>
          <tbody><tr>
            <td>${esc(e.adjustment)}</td><td>${esc(e.otherDeduction)}</td><td class="strong">${esc(e.finalSalary)}</td>
          </tr></tbody>
        </table>`}
      </section>`,
    )
    .join("");

  return `<!doctype html>
<html lang="${d.rtl ? "ar" : "en"}" dir="${d.rtl ? "rtl" : "ltr"}">
<head>
<meta charset="utf-8" />
<title>${esc(L.title)} · ${esc(d.month)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@400;600;700&display=swap" rel="stylesheet" />
<style>
  * { box-sizing: border-box; }
  body { font-family: Montserrat, system-ui, sans-serif; color: #111827; margin: 24px; font-size: 11px; }
  header { display: flex; align-items: baseline; justify-content: space-between;
           border-bottom: 2px solid #D4A23A; padding-bottom: 10px; margin-bottom: 16px; }
  header .brand { font-size: 16px; font-weight: 700; }
  header .sub { color: #6B7280; }
  h1 { font-size: 14px; margin: 0 0 10px; }
  h2 { font-size: 12px; margin: 0 0 4px; }
  .meta { color: #6B7280; margin-bottom: 6px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 14px; }
  th, td { border: 1px solid #E5E7EB; padding: 4px 6px; text-align: ${d.rtl ? "right" : "left"}; }
  th { background: #F7F8FA; color: #374151; font-weight: 600; }
  td { font-variant-numeric: tabular-nums; }
  .name, .strong { font-weight: 700; }
  .dim { color: #6B7280; }
  .grand { text-align: ${d.rtl ? "left" : "right"}; font-weight: 700; margin-bottom: 20px; }
  /* Every employee starts on a fresh sheet. */
  .emp { margin-bottom: 18px; page-break-before: always; break-before: page; }
  .emp + .emp { page-break-before: always; break-before: page; }
  .employee-summary { margin-top: 14px; }
  .emp table { page-break-inside: auto; }
  .emp tr { page-break-inside: avoid; }
  thead { display: table-header-group; }
  @page { size: A4; margin: 12mm; }
</style>
</head>
<body>
  <header>
    <div class="brand">${esc(d.company)}</div>
    <div class="sub">${esc(L.title)} · ${esc(d.month)}</div>
  </header>
  <h1>${esc(L.title)}</h1>
  <table>
    <thead><tr>
      <th>${esc(L.employee)}</th><th>${esc(L.daysWorked)}</th><th>${esc(L.lateMin)}</th>
      <th>${esc(L.otMin)}</th><th>${esc(L.adjustment)}</th><th>${esc(L.otherDeduction)}</th>
      <th>${esc(L.finalSalary)}</th>
    </tr></thead>
    <tbody>${summaryRows}</tbody>
  </table>
  <div class="grand">${esc(L.total)}: ${esc(d.grandTotal)}</div>
  ${detail}
  <script>window.addEventListener('load', function () { setTimeout(function () { window.print(); }, 400); });<\/script>
</body>
</html>`;
}

/** Open the report in a new tab and trigger the print/save-as-PDF dialog. */
export function openAttendanceReport(data: AttendanceReportData): boolean {
  const w = window.open("", "_blank");
  if (!w) return false;
  w.document.open();
  w.document.write(buildAttendanceReportHtml(data));
  w.document.close();
  return true;
}
