# Jupiter

Handwritten notes → LaTeX PDF, live, for engineering, physics and maths.
Write with an Apple Pencil (or a mouse); each line you write is typeset on
the canary "duplicate ply" a second after you stop; download the
handwriting, the PDF and the `.tex` source.

The look is a carbonless duplicate lab notebook: you write on the original
sheet (graph paper) and a clean typeset copy appears on the tinted ply
below the perforation seam.

---

## Running it (laptop + iPad on the same Wi-Fi)

**1. Backend** (Python 3.10+):

```bash
cd backend
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

The log prints the addresses to open, which LaTeX engine it found, and
(after a few seconds) whether the recognition model loaded:

```
Jupiter backend is up.
  This computer:  http://localhost:8000
  iPad (same Wi-Fi):  http://192.168.1.23:8000
  LaTeX engine: tectonic
Loaded trocr-large-finetuned-math-captions in 6.1s -- device=mps, decoding=skip-one, beams=4
```

**2. Frontend.** Either let the backend serve the built app (nothing else
to run, open `http://<laptop-ip>:8000`), or run the dev server while you
change the UI:

```bash
cd frontend
npm install          # needed once, and again after this update (adds KaTeX)
npm run dev          # http://localhost:5173 and http://<laptop-ip>:5173
npm run build        # refreshes frontend/dist, which the backend serves on :8000
```

On the iPad open Safari at the address the backend printed, then *Share →
Add to Home Screen* for a full-screen app. If the iPad can't connect, allow
incoming connections for Python/Node in the Mac's firewall settings.

**3. A LaTeX engine** for the PDF: `brew install tectonic` (recommended) or
any TeX Live with `pdflatex`. Without one, everything except *Compile PDF*
still works.

### Using it

* **Pen** writes maths; each line is recognised on its own. Fractions,
  limits and superscripts stay with their line.
* **Sketch** draws diagrams: kept as pictures, placed in the PDF in order.
* **Eraser** removes whole strokes. **Undo** and **Clear** do what they say.
* **Recognize** re-reads the page now (it also happens automatically one
  second after you stop writing). **Compile PDF** typesets everything;
  a line the model got so wrong that LaTeX can't typeset it is shown boxed
  as source text instead of breaking the PDF.
