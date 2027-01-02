import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

import { usePage } from "../hooks/usePage";
import { compileNotes, compiledPdfUrl, handwritingPngUrl, sendChanges, texSourceUrl } from "../lib/api";
import { anyUnsent, sendLeftovers } from "../lib/outbox";
import { pageId } from "../lib/pages";
import DuplicatePane from "./DuplicatePane";
import MoreMenu from "./MoreMenu";
import Notice from "./Notice";
import PerforationSeam from "./PerforationSeam";
import Toolbar from "./Toolbar";
import WritePane from "./WritePane";

const SEND_WAIT_MS = 7000; // the link tries again every 5 seconds at most

/**
 * One page of a notebook: the controls, the original sheet and its typeset
 * duplicate, or one of the two. `view` is "notes", "both" or "latex". The menu
 * is shown in the title block, in `menuSlot`, but acts on this page's ink.
 */
export default function Sheet({
  sessionId, pageNumber, pages, countKnown, title, titleError, note, onConnected, view, menuSlot, compiling, onCompiling,
  pen, onPenChange, fingerDraws, onFingerDrawsChange, showSource, onToggleSource,
  onDelete, deletedCount, onShowDeleted, pullUp, pullDown,
}) {
  const page = usePage(sessionId, pageId(pageNumber), view !== "notes");
  const { connected, engine, sendWaiting, undo, redo } = page;
  const pageIds = pages.map(pageId).join();
  const ink = useRef(); // the ink now, for a compile that had to wait
  useEffect(() => { ink.current = page.strokes; }, [page.strokes]);
  useEffect(() => {
    if (connected !== null) onConnected(connected);
  }, [connected, onConnected]);

  const writes = view !== "latex";
  useEffect(() => {
    if (!writes) return undefined;
    const onKey = (event) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== "z" || event.target.matches(".title-input, dialog *")) return;
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [writes, undo, redo]);

  // The last compile: { result, strokes, pageIds } -- `strokes` is this page's ink it was made from.
  const [compiled, setCompiled] = useState(null);
  const [compileError, setCompileError] = useState("");

  /** Send all ink written here for this notebook. False if it takes too long. */
  const sendInk = useCallback(async () => {
    sendWaiting();
    await sendLeftovers(localStorage, sessionId, pageId(pageNumber), sendChanges);
    const giveUp = Date.now() + SEND_WAIT_MS;
    while (anyUnsent(localStorage, sessionId)) {
      if (Date.now() > giveUp) return false;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return true;
  }, [sendWaiting, sessionId, pageNumber]);

  const handleCompile = useCallback(async () => {
    onCompiling(true);
    setCompileError("");
    try {
      if (!(await sendInk())) throw new Error("Some ink hasn't reached the backend yet, so the PDF would miss it. Try again in a moment.");
      const strokes = ink.current;
      const result = await compileNotes(sessionId, pageIds.split(","), title);
      setCompiled({ result, strokes, pageIds });
      if (ink.current !== strokes) setCompileError("This page changed while the PDF was being made. Press Compile PDF again to include the change.");
    } catch (failure) {
      setCompiled(null);
      setCompileError(failure.message);
    } finally {
      onCompiling(false);
    }
  }, [sendInk, sessionId, pageIds, title, onCompiling]);

  // Downloads are only offered while they match what is on the page.
  const fresh = compiled !== null && compiled.strokes === page.strokes && compiled.pageIds === pageIds;
  const result = fresh ? compiled.result : null;
  const typeset = view !== "notes";
  const hasInk = page.strokes.length > 0;

  let notice = null;
  // First: every other message can wait.
  if (page.onlyInTab && connected === false) notice = { tone: "bad", text: "Not connected, and this device has no room left to keep unsent ink. Don't reload or close this tab until the link is back." };
  else if (note) notice = note;
  else if (page.error) notice = { tone: "bad", text: page.error };
  else if (titleError) notice = { tone: "bad", text: titleError };
  else if (typeset && compileError) notice = { tone: "bad", text: compileError };
  else if (typeset && result && !result.success) notice = { tone: "bad", text: result.message, log: result.log_tail };
  else if (typeset && result && result.message) notice = { tone: "info", text: result.message };
  else if (connected === false && !page.loaded) notice = { tone: "info", text: "Not connected, so ink already saved on this page isn't shown. What you write is kept on this device and sent when Jupiter is back at this address." };
  else if (connected === false) notice = { tone: "info", text: "Not connected to the backend. Your ink is kept on this device and sent when Jupiter is back at this address." };

  return (
    <>
      {menuSlot && createPortal(
        <MoreMenu fingerDraws={fingerDraws} onFingerDrawsChange={onFingerDrawsChange}
          canClear={writes && hasInk} onClear={page.clear}
          handwritingUrl={hasInk && connected ? handwritingPngUrl(sessionId, pageId(pageNumber)) : null}
          canDelete={connected && countKnown && pages.length > 1} onDelete={() => onDelete(sendInk)}
          deletedCount={connected ? deletedCount : 0} onShowDeleted={onShowDeleted} />,
        menuSlot,
      )}
      {writes && (
        <Toolbar pen={pen} onPenChange={onPenChange} canUndo={page.canUndo} onUndo={undo} canRedo={page.canRedo} onRedo={redo} />
      )}
      {notice && <Notice {...notice} />}
      <main className="plies">
        {writes && (
          <WritePane strokes={page.strokes} tool={pen.tool} color={pen.color} width={pen.width}
            onStroke={page.addStroke} onErase={page.eraseStrokes} onMove={page.moveStrokes}
            hint={page.loaded && (typeset ? "Write here. One expression per line, with a little space between lines." : "Write here.")}
            fingerDraws={fingerDraws} pullUp={pullUp} pullDown={pullDown} />
        )}
        {writes && typeset && <PerforationSeam />}
        {typeset && (
          <DuplicatePane recognition={page.recognition} strokes={page.strokes} engine={engine} connected={connected}
            onRecognize={page.recognizeNow} recognizing={page.recognizing} canRecognize={hasInk}
            onCompile={handleCompile} compiling={compiling} canCompile={countKnown && (hasInk || pages.length > 1)}
            showSource={showSource} onToggleSource={onToggleSource}
            texUrl={result?.tex_available ? texSourceUrl(sessionId) : null}
            pdfUrl={result?.pdf_available ? compiledPdfUrl(sessionId) : null} />
        )}
      </main>
    </>
  );
}
