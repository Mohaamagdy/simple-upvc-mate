import { supabase, type Profile } from "./supabase";
import { MESH_TYPES, MIN_WINDOW_M2, TURN_TYPES, areaByHand, defaultListFor, isMeshExtra, isSashType, isTiltTurnType, listsFor, profilesOf, sashAreaFactor, windowM2 } from "./quote";
import type { HandleType, MeshType, QuoteConfig, QuoteExtraItem, TurnType } from "./types";

/**
 * Quotation lines from a WhatsApp message or a photo of a measurements sheet,
 * read by the `quote-from-text` edge function. The AI only READS: sizes come
 * back as written and are turned into millimetres here with fixed rules.
 * Prices come from the price lists, unless the message or photo has them
 * written: then the quotation opens with no price list (prices typed), and a
 * row's total is turned into a price per m² here, never by the AI.
 */

export type AiUnit = "mm" | "cm" | "m" | "";

/** One line as the edge function returns it. */
export interface AiLine {
  location: string;
  type: string;
  width: number;
  height: number;
  unit: AiUnit;
  count: number;
  glass: "single" | "double" | "panel" | "unknown";
  glassColor: string;
  mesh: MeshType | "unknown";
  georgian: "yes" | "no" | "unknown";
  /** دوران (older function versions send none). */
  turn?: TurnType | "unknown";
  /** «ضلفة داخل ضلفة» written: the line takes that window type. */
  sashInSash?: "yes" | "no" | "unknown";
  /** Blackout sold on its own, by size, with no window (older function versions send none). */
  noWindow?: "yes" | "no" | "unknown";
  /** A pricier handle (older function versions send none). */
  handle?: HandleType | "unknown";
  handleCount?: number;
  /** Written prices for this window (0 = not written). */
  priceM2?: number;
  lineTotal?: number;
  /** m² per window written (sash in a sash), 0 = not written. */
  area?: number;
  /** Only when written next to this window and different from the top of the message. */
  profile: string;
  profileColor: string;
  notes: string;
  unsure: boolean;
  note: string;
}

/** Prices written for the whole message (0 = not written). */
export interface AiPrices {
  perM2: number;
  plisse: number;
  plisse2: number;
  /** Plissé and blackout together, one price per m². */
  plisseBlackout: number;
  blackout: number;
  jumbo: number;
  superJumbo: number;
  turnFixed: number;
  turnMoving: number;
  /** مفصلي قلاب extra per m². */
  tiltTurn: number;
  transport: number;
  discount: number;
  discountPct: number;
}
const PRICE_KEYS: (keyof AiPrices)[] = ["perM2", "plisse", "plisse2", "plisseBlackout", "blackout", "jumbo", "superJumbo", "turnFixed", "turnMoving", "tiltTurn", "transport", "discount", "discountPct"];
export const toPrices = (raw: unknown): AiPrices => {
  const p = (raw ?? {}) as Record<string, unknown>;
  return Object.fromEntries(PRICE_KEYS.map((k) => [k, Math.max(0, Number(p[k]) || 0)])) as unknown as AiPrices;
};

/**
 * A line under review, with the workshop's usual specs already filled in
 * (QuoteConfig.typeDefaults). Only what the customer must say and did not
 * is left empty ("") — and the line is then marked for checking.
 */
export interface DraftLine {
  location: string;
  type: string;
  width: number;
  height: number;
  count: number;
  /** "panel" = a solid panel instead of glass (no glass colour). */
  glass: "single" | "double" | "panel" | "";
  glassColor: string;
  mesh: MeshType;
  /** Blackout sold on its own: a size and no window (isLooseDraft); its type stays "". */
  noWindow?: boolean;
  georgian: boolean;
  turn: TurnType;
  /** Missing (drafts saved before) = none. */
  handle?: HandleType;
  /** Handles per window (default 1). */
  handleCount?: number;
  /**
   * Prices written in the message / photo (missing = not written). Any of
   * them makes the quotation open with no price list, these prices in it.
   */
  price?: number;
  /** The row's written total, if any: `price` follows it when the type is corrected. */
  rowTotal?: number;
  /** Price per m² of the line's separate mesh (plissé, blackout). */
  plissePrice?: number;
  /** مفصلي قلاب extra per m² (separate item). */
  tiltTurnPrice?: number;
  handlePrice?: number;
  turnPrice?: number;
  /** m² per window written for a sash-in-sash window (typed by hand on the quotation). */
  area?: number;
  /** "" = the header's (DraftHeader). */
  profile: string;
  profileColor: string;
  /** Free text kept on the quotation line and printed. */
  notes: string;
  unsure: boolean;
  /** The AI's word on what was unclear (shown in the review only). */
  note: string;
  /** The sizes as written, when they were converted to mm. */
  written?: string;
}

