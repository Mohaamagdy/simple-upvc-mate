import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";
import { backupJson, type AiPart } from "../_shared/backup-ai.ts";

/**
 * The money assistant's fallback reader. The app understands most messages by
 * itself ("صرفنا 300 نقل", "حصلنا 5000 من أحمد"); only a message it could not
 * read, a voice note or a photo comes here. A supplier invoice's photo also
 * gives its lines (name, quantity, unit price); a cheque's or a transfer's
 * gives only the amount, who paid whom and the date: account, card, phone,
 * cheque and reference numbers are neither returned nor logged.
 * The answer is the kind of entry, the
 * amount and the name AS SAID: the app matches the name against its own
 * customers/suppliers/employees, so no list of names is ever sent to the AI.
 * Nothing is saved from here; the user confirms every entry in the app.
 * A message sent under an open card may be about it («خليها على شهرين»): the
 * app sends that card too (its kind, numbers and dates, no names), and the
 * answer says if the message changes it. Without a card nothing differs.
 *
 * - The AI key (GEMINI_API_KEY, a Supabase secret) never reaches the browser.
 * - When Gemini is busy or out of quota, Groq and then Cloudflare read it
 *   instead, each if its secrets are set (_shared/backup-ai.ts).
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
const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const MAX_IMAGE_B64 = 4_000_000;
const INTENTS = [
  "expense",
  "supplier",
  "collect",
  "advance",
  "start_production",
  "end_production",
  "position",
  "purchase",
  "custody_out",
  "custody_spend",
  "custody_back",
  "salary",
  "overtime",
  "obligation_pay",
  "other_income",
  "other",
];

const SCHEMA = {
  type: "OBJECT",
  properties: {
    intent: { type: "STRING", enum: INTENTS },
    amount: { type: "NUMBER", description: "Money amount in EGP as a plain number (5 آلاف → 5000), 0 if none" },
    party: { type: "STRING", description: "Name of the customer/supplier/employee exactly as said, else empty" },
    category: { type: "STRING", description: "Expense only: one of the given categories exactly, else empty" },
    months: { type: "INTEGER", description: "Advance only: months to repay if said, else 0" },
    heard: { type: "STRING", description: "Voice note only: what was said, in Arabic as spoken; else empty" },
    items: {
      type: "ARRAY",
      description: "Purchase only: the invoice/message lines; else empty",
      items: {
        type: "OBJECT",
        properties: {
          name: { type: "STRING", description: "Item as written" },
          qty: { type: "NUMBER" },
          price: { type: "NUMBER", description: "Unit price, 0 if unknown" },
        },
        required: ["name", "qty", "price"],
      },
    },
    doc: { type: "STRING", enum: ["invoice", "cheque", "transfer", "none"], description: "Photo only: what it shows; none without a photo or for anything else" },
    from: { type: "STRING", description: "Cheque/transfer photo only: name of who pays, else empty" },
    to: { type: "STRING", description: "Cheque/transfer photo only: name of who is paid, else empty" },
    date: { type: "STRING", description: "Cheque/transfer photo only: its date as YYYY-MM-DD, else empty" },
  },
  required: ["intent", "amount", "party", "category", "months", "heard", "items", "doc", "from", "to", "date"],
};

const PHOTO = `Photo. First decide what it is and say it in doc:
- invoice: a supplier's invoice, a receipt for goods or a list of materials. intent is purchase, with its items.
- cheque: a bank cheque (شيك), printed or handwritten, possibly turned sideways. intent is collect.
- transfer: a screenshot or slip of a money transfer (InstaPay, a mobile wallet, a bank app or a deposit slip). intent is collect.
- none: anything else.
For a cheque or a transfer: amount is the sum paid, without fees. On a cheque read both the figure and the sum in words (تفقيط) and give the amount only if they agree and you can read it surely; otherwise 0. The amount is never a cheque number, an account number, a phone or a reference. from is the name of who pays (on a cheque the account holder printed on it), to is the name of who is paid (on a cheque the name after "ادفعوا لأمر"). A name printed in English is also given in Arabic letters after it. date is the date written on the cheque or of the transfer. items is empty and party is the same as from.
Never write an account, card, phone, cheque, national ID or reference number, or a payment address such as name@bank, in any field.`;

/** With an open card: also says if the message is about it. */
const CARD_SCHEMA = {
  ...SCHEMA,
  properties: {
    ...SCHEMA.properties,
    date: { type: "STRING", description: "The entry's new day as YYYY-MM-DD if the message gives one, else empty" },
    follow: { type: "STRING", enum: ["edit", "new", "unclear"], description: "Is the message a change to the open entry, a new entry, or not clear" },
    account: { type: "STRING", description: "Name of the cash box, bank or wallet the money moved through, exactly as said, else empty" },
  },
  required: [...SCHEMA.required, "follow", "account"],
};

