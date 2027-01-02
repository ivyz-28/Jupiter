import { nextPage, positionOf, previousPage } from "../lib/pages";
import Icon from "./Icon";

const VIEWS = [
  { id: "notes", label: "Notes", hint: "Only the handwriting" },
  { id: "both", label: "Both", hint: "The handwriting and its typeset copy" },
  { id: "latex", label: "LaTeX", hint: "Only the typeset copy. It follows the page another device writes on" },
];

/** The bar above a notebook: its name and pages, and what this device shows of them. */
export default function TitleBlock({
  title, onTitleChange, onTitleDone, pages, pageNumber, countKnown, onGoTo, onAddPage, view, onViewChange, connected, menuRef,
}) {
  const previous = previousPage(pages, pageNumber);
  const next = nextPage(pages, pageNumber);
  return (
    <header className="title-block">
      <a className="icon-btn" href="#" aria-label="Notebooks" title="Notebooks"><Icon name="back" /></a>
      <div className="name">
        <input className="title-input" value={title} maxLength={120} placeholder="Untitled Notes" aria-label="Notebook"
          onChange={(event) => onTitleChange(event.target.value)} onBlur={onTitleDone}
          onKeyDown={(event) => event.key === "Enter" && event.target.blur()} />
        <span className={`link-state ${connected ? "" : "is-offline"}`}>{connected ? "Live" : "Offline"}</span>
      </div>
      <nav className="pages" aria-label="Pages">
        <button type="button" className="icon-btn" aria-label="Previous page" title="Previous page" disabled={!previous}
          onClick={() => onGoTo(previous)}>
          <Icon name="back" />
        </button>
        <span aria-live="polite">Page {positionOf(pages, pageNumber)}{countKnown && ` of ${pages.length}`}</span>
        <button type="button" className="icon-btn" aria-label="Next page" title="Next page" disabled={!next}
          onClick={() => onGoTo(next)}>
          <Icon name="next" />
        </button>
        <button type="button" className="icon-btn" aria-label="Add page" title="Add page" disabled={!countKnown} onClick={onAddPage}>
          <Icon name="addPage" />
        </button>
      </nav>
      <div className="view-switch" role="group" aria-label="View">
        {VIEWS.map(({ id, label, hint }) => (
          <button key={id} type="button" aria-pressed={view === id} title={hint} onClick={() => onViewChange(id)}>{label}</button>
        ))}
      </div>
      <div ref={menuRef} className="menu-slot" />
    </header>
  );
}