/** Profile and colour for the whole message (written once at its top), and its transport / discount if written. */
export interface DraftHeader {
  profile: string;
  profileColor: string;
  /** Rows of the message that no window carries («عدد 5 أكرة جامبو»): separate items under the windows. */
  items?: QuoteExtraItem[];
  transport?: number;
  discount?: number;
  discountType?: "amount" | "pct";
}

/** Transport and discount written in a message (only what was written). */
export const moneyOf = (p: AiPrices): Pick<DraftHeader, "transport" | "discount" | "discountType"> => ({
  ...(p.transport > 0 ? { transport: p.transport } : {}),
  ...(p.discountPct > 0 ? { discount: p.discountPct, discountType: "pct" as const } : p.discount > 0 ? { discount: p.discount, discountType: "amount" as const } : {}),
});

const ITEM_KINDS: QuoteExtraItem["kind"][] = ["jumbo", "superJumbo", "plisse", "plisse2", "plisseBlackout", "blackout", "tiltTurn"];
/**
 * The bot's separate items as the quotation keeps them. A unit price missing
 * but a total written: the unit price is the total ÷ the quantity, worked out
 * here, not by the AI.
 */
export function toItems(raw: unknown): QuoteExtraItem[] {
  if (!Array.isArray(raw)) return [];
  const out: QuoteExtraItem[] = [];
  for (const r of raw.slice(0, 20) as Record<string, unknown>[]) {
    const kind = String(r?.kind ?? "") as QuoteExtraItem["kind"];
    const qty = Math.round((Number(r?.qty) || 0) * 1000) / 1000;
    if (!ITEM_KINDS.includes(kind) || !(qty > 0)) continue;
    let unitPrice = Math.max(0, Number(r?.unitPrice) || 0);
    const total = Math.max(0, Number(r?.total) || 0);
    if (!unitPrice && total) unitPrice = total / qty;
    out.push({ kind, qty, unitPrice: Math.round(unitPrice * 100) / 100 });
  }
  return out;
}

/** Blackout sold on its own: only its size (and its price) matter. */
export const isLooseDraft = (d: Pick<DraftLine, "noWindow" | "mesh">) => !!d.noWindow && d.mesh === "blackout";

/** A draft line carries a written price (so the quotation opens with no price list). */
export const draftPriced = (d: DraftLine) =>
  d.price !== undefined || d.plissePrice !== undefined || d.tiltTurnPrice !== undefined || d.handlePrice !== undefined || d.turnPrice !== undefined;

/**
 * A row's written total → a price per m² on the m² the quotation will bill (at
 * least 1 m² per window, the sash-in-sash factor, 3 decimals), so the row comes
 * to the same total.
 */
export function priceFromTotal(cfg: QuoteConfig, d: Pick<DraftLine, "type" | "width" | "height" | "count" | "area">, total: number): number | undefined {
  const factor = sashAreaFactor(cfg, d.type) ?? 1;
  const one = d.area ?? (windowM2(d.width, d.height, factor) || MIN_WINDOW_M2 * factor);
  const billed = Math.round(Math.round(one * 1000) * d.count) / 1000;
  return billed > 0 ? Math.round((total / billed) * 100) / 100 : undefined;
}

/**
 * A size as written → millimetres. With a written unit it is exact; without,
 * the size of the number decides: up to 10 is metres (1.2), up to 400 is
 * centimetres (120), more is millimetres (1200). 300–600 can be either, so it
 * is flagged for review.
 */
export function toMm(v: number, unit: AiUnit): { mm: number; converted: boolean; doubtful: boolean } {
  const n = Number(v);
  if (!(n > 0)) return { mm: 0, converted: false, doubtful: false };
  if (unit === "mm") return { mm: Math.round(n), converted: false, doubtful: false };
  if (unit === "cm") return { mm: Math.round(n * 10), converted: true, doubtful: false };
  if (unit === "m") return { mm: Math.round(n * 1000), converted: true, doubtful: false };
  if (n <= 10) return { mm: Math.round(n * 1000), converted: true, doubtful: false };
  if (n <= 400) return { mm: Math.round(n * 10), converted: true, doubtful: n > 300 };
  return { mm: Math.round(n), converted: false, doubtful: n <= 600 };
}