type OpenCard = { kind: string; amount: number; date: string; today: string; category?: string; months?: number };
const DAY = /^20\d{2}-\d{2}-\d{2}$/;
/** The card as sent, only what is expected of it. */
function openCard(x: any): OpenCard | null {
  if (!x || typeof x !== "object" || !/^[a-zA-Z]{2,20}$/.test(String(x.kind)) || !DAY.test(String(x.date)) || !DAY.test(String(x.today))) return null;
  const amount = Number(x.amount);
  const months = Math.round(Number(x.months) || 0);
  return {
    kind: String(x.kind),
    amount: Number.isFinite(amount) && amount > 0 ? amount : 0,
    date: String(x.date),
    today: String(x.today),
    ...(x.category ? { category: String(x.category).slice(0, 40) } : {}),
    ...(months > 0 && months <= 60 ? { months } : {}),
  };
}
const cardPrompt = (c: OpenCard) => `Right before this message an entry was put on the screen, not confirmed yet: ${JSON.stringify({ ...c, today: undefined })}. Today is ${c.today}.
follow: edit if the message corrects or completes that entry (another amount, day, person, account, category or number of months), new if it tells of another entry of its own or asks a question, unclear if you cannot tell or the change is not one of these.
When follow is edit, fill only what the message changes: amount is the new full amount (0 if it is not changed; "زودها 500" on 5000 is 5500), party the new name, account, category, months, date the new day. Leave everything it does not change empty or 0. When follow is new, read the message as usual.`;

/** A name with no number or payment address in it, whatever the model wrote. */
const nameOnly = (x: unknown) =>
  String(x ?? "").split(/\s+/).filter((w) => w && !/[\d٠-٩۰-۹@*]/.test(w)).join(" ").slice(0, 80);

