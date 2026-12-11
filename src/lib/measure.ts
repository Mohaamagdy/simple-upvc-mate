import { supabase } from "./supabase";
import type { AiError } from "./quote-ai";

/**
 * An opening's approximate size from a photo (Art Bot, phase A).
 *
 * The opening-from-photo function only locates the opening and the reference
 * and counts brick courses; the size is computed HERE from known reference
 * sizes, so it can be checked and tuned. One scale (mm per pixel) is taken
 * from the reference's horizontal side — a sheet folded like a tent or a card
 * leaning on the sill is tilted, so its height in the picture is shortened
 * but its width is not — and used for both sides of the opening.
 */

/** [ymin, xmin, ymax, xmax] on a 0–1000 scale of the picture. */
export type Box = number[];
export type RefKind = "a4" | "card" | "brick" | "none";
export type BrickKind = "red_solid" | "red_hollow" | "cement_block" | "unknown";
export type Confidence = "high" | "medium" | "low";

export interface OpeningAi {
  model: string;
  opening: { found: boolean; box: Box; kind: "window" | "door" | "balcony_door" | "unknown"; fullyVisible: boolean };
  reference: { kind: RefKind; box: Box; brickKind: BrickKind; coursesBox: Box; courses: number };
  issues: string[];
  note: string;
}

/** Known sizes, mm. A brick course is the brick plus one mortar joint. */
export const REF_MM = {
  a4Long: 297,
  a4Short: 210,
  cardLong: 85.6,
  cardShort: 54,
  course: { red_solid: 70, red_hollow: 140, cement_block: 210, unknown: 0 } as Record<BrickKind, number>,
};

export type MeasureFail = "no_opening" | "partial" | "no_reference" | "brick_unknown";

export interface Measured {
  widthMm: number;
  heightMm: number;
  reference: Exclude<RefKind, "none">;
  brickKind: BrickKind | "";
  confidence: Confidence;
  /** Why the confidence is not high (keys of i18n-measure). */
  reasons: string[];
}

const empty = (b: Box) => !b || b.length !== 4 || (b[2] <= b[0] && b[3] <= b[1]);
const px = (b: Box, w: number, h: number) => ({ w: ((b[3] - b[1]) / 1000) * w, h: ((b[2] - b[0]) / 1000) * h });
const round10 = (mm: number) => Math.round(mm / 10) * 10;

/** The size, or why it cannot be had from this photo. `imgW/imgH`: the picture sent, in pixels. */
export function computeOpening(ai: OpeningAi, imgW: number, imgH: number): Measured | { fail: MeasureFail } {
  if (!ai.opening.found || empty(ai.opening.box)) return { fail: "no_opening" };
  if (!ai.opening.fullyVisible || ai.issues.includes("partial")) return { fail: "partial" };
  const op = px(ai.opening.box, imgW, imgH);
  const ref = ai.reference;
  let mmPerPx = 0;
  let refShare = 0; // the reference's width against the opening's
  const reasons: string[] = [];
  let level = 2; // 2 high, 1 medium, 0 low

  if ((ref.kind === "a4" || ref.kind === "card") && !empty(ref.box)) {
    const r = px(ref.box, imgW, imgH);
    // Standing landscape (as asked) its width is the long side; standing portrait, the short one.
    const long = ref.kind === "a4" ? REF_MM.a4Long : REF_MM.cardLong;
    const short = ref.kind === "a4" ? REF_MM.a4Short : REF_MM.cardShort;
    mmPerPx = (r.w >= r.h ? long : short) / r.w;
    refShare = r.w / op.w;
    if (ref.kind === "card") {
      level = Math.min(level, 1);
      reasons.push("rCardSmall");
    }
  } else if (ref.kind === "brick" && !empty(ref.coursesBox) && ref.courses > 0) {
    const course = REF_MM.course[ref.brickKind];
    if (!course) return { fail: "brick_unknown" };
    const r = px(ref.coursesBox, imgW, imgH);
    mmPerPx = (ref.courses * course) / r.h;
    refShare = r.h / op.h;
    if (ref.brickKind !== "red_solid") {
      level = Math.min(level, 1);
      reasons.push("rBrickKind");
    }
    if (ref.courses < 8) {
      level = Math.min(level, 1);
      reasons.push("rFewCourses");
    }
  } else return { fail: "no_reference" };

  if (refShare < 0.08) {
    level = 0;
    reasons.push("rRefTiny");
  } else if (refShare < 0.15 && ref.kind !== "brick") {
    level = Math.min(level, 1);
    if (!reasons.includes("rCardSmall")) reasons.push("rRefSmall");
  }
  const map: Record<string, string> = {
    angled: "rAngled",
    blurry: "rBlurry",
    far: "rFar",
    dark: "rDark",
    reference_small: "rRefSmall",
    reference_not_beside: "rRefNotBeside",
    folded_wrong: "rFoldedWrong",
  };
  for (const i of ai.issues) {
    const k = map[i];
    if (!k || reasons.includes(k)) continue;
    reasons.push(k);
    level = ["angled", "reference_not_beside", "folded_wrong"].includes(i) ? 0 : Math.min(level, 1);
  }

  const widthMm = round10(op.w * mmPerPx);
  const heightMm = round10(op.h * mmPerPx);
  // No real window is this small or this big: something was read wrong.
  if (widthMm < 250 || heightMm < 250 || widthMm > 6000 || heightMm > 4000) {
    level = 0;
    reasons.push("rOddSize");
  }
  return {
    widthMm,
    heightMm,
    reference: ref.kind as Exclude<RefKind, "none">,
    brickKind: ref.kind === "brick" ? ref.brickKind : "",
    confidence: (["low", "medium", "high"] as const)[level],
    reasons,
  };
}