const pick = (v: unknown, allowed: string[]) => {
  const s = String(v ?? "").trim();
  if (!s) return "";
  return allowed.find((a) => a.trim().toLowerCase() === s.toLowerCase()) ?? null; // null: said, but not one of ours
};
const fmt = (n: number) => String(Number(n.toFixed(3)));

/** Colours of a profile's lists. */
export const profileColorsOf = (cfg: QuoteConfig, profile: string) =>
  [...new Set(listsFor(cfg, profile).flatMap((l) => l.profileColors.map((c) => c.name)))];
export const allGlassColors = (cfg: QuoteConfig) =>
  [...new Set(cfg.priceLists.flatMap((l) => l.glassColors.map((c) => c.name)))];

/** The message's profile/colour, matched to ours; else the first profile's default list and its first colour. */
export function toHeader(raw: unknown, cfg: QuoteConfig): DraftHeader {
  const r = (raw ?? {}) as Partial<DraftHeader>;
  const profile = pick(r.profile, profilesOf(cfg)) || profilesOf(cfg)[0] || "";
  const colors = profileColorsOf(cfg, profile);
  const fallback = defaultListFor(cfg, profile)?.profileColors[0]?.name ?? colors[0] ?? "";
  return { profile, profileColor: pick(r.profileColor, colors) || fallback };
}

/** Check what the AI returned against our own lists, fill the usual specs and convert the sizes. */
export function toDrafts(lines: unknown[], cfg: QuoteConfig, header: DraftHeader, prices?: AiPrices): DraftLine[] {
  const glassColors = allGlassColors(cfg);
  const pr = prices ?? toPrices(null);
  const pos = (n: unknown) => (Number(n) > 0 ? Math.round(Number(n) * 100) / 100 : undefined);
  return lines.map((raw) => {
    const a = (raw ?? {}) as Partial<AiLine>;
    const unit = (["mm", "cm", "m"] as const).find((u) => u === a.unit) ?? "";
    const w = toMm(Number(a.width), unit);
    const h = toMm(Number(a.height), unit);
    const sashType = a.sashInSash === "yes" ? cfg.types.find((t) => isSashType(cfg, t)) : undefined;
    const type = sashType ?? pick(a.type, cfg.types);
    const rule = (type && cfg.typeDefaults[type]) || {};
    const saidGlass = a.glass === "single" || a.glass === "double" || a.glass === "panel" ? a.glass : "";
    const glass = saidGlass || rule.glass || "";
    const saidColor = pick(a.glassColor, glassColors);
    const glassColor = glass === "panel" ? "" : saidColor || (rule.glassColor && glassColors.includes(rule.glassColor) ? rule.glassColor : "");
    const mesh = MESH_TYPES.find((m) => m === a.mesh) ?? (rule.mesh || "none");
    // Blackout on its own only when the bot says so: a window whose type was not written still asks for it.
    const loose = a.noWindow === "yes" && a.mesh === "blackout" && !type;
    const turn = loose ? "none" : TURN_TYPES.find((m) => m === a.turn) ?? (rule.turn || "none");
    // A different profile/colour only when written next to this window.
    const profile = pick(a.profile, profilesOf(cfg)) || "";
    const lineProfile = profile && profile !== header.profile ? profile : "";
    const color = pick(a.profileColor, profileColorsOf(cfg, lineProfile || header.profile)) || "";
    const lineColor = color && (lineProfile || color !== header.profileColor) ? color : "";
    const count = Math.max(1, Math.round(Number(a.count) || 1));
    const handle: HandleType = loose ? "none" : a.handle === "jumbo" || a.handle === "superJumbo" ? a.handle : "none";
    const handleCount = handle !== "none" ? Math.max(1, Math.round(Number(a.handleCount) || 1)) : undefined;
    // Written prices. A row's total becomes a price per m² on the billed m²
    // (priceFromTotal), worked out here, not by the AI.
    // With a sash-in-sash factor set the m² is never typed, and the written total
    // goes before the written price per m² (which may be on another m²).
    const area = type && areaByHand(cfg, type) ? pos(a.area) : undefined;
    const total = Number(a.lineTotal) || 0;
    let price = total > 0 && type && sashAreaFactor(cfg, type) ? undefined : pos(a.priceM2);
    let fromTotal = false;
    if (price === undefined && total > 0) {
      price = priceFromTotal(cfg, { type: type ?? "", width: w.mm, height: h.mm, count, area }, total);
      fromTotal = price !== undefined;
    }
    if (price === undefined && !loose) price = pos(pr.perM2);
    const meshPrice = mesh === "plisse2" ? pos(pr.plisse2 || pr.plisse) : isMeshExtra(mesh) ? pos(pr[mesh]) : undefined;
    // Its own row's price is the blackout's, not a window's.
    const plissePrice = loose ? (price ?? meshPrice) : meshPrice;
    if (loose) price = undefined;
    const handlePrice = handle === "jumbo" ? pos(pr.jumbo) : handle === "superJumbo" ? pos(pr.superJumbo) : undefined;
    const tiltTurnPrice = type && isTiltTurnType(cfg, type) ? pos(pr.tiltTurn) : undefined;
    const turnPrice = turn === "fixed" ? pos(pr.turnFixed) : turn === "moving" ? pos(pr.turnMoving) : undefined;
    const missing = !(w.mm > 0 && h.mm > 0) || (!loose && (!type || !glass || (glass !== "panel" && !glassColor)));
    const noteText = [String(a.note ?? "").trim(), fromTotal ? "سعر المتر محسوب من إجمالي البند" : ""].filter(Boolean).join(" · ");
    return {
      location: String(a.location ?? "").trim(),
      type: type ?? "",
      width: w.mm,
      height: h.mm,
      count,
      glass,
      glassColor,
      mesh,
      ...(loose ? { noWindow: true } : {}),
      georgian: a.georgian === "yes" && glass !== "single" && glass !== "panel",
      turn,
      handle,
      ...(handleCount ? { handleCount } : {}),
      ...(price !== undefined ? { price } : {}),
      ...(total > 0 ? { rowTotal: total } : {}),
      ...(plissePrice !== undefined ? { plissePrice } : {}),
      ...(tiltTurnPrice !== undefined ? { tiltTurnPrice } : {}),
      ...(handlePrice !== undefined ? { handlePrice } : {}),
      ...(turnPrice !== undefined ? { turnPrice } : {}),
      ...(area !== undefined ? { area } : {}),
      profile: lineProfile,
      profileColor: lineColor,
      notes: String(a.notes ?? "").trim(),
      unsure: !!a.unsure || missing || w.doubtful || h.doubtful || type === null || saidColor === null,
      note: noteText,
      written: w.converted || h.converted ? `${fmt(Number(a.width) || 0)}×${fmt(Number(a.height) || 0)}` : undefined,
    };
  });
}

