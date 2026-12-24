/**
 * PDF copies of the quotation and the drawings sheet, made from the same HTML
 * as the print. Each page is a picture of the printed page (html2canvas), so it
 * looks exactly like the print, but its text can't be selected.
 *
 * Phone: the file goes to the phone's share sheet (pick WhatsApp, then the chat).
 * Computer: the file downloads and WhatsApp Web opens on the customer's chat.
 */
import { toast } from "sonner";
import { QUOTE_T } from "./i18n-quote";
import { brandName } from "./brand";
import { drawingsHtml, quotationHtml, type OptionPick, type QuotePrintMode } from "./print-docs";
import { printedOptions } from "./quote-options";
import type { AppState, Order } from "./types";

type Kind = "quote" | "drawings";

const A4_W = 210;
const A4_H = 297;
const PX_PER_MM = 96 / 25.4;
// iOS Safari refuses canvases above ~16.7M pixels.
const MAX_CANVAS_PX = 16_000_000;

function stripScripts(html: string): string {
  return html.replace(/<script[\s\S]*?<\/script>/gi, "");
}

async function loadFrame(html: string, widthPx: number): Promise<HTMLIFrameElement> {
  const frame = document.createElement("iframe");
  frame.setAttribute("aria-hidden", "true");
  frame.tabIndex = -1;
  Object.assign(frame.style, {
    position: "fixed",
    left: "-10000px",
    top: "0",
    width: `${widthPx}px`,
    height: "1200px",
    border: "0",
    opacity: "0",
    pointerEvents: "none",
  });
  const loaded = new Promise<void>((resolve) => frame.addEventListener("load", () => resolve(), { once: true }));
  frame.srcdoc = stripScripts(html);
  document.body.appendChild(frame);
  await loaded;
  const doc = frame.contentDocument!;
  // Wait for the Cairo font and every picture, but never hang on a slow network.
  const imgs = Array.from(doc.images).map((img) =>
    img.complete ? Promise.resolve() : new Promise<void>((r) => { img.onload = img.onerror = () => r(); }),
  );
  const fonts = doc.fonts?.ready ?? Promise.resolve();
  await Promise.race([Promise.all([fonts, ...imgs]), new Promise((r) => setTimeout(r, 6000))]);
  inlineListMarkers(doc);
  await prepareMainDocument();
  frame.style.height = `${doc.documentElement.scrollHeight}px`;
  return frame;
}

/**
 * html2canvas works out where the text baseline sits by putting a tiny picture
 * next to a word in the app's own page. The app's Tailwind reset makes every
 * picture a block, so the picture drops to the next line, the baseline comes
 * out a line too low, and every word is drawn too low in its box: the bottom
 * of the text gets cut off. This keeps that one picture inline while we capture.
 */
const H2C_PROBE_FIX_ID = "pdf-h2c-probe-fix";
async function prepareMainDocument() {
  if (!document.getElementById(H2C_PROBE_FIX_ID)) {
    const st = document.createElement("style");
    st.id = H2C_PROBE_FIX_ID;
    st.textContent = 'img[src^="data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP"] { display: inline !important; }';
    document.head.appendChild(st);
  }
  // The same probe measures the Cairo font, so make sure the app page has it loaded.
  if (document.fonts?.load) {
    await Promise.race([
      Promise.all(["400", "600", "700"].map((w) => document.fonts.load(`${w} 16px Cairo`, "عرض سعر"))),
      new Promise((r) => setTimeout(r, 4000)),
    ]).catch(() => undefined);
  }
}

/** html2canvas puts list numbers and bullets on the left even in Arabic, so write them as text. */
function inlineListMarkers(doc: Document) {
  doc.querySelectorAll<HTMLElement>("ol, ul").forEach((list) => {
    const ordered = list.tagName === "OL";
    const start = ordered ? Number((list as HTMLOListElement).start || 1) : 1;
    Array.from(list.children)
      .filter((c): c is HTMLElement => c.tagName === "LI")
      .forEach((li, i) => {
        const mk = doc.createElement("span");
        mk.textContent = ordered ? `${start + i}. ` : "• ";
        li.style.listStyle = "none";
        li.prepend(mk);
      });
  });
}

async function libs() {
  const [{ jsPDF }, h2c] = await Promise.all([import("jspdf/dist/jspdf.es.min.js"), import("html2canvas")]);
  return { jsPDF, html2canvas: h2c.default };
}

async function capture(el: HTMLElement, frame: HTMLIFrameElement, wantScale = 2) {
  const { html2canvas } = await libs();
  const r = el.getBoundingClientRect();
  const scale = Math.max(1, Math.min(wantScale, Math.sqrt(MAX_CANVAS_PX / Math.max(1, r.width * r.height))));
  const win = frame.contentWindow!;
  return html2canvas(el, {
    scale,
    useCORS: true,
    backgroundColor: "#ffffff",
    logging: false,
    windowWidth: win.innerWidth,
    windowHeight: frame.contentDocument!.documentElement.scrollHeight,
    onclone: async (d) => {
      await Promise.race([d.fonts?.ready ?? Promise.resolve(), new Promise((r) => setTimeout(r, 4000))]);
    },
  });
}

