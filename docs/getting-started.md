[← Back to README](../README.md)

# Getting started

## What you need

- Python 3.10 or newer
- Node 22 or newer
- A LaTeX engine, for PDFs only
- About 2.2 GB of free space for the model

## 1. Build the frontend

```bash
cd frontend
npm install
npm run build
```

This makes `frontend/dist`. It is not in git, so build it after a fresh clone
and again whenever the frontend changes. Build it before starting the backend,
which only looks for it at startup.

## 2. Add the model

The model is [jupiter-trocr on Hugging Face](https://huggingface.co/IvyZ/jupiter-trocr),
a 2.2 GB download, free for non-commercial use. From the main Jupiter folder:

```bash
pip install -r backend/requirements.txt          # also installs the hf command
hf download IvyZ/jupiter-trocr --local-dir models/jupiter-trocr
echo "JUPITER_TROCR_MODEL_NAME=jupiter-trocr" >> backend/.env
```

The last line tells Jupiter which folder in `models/` to use (see
[Configuration](configuration.md)). Keep every file you downloaded, including
`decoding.txt`. Without a model the app still runs, but every line reads as
`\square`.

## 3. Install a LaTeX engine

On a Mac, `brew install tectonic` (recommended). On Linux,
`sudo apt install texlive-latex-extra`, which provides `pdflatex`. Without an
engine you can still write, see the preview and download the `.tex`.

## 4. Start the backend

```bash
cd backend
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

The log prints the addresses to open, the LaTeX engine it found and, a few
seconds later, whether the model loaded:

```
Jupiter backend is up.
  This computer:  http://localhost:8000
  iPad (same Wi-Fi):  http://192.168.1.23:8000
  LaTeX engine: tectonic
Loaded jupiter-trocr in 6.1s -- device=mps, decoding=standard, beams=4
```

`--host 0.0.0.0` lets other devices on your network open the app. There is no
login, so only run it on a network you trust.

## 5. Open it on the iPad

1. Put the iPad on the same Wi-Fi as the computer.
2. Open the iPad address from the log in Safari.
3. For a full-screen app, choose *Share → Add to Home Screen*.

If something goes wrong, see [the table in the README](../README.md#if-something-goes-wrong).

## See also

- [Using Jupiter](usage.md)
- [Configuration](configuration.md)
- [Development](development.md)