/** A draft line's own profile/colour, or the header's. */
export const draftSpec = (d: DraftLine, header: DraftHeader) => ({
  profile: d.profile || header.profile,
  profileColor: d.profileColor || header.profileColor,
});

/** A line is complete when it has sizes, a type, the glass and its colour (a panel has none); blackout on its own needs only sizes. */
export const draftMissing = (d: DraftLine) =>
  !(d.width > 0 && d.height > 0) || (!isLooseDraft(d) && (!d.type || !d.glass || (d.glass !== "panel" && !d.glassColor)));

/** A change to a draft line, with what follows from it (the review and the bot's follow-up messages share it). */
export function patchDraft(d: DraftLine, p: Partial<DraftLine>): DraftLine {
  const n = { ...d, ...p };
  if (n.glass === "single" || n.glass === "panel") n.georgian = false;
  if (n.glass === "panel") n.glassColor = "";
  // Another mesh is never sold without its window; and a price read for one mesh is not another's.
  if ("mesh" in p && p.mesh !== d.mesh && (d.mesh === "blackout" || d.mesh === "plisseBlackout" || p.mesh === "blackout" || p.mesh === "plisseBlackout")) {
    n.plissePrice = undefined;
    if (n.mesh !== "blackout") n.noWindow = undefined;
  }
  // Filled in by hand: no longer needs checking once complete.
  if (d.unsure && !draftMissing(n) && ("type" in p || "noWindow" in p || "glass" in p || "glassColor" in p)) n.unsure = false;
  return n;
}

