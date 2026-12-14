import { supabase } from "./supabase";
import type { AiError } from "./quote-ai";
import type { InventoryItem, Supplier } from "./types";
import { barMetres, isBar } from "./stock";
import { STOCK, blankRow, type LineRow } from "./purchase-invoice";

/** One printed invoice line, as the reader saw it. */
export interface ReadLine {
  code: string;
  name: string;
  unit: string;
  qty: number;
  price: number;
  total: number;
}

/** A supplier invoice read from its photo(s) / PDF (invoice-from-photo). */
export interface ReadInvoice {
  supplier: string;
  invoiceNo: string;
  date: string;
  lines: ReadLine[];
  discount: number;
  vat: number;
  total: number;
}

export type AiFile = { data: string; mimeType: string };

/** A photo → JPEG at most 2600 px on its long side (invoice text stays readable); a PDF as it is. */
export async function fileForAi(file: File): Promise<AiFile> {
  if (file.type === "application/pdf") {
    const buf = new Uint8Array(await file.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return { data: btoa(bin), mimeType: "application/pdf" };
  }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 2600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return { data: canvas.toDataURL("image/jpeg", 0.85).split(",")[1], mimeType: "image/jpeg" };
}

export async function readInvoice(files: AiFile[]): Promise<ReadInvoice | { error: AiError }> {
  try {
    const { data, error } = await supabase.functions.invoke("invoice-from-photo", { body: { files } });
    if (error) {
      let code = (data as { error?: AiError } | null)?.error;
      const ctx = (error as { context?: Response }).context;
      if (!code && ctx && typeof ctx.json === "function") {
        try {
          code = (await ctx.json())?.error;
        } catch {
          /* not json */
        }
      }
      return { error: code ?? "network" };
    }
    const d = data as Partial<ReadInvoice>;
    return {
      supplier: String(d.supplier ?? ""),
      invoiceNo: String(d.invoiceNo ?? ""),
      date: String(d.date ?? ""),
      lines: Array.isArray(d.lines) ? d.lines : [],
      discount: Number(d.discount) || 0,
      vat: Number(d.vat) || 0,
      total: Number(d.total) || 0,
    };
  } catch {
    return { error: "network" };
  }
}

// ---------- matching against our own lists (done here, never by the AI) ----------

const norm = (x: string) =>
  x
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[ً-ْ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
const compact = (x: string) => norm(x).replace(/\s+/g, "");
const words = (x: string) => new Set(norm(x).split(" ").filter((w) => w.length > 1 || /\d/.test(w)));

/** Share of the shorter name's words found in the other (0..1). */
function overlap(a: string, b: string): number {
  const A = words(a);
  const B = words(b);
  if (!A.size || !B.size) return 0;
  let hit = 0;
  for (const w of A) if (B.has(w)) hit++;
  return hit / Math.min(A.size, B.size);
}

/** The supplier the invoice is from, by name (one contains the other, or most words shared). */
export function matchSupplier(printed: string, suppliers: Supplier[]): Supplier | null {
  const p = compact(printed);
  if (!p) return null;
  const exact = suppliers.find((s) => compact(s.name) === p);
  if (exact) return exact;
  const inside = suppliers.filter((s) => {
    const n = compact(s.name);
    return n.length >= 3 && (p.includes(n) || n.includes(p));
  });
  if (inside.length === 1) return inside[0];
  let best: Supplier | null = null;
  let score = 0;
  for (const s of suppliers) {
    const o = overlap(printed, s.name);
    if (o > score) {
      score = o;
      best = s;
    }
  }
  return score >= 0.6 ? best : null;
}

export type MatchHow = "code" | "name" | "guess" | "none";

/** Our stock item for a printed line: by code, then by the exact name, then by most words shared. */
export function matchItem(line: Pick<ReadLine, "code" | "name">, items: InventoryItem[]): { item: InventoryItem | null; how: MatchHow } {
  const code = compact(line.code);
  if (code) {
    const byCode = items.find((i) => i.itemCode && compact(i.itemCode) === code);
    if (byCode) return { item: byCode, how: "code" };
  }
  const name = compact(line.name);
  const byName = items.find((i) => compact(i.name) === name);
  if (byName) return { item: byName, how: "name" };
  let best: InventoryItem | null = null;
  let score = 0;
  for (const i of items) {
    const o = overlap(line.name, i.name);
    if (o > score) {
      score = o;
      best = i;
    }
  }
  return score >= 0.75 ? { item: best, how: "guess" } : { item: null, how: "none" };
}

/** «م» / «متر» printed as the unit. */
export const isMetreUnit = (unit: string) => /^(م|متر|مت|m|mtr|meter|metre)\.?$/i.test(norm(unit));

/**
 * Table lines from a read invoice. A line that found its item goes to stock
 * as it is; bars printed per metre stay in metres. A line that found nothing
 * keeps the printed name in the search box, for the user to pick or add.
 */
export function rowsFromInvoice(read: ReadInvoice, items: InventoryItem[]): LineRow[] {
  return read.lines.map((l) => {
    const { item, how } = matchItem(l, items);
    const row: LineRow = {
      ...blankRow(STOCK),
      itemId: item?.id ?? "",
      text: item ? "" : l.name,
      quantity: l.qty,
      price: l.price,
      ai: { code: l.code, name: l.name, unit: l.unit, how },
    };
    if (item && isBar(item)) {
      const len = barMetres(item);
      if (isMetreUnit(l.unit)) return { ...row, inM: true, ppm: l.price };
      // Printed per bar (عود): the bar price over its length is the price per metre.
      return { ...row, ppm: len > 0 ? Math.round((l.price / len) * 100) / 100 : 0, inM: false };
    }
    return row;
  });
}
