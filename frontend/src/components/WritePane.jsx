import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { drawSegment, drawStroke, newStrokeId, pageSize, strokesAt } from "../lib/ink";
import { pointFromEvent, samplesOf, toPagePoint } from "../lib/pointerEvents";

const ERASER_RADIUS = 9; // CSS px
const MIN_STEP = 0.4; // page units: ignore samples closer than this to the previous one
const SECOND_FINGER_MS = 250; // later than this, a second touch is a palm, not the start of a two-finger scroll
const PALM_MS = 500; // a touch this soon after the Pencil is the hand holding it
const PULL = 60; // CSS px: how far past the end of the page a finger has to pull...
const PULL_HOLD_MS = 400; // ...and how long it has to stay there, to turn the page on release
const PEN_KEY = "jupiter-pen-seen";

/**
 * The original sheet: a page of graph paper with a canvas on top, as wide as
 * the pane and scrolled up and down.
 *
 * Ink lives in the `strokes` prop and is redrawn from it, so it survives
 * resizes and rotation, and erasing really removes strokes instead of
 * painting over them. Coordinates are page units; the canvas backing store
 * has the screen's own pixels so lines stay crisp on an iPad.
 *
 * The page scrolls itself: letting the browser do it would let the browser
 * take over a pen stroke too. Once a Pencil has been used, one finger
 * scrolls. Before that one finger draws and two scroll. Pulling past the end
 * of the page, holding and letting go turns it: `pullUp` and `pullDown` are
 * { label, onTurn } or null.
 */
