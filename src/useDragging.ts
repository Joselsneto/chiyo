import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import type { Point } from "./floorPlan";

/** The pointer has to move this far, in pixels, for a click to become a drag. */
const DRAG_FROM = 5;

export interface Drag {
  kind: "machine" | "belt";
  agentId: string;
  /** Where it was picked up, and where it is now, on the floor. */
  from: Point;
  to: Point;
}

/** A press that does not move stays a click. Esc puts back what is being dragged. */
export function useDragging(pointOf: (event: PointerEvent) => Point, onDrop: (drag: Drag) => void) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const pressed = useRef<{ x: number; y: number; from: Point } | null>(null);
  const wasDragged = useRef(false);

  const cancel = () => {
    pressed.current = null;
    setDrag(null);
  };

  const isDragging = drag !== null;
  useEffect(() => {
    if (!isDragging) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      cancel();
    };
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [isDragging]);

  const handlers = (kind: Drag["kind"], agentId: string) => ({
    onPointerDown(event: PointerEvent) {
      wasDragged.current = false;
      if (event.button !== 0) return;
      // The first movement can already be outside of it.
      event.currentTarget.setPointerCapture(event.pointerId);
      pressed.current = { x: event.clientX, y: event.clientY, from: pointOf(event) };
    },
    onPointerMove(event: PointerEvent) {
      const start = pressed.current;
      if (!start || event.buttons === 0) return;
      if (!wasDragged.current) {
        if (Math.hypot(event.clientX - start.x, event.clientY - start.y) < DRAG_FROM) return;
        wasDragged.current = true;
      }
      setDrag({ kind, agentId, from: start.from, to: pointOf(event) });
    },
    onPointerUp(event: PointerEvent) {
      const start = pressed.current;
      // Not what is on the screen, because a fast movement can end before it updates.
      if (start && wasDragged.current) {
        onDrop({ kind, agentId, from: start.from, to: pointOf(event) });
      }
      cancel();
    },
    onPointerCancel: cancel,
    // The click that ends a drag is not a click on what was dragged.
    onClickCapture(event: MouseEvent) {
      if (!wasDragged.current) return;
      wasDragged.current = false;
      event.stopPropagation();
    },
  });

  return { drag, handlers };
}
