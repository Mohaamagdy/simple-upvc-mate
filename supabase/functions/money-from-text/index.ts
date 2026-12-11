import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

/**
 * The money assistant's fallback reader. The app understands most messages by
 * itself ("صرفنا 300 نقل", "حصلنا 5000 من أحمد"); only a message it could not
 * read, or a voice note, comes here. The answer is the kind of entry, the
 * amount and the name AS SAID: the app matches the name against its own
 * customers/suppliers/employees, so no list of names is ever sent to the AI.
 * Nothing is saved from here; the user confirms every entry in the app.
 *
 * - The AI key (GEMINI_API_KEY, a Supabase secret) never reaches the browser.
 * - Only signed-in, active partners and accountants with AI on
 *   (profiles.ai_enabled) may call it (verify_jwt is off at the gateway, as
 *   for quote-from-text; checked below).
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

const MAX_TEXT = 1500;
const AUDIO_TYPES = ["audio/wav"];
const MAX_AUDIO_B64 = 6_000_000;
const INTENTS = ["expense", "supplier", "collect", "advance", "start_production", "end_production", "position", "other"];

const SCHEMA = {
  type: "OBJECT",
  properties: {
    intent: { type: "STRING", enum: INTENTS },
    amount: { type: "NUMBER", description: "Money amount in EGP as a plain number (5 آلاف → 5000), 0 if none" },
    party: { type: "STRING", description: "Name of the customer/supplier/employee exactly as said, else empty" },
    category: { type: "STRING", description: "Expense only: one of the given categories exactly, else empty" },
    months: { type: "INTEGER", description: "Advance only: months to repay if said, else 0" },
    heard: { type: "STRING", description: "Voice note only: what was said, in Arabic as spoken; else empty" },
  },
  required: ["intent", "amount", "party", "category", "months", "heard"],
};

const prompt = (cats: string[]) => `You read one short message (Egyptian Arabic) from the accountant of a uPVC windows workshop and say which entry it is.
intent: expense (money spent on transport, a service, rent...), supplier (money paid to a supplier), collect (money received from a customer), advance (سلفة to an employee), start_production / end_production (a customer's job started/finished manufacturing), position (a question about balances, what customers owe us or what we owe), other.
amount: the money amount as a number. party: the person's or company's name exactly as said (no title like "العميل"/"المورد"). category (expense only) exactly from ${JSON.stringify(cats)} or "". months (advance only). Never invent a name or an amount.`;

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  try {
    const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const jwt = (req.headers.get("Authorization") ?? "").replace("Bearer ", "");
    const { data: caller } = await admin.auth.getUser(jwt);
    if (!caller?.user) return json({ error: "not_signed_in" }, 401);
    const { data: profile } = await admin.from("profiles").select("role, active, ai_enabled").eq("id", caller.user.id).single();
    if (!profile || profile.active === false || !["partner", "accountant"].includes(profile.role) || profile.ai_enabled === false) {
      return json({ error: "not_allowed" }, 403);
    }

    const body = await req.json().catch(() => ({}));
    const text = String(body.text ?? "").trim().slice(0, MAX_TEXT);
    const audio = body.audio as { data?: string; mimeType?: string } | undefined;
    const hasAudio = !!audio?.data && AUDIO_TYPES.includes(String(audio.mimeType)) && audio.data.length <= MAX_AUDIO_B64;
    if (!text && !hasAudio) return json({ error: "bad_input" }, 400);
    const cats = Array.isArray(body.categories)
      ? body.categories.map((x: unknown) => String(x ?? "").trim().slice(0, 40)).filter(Boolean).slice(0, 30)
      : [];

    const key = Deno.env.get("GEMINI_API_KEY");
    if (!key) return json({ error: "no_key" }, 500);
    const model = Deno.env.get("GEMINI_MODEL") || "gemini-flash-latest";

    const parts: unknown[] = [{ text: prompt(cats) }];
    if (text) parts.push({ text: `Message:\n${text}` });
    if (hasAudio) parts.push({ text: "Voice note:" }, { inline_data: { mime_type: audio!.mimeType, data: audio!.data } });

    const started = Date.now();
    const thinking: (Record<string, unknown> | null)[] = [{ thinkingBudget: 0 }, { thinkingLevel: "minimal" }, { thinkingLevel: "low" }, null];
    let res: Response | null = null;
    let used = "";
    for (const t of thinking) {
      res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": key },
        body: JSON.stringify({
          contents: [{ role: "user", parts }],
          generationConfig: {
            temperature: 0,
            maxOutputTokens: 1024,
            responseMimeType: "application/json",
            responseSchema: SCHEMA,
            ...(t ? { thinkingConfig: t } : {}),
          },
        }),
      });
      used = t ? JSON.stringify(t) : "default";
      if (res.status !== 400 || !t) break;
      console.warn("gemini: thinking setting refused", used, (await res.text()).slice(0, 200));
    }
    if (!res) return json({ error: "ai_error" }, 502);
    if (res.status === 429) return json({ error: "rate_limit" }, 429);
    if (!res.ok) {
      console.error("gemini", res.status, (await res.text()).slice(0, 500));
      return json({ error: "ai_error" }, 502);
    }
    const out = await res.json();
    const raw = (out?.candidates?.[0]?.content?.parts ?? []).map((p: { text?: string }) => p.text ?? "").join("");
    let p: Record<string, unknown>;
    try {
      p = JSON.parse(raw);
    } catch {
      console.error("gemini: not json", raw.slice(0, 300));
      return json({ error: "ai_error" }, 502);
    }
    const intent = INTENTS.includes(String(p.intent)) ? String(p.intent) : "other";
    console.log("money", JSON.stringify({ model, thinking: used, ms: Date.now() - started, intent, audio: hasAudio, tokens: out?.usageMetadata?.totalTokenCount ?? 0 }));
    const amount = Number(p.amount);
    return json({
      intent,
      amount: Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : 0,
      party: String(p.party ?? "").slice(0, 120),
      category: String(p.category ?? "").slice(0, 40),
      months: Math.max(0, Math.min(60, Math.round(Number(p.months) || 0))),
      heard: hasAudio ? String(p.heard ?? "").slice(0, 2000) : "",
    });
  } catch (e) {
    console.error(e);
    return json({ error: "ai_error" }, 500);
  }
});
