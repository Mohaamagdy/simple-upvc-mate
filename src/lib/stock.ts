import type { InventoryItem, Order } from "./types";

/**
 * Stock by profile system (0042). An item's `profile` is one of the price
 * lists' profiles (Emapen, …) or "" = general (any profile: silicone, screws…).
 * PURE: the inventory page, the money assistant and the job card read it.
 */

export const GENERAL = "";

/** EMA for Emapen; GEN for general; PRF when the name has no Latin letters. */
export function profilePrefix(profile: string): string {
  if (!profile.trim()) return "GEN";
  const latin = profile.replace(/[^A-Za-z]/g, "").toUpperCase();
  return latin.length >= 2 ? latin.slice(0, 3) : "PRF";
}

const CATEGORY_PREFIX: [RegExp, string][] = [
  [/بروفا?يل|قطاع|profile/i, "PR"],
  [/إكسسوار|اكسسوار|كسسوار|accessor/i, "AC"],
  [/زجاج|glass/i, "GL"],
  [/حديد|تسليح|steel|reinforc/i, "ST"],
  [/مستهلك|consum/i, "CN"],
  [/سلك|mesh/i, "MS"],
  [/كاوتش|جوان|gasket|rubber/i, "GS"],
];

/** PR for بروفايلات, AC for إكسسوارات, …; the first Latin letters, else IT. */
export function categoryPrefix(category: string): string {
  for (const [re, p] of CATEGORY_PREFIX) if (re.test(category)) return p;
  const latin = category.replace(/[^A-Za-z]/g, "").toUpperCase();
  return latin.length >= 2 ? latin.slice(0, 2) : "IT";
}

/** The next free code for this profile and category, e.g. EMA-PR-004. */
export function suggestCode(codes: (string | undefined)[], profile: string, category: string): string {
  const prefix = `${profilePrefix(profile)}-${categoryPrefix(category)}-`;
  let max = 0;
  for (const c of codes) {
    const s = (c ?? "").trim().toUpperCase();
    if (!s.startsWith(prefix)) continue;
    const n = Number(s.slice(prefix.length));
    if (Number.isInteger(n) && n > max) max = n;
  }
  return `${prefix}${String(max + 1).padStart(3, "0")}`;
}

/** Another item already uses this code (case and spaces ignored). */
export const codeTaken = (items: InventoryItem[], code: string | undefined, exceptId?: string) => {
  const c = (code ?? "").trim().toLowerCase();
  return !!c && items.some((i) => i.id !== exceptId && (i.itemCode ?? "").trim().toLowerCase() === c);
};

/** Profiles to choose from: the price lists' first, then any still on items. */
export function stockProfiles(listProfiles: string[], items: InventoryItem[]): string[] {
  const out = listProfiles.filter((p) => p.trim());
  for (const i of items) if (i.profile && !out.includes(i.profile)) out.push(i.profile);
  return out;
}

/** The profiles a job's quotation uses (empty: none known). */
export function jobProfiles(order: Pick<Order, "quote"> | null | undefined): Set<string> {
  const out = new Set<string>();
  for (const l of order?.quote?.lines ?? []) if (l.profile?.trim()) out.add(l.profile.trim());
  return out;
}

/** The item is for another profile than the job's (general items never are). */
export const otherProfile = (item: Pick<InventoryItem, "profile"> | undefined, profiles: Set<string>) =>
  !!item?.profile && profiles.size > 0 && !profiles.has(item.profile);

/** Items for a job: its profiles and general ones first, then the rest. */
export function forJob(items: InventoryItem[], profiles: Set<string>): { mine: InventoryItem[]; others: InventoryItem[] } {
  const sorted = [...items].sort(byCodeName);
  if (profiles.size === 0) return { mine: sorted, others: [] };
  return {
    mine: sorted.filter((i) => !otherProfile(i, profiles)),
    others: sorted.filter((i) => otherProfile(i, profiles)),
  };
}

export const byCodeName = (a: InventoryItem, b: InventoryItem) =>
  (a.itemCode || "￿").localeCompare(b.itemCode || "￿") || (a.name ?? "").localeCompare(b.name ?? "");

/** "Name · Emapen" — the item with its profile, for pick lists. */
export const itemLabel = (i: InventoryItem, general: string) =>
  `${i.itemCode ? `${i.itemCode} — ` : ""}${i.name} · ${i.profile || general}`;

