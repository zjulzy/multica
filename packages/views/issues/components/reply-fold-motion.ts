import { prefersReducedMotion } from "@multica/core/appearance";
import { UI_EASE_IN_CSS, UI_EASE_OUT_CSS, UI_MOTION_DURATION } from "@multica/ui/lib/motion";


function motionAllowed(element: HTMLElement) {
  return document.documentElement.dataset.interfaceMotion === "on"
    && !prefersReducedMotion()
    && typeof element.animate === "function";
}

export function fadeReplyIn(element: HTMLElement) {
  if (!motionAllowed(element)) return;
  const height = element.getBoundingClientRect().height;
  const oldOverflow = element.style.overflow;
  element.style.overflow = "clip";
  element.style.height = "0px";
  requestAnimationFrame(() => {
    if (!element.isConnected || !motionAllowed(element)) { element.style.height = ""; element.style.overflow = oldOverflow; return; }
    const animation = element.animate([{ height: "0px" }, { height: `${height}px` }], { duration: UI_MOTION_DURATION.standard * 1000, easing: UI_EASE_OUT_CSS, fill: "forwards" });
    animation.finished.then(() => { element.style.height = ""; element.style.overflow = oldOverflow; animation.cancel(); }, () => { element.style.height = ""; element.style.overflow = oldOverflow; });
  });
}

/** Returns a cancellation function; cancellation never commits the change. */
export function fadeReplyOut(element: HTMLElement, commit: () => void): () => void {
  if (!motionAllowed(element)) {
    commit();
    return () => {};
  }
  let active = true;
  let animation: Animation | undefined;
  const oldOverflow = element.style.overflow;
  const frame = requestAnimationFrame(() => {
    if (!active) return;
    if (!motionAllowed(element)) { active = false; commit(); return; }
    const height = element.getBoundingClientRect().height;
    element.style.overflow = "clip";
    animation = element.animate([{ height: `${height}px` }, { height: "0px" }], { duration: UI_MOTION_DURATION.fast * 1000, easing: UI_EASE_IN_CSS, fill: "forwards" });
    animation.finished.then(() => {
      if (active) { active = false; commit(); }
    }, () => { if (active) { active = false; commit(); } });
  });
  return () => { active = false; cancelAnimationFrame(frame); animation?.cancel(); element.style.overflow = oldOverflow; };
}
