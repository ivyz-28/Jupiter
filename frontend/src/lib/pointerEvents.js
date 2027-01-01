/**
 * Pointer Events -> the Point shape the backend expects.
 * One code path covers Apple Pencil (with pressure and tilt), fingers and
 * the mouse.
 */

/** Position of a pointer event on a page of this size shown in the element, in page units. */
export function toPagePoint(event, element, { width, height }) {
  const rect = element.getBoundingClientRect();
  const unit = rect.width / width;
  return {
    x: Math.min(Math.max((event.clientX - rect.left) / unit, 0), width),
    y: Math.min(Math.max((event.clientY - rect.top) / unit, 0), height),
  };
}

export function pointFromEvent(event, element, size, strokeStartMs) {
  const { x, y } = toPagePoint(event, element, size);
  // Devices without pressure report 0.5 while in contact (0 for some); the
  // Pencil reports real values in 0..1.
  const pressure = event.pressure > 0 ? event.pressure : 0.5;
  return {
    x: Math.round(x * 100) / 100,
    y: Math.round(y * 100) / 100,
    pressure: Math.round(pressure * 1000) / 1000,
    tilt_x: event.tiltX || 0,
    tilt_y: event.tiltY || 0,
    t: Math.round(performance.now() - strokeStartMs),
  };
}

/** Every sample since the last frame (the Pencil reports faster than the screen refreshes). */
export function samplesOf(event) {
  const native = event.nativeEvent ?? event;
  const coalesced = typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
  return coalesced.length > 0 ? coalesced : [native];
}
