[← Back to README](../README.md)

# Recognition

Jupiter uses a TrOCR model fine-tuned in two stages with the Math2LaTeX
project: first on rendered formulas (im2latex-100k), then on handwritten ones
(CROHME). It needs `torch` and `transformers` below version 5, because the
checkpoint ships only the "slow" tokenizer files, which version 5 can't load.
Both are in `requirements.txt`.

The title block shows which engine is running: `trocr`, or `stub` if the model
couldn't load. For where the files go, see
[Getting started](getting-started.md#2-add-the-model).

## Two ways of decoding

The original checkpoint was trained with a bug. Under transformers 4.5x,
`VisionEncoderDecoderModel(..., labels=...).loss` shifts the labels one
position, and then its default `ForCausalLMLoss` shifts them again. The model
learned "given the tokens up to t(k-1), predict t(k+1)". Ordinary decoding then
drops every other token: `1+1=2 → 1 1 2`, `\sqrt → \rt`.

So `backend/app/services/decoding.py` has two modes:

- **standard**: ordinary decoding, for correctly trained checkpoints.
- **skip-one**: feeds the decoder its own output one step late, which is what
  the original checkpoint saw in training. It adds two repairs (spacing
  variants of a symbol pool their probability, and a symbol may not repeat
  itself immediately except brackets).

`decoding.txt` in the checkpoint folder names the mode. No file means
skip-one. `JUPITER_LABEL_SHIFT` overrides it, see
[Configuration](configuration.md#recognition).

Skip-one predicts each token without seeing the one just before it, so long or
nested expressions still go wrong. Retraining with the corrected loss fixes
the cause, see [Training](training.md).

## What the original checkpoint reads

Measured on 15 November 2026, on the eight handwriting samples from the
Math2LaTeX repo, replayed as pen strokes through the whole app. Four of the
eight were right. Ordinary decoding got none.

| sample | app output | |
|---|---|---|
| 3+5 | `3+ 5` | ✓ |
| 28x+15 | `28 x + 15` | ✓ |
| 128+32x²=15x | `128 + 32 x^2 = 15 x` | ✓ |
| e=mc² | `e = m {c^{2}}` | ✓ |
| ω₀ = 2π/T₀ | `w_{0} = \frac{2 x}{T_{0}}` | structure right, ω and π misread |
| √(25.6t)/5², √(x+√(28−3))/15, Fourier integral | garbled inside | ✗ |

These results are for the original checkpoint. The one you can download,
[jupiter-trocr](https://huggingface.co/IvyZ/jupiter-trocr), is the retrained one
and uses standard decoding.

## Known mix-ups

The model can read ω as w, and capital X as x. Check those symbols in the
typeset copy.

## See also

- [Training](training.md)
- [Development](development.md#real-model-tests), for running these samples yourself
