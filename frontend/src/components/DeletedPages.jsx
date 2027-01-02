import { useEffect, useRef, useState } from "react";

import { handwritingPngUrl } from "../lib/api";
import { pageId, pagesLeft, positionOf } from "../lib/pages";

/** The deleted pages of a notebook, to look at and take back. */
export default function DeletedPages({ sessionId, pageCount, deleted, onRestore, onClose }) {
  const dialog = useRef(null);
  const [opened] = useState(Date.now); // a page can have new ink since it was last shown here
  useEffect(() => { if (!dialog.current.open) dialog.current.showModal(); }, []);
  return (
    <dialog ref={dialog} className="deleted-pages" aria-labelledby="deleted-pages-title" onClose={onClose}
      onClick={(event) => event.target === dialog.current && dialog.current.close()}>
      <div className="deleted-pages-box">
        <header>
          <h2 id="deleted-pages-title">Deleted pages</h2>
          <button type="button" className="btn" onClick={() => dialog.current.close()}>Close</button>
        </header>
        <ul>
          {deleted.map((number) => {
            const position = positionOf(pagesLeft(pageCount, deleted.filter((other) => other !== number)), number);
            return (
              <li key={number}>
                <Thumbnail src={`${handwritingPngUrl(sessionId, pageId(number))}?${opened}`} />
                <span>Goes back as page {position}</span>
                <button type="button" className="btn" aria-label={`Restore page ${position}`} onClick={() => onRestore(number)}>Restore</button>
              </li>
            );
          })}
        </ul>
      </div>
    </dialog>
  );
}

function Thumbnail({ src }) {
  const [blank, setBlank] = useState(false);
  // shortcut: any failure counts as no ink, ask for the status if pages turn up here that wrongly say so
  return (
    <div className="thumbnail">
      {blank ? "Blank page" : <img src={src} alt="Handwriting on this page" onError={() => setBlank(true)} />}
    </div>
  );
}
