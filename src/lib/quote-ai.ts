import { supabase } from "./supabase";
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

export type AiError = "not_signed_in" | "not_allowed" | "bad_input" | "no_key" | "rate_limit" | "ai_error" | "network";

/** Ask the edge function to read a message and/or a picture. */
export async function readQuoteLines(input: {
  text: string;
  image?: { data: string; mimeType: string };
  types: string[];
  glassColors: string[];
}): Promise<{ lines: unknown[] } | { error: AiError }> {
  try {
    const { data, error } = await supabase.functions.invoke("quote-from-text", { body: input });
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
    return { lines: Array.isArray(data?.lines) ? data.lines : [] };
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
