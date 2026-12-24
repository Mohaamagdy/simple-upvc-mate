import {
  MIX,
  areaByHand,
  countDecor,
  defaultListFor,
  dropTypedArea,
  fitTo,
  hasHandle,
  hasQuoteItems,
  isLoose,
  isMeshExtra,
  isTiltTurnType,
  listOf,
  minPriceFor,
  quoteTotals,
  reprice,
  settleLoose,
} from "./quote";
import type { Quote, QuoteConfig, QuoteLine, QuoteOption } from "./types";
import type { WindowShape } from "./window-shape";

/**
 * One quotation, more than one option: the same windows priced on two or three
 * profiles. PURE.
 *
 * The options live inside the one quotation, so the job keeps one number, one
 * deposit and one place in every count. `quote` itself IS the main option:
 * everything that reads a quotation (totals, statements, drawings, materials)
 * reads the main one and needs to know nothing about options.
 *
 *   shared     sizes, count, type, place, notes, drawing, transport, validity, payments
 *   its own    profile, colour, price list, glass, mesh, دوران, handles, Georgian decor, prices, discount
 *
 * Saved: an option's lines hold only what is its own; the rest is read from
 * the main option's line with the same `key`. Blackout sold on its own is
 * saved with each option's separate items, size included (settleLoose).
 */

export interface OptionItem {
  id: string;
  /** The option as a whole quotation of its own (no `options` in it). */
  quote: Quote;
}

/** The id of a quotation's only option, before there were others. */
export const FIRST_OPTION = "o1";

const newKey = () => Math.random().toString(36).slice(2, 10);

/** Every line has its own key (a copied line gets a new one). */
export function withKeys(q: Quote): Quote {
  const seen = new Set<string>();
  let changed = false;
  const lines = q.lines.map((l) => {
    if (l.key && !seen.has(l.key)) {
      seen.add(l.key);
      return l;
    }
    changed = true;
    const key = newKey();
    seen.add(key);
    return { ...l, key };
  });
  return changed ? { ...q, lines } : q;
}

/** What a window is, whatever it is priced on. */
const shared = (l: QuoteLine) => ({
  key: l.key,
  poz: l.poz,
  location: l.location,
  width: l.width,
  height: l.height,
  count: l.count,
  type: l.type,
  notes: l.notes,
  shape: l.shape,
  area3dp: l.area3dp,
  area2dp: l.area2dp,
});
const sharedHead = (q: Quote) => ({ transport: q.transport, validUntil: q.validUntil, split: q.split });

/** Is a price still missing (a window, or a separate item)? */
export const hasPriceGap = (q: Quote) =>
  q.lines.some((l) => !isLoose(l) && !(l.price > 0)) || quoteTotals(q).extras.some((x) => !(x.unitPrice > 0));

// ---------- saved form <-> whole quotations ----------

/** Without the keys that tie the windows of several options together. */
export const withoutKeys = (q: Quote): Quote => ({
  ...q,
  lines: q.lines.map(({ key: _key, ...l }) => l),
  ...(q.extraItems ? { extraItems: q.extraItems.map(({ key: _key, ...x }) => x) } : {}),
});

/** A saved quotation as its options, oldest first (one item when it has no others). */
export function unpackOptions(q: Quote): { mainId: string; items: OptionItem[] } {
  const { options, optionId, ...head } = q;
  const mainId = optionId ?? FIRST_OPTION;
  const main = withKeys(head);
  const items: OptionItem[] = [{ id: mainId, quote: main }];
  for (const o of options ?? []) {
    const { id, lines, ...own } = o;
    const byKey = new Map(lines.map((l) => [l.key, l]));
    items.push({
      id,
      quote: {
        ...own,
        ...sharedHead(main),
        // A window the option does not know has no price there yet.
        lines: main.lines.map((m) => {
          const l = byKey.get(m.key);
          return l ? ({ ...l, ...shared(m) } as QuoteLine) : { ...m, price: 0, listPrice: 0 };
        }),
      },
    });
  }
  items.sort((a, b) => optionNo(a.id) - optionNo(b.id));
  return { mainId, items };
}

