/**
 * The readers of last resort, used only when Gemini (the main model and its
 * lighter fallback) is busy, too slow or out of quota. Tried in order:
 *   1. Groq (free tier, about 100 requests a day per model)
 *   2. Cloudflare Workers AI (free 10,000 neurons a day; weaker in Arabic)
 * Each is used only when its secrets are set; with none set, backupJson
 * answers { error: "no_key" } and the caller keeps Gemini's error.
 *
 * - Groq: GROQ_API_KEY. Text and photos go to GROQ_MODEL (default
 *   qwen/qwen3.8-27b), voice notes are first written out by GROQ_AUDIO_MODEL
 *   (default whisper-large-v3-turbo).
 * - Cloudflare: CF_ACCOUNT_ID and CF_API_TOKEN (a token allowed to use
 *   Workers AI). Text and photos go to CF_MODEL (default
 *   @cf/meta/llama-4-scout-17b-16e-instruct), voice notes to CF_AUDIO_MODEL
 *   (default @cf/openai/whisper-large-v3-turbo).
 * - Both answer in JSON mode with the schema written into the instructions;
 *   the caller checks every field as it does for Gemini.
 * - Photos only (no PDF), at most 3: anything else is "unsupported".
 * - Nothing of the message is logged here.
 */

export type AiPart = { text?: string; inline_data?: { mime_type?: string; data?: string } };
type Fail = "no_key" | "unsupported" | "busy" | "rate_limit" | "ai_error";
export type BackupResult = { raw: string; model: string } | { error: Fail };
type Err = { error: Fail };

const IMAGE = /^image\/(jpeg|png|webp)$/;
const MAX_IMAGES = 3;

function bytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const failOf = (status: number): Fail => (status === 429 ? "rate_limit" : status >= 500 ? "busy" : "ai_error");

/** The model's JSON, without a thinking block or a code fence around it. */
export function cleanJson(text: string): string {
  let t = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fence = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) t = fence[1];
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  return a >= 0 && b > a ? t.slice(a, b + 1) : t;
}

const systemFor = (schema: unknown) =>
  "Answer with ONE JSON object and nothing else. It must follow this schema (Gemini schema notation: OBJECT, ARRAY, STRING, NUMBER, INTEGER, BOOLEAN; " +
  "enum lists the only allowed values; give every property listed in required):\n" +
  JSON.stringify(schema);

interface Provider {
  name: string;
  ready(): boolean;
  model(): string;
  transcribe(mime: string, data: string, signal: AbortSignal): Promise<{ text: string } | Err>;
  /** The chat call; returns the model's text. */
  chat(body: Record<string, unknown>, signal: AbortSignal): Promise<{ text: string } | Err>;
}

const env = (k: string) => Deno.env.get(k) ?? "";

const groq: Provider = {
  name: "groq",
  ready: () => !!env("GROQ_API_KEY"),
  model: () => env("GROQ_MODEL") || "qwen/qwen3.8-27b",
  async transcribe(mime, data, signal) {
    const form = new FormData();
    form.append("file", new Blob([bytes(data)], { type: mime }), `voice.${mime.split("/")[1] || "wav"}`);
    form.append("model", env("GROQ_AUDIO_MODEL") || "whisper-large-v3-turbo");
    form.append("language", "ar");
    form.append("response_format", "json");
    form.append("temperature", "0");
    const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST", signal, headers: { Authorization: `Bearer ${env("GROQ_API_KEY")}` }, body: form,
    });
    if (!res.ok) {
      console.warn("groq audio", res.status, (await res.text()).slice(0, 200));
      return { error: failOf(res.status) };
    }
    const out = await res.json().catch(() => ({}));
    return { text: String(out?.text ?? "").trim() };
  },
  async chat(body, signal) {
    // Reading needs no visible thinking; a refused setting (400) is asked again without it.
    for (const hide of [true, false]) {
      const res = await fetch("https://api.groq.com/openai/v1/chat/completions", {
        method: "POST",
        signal,
        headers: { Authorization: `Bearer ${env("GROQ_API_KEY")}`, "Content-Type": "application/json" },
        body: JSON.stringify(hide ? { ...body, reasoning_format: "hidden" } : body),
      });
      if (res.status === 400 && hide) {
        console.warn("groq: setting refused", (await res.text()).slice(0, 200));
        continue;
      }
      if (!res.ok) {
        console.warn("groq", res.status, (await res.text()).slice(0, 300));
        return { error: failOf(res.status) };
      }
      const out = await res.json();
      return { text: String(out?.choices?.[0]?.message?.content ?? "") };
    }
    return { error: "ai_error" };
  },
};

const cfBase = () => `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(env("CF_ACCOUNT_ID"))}/ai`;

