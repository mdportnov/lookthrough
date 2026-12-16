import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";

export type LossRange = { low: number; v: number; high: number };

const ZERO: LossRange = { low: 0, v: 0, high: 0 };

/** Monotone ease-out (no overshoot): the counter never passes its target. */
export const easeOut = (t: number): number => 1 - (1 - t) ** 3;
/** Monotone ease-in-out, used when the counter replays from zero along the loss wave. */
export const easeInOut = (t: number): number => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2);

/** Duration of a between-results tween (design token `counter`: ≤ 900 ms). */
export const COUNTER_MS = 600;

/**
 * One progress value drives all three figures: `x(e) = from + (to − from)·e` with `e ∈ [0, 1]`.
 * If `from` and `to` are both ordered (`low ≤ v ≤ high`), every intermediate triplet is ordered too, so the
 * counter is always inside the range shown next to it, and the bracket grows out of `v` instead of the
 * counter running outside a range that is already final.
 */
export function lerpRange(from: LossRange, to: LossRange, e: number): LossRange {
  const k = Math.min(1, Math.max(0, e));
  return {
    low: from.low + (to.low - from.low) * k,
    v: from.v + (to.v - from.v) * k,
    high: from.high + (to.high - from.high) * k,
  };
}

/**
 * Animated `low / v / high`. A new `replayKey` replays from zero over `replayMs` (the loss wave); a new
 * target with the same key tweens from the figures on screen. Reduced motion shows the target at once.
 */
export function useAnimatedRange(
  target: LossRange,
  replayKey: string,
  replayMs: number,
): { value: LossRange; settled: boolean } {
  const reduce = useReducedMotion() ?? false;
  const [shown, setShown] = useState<LossRange>(reduce ? target : ZERO);
  const [settled, setSettled] = useState(reduce);
  const current = useRef<LossRange>(reduce ? target : ZERO);
  const lastKey = useRef<string | null>(null);
  const { low, v, high } = target;

  useEffect(() => {
    const to = { low, v, high };
    const replay = lastKey.current !== replayKey;
    lastKey.current = replayKey;
    if (reduce || typeof requestAnimationFrame === "undefined") {
      current.current = to;
      setShown(to);
      setSettled(true);
      return;
    }
    const from = replay ? ZERO : current.current;
    const duration = replay ? replayMs : COUNTER_MS;
    const ease = replay ? easeInOut : easeOut;
    const start = performance.now();
    let raf = 0;
    setSettled(false);
    const frame = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      const next = t >= 1 ? to : lerpRange(from, to, ease(t));
      current.current = next;
      setShown(next);
      if (t < 1) raf = requestAnimationFrame(frame);
      else setSettled(true);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [low, v, high, replayKey, replayMs, reduce]);

  return { value: shown, settled };
}
