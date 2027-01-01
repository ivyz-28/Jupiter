/** A stamped drawing title block in place of an app header. */
export default function TitleBlock({
  title, onTitleChange, onTitleDone, pageNumber, pageCount, countKnown, onGoTo, onAddPage, connected, engine,
}) {
  const today = new Date().toISOString().slice(0, 10);
  return (
    <header className="title-block">
      <div className="brand">
        <div className="wordmark">Jupiter</div>
        <div className="tagline">handwritten → LaTeX, live</div>
      </div>
      <a className="btn" href="#">Notebooks</a>
      <label className="field field-title">
        <span className="field-label">Notebook</span>
        <input className="title-input" value={title} maxLength={120} placeholder="Untitled Notes"
          onChange={(event) => onTitleChange(event.target.value)} onBlur={onTitleDone}
          onKeyDown={(event) => event.key === "Enter" && event.target.blur()} />
      </label>
      <nav className="pages" aria-label="Pages">
        <button type="button" className="btn" aria-label="Previous page" disabled={pageNumber === 1} onClick={() => onGoTo(pageNumber - 1)}>‹</button>
        <span aria-live="polite">Page {pageNumber}{countKnown && ` of ${pageCount}`}</span>
        <button type="button" className="btn" aria-label="Next page" disabled={pageNumber === pageCount} onClick={() => onGoTo(pageNumber + 1)}>›</button>
        <button type="button" className="btn" disabled={!countKnown} onClick={onAddPage}>Add page</button>
      </nav>
      <div className="fields">
        <Field label="Date" value={today} />
        <Field label="Engine" value={engineLabel(engine)} tone={engine?.state === "stub" ? "bad" : undefined} />
        <Field label="Link" value={connected ? "Live" : "Offline"} tone={connected ? "good" : "bad"} />
      </div>
    </header>
  );
}

function engineLabel(engine) {
  if (!engine) return "—";
  if (engine.state === "loading") return "Loading";
  if (engine.state === "stub") return "None";
  return engine.device ? `${engine.engine} · ${engine.device}` : engine.engine;
}

function Field({ label, value, tone }) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      <span className={`field-value ${tone ? `is-${tone}` : ""}`}>{value}</span>
    </div>
  );
}
