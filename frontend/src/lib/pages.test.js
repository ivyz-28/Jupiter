import assert from "node:assert/strict";
import test from "node:test";

import { neighbour, nextPage, pagesLeft, positionOf, previousPage } from "./pages.js";

test("deleted pages are skipped and the others keep their numbers", () => {
  const pages = pagesLeft(5, [2, 3]);
  assert.deepEqual(pages, [1, 4, 5]);
  assert.equal(nextPage(pages, 1), 4);
  assert.equal(previousPage(pages, 4), 1);
  assert.equal(positionOf(pages, 4), 2);
});

test("there is nothing before the first page or after the last", () => {
  const pages = pagesLeft(4, [1, 4]);
  assert.equal(previousPage(pages, 2), undefined);
  assert.equal(nextPage(pages, 3), undefined);
});

test("from a deleted page it goes on to the next one, or back if it was the last", () => {
  assert.equal(neighbour(pagesLeft(4, [2]), 2), 3);
  assert.equal(neighbour(pagesLeft(4, [3, 4]), 4), 2);
});

test("a page that would be restored gets its old place", () => {
  assert.equal(positionOf(pagesLeft(5, [2]), 3), 2);
  assert.equal(positionOf(pagesLeft(5, [1, 2]), 1), 0);
});
