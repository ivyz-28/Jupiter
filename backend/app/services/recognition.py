"""Recognition: an image of one handwriting line -> LaTeX.

`TrOCRRecognizer` wraps the fine-tuned TrOCR checkpoint in
`models/<trocr_model_name>/`. If the checkpoint or the ML libraries are
missing, `StubRecognizer` stands in so the rest of the app still runs; the UI
shows which one is active (GET /api/health).

Checkpoints trained before the label-shift fix need a different decoding loop
from correctly trained ones. `decoding.py` explains why; which loop a
checkpoint needs is read from `decoding.txt` in its folder.
"""
from __future__ import annotations

import logging
import threading
import time
from abc import ABC, abstractmethod

from PIL import Image

from app.core.config import settings
from app.models.schemas import EngineStatus

logger = logging.getLogger("jupiter.recognition")


class Recognizer(ABC):
    name = "base"

    @abstractmethod
    def recognize_image(self, image: Image.Image) -> tuple[str, float]:
        """Returns (raw model text, confidence in 0..1)."""

    def status(self) -> EngineStatus:
        return EngineStatus(state="ready", engine=self.name)


class StubRecognizer(Recognizer):
    """Placeholder used when the real model can't be loaded."""
    name = "stub"

    def __init__(self, reason: str = ""):
        self.reason = reason

    def recognize_image(self, image: Image.Image) -> tuple[str, float]:
        return r"\square", 0.0

    def status(self) -> EngineStatus:
        return EngineStatus(state="stub", engine=self.name, detail=self.reason)


class TrOCRRecognizer(Recognizer):
    name = "trocr"

    def __init__(self):
        import torch
        from transformers import TrOCRProcessor, VisionEncoderDecoderModel

        from app.services import decoding

        path = settings.model_path
        started = time.time()
        # use_fast=False: these checkpoints ship only the slow tokenizer files
        # (vocab.json + merges.txt), which is also why transformers must be < 5.
        self.processor = TrOCRProcessor.from_pretrained(str(path), use_fast=False)
        self.model = VisionEncoderDecoderModel.from_pretrained(str(path), low_cpu_mem_usage=True)
        self.model.eval()
        self._torch = torch
        self._decoding = decoding
        self._lock = threading.Lock()       # one decode at a time

        tokenizer = self.processor.tokenizer
        self.mode = {1: decoding.STANDARD, 2: decoding.SKIP_ONE}.get(settings.label_shift) \
            or decoding.read_mode(path)
        # Checkpoints from the training scripts start the decoder with <s>. A
        # stock TrOCR checkpoint in standard mode uses whatever its config says.
        self.start_token_id = tokenizer.bos_token_id
        if self.mode == decoding.STANDARD and self.model.config.decoder_start_token_id is not None:
            self.start_token_id = self.model.config.decoder_start_token_id
        self.token_strings = tokenizer.convert_ids_to_tokens(list(range(len(tokenizer))))

        self.device = self._pick_device()
        logger.info("Loaded %s in %.1fs -- device=%s, decoding=%s, beams=%d",
                    path.name, time.time() - started, self.device, self.mode, settings.num_beams)

    # -- device ---------------------------------------------------------
    def _pick_device(self) -> str:
        torch = self._torch
        wanted = settings.device.lower()
        if wanted == "auto":
            candidates = []
            if torch.cuda.is_available():
                candidates.append("cuda")
            if getattr(torch.backends, "mps", None) is not None and torch.backends.mps.is_available():
                candidates.append("mps")
            candidates.append("cpu")
        else:
            candidates = [wanted] if wanted == "cpu" else [wanted, "cpu"]
        for device in candidates:
            try:
                self.model.to(device)
                if device != "cpu":
                    # Run one tiny decode: an accelerator that can't run this
                    # model should fail here, not on the user's first line.
                    self._decode(Image.new("RGB", (64, 32), "white"), device=device, max_new_tokens=2, num_beams=1)
                return device
            except Exception as exc:  # noqa: BLE001 -- any failure means "try the next device"
                logger.warning("Device %s unusable (%s); trying the next one.", device, exc)
        self.model.to("cpu")
        return "cpu"

    # -- inference ------------------------------------------------------
    def _decode(self, image: Image.Image, *, device: str, max_new_tokens: int, num_beams: int):
        tokenizer = self.processor.tokenizer
        pixel_values = self.processor(images=image, return_tensors="pt").pixel_values.to(device)
        return self._decoding.decode(
            self.model, pixel_values,
            mode=self.mode,
            start_token_id=self.start_token_id,
            eos_token_id=tokenizer.eos_token_id,
            pad_token_id=tokenizer.pad_token_id,
            num_beams=num_beams,
            max_new_tokens=max_new_tokens,
            token_strings=self.token_strings,
        )

    def recognize_image(self, image: Image.Image) -> tuple[str, float]:
        with self._lock:
            result = self._decode(image.convert("RGB"), device=self.device,
                                  max_new_tokens=settings.max_new_tokens, num_beams=settings.num_beams)
        text = self.processor.tokenizer.decode(result.token_ids, skip_special_tokens=True)
        return text, result.confidence

    def status(self) -> EngineStatus:
        detail = ""
        if self.mode == self._decoding.SKIP_ONE:
            detail = ("This checkpoint was trained with the label-shift bug and is read with "
                      "skip-one decoding; long or nested expressions may come out wrong.")
        return EngineStatus(state="ready", engine=self.name, device=self.device, decoding=self.mode, detail=detail)


# ---------------------------------------------------------------------------
# One shared recognizer, loaded once (in the background at startup).
# ---------------------------------------------------------------------------
_recognizer: Recognizer | None = None
_load_lock = threading.Lock()
_loading = False


def get_recognizer() -> Recognizer:
    """The shared recognizer; loads it on first use. Never raises: if the real
    model can't be loaded the stub is returned and the reason is logged."""
    global _recognizer, _loading
    if _recognizer is not None:
        return _recognizer
    with _load_lock:
        if _recognizer is None:
            _loading = True
            try:
                path = settings.model_path
                if not (path / "config.json").exists():
                    raise FileNotFoundError(f"no checkpoint at {path}")
                _recognizer = TrOCRRecognizer()
            except Exception as exc:  # noqa: BLE001 -- anything at all -> stub, loudly
                logger.warning("Real recognizer unavailable (%s: %s). Using the stub: recognition "
                               "returns placeholders.", type(exc).__name__, exc)
                _recognizer = StubRecognizer(reason=f"{type(exc).__name__}: {exc}")
            finally:
                _loading = False
    return _recognizer


def set_recognizer(recognizer: Recognizer | None) -> None:
    """Replace the shared recognizer (tests, or swapping models at runtime)."""
    global _recognizer
    _recognizer = recognizer


def engine_status() -> EngineStatus:
    if _recognizer is not None:
        return _recognizer.status()
    if _loading:
        return EngineStatus(state="loading", engine="trocr", detail="Loading the recognition model...")
    return EngineStatus(state="loading", engine="trocr", detail="Model not loaded yet.")


def preload_in_background() -> None:
    threading.Thread(target=get_recognizer, name="jupiter-model-load", daemon=True).start()
