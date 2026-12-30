import { useCallback, useEffect, useRef, useState } from "react";

/** Allow late-loaded timeline content a short period to settle after a jump. */
export const JUMP_FOLLOW_MS = 2000;
const CORRECTION_INTERVAL_MS = 120;

export function useJumpToLatest(scrollContainerEl: HTMLElement | null) {
  const cancelJumpRef = useRef<(() => void) | null>(null);
  useEffect(() => () => cancelJumpRef.current?.(), [scrollContainerEl]);

  const jump = useCallback(() => {
    const el = scrollContainerEl;
    if (!el) return;
    cancelJumpRef.current?.();
    let stopped = false;
    let correction: ReturnType<typeof setTimeout> | undefined;

    let observer: ResizeObserver | undefined;
    const inputs = ["wheel", "touchstart", "pointerdown"] as const;
    const doc = el.ownerDocument;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      if (correction !== undefined) clearTimeout(correction);
      clearTimeout(deadline);
      observer?.disconnect();
      for (const type of inputs) el.removeEventListener(type, stop);
      doc.removeEventListener("keydown", stop, true);
      if (cancelJumpRef.current === stop) cancelJumpRef.current = null;
    };
    const toBottom = () => {
      if (!el.isConnected) { stop(); return; }
      const target = Math.max(0, el.scrollHeight - el.clientHeight);
      if (Math.abs(el.scrollTop - target) > 1) el.scrollTop = target;
    };
    for (const type of inputs) el.addEventListener(type, stop, { passive: true });
    doc.addEventListener("keydown", stop, { capture: true, passive: true });
    cancelJumpRef.current = stop;
    const deadline = setTimeout(stop, JUMP_FOLLOW_MS);
    toBottom();
    if (stopped) return;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(() => {
        if (correction !== undefined || stopped) return;
        correction = setTimeout(() => { correction = undefined; toBottom(); }, CORRECTION_INTERVAL_MS);
      });
      observer.observe(el);
      for (const child of Array.from(el.children)) observer.observe(child);
    }
  }, [scrollContainerEl]);

  const jumpToTop = useCallback(() => {
    cancelJumpRef.current?.();
    if (scrollContainerEl) scrollContainerEl.scrollTop = 0;
  }, [scrollContainerEl]);

  const cancel = useCallback(() => cancelJumpRef.current?.(), []);
  return { visible: !!scrollContainerEl, jump, jumpToTop, cancel };
}

/**
 * A mounted last row can still be several screens below the reader. Observe
 * the end of both list layouts without sampling scroll or comment geometry.
 */
export function useTimelineTailAway(container: HTMLElement | null, end: HTMLElement | null) {
  const [away, setAway] = useState(false);
  useEffect(() => {
    if (!container || !end || typeof IntersectionObserver === "undefined") {
      setAway(false);
      return;
    }
    let observer: IntersectionObserver | undefined;
    let margin = -1;
    const observe = () => {
      const screen = container.clientHeight;
      if (margin === screen) return;
      margin = screen;
      observer?.disconnect();
      observer = new IntersectionObserver((entries, source) => {
        const entry = entries.at(-1);
        if (!entry || source !== observer) return;
        setAway(!entry.isIntersecting && entry.boundingClientRect.top >= (entry.rootBounds?.bottom ?? 0));
      }, { root: container, rootMargin: `0px 0px ${screen}px 0px` });
      observer.observe(end);
    };
    observe();
    const resize = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(observe);
    resize?.observe(container);
    return () => {
      resize?.disconnect();
      observer?.disconnect();
      observer = undefined;
    };
  }, [container, end]);
  return away;
}
