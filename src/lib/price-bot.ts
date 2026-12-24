import type { CompanyInfo, PriceList, QuoteConfig } from "./types";
import { profilesOf, quoteConfig } from "./quote";
import { latinDigits } from "./quote-ai";
import { findAmount, matchNames, norm } from "./money-bot";

/**
 * Price-list edits from the money assistant: "في ليستة الجملة سعر الأبيض بقى
 * 450", "الفيمي الدبل بقى 120", "زوّد ليستة الجملة 5%". Read here, without AI;
 * the card shows every price old → new and saves only those (quote_config).
 * The list is never guessed: when the message did not name one (or named a
 * profile with several), the card asks which.
 */

/**
 * What a price is: a profile colour per m² (or as a sash inside a sash), a
 * glass colour as single / double, georgian, tilt-and-turn, plissé with one / two handles,
 * plissé with blackout, blackout,
 * دوران fixed / moving.
 */
export type PriceTarget = "profile" | "sash" | "single" | "double" | "georgian" | "tiltTurn" | "plisse" | "plisse2" | "plisseBlackout" | "blackout" | "turnFixed" | "turnMoving";
export const PRICE_TARGETS: PriceTarget[] = ["profile", "sash", "single", "double", "georgian", "tiltTurn", "plisse", "plisse2", "plisseBlackout", "blackout", "turnFixed", "turnMoving"];
/** Targets with no colour name: one price per list. */
const LIST_WIDE: PriceTarget[] = ["georgian", "tiltTurn", "plisse", "plisse2", "plisseBlackout", "blackout", "turnFixed", "turnMoving"];
export const isListWide = (t: PriceTarget | null) => !!t && LIST_WIDE.includes(t);
const LIST_FIELD = { georgian: "georgianPrice", tiltTurn: "tiltTurnPrice", plisse: "plissePrice", plisse2: "plisse2Price", plisseBlackout: "plisseBlackoutPrice", blackout: "blackoutPrice", turnFixed: "turnFixedPrice", turnMoving: "turnMovingPrice" } as const;

export interface PriceEdit {
  mode: "set" | "percent";
  listId: string | null;
  /** The lists the message could mean (a profile with several): the card asks which. */
  listChoices: string[];
  /** set: what is priced; null = a glass colour without "سنجل" / "دبل". */
  target: PriceTarget | null;
  /** set: the colour's name (none for georgian / plissé). */
  name: string;
  /** set: the new price per m². */
  price: number;
  /** percent: + raises, − lowers. */
  pct: number;
  /** percent: new prices typed over on the card, by change key. */
  overrides: Record<string, number>;
}

export interface PriceChange {
  key: string;
  target: PriceTarget;
  name: string;
  /** null = a colour not on the list yet (it is added). */
  old: number | null;
  price: number;
}

export type PriceProblem = "list" | "target" | "name" | "price" | "pct" | "nothing";

const r0 = (n: number) => Math.round(n);

/** A name without its article / spelling marks, to compare colours ("الأبيض" = "ابيض"). */
const nameKey = (s: string) =>
  norm(s)
    .split(" ")
    .map((w) => (w.length > 3 && w.startsWith("ال") ? w.slice(2) : w))
    .join(" ");
export const sameName = (a: string, b: string) => nameKey(a) === nameKey(b);

