import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";

import { drawSegment, drawStroke, newStrokeId, pageSize, strokesAt } from "../lib/ink";
import { pointFromEvent, samplesOf, toPagePoint } from "../lib/pointerEvents";

const ERASER_RADIUS = 9; // CSS px
const MIN_STEP = 0.4; // page units: ignore samples closer than this to the previous one
const SECOND_FINGER_MS = 250; // later than this, a second touch is a palm, not the start of a two-finger scroll
const PALM_MS = 500; // a touch this soon after the Pencil is the hand holding it
const PEN_LOST_MS = 5000; // a Pencil this quiet has been lifted, though the browser never said so
const FINGER_SLOP = 8; // CSS px: a hand that rests moves less than this, a finger that scrolls more
const PULL = 80; // CSS px: how far past the end of the page a finger has to pull...
const PULL_HOLD_MS = 400; // ...and how long it has to stay there, to turn the page on release
const PAGE_GAP = 16; // CSS px between two pages while one slides out and the next one in
const PEN_KEY = "jupiter-pen-seen";

let leaving = null; // the page a pull has just turned: { side, ghost, top, at }, for the next one to slide in after

/** Move an element, or not at all for those who asked their device for less motion. */
function slide(element, frames, duration) {
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return element.animate(frames.map((y) => ({ transform: `translateY(${y}px)` })),
    { duration: calm ? 0 : duration, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
}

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
 * { label, icon, onTurn } or null.
 */
export default function WritePane({ strokes, tool, color, width, onStroke, onErase, ready, pullUp, pullDown }) {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const pageRef = useRef(null);
  const strokesRef = useRef(strokes);
  const active = useRef(null); // the gesture in progress: { pointerId, pen, stroke?, startedAt?, place?, eraserAt? }
  const scroll = useRef(null); // the finger moving the page: { pointerId, y, top, speed, at, moving }; top can lie past the ends
  const holdTimer = useRef(0);
  const pull = useRef(null); // { side: 1 below the page or -1 above it, far, held }
  const [pulled, setPulled] = useState(null); // the same, as shown
  const penSeen = useRef(localStorage.getItem(PEN_KEY) !== null);
  const penAt = useRef(-Infinity); // when the Pencil last touched or moved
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

  useLayoutEffect(() => {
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

  // React's own touch listeners can't stop the browser, and Safari on the iPad needs stopping: on the canvas it
  // takes quick Pencil strokes for Scribble or a double tap, and drops them or selects the text nearby.
  useEffect(() => {
    const canvas = canvasRef.current;
    const stop = (event) => event.preventDefault();
    // Elsewhere, a touch while the Pencil writes is the hand: no button press, selection or scrolling.
    const stopPalm = (event) => {
      const pencil = [...event.changedTouches].some((touch) => touch.touchType === "stylus");
      if (!pencil && event.target !== canvas && isWriting()) event.preventDefault();
    };
    canvas.addEventListener("touchstart", stop, { passive: false });
    canvas.addEventListener("touchmove", stop, { passive: false });
    document.addEventListener("touchstart", stopPalm, { passive: false, capture: true });
    return () => document.removeEventListener("touchstart", stopPalm, { capture: true });
  }, []);

  // Turned to by a pull: slide in right behind the page that leaves.
  useLayoutEffect(() => {
    if (paneWidth === 0 || !leaving) return;
    const { side, ghost, top, at } = leaving;
    leaving = null;
    if (performance.now() - at > 1000) return;
    const container = containerRef.current;
    if (side < 0) container.scrollTop = container.scrollHeight; // back to the end of the page before
    container.parentElement.append(ghost);
    const distance = side > 0 ? top + ghost.offsetHeight + PAGE_GAP : top - PAGE_GAP - container.clientHeight;
    slide(ghost, [top, top - distance], 450);
    const arrival = slide(pageRef.current, [distance, 0], 450);
    arrival.onfinish = () => ghost.remove();
    arrival.oncancel = arrival.onfinish;
  }, [paneWidth]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.round(pageWidth * unit * dpr);
    canvas.height = Math.round(pageHeight * unit * dpr);
    redraw();
  }, [pageWidth, pageHeight, unit, redraw]);

  const isWriting = () => performance.now() - penAt.current < (active.current?.pen ? PEN_LOST_MS : PALM_MS);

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
      from.speed *= 0.998 ** (now - from.at);
      from.at = now;
      containerRef.current.scrollTop = from.top;
      const past = pastEnd(from.top);
      if (past !== 0) { // bounce
        scroll.current = null;
        const reach = -Math.sign(past) * Math.min(Math.abs(from.speed) * 30, 40);
        if (Math.abs(reach) > 2) slide(pageRef.current, [0, reach, 0], 450);
      } else if (Math.abs(from.speed) > 0.02) requestAnimationFrame(step);
      else scroll.current = null;
    };
    requestAnimationFrame(step);
  };

  const turnFor = (side) => (side > 0 ? pullUp : pullDown);

  const showPull = (next) => {
    pull.current = next;
    setPulled(next);
  };

  /** How far this scroll position is past the end of the page: below it (> 0) or above it (< 0). */
  const pastEnd = (top) => {
    const { scrollHeight, clientHeight } = containerRef.current;
    return top - Math.min(Math.max(top, 0), scrollHeight - clientHeight);
  };

  /** The page follows a finger past its end, ever more slowly, and uncovers what letting go will do. */
  const pullTo = (past) => {
    const room = containerRef.current.clientHeight;
    const shift = Math.sign(past) * room * (1 - 1 / ((Math.abs(past) * 0.55) / room + 1));
    pageRef.current.style.transform = past ? `translateY(${-shift}px)` : "";
    containerRef.current.parentElement.style.setProperty("--gap", `${Math.abs(shift)}px`);
    const side = turnFor(Math.sign(past)) ? Math.sign(past) : 0;
    const far = Math.abs(past) >= PULL;
    if (side === (pull.current?.side ?? 0) && far === (pull.current?.far ?? false)) return;
    clearTimeout(holdTimer.current);
    showPull(side ? { side, far, held: false } : null);
    if (side && far) holdTimer.current = setTimeout(() => showPull({ side, far, held: true }), PULL_HOLD_MS);
  };

  /** Let go of a pulled page: it springs back. */
  const endPull = () => {
    clearTimeout(holdTimer.current);
    pull.current = null;
    const page = pageRef.current;
    if (page.style.transform === "") return;
    const back = page.animate([{ transform: page.style.transform }, { transform: "none" }],
      { duration: 350, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
    page.style.transform = "";
    back.onfinish = () => { if (!pull.current) setPulled(null); }; // covered by the page until then
    back.oncancel = back.onfinish;
  };

  const turnPage = (side) => {
    const page = pageRef.current;
    const pane = containerRef.current.parentElement;
    const ghost = page.cloneNode(true); // canvases are cloned blank
    ghost.querySelector("canvas").getContext("2d").drawImage(canvasRef.current, 0, 0);
    Object.assign(ghost.style, { position: "absolute", top: 0, left: 0, width: `${paneWidth}px`, height: `${page.offsetHeight}px`, transform: "", pointerEvents: "none" });
    leaving = { side, ghost, top: page.getBoundingClientRect().top - pane.getBoundingClientRect().top, at: performance.now() };
    turnFor(side).onTurn();
  };

  /** Put the finished stroke on the page. */
  const keepStroke = (stroke) => {
    // Show it straight away; the parent's state update follows.
    strokesRef.current = [...strokesRef.current, stroke];
    onStroke(stroke);
  };

  const onPointerDown = (event) => {
    document.activeElement?.blur(); // touching the page doesn't: finishes typing a name, and saves it
    const unfinished = active.current;
    if (unfinished?.pen && (event.pointerType === "pen" || !isWriting())) { // its end never came
      active.current = null;
      if (unfinished.stroke) keepStroke(unfinished.stroke);
    }
    if (event.pointerType === "pen") {
      penSeen.current = true;
      try {
        localStorage.setItem(PEN_KEY, "1");
      } catch {
        /* storage is full of unsent ink: the Pencil is remembered until a reload */
      }
      penAt.current = performance.now();
      scroll.current = null; // that touch was the palm
      active.current = null; // and so was that one, on the Pencil's first use
      endPull();
    }
    pageRef.current.getAnimations().forEach((animation) => animation.cancel()); // ink needs a page that stands still
    if (event.pointerType === "touch") {
      if (isWriting()) return;
      if (active.current?.startedAt < performance.now() - SECOND_FINGER_MS) return;
      if (penSeen.current || active.current) {
        active.current = null; // a second finger: the first one wasn't drawing
        redraw();
        scroll.current = { pointerId: event.pointerId, y: event.clientY, top: containerRef.current.scrollTop, speed: 0, at: performance.now(), moving: false };
        return;
      }
      if (scroll.current && scroll.current.pointerId !== null) return;
      scroll.current = null; // stop gliding and write
    }
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (active.current) return; // one gesture at a time
    const canvas = canvasRef.current;
    event.preventDefault();
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      /* it has been lifted already: still a dot */
    }

    const pen = event.pointerType === "pen";
    if (tool === "eraser") {
      active.current = { pointerId: event.pointerId, pen };
      eraseAt(event);
      return;
    }
    const startedAt = performance.now();
    const rect = canvas.getBoundingClientRect();
    const place = { getBoundingClientRect: () => rect }; // a notice that appears meanwhile moves the page, which would bend the stroke
    const stroke = { id: newStrokeId(), tool, color, width, points: [pointFromEvent(event, place, size, startedAt)] };
    active.current = { pointerId: event.pointerId, pen, stroke, startedAt, place };
    drawStroke(canvas.getContext("2d"), stroke); // not the whole page: that takes time the Pencil doesn't have
  };

  const onPointerMove = (event) => {
    const finger = scroll.current;
    if (finger?.pointerId === event.pointerId) {
      if (!finger.moving) {
        if (Math.abs(event.clientY - finger.y) >= FINGER_SLOP) Object.assign(finger, { moving: true, y: event.clientY, at: performance.now() });
        return;
      }
      const top = finger.top + finger.y - event.clientY;
      pullTo(pastEnd(top));
      const now = performance.now();
      const speed = (top - finger.top) / Math.max(now - finger.at, 1);
      scroll.current = { ...finger, y: event.clientY, top, at: now, speed: 0.6 * finger.speed + 0.4 * speed };
      containerRef.current.scrollTop = top;
      return;
    }
    const gesture = active.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    event.preventDefault();
    if (gesture.pen) penAt.current = performance.now();
    const canvas = canvasRef.current;
    if (!gesture.stroke) {
      eraseAt(event);
      return;
    }
    const ctx = canvas.getContext("2d");
    const { points } = gesture.stroke;
    for (const sample of samplesOf(event)) {
      const point = pointFromEvent(sample, gesture.place, size, gesture.startedAt);
      const last = points[points.length - 1];
      if (Math.hypot(point.x - last.x, point.y - last.y) < MIN_STEP) continue;
      points.push(point);
      drawSegment(ctx, gesture.stroke, last, point);
    }
  };

  const finish = (event, keep) => {
    const finger = scroll.current;
    if (finger?.pointerId === event.pointerId) {
      const { current: turn } = pull;
      if (turn?.held && keep) {
        scroll.current = null;
        turnPage(turn.side);
        return;
      }
      endPull();
      if (pastEnd(finger.top) !== 0) {
        scroll.current = null;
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
    if (gesture.stroke && keep) keepStroke(gesture.stroke);
    else redraw();
  };

  return (
    <section className="write-pane" aria-label="Writing area">
      {pulled && (
        <p className={`pull ${pulled.side > 0 ? "is-below" : "is-above"} ${pulled.far ? "is-far" : ""} ${pulled.held ? "is-held" : ""}`} role="status">
          <svg viewBox="0 0 32 32" aria-hidden="true">
            <circle cx="16" cy="16" r="14" />
            <circle className="pull-ring" cx="16" cy="16" r="14" pathLength="1" style={{ transitionDuration: `${PULL_HOLD_MS}ms` }} />
            <text x="16" y="21">{turnFor(pulled.side)?.icon}</text>
          </svg>
          {pulled.held ? "Let go" : pulled.far ? "Hold" : "Pull"} {turnFor(pulled.side)?.label}
        </p>
      )}
      <div ref={containerRef} className="scroller">
        <div className="page-box" style={{ height: pageHeight * unit }}>
          <div ref={pageRef} className="page" style={{ "--unit": `${unit}px` }}>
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
      </div>
    </section>
  );
}
