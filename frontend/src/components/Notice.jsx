/** A message above the sheets. `undo` offers to take back what it tells. */
export default function Notice({ tone, text, log, undo }) {
  return (
    <div className={`notice is-${tone}`} role={tone === "bad" ? "alert" : "status"}>
      <span>{text}</span>
      {undo && <button type="button" className="btn" onClick={undo}>Undo</button>}
      {log && <details><summary>Log</summary><pre>{log}</pre></details>}
    </div>
  );
}