const RE_LIST_WORD = /(^|\s)[وفب]?(ال)?(ليسته|لسته|ليست|ليستات|قائمه|قايمه|قوائم)(\s|$)/;
const RE_SET_VERB = /(^|\s)(بقي|بقا|بقت|بقه|هيبقي|هتبقي|يبقي|تبقي|خلي|خليه|خليها|خلوه|اصبح|اصبحت|يكون|هيكون)(\s|$)/;
const RE_PRICE_WORD = /(^|\s)[وفب]?(ال)?(سعر|اسعار)(\s|$)/;
const RE_UP = /(زود|زودي|زودوا|نزود|هنزود|ارفع|نرفع|هنرفع|زياده|علي|عللي)/;
const RE_DOWN = /(^|\s)(نزل|نزلي|ننزل|هننزل|خفض|نخفض|قلل|نقلل|وطي|نوطي|خصم|اخصم|تخفيض)(\s|$)/;
/** Money-assistant wording that is a purchase / payment, never a price-list edit. */
const RE_NOT_PRICE = /(اشترينا|اشترنا|اشتريت|استلمنا|استلمت|فاتوره|دفعنا|دفعت|صرفنا|صرفت|حصلنا|سددنا|عربون)/;
const RE_TILT_TURN = /مفصل\S*\s*(?:و\s*)?قلاب|قلاب\S*\s*(?:و\s*)?مفصل/;
const RE_GEORGIAN = /(جورجي|جورجيا|جورجيان|جورجين)/;
const RE_PLISSE = /(بليس|بلسيه|بليسيه|بليسه)/;
const RE_BLACKOUT = /(بلاك\s*(?:ا?وت|اوط)|black\s*out)/;
/** Plissé with two handles: "2 يد", "اتنين يد", "يدين" (normalised text). */
const RE_TWO_HANDLES = /(?:^|\s)(?:2|اتنين|اثنين|تنين)\s*(?:يد|ايد)(?:\s|$)|(?:^|\s)[بو]?(?:ال)?(?:يدين|ايدين)(?:\s|$)/;
const RE_SINGLE = /(^|\s)[وب]?(ال)?(سنجل|سينجل|سنجيل|سنحل)(\s|$)/;
const RE_DOUBLE = /(^|\s)[وب]?(ال)?(دبل|دابل|دوبل)(\s|$)/;
const RE_GLASS = /(^|\s)[وب]?(ال)?(زجاج|ازاز|قزاز)(\s|$)/;
const RE_TURN = /(^|\s)[وب]?(ال)?دوران(\s|$)/;
const RE_MOVING = /(متحرك|المتحرك|متحركه)/;
const RE_FIXED_W = /(^|\s)(ال)?(ثابت|ثابته)(\s|$)/;
const RE_SASH = /ضلف\S*\s+(?:\S+\s+)?(داخل|جوه|جوا|في)\s+(ال)?ضلف/;

/** Words that are never part of a colour's name. */
const STOP = new Set(
  (
    "سعر اسعار لون الوان بقي بقا بقت بقه هيبقي هتبقي يبقي تبقي خلي خليه خليها خلوه اصبح اصبحت يكون هيكون في ف " +
    "ليسته لسته ليست قائمه قايمه جنيه ج جم للمتر متر م بالمتر ب بتاع بتاعه بتاعت من و ده دي بتاعها علي الي ل " +
    "سنجل سينجل دبل دابل دوبل زجاج ازاز قزاز قطاع خلاص بس يا كده كمان عندنا عندي ال ضلفه ضلف داخل جوه جوا"
  ).split(" "),
);
const stripAl = (w: string) => (w.length > 3 && w.startsWith("ال") ? w.slice(2) : w.replace(/^[وفب]ال/, "").replace(/^لل/, ""));

/**
 * The colour named in the message when it is on no list: the words left once
 * the list, the profile, the numbers and the wording are taken out.
 */
function leftoverName(text: string, taken: string[]): string {
  const takenKeys = new Set(taken.flatMap((x) => nameKey(x).split(" ")));
  return latinDigits(text)
    .split(/\s+/)
    .filter((w) => {
      const n = norm(w);
      if (!n || /\d/.test(n)) return false;
      if (STOP.has(n) || STOP.has(stripAl(n)) || STOP.has(n.replace(/^[وفبل]/, ""))) return false;
      return !takenKeys.has(nameKey(n)) && !takenKeys.has(stripAl(n));
    })
    .join(" ")
    .replace(/[.,،؟!?:]+$/g, "")
    .trim();
}

