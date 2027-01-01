import { useCallback, useEffect, useRef, useState } from "react";

import { usePage } from "../hooks/usePage";
import { compileNotes, compiledPdfUrl, handwritingPngUrl, sendChanges, texSourceUrl } from "../lib/api";
import { anyUnsent, sendLeftovers } from "../lib/outbox";
import DuplicatePane from "./DuplicatePane";
import PerforationSeam from "./PerforationSeam";
import Toolbar from "./Toolbar";
import WritePane from "./WritePane";

const COMPILE_WAIT_MS = 7000; // the link tries again every 5 seconds at most
const pageId = (number) => `page-${number}`;

/** One page of a notebook: the controls, the original sheet and its typeset duplicate. */
export default function Sheet({
  sessionId, pageNumber, pageCount, countKnown, title, titleError, onLink,
  pen, onPenChange, showSource, onToggleSource, pullUp, pullDown,
}) {
  const page = usePage(sessionId, pageId(pageNumber));
  const { connected, engine, sendWaiting } = page;
  const ink = useRef(); // the ink now, for a compile that had to wait
  useEffect(() => { ink.current = page.strokes; }, [page.strokes]);
  useEffect(() => {
    if (connected !== null) onLink({ connected, engine });
  }, [connected, engine, onLink]);

  // The last compile: { result, strokes, pageCount } -- `strokes` is this page's ink it was made from.
  const [compiled, setCompiled] = useState(null);
  const [compiling, setCompiling] = useState(false);
  const [compileError, setCompileError] = useState("");

  const handleCompile = useCallback(async () => {
    setCompiling(true);
    setCompileError("");
    try {
      sendWaiting();
      await sendLeftovers(localStorage, sessionId, pageId(pageNumber), sendChanges);
      const giveUp = Date.now() + COMPILE_WAIT_MS;
      while (anyUnsent(localStorage, sessionId)) {
        if (Date.now() > giveUp) throw new Error("Some ink hasn't reached the backend yet, so the PDF would miss it. Try again in a moment.");
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      const strokes = ink.current;
      const pages = Array.from({ length: pageCount }, (_, i) => pageId(i + 1));
      const result = await compileNotes(sessionId, pages, title);
      setCompiled({ result, strokes, pageCount });
    } catch (failure) {
      setCompiled(null);
      setCompileError(failure.message);
    } finally {
      setCompiling(false);
    }
  }, [sendWaiting, sessionId, pageNumber, pageCount, title]);

  // Downloads are only offered while they match what is on the page.
  const fresh = compiled !== null && compiled.strokes === page.strokes && compiled.pageCount === pageCount;
  const result = fresh ? compiled.result : null;
  const hasInk = page.strokes.length > 0;

  let notice = null;
  // First: every other message can wait.
  if (page.onlyInTab && connected === false) notice = { tone: "bad", text: "Not connected, and this device has no room left to keep unsent ink. Don't reload or close this tab until the link is back." };
  else if (page.error) notice = { tone: "bad", text: page.error };
  else if (titleError) notice = { tone: "bad", text: titleError };
  else if (compileError) notice = { tone: "bad", text: compileError };
  else if (result && !result.success) notice = { tone: "bad", text: result.message, log: result.log_tail };
  else if (result && result.message) notice = { tone: "info", text: result.message };
  else if (connected === false && !page.loaded) notice = { tone: "info", text: "Not connected, so ink already saved on this page isn't shown. What you write is kept on this device and sent when Jupiter is back at this address." };
  else if (connected === false) notice = { tone: "info", text: "Not connected to the backend. Your ink is kept on this device and sent when Jupiter is back at this address." };

  return (
    <>
      <Toolbar
        tool={pen.tool} onToolChange={(tool) => onPenChange({ tool })}
        color={pen.color} onColorChange={(color) => onPenChange({ color })}
        width={pen.width} onWidthChange={(width) => onPenChange({ width })}
        canUndo={page.canUndo} onUndo={page.undo}
        canClear={hasInk} onClear={page.clear}
        onRecognize={page.recognizeNow} recognizing={page.recognizing} canRecognize={hasInk}
        onCompile={handleCompile} compiling={compiling} canCompile={countKnown && (hasInk || pageCount > 1)}
        showSource={showSource} onToggleSource={onToggleSource}
        handwritingUrl={hasInk && connected ? handwritingPngUrl(sessionId, pageId(pageNumber)) : null}
        texUrl={result?.tex_available ? texSourceUrl(sessionId) : null}
        pdfUrl={result?.pdf_available ? compiledPdfUrl(sessionId) : null}
      />
      {notice && (
        <div className={`notice is-${notice.tone}`} role={notice.tone === "bad" ? "alert" : "status"}>
          <span>{notice.text}</span>
          {notice.log && <details><summary>Log</summary><pre>{notice.log}</pre></details>}
        </div>
      )}
      <main className="plies">
        <WritePane strokes={page.strokes} tool={pen.tool} color={pen.color} width={pen.width}
          onStroke={page.addStroke} onErase={page.eraseStrokes} ready={page.loaded}
          pullUp={pullUp} pullDown={pullDown} />
        <PerforationSeam />
        <DuplicatePane recognition={page.recognition} strokes={page.strokes} engine={engine} connected={connected}
          recognizing={page.recognizing} showSource={showSource} />
      </main>
    </>
  );
}
