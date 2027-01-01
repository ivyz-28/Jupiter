[← Back to README](../README.md)

# Architecture

A React frontend captures ink and shows the typeset copy. A FastAPI backend
reads the ink and compiles the PDF. They share one WebSocket per page.

```mermaid
graph TD
    Ink[Browser: pen and sketch strokes] -->|WebSocket| Store[store.py: pages saved to SQLite]
    Store --> Seg[segmentation.py: lines and diagrams]
    Seg -->|each line| Img[ink.py: model input image]
    Img --> Rec[recognition.py and decoding.py: TrOCR]
    Rec --> Clean[latex_cleanup.py: LaTeX that can be typeset]
    Clean -->|WebSocket| Preview[Browser: KaTeX preview]
    Clean --> Tex[latex_assembly.py: .tex]
    Seg -->|diagrams, as pictures| Tex
    Tex --> Pdf[compiler.py: .pdf]
```

- Recognition waits for a pause in the writing, then runs in a worker thread.
  If you wrote more meanwhile, it runs again.
- Results are cached per line, so only changed lines go to the model.
- The browser only sends what was added or removed, never the whole page. It
  keeps each change until the backend confirms it. On reconnecting it fetches
  the saved page, applies the changes still waiting and sends them again.
- If the document won't compile, each line is tried alone and the failing ones
  are set as boxed source text.

Notebooks and ink are saved in `data/pages.db` (SQLite) as they change; recognition results
are kept in memory only. See
[Using Jupiter](usage.md#where-your-notes-are-kept).

## Code layout

```
backend/
  app/
    main.py                 app, CORS, startup log, serves frontend/dist
    core/config.py          settings (JUPITER_* variables)
    models/schemas.py       Stroke, Region, RecognitionResult, ... (the shared contract)
    api/                    notebooks.py, strokes.py, recognize.py, compile.py, export.py, ws.py
    services/
      segmentation.py       strokes -> lines of maths (fraction-aware) and diagrams
      ink.py                strokes -> model input image (training style) / colour PNG
      recognition.py        TrOCR wrapper: device choice, decoding mode, stub fallback
      decoding.py           standard and skip-one decoding (greedy / beam)
      latex_cleanup.py      raw model text -> maths that can be typeset
      pipeline.py           segment -> recognise (cached per line) -> clean up
      live.py               per-page WebSocket channel with debounce
      latex_assembly.py     regions -> .tex
      compiler.py           .tex -> .pdf, isolating lines that won't typeset
      store.py              notebooks and pages, saved to data/pages.db
  scripts/                  recognize_image.py, png_to_strokes.py
  tests/
frontend/
  src/
    App.jsx                 notebook list or open page, chosen by the address (#id/page)
    hooks/usePage.js        one page's ink, WebSocket, reconnect, undo
    components/
      NotebookList.jsx      the first screen
      Notebook.jsx          an open notebook: name and page turning
      Sheet.jsx             one page: compile, notices, downloads
      WritePane, DuplicatePane (KaTeX), Toolbar, TitleBlock, PerforationSeam
    lib/                    api.js, ink.js, pointerEvents.js
      outbox.js             changes not yet saved by the backend, kept in the browser
models/                     checkpoints (not in git)
```

## See also

- [API](api.md)
- [Recognition](recognition.md)
- [Development](development.md)
