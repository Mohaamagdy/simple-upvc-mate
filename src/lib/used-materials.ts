import { supabase } from "./supabase";
import type { AiError } from "./quote-ai";
import type { AiFile } from "./invoice-ai";
import type { FloorItem, InventoryItem, MaterialListLine, Order, UsedLine } from "./types";
import { matchStock } from "./bom";
import { wholeFor } from "./stock";

/**
 * The materials a job really used (0081): the supervisor ends production with a
 * photo of his paper and a quantity for every item. The items come down from
 * the job's materials file, the quantities from the photo, and what the photo
 * leaves unclear he types. The office then issues it to the job.
 * PURE except readUsedPaper.
 */

/** The note on what the office issued from the supervisor's count (approve_used_materials writes the same words). */
export const USED_ISSUE_NOTE = "أكدها مشرف الفنيين";

/** Why a quantity is still empty, or where it came from. */
export type QtyState = "empty" | "read" | "unclear" | "unit" | "same" | "typed";

export interface UsedRow {
  key: string;
  source: UsedLine["source"];
  section: MaterialListLine["section"] | "";
  name: string;
  code: string;
  color: string;
  lengthMm: number;
  unit: string;
  /** The materials file's quantity; null when the item is not in it. */
  plan: number | null;
  /** As typed, so "2." and "" survive while typing. */
  qty: string;
  state: QtyState;
  itemId: string | null;
  /** The words on the paper, on a line the file doesn't have. */
  text?: string;
  /** He chose to leave it unlinked: no more suggestions; the office links it. */
  kept?: boolean;
}

/** One line the reader saw on the paper. */
export interface PaperLine {
  text: string;
  qty: number;
  unit: string;
  clear: boolean;
  plan: number | null;
  itemId: string | null;
}

/** "٤٫٥" / "4,5" / "4.5" → 4.5; anything that isn't a quantity → null. Zero is a quantity: not used. */
export function readQty(v: string): number | null {
  const s = v
    .trim()
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[٫,]/g, ".");
  if (!/^\d{1,6}(\.\d{1,4})?$/.test(s)) return null;
  return Number(s);
}

const UNITS: [RegExp, string][] = [
  [/عود|عيدان|اعواد|أعواد|بار|عمود/, "bar"],
  [/^م$|متر|امتار|أمتار/, "m"],
  [/قطع|حت[ةه]|حتت|عدد|وحد|حب[ةه]/, "pc"],
  [/علب/, "box"],
  [/كيلو|كجم|^ك$/, "kg"],
  [/لف[ةه]|رول/, "roll"],
];
const unitOf = (u: string) => UNITS.find(([re]) => re.test(u.trim()))?.[1] ?? "";
/** Both written, both known, and not the same: 20 metres are not 20 bars. */
export const unitsDiffer = (a: string, b: string) => !!unitOf(a) && !!unitOf(b) && unitOf(a) !== unitOf(b);