export interface StockGroup {
  category: string;
  items: number;
  value: number;
  low: number;
  profiles: { profile: string; items: InventoryItem[] }[];
}

/** Category → profile → items. Categories in the given order, general last. */
export function groupStock(items: InventoryItem[], categories: string[], profiles: string[]): StockGroup[] {
  const cats = [...categories];
  for (const i of items) if (!cats.includes(i.category)) cats.push(i.category);
  const rank = (p: string) => (p === GENERAL ? 1e6 : profiles.indexOf(p) < 0 ? 1e5 : profiles.indexOf(p));
  const out: StockGroup[] = [];
  for (const category of cats) {
    const mine = items.filter((i) => i.category === category);
    if (!mine.length) continue;
    const ps = [...new Set(mine.map((i) => i.profile ?? GENERAL))].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
    out.push({
      category,
      items: mine.length,
      value: Math.round(mine.reduce((a, i) => a + i.quantity * i.purchasePrice, 0) * 100) / 100,
      low: mine.filter((i) => i.quantity <= i.minStock).length,
      profiles: ps.map((profile) => ({ profile, items: mine.filter((i) => (i.profile ?? GENERAL) === profile).sort(byCodeName) })),
    });
  }
  return out;
}

/** Price list profiles renamed on save: old name → new name (by list id). */
export function renamedProfiles(
  before: { id: string; profile: string }[],
  after: { id: string; profile: string }[],
): [string, string][] {
  const still = new Set(after.map((l) => l.profile));
  const out = new Map<string, string>();
  for (const a of after) {
    const b = before.find((x) => x.id === a.id);
    if (b && b.profile && b.profile !== a.profile && !still.has(b.profile) && !out.has(b.profile)) out.set(b.profile, a.profile);
  }
  return [...out];
}

// ---------- units (0043) ----------

/** A bar (profiles, reinforcing steel): counted whole; `length` is its length in mm. */
export const BAR = "عود";
export const UNITS = [BAR, "قطعة", "متر", "كيلو", "لوح", "أنبوبة", "علبة", "لفة", "طقم", "لتر"];

/** The unit (and bar length) a new item of this category usually has. */
export function unitFor(category: string): { unit: string; length?: number } {
  if (/بروفا?يل|قطاع|profile/i.test(category)) return { unit: BAR, length: 6000 };
  if (/حديد|تسليح|steel/i.test(category)) return { unit: BAR };
  if (/زجاج|glass/i.test(category)) return { unit: "لوح" };
  return { unit: "قطعة" };
}

/** Counted in whole bars of a known length. */
export const isBar = (i: Pick<InventoryItem, "unit" | "length"> | undefined) =>
  !!i && i.unit === BAR && (i.length ?? 0) > 0;

/** The bar length in metres (6 for a 6000 mm bar). */
export const barMetres = (i: Pick<InventoryItem, "length">) => Math.round((i.length ?? 0)) / 1000;

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** "20 عود (120 م)", "15 قطعة", or just "20" for an item with no unit. */
export function fmtQty(i: Pick<InventoryItem, "unit" | "length"> | undefined, q: number, m = "م"): string {
  const n = r3(q);
  if (!i?.unit) return String(n);
  if (isBar(i)) return `${n} ${i.unit} (${r3(n * barMetres(i))} ${m})`;
  return `${n} ${i.unit}`;
}

/** Metres given as bars: whole or not, and the nearest whole counts around it. */
export function metresAsBars(metres: number, barM: number): { bars: number; whole: boolean; lower: number; upper: number } {
  if (!(barM > 0)) return { bars: metres, whole: true, lower: metres, upper: metres };
  const bars = metres / barM;
  const whole = Math.abs(bars - Math.round(bars)) < 1e-6;
  return { bars: r3(bars), whole, lower: r3(Math.floor(bars + 1e-6) * barM), upper: r3(Math.ceil(bars - 1e-6) * barM) };
}

/** Bars are reserved and issued whole: a part bar becomes one more. */
export const wholeFor = (i: Pick<InventoryItem, "unit"> | undefined, q: number) =>
  i?.unit === BAR ? Math.ceil(q - 1e-6) : q;
