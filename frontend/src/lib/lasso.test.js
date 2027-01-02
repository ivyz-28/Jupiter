import assert from "node:assert/strict";
import { test } from "node:test";

import { insideLoop, keepOnPage, strokesInside } from "./lasso.js";

const path = (points) => points.map(([x, y]) => ({ x, y }));
const stroke = (id, points) => ({ id, width: 2, points: path(points) });
const square = path([[0, 0], [100, 0], [100, 100], [0, 100]]); // not closed: that is done for it

test("inside a loop, either way round, also where it overlaps itself", () => {
  for (const loop of [square, [...square].reverse(), [...square, ...square]]) {
    assert.ok(insideLoop(loop, 50, 50));
    assert.ok(!insideLoop(loop, 150, 50));
    assert.ok(!insideLoop(loop, -1, 50));
    assert.ok(!insideLoop(loop, 50, 101));
  }
  const bay = path([[0, 0], [100, 0], [100, 100], [80, 100], [80, 20], [20, 20], [20, 100], [0, 100]]);
  assert.ok(!insideLoop(bay, 50, 60));
  assert.ok(insideLoop(bay, 10, 60));
});

test("the lasso takes strokes with at least half of their length inside", () => {
  const strokes = [
    stroke("in", [[10, 10], [90, 90]]), stroke("most", [[40, 50], [140, 50]]), stroke("little", [[70, 50], [170, 50]]),
    stroke("out", [[200, 10], [300, 10]]), stroke("dot", [[50, 50]]), stroke("far dot", [[150, 50]]),
    stroke("across", [[-100, 50], [200, 50]]), // no point of it is inside
    stroke("slow end", [[90, 50], ...Array.from({ length: 20 }, () => [150, 50])]), // nor do many points count for more
  ];
  assert.deepEqual(strokesInside(strokes, square), ["in", "most", "dot"]);
  assert.deepEqual(strokesInside(strokes, path([[400, 400]])), []);
});

test("moved ink stays on the page", () => {
  const box = { x0: 100, y0: 200, x1: 150, y1: 300 };
  const page = { width: 794, height: 1123 };
  assert.deepEqual(keepOnPage(box, 10.123, -20, page), { dx: 10.12, dy: -20 });
  assert.deepEqual(keepOnPage(box, -500, -500, page), { dx: -100, dy: -200 });
  assert.deepEqual(keepOnPage(box, 5000, 5000, page), { dx: 644, dy: 823 });
  assert.deepEqual(keepOnPage({ x0: -5, y0: 0, x1: 20, y1: 1123 }, -9, 9, page), { dx: 0, dy: 0 });
});