/** The options as one quotation to save, `mainId` as the main one. */
export function packOptions(all: OptionItem[], mainId: string): Quote {
  const items = all.map((x) => ({ ...x, quote: settleLoose(x.quote) }));
  const main = items.find((x) => x.id === mainId) ?? items[0];
  if (items.length < 2) return withoutKeys(main.quote);
  return {
    ...main.quote,
    optionId: main.id,
    options: items
      .filter((x) => x !== main)
      .map(({ id, quote: q }): QuoteOption => ({
        id,
        profile: q.profile,
        profileColor: q.profileColor,
        priceListId: q.priceListId,
        manual: q.manual,
        discount: q.discount,
        discountType: q.discountType,
        extraItems: q.extraItems,
        lines: q.lines.map((l) => {
          const own: Partial<QuoteLine> = { ...l };
          for (const k of Object.keys(shared(l)) as (keyof QuoteLine)[]) if (k !== "key") delete own[k];
          return own;
        }),
      })),
  };
}

const optionNo = (id: string) => Number(id.slice(1)) || 0;
export const nextOptionId = (items: OptionItem[]) => `o${Math.max(0, ...items.map((x) => optionNo(x.id))) + 1}`;

/** Another option becomes the main one: what to save on the order. */
export function withMainOption(q: Quote, id: string): { quote: Quote; total: number; totalArea: number; itemCount: number } {
  const quote = packOptions(unpackOptions(q).items, id);
  const t = quoteTotals(quote);
  return { quote, total: t.grandTotal, totalArea: t.area, itemCount: t.count };
}

/**
 * New drawings on an open quotation with Georgian decor: when they change how
 * many pieces it takes (in any option), the quotation to save, drawings and
 * figures together. null = the price does not move, only the drawings are to be saved.
 */
export function withShapes(q: Quote, shapes: { i: number; shape: WindowShape | null }[]): { quote: Quote; total: number; totalArea: number; itemCount: number } | null {
  const lines = q.lines.map((l, i) => {
    const s = shapes.find((x) => x.i === i);
    return s ? { ...l, shape: s.shape ?? undefined } : l;
  });
  const { mainId, items } = unpackOptions({ ...q, lines });
  let moved = false;
  const next = items.map((x) => ({
    ...x,
    quote: {
      ...x.quote,
      lines: x.quote.lines.map((l) => {
        const c = countDecor(l);
        if (c.decorCount !== l.decorCount) moved = true;
        return c;
      }),
    },
  }));
  if (!moved) return null;
  const quote = packOptions(next, mainId);
  const t = quoteTotals(quote);
  return { quote, total: t.grandTotal, totalArea: t.area, itemCount: t.count };
}

/** Each option's name: its profile, with the colour, then a number, when two would read the same. */
export function optionNames(items: OptionItem[], mixLabel: string): Record<string, string> {
  const say = (v: string) => (v === MIX ? mixLabel : v);
  const out: Record<string, string> = {};
  const profile = (x: OptionItem) => say(x.quote.profile ?? x.quote.lines[0]?.profile ?? "");
  const full = (x: OptionItem) => `${profile(x)} ${say(x.quote.profileColor ?? x.quote.lines[0]?.profileColor ?? "")}`.trim();
  const used = new Set<string>();
  for (const x of items) {
    let name = items.filter((y) => profile(y) === profile(x)).length > 1 ? full(x) : profile(x);
    const base = name;
    for (let n = 2; used.has(name); n++) name = `${base} (${n})`;
    used.add(name);
    out[x.id] = name;
  }
  return out;
}

export interface OptionSummary {
  id: string;
  name: string;
  total: number;
  main: boolean;
  /** A price is missing: not printed, not approved. */
  gap: boolean;
}

/** The options of a quotation for the list, the print menu and the approval; empty when there is only one. */
export function optionSummaries(q: Quote | null | undefined, mixLabel: string): OptionSummary[] {
  if (!q?.options?.length || !hasQuoteItems(q)) return [];
  const { mainId, items } = unpackOptions(q);
  const names = optionNames(items, mixLabel);
  return items.map((x) => ({
    id: x.id,
    name: names[x.id],
    total: quoteTotals(x.quote).grandTotal,
    main: x.id === mainId,
    gap: hasPriceGap(x.quote),
  }));
}

