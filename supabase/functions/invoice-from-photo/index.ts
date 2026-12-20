import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { backupJson, type AiPart } from "../_shared/backup-ai.ts";

/**
 * Reads a supplier invoice from its photo(s) or PDF for the new-bill page:
 * supplier name, invoice number and date, every line (code, name, unit,
 * quantity, unit price, line total), discount, VAT and the printed total.
 * Everything AS PRINTED: the app matches the supplier and the items against
 * its own lists, so no list of names or items is ever sent to the AI.
 * Nothing is saved from here; the user reviews every line in the app.
 *
 * - The AI key (GEMINI_API_KEY, a Supabase secret) never reaches the browser.
 * - When Gemini is busy or out of quota, Groq and then Cloudflare read it
 *   instead, each if its secrets are set (_shared/backup-ai.ts).
 * - Only signed-in, active partners and accountants with AI on may call it
 *   (verify_jwt is off at the gateway, as for money-from-text; checked below).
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

const TYPES = ["image/jpeg", "image/png", "image/webp", "application/pdf"];
const MAX_FILES = 4;
const MAX_B64 = 8_000_000;
const MAX_TOTAL_B64 = 16_000_000;

const SCHEMA = {
  type: "OBJECT",
  properties: {
    supplier: { type: "STRING", description: "The seller's name as printed (the company issuing the invoice), else empty" },
    invoiceNo: { type: "STRING", description: "The invoice number as printed, else empty" },
    date: { type: "STRING", description: "Invoice date as YYYY-MM-DD, else empty" },
    lines: {
      type: "ARRAY",
      items: {
        type: "OBJECT",
        properties: {
          code: { type: "STRING", description: "Item code/SKU as printed, else empty" },
          name: { type: "STRING", description: "Item description as printed" },
          unit: { type: "STRING", description: "Unit as printed (عود، قطعة، متر، كيلو...), else empty" },
          qty: { type: "NUMBER" },
          price: { type: "NUMBER", description: "Unit price before VAT, 0 if not printed" },
          total: { type: "NUMBER", description: "Line total as printed, 0 if not printed" },
        },
        required: ["code", "name", "unit", "qty", "price", "total"],
      },
    },
    discount: { type: "NUMBER", description: "Discount on the whole invoice in EGP, 0 if none" },
    vat: { type: "NUMBER", description: "VAT / ضريبة القيمة المضافة amount in EGP, 0 if none" },
    total: { type: "NUMBER", description: "The final amount to pay as printed, 0 if not printed" },
  },
  required: ["supplier", "invoiceNo", "date", "lines", "discount", "vat", "total"],
};

const PROMPT = `You read a supplier invoice (Egypt, Arabic and/or English; may be handwritten) sent to a uPVC/aluminium windows workshop. It may span several photos/pages: read them as ONE invoice, in order, without repeating lines.
Return every item line exactly as printed: code, name, unit, quantity, unit price and line total. Use Western digits. A unit price missing but a line total present: price = total / qty. Do not add lines for subtotals, discount, VAT, transport notes or totals.
discount: a discount on the whole invoice (خصم). vat: the VAT amount (ضريبة القيمة المضافة / ض.ق.م), 0 if none. total: the final amount (الإجمالي / الصافي / المطلوب).
supplier: the seller (who issued the invoice), not the buyer. Never invent a name, a line or an amount; leave unknown fields empty or 0.`;

const num = (v: unknown, places = 2) => {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 10 ** places) / 10 ** places : 0;
};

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
    const files = (Array.isArray(body.files) ? body.files : []) as { data?: unknown; mimeType?: unknown }[];
    const ok = files
      .slice(0, MAX_FILES)
      .filter((f) => typeof f?.data === "string" && TYPES.includes(String(f.mimeType)) && (f.data as string).length <= MAX_B64);
    const size = ok.reduce((a, f) => a + (f.data as string).length, 0);
    if (ok.length === 0 || ok.length !== files.length || size > MAX_TOTAL_B64) return json({ error: "bad_input" }, 400);

    const key = Deno.env.get("GEMINI_API_KEY");
    if (!key) return json({ error: "no_key" }, 500);
    const model = Deno.env.get("GEMINI_MODEL") || "gemini-flash-latest";

    const parts: unknown[] = [{ text: PROMPT }];
    ok.forEach((f, i) => {
      parts.push({ text: `Page ${i + 1}:` }, { inline_data: { mime_type: String(f.mimeType), data: f.data } });
    });

    const started = Date.now();
    const fallback = Deno.env.get("GEMINI_FALLBACK_MODEL") || "gemini-flash-lite-latest";
    // Busy days: the main model either says 503 or accepts and takes up to a
    // minute. So it gets a time limit, and on "busy" or too slow the lighter
    // model (usually free and fast then) reads it at once, with a longer limit.
    const tries: { model: string; limit: number }[] = [
      { model, limit: fallback && fallback !== model ? 45_000 : 90_000 },
      ...(fallback && fallback !== model ? [{ model: fallback, limit: 60_000 }] : []),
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
                maxOutputTokens: 16384,
                responseMimeType: "application/json",
                responseSchema: SCHEMA,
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
      const g = await backupJson(parts as AiPart[], SCHEMA, { maxTokens: 8192 });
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
    let p: Record<string, unknown>;
    try {
      p = JSON.parse(raw);
    } catch {
      console.error("not json", usedModel, raw.slice(0, 300));
      return json({ error: "ai_error" }, 502);
    }
    const lines = (Array.isArray(p.lines) ? (p.lines as Record<string, unknown>[]) : [])
      .slice(0, 150)
      .map((x) => {
        const qty = num(x?.qty, 3);
        const total = num(x?.total);
        const price = num(x?.price) || (qty > 0 && total > 0 ? Math.round((total / qty) * 100) / 100 : 0);
        return {
          code: String(x?.code ?? "").trim().slice(0, 60),
          name: String(x?.name ?? "").trim().slice(0, 160),
          unit: String(x?.unit ?? "").trim().slice(0, 20),
          qty,
          price,
          total,
        };
      })
      .filter((x) => x.name && x.qty > 0);
    const date = String(p.date ?? "").trim();
    console.log("invoice", JSON.stringify({ model: usedModel, thinking: used, ms: Date.now() - started, files: ok.length, lines: lines.length, tokens: out?.usageMetadata?.totalTokenCount ?? 0 }));
    return json({
      supplier: String(p.supplier ?? "").trim().slice(0, 120),
      invoiceNo: String(p.invoiceNo ?? "").trim().slice(0, 40),
      date: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "",
      lines,
      discount: num(p.discount),
      vat: num(p.vat),
      total: num(p.total),
    });
  } catch (e) {
    console.error(e);
    return json({ error: "ai_error" }, 500);
  }
});