const cloudflare: Provider = {
  name: "cloudflare",
  ready: () => !!env("CF_ACCOUNT_ID") && !!env("CF_API_TOKEN"),
  model: () => env("CF_MODEL") || "@cf/meta/llama-4-scout-17b-16e-instruct",
  async transcribe(_mime, data, signal) {
    const model = env("CF_AUDIO_MODEL") || "@cf/openai/whisper-large-v3-turbo";
    const res = await fetch(`${cfBase()}/run/${model}`, {
      method: "POST",
      signal,
      headers: { Authorization: `Bearer ${env("CF_API_TOKEN")}`, "Content-Type": "application/json" },
      body: JSON.stringify({ audio: data, language: "ar", task: "transcribe" }),
    });
    if (!res.ok) {
      console.warn("cloudflare audio", res.status, (await res.text()).slice(0, 200));
      return { error: failOf(res.status) };
    }
    const out = await res.json().catch(() => ({}));
    return { text: String(out?.result?.text ?? "").trim() };
  },
  async chat(body, signal) {
    // Cloudflare's OpenAI-compatible endpoint; a refused JSON setting (400) is asked again without it.
    for (const withFormat of [true, false]) {
      const send = withFormat ? body : { ...body, response_format: undefined };
      const res = await fetch(`${cfBase()}/v1/chat/completions`, {
        method: "POST",
        signal,
        headers: { Authorization: `Bearer ${env("CF_API_TOKEN")}`, "Content-Type": "application/json" },
        body: JSON.stringify(send),
      });
      if (res.status === 400 && withFormat) {
        console.warn("cloudflare: setting refused", (await res.text()).slice(0, 200));
        continue;
      }
      if (!res.ok) {
        console.warn("cloudflare", res.status, (await res.text()).slice(0, 300));
        return { error: failOf(res.status) };
      }
      const out = await res.json();
      const c = out?.choices?.[0]?.message?.content;
      return { text: typeof c === "string" ? c : c ? JSON.stringify(c) : "" };
    }
    return { error: "ai_error" };
  },
};

const PROVIDERS = [groq, cloudflare];

async function readWith(p: Provider, parts: AiPart[], schema: unknown, maxTokens: number, limitMs: number): Promise<BackupResult> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), limitMs);
  try {
    const content: Record<string, unknown>[] = [];
    for (const part of parts) {
      const mime = String(part.inline_data?.mime_type ?? "");
      if (part.inline_data?.data && mime.startsWith("audio/")) {
        const heard = await p.transcribe(mime, part.inline_data.data, stop.signal);
        if ("error" in heard) return heard;
        content.push({ type: "text", text: `(The voice note, written out by speech recognition:)\n${heard.text || "(nothing heard)"}` });
      } else if (part.inline_data?.data) {
        content.push({ type: "image_url", image_url: { url: `data:${mime};base64,${part.inline_data.data}` } });
      } else if (part.text) {
        content.push({ type: "text", text: part.text });
      }
    }
    const model = p.model();
    const got = await p.chat(
      {
        model,
        temperature: 0,
        max_tokens: maxTokens,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemFor(schema) },
          { role: "user", content },
        ],
      },
      stop.signal,
    );
    if ("error" in got) return got;
    const raw = cleanJson(got.text);
    try {
      JSON.parse(raw);
    } catch {
      console.warn(p.name, "not json");
      return { error: "ai_error" };
    }
    return { raw, model: `${p.name}:${model}` };
  } catch (e) {
    if (stop.signal.aborted) return { error: "busy" };
    console.warn(p.name, "failed", String(e).slice(0, 200));
    return { error: "ai_error" };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Read the same parts Gemini got with the first backup that answers, and
 * return JSON that follows `schema`. The error is the last backup's, or
 * no_key / unsupported when none could be tried.
 */
export async function backupJson(
  parts: AiPart[],
  schema: unknown,
  opts: { maxTokens?: number; limitMs?: number; only?: string[] } = {},
): Promise<BackupResult> {
  // `only` names the backups to try (a check of one backup); default all, in order.
  const ready = PROVIDERS.filter((p) => p.ready() && (!opts.only || opts.only.includes(p.name)));
  if (!ready.length) return { error: "no_key" };
  const media = parts.filter((p) => p.inline_data?.data);
  const images = media.filter((p) => IMAGE.test(String(p.inline_data?.mime_type)));
  const audio = media.filter((p) => String(p.inline_data?.mime_type).startsWith("audio/"));
  if (images.length + audio.length !== media.length || images.length > MAX_IMAGES) return { error: "unsupported" };
  let last: BackupResult = { error: "ai_error" };
  for (const p of ready) {
    last = await readWith(p, parts, schema, Math.min(opts.maxTokens ?? 4096, 8192), opts.limitMs ?? 25_000);
    if ("raw" in last) return last;
    console.warn("backup", p.name, last.error);
  }
  return last;
}