/** A price-list edit in the message, or null when it is not one. */
export function parsePriceEdit(text: string, cfg: QuoteConfig): PriceEdit | null {
  const t = norm(text);
  if (RE_NOT_PRICE.test(t)) return null;
  const pctM = latinDigits(text).match(/(\d+(?:[.,]\d+)?)\s*(?:%|٪|في\s*الم[يئ]+[هة]|بالم[يئ]+[هة])/);
  const lists = matchNames(text, cfg.priceLists, (l) => l.name);
  const profiles = matchNames(text, profilesOf(cfg), (p) => p);
  const listWord = RE_LIST_WORD.test(t);
  const anyColor =
    matchNames(text, cfg.priceLists.flatMap((l) => [...l.profileColors, ...l.glassColors]), (c) => c.name).length > 0;

  let mode: PriceEdit["mode"] | null = null;
  if (pctM && (RE_UP.test(t) || RE_DOWN.test(t)) && (listWord || lists.length || profiles.length || RE_PRICE_WORD.test(t))) mode = "percent";
  else if (findAmount(text) > 0 && RE_SET_VERB.test(t) && (listWord || ((RE_PRICE_WORD.test(t) || anyColor || RE_GEORGIAN.test(t) || RE_PLISSE.test(t) || RE_BLACKOUT.test(t)) && (lists.length || profiles.length))))
    mode = "set";
  else if (findAmount(text) > 0 && listWord && RE_PRICE_WORD.test(t)) mode = "set";
  if (!mode) return null;

  // The list: named, or the only list of a named profile. Otherwise ask.
  let listId: string | null = null;
  let listChoices: string[] = [];
  if (lists.length === 1) listId = lists[0].id;
  else if (lists.length > 1) listChoices = lists.map((l) => l.id);
  else if (profiles.length === 1) {
    const mine = cfg.priceLists.filter((l) => l.profile === profiles[0]);
    if (mine.length === 1) listId = mine[0].id;
    else listChoices = mine.map((l) => l.id);
  }
  const list = cfg.priceLists.find((l) => l.id === listId);

  const edit: PriceEdit = { mode, listId, listChoices, target: null, name: "", price: 0, pct: 0, overrides: {} };
  if (mode === "percent") {
    const pct = Number(pctM![1].replace(",", "."));
    edit.pct = RE_DOWN.test(t) ? -pct : pct;
    return edit;
  }

  edit.price = findAmount(text);
  if (RE_TURN.test(t)) {
    // "الدوران بقى 500" without ثابت/متحرك: the card asks which.
    edit.target = RE_MOVING.test(t) ? "turnMoving" : RE_FIXED_W.test(t) ? "turnFixed" : null;
    return edit;
  }
  if (RE_TILT_TURN.test(t)) edit.target = "tiltTurn";
  else if (RE_GEORGIAN.test(t)) edit.target = "georgian";
  else if (RE_BLACKOUT.test(t)) edit.target = RE_PLISSE.test(t) ? "plisseBlackout" : "blackout";
  else if (RE_PLISSE.test(t)) edit.target = RE_TWO_HANDLES.test(t) ? "plisse2" : "plisse";
  if (edit.target) return edit;
  const sash = RE_SASH.test(t);

  const pool = list ? [list] : cfg.priceLists;
  const takenNames = [...lists.map((l) => l.name), ...profiles, ...(list ? [list.name, list.profile] : [])];
  const glassHit = matchNames(text, uniqueNames(pool.flatMap((l) => l.glassColors.map((c) => c.name))), (n) => n);
  const profileHit = matchNames(text, uniqueNames(pool.flatMap((l) => l.profileColors.map((c) => c.name))), (n) => n);
  const single = RE_SINGLE.test(t);
  const double = RE_DOUBLE.test(t);
  const glassSaid = single || double || RE_GLASS.test(t);
  const glassTarget: PriceTarget | null = single && !double ? "single" : double && !single ? "double" : null;

  if (glassSaid || (glassHit.length && !profileHit.length)) {
    edit.target = glassTarget;
    edit.name = glassHit.length === 1 ? glassHit[0] : leftoverName(text, takenNames);
    // A glass colour named without single/double: the card asks (target stays null).
  } else if (profileHit.length === 1) {
    edit.target = sash ? "sash" : "profile";
    edit.name = profileHit[0];
  } else {
    // Not on the list: a new profile colour (the card can switch it to glass).
    edit.target = sash ? "sash" : "profile";
    edit.name = profileHit.length > 1 ? "" : leftoverName(text, takenNames);
  }
  return edit;
}

const uniqueNames = (xs: string[]) => [...new Set(xs.filter(Boolean))];

const keyOf = (target: PriceTarget, name: string) => `${target}:${nameKey(name)}`;