const prompt = (cats: string[]) => `You read one short message (Egyptian Arabic) from the accountant of a uPVC windows workshop and say which entry it is.
intent: expense (money spent on transport, a service, rent...), supplier (money paid to a supplier against what we owe), collect (money received from a customer), advance (سلفة to an employee), start_production / end_production (a customer's job started/finished manufacturing), position (a question about balances, what customers owe us or what we owe), purchase (we bought materials/goods from a supplier, or a supplier invoice photo), custody_out (cash handed to an employee as عهدة), custody_spend (an employee spent from his عهدة), custody_back (an employee returned عهدة money), salary (salaries paid), overtime (overtime/bonus/deduction on an employee's salary), obligation_pay (paid a fixed monthly obligation such as rent or an installment), other_income (money WE received that is not from a customer, mainly selling scrap/إسكراب/خردة, or making windows for someone else: تصنيع للغير / لحساب الغير / المصنعية; the amount is the total received), other.
amount: the money amount as a number (for a purchase: the invoice total). party: the person's or company's name exactly as said or printed (for a purchase: the supplier; no title like "العميل"/"المورد"). category (expense/custody_spend only) exactly from ${JSON.stringify(cats)} or "". months (advance only). items (purchase only): each line with its name as written, quantity and unit price. Never invent a name, a line or an amount.`;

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
    const image = body.image as { data?: string; mimeType?: string } | undefined;
    const hasImage = !!image?.data && IMAGE_TYPES.includes(String(image.mimeType)) && image.data.length <= MAX_IMAGE_B64;
    if (!text && !hasAudio && !hasImage) return json({ error: "bad_input" }, 400);
    const cats = Array.isArray(body.categories)
      ? body.categories.map((x: unknown) => String(x ?? "").trim().slice(0, 40)).filter(Boolean).slice(0, 30)
      : [];

    const key = Deno.env.get("GEMINI_API_KEY");
    if (!key) return json({ error: "no_key" }, 500);
    const model = Deno.env.get("GEMINI_MODEL") || "gemini-flash-latest";

    const card = hasImage ? null : openCard(body.card);
    const schema = card ? CARD_SCHEMA : SCHEMA;
    const parts: unknown[] = [{ text: prompt(cats) }];
    if (card) parts.push({ text: cardPrompt(card) });
    if (text) parts.push({ text: `Message:\n${text}` });
    if (hasAudio) parts.push({ text: "Voice note:" }, { inline_data: { mime_type: audio!.mimeType, data: audio!.data } });
    if (hasImage) parts.push({ text: PHOTO }, { inline_data: { mime_type: image!.mimeType, data: image!.data } });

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
                maxOutputTokens: hasImage ? 4096 : 1024,
                responseMimeType: "application/json",
                responseSchema: schema,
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
      const g = await backupJson(parts as AiPart[], schema, { maxTokens: hasImage ? 4096 : 1024 });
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
      // Only its length: a photo's answer could hold what is printed on a cheque.
      console.error("not json", usedModel, raw.length);
      return json({ error: "ai_error" }, 502);
    }
    const doc = hasImage && ["invoice", "cheque", "transfer"].includes(String(p.doc)) ? String(p.doc) : "";
    const slip = doc === "cheque" || doc === "transfer";
    const said = INTENTS.includes(String(p.intent)) ? String(p.intent) : "other";
    const intent = slip && said === "purchase" ? "collect" : said;
    const follow = card ? (["edit", "new"].includes(String(p.follow)) ? String(p.follow) : "unclear") : "";
    console.log("money", JSON.stringify({ model: usedModel, thinking: used, ms: Date.now() - started, intent, audio: hasAudio, image: hasImage, ...(card ? { follow } : {}), doc, tokens: out?.usageMetadata?.totalTokenCount ?? 0 }));
    const amount = Number(p.amount);
    return json({
      intent,
      amount: Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) / 100 : 0,
      party: slip ? nameOnly(p.party || p.from) : String(p.party ?? "").slice(0, 120),
      category: String(p.category ?? "").slice(0, 40),
      months: Math.max(0, Math.min(60, Math.round(Number(p.months) || 0))),
      heard: hasAudio ? String(p.heard ?? "").slice(0, 2000) : "",
      items: intent === "purchase" && Array.isArray(p.items)
        ? (p.items as Record<string, unknown>[])
            .slice(0, 60)
            .map((x) => ({
              name: String(x?.name ?? "").trim().slice(0, 120),
              qty: Math.max(0, Math.round((Number(x?.qty) || 0) * 1000) / 1000),
              price: Math.max(0, Math.round((Number(x?.price) || 0) * 100) / 100),
            }))
            .filter((x) => x.name && x.qty > 0)
        : [],
      doc,
      from: slip ? nameOnly(p.from) : "",
      to: slip ? nameOnly(p.to) : "",
      date: (slip || follow === "edit") && DAY.test(String(p.date)) ? String(p.date) : "",
      ...(card ? { follow, account: String(p.account ?? "").trim().slice(0, 80) } : {}),
    });
  } catch (e) {
    console.error(e);
    return json({ error: "ai_error" }, 500);
  }
});