/** The job's materials file as rows to fill, in the file's order. */
export function planRows(plan: MaterialListLine[]): UsedRow[] {
  return plan.map((l, i) => ({
    key: `f${i}`,
    source: "file",
    section: l.section,
    name: l.name || l.code,
    code: l.code,
    color: l.color,
    lengthMm: l.lengthMm || 0,
    unit: l.unit,
    plan: l.qty,
    qty: "",
    state: "empty",
    itemId: l.itemId ?? null,
  }));
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Put what the paper says on the rows. What he typed himself is never touched.
 * An item written twice is added up; one unclear line of it leaves it empty.
 * A line the file doesn't have becomes a row of its own.
 */
export function applyPaper(rows: UsedRow[], lines: PaperLine[], stock: FloorItem[]): UsedRow[] {
  // A paper row he typed in or linked stays; the others come again from this reading.
  const out = rows.filter((r) => r.source !== "paper" || r.state === "typed" || r.kept).map((r) => ({ ...r }));
  const seen = new Map<UsedRow, { sum: number; bad: QtyState | null }>();
  const read = (row: UsedRow, l: PaperLine) => {
    const was = seen.get(row) ?? { sum: 0, bad: null };
    const bad: QtyState | null = !l.clear || !(l.qty > 0) ? "unclear" : unitsDiffer(l.unit, row.unit) ? "unit" : null;
    seen.set(row, { sum: r3(was.sum + (bad ? 0 : l.qty)), bad: was.bad ?? bad });
  };
  let n = out.filter((r) => r.source === "paper").reduce((m, r) => Math.max(m, Number(r.key.slice(1)) + 1), 0);
  for (const l of lines) {
    const inFile = l.plan !== null ? out.find((r) => r.key === `f${l.plan}`) : l.itemId ? out.find((r) => r.source === "file" && r.itemId === l.itemId) : undefined;
    if (inFile) {
      read(inFile, l);
      continue;
    }
    const item = l.itemId ? stock.find((s) => s.id === l.itemId) : undefined;
    const again = out.find((r) => r.source !== "file" && (item ? r.itemId === item.id : r.text ? r.text === l.text : !r.itemId && r.name === l.text));
    if (again) {
      read(again, l);
      continue;
    }
    const row: UsedRow = {
      key: `p${n++}`,
      source: "paper",
      section: "",
      name: item?.name ?? l.text,
      code: item?.code ?? "",
      color: "",
      lengthMm: 0,
      unit: item?.unit || l.unit,
      plan: null,
      qty: "",
      state: "empty",
      itemId: item?.id ?? null,
      text: l.text,
    };
    out.push(row);
    read(row, l);
  }
  for (const [row, x] of seen) {
    if (row.state === "typed" || row.state === "same") continue;
    row.state = x.bad ?? "read";
    row.qty = x.bad ? "" : String(x.sum);
  }
  return out;
}

/** Rows still without a quantity: production can't end while there is one. */
export const openRows = (rows: UsedRow[]) => rows.filter((r) => readQty(r.qty) === null);

/** «زي الملف»: this row, or a whole section's empty ones. */
export const sameAsFile = (rows: UsedRow[], which: (r: UsedRow) => boolean): UsedRow[] =>
  rows.map((r) => (r.plan !== null && which(r) && readQty(r.qty) === null ? { ...r, qty: String(r.plan), state: "same" } : r));

/** More or less than the file: + / − the difference, 0 when equal or not in the file. */
export const planDiff = (r: Pick<UsedRow, "plan" | "qty">): number => {
  const q = readQty(r.qty);
  return r.plan === null || q === null ? 0 : r3(q - r.plan);
};

export const toLines = (rows: UsedRow[]): UsedLine[] =>
  rows.map((r) => ({
    name: r.name,
    code: r.code,
    color: r.color,
    section: r.section,
    lengthMm: r.lengthMm,
    unit: r.unit,
    qty: readQty(r.qty) ?? 0,
    plan: r.plan,
    itemId: r.itemId,
    source: r.source,
  }));

// ---------- names ----------

const norm = (x: string) =>
  x
    .toLowerCase()
    .replace(/[٠-٩]/g, (d) => String("٠١٢٣٤٥٦٧٨٩".indexOf(d)))
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Two words are the same but for one letter (باكتة / باكنه, قايم / قائم). */
function near(a: string, b: string): boolean {
  if (a === b) return true;
  if (a.length < 4 || Math.abs(a.length - b.length) > 1 || /\d/.test(a + b)) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < Math.min(a.length, b.length) - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  return Math.max(a.length, b.length) - i - j <= 1;
}

/** The warehouse items whose names share the most words with `text`, best first; none shared, none listed. */
export function suggestItems(text: string, stock: FloorItem[], max = 2): FloorItem[] {
  const words = norm(text).split(" ").filter(Boolean);
  if (!words.length) return [];
  return stock
    .map((s) => {
      const has = norm(`${s.name} ${s.code}`).split(" ");
      return { s, hit: words.filter((w) => has.some((h) => near(w, h))).length, len: has.length };
    })
    .filter((x) => x.hit > 0)
    .sort((a, b) => b.hit - a.hit || a.len - b.len)
    .slice(0, max)
    .map((x) => x.s);
}

/** Every word typed is somewhere in the name or the code. */
export function searchItems(text: string, stock: FloorItem[], max = 30): FloorItem[] {
  const words = norm(text).split(" ").filter(Boolean);
  return stock.filter((s) => {
    const has = norm(`${s.name} ${s.code}`);
    return words.every((w) => has.includes(w));
  }).slice(0, max);
}

// ---------- the office's side ----------

/** The confirmed line's warehouse item now: linked then, linked since on the job's file, or found by its code. */
export function itemOfLine(l: UsedLine, order: Pick<Order, "materialList"> | undefined, inventory: InventoryItem[]): InventoryItem | null {
  const byId = l.itemId ? inventory.find((i) => i.id === l.itemId) : undefined;
  if (byId) return byId;
  if (l.source !== "file") return null;
  const now = order?.materialList?.lines.find((x) => x.code === l.code && x.color === l.color && x.section === l.section);
  const linked = now?.itemId ? inventory.find((i) => i.id === now.itemId) : undefined;
  return linked ?? (l.code ? matchStock(l, inventory) : null);
}

export interface IssueRow {
  item: InventoryItem;
  quantity: number;
}
/** One line per warehouse item, bars whole, nothing for what was not used. */
export function issueRows(lines: { item: InventoryItem | null; qty: number }[]): IssueRow[] {
  const by = new Map<string, IssueRow>();
  for (const { item, qty } of lines) {
    if (!item || !(qty > 0)) continue;
    const r = by.get(item.id) ?? { item, quantity: 0 };
    r.quantity = r3(r.quantity + qty);
    by.set(item.id, r);
  }
  return [...by.values()].map((r) => ({ ...r, quantity: r3(wholeFor(r.item, r.quantity)) }));
}

// ---------- reading the photo ----------

export async function readUsedPaper(orderId: string, files: AiFile[]): Promise<PaperLine[] | { error: AiError }> {
  try {
    const { data, error } = await supabase.functions.invoke("used-materials-from-photo", { body: { orderId, files } });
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
    const lines = (data as { lines?: unknown }).lines;
    if (!Array.isArray(lines)) return { error: "ai_error" };
    return lines.map((x) => ({
      text: String(x?.text ?? ""),
      qty: Number(x?.qty) || 0,
      unit: String(x?.unit ?? ""),
      clear: x?.clear === true,
      plan: Number.isInteger(x?.plan) ? x.plan : null,
      itemId: x?.itemId ? String(x.itemId) : null,
    }));
  } catch {
    return { error: "network" };
  }
}
