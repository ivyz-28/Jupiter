import katex from "katex";
import "katex/dist/katex.min.css";
import { useMemo } from "react";

import { boundingBox, strokePath } from "../lib/ink";

const LOW_CONFIDENCE = 0.6;

/**
 * The duplicate ply: what the handwriting was read as, typeset.
 * Each handwriting line is rendered with KaTeX; sketches are shown as drawn.
 */
export default function DuplicatePane({ recognition, strokes, engine, connected, recognizing, showSource }) {
  const lines = useMemo(() => {
    const results = new Map(recognition.results.map((result) => [result.region_id, result]));
    return [...recognition.regions]
      .sort((a, b) => a.order - b.order)
      .map((region) => ({ region, result: results.get(region.id) }))
      .filter((line) => line.result);
  }, [recognition]);
  const strokeById = useMemo(() => new Map(strokes.map((stroke) => [stroke.id, stroke])), [strokes]);

  return (
    <section className="duplicate-pane" aria-label="Typeset preview">
      <header className="ply-label">
        <span>Duplicate — typeset preview</span>
        {recognizing && <span className="ply-busy">reading…</span>}
      </header>
      {connected === false ? (
        <p className="engine-note is-warning" role="status">
          Typesetting is waiting. Your handwriting is read on the computer that runs Jupiter, so new lines appear here by themselves once it can be reached again.
        </p>
      ) : <EngineNote engine={engine} />}
      <div className="sheet">
        {lines.length === 0 && (
          <p className="placeholder">
            {recognizing ? "Reading your handwriting…" : "The typeset copy of what you write appears here."}
          </p>
        )}
        {lines.map(({ region, result }) =>
          result.kind === "diagram" ? (
            <Sketch key={region.id} strokes={region.stroke_ids.map((id) => strokeById.get(id)).filter(Boolean)} />
          ) : (
            <MathLine key={region.id} result={result} showSource={showSource} />
          ),
        )}
      </div>
    </section>
  );
}

function EngineNote({ engine }) {
  if (!engine) return null;
  if (engine.state === "loading") return <p className="engine-note">Loading the recognition model…</p>;
  if (engine.state === "stub") {
    return (
      <p className="engine-note is-warning">
        The recognition model isn't loaded, so lines show a placeholder (□). {engine.detail}
      </p>
    );
  }
  return engine.detail ? <p className="engine-note">{engine.detail}</p> : null;
}

function MathLine({ result, showSource }) {
  const html = useMemo(() => {
    if (!result.latex) return null;
    try {
      return katex.renderToString(result.latex, { displayMode: true, throwOnError: true, strict: false });
    } catch {
      return null; // not valid LaTeX: fall back to showing the source
    }
  }, [result.latex]);

  if (!result.latex) return <p className="math-line is-empty">(nothing recognized on this line)</p>;
  const unsure = result.engine !== "stub" && result.confidence < LOW_CONFIDENCE;
  return (
    <div className={`math-line ${unsure ? "is-unsure" : ""}`} title={unsure ? "The model was unsure about this line" : undefined}>
      {html ? (
        <div dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <code className="math-source is-invalid" title="This is not valid LaTeX, so it is shown as text">{result.latex}</code>
      )}
      {showSource && html && <code className="math-source">{result.latex}</code>}
    </div>
  );
}

function Sketch({ strokes }) {
  if (strokes.length === 0) return null;
  const pad = 6;
  const box = boundingBox(strokes);
  const w = box.x1 - box.x0 + 2 * pad;
  const h = box.y1 - box.y0 + 2 * pad;
  return (
    <svg className="sketch" viewBox={`${box.x0 - pad} ${box.y0 - pad} ${w} ${h}`} style={{ maxWidth: w }} role="img" aria-label="Sketch">
      {strokes.map((stroke) => (
        <path key={stroke.id} d={strokePath(stroke)} stroke={stroke.color} strokeWidth={stroke.width}
          fill="none" strokeLinecap="round" strokeLinejoin="round" />
      ))}
    </svg>
  );
}
