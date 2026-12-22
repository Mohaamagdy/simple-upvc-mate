import type { AppState, InventoryItem, MaterialList, MaterialListLine, Order } from "./types";

/**
 * A job's materials file (Bill Of Materials) printed by the cutting program
 * (0065). The PDF has a text layer, so it is read in the browser: no AI, no cost.
 *
 * Four sections, each row = code · count · length · description · colour:
 *   ACCESSORIES  → pieces (count)
 *   GASKETS      → metres (the length column, "49.4 M")
 *   PROFILES     → bars (count × "6.0 M")
 *   REINFORCMENT → bars of steel
 *
 * The warehouse code is the program's code (Mego, Dec 18). The same item is
 * printed "EMA-4274" in one job and "4274" in another, so "EMA-" is ignored.
 * White and off-white are different stock but the program gives them one
 * code, and warehouse codes are unique, so the colour joins the code:
 * "4274 WHITE". Plain finishes (MF, BLACK) don't.
 * PURE except readBomPdf, which loads the PDF reader.
 */

export type BomSection = MaterialListLine["section"];

/** One positioned piece of text on a page (PDF points, origin bottom-left). */
export interface PdfText {
  x: number;
  y: number;
  str: string;
}

const SECTIONS: [RegExp, BomSection][] = [
  [/^ACCESSOR/i, "accessories"],
  [/^GASKET/i, "gaskets"],
  [/^PROFILE/i, "profiles"],
  [/^REINFOR/i, "reinforcement"],
];

/** Arabic presentation forms (ﻼ ﺳ ﻢ) → ordinary letters; spaces collapsed. */
export const normText = (s: string) => s.normalize("NFKC").replace(/\s+/g, " ").trim();

/** Upper case, single spaces, without the "EMA-" the program sometimes prints. */
export function normCode(code: string): string {
  return normText(code).toUpperCase().replace(/^EMA\s*-\s*/, "").replace(/\s*-\s*/g, "-");
}

export const normColor = (c: string) => normText(c).toUpperCase();

/** Finishes that never split stock: hardware metal and black rubber. */
const PLAIN = new Set(["", "MF", "BLACK", "SILVER", "INOX"]);
export const isPlainColor = (c: string) => PLAIN.has(normColor(c));

/** The warehouse code for a line: the program code, plus its colour when it splits stock. */
export function stockCode(code: string, color: string): string {
  const c = normCode(code);
  return isPlainColor(color) ? c : `${c} ${normColor(color)}`;
}

const COLOR_AR: Record<string, string> = {
  WHITE: "أبيض",
  "OFF WHITE": "أوف وايت",
  BEIGE: "بيج",
  BROWN: "بني",
  GREY: "رمادي",
  GRAY: "رمادي",
  BLACK: "أسود",
  "DARK BROWN": "بني غامق",
};
export const colorLabel = (c: string) => COLOR_AR[normColor(c)] ?? normText(c);

/** Warehouse category and unit for a section. */
export const SECTION_STOCK: Record<BomSection, { category: string; unit: string }> = {
  accessories: { category: "إكسسوارات", unit: "قطعة" },
  gaskets: { category: "كاوتش وفرش", unit: "متر" },
  profiles: { category: "قطاعات", unit: "عود" },
  reinforcement: { category: "حديد", unit: "عود" },
};

const NUM = /^\d+(?:\.\d+)?$/;
const LEN = /^(\d+(?:\.\d+)?)\s*M$/i;
const isLatinWord = (s: string) => /^[A-Za-z][A-Za-z .]*$/.test(s);

