import assert from "node:assert/strict";
import { test } from "node:test";

import { applyUnsent, forget, keep, unsent } from "./outbox.js";

function fakeStorage(limit = Infinity) {
  const items = new Map();
  return {
    get length() { return items.size; },
    key: (i) => [...items.keys()][i],
    getItem: (key) => items.get(key) ?? null,
    removeItem: (key) => items.delete(key),
    setItem: (key, value) => {
      if (items.size >= limit) throw new Error("QuotaExceededError");
      items.set(key, value);
    },
  };
}
const [a, b, c] = ["a", "b", "c"].map((id) => ({ id }));

test("unsent changes survive a reload, in order, for their own page only", () => {
  const storage = fakeStorage();
  storage.setItem("jupiter-title", "Notes");
  const first = keep(storage, "s", "page-1", { type: "add", strokes: [a] });
  keep(storage, "s", "page-1", { type: "remove", stroke_ids: ["a"] });
  keep(storage, "s", "page-10", { type: "add", strokes: [b] });
  assert.deepEqual(unsent(storage, "s", "page-1").map((change) => change.type), ["add", "remove"]);
  forget(storage, first.op);
  assert.deepEqual(unsent(storage, "s", "page-1").map((change) => change.type), ["remove"]);
});

test("a full storage is reported, not thrown", () => {
  const change = keep(fakeStorage(0), "s", "page-1", { type: "add", strokes: [a] });
  assert.equal(change.kept, false);
  assert.deepEqual(change.strokes, [a]);
});

test("unsent changes are made to the saved page, never instead of it", () => {
  const add = (...strokes) => ({ type: "add", strokes });
  const remove = (...ids) => ({ type: "remove", stroke_ids: ids });
  assert.deepEqual(applyUnsent([a, b], []), [a, b]);
  assert.deepEqual(applyUnsent([a, b], [add(b, c)]), [a, b, c]); // b was saved, only its receipt was lost
  assert.deepEqual(applyUnsent([a, b], [remove("a", "gone"), add(c)]), [b, c]);
  assert.deepEqual(applyUnsent([a], [remove("a"), add(a)]), [a]); // erased, then undone
});