/** Another window type: its usual specs are filled where still empty, the rest stays. */
export function setDraftType(d: DraftLine, type: string, cfg: QuoteConfig): DraftLine {
  const rule = cfg.typeDefaults[type] ?? {};
  const glass = d.glass || rule.glass || "";
  // m² by hand only on a sash-in-sash window, while no factor is set.
  const area = areaByHand(cfg, type) ? d.area : undefined;
  // A price that gives the row's written total follows the m² this type is billed on.
  const fromTotal = d.rowTotal && d.price === priceFromTotal(cfg, d, d.rowTotal) ? priceFromTotal(cfg, { ...d, type, area }, d.rowTotal) : undefined;
  return patchDraft(d, {
    type,
    noWindow: undefined,
    ...(fromTotal ? { price: fromTotal } : {}),
    glass,
    glassColor: glass === "panel" ? "" : d.glassColor || (rule.glassColor && allGlassColors(cfg).includes(rule.glassColor) ? rule.glassColor : ""),
    area,
    mesh: d.mesh === "none" && rule.mesh ? rule.mesh : d.mesh,
    turn: d.turn === "none" && rule.turn ? rule.turn : d.turn,
  });
}

/** Customer details read from a message. The phone is never sent: the sales person types it. */
export interface AiCustomer {
  name: string;
  address: string;
  /** A customer serial said in a voice note (عميل رقم ...), else 0. */
  customerNo: number;
}

/**
 * A customer serial in a message: "#101", "عميل 101", "كود 101", "عميل رقم 101".
 * A bare number is never taken (it may be a size), nor a phone number.
 */