/** The edit's changes against the list as it is now: every price old → new. */
export function priceChanges(cfg: QuoteConfig, e: PriceEdit): PriceChange[] {
  const list = cfg.priceLists.find((l) => l.id === e.listId);
  if (!list) return [];
  if (e.mode === "set") {
    if (!e.target || !(e.price > 0)) return [];
    if (isListWide(e.target)) {
      const t = e.target as keyof typeof LIST_FIELD;
      return [{ key: keyOf(t, ""), target: t, name: "", old: list[LIST_FIELD[t]], price: e.price }];
    }
    const name = e.name.trim();
    if (!name) return [];
    if (e.target === "profile" || e.target === "sash") {
      const o = list.profileColors.find((c) => sameName(c.name, name));
      const old = o ? (e.target === "sash" ? o.sash : o.price) : null;
      return [{ key: keyOf(e.target, name), target: e.target, name: o?.name ?? name, old, price: e.price }];
    }
    const g = list.glassColors.find((c) => sameName(c.name, name));
    const old = g ? (e.target === "single" ? g.price : g.double) : null;
    return [{ key: keyOf(e.target, name), target: e.target, name: g?.name ?? name, old, price: e.price }];
  }
  const f = 1 + e.pct / 100;
  const rows: PriceChange[] = [
    ...list.profileColors.flatMap((c) => [
      { target: "profile" as const, name: c.name, old: c.price },
      { target: "sash" as const, name: c.name, old: c.sash },
    ]),
    ...list.glassColors.flatMap((c) => [
      { target: "single" as const, name: c.name, old: c.price },
      { target: "double" as const, name: c.name, old: c.double },
    ]),
    { target: "georgian" as const, name: "", old: list.georgianPrice },
    { target: "tiltTurn" as const, name: "", old: list.tiltTurnPrice },
    { target: "plisse" as const, name: "", old: list.plissePrice },
    { target: "plisse2" as const, name: "", old: list.plisse2Price },
    { target: "plisseBlackout" as const, name: "", old: list.plisseBlackoutPrice },
    { target: "blackout" as const, name: "", old: list.blackoutPrice },
    { target: "turnFixed" as const, name: "", old: list.turnFixedPrice },
    { target: "turnMoving" as const, name: "", old: list.turnMovingPrice },
  ]
    .filter((r) => r.old > 0)
    .map((r) => {
      const key = keyOf(r.target, r.name);
      const typed = e.overrides[key];
      return { ...r, key, price: typed !== undefined && typed >= 0 ? typed : Math.max(0, r0(r.old * f)) };
    });
  return rows;
}

export function priceProblems(cfg: QuoteConfig, e: PriceEdit): PriceProblem[] {
  const out: PriceProblem[] = [];
  if (!cfg.priceLists.some((l) => l.id === e.listId)) out.push("list");
  if (e.mode === "set") {
    if (!e.target) out.push("target");
    else if (!isListWide(e.target) && !e.name.trim()) out.push("name");
    if (!(e.price > 0)) out.push("price");
  } else {
    if (!e.pct || e.pct <= -100) out.push("pct");
    else if (!out.includes("list") && priceChanges(cfg, e).length === 0) out.push("nothing");
  }
  return out;
}

/** The config with the changes made on the edit's list only; a new colour is added. */
export function applyPriceEdit(cfg: QuoteConfig, e: PriceEdit, changes: PriceChange[]): QuoteConfig {
  const priceLists = cfg.priceLists.map((l): PriceList => {
    if (l.id !== e.listId) return l;
    const next: PriceList = { ...l, profileColors: l.profileColors.map((c) => ({ ...c })), glassColors: l.glassColors.map((c) => ({ ...c })) };
    for (const ch of changes) {
      if (isListWide(ch.target)) next[LIST_FIELD[ch.target as keyof typeof LIST_FIELD]] = ch.price;
      else if (ch.target === "profile" || ch.target === "sash") {
        const o = next.profileColors.find((c) => sameName(c.name, ch.name));
        if (o) o[ch.target === "sash" ? "sash" : "price"] = ch.price;
        else next.profileColors.push({ name: ch.name.trim(), price: ch.target === "profile" ? ch.price : 0, sash: ch.target === "sash" ? ch.price : 0, panel: 0 });
      } else {
        const g = next.glassColors.find((c) => sameName(c.name, ch.name));
        if (g) g[ch.target === "single" ? "price" : "double"] = ch.price;
        else next.glassColors.push({ name: ch.name.trim(), price: ch.target === "single" ? ch.price : 0, double: ch.target === "double" ? ch.price : 0 });
      }
    }
    return next;
  });
  return { ...cfg, priceLists };
}