/** Quotation: landscape A4 pages, cut between table rows and blocks, never through a line. */
async function quotePdf(html: string): Promise<Blob> {
  const widthPx = Math.round(A4_H * PX_PER_MM); // landscape: 297mm wide
  const frame = await loadFrame(html, widthPx);
  try {
    const { jsPDF } = await libs();
    const doc = frame.contentDocument!;
    const pageH = widthPx * (A4_W / A4_H); // CSS px per landscape page
    const margin = 8 * PX_PER_MM; // top and bottom margin on pages after the first
    const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4", compress: true });
    // Several options in one file: each starts on a new page.
    const docs = Array.from(doc.querySelectorAll<HTMLElement>(".doc"));
    for (const [n, body] of (docs.length > 1 ? docs : [doc.body]).entries()) {
      const top = body.getBoundingClientRect().top;
      const total = body.scrollHeight;
      const cuts = Array.from(body.querySelectorAll<HTMLElement>("tr, .doc > *, .totals, .cols > div"))
        .map((e) => e.getBoundingClientRect().bottom - top)
        .filter((y) => y > 0 && y < total)
        .sort((a, b) => a - b);
      const slices: Array<[number, number]> = [];
      let y = 0;
      while (y < total - 1) {
        const avail = slices.length === 0 ? pageH - margin : pageH - 2 * margin;
        if (total - y <= avail) { slices.push([y, total]); break; }
        const limit = y + avail;
        const fit = cuts.filter((c) => c > y + avail * 0.3 && c <= limit);
        const end = fit.length ? fit[fit.length - 1] : limit;
        slices.push([y, end]);
        y = end;
      }
      const canvas = await capture(body, frame);
      const k = canvas.width / widthPx;
      slices.forEach(([a, b], i) => {
        const part = document.createElement("canvas");
        part.width = canvas.width;
        part.height = Math.max(1, Math.round((b - a) * k));
        const ctx = part.getContext("2d")!;
        ctx.fillStyle = "#fff";
        ctx.fillRect(0, 0, part.width, part.height);
        ctx.drawImage(canvas, 0, Math.round(a * k), canvas.width, part.height, 0, 0, part.width, part.height);
        if (n > 0 || i > 0) pdf.addPage("a4", "landscape");
        const yMm = i === 0 ? 0 : 8;
        pdf.addImage(part.toDataURL("image/jpeg", 0.92), "JPEG", 0, yMm, A4_H, (b - a) / PX_PER_MM, undefined, "FAST");
      });
    }
    return pdf.output("blob");
  } finally {
    frame.remove();
  }
}

/** Drawings: one portrait A4 page per Poz, the same as the print. */
async function drawingsPdf(html: string): Promise<Blob> {
  const frame = await loadFrame(html, Math.round(A4_W * PX_PER_MM));
  try {
    const { jsPDF } = await libs();
    const doc = frame.contentDocument!;
    doc.body.style.background = "#fff";
    const pages = Array.from(doc.querySelectorAll<HTMLElement>("section.pg"));
    const pdf = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
    for (let i = 0; i < pages.length; i++) {
      const el = pages[i];
      const r = el.getBoundingClientRect();
      const canvas = await capture(el, frame);
      const w = r.width / PX_PER_MM;
      const h = r.height / PX_PER_MM;
      if (i > 0) pdf.addPage("a4", "portrait");
      pdf.addImage(canvas.toDataURL("image/jpeg", 0.92), "JPEG", (A4_W - w) / 2, Math.max(0, (A4_H - h) / 2), w, h, undefined, "FAST");
    }
    return pdf.output("blob");
  } finally {
    frame.remove();
  }
}

export async function makePdf(kind: Kind, html: string, fileName: string): Promise<File> {
  const blob = kind === "quote" ? await quotePdf(html) : await drawingsPdf(html);
  return new File([blob], fileName, { type: "application/pdf" });
}

