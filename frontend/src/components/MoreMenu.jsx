import { useEffect, useRef, useState } from "react";

import Download from "./Download";
import Icon from "./Icon";

/** What isn't needed while writing. Choosing something, a tap elsewhere and Escape close it. */
export default function MoreMenu({
  fingerDraws, onFingerDrawsChange, canClear, onClear, handwritingUrl, canDelete, onDelete, deletedCount, onShowDeleted,
}) {
  const [open, setOpen] = useState(false);
  const button = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      button.current.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <>
      <button ref={button} type="button" className="icon-btn" aria-label="More" title="More" aria-expanded={open}
        onClick={() => setOpen(!open)}>
        <Icon name="more" />
      </button>
      {open && (
        <>
          {/* over the page, so that the tap that closes the menu leaves no dot on it */}
          <div className="menu-backdrop" onClick={() => setOpen(false)} />
          <div className="menu" role="group" aria-label="More" onClick={() => setOpen(false)}>
            <button type="button" className="menu-item" role="checkbox" aria-checked={fingerDraws}
              aria-label="Write with a finger" aria-describedby="finger-hint" onClick={() => onFingerDrawsChange(!fingerDraws)}>
              <span className="menu-check">{fingerDraws && <Icon name="check" />}</span>
              <span>Write with a finger<small id="finger-hint">Also after using a Pencil. Two fingers still scroll.</small></span>
            </button>
            <hr />
            <Download className="menu-item" href={handwritingUrl}>Original .png</Download>
            <button type="button" className="menu-item" disabled={!canClear} onClick={onClear}>Clear page</button>
            <button type="button" className="menu-item is-danger" disabled={!canDelete} onClick={onDelete}>Delete this page</button>
            <hr />
            <button type="button" className="menu-item" disabled={deletedCount === 0} onClick={onShowDeleted}>
              Deleted pages…{deletedCount > 0 && ` (${deletedCount})`}
            </button>
          </div>
        </>
      )}
    </>
  );
}