export interface PriceDiffRow {
  list: string;
  target: PriceTarget | "list";
  name: string;
  /** null = added (a colour or a whole list). */
  old: number | null;
  /** null = removed. */
  price: number | null;
}

/**
 * What changed between two saved quote configs (the audit log's
 * company_settings rows): every price, per list, old → new. Lists are matched
 * by id; a whole list added / removed is one row. Other settings that changed
 * are named in `other`.
 */
export function priceDiff(oldRaw: unknown, newRaw: unknown): { rows: PriceDiffRow[]; other: string[] } {
  const a = quoteConfigOf(oldRaw);
  const b = quoteConfigOf(newRaw);
  const rows: PriceDiffRow[] = [];
  const flat = (l: PriceList) =>
    new Map<string, { target: PriceTarget; name: string; price: number }>([
      ...l.profileColors.flatMap((c) => [
        [keyOf("profile", c.name), { target: "profile" as const, name: c.name, price: c.price }] as const,
        [keyOf("sash", c.name), { target: "sash" as const, name: c.name, price: c.sash }] as const,
      ]),
      ...l.glassColors.flatMap((c) => [
        [keyOf("single", c.name), { target: "single" as const, name: c.name, price: c.price }] as const,
        [keyOf("double", c.name), { target: "double" as const, name: c.name, price: c.double }] as const,
      ]),
      [keyOf("georgian", ""), { target: "georgian" as const, name: "", price: l.georgianPrice }] as const,
      [keyOf("tiltTurn", ""), { target: "tiltTurn" as const, name: "", price: l.tiltTurnPrice }] as const,
      [keyOf("plisse", ""), { target: "plisse" as const, name: "", price: l.plissePrice }] as const,
      [keyOf("plisse2", ""), { target: "plisse2" as const, name: "", price: l.plisse2Price }] as const,
      [keyOf("plisseBlackout", ""), { target: "plisseBlackout" as const, name: "", price: l.plisseBlackoutPrice }] as const,
      [keyOf("blackout", ""), { target: "blackout" as const, name: "", price: l.blackoutPrice }] as const,
      [keyOf("turnFixed", ""), { target: "turnFixed" as const, name: "", price: l.turnFixedPrice }] as const,
      [keyOf("turnMoving", ""), { target: "turnMoving" as const, name: "", price: l.turnMovingPrice }] as const,
    ]);
  for (const nl of b.priceLists) {
    const ol = a.priceLists.find((l) => l.id === nl.id);
    if (!ol) {
      rows.push({ list: nl.name, target: "list", name: nl.profile, old: null, price: 0 });
      continue;
    }
    const before = flat(ol);
    const after = flat(nl);
    for (const [k, v] of after) {
      const o = before.get(k);
      // A new colour's other price left at 0 is not worth a line.
      if (!o) {
        if (v.price > 0 || v.target === "profile" || v.target === "single") rows.push({ list: nl.name, target: v.target, name: v.name, old: null, price: v.price });
      }
      else if (o.price !== v.price) rows.push({ list: nl.name, target: v.target, name: v.name, old: o.price, price: v.price });
    }
    for (const [k, o] of before) if (!after.has(k)) rows.push({ list: nl.name, target: o.target, name: o.name, old: o.price, price: null });
  }
  for (const ol of a.priceLists) if (!b.priceLists.some((l) => l.id === ol.id)) rows.push({ list: ol.name, target: "list", name: ol.profile, old: 0, price: null });
  const other = (["types", "typeDefaults", "maxDiscountPct", "sashAreaFactor", "validityDays", "defaultSplit", "terms", "notes"] as const).filter(
    (k) => JSON.stringify(a[k]) !== JSON.stringify(b[k]),
  );
  // Renamed lists / moved profiles with no price change still count as a change.
  if (!rows.length && JSON.stringify(a.priceLists) !== JSON.stringify(b.priceLists)) other.push("priceLists" as never);
  return { rows, other: other as string[] };
}

const quoteConfigOf = (raw: unknown) => quoteConfig({ name: "", phone: "", address: "", currency: "", quoteConfig: (raw ?? {}) as QuoteConfig } as CompanyInfo);