export function downloadFile(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/** Phones (touch screen) that can hand a file to the share sheet. */
export function canShareFiles(): boolean {
  if (typeof navigator === "undefined" || !navigator.canShare) return false;
  const touch = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;
  if (!touch) return false;
  try {
    return navigator.canShare({ files: [new File([""], "x.pdf", { type: "application/pdf" })] });
  } catch {
    return false;
  }
}

/** Egyptian numbers to the international form wa.me wants (2 + 01xxxxxxxxx). */
export function waNumber(phone: string | undefined | null): string | null {
  let d = (phone ?? "").replace(/\D/g, "");
  if (d.startsWith("00")) d = d.slice(2);
  if (d.length === 11 && d.startsWith("0")) d = `2${d}`;
  else if (d.length === 10 && d.startsWith("1")) d = `20${d}`;
  return d.length >= 10 ? d : null;
}

export interface PdfTexts {
  preparing: string;
  failed: string;
  shareNow: string;
  ready: string;
  downloadedWa: string;
}

export interface PdfJob {
  kind: Kind;
  /** Built lazily so a click never waits on anything before the window opens. */
  html: () => string | null;
  fileName: string;
  /** Message that goes with the file on WhatsApp. */
  message: string;
  phone?: string | null;
  texts: PdfTexts;
}

async function build(job: PdfJob): Promise<File | null> {
  const html = job.html();
  if (!html) return null;
  return makePdf(job.kind, html, job.fileName);
}

/** "Download PDF": make the file and save it to the device. */
export async function downloadPdf(job: PdfJob): Promise<void> {
  const id = toast.loading(job.texts.preparing);
  try {
    const file = await build(job);
    if (!file) throw new Error("no document");
    downloadFile(file);
    toast.dismiss(id);
  } catch (e) {
    console.error(e);
    toast.error(job.texts.failed, { id });
  }
}

async function share(file: File, job: PdfJob): Promise<"done" | "needs-tap"> {
  try {
    await navigator.share({ files: [file], title: file.name, text: job.message });
    return "done";
  } catch (e) {
    const name = (e as Error)?.name;
    if (name === "AbortError") return "done"; // closed the share sheet
    if (name === "NotAllowedError") return "needs-tap"; // the tap "expired" while the file was being made
    throw e;
  }
}

/** "Share on WhatsApp": phone share sheet, or download + WhatsApp Web on a computer. */
export async function sharePdfWhatsApp(job: PdfJob): Promise<void> {
  const viaSheet = canShareFiles();
  // Open the WhatsApp tab now, while the click still counts, or the browser blocks it.
  const waWin = viaSheet ? null : window.open("about:blank", "_blank");
  const id = toast.loading(job.texts.preparing);
  try {
    const file = await build(job);
    if (!file) throw new Error("no document");
    if (viaSheet) {
      toast.dismiss(id);
      if ((await share(file, job)) === "needs-tap") {
        toast(job.texts.ready, {
          duration: 20_000,
          action: {
            label: job.texts.shareNow,
            onClick: () => {
              void share(file, job).catch((e) => {
                console.error(e);
                toast.error(job.texts.failed);
              });
            },
          },
        });
      }
      return;
    }
    downloadFile(file);
    const num = waNumber(job.phone);
    const url = `https://wa.me/${num ?? ""}?text=${encodeURIComponent(job.message)}`;
    if (waWin && !waWin.closed) waWin.location.href = url;
    else window.open(url, "_blank");
    toast.success(job.texts.downloadedWa, { id, duration: 8000 });
  } catch (e) {
    console.error(e);
    if (waWin && !waWin.closed) waWin.close();
    toast.error(job.texts.failed, { id });
  }
}

// ---------------------------------------------------------------------------
// Ready-made jobs for the quotation and the drawings sheet.
// ---------------------------------------------------------------------------

type Lang = "ar" | "en";
type T = (k: string) => string;

function texts(lang: Lang): PdfTexts {
  const q = QUOTE_T[lang];
  return { preparing: q.pdfPreparing, failed: q.pdfFailed, shareNow: q.pdfShareNow, ready: q.pdfReady, downloadedWa: q.pdfDownloadedWa };
}

/** File name: the customer's name first, then what it is and the job number (characters files cannot hold removed). */
function fileNameOf(s: AppState, order: Order, what: string): string {
  const customer = (s.customers.find((c) => c.id === order.customerId)?.name ?? "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim();
  return `${customer ? `${customer} - ` : ""}${what} ${order.number}.pdf`;
}

function phoneOf(s: AppState, order: Order): string | null {
  return s.customers.find((c) => c.id === order.customerId)?.mobile || null;
}

export function quotePdfJob(s: AppState, order: Order, t: T, lang: Lang, mode: QuotePrintMode, pick?: OptionPick): PdfJob {
  const q = QUOTE_T[lang];
  // One option of several: its name goes on the file too.
  const printed = order.quote ? printedOptions(order.quote, q.mix, pick) : [];
  const option = printed.length === 1 && printed[0].name ? ` ${printed[0].name.replace(/[\\/:*?"<>|]+/g, " ")}` : "";
  const name = fileNameOf(s, order, `${q.pdfQuoteName}${option}${mode === "average" ? ` ${q.pdfAverageSuffix}` : ""}`);
  return {
    kind: "quote",
    html: () => quotationHtml(s, order, t, lang, mode, pick),
    fileName: name,
    message: `${q.pdfQuoteMsg} ${order.number} - ${brandName(lang)}`,
    phone: phoneOf(s, order),
    texts: texts(lang),
  };
}

export function drawingsPdfJob(s: AppState, order: Order, t: T, lang: Lang): PdfJob {
  const q = QUOTE_T[lang];
  return {
    kind: "drawings",
    html: () => drawingsHtml(s, order, t, lang),
    fileName: fileNameOf(s, order, q.pdfDrawingsName),
    message: `${q.pdfDrawingsMsg} ${order.number} - ${brandName(lang)}`,
    phone: phoneOf(s, order),
    texts: texts(lang),
  };
}
