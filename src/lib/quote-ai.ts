import { supabase, type Profile } from "./supabase";
import { MESH_TYPES } from "./quote";
import type { MeshType } from "./types";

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
  glass: "single" | "double" | "";
  glassColor: string;
  mesh: MeshType | "";
  georgian: "yes" | "no" | "";
  unsure: boolean;
  note: string;
}

/** A line under review. Empty specs ("" / null) take the line above's. */
export interface DraftLine {
  location: string;
  type: string;
  width: number;
  height: number;
  count: number;
  glass: "single" | "double" | "";
  glassColor: string;
  mesh: MeshType | "";
  georgian: boolean | null;
  unsure: boolean;
  note: string;
  /** The sizes as written, when they were converted to mm. */
  written?: string;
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

/** Check what the AI returned against our own lists and convert the sizes. */
export function toDrafts(lines: unknown[], types: string[], glassColors: string[]): DraftLine[] {
  return lines.map((raw) => {
    const a = (raw ?? {}) as Partial<AiLine>;
    const unit = (["mm", "cm", "m"] as const).find((u) => u === a.unit) ?? "";
    const w = toMm(Number(a.width), unit);
    const h = toMm(Number(a.height), unit);
    const type = pick(a.type, types);
    const glassColor = pick(a.glassColor, glassColors);
    const mesh = MESH_TYPES.find((m) => m === a.mesh) ?? "";
    const count = Math.max(1, Math.round(Number(a.count) || 1));
    const missing = !(w.mm > 0 && h.mm > 0);
    return {
      location: String(a.location ?? "").trim(),
      type: type ?? "",
      width: w.mm,
      height: h.mm,
      count,
      glass: a.glass === "single" || a.glass === "double" ? a.glass : "",
      glassColor: glassColor ?? "",
      mesh,
      georgian: a.georgian === "yes" ? true : a.georgian === "no" ? false : null,
      unsure: !!a.unsure || missing || w.doubtful || h.doubtful || type === null || glassColor === null,
      note: String(a.note ?? "").trim(),
      written: w.converted || h.converted ? `${fmt(Number(a.width) || 0)}×${fmt(Number(a.height) || 0)}` : undefined,
    };
  });
}

/** Customer details read from a message. The phone is never sent: the sales person types it. */
export interface AiCustomer {
  name: string;
  address: string;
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

export type AiError = "not_signed_in" | "not_allowed" | "bad_input" | "no_key" | "rate_limit" | "ai_error" | "network";

/** Ask the edge function to read a message and/or a picture. */
export async function readQuoteLines(input: {
  text: string;
  image?: { data: string; mimeType: string };
  types: string[];
  glassColors: string[];
}): Promise<{ lines: unknown[]; customer: AiCustomer } | { error: AiError }> {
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
    return {
      lines: Array.isArray(data?.lines) ? data.lines : [],
      customer: { name: String(c.name ?? "").trim(), address: String(c.address ?? "").trim() },
    };
  } catch {
    return { error: "network" };
  }
}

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
export type Handoff = { customerId: string; drafts: DraftLine[] };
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
