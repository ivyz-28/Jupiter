[← Back to README](../README.md)

# Training

Training runs on Colab from a separate copy of the Math2LaTeX repo with
corrected scripts. Those scripts are not in this repository. Don't use the
older Math2LaTeX training scripts: they have the bug described in
[Recognition](recognition.md#two-ways-of-decoding).

The corrected `train_TrOCR.py` and `finetune_TrOCR.py` compute the loss
themselves (`training_common.caption_loss`), decode real validation images
after every epoch, and write `decoding.txt = standard`.

## Repairing the original checkpoint

This is the quickest route. It was last run in December 2026 and produced
`trocr-large-finetuned-math-captions-repaired`.

**Smoke test first, in a scratch folder.** Without `--save-root`, a smoke test
saves into the real `-repaired` folder and marks epoch 1 as done, so the real
run would skip it.

```bash
mkdir -p /content/smoke
ln -s /content/drive/MyDrive/Math2LaTeX-checkpoints/trocr-large-finetuned-math-captions /content/smoke/
cd scripts
python finetune_TrOCR.py --repair --save-root /content/smoke --max-steps 20 --eval-samples 8 --epochs 1
```

**Then the real run:**

```bash
python finetune_TrOCR.py --repair
```

It saves to `Math2LaTeX-checkpoints/trocr-large-finetuned-math-captions-repaired`
on Drive. After every epoch it prints the validation exact-match rate and its
reading of the handwriting pictures. If that folder already holds finished
epochs, the script resumes from them instead of starting again.

Keep the same GPU type for the whole run, because changing it breaks the
learning-rate schedule.

## Retraining from the start

```bash
python train_TrOCR.py
python finetune_TrOCR.py
```

## Using a new checkpoint

1. Copy only the files the script lists to `models/<folder name>/`. Skip
   `optimizer.pt`, which is about 4 GB.
2. Put `JUPITER_TROCR_MODEL_NAME=<folder name>` in `backend/.env`.
3. Restart the backend. The log names the checkpoint it loaded.

Keep the old folder: changing the setting back returns to it.

## Checking a checkpoint

```bash
python evaluate_checkpoint.py <folder> --compare     # the handwriting pictures, in both decoding modes
python verify_label_shift_bug.py                     # shows the bug and both fixes on a toy model
```

## See also

- [Recognition](recognition.md)
- [Configuration](configuration.md)
