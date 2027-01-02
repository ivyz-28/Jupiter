const PATHS = {
  back: "M15 5l-7 7 7 7",
  next: "M9 5l7 7-7 7",
  addPage: "M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8zM14 3v5h5M12 11.5v6M9 14.5h6",
  more: "M6 12h.01M12 12h.01M18 12h.01",
  undo: "M8 5L4 9l4 4M4 9h10a5 5 0 0 1 0 10h-3",
  redo: "M16 5l4 4-4 4M20 9H10a5 5 0 0 0 0 10h3",
  lasso: "M12 4c4.7 0 8.5 2.5 8.5 5.8s-3.8 5.8-8.5 5.8-8.5-2.5-8.5-5.8S7.3 4 12 4zM7.5 15.2c-1.6 1.3-1.3 3.3.5 3.3 1.5 0 1.7-1.6.5-2.9M8 18.5c0 1.3-.6 2-1.8 2.5",
  pen: "M4 20l1.2-4.7L16.3 4.2a1.8 1.8 0 0 1 2.5 0l1 1a1.8 1.8 0 0 1 0 2.5L8.7 18.8zM14.2 6.3l3.5 3.5",
  sketch: "M3.5 17c2.5-8 5-11 6.5-10s-3 9-1 10 4-7 6-6.5-1 5.5.5 6 3-1.5 5-3.5",
  eraser: "M9 19.5l-5-5a1.7 1.7 0 0 1 0-2.4l7.6-7.6a1.7 1.7 0 0 1 2.4 0l5.5 5.5a1.7 1.7 0 0 1 0 2.4l-7.1 7.1zM8 8.1l7.9 7.9M9 19.5h11",
  shape: "M4 11.5h8.5V20H4zM8 8.5a5.8 5.8 0 1 1 7.5 7.3",
  check: "M5 12.5l4.5 4.5L19 7.5",
};

/** A line drawing; the button around it has the name. */
export default function Icon({ name }) {
  return (
    <svg className={`icon icon-${name}`} viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[name]} /></svg>
  );
}
