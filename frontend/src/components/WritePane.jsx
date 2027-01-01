import { useCallback, useEffect, useRef } from "react";

import { drawSegment, drawStroke, newStrokeId, strokesAt } from "../lib/ink";
import { pointFromEvent, samplesOf, toLocalPoint } from "../lib/pointerEvents";

const ERASER_RADIUS = 9; // CSS px
const MIN_STEP = 0.4; // ignore samples closer than this to the previous one

/**
 * The original sheet: graph paper with a canvas on top.
 *
 * Ink lives in the `strokes` prop and is redrawn from it, so it survives
 * resizes and rotation, and erasing really removes strokes instead of
 * painting over them. Coordinates are CSS pixels; the canvas backing store
 * is scaled by devicePixelRatio so lines stay crisp on an iPad.
 */
export default function WritePane({ strokes, tool, color, width, onStroke, onErase }) {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const strokesRef = useRef(strokes);
  const active = useRef(null); // the gesture in progress: { pointerId, stroke? , eraserAt? }
  const penSeen = useRef(false);

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, canvas.width / dpr, canvas.height / dpr);
    for (const stroke of strokesRef.current) drawStroke(ctx, stroke);
    const gesture = active.current;
    if (gesture?.stroke) drawStroke(ctx, gesture.stroke);
    if (gesture?.eraserAt) {
      ctx.lineWidth = 1;
      ctx.strokeStyle = "#8C3B2E";
      ctx.beginPath();
      ctx.arc(gesture.eraserAt.x, gesture.eraserAt.y, ERASER_RADIUS, 0, 2 * Math.PI);
      ctx.stroke();
    }
  }, []);

  useEffect(() => {
    strokesRef.current = strokes;
    redraw();
  }, [strokes, redraw]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    const resize = () => {
      const dpr = window.devicePixelRatio || 1;
      const { width: w, height: h } = container.getBoundingClientRect();
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      redraw();
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    return () => observer.disconnect();
  }, [redraw]);

  const eraseAt = (event) => {
    const canvas = canvasRef.current;
    const at = toLocalPoint(event, canvas);
    active.current.eraserAt = at;
    const hit = strokesAt(strokesRef.current, at.x, at.y, ERASER_RADIUS);
    if (hit.length > 0) {
      const doomed = new Set(hit);
      strokesRef.current = strokesRef.current.filter((stroke) => !doomed.has(stroke.id));
      onErase(hit);
    }
    redraw();
  };

  const onPointerDown = (event) => {
    if (event.pointerType === "pen") penSeen.current = true;
    // Once a Pencil has been used, fingers and palms resting on the screen don't draw.
    if (event.pointerType === "touch" && penSeen.current) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (active.current) return; // one gesture at a time
    const canvas = canvasRef.current;
    canvas.setPointerCapture(event.pointerId);
    event.preventDefault();

    if (tool === "eraser") {
      active.current = { pointerId: event.pointerId };
      eraseAt(event);
      return;
    }
    const startedAt = performance.now();
    const stroke = { id: newStrokeId(), tool, color, width, points: [pointFromEvent(event, canvas, startedAt)] };
    active.current = { pointerId: event.pointerId, stroke, startedAt };
    redraw();
  };

  const onPointerMove = (event) => {
    const gesture = active.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    event.preventDefault();
    const canvas = canvasRef.current;
    if (!gesture.stroke) {
      eraseAt(event);
      return;
    }
    const ctx = canvas.getContext("2d");
    const { points } = gesture.stroke;
    for (const sample of samplesOf(event)) {
      const point = pointFromEvent(sample, canvas, gesture.startedAt);
      const last = points[points.length - 1];
      if (Math.hypot(point.x - last.x, point.y - last.y) < MIN_STEP) continue;
      points.push(point);
      drawSegment(ctx, gesture.stroke, last, point);
    }
  };

  const finish = (event, keep) => {
    const gesture = active.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    active.current = null;
    try {
      canvasRef.current.releasePointerCapture(event.pointerId);
    } catch {
      /* already released */
    }
    if (gesture.stroke && keep) {
      // Show it straight away; the parent's state update follows.
      strokesRef.current = [...strokesRef.current, gesture.stroke];
      onStroke(gesture.stroke);
    }
    redraw();
  };

  return (
    <section ref={containerRef} className="write-pane" aria-label="Writing area">
      <canvas
        ref={canvasRef}
        className={`write-canvas ${tool === "eraser" ? "is-erasing" : ""}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => finish(event, true)}
        onPointerCancel={(event) => finish(event, false)}
      />
      {strokes.length === 0 && (
        <p className="write-hint">Write here. One expression per line, with a little space between lines.</p>
      )}
    </section>
  );
}
