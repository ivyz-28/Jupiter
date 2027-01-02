/** Selecting ink with a loop, and keeping it on the page while it moves. Page units, like lib/ink.js. */
import { boundingBox, overlap, strokeBox } from "./ink.js";

const STEP = 4; // long straight pieces are checked this often

/** Is the point inside the loop (closed from its last point to its first)? Parts it goes round twice are inside too. */
export function insideLoop(loop, x, y) {
  let turns = 0;
  for (let i = 0; i < loop.length; i += 1) {
    const a = loop[i];
    const b = loop[(i + 1) % loop.length];
    if ((a.y <= y) === (b.y <= y)) continue;
    if (a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x) > x) turns += b.y > a.y ? 1 : -1;
  }
  return turns !== 0;
}

/** Ids of the strokes with at least half of their length inside the loop. */
export function strokesInside(strokes, loop) {
  const reach = boundingBox([{ points: loop }]);
  return strokes.filter((stroke) => {
    if (!overlap(strokeBox(stroke), reach)) return false;
    const { points } = stroke;
    let inside = 0;
    let total = 0;
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1];
      const b = points[i];
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      const parts = Math.ceil(length / STEP);
      for (let k = 0; k < parts; k += 1) {
        const t = (k + 0.5) / parts;
        if (insideLoop(loop, a.x + t * (b.x - a.x), a.y + t * (b.y - a.y))) inside += length / parts;
      }
      total += length;
    }
    return total === 0 ? insideLoop(loop, points[0].x, points[0].y) : inside >= total / 2;
  }).map((stroke) => stroke.id);
}

/** How far a box of ink really goes when it is pulled this far: not off the page. */
export function keepOnPage(box, dx, dy, { width, height }) {
  const limit = (d, low, high, end) => {
    const within = Math.min(Math.max(d, Math.min(-low, 0)), Math.max(end - high, 0));
    return Math.round(within * 100) / 100;
  };
  return { dx: limit(dx, box.x0, box.x1, width), dy: limit(dy, box.y0, box.y1, height) };
}
