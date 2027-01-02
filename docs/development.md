[← Back to README](../README.md)

# Development

## Dev server

Run the backend as in [Getting started](getting-started.md), then in a second
terminal:

```bash
cd frontend
npm run dev          # http://localhost:5173 and http://<laptop-ip>:5173
```

The page reloads as you edit. It expects the backend on port 8000 of the same
machine. Run `npm run build` when you finish, because the backend on port 8000
serves the built copy.

## Tests

```bash
cd backend
pip install -r requirements-dev.txt
python -m pytest

cd ../frontend
npm test             # ink, lasso, shapes, zoom, pages and unsent changes
```

The backend tests use a scripted fake model, so they pass without a checkpoint.
Tests that need a LaTeX engine or the checkpoint's tokenizer files are skipped
when those are missing. Add `-rs` to see what was skipped.

### Real-model tests

These run the checkpoint in `models/` on recorded handwriting. From `backend/`:

```bash
JUPITER_REAL_MODEL_TESTS=1 python -m pytest tests/test_real_model.py -v
python scripts/recognize_image.py --samples tests/data/handwriting_samples.json   # the same, as a readable table
```

`scripts/png_to_strokes.py` turns pictures of handwriting into stroke data for
new samples.

## See also

- [Architecture](architecture.md)
- [Recognition](recognition.md)
