"""Run the recognition engine from the command line.

    # pictures of handwriting (any size; each picture is one expression)
    python scripts/recognize_image.py path/to/q1.png path/to/q2.png

    # the recorded handwriting samples, through the app's own pipeline
    # (strokes -> segmentation -> model image -> model -> LaTeX clean-up)
    python scripts/recognize_image.py --samples tests/data/handwriting_samples.json

Run it from the backend/ folder. It uses the same settings as the server
(models/<JUPITER_TROCR_MODEL_NAME>, JUPITER_NUM_BEAMS, JUPITER_DEVICE,
JUPITER_LABEL_SHIFT ...), so what it prints is what the app would show.

Options:
    --beams N          override JUPITER_NUM_BEAMS for this run
    --mode MODE        force the decoding mode: standard | skip-one
    --save-images DIR  also save the exact image the model was shown
"""
from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))     # backend/ on the path

from PIL import Image  # noqa: E402

from app.core.config import settings  # noqa: E402
from app.services.latex_cleanup import clean_math  # noqa: E402


def loose(latex: str) -> str:
    """Spacing and grouping braces removed, for a forgiving comparison:
    `e = m {c^{2}}` and `e=mc^2` both become `e=mc^2`."""
    return "".join(ch for ch in latex if ch not in " {}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("images", nargs="*", help="image files to recognize")
    parser.add_argument("--samples", help="stroke samples JSON (see scripts/png_to_strokes.py)")
    parser.add_argument("--beams", type=int)
    parser.add_argument("--mode", choices=["standard", "skip-one"])
    parser.add_argument("--save-images", help="folder to save the model's input images in")
    args = parser.parse_args()
    if not args.images and not args.samples:
        parser.error("give image files and/or --samples")

    if args.beams is not None:
        settings.num_beams = args.beams
    if args.mode:
        settings.label_shift = 1 if args.mode == "standard" else 2

    from app.services import recognition
    started = time.time()
    recognizer = recognition.get_recognizer()
    status = recognizer.status()
    print(f"engine={status.engine} state={status.state} device={status.device} decoding={status.decoding} "
          f"beams={settings.num_beams} (loaded in {time.time() - started:.1f}s)")
    if status.state != "ready":
        print(f"  {status.detail}")
        return 1
    save_dir = Path(args.save_images) if args.save_images else None
    if save_dir:
        save_dir.mkdir(parents=True, exist_ok=True)

    jobs = []          # (name, expected or None, image)
    for path in args.images:
        jobs.append((Path(path).stem, None, Image.open(path).convert("RGB")))
    if args.samples:
        from app.models.schemas import Stroke
        from app.services.ink import render_for_model
        from app.services.segmentation import get_segmenter
        for name, sample in json.loads(Path(args.samples).read_text()).items():
            strokes = [Stroke.model_validate(s) for s in sample["strokes"]]
            regions = get_segmenter().segment("cli", strokes)
            if len(regions) != 1:
                print(f"{name}: segmented into {len(regions)} lines (expected 1) -- recognizing each")
            by_id = {s.id: s for s in strokes}
            for i, region in enumerate(regions):
                label = name if len(regions) == 1 else f"{name}.{i}"
                jobs.append((label, sample.get("expected"), render_for_model([by_id[k] for k in region.stroke_ids])))

    matches = graded = 0
    for name, expected, image in jobs:
        if save_dir:
            image.save(save_dir / f"{name}.png")
        started = time.time()
        raw, confidence = recognizer.recognize_image(image)
        latex = clean_math(raw)
        line = f"{name:8s} {time.time() - started:5.1f}s  conf {confidence:.2f}  {latex}"
        if expected is not None:
            graded += 1
            ok = loose(latex) == loose(expected)
            matches += ok
            line += f"   [{'OK' if ok else 'expected ' + expected}]"
        print(line, flush=True)
    if graded:
        print(f"\n{matches}/{graded} match the expected LaTeX (ignoring spaces and braces)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
