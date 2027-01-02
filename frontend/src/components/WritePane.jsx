import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";

import {
  around, boundingBox, drawStroke, newStrokeId, overlap, pageSize, strokeBox, strokesAlong, tipPath,
} from "../lib/ink";
import { keepOnPage, strokesInside } from "../lib/lasso";
import { pointFromEvent, samplesOf, toPagePoint } from "../lib/pointerEvents";
import { snapShape } from "../lib/shapes";
import { gripOf, startWithin } from "../lib/zoom";

const ERASER_RADIUS = 9; // CSS px
const MIN_STEP = 0.4; // page units: ignore samples closer than this to the previous one
const SECOND_FINGER_MS = 250; // later than this, a second touch is a palm, not the start of a two-finger scroll
const PALM_MS = 500; // a touch this soon after the Pencil is the hand holding it
const PEN_LOST_MS = 5000; // a Pencil this quiet may have been lifted, though the browser never said so
const FINGER_SLOP = 8; // CSS px: a hand that rests moves less than this, a finger that scrolls more
const DRAG_SLOP = 3; // CSS px: selected ink stays where it is when it is only tapped
const PINCH_SLOP = 24; // CSS px: two fingers that scroll don't keep exactly the same distance
const TAP_MS = 300;
const MAX_ZOOM = 4; // 1 is a page as wide as the pane
const WHEEL_REST_MS = 150; // a wheel doesn't say when it is done zooming
const MAX_PIXELS = 16.7e6; // Safari shows nothing at all on a larger canvas
const PULL = 80; // CSS px: how far past the end of the page a finger has to pull...
const PULL_HOLD_MS = 400; // ...and how long it has to stay there, to turn the page on release
const PAGE_GAP = 16; // CSS px between two pages while one slides out and the next one in
const PEN_KEY = "jupiter-pen-seen";

let leaving = null; // the page a pull has just turned: { side, ghost, top, left, at }, for the next one to slide in after
let keptZoom = 1; // the next page opens at the same zoom

