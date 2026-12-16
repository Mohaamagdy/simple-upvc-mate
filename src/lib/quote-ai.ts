import { supabase, type Profile } from "./supabase";
import { MESH_TYPES, TURN_TYPES, defaultListFor, isSashType, listsFor, profilesOf } from "./quote";
import type { MeshType, QuoteConfig, TurnType } from "./types";

/**
 * Quotation lines from a WhatsApp message or a photo of a measurements sheet,
 * read by the `quote-from-text` edge function. The AI only READS: sizes come
 * back as written and are turned into millimetres here with fixed rules, and
 * every price is still worked out from the price lists by the editor.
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
  glass: "single" | "double" | "unknown";
  glassColor: string;
  mesh: MeshType | "unknown";
  georgian: "yes" | "no" | "unknown";
  /** دوران (older function versions send none). */
  turn?: TurnType | "unknown";
  /** «ضلفة داخل ضلفة» written: the line takes that window type. */
  sashInSash?: "yes" | "no" | "unknown";
  /** Only when written next to this window and different from the top of the message. */
  profile: string;
  profileColor: string;
  notes: string;
  unsure: boolean;
  note: string;
}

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
  glass: "single" | "double" | "";
  glassColor: string;
  mesh: MeshType;
  georgian: boolean;
  turn: TurnType;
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

/** Profile and colour for the whole message (written once at its top). */
export interface DraftHeader {
  profile: string;
  profileColor: string;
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
export function toDrafts(lines: unknown[], cfg: QuoteConfig, header: DraftHeader): DraftLine[] {
  const glassColors = allGlassColors(cfg);
  return lines.map((raw) => {
    const a = (raw ?? {}) as Partial<AiLine>;
    const unit = (["mm", "cm", "m"] as const).find((u) => u === a.unit) ?? "";
    const w = toMm(Number(a.width), unit);
    const h = toMm(Number(a.height), unit);
    const sashType = a.sashInSash === "yes" ? cfg.types.find((t) => isSashType(cfg, t)) : undefined;
    const type = sashType ?? pick(a.type, cfg.types);
    const rule = (type && cfg.typeDefaults[type]) || {};
    const saidGlass = a.glass === "single" || a.glass === "double" ? a.glass : "";
    const glass = saidGlass || rule.glass || "";
    const saidColor = pick(a.glassColor, glassColors);
    const glassColor = saidColor || (rule.glassColor && glassColors.includes(rule.glassColor) ? rule.glassColor : "");
    const mesh = MESH_TYPES.find((m) => m === a.mesh) ?? (rule.mesh || "none");
    const turn = TURN_TYPES.find((m) => m === a.turn) ?? (rule.turn || "none");
    // A different profile/colour only when written next to this window.
    const profile = pick(a.profile, profilesOf(cfg)) || "";
    const lineProfile = profile && profile !== header.profile ? profile : "";
    const color = pick(a.profileColor, profileColorsOf(cfg, lineProfile || header.profile)) || "";
    const lineColor = color && (lineProfile || color !== header.profileColor) ? color : "";
    const count = Math.max(1, Math.round(Number(a.count) || 1));
    const missing = !(w.mm > 0 && h.mm > 0) || !type || !glass || !glassColor;
    return {
      location: String(a.location ?? "").trim(),
      type: type ?? "",
      width: w.mm,
      height: h.mm,
      count,
      glass,
      glassColor,
      mesh,
      georgian: a.georgian === "yes" && glass !== "single",
      turn,
      profile: lineProfile,
      profileColor: lineColor,
      notes: String(a.notes ?? "").trim(),
      unsure: !!a.unsure || missing || w.doubtful || h.doubtful || type === null || saidColor === null,
      note: String(a.note ?? "").trim(),
      written: w.converted || h.converted ? `${fmt(Number(a.width) || 0)}×${fmt(Number(a.height) || 0)}` : undefined,
    };
  });
}

/** A draft line's own profile/colour, or the header's. */
export const draftSpec = (d: DraftLine, header: DraftHeader) => ({
  profile: d.profile || header.profile,
  profileColor: d.profileColor || header.profileColor,
});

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
export async function readQuoteLines(input: {
  text: string;
  image?: { data: string; mimeType: string };
  audio?: { data: string; mimeType: string };
  types: string[];
  glassColors: string[];
  profiles: string[];
  profileColors: string[];
}): Promise<
  { lines: unknown[]; customer: AiCustomer; header: { profile: string; profileColor: string }; heard: string } | { error: AiError }
> {
  try {
    const body = { ...input, text: maskPhones(input.text) };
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
      customer: { name: String(c.name ?? "").trim(), address: String(c.address ?? "").trim(), customerNo: no > 0 ? no : 0 },
      header: { profile: String(data?.profile ?? "").trim(), profileColor: String(data?.profileColor ?? "").trim() },
      // What was understood from a voice note (a phone number said aloud is hidden here too).
      heard: maskPhones(String(data?.heard ?? "").trim()),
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