/** Ask the edge function to locate the opening and the reference. */
export async function readOpening(image: { data: string; mimeType: string }): Promise<OpeningAi | { error: AiError }> {
  try {
    const { data, error } = await supabase.functions.invoke("opening-from-photo", { body: { image } });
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
    return data as OpeningAi;
  } catch {
    return { error: "network" };
  }
}

/** The picture's size in pixels (the boxes are a share of it). */
export function imageSize(dataUrl: string): Promise<{ w: number; h: number }> {
  return new Promise((ok, bad) => {
    const img = new Image();
    img.onload = () => ok({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = bad;
    img.src = dataUrl;
  });
}

/** A small JPEG (480 px long side) with the boxes drawn on it, for a trial. */
export async function trialThumb(dataUrl: string, ai: OpeningAi): Promise<Blob> {
  const img = new Image();
  await new Promise((ok, bad) => {
    img.onload = ok;
    img.onerror = bad;
    img.src = dataUrl;
  });
  const s = Math.min(1, 480 / Math.max(img.naturalWidth, img.naturalHeight));
  const c = document.createElement("canvas");
  c.width = Math.round(img.naturalWidth * s);
  c.height = Math.round(img.naturalHeight * s);
  const g = c.getContext("2d")!;
  g.drawImage(img, 0, 0, c.width, c.height);
  const draw = (b: Box, color: string) => {
    if (empty(b)) return;
    g.strokeStyle = color;
    g.lineWidth = 3;
    g.strokeRect((b[1] / 1000) * c.width, (b[0] / 1000) * c.height, ((b[3] - b[1]) / 1000) * c.width, ((b[2] - b[0]) / 1000) * c.height);
  };
  draw(ai.opening.box, "#22c55e");
  draw(ai.reference.kind === "brick" ? ai.reference.coursesBox : ai.reference.box, "#f97316");
  return new Promise((ok, bad) => c.toBlob((b) => (b ? ok(b) : bad(new Error("thumb"))), "image/jpeg", 0.6));
}

// ---------- trials (0041) ----------

export interface Trial {
  id: string;
  createdBy: string | null;
  customerId: string | null;
  batch: string;
  reference: Exclude<RefKind, "none">;
  brickKind: string;
  estW: number;
  estH: number;
  confidence: Confidence;
  priceM2: number;
  model: string;
  actualW: number | null;
  actualH: number | null;
  actualAt: string | null;
  photoPath: string | null;
  createdAt: string;
}

const mapTrial = (r: any): Trial => ({
  id: r.id,
  createdBy: r.created_by ?? null,
  customerId: r.customer_id ?? null,
  batch: r.batch ?? "",
  reference: r.reference,
  brickKind: r.brick_kind ?? "",
  estW: Number(r.est_width_mm),
  estH: Number(r.est_height_mm),
  confidence: r.confidence,
  priceM2: Number(r.price_m2) || 0,
  model: r.model ?? "",
  actualW: r.actual_width_mm ?? null,
  actualH: r.actual_height_mm ?? null,
  actualAt: r.actual_at ?? null,
  photoPath: r.photo_path ?? null,
  createdAt: r.created_at,
});

export const MAX_TRIALS = 5;

/** Save a trial with its thumbnail. Throws on a refusal (e.g. the 5-per-customer limit). */
export async function addTrial(t: {
  customerId: string | null;
  batch: string;
  m: Measured;
  priceM2: number;
  model: string;
  thumb: Blob;
}): Promise<string> {
  const { data: u } = await supabase.auth.getUser();
  const uid = u?.user?.id;
  if (!uid) throw new Error("not signed in");
  const { data, error } = await supabase
    .from("measure_trials")
    .insert({
      customer_id: t.customerId,
      batch: t.batch,
      reference: t.m.reference,
      brick_kind: t.m.brickKind,
      est_width_mm: t.m.widthMm,
      est_height_mm: t.m.heightMm,
      confidence: t.m.confidence,
      price_m2: Math.max(0, t.priceM2),
      model: t.model,
      created_by: uid,
    })
    .select("id")
    .single();
  if (error) throw new Error(error.message);
  const id = (data as { id: string }).id;
  const path = `${uid}/${id}.jpg`;
  const up = await supabase.storage.from("measure-trials").upload(path, t.thumb, { contentType: "image/jpeg", upsert: true });
  if (!up.error) await supabase.from("measure_trials").update({ photo_path: path }).eq("id", id);
  return id;
}

export async function listTrials(): Promise<Trial[]> {
  const { data, error } = await supabase.from("measure_trials").select("*").order("created_at", { ascending: false }).limit(1000);
  if (error) throw new Error(error.message);
  return (data ?? []).map(mapTrial);
}

/** The tape measurement; the thumbnail is no longer needed after it. */
export async function setActual(t: Trial, w: number, h: number) {
  const { error } = await supabase
    .from("measure_trials")
    .update({ actual_width_mm: w, actual_height_mm: h, actual_at: new Date().toISOString(), photo_path: null })
    .eq("id", t.id);
  if (error) throw new Error(error.message);
  if (t.photoPath) await supabase.storage.from("measure-trials").remove([t.photoPath]);
}

export async function deleteTrial(t: Trial) {
  if (t.photoPath) await supabase.storage.from("measure-trials").remove([t.photoPath]);
  const { error } = await supabase.from("measure_trials").delete().eq("id", t.id);
  if (error) throw new Error(error.message);
}

export async function photoUrls(paths: string[]): Promise<Record<string, string>> {
  if (!paths.length) return {};
  const { data } = await supabase.storage.from("measure-trials").createSignedUrls(paths, 3600);
  const out: Record<string, string> = {};
  for (const d of data ?? []) if (d.path && d.signedUrl) out[d.path] = d.signedUrl;
  return out;
}

// ---------- the money error ----------

/** Estimated vs real area: the same specs, so the same ratio in money. */
export function trialError(t: Trial): { pct: number; money: number } | null {
  if (!t.actualW || !t.actualH) return null;
  const est = t.estW * t.estH;
  const real = t.actualW * t.actualH;
  return { pct: ((est - real) / real) * 100, money: (t.priceM2 * (est - real)) / 1_000_000 };
}

export interface RefStats {
  n: number;
  /** Middle value of |error %|. */
  median: number;
  max: number;
  /** Share of trials within ±10% in money. */
  within10: number;
  /** The ± range that covers 9 trials of 10. */
  p90: number;
}

export function stats(errors: number[]): RefStats | null {
  if (!errors.length) return null;
  const a = errors.map(Math.abs).sort((x, y) => x - y);
  const at = (q: number) => a[Math.min(a.length - 1, Math.ceil(q * a.length) - 1)];
  return {
    n: a.length,
    median: a.length % 2 ? a[(a.length - 1) / 2] : (a[a.length / 2 - 1] + a[a.length / 2]) / 2,
    max: a[a.length - 1],
    within10: a.filter((x) => x <= 10).length / a.length,
    p90: at(0.9),
  };
}

/** A whole quotation's error: several openings of one session, summed areas. */
export function batchErrors(trials: Trial[]): number[] {
  const by = new Map<string, Trial[]>();
  for (const t of trials) if (t.batch && t.actualW && t.actualH) by.set(t.batch, [...(by.get(t.batch) ?? []), t]);
  const out: number[] = [];
  for (const g of by.values()) {
    if (g.length < 2) continue;
    const est = g.reduce((s, t) => s + (t.priceM2 || 1) * t.estW * t.estH, 0);
    const real = g.reduce((s, t) => s + (t.priceM2 || 1) * t.actualW! * t.actualH!, 0);
    if (real > 0) out.push(((est - real) / real) * 100);
  }
  return out;
}
