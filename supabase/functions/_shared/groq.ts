/**
 * Groq: the reader of last resort, used only when Gemini (the main model and
 * its lighter fallback) is busy, too slow or out of quota. Free tier, about
 * 100 requests a day per model, so it is a backup and never the main road.
 *
 * - The key is the GROQ_API_KEY Supabase secret. Without it nothing changes:
 *   groqJson answers { error: "no_key" } and the caller keeps Gemini's error.
 * - Text and photos go to a multimodal chat model (GROQ_MODEL, default
 *   qwen/qwen3.8-27b) in JSON mode. Groq's JSON mode takes no schema, so the
 *   schema is written into the instructions; the caller checks every field
 *   as it does for Gemini.
 * - A voice note is first written out by Whisper (GROQ_AUDIO_MODEL, default
 *   whisper-large-v3-turbo, Arabic), then read as text.
 * - Photos only (no PDF), at most 3: anything else is "unsupported".
 * - Nothing of the message is logged here.
 */

export type AiPart = { text?: string; inline_data?: { mime_type?: string; data?: string } };
export type GroqResult =
  | { raw: string; model: string }
  | { error: "no_key" | "unsupported" | "busy" | "rate_limit" | "ai_error" };

const BASE = "https://api.groq.com/openai/v1";
const IMAGE = /^image\/(jpeg|png|webp)$/;
const MAX_IMAGES = 3;

function bytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** The model's JSON, without a thinking block or a code fence around it. */
export function cleanJson(text: string): string {
  let t = text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
  const fence = t.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fence) t = fence[1];
  const a = t.indexOf("{");
  const b = t.lastIndexOf("}");
  return a >= 0 && b > a ? t.slice(a, b + 1) : t;
}

type GroqError = Extract<GroqResult, { error: string }>;

async function transcribe(key: string, mime: string, data: string, signal: AbortSignal): Promise<{ text: string } | GroqError> {
  const form = new FormData();
  const ext = mime.split("/")[1] || "wav";
  form.append("file", new Blob([bytes(data)], { type: mime }), `voice.${ext}`);
  form.append("model", Deno.env.get("GROQ_AUDIO_MODEL") || "whisper-large-v3-turbo");
  form.append("language", "ar");
  form.append("response_format", "json");
  form.append("temperature", "0");
  const res = await fetch(`${BASE}/audio/transcriptions`, { method: "POST", signal, headers: { Authorization: `Bearer ${key}` }, body: form });
  if (!res.ok) {
    console.warn("groq audio", res.status, (await res.text()).slice(0, 200));
    return { error: res.status === 429 ? "rate_limit" : res.status >= 500 ? "busy" : "ai_error" };
  }
  const out = await res.json().catch(() => ({}));
  return { text: String(out?.text ?? "").trim() };
}

/** Read the same parts Gemini got, and answer JSON that follows `schema`. */
export async function groqJson(parts: AiPart[], schema: unknown, opts: { maxTokens?: number; limitMs?: number } = {}): Promise<GroqResult> {
  const key = Deno.env.get("GROQ_API_KEY");
  if (!key) return { error: "no_key" };
  const model = Deno.env.get("GROQ_MODEL") || "qwen/qwen3.8-27b";

  const media = parts.filter((p) => p.inline_data?.data);
  const images = media.filter((p) => IMAGE.test(String(p.inline_data?.mime_type)));
  const audio = media.filter((p) => String(p.inline_data?.mime_type).startsWith("audio/"));
  if (images.length + audio.length !== media.length || images.length > MAX_IMAGES) return { error: "unsupported" };

  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), opts.limitMs ?? 40_000);
  try {
    const content: Record<string, unknown>[] = [];
    for (const p of parts) {
      const mime = String(p.inline_data?.mime_type ?? "");
      if (p.inline_data?.data && mime.startsWith("audio/")) {
        const heard = await transcribe(key, mime, p.inline_data.data, stop.signal);
        if ("error" in heard) return heard;
        content.push({ type: "text", text: `(The voice note, written out by speech recognition:)\n${heard.text || "(nothing heard)"}` });
      } else if (p.inline_data?.data) {
        content.push({ type: "image_url", image_url: { url: `data:${mime};base64,${p.inline_data.data}` } });
      } else if (p.text) {
        content.push({ type: "text", text: p.text });
      }
    }
    const system =
      "Answer with ONE JSON object and nothing else. It must follow this schema (Gemini schema notation: OBJECT, ARRAY, STRING, NUMBER, INTEGER, BOOLEAN; " +
      "enum lists the only allowed values; give every property listed in required):\n" +
      JSON.stringify(schema);
    const body: Record<string, unknown> = {
      model,
      temperature: 0,
      max_completion_tokens: Math.min(opts.maxTokens ?? 4096, 8192),
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: system },
        { role: "user", content },
      ],
    };
    // Reading needs no visible thinking; a model that refuses the setting (400) is asked again without it.
    for (const hide of [true, false]) {
      const res = await fetch(`${BASE}/chat/completions`, {
        method: "POST",
        signal: stop.signal,
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify(hide ? { ...body, reasoning_format: "hidden" } : body),
      });
      if (res.status === 400 && hide) {
        console.warn("groq: setting refused", (await res.text()).slice(0, 200));
        continue;
      }
      if (!res.ok) {
        console.warn("groq", model, res.status, (await res.text()).slice(0, 300));
        return { error: res.status === 429 ? "rate_limit" : res.status >= 500 ? "busy" : "ai_error" };
      }
      const out = await res.json();
      const raw = cleanJson(String(out?.choices?.[0]?.message?.content ?? ""));
      return raw ? { raw, model } : { error: "ai_error" };
    }
    return { error: "ai_error" };
  } catch (e) {
    if (stop.signal.aborted) return { error: "busy" };
    console.warn("groq failed", String(e).slice(0, 200));
    return { error: "ai_error" };
  } finally {
    clearTimeout(timer);
  }
}
