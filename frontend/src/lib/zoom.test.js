import assert from "node:assert/strict";
import { test } from "node:test";

import { gripOf, startWithin } from "./zoom.js";

test("a long page can't be pulled in from its ends, a short one has its own place", () => {
  assert.equal(startWithin(-300, 1000, 400), -300);
  assert.equal(startWithin(50, 1000, 400), 0);
  assert.equal(startWithin(-900, 1000, 400), -600);
  assert.equal(startWithin(-900, 300, 400), 0);
  assert.equal(startWithin(-900, 300, 400, 0.5), 50);
});

test("the grip of one and of two fingers", () => {
  assert.deepEqual(gripOf([{ x: 3, y: 4 }]), { x: 3, y: 4, spread: 1 });
  assert.deepEqual(gripOf([{ x: 0, y: 0 }, { x: 30, y: 40 }]), { x: 15, y: 20, spread: 50 });
});