/** Move an element, or not at all for those who asked their device for less motion. */
function slide(element, frames, duration) {
  const calm = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  return element.animate(frames.map((y) => ({ transform: `translateY(${y}px)` })),
    { duration: calm ? 0 : duration, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
}

/**
 * The original sheet: a page of graph paper with a canvas on top, as wide as
 * the pane unless it is zoomed, and scrolled.
 *
 * Ink lives in the `strokes` prop and is redrawn from it, so it survives
 * resizes and rotation, and erasing really removes strokes instead of
 * painting over them. Coordinates are page units; the canvas backing store
 * has the screen's own pixels so lines stay crisp on an iPad. Only the boxes
 * around ink that came or went are drawn again. What changes with every move
 * of the pen (the tip of the line, the loop, the selection) is an SVG on top.
 *
 * The page scrolls and zooms itself: letting the browser do it would let the
 * browser take over a pen stroke too. Once a Pencil has been used, one finger
 * scrolls, unless `fingerDraws`. Before that one finger draws and two scroll.
 * Two fingers also zoom. Pulling past the end of the page, holding and letting
 * go turns it: `pullUp` and `pullDown` are { label, icon, onTurn } or null.
 *
 * Erased ink is reported once, when the eraser is lifted. `onMove(ids, dx, dy)`
 * returns the ids that the moved ink has from then on.
 */
export default function WritePane({
  strokes, tool, color, width, onStroke, onErase, onMove, hint, fingerDraws = false, pullUp, pullDown,
}) {
  const containerRef = useRef(null);
  const canvasRef = useRef(null);
  const pageRef = useRef(null);
  const tipRef = useRef(null); // the end of the line that is being written
  const loopRef = useRef(null);
  const ringRef = useRef(null); // the eraser
  const boxRef = useRef(null); // around the selected ink
  const deleteRef = useRef(null);
  const strokesRef = useRef(strokes);
  const painted = useRef([]); // the strokes on the canvas
  const pixels = useRef(0); // canvas pixels per page unit
  const corner = useRef({ x: 0, y: 0 }); // the top left of the pane, in page units
  const placed = useRef({}); // how far the page could be scrolled for it
  // The gesture in progress: { pointerId, touch, pen, contact, startedAt, place, spot } and one of
  // { stroke, rough } writing, { hidden, at } erasing, { loop, path } selecting, { drag, hidden } moving ink.
  // `hidden` are ids of ink that the page doesn't show for now.
  const active = useRef(null);
  // The fingers moving the page: { fingers, start, since, x, y, left, top, speedX, speedY, at, moving, pinch, alone }.
  // `top` can lie past the ends. Without fingers it is gliding.
  const scroll = useRef(null);
  const view = useRef(null); // while zooming: { zoom, x, y } shown, by stretching the page { from: { zoom, x, y } }
  const zoomTimer = useRef(0);
  const latest = useRef({}); // for listeners that outlive a render
  const holdTimer = useRef(0);
  const pull = useRef(null); // { side: 1 below the page or -1 above it, far, held }
  const [pulled, setPulled] = useState(null); // the same, as shown
  const penSeen = useRef(localStorage.getItem(PEN_KEY) !== null);
  const penAt = useRef(-Infinity); // when the Pencil last touched or moved
  const [paneWidth, setPaneWidth] = useState(0);
  const [paneHeight, setPaneHeight] = useState(0);
  const [wantedZoom, setWantedZoom] = useState(keptZoom);
  const [selected, setSelected] = useState([]); // ids
  const shown = useRef({ width: 0, height: 0 });
  // Only ever grows: shrinking when older, outlying ink is erased would move other ink under the eraser.
  const size = useMemo(() => {
    const { width: w, height: h } = pageSize(strokes);
    shown.current = { width: Math.max(w, shown.current.width), height: Math.max(h, shown.current.height) };
    return shown.current;
  }, [strokes]);
  const { width: pageWidth, height: pageHeight } = size;
  const fit = paneWidth / pageWidth;
  const minZoom = Math.min(1, paneHeight / (pageHeight * fit) || 1); // the whole page
  const zoom = Math.min(Math.max(wantedZoom, minZoom), MAX_ZOOM);
  const unit = fit * zoom; // CSS pixels per page unit

  const chosen = useMemo(() => {
    const ids = new Set(selected);
    return ids.size ? strokes.filter((stroke) => ids.has(stroke.id)) : [];
  }, [strokes, selected]);
  const chosenBox = useMemo(() => (chosen.length ? around(chosen.map(strokeBox)) : null), [chosen]);
  useEffect(() => { // ink that is gone doesn't come back selected
    if (chosen.length !== selected.length) setSelected(chosen.map((stroke) => stroke.id));
  }, [chosen, selected]);
  useEffect(() => setSelected([]), [tool]);

  /** The ink to show: all but what the eraser has touched or the lasso is moving. */
  const visible = () => {
    const hidden = active.current?.hidden;
    return hidden?.size ? strokesRef.current.filter((stroke) => !hidden.has(stroke.id)) : strokesRef.current;
  };

  const drawInside = (box) => {
    const ctx = canvasRef.current.getContext("2d");
    const scale = pixels.current;
    const [x, y] = [Math.floor(box.x0 * scale), Math.floor(box.y0 * scale)];
    const [w, h] = [Math.ceil(box.x1 * scale) - x, Math.ceil(box.y1 * scale) - y];
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.beginPath();
    ctx.rect(x, y, w, h); // whole pixels, or the edge would show
    ctx.clip();
    ctx.clearRect(x, y, w, h);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    for (const stroke of painted.current) if (overlap(strokeBox(stroke), box)) drawStroke(ctx, stroke);
    const writing = active.current?.stroke;
    if (writing) drawStroke(ctx, writing, 1, writing.points.length - 1);
    ctx.restore();
  };

  /** Bring the canvas up to date, also in this box if there is one. */
  const repaint = (box) => {
    const was = painted.current;
    const now = visible();
    painted.current = now;
    const [before, after] = [was, now].map((list) => new Set(list.map((stroke) => stroke.id)));
    const boxes = [...was.filter(({ id }) => !after.has(id)), ...now.filter(({ id }) => !before.has(id))].map(strokeBox);
    if (box) boxes.push(box);
    if (boxes.length && pixels.current) drawInside(around(boxes));
  };

  useLayoutEffect(() => {
    strokesRef.current = strokes;
    repaint();
  }, [strokes]);

  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    const dpr = window.devicePixelRatio || 1;
    // shortcut: ink gets softer above about 2x zoom on an iPad, draw only the visible part when that bothers
    const scale = unit * Math.min(dpr, Math.sqrt(MAX_PIXELS / (pageWidth * unit * pageHeight * unit)));
    canvas.width = Math.round(pageWidth * scale);
    canvas.height = Math.round(pageHeight * scale);
    pixels.current = canvas.width / pageWidth;
    canvas.getContext("2d").setTransform(pixels.current, 0, 0, pixels.current, 0, 0);
    painted.current = visible();
    if (pixels.current) drawInside({ x0: 0, y0: 0, x1: pageWidth, y1: pageHeight });
    // Turning the iPad keeps the place on the page, and turning it back finds it again.
    const container = containerRef.current;
    container.scrollTop = corner.current.y * unit;
    container.scrollLeft = corner.current.x * unit;
    placed.current = { top: container.scrollTop, left: container.scrollLeft };
  }, [pageWidth, pageHeight, unit]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    const measure = () => {
      setPaneWidth(container.clientWidth);
      setPaneHeight(container.clientHeight);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => {
      observer.disconnect();
      scroll.current = null; // stop gliding
      clearTimeout(holdTimer.current);
      clearTimeout(zoomTimer.current);
      latest.current.endGesture(!active.current?.drag); // the page was turned in the middle of it
      canvas.width = 0; // Safari is slow to free a canvas, and has room for few large ones
    };
  }, []);

  // React's own touch listeners can't stop the browser, and Safari on the iPad needs stopping: on the canvas it
  // takes quick Pencil strokes for Scribble or a double tap, and drops them or selects the text nearby.
  useEffect(() => {
    const container = containerRef.current;
    const stop = (event) => event.preventDefault();
    const onTouch = (event) => {
      const pencil = [...event.changedTouches].find((touch) => touch.touchType === "stylus"); // only Safari says so
      const gesture = active.current;
      if (gesture?.pen && pencil && event.type === "touchstart") gesture.contact ??= pencil.identifier;
      else if (gesture?.contact !== undefined && performance.now() - penAt.current > PEN_LOST_MS
        && ![...event.touches].some((touch) => touch.identifier === gesture.contact)) {
        latest.current.endGesture(true); // the browser has forgotten the Pencil: it was lifted
      }
      // Elsewhere, a touch while the Pencil writes is the hand: no button press, selection or scrolling.
      if (event.type === "touchstart" && !pencil && !container.contains(event.target) && isWriting()) event.preventDefault();
    };
    const gone = new AbortController();
    const options = { passive: false, signal: gone.signal };
    container.addEventListener("touchstart", stop, options);
    container.addEventListener("touchmove", stop, options);
    container.addEventListener("wheel", (event) => latest.current.onWheel(event), options);
    for (const type of ["touchstart", "touchend", "touchcancel"]) {
      document.addEventListener(type, onTouch, { ...options, capture: true });
    }
    return () => gone.abort();
  }, []);

  useEffect(() => {
    if (chosen.length === 0) return undefined;
    const onKey = (event) => {
      if (active.current || event.target.closest("input, textarea, select, [contenteditable]")) return;
      if (event.key === "Escape") setSelected([]);
      else if (event.key === "Delete" || event.key === "Backspace") deleteChosen();
      else return;
      event.preventDefault();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  });

  // Turned to by a pull: slide in right behind the page that leaves.
  useLayoutEffect(() => {
    if (paneWidth === 0 || !leaving) return;
    const { side, ghost, top, left, at } = leaving;
    leaving = null;
    if (performance.now() - at > 1000) return;
    const container = containerRef.current;
    container.scrollLeft = left;
    if (side < 0) container.scrollTop = container.scrollHeight; // back to the end of the page before
    container.parentElement.append(ghost);
    const distance = side > 0 ? top + ghost.offsetHeight + PAGE_GAP : top - PAGE_GAP - container.clientHeight;
    slide(ghost, [top, top - distance], 450);
    const arrival = slide(pageRef.current, [distance, 0], 450);
    arrival.onfinish = () => {
      ghost.querySelector("canvas").width = 0;
      ghost.remove();
    };
    arrival.oncancel = arrival.onfinish;
  }, [paneWidth]);

  /** Is the Pencil on the page, or was it a moment ago? Then a touch is the hand holding it. */
  const isWriting = () => {
    const quiet = performance.now() - penAt.current;
    const { pen, contact } = active.current ?? {};
    return pen ? contact !== undefined || quiet < PEN_LOST_MS : quiet < PALM_MS;
  };

  const eraseTo = (event) => {
    const gesture = active.current;
    const before = gesture.hidden.size;
    for (const sample of samplesOf(event)) {
      const at = toPagePoint(sample, canvasRef.current, size);
      for (const id of strokesAlong(visible(), gesture.at ?? at, at, ERASER_RADIUS / unit)) gesture.hidden.add(id);
      gesture.at = at;
    }
    if (gesture.hidden.size > before) repaint();
    ringRef.current.setAttribute("cx", gesture.at.x);
    ringRef.current.setAttribute("cy", gesture.at.y);
    ringRef.current.setAttribute("r", ERASER_RADIUS / unit);
  };

  const loopTo = (event) => {
    const gesture = active.current;
    for (const sample of samplesOf(event)) {
      const at = toPagePoint(sample, gesture.place, size);
      gesture.path += `${gesture.loop.length ? "L" : "M"}${at.x.toFixed(1)} ${at.y.toFixed(1)}`;
      gesture.loop.push(at);
    }
    loopRef.current.setAttribute("d", gesture.path);
  };

  /** Take the selected ink off the page, onto a canvas of its own that moves with the pointer. */
  const pickUp = (gesture) => {
    gesture.hidden = new Set(gesture.drag.ids);
    repaint();
    const { x0, y0, x1, y1 } = chosenBox;
    const canvas = document.createElement("canvas");
    const scale = pixels.current;
    canvas.width = Math.ceil((x1 - x0) * scale);
    canvas.height = Math.ceil((y1 - y0) * scale);
    canvas.className = "picked-up";
    Object.assign(canvas.style, {
      left: `${x0 * unit}px`, top: `${y0 * unit}px`,
      width: `${(canvas.width / scale) * unit}px`, height: `${(canvas.height / scale) * unit}px`,
    });
    const ctx = canvas.getContext("2d");
    ctx.setTransform(scale, 0, 0, scale, -x0 * scale, -y0 * scale);
    for (const stroke of chosen) drawStroke(ctx, stroke);
    pageRef.current.append(canvas);
    gesture.drag.canvas = canvas;
  };

  const dragTo = (event) => {
    const gesture = active.current;
    const { drag } = gesture;
    const at = toPagePoint(event, gesture.place, size);
    const [dx, dy] = [at.x - drag.from.x, at.y - drag.from.y];
    if (!drag.canvas) {
      if (!chosenBox || Math.hypot(dx, dy) * unit < (gesture.touch ? FINGER_SLOP : DRAG_SLOP)) return; // or another device has just erased it
      pickUp(gesture);
    }
    Object.assign(drag, keepOnPage(drag.box, dx, dy, size));
    drag.canvas.style.transform = `translate(${drag.dx * unit}px, ${drag.dy * unit}px)`;
    boxRef.current?.setAttribute("transform", `translate(${drag.dx} ${drag.dy})`);
    placeDelete();
  };

  const deleteChosen = () => {
    onErase(chosen.map((stroke) => stroke.id));
    setSelected([]);
  };

  /** Keep the Delete button by the selection, and in sight. */
  const placeDelete = () => {
    const button = deleteRef.current;
    if (!button) return;
    const { clientWidth, clientHeight } = containerRef.current;
    const pane = containerRef.current.getBoundingClientRect();
    const box = boxRef.current.getBoundingClientRect();
    const [left, right] = [box.left - pane.left, box.right - pane.left];
    const [top, bottom] = [box.top - pane.top, box.bottom - pane.top];
    const [w, h] = [button.offsetWidth, button.offsetHeight];
    const within = (at, room) => Math.max(Math.min(at, room - 4), 4);
    button.style.left = `${within(right - w, clientWidth - w)}px`;
    button.style.top = `${within(bottom + 8 + h < clientHeight ? bottom + 8 : top - 8 - h, clientHeight - h)}px`;
    button.style.visibility = right < 0 || bottom < 0 || left > clientWidth || top > clientHeight ? "hidden" : "";
  };
  useLayoutEffect(placeDelete);

  /**
   * Zoom so that what is at `from` comes to be at `to` (in the window). Until
   * `settle` the page is only stretched: drawing it again takes too long.
   */
  const zoomTo = (wanted, from, to) => {
    const container = containerRef.current;
    const pane = container.getBoundingClientRect();
    if (!view.current) {
      const page = pageRef.current.getBoundingClientRect();
      const start = { zoom, x: page.left - pane.left, y: page.top - pane.top };
      view.current = { ...start, from: start };
      container.classList.add("is-zooming");
    }
    const now = view.current;
    const next = Math.min(Math.max(wanted, minZoom), MAX_ZOOM);
    const place = (start, before, after) => after - (before - start) * (next / now.zoom);
    const x = place(now.x, from.x - pane.left, to.x - pane.left);
    const y = place(now.y, from.y - pane.top, to.y - pane.top);
    now.zoom = next;
    now.x = startWithin(x, pageWidth * fit * next, container.clientWidth, 0.5);
    now.y = startWithin(y, pageHeight * fit * next, container.clientHeight);
    pageRef.current.style.transform = `translate(${now.x - now.from.x}px, ${now.y - now.from.y}px) scale(${next / now.from.zoom})`;
    placeDelete();
  };

  /** Draw the page at the zoom that it is stretched to. */
  const settle = () => {
    clearTimeout(zoomTimer.current);
    if (!view.current) return;
    const container = containerRef.current;
    const { zoom: next, x, y } = view.current;
    view.current = null;
    keptZoom = Math.abs(next - 1) < 0.03 ? 1 : next;
    flushSync(() => setWantedZoom(keptZoom));
    container.classList.remove("is-zooming");
    pageRef.current.style.transform = "";
    container.scrollLeft = -x;
    container.scrollTop = -y;
    corner.current = { x: container.scrollLeft / (fit * keptZoom), y: container.scrollTop / (fit * keptZoom) };
    placeDelete();
  };

  const onScroll = () => {
    placeDelete();
    const { clientWidth, clientHeight, scrollLeft, scrollTop } = containerRef.current;
    if (clientWidth !== paneWidth || clientHeight !== paneHeight) return; // the browser did it, as the pane changed size
    if (scrollTop === placed.current.top && scrollLeft === placed.current.left) return;
    placed.current = {};
    corner.current = { x: scrollLeft / unit, y: scrollTop / unit };
  };

  const resetZoom = () => {
    const pane = containerRef.current.getBoundingClientRect();
    const middle = { x: pane.left + pane.width / 2, y: pane.top + pane.height / 2 };
    zoomTo(1, middle, middle);
    settle();
  };

  const onWheel = (event) => {
    if (event.ctrlKey || view.current || active.current) event.preventDefault(); // it would zoom all of Jupiter, or bend the line
    if (!event.ctrlKey || active.current || scroll.current?.fingers.length) return;
    scroll.current = null; // stop gliding
    const at = { x: event.clientX, y: event.clientY };
    const turn = Math.min(Math.max(event.deltaY, -25), 25); // a trackpad turns by 1 or 2, a wheel by 100
    zoomTo((view.current?.zoom ?? zoom) * Math.exp(-turn / 100), at, at);
    clearTimeout(zoomTimer.current);
    zoomTimer.current = setTimeout(settle, WHEEL_REST_MS);
  };

  /** Keep the page moving after a flick, slowing down. */
  const glide = (from) => {
    const step = (now) => {
      if (scroll.current !== from) return; // touched again
      const time = now - from.at;
      from.top += from.speedY * time;
      from.left = withinSides(from.left + from.speedX * time);
      from.speedX *= 0.998 ** time;
      from.speedY *= 0.998 ** time;
      from.at = now;
      containerRef.current.scrollTop = from.top;
      containerRef.current.scrollLeft = from.left;
      const past = pastEnd(from.top);
      if (past !== 0) { // bounce
        scroll.current = null;
        const reach = -Math.sign(past) * Math.min(Math.abs(from.speedY) * 30, 40);
        if (Math.abs(reach) > 2) slide(pageRef.current, [0, reach, 0], 450);
      } else if (Math.hypot(from.speedX, from.speedY) > 0.02) requestAnimationFrame(step);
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

  const withinSides = (left) => {
    const { scrollWidth, clientWidth } = containerRef.current;
    return Math.min(Math.max(left, 0), scrollWidth - clientWidth);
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
    const [from, to] = [page.getBoundingClientRect(), pane.getBoundingClientRect()];
    Object.assign(ghost.style, {
      position: "absolute", top: 0, left: `${from.left - to.left}px`, transform: "", pointerEvents: "none",
      width: `${page.offsetWidth}px`, height: `${page.offsetHeight}px`,
    });
    leaving = { side, ghost, top: from.top - to.top, left: containerRef.current.scrollLeft, at: performance.now() };
    turnFor(side).onTurn();
  };

  /** Put the finished stroke on the page. */
  const keepStroke = (stroke, rough) => {
    const clean = rough && snapShape(stroke.points);
    if (clean) {
      const within = (value, end) => Math.min(Math.max(value, 0), end); // ink beyond its edge would stretch the page
      const points = clean.map((p) => ({ ...p, x: within(p.x, pageWidth), y: within(p.y, pageHeight) }));
      const snapped = { ...stroke, points };
      strokesRef.current = [...strokesRef.current, snapped];
      repaint(strokeBox(stroke)); // the rough one goes
      onStroke(snapped);
      return;
    }
    // Show it straight away; the parent's state update follows.
    drawStroke(canvasRef.current.getContext("2d"), stroke, Math.max(stroke.points.length - 1, 1));
    strokesRef.current = [...strokesRef.current, stroke];
    painted.current = [...painted.current, stroke];
    onStroke(stroke);
  };

  /** The gesture is over. If it isn't kept, nothing has happened. */
  const endGesture = (keep) => {
    const gesture = active.current;
    if (!gesture) return;
    const { stroke, rough, loop, drag, hidden } = gesture;
    const left = visible();
    active.current = null;
    tipRef.current.removeAttribute("d");
    loopRef.current.removeAttribute("d");
    ringRef.current.setAttribute("r", 0);
    if (stroke) {
      if (keep) keepStroke(stroke, rough);
      else repaint(strokeBox(stroke));
    } else if (loop) {
      if (keep) setSelected(strokesInside(strokesRef.current, loop));
    } else if (drag) {
      if (keep && (drag.dx || drag.dy)) flushSync(() => setSelected(onMove(drag.ids, drag.dx, drag.dy)));
      repaint(); // has the moved ink on it before the picked up ink goes
      drag.canvas?.remove();
      boxRef.current?.removeAttribute("transform");
      placeDelete();
    } else if (keep) {
      strokesRef.current = left;
      if (hidden.size) onErase([...hidden]);
    } else repaint();
  };
  latest.current = { endGesture, onWheel };

  const startScroll = (fingers) => {
    const grip = gripOf(fingers);
    const { scrollLeft: left, scrollTop: top } = containerRef.current;
    const now = performance.now();
    scroll.current = {
      fingers, start: grip, since: now, x: grip.x, y: grip.y, left, top, speedX: 0, speedY: 0, at: now,
      moving: false, pinch: null, alone: fingers.length === 1,
    };
  };

  /** Is this on the lassoed ink, or close enough to drag it? */
  const onChosen = (event) => {
    if (tool !== "lasso" || !chosenBox) return false;
    const at = toPagePoint(event, canvasRef.current, size);
    const edge = PINCH_SLOP / 2 / unit;
    return overlap(chosenBox, { x0: at.x - edge, y0: at.y - edge, x1: at.x + edge, y1: at.y + edge });
  };

  const onPointerDown = (event) => {
    document.activeElement?.blur(); // touching the page doesn't: finishes typing a name, and saves it
    const finger = event.pointerType === "touch" && { id: event.pointerId, x: event.clientX, y: event.clientY };
    const unfinished = active.current;
    // Its end never came. A palm doesn't prove that: a Pencil can be held still for as long as it likes.
    if (unfinished?.pen ? !finger : unfinished?.touch && finger && event.isPrimary) endGesture(true);
    if (finger && scroll.current?.pinch && !event.isPrimary) return; // a third finger
    settle(); // zooming with a wheel, or a pinch that turns out to be a palm
    if (event.pointerType === "pen") {
      penSeen.current = true;
      try {
        localStorage.setItem(PEN_KEY, "1");
      } catch {
        /* storage is full of unsent ink: the Pencil is remembered until a reload */
      }
      penAt.current = performance.now();
      scroll.current = null; // that touch was the palm
      endGesture(false); // and so was that one, on the Pencil's first use
      endPull();
    }
    pageRef.current.getAnimations().forEach((animation) => animation.cancel()); // ink needs a page that stands still
    const canvas = canvasRef.current;
    if (finger) {
      if (active.current?.pen || isWriting()) return;
      const first = active.current;
      const scrolling = scroll.current?.fingers.length ? scroll.current : null;
      if (first) {
        if (!first.touch) return;
        const together = first.startedAt >= performance.now() - SECOND_FINGER_MS;
        if (!together && (!first.drag || first.drag.canvas)) return;
        endGesture(false); // a second finger: the first one wasn't drawing
        if (together) {
          startScroll([{ id: first.pointerId, ...first.spot }, finger]);
          return;
        } // what rested on the selection may be a palm
      }
      if (scrolling && !event.isPrimary) {
        if (pull.current) return; // the page waits for the finger that pulls it
        const [resting, second] = scrolling.fingers;
        const together = performance.now() - (scrolling.moving ? scrolling.at : scrolling.since) < SECOND_FINGER_MS;
        if (together && second) return; // a third finger
        if (together || !onChosen(event)) {
          startScroll(together ? [resting, finger] : [finger]); // what rested may be a palm
          return;
        }
      }
      if ((penSeen.current && !fingerDraws && !onChosen(event)) || event.target !== canvas) {
        startScroll([finger]);
        return;
      }
      scroll.current = null; // stop gliding and write
    }
    if (event.pointerType === "mouse" && event.button !== 0) return;
    if (active.current) return; // one gesture at a time
    if (event.target !== canvas) { // beside the page, or on the scrollbar
      const { left } = containerRef.current.getBoundingClientRect();
      if (event.clientX < left + containerRef.current.clientWidth) setSelected([]);
      return;
    }
    event.preventDefault();
    try {
      canvas.setPointerCapture(event.pointerId);
    } catch {
      /* it has been lifted already: still a dot */
    }

    const startedAt = performance.now();
    const rect = canvas.getBoundingClientRect();
    // A notice that appears meanwhile moves the page, which would bend the stroke.
    const place = { getBoundingClientRect: () => rect };
    const pen = event.pointerType === "pen";
    const gesture = { pointerId: event.pointerId, touch: Boolean(finger), pen, startedAt, place, spot: finger };
    active.current = gesture;
    if (tool === "eraser") {
      gesture.hidden = new Set();
      eraseTo(event);
    } else if (tool === "lasso") {
      if (onChosen(event)) {
        gesture.drag = { from: toPagePoint(event, place, size), ids: chosen.map((stroke) => stroke.id), box: boundingBox(chosen), dx: 0, dy: 0 };
      } else {
        Object.assign(gesture, { loop: [], path: "" });
        loopTo(event);
      }
    } else {
      gesture.rough = tool === "shape";
      const kind = tool === "pen" ? "pen" : "sketch"; // a shape is never read as maths
      const points = [pointFromEvent(event, place, size, startedAt)];
      gesture.stroke = { id: newStrokeId(), tool: kind, color, width, points };
      tipRef.current.setAttribute("d", tipPath(gesture.stroke));
      tipRef.current.setAttribute("fill", color);
    }
  };

  /** The page follows the fingers. */
  const follow = (hand) => {
    const { x, y, spread } = gripOf(hand.fingers);
    if (hand.fingers.length > 1 && !hand.pinch) {
      const change = Math.abs(spread - hand.start.spread);
      if (change > PINCH_SLOP && change > Math.hypot(x - hand.start.x, y - hand.start.y) && !pull.current?.far) {
        pullTo(0);
        Object.assign(hand, { pinch: { spread, zoom }, x, y });
      }
    }
    if (hand.pinch) {
      zoomTo((hand.pinch.zoom * spread) / hand.pinch.spread, hand, { x, y });
      Object.assign(hand, { x, y });
      return;
    }
    const now = performance.now();
    if (!hand.moving) {
      if (Math.hypot(x - hand.x, y - hand.y) >= FINGER_SLOP) Object.assign(hand, { moving: true, x, y, at: now });
      return;
    }
    const top = hand.top + hand.y - y;
    const left = withinSides(hand.left + hand.x - x);
    pullTo(pastEnd(top));
    const time = Math.max(now - hand.at, 1);
    hand.speedX = 0.6 * hand.speedX + (0.4 * (left - hand.left)) / time;
    hand.speedY = 0.6 * hand.speedY + (0.4 * (top - hand.top)) / time;
    Object.assign(hand, { x, y, left, top, at: now });
    containerRef.current.scrollTop = top;
    containerRef.current.scrollLeft = left;
  };

  const onPointerMove = (event) => {
    const hand = scroll.current;
    const finger = hand?.fingers.find(({ id }) => id === event.pointerId);
    if (finger) {
      Object.assign(finger, { x: event.clientX, y: event.clientY });
      if (hand.fingers.length === 1) follow(hand);
      else if (!hand.due) { // two fingers report one after the other: in between they seem to pinch
        hand.due = true;
        requestAnimationFrame(() => {
          hand.due = false;
          if (scroll.current === hand) follow(hand);
        });
      }
      return;
    }
    const gesture = active.current;
    if (gesture && !gesture.touch && event.pointerType !== "touch" && event.buttons === 0 && event.pressure === 0) {
      endGesture(true); // it hovers over the page: it was lifted
      return;
    }
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    event.preventDefault();
    if (gesture.pen) penAt.current = performance.now();
    if (gesture.touch) gesture.spot = { x: event.clientX, y: event.clientY };
    if (gesture.loop) loopTo(event);
    else if (gesture.drag) dragTo(event);
    else if (!gesture.stroke) eraseTo(event);
    else {
      const { points } = gesture.stroke;
      const before = points.length;
      for (const sample of samplesOf(event)) {
        const point = pointFromEvent(sample, gesture.place, size, gesture.startedAt);
        const last = points[points.length - 1];
        if (Math.hypot(point.x - last.x, point.y - last.y) >= MIN_STEP) points.push(point);
      }
      if (points.length === before) return;
      // Only what is new: redrawing the page takes time the Pencil doesn't have.
      drawStroke(canvasRef.current.getContext("2d"), gesture.stroke, Math.max(before - 1, 1), points.length - 1);
      tipRef.current.setAttribute("d", tipPath(gesture.stroke));
    }
  };

  const finish = (event, keep) => {
    const hand = scroll.current;
    if (hand?.fingers.some(({ id }) => id === event.pointerId)) {
      const others = hand.fingers.filter(({ id }) => id !== event.pointerId);
      if (hand.pinch) settle();
      if (others.length) { // it goes on with the other finger
        if (hand.pinch) {
          startScroll(others);
          scroll.current.alone = false;
        } else Object.assign(hand, { fingers: others, x: others[0].x, y: others[0].y });
        return;
      }
      scroll.current = null;
      const { current: turn } = pull;
      if (turn?.held && keep) {
        turnPage(turn.side);
        return;
      }
      endPull();
      if (pastEnd(hand.top) !== 0) return;
      const now = performance.now();
      if (!hand.moving) {
        if (keep && hand.alone && now - hand.since < TAP_MS) setSelected([]);
        return;
      }
      const held = now - hand.at > 80; // stopped before letting go
      scroll.current = { ...hand, fingers: [], at: now, ...(held && { speedX: 0, speedY: 0 }) };
      glide(scroll.current);
      return;
    }
    if (event.pointerType === "pen") penAt.current = performance.now();
    const gesture = active.current;
    if (!gesture || gesture.pointerId !== event.pointerId) return;
    const erasing = gesture.hidden && !gesture.drag;
    endGesture(keep || Boolean(erasing)); // what was erased is gone, also when a touch is cancelled
    try {
      canvasRef.current.releasePointerCapture(event.pointerId);
    } catch {
      /* already released */
    }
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
      <div
        ref={containerRef}
        className="scroller"
        style={{ overflowX: zoom > 1 ? "auto" : "hidden" }} // rounding can make a page that fits a little too wide
        onScroll={onScroll}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={(event) => finish(event, true)}
        onPointerCancel={(event) => finish(event, event.pointerType === "pen")}
      >
        <div className="page-box" style={{ width: `${zoom * 100}%`, height: pageHeight * unit }}>
          <div ref={pageRef} className="page" style={{ "--unit": `${unit}px` }}>
            <canvas ref={canvasRef} className={`write-canvas ${tool === "eraser" ? "is-erasing" : ""}`} />
            <svg className="over-ink" viewBox={`0 0 ${pageWidth} ${pageHeight}`} preserveAspectRatio="none" aria-hidden="true">
              <path ref={tipRef} />
              <path ref={loopRef} className="dashed" />
              <circle ref={ringRef} className="eraser-ring" />
              {chosenBox && (
                <rect ref={boxRef} className="dashed" x={chosenBox.x0} y={chosenBox.y0}
                  width={chosenBox.x1 - chosenBox.x0} height={chosenBox.y1 - chosenBox.y0} />
              )}
            </svg>
            {hint && strokes.length === 0 && <p className="write-hint">{hint}</p>}
          </div>
        </div>
      </div>
      {zoom !== 1 && (
        <button type="button" className="over-page zoom-reset" aria-label="Reset zoom" title="Reset zoom" onClick={resetZoom}>100%</button>
      )}
      {chosenBox && <button ref={deleteRef} type="button" className="over-page" onClick={deleteChosen}>Delete</button>}
    </section>
  );
}
