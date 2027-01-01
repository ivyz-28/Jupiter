"""The recognizer wrapper, exercised with a tiny random-weight checkpoint that
uses the real tokenizer files (so loading, device choice, decoding mode and
text decoding all run for real, in a second, without the 2 GB weights)."""
import shutil

import pytest
from PIL import Image

from app.core.config import settings
from app.services import decoding, recognition

from .conftest import REPO_ROOT

TOKENIZER_FILES = ["vocab.json", "merges.txt", "tokenizer_config.json", "special_tokens_map.json",
                   "preprocessor_config.json"]
REAL_CHECKPOINT = REPO_ROOT / "models" / "trocr-large-finetuned-math-captions"


@pytest.fixture(scope="module")
def tiny_checkpoint(tmp_path_factory):
    if not all((REAL_CHECKPOINT / name).exists() for name in TOKENIZER_FILES):
        pytest.skip("tokenizer files not found under models/ -- put a checkpoint there to run these")
    torch = pytest.importorskip("torch")
    transformers = pytest.importorskip("transformers")

    folder = tmp_path_factory.mktemp("models") / "tiny"
    folder.mkdir()
    for name in TOKENIZER_FILES:
        shutil.copy(REAL_CHECKPOINT / name, folder / name)
    torch.manual_seed(0)
    encoder = transformers.ViTConfig(image_size=384, patch_size=32, hidden_size=32, num_hidden_layers=1,
                                     num_attention_heads=2, intermediate_size=64)
    decoder = transformers.TrOCRConfig(vocab_size=50265, d_model=32, decoder_layers=1, decoder_attention_heads=2,
                                       decoder_ffn_dim=64, max_position_embeddings=128,
                                       cross_attention_hidden_size=32)
    config = transformers.VisionEncoderDecoderConfig.from_encoder_decoder_configs(encoder, decoder)
    model = transformers.VisionEncoderDecoderModel(config)
    model.config.decoder_start_token_id = 0
    model.config.pad_token_id = 1
    model.save_pretrained(folder)
    return folder


@pytest.fixture
def use_tiny(tiny_checkpoint, monkeypatch):
    monkeypatch.setattr(settings, "models_dir", tiny_checkpoint.parent)
    monkeypatch.setattr(settings, "trocr_model_name", tiny_checkpoint.name)
    monkeypatch.setattr(settings, "device", "cpu")
    monkeypatch.setattr(settings, "max_new_tokens", 12)
    monkeypatch.setattr(settings, "label_shift", 0)
    recognition.set_recognizer(None)
    marker = tiny_checkpoint / decoding.MARKER_FILE
    marker.unlink(missing_ok=True)
    yield tiny_checkpoint
    marker.unlink(missing_ok=True)


def test_missing_checkpoint_falls_back_to_the_stub(monkeypatch, tmp_path):
    monkeypatch.setattr(settings, "models_dir", tmp_path)
    recognition.set_recognizer(None)
    recognizer = recognition.get_recognizer()
    assert isinstance(recognizer, recognition.StubRecognizer)
    assert recognizer.recognize_image(Image.new("RGB", (50, 20), "white")) == (r"\square", 0.0)
    status = recognition.engine_status()
    assert status.state == "stub" and "no checkpoint" in status.detail


def test_unmarked_checkpoint_is_read_with_skip_one_decoding(use_tiny):
    recognizer = recognition.get_recognizer()
    assert isinstance(recognizer, recognition.TrOCRRecognizer)
    assert recognizer.mode == decoding.SKIP_ONE and recognizer.device == "cpu"
    text, confidence = recognizer.recognize_image(Image.new("RGB", (200, 60), "white"))
    assert isinstance(text, str) and 0.0 <= confidence <= 1.0
    status = recognition.engine_status()
    assert (status.state, status.engine, status.decoding) == ("ready", "trocr", "skip-one")
    assert "label-shift" in status.detail


def test_marked_checkpoint_is_read_with_standard_decoding(use_tiny):
    decoding.write_mode(use_tiny, decoding.STANDARD)
    recognizer = recognition.get_recognizer()
    assert recognizer.mode == decoding.STANDARD
    assert recognition.engine_status().detail == ""
    recognizer.recognize_image(Image.new("RGB", (200, 60), "white"))


def test_setting_overrides_the_marker(use_tiny, monkeypatch):
    decoding.write_mode(use_tiny, decoding.STANDARD)
    monkeypatch.setattr(settings, "label_shift", 2)
    assert recognition.get_recognizer().mode == decoding.SKIP_ONE


def test_decoding_matches_the_library_for_a_standard_checkpoint(use_tiny):
    """For a correctly trained checkpoint our loop must agree with transformers' own
    generate() -- same tokens, greedy."""
    import torch
    decoding.write_mode(use_tiny, decoding.STANDARD)
    recognizer = recognition.get_recognizer()
    image = Image.effect_noise((384, 384), 60).convert("RGB")
    pixel_values = recognizer.processor(images=image, return_tensors="pt").pixel_values
    ours = decoding.decode(recognizer.model, pixel_values, mode=decoding.STANDARD, start_token_id=0,
                           eos_token_id=2, pad_token_id=1, num_beams=1, max_new_tokens=12)
    with torch.no_grad():
        theirs = recognizer.model.generate(pixel_values, max_new_tokens=12, num_beams=1, do_sample=False,
                                           decoder_start_token_id=0, eos_token_id=2, pad_token_id=1)
    reference = [t for t in theirs[0].tolist()[1:] if t not in (1, 2)]
    assert ours.token_ids == reference[:len(ours.token_ids)] and len(ours.token_ids) > 0


def test_an_unusable_device_falls_back_to_cpu(use_tiny, monkeypatch):
    monkeypatch.setattr(settings, "device", "cuda:7")
    assert recognition.get_recognizer().device == "cpu"