/** What to print: one option (missing = the main one) or "all". The name is "" on a quotation with no options. */
export function printedOptions(q: Quote, mixLabel: string, pick?: string): { name: string; quote: Quote }[] {
  if (!q.options?.length || !hasQuoteItems(q)) return [{ name: "", quote: q }];
  const { mainId, items } = unpackOptions(q);
  const names = optionNames(items, mixLabel);
  const chosen = pick === "all" ? items : items.filter((x) => x.id === (pick ?? mainId));
  return (chosen.length ? chosen : items.filter((x) => x.id === mainId)).map((x) => ({ name: names[x.id], quote: x.quote }));
}

// ---------- keeping the windows the same ----------

/** How the offered price stands to the list price (0.95 = 5% under it). */
const rateOf = (l: QuoteLine) => (l.listPrice > 0 && l.price > 0 ? l.price / l.listPrice : 1);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Priced from its list, at the same distance from it as before (never under `floor` × list). */
function repriceAtRate(cfg: QuoteConfig, l: QuoteLine, rate: number): QuoteLine {
  const next = reprice(cfg, l);
  return { ...next, price: r2(next.listPrice * rate) };
}

/**
 * `dst` with the windows of `src`: sizes, counts, types and places are taken
 * over, removed windows go, and a new one takes the profile and colour of the
 * window above it. What can't be priced (no list) is left at 0 to be typed.
 */
export function syncWindows(cfg: QuoteConfig, src: Quote, dst: Quote): Quote {
  const byKey = new Map(dst.lines.map((l) => [l.key, l]));
  const manual = !!dst.manual;
  let above = dst.lines[0];
  const lines = src.lines.map((s) => {
    const own = byKey.get(s.key);
    if (own) {
      let l: QuoteLine = { ...own, ...shared(s) };
      // Blackout on its own is that in every option, and so is a line that no longer is.
      const loose = isLoose(s) !== isLoose(own);
      if (loose) l = { ...l, mesh: s.mesh, plisseM2Price: own.mesh === s.mesh ? own.plisseM2Price : 0 };
      // m² typed by hand is a size too, where the option may carry it. With a factor set nothing is
      // typed any more: what an older quotation has stays until the size changes.
      if (manual && src.manual && areaByHand(cfg, s.type)) l.areaOverride = s.areaOverride;
      l = dropTypedArea(cfg, own, l);
      if (loose || own.type !== s.type) l = manual ? { ...reprice(cfg, l, true), price: 0 } : repriceAtRate(cfg, l, rateOf(own));
      // The drawing and the size are shared, so an option's decor pieces follow them.
      l = countDecor(l);
      if (!isLoose(l)) above = l;
      return l;
    }
    const b = above ?? s;
    const glassColor = listOf(cfg, b)?.glassColors.some((c) => c.name === s.glassColor) ? s.glassColor : b.glassColor;
    // The same kind of window as the one above it costs the same per m²; anything else is typed.
    const alike = b.type === s.type && b.glass === s.glass && b.georgian === s.georgian;
    const base: QuoteLine = {
      ...s,
      profile: b.profile,
      priceListId: b.priceListId,
      profileColor: b.profileColor,
      glassColor,
      group: b.group,
      ...(manual
        ? {
            plisseM2Price: isMeshExtra(s.mesh) && b.mesh === s.mesh ? (b.plisseM2Price ?? 0) : 0,
            tiltTurnM2Price: isTiltTurnType(cfg, s.type) && b.tiltTurn ? (b.tiltTurnM2Price ?? 0) : 0,
            handlePrice: hasHandle(s.handle) && b.handle === s.handle ? (b.handlePrice ?? 0) : 0,
            ...(s.georgianDecor ? { decorPrice: b.georgianDecor ? b.decorPrice : 0 } : {}),
            areaOverride: src.manual ? s.areaOverride : undefined,
            areaFactor: alike ? b.areaFactor : undefined,
          }
        : {}),
    };
    let l: QuoteLine;
    if (manual) l = { ...reprice(cfg, base, true), price: alike ? b.price : 0 };
    else l = reprice(cfg, base);
    if (!isLoose(l)) above = l;
    return l;
  });
  return { ...dst, ...sharedHead(src), lines };
}

// ---------- a copy on another profile ----------

