import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { backupJson, type AiPart } from "../_shared/backup-ai.ts";

/**
 * Reads a customer's WhatsApp message, a photo of a hand-written
 * measurements sheet or a sales person's voice note (16 kHz WAV, two minutes
 * at most; not stored) and returns the windows/doors in it as draft quotation
 * lines, plus the customer's name and address if written. The app shows them
 * for review; nothing is saved from here and no prices come from the AI (the
 * app prices every line from its price list). Phone numbers are removed by the
 * app before the text is sent; the sales person types the customer's mobile.
 *
 * - The AI key (GEMINI_API_KEY, a Supabase secret) never reaches the browser.
 * - When Gemini is busy or out of quota, Groq and then Cloudflare read it
 *   instead, each if its secrets are set (_shared/backup-ai.ts).
 * - Only signed-in, active users who make quotations and have Art Bot on
 *   (profiles.ai_enabled, 0036) may call it (verify_jwt is off at the
 *   gateway, as for admin-users; checked below).
 * - Sizes come back AS WRITTEN with the unit if one was written; the app
 *   converts them to millimetres with fixed rules, so the AI does no maths.
 * - GEMINI_MODEL (optional secret) picks the model; default gemini-flash-latest.
 *
 * Mesh, glass and glass colour are returned only when written: the app fills
 * the workshop's usual specs per window type (quote_config.typeDefaults).
 * Profile and profile colour are read once from the top of the message, and
 * per window only when written next to it and different.
 *
 * Enum answers use "unknown" for "not said" (the app reads anything outside
 * its own lists as not said).
 *
 * Errors come back as { error: code } with code one of:
 *   not_signed_in, not_allowed, bad_input, no_key, rate_limit, ai_error.
 */

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const MAX_TEXT = 6000;
const MAX_IMAGE_B64 = 7_000_000; // ~5 MB picture; the app shrinks photos first
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];
const AUDIO_TYPES = ["audio/wav"];
const MAX_AUDIO_B64 = 6_000_000; // two minutes of 16 kHz mono WAV is ~5.1 MB in base64

const strList = (v: unknown, max = 60) =>
  Array.isArray(v) ? v.map((x) => String(x ?? "").trim()).filter(Boolean).slice(0, max) : [];

const LINE_SCHEMA = {
  type: "OBJECT",
  properties: {
    lines: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          location: { type: "STRING", description: "Room/place (صالة، مطبخ...) or empty" },
          type: { type: "STRING", description: "One of the allowed window types exactly, or empty" },
          width: { type: "NUMBER", description: "Width exactly as written (0 if missing)" },
          height: { type: "NUMBER", description: "Height exactly as written (0 if missing)" },
          unit: { type: "STRING", enum: ["mm", "cm", "m", "unknown"], description: "Unit only if written next to the sizes" },
          count: { type: "INTEGER", description: "How many of this item (default 1)" },
          glass: { type: "STRING", enum: ["single", "double", "unknown"] },
          glassColor: { type: "STRING", description: "One of the allowed glass colours exactly, or empty" },
          mesh: { type: "STRING", enum: ["none", "fixed", "sliding", "plisse", "plisse2", "unknown"] },
          georgian: { type: "STRING", enum: ["yes", "no", "unknown"] },
          turn: { type: "STRING", enum: ["none", "fixed", "moving", "unknown"] },
          sashInSash: { type: "STRING", enum: ["yes", "no", "unknown"] },
          profile: { type: "STRING", description: "Only if a different profile is written next to this item: one of the allowed profiles exactly, else empty" },
          profileColor: { type: "STRING", description: "Only if a different profile colour is written next to this item: one of the allowed profile colours exactly, else empty" },
          notes: { type: "STRING", description: "Shape details for this item in the standard phrases (e.g. شفاط مربع 25 فوق شمال، مفصلات يمين، ثابت تحت 60), plus anything else that fits no other field, in Arabic, else empty" },
          unsure: { type: "BOOLEAN", description: "true if anything in this line was hard to read or guessed" },
          note: { type: "STRING", description: "Short Arabic note on what is unclear, or empty" },
        },
        required: ["location", "type", "width", "height", "unit", "count", "glass", "glassColor", "mesh", "georgian", "turn", "sashInSash", "profile", "profileColor", "notes", "unsure", "note"],
      },
    },
    heard: { type: "STRING", description: "For a voice note only: what was said, written in Arabic as spoken, with any phone number replaced by [رقم]; else empty" },
    profile: { type: "STRING", description: "Profile written for the whole order (usually at the top): one of the allowed profiles exactly, else empty" },
    profileColor: { type: "STRING", description: "Profile colour written for the whole order: one of the allowed profile colours exactly, else empty" },
    customer: {
      type: "OBJECT",
      properties: {
        name: { type: "STRING", description: "Customer's name if written, else empty" },
        address: { type: "STRING", description: "Customer's address or area if written, else empty" },
        customerNo: { type: "INTEGER", description: "The customer's serial number in our system if said, e.g. عميل رقم ١٠١ / كود ١٠١ / #101; else 0. Never a phone number." },
      },
      required: ["name", "address", "customerNo"],
    },
  },
  required: ["lines", "heard", "profile", "profileColor", "customer"],
};

