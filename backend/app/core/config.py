"""Central settings for the Jupiter backend.

Every value can be overridden with an environment variable prefixed
`JUPITER_` (e.g. `JUPITER_NUM_BEAMS=1`) or in a `.env` file next to where the
server is started.
"""
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

BASE_DIR = Path(__file__).resolve().parent.parent.parent      # backend/
PROJECT_ROOT = BASE_DIR.parent                                 # repo root


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="JUPITER_", env_file=".env", extra="ignore")

    # --- Networking ---
    host: str = "0.0.0.0"          # reachable from the iPad over the LAN, not just localhost
    port: int = 8000
    # The frontend finds the backend from window.location.hostname at runtime,
    # so CORS has to allow any LAN origin rather than one fixed address.
    allow_origin_regex: str = r"http://(localhost|127\.0\.0\.1|\d+\.\d+\.\d+\.\d+|[\w-]+\.local)(:\d+)?"

    # --- Storage ---
    outputs_dir: Path = PROJECT_ROOT / "data" / "outputs"
    pages_file: Path = PROJECT_ROOT / "data" / "pages.db"      # the handwriting itself; never commit it
    frontend_dist_dir: Path = PROJECT_ROOT / "frontend" / "dist"

    # --- Recognition ---
    models_dir: Path = PROJECT_ROOT / "models"
    trocr_model_name: str = "trocr-large-finetuned-math-captions"
    device: str = "auto"           # auto | cpu | cuda | mps
    num_beams: int = 4             # 1 = greedy (fastest)
    max_new_tokens: int = 160
    # Decoding mode. 0 = read it from the checkpoint folder (label_shift.txt,
    # written by the fixed training scripts; absent = pre-fix checkpoint).
    # 1 = ordinary decoding, 2 = skip-one decoding. See services/decoding.py.
    label_shift: int = 0
    preload_model: bool = True     # load the model at startup instead of on first use
    # Seconds of no new ink before the live (WebSocket) path re-runs recognition.
    recognition_debounce_seconds: float = 1.0

    # --- LaTeX compilation ---
    preferred_latex_engine: str = "tectonic"     # falls back to pdflatex
    compile_timeout_seconds: int = 60

    @property
    def model_path(self) -> Path:
        return self.models_dir / self.trocr_model_name

    def ensure_dirs(self) -> None:
        self.outputs_dir.mkdir(parents=True, exist_ok=True)


settings = Settings()
settings.ensure_dirs()