* The title block shows which engine is running (`trocr`, or `stub` if the
  model couldn't load, with the reason).

---

## The recognition engine

The model is the two-stage TrOCR checkpoint from the Math2LaTeX repo
(Stage 1: rendered im2latex-100k, Stage 2: handwritten CROHME). It lives in

```
models/trocr-large-finetuned-math-captions/      config.json, model.safetensors, tokenizer files, ...
```

and needs `torch` and `transformers<5` (both in `requirements.txt`; the
tokenizer only ships the "slow" files, which transformers 5 can't load).
Without a checkpoint the app runs with a stub that returns `\square`.

### Why the old checkpoint garbled everything, and what the app does about it

Under transformers 4.5x, `VisionEncoderDecoderModel(..., labels=...).loss`
shifts the labels one position, and then its default `ForCausalLMLoss`
shifts them **again**. Both training stages therefore taught the model "given
the tokens up to t(k-1), predict t(k+1)". Ordinary decoding feeds every token
back in, so you got every other token: `1+1=2 → 1 1 2`, `\sqrt → \rt`. (The
tell-tale line in the Colab log: *"`loss_type=None` was set in the config but
it is unrecognized. Using the default loss: `ForCausalLMLoss`."*)

`backend/app/services/decoding.py` reads such checkpoints with **skip-one
decoding**: it feeds the decoder its own output one step late, which is
exactly what it saw in training, plus two repairs (spacing variants of a
symbol pool their probability; a symbol may not repeat itself immediately
except brackets) and beam search. Which decoding a checkpoint needs is
recorded in `decoding.txt` inside its folder; no file means it came from the
old scripts and gets skip-one. `JUPITER_LABEL_SHIFT=1` (standard) or `=2`
(skip-one) overrides that.

Measured on the eight handwriting samples from the Math2LaTeX repo, replayed
as pen strokes through the whole app (`tests/test_real_model.py`), with the
old checkpoint:

| sample | app output | |
|---|---|---|
| 3+5 | `3+ 5` | ✓ |
| 28x+15 | `28 x + 15` | ✓ |
| 128+32x²=15x | `128 + 32 x^2 = 15 x` | ✓ |
| e=mc² | `e = m {c^{2}}` | ✓ |
| ω₀ = 2π/T₀ | `w_{0} = \frac{2 x}{T_{0}}` | structure right, ω and π misread |
| √(25.6t)/5², √(x+√(28−3))/15, Fourier integral | garbled inside | ✗ |

Ordinary decoding of the same checkpoint gets 0 of 8. Beam width (1–8),
length penalty and the stroke thickness of the model's input image were
swept; the current settings are on the plateau, so the remaining errors are
the checkpoint's limit. Skip-one decoding predicts each token without
seeing the one just before it, which is what breaks nested expressions.
**The cure is to retrain with the fixed scripts** (below); the app picks up
a fixed checkpoint automatically.

### Retraining with the fixed scripts (Math2LaTeX repo, Colab)

The fixed `scripts/train_TrOCR.py` and `scripts/finetune_TrOCR.py` compute
the loss themselves (`training_common.caption_loss`: decoder input
`<s> t1 … tn`, target `t1 … </s>`, padding ignored), evaluate each epoch by
actually decoding validation images, and write `decoding.txt = standard`.

Quickest route, starting from the checkpoint you already have on Drive:

```bash
cd scripts
python finetune_TrOCR.py --repair --max-steps 20 --eval-samples 8 --epochs 1   # 2-minute smoke test
python finetune_TrOCR.py --repair                                               # the real run
```

It saves to `Math2LaTeX-checkpoints/trocr-large-finetuned-math-captions-repaired`
and prints, after every epoch, the validation exact-match rate and its
reading of the eight handwriting pictures. Copy only the files it lists
(not `optimizer.pt`, 4 GB) to `models/trocr-large-finetuned-math-captions-repaired/`
here and start the backend with

```bash
JUPITER_TROCR_MODEL_NAME=trocr-large-finetuned-math-captions-repaired uvicorn app.main:app --host 0.0.0.0 --port 8000
```

(or put `JUPITER_TROCR_MODEL_NAME=...` in `backend/.env`). For a clean
retrain instead: `python train_TrOCR.py`, then `python finetune_TrOCR.py`.
`python evaluate_checkpoint.py <folder> --compare` shows how any checkpoint
reads the handwriting pictures in both decoding modes, and
`python verify_label_shift_bug.py` reproduces the bug and both fixes on a
toy model in three minutes on a laptop.

---

## Settings

Environment variables (or `backend/.env`), all prefixed `JUPITER_`:

| variable | default | |
|---|---|---|
| `TROCR_MODEL_NAME` | `trocr-large-finetuned-math-captions` | folder under `models/` |
| `DEVICE` | `auto` | `auto` tries cuda, then mps (Apple GPU), then cpu |
| `NUM_BEAMS` | `4` | 1 = greedy, a little faster |
| `LABEL_SHIFT` | `0` | 0 = from `decoding.txt`, 1 = standard, 2 = skip-one |
| `RECOGNITION_DEBOUNCE_SECONDS` | `1.0` | pause before live recognition runs |
| `PRELOAD_MODEL` | `true` | load the model at startup rather than on first use |
| `PREFERRED_LATEX_ENGINE` | `tectonic` | falls back to `pdflatex` |
| `PORT` | `8000` | |

---

## Tests

```bash
cd backend
pip install -r requirements-dev.txt
python -m pytest                                  # 135 tests, under a minute, no model needed
JUPITER_REAL_MODEL_TESTS=1 python -m pytest tests/test_real_model.py -v   # the real checkpoint on real handwriting
python scripts/recognize_image.py --samples tests/data/handwriting_samples.json   # same, as a readable table

cd ../frontend
npm test                                          # stroke geometry helpers
```

The fast suite uses a scripted fake model for the pipeline, a tiny random
TrOCR built from the real tokenizer files for the model wrapper, and a
scripted decoder for both decoding modes. `scripts/png_to_strokes.py` turns
pictures of handwriting into stroke data for new real-model tests.

---

## Layout

```
backend/
  app/
    main.py                 app, CORS, startup log, serves frontend/dist
    core/config.py          settings (JUPITER_* variables)
    models/schemas.py       Stroke, Region, RecognitionResult, ... (the shared contract)
    api/                    strokes.py, recognize.py, compile.py, export.py, ws.py
    services/
      segmentation.py       strokes -> lines of maths (fraction-aware) and diagrams
      ink.py                strokes -> model input image (training style) / colour PNG
      recognition.py        TrOCR wrapper: device choice, decoding mode, stub fallback
      decoding.py           standard and skip-one decoding (greedy / beam)
      latex_cleanup.py      raw model text -> math that can be typeset
      pipeline.py           segment -> recognise (cached per line) -> clean up
      live.py               per-page WebSocket channel with debounce
      latex_assembly.py     regions -> .tex
      compiler.py           .tex -> .pdf, isolating lines that won't typeset
      store.py              in-memory pages
  scripts/                  recognize_image.py, png_to_strokes.py
  tests/
frontend/
  src/
    App.jsx                 layout, notices, downloads
    hooks/usePage.js        ink state, WebSocket (reconnects and re-syncs), undo
    components/             WritePane, DuplicatePane (KaTeX), Toolbar, TitleBlock, PerforationSeam
    lib/                    api.js, ink.js, pointerEvents.js
models/                     checkpoints (not in git)
```

### WebSocket protocol (`/ws/{session}/{page}`)

Client → server: `{"type":"sync","strokes":[…]}` (sent on every connect, so
a backend restart loses nothing), `{"type":"add","strokes":[…]}`,
`{"type":"remove","stroke_ids":[…]}`, `{"type":"clear"}`,
`{"type":"recognize"}`.
Server → client: `{"type":"status","engine":{…}}`, `{"type":"recognizing"}`,
`{"type":"recognition","current":true|false,"regions":[…],"results":[…]}`,
`{"type":"error","message":"…"}`.

See `PROJECT_HANDOFF.md` for the design rationale and history.
