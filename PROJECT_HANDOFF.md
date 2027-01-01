# Jupiter — Project Handoff

**What this file is:** the whole context in one place, so a fresh Claude
conversation (or a collaborator) can pick the project up cold. `README.md`
says how to run things; this says what exists, why, and what is known.

Last updated: 15 November 2026. Renamed from InkTeX Notes to Jupiter on 24 December 2026.

---

## 1. The project

**Jupiter** turns handwriting into LaTeX as you write: Apple Pencil (or
mouse) on an iPad/laptop browser, a live typeset copy under the writing, and
downloads of the handwriting PNG, the compiled PDF and the `.tex` source.
For engineering, physics and maths.

It grew out of **Math2LaTeX** (github.com/wz-ml/Math2LaTeX, cloned on the Mac
at `~/Math2LaTeX`): a TrOCR model fine-tuned in two stages, Stage 1 on
rendered im2latex-100k, Stage 2 on handwritten CROHME. The checkpoint from
those runs is `trocr-large-finetuned-math-captions` (2.2 GB, in
`jupiter/models/`).

Design metaphor: a **carbonless duplicate lab notebook** (graph-paper
original sheet, canary duplicate ply, dashed kraft perforation seam,
engineering title block). See §6.

---

## 2. State as of 15 Nov 2026

### The recognition model

* **Root cause of the garbled output, found and proven:** the label-shift bug
  in transformers 4.5x (`VisionEncoderDecoderModel` shifts labels, then its
  default `ForCausalLMLoss` shifts them again). Both training stages learned
  "predict the token after next". Ordinary decoding therefore drops every
  other token (`1+1=2 → 1 1 2`, `\sqrt → \rt`). The losses looked excellent
  (0.02) partly because padding (pad id 1, labels padded to 256/512) was
  never masked out of the loss.
* The earlier diagnosis (class imbalance of rare commands) and its
  rarity-weighted sampler were wrong; the sampler is removed.
* Proof: `Math2LaTeX/scripts/verify_label_shift_bug.py` trains toy models
  on CPU: the old loss + `generate` = 2.5% exact; old loss + skip-one
  decoding = 100%; fixed loss + `generate` = 100%; old model + 400 steps of
  the fixed loss = 100% (the basis for `--repair`).
* **Existing checkpoint, read with skip-one decoding in the app:** 4 of 8
  real handwriting samples exactly right (3+5, 28x+15, 128+32x²=15x, e=mc²),
  ω₀=2π/T₀ structurally right (`w_{0} = \frac{2 x}{T_{0}}`), the nested
  roots and the Fourier integral garbled. Ordinary decoding: 0 of 8. Beam
  width, length penalty and input stroke thickness were swept: flat.
* **Fixed training scripts are written and smoke-tested but have not been
  run on real data.** Next step for quality: `finetune_TrOCR.py --repair`
  on Colab (docs/training.md has the commands).

### The app

Rewritten and tested in November 2026:
* backend: 126 fast tests (pytest, under a minute) + 9 opt-in real-model
  tests; also passes on the Mac's Python 3.10.
* frontend: builds; unit tests for stroke geometry; exercised end to end
  in Chromium with a scripted recognizer (draw, live recognition, KaTeX,
  invalid line fallback, sketch, compile, stale-download guard, eraser,
  undo, reload restore, portrait layout, clear).
* Not verified: a physical iPad session; the Apple-GPU (`mps`) path (it
  self-tests at load and falls back to CPU if it fails).

---

## 3. How recognition works now

```
strokes ──segmentation──▶ lines (pen) + diagrams (sketch)
line ──ink.render_for_model──▶ black-on-white image in the CROHME training style
image ──TrOCRRecognizer──▶ decoding.decode (standard | skip-one) ──▶ raw text
raw ──latex_cleanup.clean_math──▶ math body ──▶ KaTeX preview / LaTeX document
```

* **Segmentation** (`segmentation.py`): pen strokes are grouped into lines by
  vertical gaps relative to the writer's symbol size (0.4 × upper-quartile
  stroke height, clamped 8–40 CSS px). **Fractions:** a numerator and
  denominator sit 0.6–1.4 symbol heights from the bar (measured on real
  handwriting), past that threshold, so a fraction bar (≥1.5 symbol heights
  wide, flat, ink within 1.75 symbol heights above and below) holds them
  together, unless the ink above/below is mostly not fraction parts (a long
  minus between two lines of writing). Before this fix every handwritten
  fraction was split into three "lines", which made q3/q4/q6 hopeless
  regardless of the model.
* **Model input** (`ink.py`): the ink scaled into a 451×336 box, 2.8 px black
  lines, 10 px margin, 3× supersampled. This imitates the matplotlib
  renders of CROHME ink the model was trained on.
* **Decoding** (`decoding.py`, shared verbatim with Math2LaTeX/scripts):
  own greedy/beam loop with a KV cache. `skip-one`: decoder input is
  `[<s>, <s>, t1, …]` cut so the last input is t(k−2), plus two repair rules
  (pool BPE spacing variants `x`/`Ġx`; forbid immediate repeats except
  brackets). `standard`: `[<s>, t1, …]`. Mode from `decoding.txt` in the
  checkpoint folder; absent → skip-one.
* **Clean-up** (`latex_cleanup.py`): strips `$`/`\[`, collapses spaces,
  balances braces and `\left`/`\right`, and fixes two slips that are never
  right as written: `\x` (stranded backslash before one letter) → `x`;
  `\times` with no operand (`28 \times + 15`) → `x`.
* **Compile safety net** (`compiler.py`): if the document fails, each math
  line is compiled alone and the failing ones are set as boxed source text,
  so a PDF always comes out (when a LaTeX engine exists).

---