/** What the lines are priced on now: one row for each profile + colour in the quotation. */
export interface CopyFrom {
  key: string;
  profile: string;
  color: string;
}
export const comboKey = (l: Pick<QuoteLine, "profile" | "profileColor">) => JSON.stringify([l.profile, l.profileColor]);

export function copySources(q: Quote): CopyFrom[] {
  const out: CopyFrom[] = [];
  for (const l of q.lines) {
    const key = comboKey(l);
    if (!out.some((x) => x.key === key)) out.push({ key, profile: l.profile, color: l.profileColor });
  }
  return out;
}

export interface CopyPlan {
  /** By comboKey: the price list and colour to go to. "" colour = not chosen yet. */
  to: Record<string, { listId: string; color: string }>;
  /** Glass colours the new list does not have -> the one to use (by `glassKey`). */
  glass: Record<string, string>;
  /** No price list: the old price per m² -> the new one. */
  prices: Record<string, number>;
}
export const glassKey = (listId: string, glassColor: string) => JSON.stringify([listId, glassColor]);

/** Going from one profile to another: its default list, and the same colour when that list has it. */
export function copyTarget(cfg: QuoteConfig, profile: string, color: string): { listId: string; color: string } {
  const pl = defaultListFor(cfg, profile);
  return { listId: pl?.id ?? "", color: pl?.profileColors.some((c) => c.name === color) ? color : "" };
}

/** Glass colours used by the quotation that the chosen lists do not have (a panel has none). */
export function missingGlass(cfg: QuoteConfig, q: Quote, to: CopyPlan["to"]): { key: string; listId: string; from: string }[] {
  const out: { key: string; listId: string; from: string }[] = [];
  for (const l of q.lines) {
    if (l.glass === "panel" || isLoose(l)) continue;
    const listId = to[comboKey(l)]?.listId ?? "";
    const pl = cfg.priceLists.find((p) => p.id === listId);
    if (!pl || pl.glassColors.some((c) => c.name === l.glassColor)) continue;
    const key = glassKey(listId, l.glassColor);
    if (!out.some((x) => x.key === key)) out.push({ key, listId, from: l.glassColor });
  }
  return out;
}

/** No price list: each different price per m² once, with the windows that carry it. */
export function oldPrices(q: Quote): { price: number; types: string[]; count: number }[] {
  const out: { price: number; types: string[]; count: number }[] = [];
  for (const l of q.lines) {
    if (isLoose(l)) continue;
    let row = out.find((x) => x.price === l.price);
    if (!row) out.push((row = { price: l.price, types: [], count: 0 }));
    if (!row.types.includes(l.type)) row.types.push(l.type);
    row.count += l.count || 0;
  }
  return out;
}

/**
 * The same windows on another profile. From a list: the new list's prices, with
 * the same reduction the old ones had (at most the sales cap when `capped`).
 * Without a list: the prices typed in the copy window, 0 where none was typed.
 */
export function copyOnto(cfg: QuoteConfig, q: Quote, plan: CopyPlan, capped: boolean): Quote {
  const manual = !!q.manual;
  let lines = q.lines.map((l) => {
    const to = plan.to[comboKey(l)];
    const pl = cfg.priceLists.find((p) => p.id === to?.listId);
    if (!to || !pl) return l;
    const moved: QuoteLine = {
      ...l,
      ...fitTo(pl, { profileColor: to.color, glassColor: plan.glass[glassKey(pl.id, l.glassColor)] ?? l.glassColor }),
    };
    if (isLoose(l)) return reprice(cfg, moved, manual);
    if (manual) return { ...reprice(cfg, moved, true), price: plan.prices[String(l.price)] ?? 0 };
    const next = repriceAtRate(cfg, moved, rateOf(l));
    return capped ? { ...next, price: Math.max(next.price, minPriceFor(cfg, next.listPrice)) } : next;
  });
  const one = (f: (l: QuoteLine) => string) => (lines.every((l) => f(l) === f(lines[0])) ? f(lines[0]) : MIX);
  const profile = one((l) => l.profile);
  const profileColor = profile === MIX ? MIX : one((l) => l.profileColor);
  if (profileColor !== MIX) lines = lines.map((l) => ({ ...l, group: 0 }));
  return { ...q, lines, profile, profileColor, priceListId: lines[0]?.priceListId ?? "" };
}
