[← Back to README](../README.md)

# Configuration

Set these as environment variables, or in a `.env` file in `backend/` (the
folder you start the server from). Every name starts with `JUPITER_`:

```bash
JUPITER_NUM_BEAMS=1 uvicorn app.main:app --host 0.0.0.0 --port 8000
```

Restart the backend after a change. `.env` is ignored by git.

## Recognition

| variable | default | |
|---|---|---|
| `JUPITER_TROCR_MODEL_NAME` | `trocr-large-finetuned-math-captions` | checkpoint folder inside `models/` |
| `JUPITER_MODELS_DIR` | `models/` | where checkpoint folders live |
| `JUPITER_DEVICE` | `auto` | `auto` tries cuda, then mps (Apple GPU), then cpu |
| `JUPITER_NUM_BEAMS` | `4` | 1 = greedy, a little faster |
| `JUPITER_MAX_NEW_TOKENS` | `160` | longest output for one line |
| `JUPITER_LABEL_SHIFT` | `0` | 0 = from `decoding.txt`, 1 = standard, 2 = skip-one; see [Recognition](recognition.md#two-ways-of-decoding) |
| `JUPITER_PRELOAD_MODEL` | `true` | load the model at startup rather than on first use |
| `JUPITER_RECOGNITION_DEBOUNCE_SECONDS` | `1.0` | pause in the writing before recognition runs |

## LaTeX

| variable | default | |
|---|---|---|
| `JUPITER_PREFERRED_LATEX_ENGINE` | `tectonic` | falls back to `pdflatex` |
| `JUPITER_COMPILE_TIMEOUT_SECONDS` | `60` | time limit for each LaTeX run |

## Server and files

| variable | default | |
|---|---|---|
| `JUPITER_PORT` | `8000` | only the port shown in the startup log; `uvicorn --port` sets the real one, so change both |
| `JUPITER_HOST` | `0.0.0.0` | currently has no effect; use `uvicorn --host` |
| `JUPITER_ALLOW_ORIGIN_REGEX` | localhost, IP addresses and `.local` names | origins allowed to call the API |
| `JUPITER_OUTPUTS_DIR` | `data/outputs/` | compiled PDFs and `.tex` files |
| `JUPITER_PAGES_FILE` | `data/pages.db` | your saved handwriting; ignored by git |
| `JUPITER_FRONTEND_DIST_DIR` | `frontend/dist/` | the built frontend |

An older `pages.db` is copied next to itself, as `pages.db.before-notebooks` or
`pages.db.before-pages`, before it is changed. That needs free space about the
size of the file.

The settings are defined in `backend/app/core/config.py`.

## See also

- [Getting started](getting-started.md)
- [Recognition](recognition.md)
