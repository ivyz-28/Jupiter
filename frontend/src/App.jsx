import { useCallback, useEffect, useMemo, useState } from "react";

import DuplicatePane from "./components/DuplicatePane";
import PerforationSeam from "./components/PerforationSeam";
import TitleBlock from "./components/TitleBlock";
import Toolbar from "./components/Toolbar";
import WritePane from "./components/WritePane";
import { usePage } from "./hooks/usePage";
import { compileNotes, compiledPdfUrl, handwritingPngUrl, texSourceUrl } from "./lib/api";

const PAGE_ID = "page-1"; // one page per session for now
const DEFAULT_INK = "#20242B";

function stored(key, make) {
  // The app was called InkTeX before; carry over what that version saved.
  let value = localStorage.getItem(key) ?? localStorage.getItem(key.replace("jupiter-", "inktex-"));
  if (value === null) {
    value = make();
  }
  localStorage.setItem(key, value);
  return value;
}

export default function App() {
  const sessionId = useMemo(() => stored("jupiter-session-id", () => `session-${Date.now().toString(36)}`), []);
  const page = usePage(sessionId, PAGE_ID);

  const [title, setTitle] = useState(() => stored("jupiter-title", () => "Untitled Notes"));
  const [tool, setTool] = useState("pen");
  const [color, setColor] = useState(DEFAULT_INK);
  const [width, setWidth] = useState(2.5);
  const [showSource, setShowSource] = useState(false);
  // The last compile: { result, strokes } -- `strokes` is the ink it was made from.
  const [compiled, setCompiled] = useState(null);
  const [compiling, setCompiling] = useState(false);
  const [compileError, setCompileError] = useState("");

  useEffect(() => {
    localStorage.setItem("jupiter-title", title);
  }, [title]);

  const handleCompile = useCallback(async () => {
    setCompiling(true);
    setCompileError("");
    const strokes = page.strokes;
    try {
      const result = await compileNotes(sessionId, [PAGE_ID], title.trim() || "Untitled Notes");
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
  else if (compileError) notice = { tone: "bad", text: compileError };
  else if (result && !result.success) notice = { tone: "bad", text: result.message, log: result.log_tail };
  else if (result && result.message) notice = { tone: "info", text: result.message };
  else if (page.onlyInTab && !page.connected) notice = { tone: "bad", text: "Not connected, and this device has no room left to keep unsent ink. Don't reload or close this tab until the link is back." };
  else if (!page.connected) notice = { tone: "info", text: "Not connected to the backend. Your ink is kept on this device and sent when the link is back." };

  return (
    <div className="app">
      <TitleBlock title={title} onTitleChange={setTitle} sessionId={sessionId} pageId={PAGE_ID}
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
