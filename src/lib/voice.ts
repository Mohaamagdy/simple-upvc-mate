import { useEffect, useRef, useState } from "react";

/**
 * Voice notes for Art Bot: tap to record, tap to stop, two minutes at most.
 * The recording is turned into a 16 kHz mono WAV here, a format every model
 * reads (phones record webm or mp4 depending on the browser). It is only sent
 * to be read, never stored.
 */

export const MAX_VOICE_SECONDS = 120;

export type Voice = { data: string; mimeType: string; seconds: number };

/** Any recorded audio → base64 16 kHz mono 16-bit WAV (~32 KB a second). */
async function toWav(blob: Blob): Promise<{ data: string; seconds: number }> {
  const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const ctx = new AC();
  const decoded = await ctx.decodeAudioData(await blob.arrayBuffer());
  void ctx.close();
  const rate = 16000;
  const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(decoded.duration * rate)), rate);
  const src = off.createBufferSource();
  src.buffer = decoded;
  src.connect(off.destination);
  src.start();
  const pcm = (await off.startRendering()).getChannelData(0);

  const buf = new ArrayBuffer(44 + pcm.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF");
  v.setUint32(4, 36 + pcm.length * 2, true);
  str(8, "WAVE");
  str(12, "fmt ");
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, 1, true); // mono
  v.setUint32(24, rate, true);
  v.setUint32(28, rate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, "data");
  v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { data: btoa(bin), seconds: Math.round(decoded.duration) };
}

export const fmtSeconds = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

export type RecorderError = "unsupported" | "denied" | "failed";

/**
 * Tap-to-record. `onDone` gets the WAV once stopped (by the user or at the
 * two-minute limit); `onError` when the mic can't be used.
 */
export function useRecorder(onDone: (v: Voice) => void, onError: (e: RecorderError) => void) {
  const [recording, setRecording] = useState(false);
  const [converting, setConverting] = useState(false);
  const [seconds, setSeconds] = useState(0);
  const rec = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const done = useRef(onDone);
  const fail = useRef(onError);
  done.current = onDone;
  fail.current = onError;

  const cleanup = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    rec.current?.stream.getTracks().forEach((t) => t.stop());
    rec.current = null;
    setRecording(false);
  };
  useEffect(() => () => {
    if (rec.current?.state === "recording") rec.current.onstop = null;
    cleanup();
  }, []);

  const stop = () => {
    if (rec.current?.state === "recording") rec.current.stop();
  };

  const start = async () => {
    if (recording || converting) return;
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") return fail.current("unsupported");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      return fail.current("denied");
    }
    const chunks: Blob[] = [];
    const r = new MediaRecorder(stream);
    r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
    r.onstop = async () => {
      const type = r.mimeType || chunks[0]?.type || "audio/webm";
      cleanup();
      setConverting(true);
      try {
        const wav = await toWav(new Blob(chunks, { type }));
        if (wav.seconds < 1) return fail.current("failed");
        done.current({ data: wav.data, mimeType: "audio/wav", seconds: wav.seconds });
      } catch {
        fail.current("failed");
      } finally {
        setConverting(false);
      }
    };
    rec.current = r;
    r.start(1000);
    setSeconds(0);
    setRecording(true);
    const began = Date.now();
    timer.current = setInterval(() => {
      const s = Math.floor((Date.now() - began) / 1000);
      setSeconds(s);
      if (s >= MAX_VOICE_SECONDS) stop();
    }, 250);
  };

  return { recording, converting, seconds, start, stop, toggle: () => (recording ? stop() : void start()) };
}