export default function WritePane({ strokes, tool, color, width, onStroke, onErase, ready, pullUp, pullDown }) {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const strokesRef = useRef(strokes);
  const active = useRef(null); // the gesture in progress: { pointerId, stroke? , eraserAt? }
  const scroll = useRef(null); // the finger moving the page: { pointerId, y, top, speed, at }; top can lie past the ends
  const holdTimer = useRef(0);
  const [pulled, setPulled] = useState(null); // { side: 1 below the page or -1 above it, held }
  const penSeen = useRef(localStorage.getItem(PEN_KEY) !== null);
  const penAt = useRef(-Infinity); // when the Pencil last touched
  const [paneWidth, setPaneWidth] = useState(0);
  const shown = useRef({ width: 0, height: 0 });
  // Only ever grows: shrinking when older, outlying ink is erased would move other ink under the eraser.
  const size = useMemo(() => {
    const { width: w, height: h } = pageSize(strokes);
    shown.current = { width: Math.max(w, shown.current.width), height: Math.max(h, shown.current.height) };
    return shown.current;
  }, [strokes]);
  const { width: pageWidth, height: pageHeight } = size;
  const unit = paneWidth / pageWidth; // CSS pixels per page unit

  const redraw = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    const pixels = canvas.width / pageWidth;
    ctx.setTransform(pixels, 0, 0, pixels, 0, 0);
    ctx.clearRect(0, 0, pageWidth, pageHeight);
    for (const stroke of strokesRef.current) drawStroke(ctx, stroke);
    const gesture = active.current;
    if (gesture?.stroke) drawStroke(ctx, gesture.stroke);
    if (gesture?.eraserAt) {
      ctx.lineWidth = 1;
      ctx.strokeStyle = "#8C3B2E";
      ctx.beginPath();
      ctx.arc(gesture.eraserAt.x, gesture.eraserAt.y, ERASER_RADIUS / unit, 0, 2 * Math.PI);
      ctx.stroke();
    }
  }, [pageWidth, pageHeight, unit]);

  useEffect(() => {
    strokesRef.current = strokes;
    redraw();
  }, [strokes, redraw]);

  useEffect(() => {
    const container = containerRef.current;
    const measure = () => setPaneWidth(container.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => {
      observer.disconnect();
      scroll.current = null; // stop gliding
      clearTimeout(holdTimer.current);
      if (active.current?.stroke) onStroke(active.current.stroke); // the page was turned in the middle of it
    };
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(pageWidth * unit * dpr);
    canvas.height = Math.round(pageHeight * unit * dpr);
    redraw();
  }, [pageWidth, pageHeight, unit, redraw]);

  const eraseAt = (event) => {
    const canvas = canvasRef.current;
    const at = toPagePoint(event, canvas, size);
    active.current.eraserAt = at;
    const hit = strokesAt(strokesRef.current, at.x, at.y, ERASER_RADIUS / unit);
    if (hit.length > 0) {
      const doomed = new Set(hit);
      strokesRef.current = strokesRef.current.filter((stroke) => !doomed.has(stroke.id));
      onErase(hit);
    }
    redraw();
  };

  /** Keep the page moving after a flick, slowing down. */
  const glide = (from) => {
    const step = (now) => {
      if (scroll.current !== from) return; // touched again
      from.top += from.speed * (now - from.at);
      from.speed *= 0.997 ** (now - from.at);
      from.at = now;
      containerRef.current.scrollTop = from.top;
      if (Math.abs(from.speed) > 0.02) requestAnimationFrame(step);
      else scroll.current = null;
    };
    requestAnimationFrame(step);
  };

  const turnFor = (side) => (side > 0 ? pullUp : pullDown);

  /** Called with how far the finger is past the end of the page: below it (> 0) or above it (< 0). */
  const pull = (distance) => {
    const side = Math.abs(distance) >= PULL && turnFor(Math.sign(distance)) ? Math.sign(distance) : 0;
    if (side === (pulled?.side ?? 0)) return;
    clearTimeout(holdTimer.current);
    setPulled(side ? { side, held: false } : null);
    if (side) holdTimer.current = setTimeout(() => setPulled({ side, held: true }), PULL_HOLD_MS);
  };

  const endPull = () => {
    clearTimeout(holdTimer.current);
    setPulled(null);
  };

  const onPointerDown = (event) => {
    if (event.pointerType === "pen") {
      penSeen.current = true;
      try {
        localStorage.setItem(PEN_KEY, "1");
      } catch {
        /* storage is full of unsent ink: the Pencil is remembered until a reload */
      }
      penAt.current = performance.now();
      scroll.current = null; // that touch was the palm
      if (!active.current?.pen) active.current = null; // and so was that one, on the Pencil's first use
      endPull();
    }
    if (event.pointerType === "touch") {
      if (active.current?.pen || performance.now() - penAt.current < PALM_MS) return;
      if (active.current?.startedAt < performance.now() - SECOND_FINGER_MS) return;
      if (penSeen.current || active.current) {
        active.current = null; // a second finger: the first one wasn't drawing
        redraw();
        scroll.current = { pointerId: event.pointerId, y: event.clientY, top: containerRef.current.scrollTop, speed: 0, at: performance.now() };
        return;
      }
      if (scroll.current && scroll.current.pointerId !== null) return;
      scroll.current = null; // stop gliding and write
    }
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (active.current) return; // one gesture at a time
    const canvas = canvasRef.current;
    canvas.setPointerCapture(event.pointerId);
    event.preventDefault();

    const pen = event.pointerType === "pen";
    if (tool === "eraser") {
      active.current = { pointerId: event.pointerId, pen };
      eraseAt(event);
      return;
    }
    const startedAt = performance.now();
    const stroke = { id: newStrokeId(), tool, color, width, points: [pointFromEvent(event, canvas, size, startedAt)] };
    active.current = { pointerId: event.pointerId, pen, stroke, startedAt };
    redraw();
  };

  const onPointerMove = (event) => {
    const finger = scroll.current;
    if (finger?.pointerId === event.pointerId) {
      const { scrollHeight, clientHeight } = containerRef.current;
      const top = finger.top + finger.y - event.clientY;
      pull(top - Math.min(Math.max(top, 0), scrollHeight - clientHeight));
      const now = performance.now();
      const speed = (top - finger.top) / Math.max(now - finger.at, 1);
      scroll.current = { ...finger, y: event.clientY, top, at: now, speed: 0.6 * finger.speed + 0.4 * speed };
      containerRef.current.scrollTop = top;
      return;
    }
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
      const point = pointFromEvent(sample, canvas, size, gesture.startedAt);
      const last = points[points.length - 1];
      if (Math.hypot(point.x - last.x, point.y - last.y) < MIN_STEP) continue;
      points.push(point);
      drawSegment(ctx, gesture.stroke, last, point);
    }
  };

  const finish = (event, keep) => {
    const finger = scroll.current;
    if (finger?.pointerId === event.pointerId) {
      endPull();
      if (pulled?.held && keep) {
        scroll.current = null;
        turnFor(pulled.side).onTurn();
        return;
      }
      const held = performance.now() - finger.at > 80; // stopped before letting go
      scroll.current = { ...finger, pointerId: null, speed: held ? 0 : finger.speed, at: performance.now() };
      glide(scroll.current);
      return;
    }
    if (event.pointerType === "pen") penAt.current = performance.now();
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
    <section className="write-pane" aria-label="Writing area">
      <div ref={containerRef} className="scroller">
        <div className="page" style={{ height: pageHeight * unit, "--unit": `${unit}px` }}>
          <canvas
            ref={canvasRef}
            className={`write-canvas ${tool === "eraser" ? "is-erasing" : ""}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={(event) => finish(event, true)}
            onPointerCancel={(event) => finish(event, event.pointerType === "pen")}
          />
          {ready && strokes.length === 0 && (
            <p className="write-hint">Write here. One expression per line, with a little space between lines.</p>
          )}
        </div>
      </div>
      {pulled && (
        <p className={`pull ${pulled.side > 0 ? "is-below" : "is-above"} ${pulled.held ? "is-held" : ""}`} role="status">
          {pulled.held ? "Let go" : "Hold"} {turnFor(pulled.side).label}
        </p>
      )}
    </section>
  );
}
