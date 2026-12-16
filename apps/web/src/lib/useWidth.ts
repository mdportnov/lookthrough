import { useCallback, useEffect, useRef, useState } from "react";

/** Width of an element that may mount later than its parent (callback ref + ResizeObserver). */
export function useWidth<T extends HTMLElement>(): [(el: T | null) => void, number] {
  const [w, setW] = useState(0);
  const ro = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: T | null) => {
    ro.current?.disconnect();
    ro.current = null;
    if (!el) return;
    setW(Math.floor(el.getBoundingClientRect().width));
    const obs = new ResizeObserver(([e]) => setW(Math.floor(e?.contentRect.width ?? 0)));
    obs.observe(el);
    ro.current = obs;
  }, []);
  useEffect(() => () => ro.current?.disconnect(), []);
  return [ref, w];
}