const SERIAL_RE = /(?:#|(?:العميل|عميل|كود)\s*(?:رقم|نمرة)?\s*#?)\s*(\d{1,7})(?!\d)/;
export function findSerial(text: string): { no: number; rest: string } | null {
  const t = latinDigits(text);
  const m = t.match(SERIAL_RE);
  return m ? { no: Number(m[1]), rest: t.replace(m[0], " ").replace(/[ \t]+/g, " ").trim() } : null;
}

const AR_DIGITS = "٠١٢٣٤٥٦٧٨٩";
const PERSIAN_DIGITS = "۰۱۲۳۴۵۶۷۸۹";
/** Arabic-Indic / Persian digits → 0-9. */
export const latinDigits = (s: string) =>
  s.replace(/[٠-٩۰-۹]/g, (d) => String(Math.max(AR_DIGITS.indexOf(d), PERSIAN_DIGITS.indexOf(d))));

/** A mobile number in the form it is stored and compared: 01xxxxxxxxx, digits only. */
export function normalizeMobile(s: string): string {
  let d = latinDigits(s).replace(/\D/g, "");
  if (d.startsWith("0020")) d = d.slice(4);
  else if (d.startsWith("20") && d.length === 12) d = d.slice(2);
  if (d.length === 10 && d.startsWith("1")) d = "0" + d;
  return d;
}

/**
 * An Egyptian mobile as people write it: 01x xxxx xxxx, or with +20 / 0020,
 * with spaces or dashes anywhere. It must start a number (sizes never start
 * with 0 or +, and "100 110 120..." does not match from inside "100").
 */
const MOBILE_RE = /(?<![\d+])(?:(?:\+|00)20[ \-]?0?|0)1[0-25](?:[ \-]?\d){8}(?!\d)/g;

/** Remove phone numbers from a message before it leaves the device. */
export const maskPhones = (text: string) => latinDigits(text).replace(MOBILE_RE, "[رقم]");

export type AiError = "not_signed_in" | "not_allowed" | "bad_input" | "no_key" | "rate_limit" | "busy" | "ai_error" | "network";

/** Ask the edge function to read a message and/or a picture. */
/** Pictures one bot message can carry (read together, as one order). */
export const MAX_BOT_IMAGES = 4;

export async function readQuoteLines(input: {
  text: string;
  /** Up to MAX_BOT_IMAGES pictures of the same order (pages, screenshots). */
  images?: { data: string; mimeType: string }[];
  audio?: { data: string; mimeType: string };
  types: string[];
  glassColors: string[];
  profiles: string[];
  profileColors: string[];
  /** The draft's lines, when the message may be about them: the answer can then change them. */
  draft?: unknown[];
}): Promise<
  | {
      lines: unknown[];
      items: QuoteExtraItem[];
      customer: AiCustomer;
      header: { profile: string; profileColor: string };
      prices: AiPrices;
      heard: string;
      /** Changes to the draft's lines, and what the AI could not tell (older function versions send none). */
      edits: unknown[];
      question: string;
    }
  | { error: AiError }
> {
  try {
    const { images = [], ...rest } = input;
    const pics = images.slice(0, MAX_BOT_IMAGES);
    // The first picture also goes as `image`: a bot not updated yet still reads that one.
    const body = { ...rest, text: maskPhones(input.text), ...(pics.length ? { image: pics[0], images: pics } : {}) };
    const { data, error } = await supabase.functions.invoke("quote-from-text", { body });
    if (error) {
      let code = (data as { error?: AiError } | null)?.error;
      // supabase-js keeps a non-2xx body on error.context (the raw Response).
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
    const c = (data?.customer ?? {}) as Partial<AiCustomer>;
    const no = Math.round(Number(c.customerNo) || 0);
    return {
      lines: Array.isArray(data?.lines) ? data.lines : [],
      items: toItems(data?.items),
      customer: { name: String(c.name ?? "").trim(), address: String(c.address ?? "").trim(), customerNo: no > 0 ? no : 0 },
      header: { profile: String(data?.profile ?? "").trim(), profileColor: String(data?.profileColor ?? "").trim() },
      prices: toPrices(data?.prices),
      // What was understood from a voice note (a phone number said aloud is hidden here too).
      heard: maskPhones(String(data?.heard ?? "").trim()),
      edits: input.draft?.length && Array.isArray(data?.edits) ? data.edits : [],
      question: input.draft?.length ? String(data?.question ?? "").trim() : "",
    };
  } catch {
    return { error: "network" };
  }
}

/** No digits = no sizes: such a message is answered here, without spending AI tokens. */
export const hasDigits = (text: string) => /\d/.test(latinDigits(text));

/** What the AI is told about our lists. */
export const aiLists = (cfg: QuoteConfig) => ({
  types: cfg.types,
  glassColors: allGlassColors(cfg),
  profiles: profilesOf(cfg),
  profileColors: [...new Set(cfg.priceLists.flatMap((l) => l.profileColors.map((c) => c.name)))],
});

/** A photo → base64 JPEG, at most 2000 px on its long side (smaller upload, still readable). */
export async function shrinkImage(file: File): Promise<{ data: string; mimeType: string; preview: string }> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const preview = canvas.toDataURL("image/jpeg", 0.85);
  return { data: preview.split(",")[1], mimeType: "image/jpeg", preview };
}

/** The first picture in a paste (a copied WhatsApp photo or screenshot), else null: text pastes stay text. */
export function pastedImage(data: DataTransfer | null | undefined): File | null {
  // Copied text that also carries a picture (from Word, a web page) is pasted as text.
  if (data?.getData("text/plain").trim()) return null;
  for (const item of Array.from(data?.items ?? [])) {
    if (item.kind === "file" && item.type.startsWith("image/")) return item.getAsFile();
  }
  return null;
}

/**
 * The picture last copied, read on a tap (phones whose keyboard pastes no
 * pictures). The browser may ask once to allow it.
 */
export async function clipboardImage(): Promise<File | "none" | "blocked"> {
  if (!navigator.clipboard?.read) return "blocked";
  try {
    for (const item of await navigator.clipboard.read()) {
      const type = item.types.find((t) => t.startsWith("image/"));
      if (type) return new File([await item.getType(type)], "pasted", { type });
    }
    return "none";
  } catch {
    return "blocked";
  }
}

/** Art Bot is for everyone but technicians, unless a partner switched it off for the user (0036). */
export const canUseAi = (p: Profile | null | undefined) => !!p && p.role !== "technician" && p.ai_enabled !== false;

/**
 * Art Bot → quotation editor: the customer and the reviewed lines, handed over
 * once through sessionStorage and taken by the new-quotation page.
 */
const HANDOFF = "artbot:handoff";
export type Handoff = { customerId: string; drafts: DraftLine[]; header?: DraftHeader };
export function setHandoff(h: Handoff) {
  sessionStorage.setItem(HANDOFF, JSON.stringify(h));
}
/** Read without removing (safe to call twice); clearHandoff() once it is used. */
export function peekHandoff(): Handoff | null {
  try {
    const raw = sessionStorage.getItem(HANDOFF);
    const h = raw ? (JSON.parse(raw) as Handoff) : null;
    return h && typeof h.customerId === "string" && Array.isArray(h.drafts) ? h : null;
  } catch {
    return null;
  }
}
export function clearHandoff() {
  sessionStorage.removeItem(HANDOFF);
}
