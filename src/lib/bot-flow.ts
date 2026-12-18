import { useEffect, useRef, useState } from "react";
import type { AiError } from "./quote-ai";

/**
 * How both bots take messages in (Art Bot and the money assistant):
 *
 * - Sending is never blocked. Messages go into a queue and the bot starts a
 *   moment after the last one (GATHER_MS), so several messages or voice notes
 *   sent one after another are read together. While the person is still
 *   typing or recording it keeps waiting, up to MAX_IDLE_MS after their last
 *   key or recording; anything sent while it reads waits its turn.
 * - A call to the AI that fails because the AI is busy or the connection
 *   dropped is tried once more on its own; if it still fails the message is
 *   kept (in memory, voice notes included) for a "send again" button.
 */

export const GATHER_MS = 2000;
export const MAX_IDLE_MS = 8000;
const RECHECK_MS = 600;
const AUTO_RETRY_MS = 3000;

/** Errors where sending the same message again can work. */
export const RETRYABLE: AiError[] = ["busy", "network", "rate_limit", "ai_error"];
/** Errors tried once more without asking. */
const AUTO_RETRY: AiError[] = ["busy", "network"];

const failed = <T,>(r: T | { error: AiError }): r is { error: AiError } =>
  typeof r === "object" && r !== null && "error" in r;

/** Calls the AI, and once more after a short pause when it was busy or the connection dropped. */
export async function withRetry<T>(call: () => Promise<T | { error: AiError }>): Promise<T | { error: AiError }> {
  const first = await call();
  if (!failed(first) || !AUTO_RETRY.includes(first.error)) return first;
  await new Promise((r) => setTimeout(r, AUTO_RETRY_MS));
  return call();
}

/** Lets the chat render between two queued messages, so the second one sees the first one's card. */
export const settle = () => new Promise((r) => setTimeout(r, 30));

/**
 * The queue. `run` gets everything sent since the last run, in order.
 * `held` says the person is still typing or recording.
 */
export function useGather<T>(run: (batch: T[]) => Promise<void>, held: () => boolean) {
  const queue = useRef<T[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const running = useRef(false);
  const lastActivity = useRef(0);
  const runRef = useRef(run);
  const heldRef = useRef(held);
  runRef.current = run;
  heldRef.current = held;
  const [waiting, setWaiting] = useState(false);

  const arm = (ms: number) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => void flush(), ms);
  };
  const flush = async () => {
    timer.current = undefined;
    if (running.current || !queue.current.length) return;
    if (heldRef.current() && Date.now() - lastActivity.current < MAX_IDLE_MS) return arm(RECHECK_MS);
    const batch = queue.current.splice(0);
    running.current = true;
    try {
      await runRef.current(batch);
    } finally {
      running.current = false;
    }
    if (queue.current.length) arm(GATHER_MS);
    else setWaiting(false);
  };

  useEffect(() => () => clearTimeout(timer.current), []);

  return {
    /** Queue a message; `now` skips the wait (a quick button, a retry). */
    push(item: T, now = false) {
      queue.current.push(item);
      lastActivity.current = Date.now();
      setWaiting(true);
      if (!running.current) arm(now ? 0 : GATHER_MS);
    },
    /** The person typed or started recording: keep waiting a little longer. */
    touch() {
      lastActivity.current = Date.now();
      if (queue.current.length && !running.current && timer.current) arm(GATHER_MS);
    },
    /** Messages are queued or being read. */
    waiting,
  };
}
