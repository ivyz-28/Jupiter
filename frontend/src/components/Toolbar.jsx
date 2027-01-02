import Icon from "./Icon";

const TOOLS = [
  { id: "lasso", label: "Lasso", hint: "Lasso: draw around ink to select it" },
  { id: "pen", label: "Pen", hint: "Pen: handwriting, read and typeset" },
  { id: "sketch", label: "Sketch", hint: "Sketch: kept as a drawing, not read as maths" },
  { id: "eraser", label: "Eraser", hint: "Eraser: removes the strokes you touch" },
  { id: "shape", label: "Shapes", hint: "Shapes: rough lines, boxes and circles become clean" },
];
const WIDTHS = [{ value: 1.5, label: "Fine" }, { value: 2.5, label: "Medium" }, { value: 4, label: "Bold" }];
const COLORS = [
  { value: "#20242B", label: "Black" },
  { value: "#2B6CB8", label: "Blue" },
  { value: "#C23B2E", label: "Red" },
  { value: "#2F855A", label: "Green" },
  { value: "#D07A00", label: "Orange" },
];

/** The writing tools, for the page below. */
export default function Toolbar({ pen, onPenChange, canUndo, onUndo, canRedo, onRedo }) {
  const custom = !COLORS.some(({ value }) => value === pen.color);
  return (
    <div className="toolbar" role="toolbar" aria-label="Tools">
      <div className="pill">
        <button type="button" className="icon-btn" aria-label="Undo" title="Undo" disabled={!canUndo}
          onClick={onUndo}><Icon name="undo" /></button>
        <button type="button" className="icon-btn" aria-label="Redo" title="Redo" disabled={!canRedo}
          onClick={onRedo}><Icon name="redo" /></button>
      </div>
      <div className="pill">
        <div className="tools">
          {TOOLS.map(({ id, label, hint }) => (
            <button key={id} type="button" className="icon-btn" aria-label={label} title={hint} aria-pressed={pen.tool === id}
              onClick={() => onPenChange({ tool: id })}>
              <Icon name={id} />
            </button>
          ))}
        </div>
        <div className="widths" role="group" aria-label="Pen width">
          {WIDTHS.map(({ value, label }) => (
            <button key={value} type="button" className="icon-btn" aria-label={label} title={label} aria-pressed={pen.width === value}
              onClick={() => onPenChange({ width: value })}>
              <svg className="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14" style={{ strokeWidth: value }} /></svg>
            </button>
          ))}
        </div>
        <div className="colors" role="group" aria-label="Ink colour">
          {COLORS.map(({ value, label }) => (
            <button key={value} type="button" className="color" aria-label={label} title={label} aria-pressed={pen.color === value}
              style={{ "--color": value }} onClick={() => onPenChange({ color: value })} />
          ))}
          <label className={`color is-custom ${custom ? "is-active" : ""}`} title="Custom colour"
            style={{ "--color": custom ? pen.color : "transparent" }}>
            <input type="color" value={pen.color} aria-label="Custom colour"
              onChange={(event) => onPenChange({ color: event.target.value })} />
          </label>
        </div>
      </div>
    </div>
  );
}
