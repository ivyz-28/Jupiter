import { useCallback, useEffect, useRef, useState } from "react";

import DuplicatePane from "./DuplicatePane";
import PerforationSeam from "./PerforationSeam";
import TitleBlock from "./TitleBlock";
import Toolbar from "./Toolbar";
import WritePane from "./WritePane";
import { usePage } from "../hooks/usePage";
import { compileNotes, compiledPdfUrl, getNotebooks, handwritingPngUrl, saveNotebook, texSourceUrl } from "../lib/api";

const PAGE_ID = "page-1"; // one page per notebook for now
export const DEFAULT_NAME = "Untitled Notes";
const DEFAULT_INK = "#20242B";

/** An open notebook. Its id is the session id of its pages. */
export default function Notebook({ sessionId }) {
  const page = usePage(sessionId, PAGE_ID);

  const [title, setTitle] = useState(DEFAULT_NAME);
  const savedTitle = useRef(title);
  const [titleError, setTitleError] = useState("");
  const [tool, setTool] = useState("pen");
  const [color, setColor] = useState(DEFAULT_INK);
  const [width, setWidth] = useState(2.5);
  const [showSource, setShowSource] = useState(false);
  // The last compile: { result, strokes } -- `strokes` is the ink it was made from.
  const [compiled, setCompiled] = useState(null);
  const [compiling, setCompiling] = useState(false);
  const [compileError, setCompileError] = useState("");

  // The name as it is now, which another device may have changed.
  useEffect(() => {
    if (!page.connected) return;
    getNotebooks()
      .then((notebooks) => {
        const name = notebooks.find(({ id }) => id === sessionId)?.name;
        if (!name) return;
        const before = savedTitle.current;
        savedTitle.current = name;
        setTitle((shown) => (shown === before ? name : shown)); // not while it is being changed here
      })
      .catch(() => {});
  }, [page.connected, sessionId]);

  const saveTitle = async () => {
    const name = title.trim() || DEFAULT_NAME;
    setTitle(name);
    setTitleError("");
    if (name === savedTitle.current) return;
    try {
      await saveNotebook(sessionId, name);
      savedTitle.current = name;
    } catch (failure) {
      setTitleError(`The notebook's name wasn't saved. ${failure.message}`);
    }
  };

  const handleCompile = useCallback(async () => {
    setCompiling(true);
    setCompileError("");
    const strokes = page.strokes;
    try {
      const result = await compileNotes(sessionId, [PAGE_ID], title.trim() || DEFAULT_NAME);
      setCompiled({ result, strokes });
    } catch (failure) {
      setCompiled(null);
      setCompileError(failure.message);
    } finally {
      setCompiling(false);
    }
  }, [page.strokes, sessionId, title]);

  // Downloads are only offered while they match what is on the page.
  const fresh = compiled !== null && compiled.strokes === page.strokes;
  const result = fresh ? compiled.result : null;
  const hasInk = page.strokes.length > 0;

  let notice = null;
  if (page.error) notice = { tone: "bad", text: page.error };
  else if (titleError) notice = { tone: "bad", text: titleError };
  else if (compileError) notice = { tone: "bad", text: compileError };
  else if (result && !result.success) notice = { tone: "bad", text: result.message, log: result.log_tail };
  else if (result && result.message) notice = { tone: "info", text: result.message };
  else if (page.onlyInTab && !page.connected) notice = { tone: "bad", text: "Not connected, and this device has no room left to keep unsent ink. Don't reload, close or leave this notebook until the link is back." };
  else if (!page.connected) notice = { tone: "info", text: "Not connected to the backend. Your ink is kept on this device and sent when the link is back." };

  return (
    <div className="app">
      <TitleBlock title={title} onTitleChange={setTitle} onTitleDone={saveTitle} pageId={PAGE_ID}
        connected={page.connected} engine={page.engine} />
      <Toolbar
        tool={tool} onToolChange={setTool}
        color={color} onColorChange={setColor}
        width={width} onWidthChange={setWidth}
        canUndo={page.canUndo} onUndo={page.undo}
        canClear={hasInk} onClear={page.clear}
        onRecognize={page.recognizeNow} recognizing={page.recognizing}
        onCompile={handleCompile} compiling={compiling} canCompile={hasInk}
        showSource={showSource} onToggleSource={() => setShowSource((value) => !value)}
        handwritingUrl={hasInk && page.connected ? handwritingPngUrl(sessionId, PAGE_ID) : null}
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
        <WritePane strokes={page.strokes} tool={tool} color={color} width={width}
          onStroke={page.addStroke} onErase={page.eraseStrokes} />
        <PerforationSeam />
        <DuplicatePane recognition={page.recognition} strokes={page.strokes} engine={page.engine}
          recognizing={page.recognizing} showSource={showSource} />
      </main>
    </div>
  );
}
