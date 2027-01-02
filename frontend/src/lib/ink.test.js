import assert from "node:assert/strict";
import { test } from "node:test";

import {
  around, boundingBox, drawStroke, newStrokeId, overlap, pageSize, segmentWidth, strokeBox, strokeIsNear, strokePath,
  strokesAlong, tipPath,
} from "./ink.js";

const stroke = (id, points, width = 2) => ({ id, width, color: "#000000", points: points.map(([x, y]) => ({ x, y, pressure: 0.5 })) });

test("a mouse (pressure 0.5) draws at the nominal pen width", () => {
  assert.equal(segmentWidth(2.5, 0.5), 2.5);
  assert.ok(segmentWidth(2.5, 1) > segmentWidth(2.5, 0.1));
  assert.equal(segmentWidth(2, 7), 3); // pressure is clamped
});

test("the eraser hits a stroke anywhere along it, not only at its points", () => {
  const line = stroke("a", [[0, 0], [100, 0]]);
  assert.ok(strokeIsNear(line, 50, 5, 6));
  assert.ok(!strokeIsNear(line, 50, 20, 6));
  assert.ok(!strokeIsNear(line, 120, 0, 6)); // past the end
});

test("the eraser hits single dots", () => {
  assert.ok(strokeIsNear(stroke("dot", [[10, 10]]), 12, 12, 4));
  assert.ok(!strokeIsNear(stroke("dot", [[10, 10]]), 30, 30, 4));
});

test("the eraser takes every stroke on its way and nothing else", () => {
  const strokes = [stroke("a", [[0, 0], [100, 0]]), stroke("b", [[50, -20], [50, 20]]), stroke("c", [[0, 80], [100, 80]]), stroke("dot", [[300, 51]])];
  const at = (x, y) => ({ x, y });
  assert.deepEqual(strokesAlong(strokes, at(50, 2), at(50, 2), 5), ["a", "b"]);
  assert.deepEqual(strokesAlong(strokes, at(50, 40), at(50, 40), 5), []);
  assert.deepEqual(strokesAlong(strokes, at(20, -300), at(20, 300), 5), ["a", "c"]); // one quick sample to the next
  assert.deepEqual(strokesAlong(strokes, at(0, 50), at(700, 50), 5), ["dot"]);
});

test("boxes: with the thickness of the line, around several, overlapping", () => {
  const a = stroke("a", [[10, 20], [30, 5]]);
  assert.deepEqual(strokeBox(a), { x0: 8, y0: 3, x1: 32, y1: 22 });
  assert.equal(strokeBox(a), strokeBox(a)); // worked out once
  const b = strokeBox(stroke("b", [[100, 100]]));
  assert.deepEqual(around([strokeBox(a), b]), { x0: 8, y0: 3, x1: 102, y1: 102 });
  assert.ok(overlap(strokeBox(a), around([strokeBox(a), b])));
  assert.ok(!overlap(strokeBox(a), b));
});

/** The curves drawn on a canvas: [where it starts, control point, where it ends, width]. */
function curvesOf(draw) {
  const curves = [];
  let at;
  const ctx = {
    beginPath() {}, stroke() {}, arc(...args) { curves.push(["dot", ...args]); }, fill() {},
    moveTo(x, y) { at = [x, y]; },
    quadraticCurveTo(cx, cy, x, y) { curves.push([at, [cx, cy], [x, y], ctx.lineWidth]); at = [x, y]; },
  };
  draw(ctx);
  return curves;
}
const wavy = { ...stroke("w", []), points: Array.from({ length: 30 }, (_, i) => ({ x: i * 5, y: 20 * Math.sin(i / 2), pressure: 0.5 + 0.4 * Math.sin(i / 3) })) };

test("a stroke is drawn as curves that join, its width following the pressure without steps", () => {
  const curves = curvesOf((ctx) => drawStroke(ctx, wavy));
  assert.deepEqual(curves[0][0], [0, 0]);
  const last = wavy.points.at(-1);
  assert.deepEqual(curves.at(-1)[2], [last.x, last.y]);
  for (let i = 1; i < curves.length; i += 1) {
    assert.ok(Math.hypot(curves[i][0][0] - curves[i - 1][2][0], curves[i][0][1] - curves[i - 1][2][1]) < 1e-9);
    assert.ok(Math.abs(curves[i][3] - curves[i - 1][3]) <= 0.25);
  }
  assert.ok(new Set(curves.map((curve) => curve[3])).size > 8);
});

test("drawn piece by piece while writing, a stroke is the same as drawn at once", () => {
  const live = { ...wavy, points: [wavy.points[0]] };
  const pieces = curvesOf((ctx) => {
    for (let n = 1; n < wavy.points.length; n += 3) {
      const before = live.points.length;
      live.points.push(...wavy.points.slice(n, n + 3));
      drawStroke(ctx, live, Math.max(before - 1, 1), live.points.length - 1);
    }
    drawStroke(ctx, live, live.points.length - 1);
  });
  assert.deepEqual(pieces, curvesOf((ctx) => drawStroke(ctx, wavy)));
});

test("a dot is drawn as a dot, and a point that is there twice stays a sharp corner", () => {
  assert.equal(curvesOf((ctx) => drawStroke(ctx, stroke("dot", [[3, 4]])))[0][0], "dot");
  assert.deepEqual(curvesOf((ctx) => drawStroke(ctx, stroke("dot", [[3, 4]]), 1, 0)), []); // only the tip so far
  const corner = curvesOf((ctx) => drawStroke(ctx, stroke("v", [[0, 0], [50, 0], [50, 0], [50, 50]])));
  for (const [, [x, y]] of corner) assert.ok(x === 50 || y === 0);
  assert.ok(corner.some(([, , [x, y]]) => x === 50 && y === 0));
});

test("the tip runs from halfway the last two points to the last one", () => {
  assert.equal(tipPath(stroke("a", [[0, 0], [10, 0], [20, 0]])), "M15.00 1.00A1.000 1.000 0 0 1 15.00 -1.00L20.00 -1.00A1.000 1.000 0 0 1 20.00 1.00Z");
  assert.match(tipPath(stroke("dot", [[5, 5]])), /^M5\.00 6\.00A.* 5\.00 4\.00L5\.00 4\.00A/);
});

test("bounding box and SVG path", () => {
  const strokes = [stroke("a", [[10, 20], [30, 5]]), stroke("b", [[-4, 8]])];
  assert.deepEqual(boundingBox(strokes), { x0: -4, y0: 5, x1: 30, y1: 20 });
  assert.deepEqual(boundingBox([]), { x0: 0, y0: 0, x1: 0, y1: 0 });
  assert.equal(strokePath(strokes[0]), "M10.0 20.0L30.0 5.0");
});

test("a page has a fixed size, stretched only for older ink that lies outside it", () => {
  assert.deepEqual(pageSize([]), { width: 794, height: 1123 });
  assert.deepEqual(pageSize([stroke("a", [[10, 20], [794, 1123]])]), { width: 794, height: 1123 });
  assert.deepEqual(pageSize([stroke("wide", [[10, 20], [1270, 40]])]), { width: 1270, height: 1123 });
});

test("stroke ids are unique and acceptable to the backend", () => {
  const ids = new Set(Array.from({ length: 500 }, newStrokeId));
  assert.equal(ids.size, 500);
  for (const id of ids) assert.match(id, /^[A-Za-z0-9_-]{1,64}$/);
});
