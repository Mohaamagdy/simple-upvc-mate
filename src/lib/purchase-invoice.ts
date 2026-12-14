import type { InventoryItem } from "./types";
import { barMetres, isBar } from "./stock";

/**
 * A supplier invoice as a table (purchases): line destinations, bars, totals
 * and the stock search. Pure, so it can be tested without the UI.
 */

/** VAT on a tax invoice (فاتورة ضريبية) only. */
export const VAT_RATE = 0.14;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Where a line goes: STOCK (raises the quantity), PENDING (a job not registered yet) or an order id. */
export const STOCK = "__stock__";
export const PENDING = "__pending__";
/** Overhead: an expense item (transport for the shop…), 0046. */
export const OVERHEAD = "__overhead__";

export interface LineRow {
  key: number;
  dest: string;
  itemId: string;
  /** The search text on a stock line; the description on a job line. */
  text: string;
  jobNote: string;
  /** Overhead lines: the expense category. */
  category: string;
  quantity: number;
  price: number;
  /** Bars (0043): quantity in metres, this invoice's bar length (m), price per metre. */
  inM?: boolean;
  len?: number;
  ppm?: number;
  /** Read from the invoice photo: what was printed and how it matched our stock. */
  ai?: { code: string; name: string; unit: string; how: "code" | "name" | "guess" | "none" };
  /** A new item being added right from this line. */
  newItem?: { name: string; category: string; unit: string; length: number };
}

let keySeq = 1;
export const blankRow = (dest = STOCK): LineRow => ({ key: keySeq++, dest, itemId: "", text: "", jobNote: "", category: "", quantity: 1, price: 0 });

/** What a line puts on the invoice: bars at their length × price per metre, else as typed. */
export function effective(r: LineRow, item: InventoryItem | undefined): { quantity: number; price: number; bar: boolean } {
  if (r.dest !== STOCK || !isBar(item)) return { quantity: r.quantity, price: r.price, bar: false };
  const len = r.len ?? barMetres(item!);
  const bars = r.inM ? (len > 0 ? r.quantity / len : 0) : r.quantity;
  // Not rounded to 3 places: 40 m of 6 m bars must still come to 40 × the price per metre.
  return { quantity: Math.round(bars * 1e6) / 1e6, price: Math.round(len * (r.ppm ?? 0) * 100) / 100, bar: true };
}

/** Sub-total, discount, VAT (14% of what is left, on a tax invoice) and the invoice total. */
export function invoiceTotals(sub: number, discount: number, taxInvoice: boolean) {
  const d = Math.min(Math.max(0, discount || 0), sub);
  const vat = taxInvoice ? r2((sub - d) * VAT_RATE) : 0;
  return { sub: r2(sub), discount: r2(d), vat, total: r2(sub - d + vat) };
}

const norm = (x: string) =>
  x.toLowerCase().replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه").replace(/\s+/g, " ").trim();

/** Items whose code or name has every word typed, code matches first. */
export function searchItems(items: InventoryItem[], q: string, max = 8): InventoryItem[] {
  const words = norm(q).split(" ").filter(Boolean);
  if (!words.length) return items.slice(0, max);
  const hits = items.filter((i) => {
    const hay = norm(`${i.itemCode ?? ""} ${i.name} ${i.brand ?? ""}`);
    return words.every((w) => hay.includes(w));
  });
  const code = norm(q);
  return hits
    .sort((a, b) => Number(norm(b.itemCode ?? "").startsWith(code)) - Number(norm(a.itemCode ?? "").startsWith(code)))
    .slice(0, max);
}

