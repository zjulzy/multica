import { useEffect, useRef, type PointerEvent, type RefObject } from "react";

type Props = { target: RefObject<HTMLElement | null>; variable: string; label: string; value: number; min: number; max: number; unit: "px" | "%"; onCommit: (value: number) => void };

/** Update only a CSS variable during pointer movement; commit React state once. */
export function P4ResizeHandle({ target, variable, label, value, min, max, unit, onCommit }: Props) {
  const gesture = useRef<{ pointer: number; x: number; start: number; value: number; width: number } | null>(null);
  useEffect(() => () => { if (gesture.current) document.body.classList.remove("p4-column-resizing"); }, []);
  const apply = (next: number) => {
    const bounded = Math.max(min, Math.min(max, next));
    target.current?.style.setProperty(variable, `${bounded}${unit}`);
    return bounded;
  };
  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !target.current) return;
    event.preventDefault();
    const width = target.current.getBoundingClientRect().width;
    if (unit === "%" && width <= 0) return;
    gesture.current = { pointer: event.pointerId, x: event.clientX, start: value, value, width };
    event.currentTarget.setPointerCapture(event.pointerId);
    document.body.classList.add("p4-column-resizing");
  };
  const finish = (event: PointerEvent<HTMLDivElement>) => {
    if (gesture.current?.pointer !== event.pointerId) return;
    const next = gesture.current.value;
    gesture.current = null;
    document.body.classList.remove("p4-column-resizing");
    onCommit(next);
  };
  return <div role="separator" aria-orientation="vertical" aria-label={label} aria-valuenow={Math.round(value)} aria-valuemin={min} aria-valuemax={max} tabIndex={0} className="p4-resize-handle" onPointerDown={onPointerDown} onPointerMove={(event) => {
    const current = gesture.current;
    if (!current || current.pointer !== event.pointerId) return;
    const delta = event.clientX - current.x;
    current.value = apply(current.start + (unit === "%" ? delta * 100 / current.width : delta));
  }} onPointerUp={finish} onPointerCancel={finish} onLostPointerCapture={finish} onKeyDown={(event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    onCommit(apply(value + (event.key === "ArrowRight" ? 1 : -1) * (unit === "%" ? 2 : 10)));
  }} />;
}
