/**
 * Keeps the shared data fresh without a page reload: other people's changes
 * (a contract approved, a payment recorded) show when the user comes back to
 * the app, and every couple of minutes while it is open on screen.
 * Nothing runs while the tab is hidden, and two loads never overlap.
 */
export function startAutoRefresh(
  refresh: () => Promise<void>,
  { everyMs = 120_000, minGapMs = 30_000, now = () => Date.now() } = {},
): () => void {
  if (typeof window === "undefined" || typeof document === "undefined") return () => {};
  let last = now();
  let busy = false;

  const run = async (gap: number) => {
    if (busy || document.visibilityState !== "visible" || now() - last < gap) return;
    busy = true;
    last = now();
    try {
      await refresh();
    } catch (e) {
      console.error("Background refresh failed", e);
    } finally {
      busy = false;
    }
  };

  const onBack = () => void run(minGapMs);
  const timer = window.setInterval(() => void run(everyMs), Math.min(everyMs, 30_000));
  window.addEventListener("focus", onBack);
  document.addEventListener("visibilitychange", onBack);
  return () => {
    window.clearInterval(timer);
    window.removeEventListener("focus", onBack);
    document.removeEventListener("visibilitychange", onBack);
  };
}
