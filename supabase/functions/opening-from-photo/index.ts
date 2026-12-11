import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

/**
 * Art Bot, phase A: a photo of a window/door opening with a reference beside
 * it (exposed bricks, an A4 sheet folded like a tent or an ID card standing
 * on the sill). The AI only LOCATES things and COUNTS brick courses; the app
 * computes the size from them (src/lib/measure.ts), so no size is guessed.
 *
 * Boxes are [ymin, xmin, ymax, xmax] on a 0–1000 scale of the picture.
 * The photo is not stored here.
 *
 * - The AI key (GEMINI_API_KEY, a Supabase secret) never reaches the browser.
 * - Only signed-in, active users who make quotations and have Art Bot on
 *   (profiles.ai_enabled) may call it; checked below (verify_jwt is off).
 * - Each call also removes up to 20 trial thumbnails that are no longer
 *   needed (real size entered, or older than 30 days) — 0041.
 *
 * Errors come back as { error: code } with code one of:
 *   not_signed_in, not_allowed, bad_input, no_key, rate_limit, busy, ai_error.
 */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const MAX_IMAGE_B64 = 7_000_000;
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const REFS = ["a4", "card", "brick", "none"];
const BRICKS = ["red_solid", "red_hollow", "cement_block", "unknown"];
const KINDS = ["window", "door", "balcony_door", "unknown"];
const ISSUES = ["angled", "blurry", "partial", "far", "dark", "reference_small", "reference_not_beside", "folded_wrong"];

const BOX = { type: "ARRAY", items: { type: "INTEGER" }, description: "[ymin, xmin, ymax, xmax], 0-1000; [0,0,0,0] if none" };
const SCHEMA = {
  type: "OBJECT",
  properties: {
    opening: {
      type: "OBJECT",
      properties: {
        found: { type: "BOOLEAN" },
        box: BOX,
        kind: { type: "STRING", enum: KINDS },
        fullyVisible: { type: "BOOLEAN", description: "All four edges of the opening are inside the picture" },
      },
      required: ["found", "box", "kind", "fullyVisible"],
    },
    reference: {
      type: "OBJECT",
      properties: {
        kind: { type: "STRING", enum: REFS },
        box: { ...BOX, description: "a4/card: the visible face of the sheet or card. [ymin, xmin, ymax, xmax], 0-1000" },
        brickKind: { type: "STRING", enum: BRICKS },
        coursesBox: { ...BOX, description: "brick: a vertical strip right beside the opening covering exactly `courses` whole courses, from the top of one mortar joint to the top of another" },
        courses: { type: "INTEGER", description: "brick: number of whole courses inside coursesBox; 0 otherwise" },
      },
      required: ["kind", "box", "brickKind", "coursesBox", "courses"],
    },
    issues: { type: "ARRAY", items: { type: "STRING", enum: ISSUES } },
    note: { type: "STRING", description: "Short Arabic note on what may be wrong with this photo, else empty" },
  },
  required: ["opening", "reference", "issues", "note"],
};

const PROMPT = `You look at ONE photo of a window or door opening in a building in Egypt. It was taken to estimate the opening's size from a reference beside it. Do not estimate any size yourself: only locate and count.

opening: the hole in the wall that a uPVC window/door will fill — masonry edge to masonry edge (if an old frame is fitted, its outer edges). box = its bounding box. fullyVisible = all four edges are inside the picture. kind = window / door (reaches the floor) / balcony_door / unknown.

reference — what gives the scale, in this order of preference:
- "a4": an A4 paper sheet beside the opening, usually folded lengthwise and standing like a tent on the sill. box = the face of the sheet turned to the camera.
- "card": an ID card or bank card standing on the sill or in its corner. box = the card's face.
- "brick": the wall around the opening is NOT plastered and the bricks/blocks show. brickKind: red_solid (small solid red bricks, about 25x12x6 cm), red_hollow (red bricks with holes, taller), cement_block (big grey blocks), unknown. coursesBox = a vertical strip right beside the opening that covers EXACTLY "courses" whole brick courses, from the top edge of one mortar joint to the top edge of another; choose as many courses as you can count with certainty (ideally the whole height of the opening). courses = that number. Count carefully, one by one.
- "none": nothing usable.
If several are present, prefer a4, then card, then brick. Unused boxes are [0,0,0,0].

issues: "angled" (photo not taken square-on to the wall), "blurry", "partial" (opening cut by the picture's edge), "far", "dark", "reference_small" (reference tiny compared to the opening), "reference_not_beside" (reference far in front of / behind the wall plane), "folded_wrong" (the A4 sheet is folded across instead of lengthwise). note: a short Arabic note for the sales person, else "".`;

function cleanBox(v: unknown): number[] {
  if (!Array.isArray(v) || v.length !== 4) return [0, 0, 0, 0];
  const n = v.map((x) => Math.max(0, Math.min(1000, Math.round(Number(x) || 0))));
  return n[2] > n[0] && n[3] > n[1] ? n : [0, 0, 0, 0];
}

