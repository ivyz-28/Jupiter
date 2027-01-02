/** Zooming and panning the page. All in CSS pixels. */

/** Where a page of this length starts in a pane with this much room, if it can't be pulled in from the ends. */
export function startWithin(start, length, room, spare = 0) {
  return length <= room ? spare * (room - length) : Math.min(Math.max(start, room - length), 0);
}

/** The place of one or two fingers, and how far they are apart. */
export function gripOf(fingers) {
  const [a, b = a] = fingers;
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, spread: Math.max(Math.hypot(a.x - b.x, a.y - b.y), 1) };
}
