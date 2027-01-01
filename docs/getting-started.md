[← Back to README](../README.md)

# Getting started

## What you need

- Python 3.10 or newer
- Node 22 or newer
- A LaTeX engine, for PDFs only
- A model checkpoint, for real recognition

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

Put the checkpoint folder in `models/`:

```
models/trocr-large-finetuned-math-captions/      config.json, model.safetensors, tokenizer files, ...
```

For a folder with another name, set `JUPITER_TROCR_MODEL_NAME` (see
[Configuration](configuration.md)). Without a checkpoint the app still runs,
but every line reads as `\square`.

## 3. Install a LaTeX engine

On a Mac, `brew install tectonic` (recommended). On Linux,
`sudo apt install texlive-latex-extra`, which provides `pdflatex`. Without an
engine you can still write, see the preview and download the `.tex`.

## 4. Start the backend

```bash
cd backend
pip install -r requirements.txt
uvicorn app.main:app --host 0.0.0.0 --port 8000
```

The log prints the addresses to open, the LaTeX engine it found and, a few
seconds later, whether the model loaded:

```
Jupiter backend is up.
  This computer:  http://localhost:8000
  iPad (same Wi-Fi):  http://192.168.1.23:8000
  LaTeX engine: tectonic
Loaded trocr-large-finetuned-math-captions in 6.1s -- device=mps, decoding=skip-one, beams=4
```

`--host 0.0.0.0` lets other devices on your network open the app. There is no
login, so only run it on a network you trust.

## 5. Open it on the iPad

1. Put the iPad on the same Wi-Fi as the computer.
2. Open the iPad address from the log in Safari.
3. For a full-screen app, choose *Share → Add to Home Screen*.

## Common problems

| problem | what to do |
|---|---|
| The iPad can't connect | Allow incoming connections for Python in the Mac's firewall settings. |
| The log gives a `:5173` address | `frontend/dist` is missing. Build the frontend, then restart the backend. |
| Every line is □ | The model didn't load. The reason is shown above the preview and in the log. |
| *Compile PDF* finds no LaTeX engine | Install one (step 3) and press it again. |

## See also

- [Using Jupiter](usage.md)
- [Configuration](configuration.md)
- [Development](development.md)