/** Thumbnails no longer needed: the real size is in, or 30 days passed. */
async function cleanup(admin: ReturnType<typeof createClient>) {
  try {
    const old = new Date(Date.now() - 30 * 86400_000).toISOString();
    const { data } = await admin
      .from("measure_trials")
      .select("id, photo_path")
      .not("photo_path", "is", null)
      .or(`actual_at.not.is.null,created_at.lt.${old}`)
      .limit(20);
    const rows = (data ?? []) as { id: string; photo_path: string }[];
    if (!rows.length) return;
    await admin.storage.from("measure-trials").remove(rows.map((r) => r.photo_path));
    await admin.from("measure_trials").update({ photo_path: null }).in("id", rows.map((r) => r.id));
  } catch (e) {
    console.warn("cleanup", e);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const jwt = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
    const { data: caller } = await admin.auth.getUser(jwt);
    if (!caller?.user) return json({ error: "not_signed_in" }, 401);
    const { data: profile } = await admin.from("profiles").select("role, active, ai_enabled").eq("id", caller.user.id).single();
    if (!profile || profile.active === false || profile.role === "technician" || profile.ai_enabled === false) {
      return json({ error: "not_allowed" }, 403);
    }

    const body = await req.json().catch(() => ({}));
    const image = body.image as { data?: string; mimeType?: string } | undefined;
    const ok = !!image?.data && IMAGE_TYPES.includes(String(image.mimeType)) && image.data.length <= MAX_IMAGE_B64;
    if (!ok) return json({ error: "bad_input" }, 400);

    const key = Deno.env.get("GEMINI_API_KEY");
    if (!key) return json({ error: "no_key" }, 500);
    const model = Deno.env.get("GEMINI_MODEL") || "gemini-flash-latest";
    const fallback = Deno.env.get("GEMINI_FALLBACK_MODEL") || "gemini-flash-lite-latest";
    const parts = [{ text: PROMPT }, { inline_data: { mime_type: image!.mimeType, data: image!.data } }];

    const started = Date.now();
    // Busy days: a time limit on the main model, then the lighter one (as in quote-from-text).
    const tries: { model: string; limit: number }[] = [
      { model, limit: fallback && fallback !== model ? 15_000 : 40_000 },
      ...(fallback && fallback !== model ? [{ model: fallback, limit: 30_000 }] : []),
    ];
    const RETRY = [429, 500, 502, 503, 504];
    let res: Response | null = null;
    let usedModel = model;
    let timedOut = false;
    for (const attempt of tries) {
      usedModel = attempt.model;
      res = null;
      timedOut = false;
      // Locating needs a little thinking; refused settings (400) are dropped for the next.
      const thinking: (Record<string, unknown> | null)[] = /lite/i.test(attempt.model)
        ? [{ thinkingLevel: "low" }, { thinkingBudget: 1024 }, null]
        : [{ thinkingBudget: 1024 }, { thinkingLevel: "low" }, null];
      const stop = new AbortController();
      const timer = setTimeout(() => stop.abort(), attempt.limit);
      try {
        for (const t of thinking) {
          res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(attempt.model)}:generateContent`, {
            method: "POST",
            signal: stop.signal,
            headers: { "Content-Type": "application/json", "x-goog-api-key": key },
            body: JSON.stringify({
              contents: [{ role: "user", parts }],
              generationConfig: {
                temperature: 0,
                responseMimeType: "application/json",
                responseSchema: SCHEMA,
                ...(t ? { thinkingConfig: t } : {}),
              },
            }),
          });
          if (res.status !== 400 || !t) break;
          console.warn("gemini: thinking setting refused", attempt.model, JSON.stringify(t), (await res.text()).slice(0, 200));
        }
        if (res && res.ok) res = new Response(await res.text(), { status: res.status });
      } catch (e) {
        if (!stop.signal.aborted) throw e;
        timedOut = true;
        res = null;
        console.warn("gemini slow", attempt.model, attempt.limit);
      } finally {
        clearTimeout(timer);
      }
      if (timedOut) continue;
      if (!res || !RETRY.includes(res.status)) break;
      console.warn("gemini busy", attempt.model, res.status, (await res.text()).slice(0, 200));
    }
    if (!res) return json({ error: timedOut ? "busy" : "ai_error" }, timedOut ? 503 : 502);
    if (res.status === 429) return json({ error: "rate_limit" }, 429);
    if (RETRY.includes(res.status) || (usedModel !== model && res.status === 404)) return json({ error: "busy" }, 503);
    if (!res.ok) {
      console.error("gemini", usedModel, res.status, (await res.text()).slice(0, 500));
      return json({ error: "ai_error" }, 502);
    }
    const out = await res.json();
    const raw = (out?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
    let p: Record<string, any>;
    try {
      p = JSON.parse(raw);
    } catch {
      console.error("gemini: not json", raw.slice(0, 300));
      return json({ error: "ai_error" }, 502);
    }
    const o = p.opening ?? {};
    const r = p.reference ?? {};
    const result = {
      model: usedModel,
      opening: {
        found: !!o.found,
        box: cleanBox(o.box),
        kind: KINDS.includes(o.kind) ? o.kind : "unknown",
        fullyVisible: o.fullyVisible !== false,
      },
      reference: {
        kind: REFS.includes(r.kind) ? r.kind : "none",
        box: cleanBox(r.box),
        brickKind: BRICKS.includes(r.brickKind) ? r.brickKind : "unknown",
        coursesBox: cleanBox(r.coursesBox),
        courses: Math.max(0, Math.min(200, Math.round(Number(r.courses) || 0))),
      },
      issues: Array.isArray(p.issues) ? p.issues.filter((x: unknown) => ISSUES.includes(String(x))).slice(0, 8) : [],
      note: String(p.note ?? "").slice(0, 300),
    };
    // Timing and what was found only — nothing of the picture.
    console.log("opening", JSON.stringify({ model: usedModel, ms: Date.now() - started, ref: result.reference.kind, found: result.opening.found }));
    await cleanup(admin);
    return json(result);
  } catch (e) {
    console.error(e);
    return json({ error: "ai_error" }, 500);
  }
});
