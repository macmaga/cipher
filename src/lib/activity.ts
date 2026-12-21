const THROTTLE_MS = 30_000;
const EVENTS = ["pointerdown", "keydown", "wheel"] as const;

/** Reports user activity to Rust at most once per 30 s. Returns the stop function. */
export function startActivityReporter(
  report: () => Promise<void>,
  now: () => number = Date.now,
): () => void {
  let last = -Infinity;
  const onActivity = () => {
    const t = now();
    if (t - last < THROTTLE_MS) return;
    last = t;
    try {
      report().catch(() => {});
    } catch {
      // Swallowed: activity reporting is best effort.
    }
  };
  for (const e of EVENTS) window.addEventListener(e, onActivity, { passive: true });
  return () => {
    for (const e of EVENTS) window.removeEventListener(e, onActivity);
  };
}
