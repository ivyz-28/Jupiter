const TOOLS = [
  { id: "pen", label: "Pen", hint: "Handwriting: read and typeset" },
  { id: "sketch", label: "Sketch", hint: "Diagrams: kept as a drawing, not read as math" },
  { id: "eraser", label: "Eraser", hint: "Remove the strokes you touch" },
];

/** Drafting-table controls: square stamped buttons, monospace labels. */
export default function Toolbar({
  tool, onToolChange, color, onColorChange, width, onWidthChange,
  canUndo, onUndo, canClear, onClear,
  onRecognize, recognizing, canRecognize, onCompile, compiling, canCompile,
  showSource, onToggleSource,
  handwritingUrl, texUrl, pdfUrl,
}) {
  return (
    <div className="toolbar" role="toolbar" aria-label="Tools">
      <div className="toolbar-group">
        {TOOLS.map(({ id, label, hint }) => (
          <button key={id} type="button" className={`btn ${tool === id ? "is-active" : ""}`} aria-pressed={tool === id}
            title={hint} onClick={() => onToolChange(id)}>
            {label}
          </button>
        ))}
        <input type="color" className="swatch" value={color} title="Ink colour" aria-label="Ink colour"
          onChange={(event) => onColorChange(event.target.value)} />
        <select className="select" value={width} title="Pen width" aria-label="Pen width"
          onChange={(event) => onWidthChange(Number(event.target.value))}>
          <option value={1.5}>Fine</option>
          <option value={2.5}>Medium</option>
          <option value={4}>Bold</option>
        </select>
        <button type="button" className="btn" disabled={!canUndo} onClick={onUndo}>Undo</button>
        <button type="button" className="btn" disabled={!canClear} onClick={onClear}>Clear</button>
      </div>

      <div className="toolbar-group">
        <button type="button" className="btn" disabled={recognizing || !canRecognize} onClick={onRecognize}>
          {recognizing ? "Reading…" : "Recognize"}
        </button>
        <button type="button" className="btn is-primary" disabled={compiling || !canCompile} onClick={onCompile}>
          {compiling ? "Compiling…" : "Compile PDF"}
        </button>
        <button type="button" className={`btn ${showSource ? "is-active" : ""}`} aria-pressed={showSource}
          title="Show the LaTeX under each line" onClick={onToggleSource}>
          LaTeX
        </button>
      </div>

      <div className="toolbar-group">
        <Download href={handwritingUrl}>Original .png</Download>
        <Download href={texUrl}>Source .tex</Download>
        <Download href={pdfUrl} primary>Typeset .pdf</Download>
      </div>
    </div>
  );
}

/** A download link; shown greyed out (and inert) until there is something to download. */
function Download({ href, primary, children }) {
  const className = `download ${primary ? "is-primary" : ""}`;
  if (!href) return <span className={`${className} is-disabled`} aria-disabled="true">⤓ {children}</span>;
  return <a className={className} href={href} target="_blank" rel="noreferrer">⤓ {children}</a>;
}