## 4. Math2LaTeX training scripts (fixed, Nov 2026)

In `~/Math2LaTeX/scripts/` (working tree, not committed):

| file | |
|---|---|
| `training_common.py` | the fixed loss (`caption_loss`), GPU/precision detection, warm-up + cosine schedule, gradient clipping, evaluation by `model.generate` (exact match + character error rate), handwriting-picture check, Drive checkpointing with rolling backup and resume, `decoding.txt` |
| `train_TrOCR.py` | Stage 1 → `Math2LaTeX-checkpoints/trocr-large-rendered-im2latex-v2` |
| `finetune_TrOCR.py` | Stage 2 → `…-math-captions-v2`; `--repair` starts from the old checkpoint → `…-math-captions-repaired` |
| `evaluate_checkpoint.py` | reads the handwriting pictures (and optionally CROHME/im2latex val) in either or both decoding modes; replaces `diagnose_operators.py` / `diagnose_stage1.py` |
| `decoding.py` | same file as the app's |
| `verify_label_shift_bug.py` | toy proof of the bug and both fixes |

Also updated: `utils/latex.py` (blank-image guard in `crop_to_formula`),
`setup.sh` (per-file Zenodo downloads, builds the `processed_*.lst` files).

New save folders on purpose: the old runs' `epoch_completed.txt` would
otherwise make a new run think it had already finished. All scripts take
`--max-steps/--eval-samples/--epochs` for a quick smoke test before spending
GPU time; they were smoke-tested on a miniature copy of the repo (tiny model,
real tokenizer): fresh run, resume, both Stage 2 starting points, evaluator.

Training gotchas that still apply: `transformers<5` and `use_fast=False`;
persist optimizer/scheduler/scaler/history to Drive every epoch; bf16 on
A100/L4, fp16 + GradScaler on T4; gradient checkpointing on small GPUs; the
im2latex Zenodo bulk endpoint is dead (per-file downloads).

---

## 5. Key decisions

| decision | why |
|---|---|
| Backend address from `window.location.hostname`; backend binds 0.0.0.0; CORS by regex for LAN origins | the iPad and laptop see the server at different addresses; no config on either |
| Backend also serves `frontend/dist` | one process and one URL on the iPad; `npm run dev` only for UI work |
| Pointer Events, CSS-pixel coordinates, coalesced samples, palm rejection once a pencil is seen | one input path for pencil/touch/mouse; strokes independent of screen density |
| Reconnecting WebSocket that re-sends the whole page on every connect | a backend restart or Wi-Fi blip loses nothing |
| Recognition per line, cached by an id derived from the line's ink | only changed lines go to the model, so a long page stays live |
| Recognition in a worker thread with debounce, re-run if ink changed meanwhile | the event loop never blocks; the preview never shows a stale run as current |
| Stub recognizer instead of a hard model dependency | the app runs (and its tests run) without the 2 GB checkpoint |
| tectonic first, pdflatex fallback; per-line compile isolation | one bad line never costs the whole PDF |
| Diagrams as pictures (`\includegraphics`) | always faithful; TikZ is a later stretch goal |
| In-memory store | single-user LAN app; `store.py` is the swap point for a database |

---

## 6. Design system

Tokens in `frontend/src/index.css`: ink `#20242B`, paper `#FCFBF8`,
duplicate `#FBF3D9`, accent (blueprint blue) `#2C4A6E`, grid `#DCE6EA`, seam
`#B9AE8C`, danger `#8C3B2E`. IBM Plex Mono for all chrome; Source Serif 4 /
KaTeX only in the typeset pane. Sharp 2 px corners. Signature pieces: the
dashed perforation seam and the engineering title block (SESSION / PAGE /
DATE / ENGINE / LINK).

---

## 7. Interfaces

Data contract: `backend/app/models/schemas.py` (Point, Stroke, Region,
RecognitionResult, PageDocument, CompileResult, EngineStatus).

| method | path | |
|---|---|---|
| GET | `/api/health` | `{status, engine:{state, engine, device, decoding, detail}, latex_engine}` |
| POST | `/api/strokes/ingest` | add strokes |
| GET | `/api/strokes/{session}/{page}` | page state |
| POST | `/api/strokes/{session}/{page}/remove` | remove strokes by id |
| DELETE | `/api/strokes/{session}/{page}` | clear page |
| POST | `/api/recognize/{session}/{page}` | recognise now |
| POST | `/api/compile` | `{session_id, page_ids, title, author}` → CompileResult |
| GET | `/api/export/{session}/{page}/handwriting.png`, `/api/export/{session}/pdf`, `/api/export/{session}/tex` | downloads |
| WS | `/ws/{session}/{page}` | see docs/api.md for the message types |

---

## 8. What's next

1. Run `finetune_TrOCR.py --repair` on Colab; check the per-epoch handwriting
   readout; drop the result into `models/` (see docs/training.md).
   Then `JUPITER_REAL_MODEL_STRICT=1` real-model tests should pass in full.
2. Try the app on the iPad for real (LAN, Pencil, PWA install).
3. Multi-page notebooks (one page per session today), persistence.
4. A learned segmenter (Math2LaTeX's Mask R-CNN / Grounding DINO
   experiments) if the geometric one meets layouts it can't handle.
5. TikZ/CircuiTikZ for diagrams.

---

## 9. Working notes

* The cloud sandbox can reset: checkpoint work to `/mnt/user-data/outputs`.
* The Mac link runs commands in a Linux VM (Python 3.10, 4 cores, 4 GB):
  fine for tests and CPU inference, not for `npm install` into the Mac's
  `node_modules` (wrong platform binaries) and not for training.
* Verify by running before shipping: the class-imbalance detour happened
  because a fix was designed from loss curves and spot checks instead of
  from a controlled reproduction.
