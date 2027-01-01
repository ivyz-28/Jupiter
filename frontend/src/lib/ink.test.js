import assert from "node:assert/strict";
import { test } from "node:test";

import { boundingBox, newStrokeId, pageSize, segmentWidth, strokeIsNear, strokePath, strokesAt } from "./ink.js";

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

test("strokesAt returns every touched stroke and nothing else", () => {
  const strokes = [stroke("a", [[0, 0], [100, 0]]), stroke("b", [[50, -20], [50, 20]]), stroke("c", [[0, 80], [100, 80]])];
  assert.deepEqual(strokesAt(strokes, 50, 2, 5), ["a", "b"]);
  assert.deepEqual(strokesAt(strokes, 50, 40, 5), []);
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