function prompt(types: string[], glassColors: string[], profiles: string[], profileColors: string[]) {
  return `You read orders for a uPVC windows workshop in Egypt. The input is a customer's WhatsApp message (Egyptian Arabic, maybe mixed with English), a photo of a hand-written measurements sheet, or a voice note in which a sales person reads out the order.
Return every window/door it lists, in order, as JSON lines.

Rules:
- Sizes: copy the numbers EXACTLY as written (convert Arabic-Indic digits ٠١٢٣٤٥٦٧٨٩ to normal digits and "٫" or "," decimals to "."). Do NOT convert units. Set "unit" only if a unit is written (مم/ملي/mm → "mm", سم/سنتي/cm → "cm", م/متر/m → "m"), else "unknown".
- The first size is the width and the second the height, unless the text labels them (عرض = width, ارتفاع/طول = height).
- count: "٢ شباك", "عدد ٣", "×2", "x3" after the sizes → that count. Default 1. Several items with the same specs and size → one line with a count.
- type: choose the closest of these exactly: ${JSON.stringify(types)}. If none fits or it is not said, "".
- Only report what is WRITTEN. Never infer glass, glass colour or mesh from the window type: the workshop fills its usual specs itself.
- glass: دبل/double → "double", سنجل/سينجل/single → "single", not said → "unknown".
- glassColor: choose exactly from ${JSON.stringify(glassColors)} if said (شفاف، فاميه، عاكس، مصنفر...), else "".
- mesh: ONLY if a mesh word is written for that item (سلك/ناموسية/شبك/بليسيه): سلك ثابت → "fixed", سلك جرار/سحاب → "sliding", بليسيه 1 يد/يد واحدة → "plisse", بليسيه 2 يد/يدين/اتنين يد → "plisse2", بدون سلك → "none"; "بليسيه" alone without the number of handles → "plisse" with unsure=true and an Arabic note asking 1 يد ولا 2 يد. Otherwise "unknown" — the word "جرار" alone is the window type, not a mesh.
- profile / profileColor (القطاع ولونه): usually written once at the top of the message for the whole order → the top-level "profile"/"profileColor", chosen exactly from profiles ${JSON.stringify(profiles)} and colours ${JSON.stringify(profileColors)}, else "". Put them on a line only if THAT item is written with a different one; otherwise leave the line's profile/profileColor "".
- notes: shape details written for that item, rewritten in THESE standard phrases (the app draws the window from them), joined with "، ":
  • fan (شفاط): "شفاط مربع <size> <فوق|تحت> <يمين|شمال>" or "شفاط مدور <فوق|تحت> <يمين|شمال>" — مدور/دائري/متخرم في الزجاج → مدور; size in cm (20, 25, 30) only for مربع.
  • hinge side (مفصلي): "مفصلات يمين" or "مفصلات شمال".
  • a fixed pane: "ثابت فوق <cm>" or "ثابت تحت <cm>" (also when written ثابت من فوق / من تحت / فوقه ثابت / تحته ثابت / ثابت تحت ارتفاع 60).
  • sashes: "ضلفتين", "3 ضلف", "4 ضلف".
  • tilt (قلاب) with 2+ sashes: one above the other is the usual, so write nothing for it; side by side (جمب بعض/جنب بعض) → add "جمب بعض" (e.g. "ضلفتين جمب بعض").
  • sash in a sash (ضلفة داخل ضلفة): the small sash's height → "الضلفة الصغيرة <cm>".
  • straight height with a دوران: "ارتفاع العدل <cm>" (also when written الطول العدل / العدل / العدل للدوران / العدل تحت الدوران).
  • opening out: "بيفتح لبره".
  Write only what was said; never add a side, position or size that was not said. If a fan, hinge or fixed pane is mentioned but its side, position or size is missing, still write the phrase without it and set unsure=true with a short Arabic note naming what is missing (e.g. "الشفاط فوق ولا تحت؟ يمين ولا شمال؟", "المفصلات يمين ولا شمال؟", "الثابت ارتفاعه كام؟"). Other details that fit no field (تقسيمة...) go after them, short, in Arabic. Nothing → "".
- georgian (جورجيا/جورجيان): "yes"/"no", not said → "unknown".
- turn (دوران): ONLY if written for that item: دوران ثابت → "fixed", دوران متحرك → "moving", بدون دوران → "none"; "دوران" alone → "unknown" with unsure=true and an Arabic note asking ثابت ولا متحرك. Not said → "unknown".
- sashInSash: "ضلفة داخل ضلفة" / "ضلفه جوه ضلفه" written for that item → "yes"; not said → "unknown".
- location: the room if written (صالة، مطبخ، حمام، أوضة نوم، بلكونة...), else "".
- customer: the customer's name and address/area if the text gives them (e.g. "الاسم: ...", "أ/ محمد ...", "العنوان: ...", "مدينة نصر"), else "". Never put a room in the address.
- Ignore phone numbers (they are removed as "[رقم]"), prices, greetings and anything else that is not an item or the customer's name/address.
- Never invent items or sizes. If a number cannot be read, give your best reading and set unsure=true with a short Arabic note.
- Voice note: what is SAID counts as written. Spoken sizes: "متر وعشرين" → 1.2 with unit "m"; "متر ونص" → 1.5 "m"; "ميه وعشرين" → 120 with unit "unknown" (or "cm" if سم/سنتي is said); "ألف ومتين" → 1200 "unknown" (or "mm" if ملي is said). "في" between two sizes separates width and height. Put the whole speech in "heard" (Arabic, as said) and never write a phone number there or anywhere: use [رقم]. Not a voice note → "heard" is "". "عميل رقم ..."/"كود ..." said for the customer is customer.customerNo (a short number, never a size or a phone).
- If there are no items at all, return an empty "lines" list.`;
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
    const text = String(body.text ?? "").trim().slice(0, MAX_TEXT);
    const image = body.image as { data?: string; mimeType?: string } | undefined;
    const hasImage = !!image?.data && IMAGE_TYPES.includes(String(image.mimeType)) && image.data.length <= MAX_IMAGE_B64;
    const audio = body.audio as { data?: string; mimeType?: string } | undefined;
    const hasAudio = !!audio?.data && AUDIO_TYPES.includes(String(audio.mimeType)) && audio.data.length <= MAX_AUDIO_B64;
    if (!text && !hasImage && !hasAudio) return json({ error: "bad_input" }, 400);

    const key = Deno.env.get("GEMINI_API_KEY");
    if (!key) return json({ error: "no_key" }, 500);
    const model = Deno.env.get("GEMINI_MODEL") || "gemini-flash-latest";

    const parts: unknown[] = [{ text: prompt(strList(body.types), strList(body.glassColors), strList(body.profiles), strList(body.profileColors)) }];
    if (text) parts.push({ text: `Message:\n${text}` });
    if (hasImage) parts.push({ inline_data: { mime_type: image!.mimeType, data: image!.data } });
    if (hasAudio) parts.push({ text: "Voice note:" }, { inline_data: { mime_type: audio!.mimeType, data: audio!.data } });

    // Reading and copying needs no "thinking": the least the model takes is
    // much faster. Models differ in what they accept, so a refused setting is
    // dropped for the next one (a 400 comes back at once).
    const started = Date.now();
    const fallback = Deno.env.get("GEMINI_FALLBACK_MODEL") || "gemini-flash-lite-latest";
    // Busy days: the main model either says 503 or accepts and takes up to a
    // minute. So it gets a time limit, and on "busy" or too slow the lighter
    // model (usually free and fast then) reads it at once, with a longer limit.
    const tries: { model: string; limit: number }[] = [
      { model, limit: fallback && fallback !== model ? 12_000 : 40_000 },
      ...(fallback && fallback !== model ? [{ model: fallback, limit: 30_000 }] : []),
    ];
    const RETRY = [429, 500, 502, 503, 504];
    let res: Response | null = null;
    let used = "";
    let usedModel = model;
    let timedOut = false;
    for (const attempt of tries) {
      usedModel = attempt.model;
      res = null;
      timedOut = false;
      // Reading needs no "thinking": the least the model takes is much faster.
      // Models differ in what they accept, so a refused setting (400) is dropped
      // for the next; lite models refuse a zero budget, so they start at minimal.
      const thinking: (Record<string, unknown> | null)[] = /lite/i.test(attempt.model)
        ? [{ thinkingLevel: "minimal" }, { thinkingBudget: 0 }, { thinkingLevel: "low" }, null]
        : [{ thinkingBudget: 0 }, { thinkingLevel: "minimal" }, { thinkingLevel: "low" }, null];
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
                responseSchema: LINE_SCHEMA,
                ...(t ? { thinkingConfig: t } : {}),
              },
            }),
          });
          used = t ? JSON.stringify(t) : "default";
          if (res.status !== 400 || !t) break;
          console.warn("gemini: thinking setting refused", attempt.model, used, (await res.text()).slice(0, 200));
        }
        // Read the answer inside the time limit too.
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
    // Gemini busy, too slow or out of quota (main and lighter model): Groq,
    // then Cloudflare, read it instead when their secrets are set
    // (_shared/backup-ai.ts). Otherwise the same errors as before.
    let out: any = null;
    let raw = "";
    if (!res || res.status === 429 || RETRY.includes(res.status) || (usedModel !== model && res.status === 404)) {
      if (res?.status === 404) console.error("gemini: fallback model not found", usedModel);
      const g = await backupJson(parts as AiPart[], LINE_SCHEMA, { maxTokens: 8192 });
      if ("error" in g) {
        if (g.error !== "no_key") console.warn("backup ai", g.error);
        if (!res) return json({ error: timedOut ? "busy" : "ai_error" }, timedOut ? 503 : 502);
        if (res.status === 429) return json({ error: "rate_limit" }, 429);
        return json({ error: "busy" }, 503);
      }
      raw = g.raw;
      usedModel = g.model;
    } else {
      if (!res.ok) {
        console.error("gemini", usedModel, res.status, (await res.text()).slice(0, 500));
        return json({ error: "ai_error" }, 502);
      }
      out = await res.json();
      raw = (out?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
    }
    let parsed: { lines?: unknown[] };
    try {
      parsed = JSON.parse(raw);
    } catch {
      console.error("not json", usedModel, raw.slice(0, 300));
      return json({ error: "ai_error" }, 502);
    }
    // Timing only — nothing of the message is logged.
    console.log("read", JSON.stringify({ model: usedModel, thinking: used, ms: Date.now() - started, lines: Array.isArray(parsed.lines) ? parsed.lines.length : 0, image: hasImage, audio: hasAudio }));
    const top = parsed as { customer?: { name?: unknown; address?: unknown }; profile?: unknown; profileColor?: unknown };
    const c = top.customer ?? {};
    return json({
      lines: Array.isArray(parsed.lines) ? parsed.lines.slice(0, 100) : [],
      heard: hasAudio ? String((parsed as { heard?: unknown }).heard ?? "").slice(0, 3000) : "",
      profile: String(top.profile ?? "").slice(0, 80),
      profileColor: String(top.profileColor ?? "").slice(0, 80),
      customer: {
        name: String(c.name ?? "").slice(0, 120),
        address: String(c.address ?? "").slice(0, 300),
        customerNo: Math.max(0, Math.min(9_999_999, Math.round(Number((c as { customerNo?: unknown }).customerNo) || 0))),
      },
    });
  } catch (e) {
    console.error(e);
    return json({ error: "ai_error" }, 500);
  }
});