/** Rows of one page: pieces whose baselines are within 2.5 pt, left to right. */
function rowsOf(items: PdfText[]): PdfText[][] {
  const sorted = [...items].filter((i) => i.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const rows: PdfText[][] = [];
  for (const it of sorted) {
    const row = rows[rows.length - 1];
    if (row && Math.abs(row[0].y - it.y) <= 2.5) row.push(it);
    else rows.push([it]);
  }
  return rows.map((r) => r.sort((a, b) => a.x - b.x));
}

/**
 * Reads the rows of every page. A row counts when it starts with a code at the
 * left and has a whole count right after it; the section carries over pages.
 */
export function parseBom(pages: PdfText[][]): MaterialListLine[] {
  const out: MaterialListLine[] = [];
  let section: BomSection | null = null;
  for (const page of pages) {
    for (const row of rowsOf(page)) {
      const first = normText(row[0].str);
      const sec = SECTIONS.find(([re]) => re.test(first));
      if (sec && row.length <= 2) {
        section = sec[1];
        continue;
      }
      if (!section || row.length < 3) continue;
      const code = row[0];
      // The code column sits at the far left; headers (الكود) and footers never match.
      if (!/[A-Za-z0-9]/.test(first) || /[\u0600-\u06FF]/.test(first)) continue;
      const countAt = row.findIndex((p, i) => i > 0 && NUM.test(normText(p.str)) && p.x - code.x < 160);
      if (countAt < 0) continue;
      const count = Number(normText(row[countAt].str));
      if (!Number.isInteger(count) || count <= 0) continue;
      const rest = row.filter((_, i) => i !== 0 && i !== countAt);
      const lenPiece = rest.find((p) => LEN.test(normText(p.str)) && p.x - code.x < 220);
      const lengthM = lenPiece ? Number(normText(lenPiece.str).match(LEN)![1]) : 0;
      const descParts = rest.filter((p) => p !== lenPiece);
      // The colour is the right-most Latin word (WHITE, OFF WHITE, MF, BLACK…).
      const last = descParts[descParts.length - 1];
      const color = last && isLatinWord(normText(last.str)) && last.x > 400 ? normColor(last.str) : "";
      const desc = descParts
        .filter((p) => p !== (color ? last : null))
        // Arabic reads right to left: the right-most piece comes first.
        .sort((a, b) => b.x - a.x)
        .map((p) => normText(p.str))
        .join(" ")
        // The program stores Arabic brackets mirrored and stretches words with ـ.
        .replace(/[()]/g, (b) => (b === "(" ? ")" : "("))
        .replace(/\u0640/g, "")
        .replace(/\s+/g, " ")
        .trim();
      const { unit } = SECTION_STOCK[section];
      const qty = section === "gaskets" ? Math.round(count * lengthM * 10) / 10 : count;
      const line: MaterialListLine = {
        section,
        code: normCode(code.str),
        name: desc,
        color,
        qty,
        unit,
        lengthMm: section === "profiles" || section === "reinforcement" ? Math.round(lengthM * 1000) : 0,
        itemId: null,
      };
      // The same code and colour twice (the program splits some lists): one line.
      const same = out.find((l) => l.section === line.section && l.code === line.code && l.color === line.color);
      if (same) same.qty = Math.round((same.qty + line.qty) * 1000) / 1000;
      else out.push(line);
    }
  }
  return out;
}

/** The warehouse item for a line: its code with colour, else the bare code when only one item has it. */
export function matchStock(line: Pick<MaterialListLine, "code" | "color">, items: InventoryItem[]): InventoryItem | null {
  const key = stockCode(line.code, line.color);
  const byKey = items.find((i) => i.itemCode && stockCode(i.itemCode, "") === key);
  if (byKey) return byKey;
  if (!isPlainColor(line.color)) return null;
  const bare = items.filter((i) => i.itemCode && normCode(i.itemCode) === normCode(line.code));
  return bare.length === 1 ? bare[0] : null;
}

/** A new warehouse item for a line nobody stocks yet: balance 0, price from the first bill. */
export function newStockItem(line: MaterialListLine, profile: string): Omit<InventoryItem, "id"> {
  const { category, unit } = SECTION_STOCK[line.section];
  const name = isPlainColor(line.color) ? line.name : `${line.name} - ${colorLabel(line.color)}`;
  return {
    name: name || line.code,
    category,
    quantity: 0,
    purchasePrice: 0,
    minStock: 0,
    itemCode: stockCode(line.code, line.color),
    unit,
    length: line.lengthMm || undefined,
    profile: line.section === "profiles" || line.section === "accessories" ? profile : "",
  };
}

// ---------- expected cost ----------

/** The job's list priced at today's warehouse prices; lines with no price are counted apart. */
export function listCost(s: Pick<AppState, "inventory">, list: MaterialList | null | undefined) {
  let cost = 0;
  let unpriced = 0;
  let missing = 0;
  for (const l of list?.lines ?? []) {
    const item = l.itemId ? s.inventory.find((i) => i.id === l.itemId) : null;
    if (!item) {
      missing++;
      continue;
    }
    if (item.purchasePrice > 0) cost += l.qty * item.purchasePrice;
    else unpriced++;
  }
  return { cost: Math.round(cost * 100) / 100, unpriced, missing, lines: list?.lines.length ?? 0 };
}

/** The per-job glass item for a colour: "زجاج شفاف" or "زجاج شفاف دبل". */
export function glassItemFor(jobItems: InventoryItem[], color: string, double: boolean): InventoryItem | null {
  const name = `زجاج ${normText(color)}${double ? " دبل" : ""}`;
  return jobItems.find((i) => normText(i.name) === name) ?? null;
}

/**
 * Glass by the quotation's window areas × each glass type's last price. A
 * window's glass is a little smaller than the window, so this leans high.
 */
export function glassEstimate(s: Pick<AppState, "jobItems">, order: Pick<Order, "quote">) {
  let cost = 0;
  let area = 0;
  let unpriced = 0;
  for (const l of order.quote?.lines ?? []) {
    const a = ((l.width * l.height) / 1e6) * (l.count || 1);
    // A panel instead of glass: no glass to order.
    if (!(a > 0) || l.glass === "panel") continue;
    area += a;
    const item = glassItemFor(s.jobItems, l.glassColor || "شفاف", l.glass === "double");
    if (item && item.purchasePrice > 0) cost += a * item.purchasePrice;
    else unpriced++;
  }
  return { cost: Math.round(cost * 100) / 100, area: Math.round(area * 100) / 100, unpriced };
}

/**
 * The job's expected material cost. With a materials file read: the list at
 * warehouse prices + the glass estimate. Without one: the budget typed by hand.
 */
export function expectedCost(s: Pick<AppState, "inventory" | "jobItems">, order: Pick<Order, "quote" | "materialList" | "materialBudget">) {
  if (!order.materialList?.lines.length) {
    return { fromFile: false as const, total: order.materialBudget ?? 0, materials: 0, glass: 0, glassArea: 0, unpriced: 0, missing: 0 };
  }
  const m = listCost(s, order.materialList);
  const g = glassEstimate(s, order);
  return {
    fromFile: true as const,
    total: Math.round((m.cost + g.cost) * 100) / 100,
    materials: m.cost,
    glass: g.cost,
    glassArea: g.area,
    unpriced: m.unpriced + g.unpriced,
    missing: m.missing,
  };
}

// ---------- reading the PDF (browser) ----------

// The reader is loaded when a file is read, not with the app: it is large and
// most screens never need it. Legacy build: older phone browsers too.
const PDFJS = "https://cdn.jsdelivr.net/npm/pdfjs-dist@6.5.438/legacy/build";

type PdfJs = {
  GlobalWorkerOptions: { workerSrc: string };
  getDocument: (src: { data: Uint8Array }) => { promise: Promise<PdfDoc> };
};
type PdfDoc = { numPages: number; getPage: (n: number) => Promise<PdfPage> };
type PdfPage = { getTextContent: () => Promise<{ items: { str?: string; transform?: number[] }[] }> };

let pdfjs: Promise<PdfJs> | null = null;
function loadPdfJs(): Promise<PdfJs> {
  if (!pdfjs) {
    pdfjs = (import(/* @vite-ignore */ `${PDFJS}/pdf.min.mjs`) as Promise<PdfJs>).then((m) => {
      m.GlobalWorkerOptions.workerSrc = `${PDFJS}/pdf.worker.min.mjs`;
      return m;
    });
    pdfjs.catch(() => (pdfjs = null));
  }
  return pdfjs;
}

/** The positioned text of every page of a PDF. */
export async function pdfText(data: ArrayBuffer, lib?: PdfJs): Promise<PdfText[][]> {
  const m = lib ?? (await loadPdfJs());
  const doc = await m.getDocument({ data: new Uint8Array(data) }).promise;
  const pages: PdfText[][] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const tc = await (await doc.getPage(p)).getTextContent();
    pages.push(
      tc.items
        .filter((i) => i.str && i.transform)
        .map((i) => ({ x: i.transform![4], y: i.transform![5], str: i.str! })),
    );
  }
  return pages;
}

/** Reads a materials PDF. An empty result means it is not a Bill Of Materials (or a scan). */
export async function readBomPdf(data: ArrayBuffer): Promise<MaterialListLine[]> {
  return parseBom(await pdfText(data));
}
