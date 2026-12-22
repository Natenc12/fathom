from __future__ import annotations

import hashlib
import os
import sys
import tempfile
import urllib.request
from collections.abc import Callable, Sequence
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING, BinaryIO

import numpy as np
import numpy.typing as npt
from tokenizers import Tokenizer

from gct.sandbox import library_refusal, sandbox

if TYPE_CHECKING:
    import onnxruntime

MODEL_DIR_ENV = "GCT_MODEL_DIR"
REPOSITORY = "sentence-transformers/all-MiniLM-L6-v2"
REVISION = "1110a243fdf4706b3f48f1d95db1a4f5529b4d41"
NAME = f"all-MiniLM-L6-v2@{REVISION[:12]}"
DIMENSIONS = 384
MAX_TOKENS = 256


@dataclass(frozen=True)
class PinnedFile:
    remote: str
    local: str
    size: int
    sha256: str


MODEL = PinnedFile(
    remote="onnx/model.onnx",
    local="model.onnx",
    size=90_405_214,
    sha256="6fd5d72fe4589f189f8ebc006442dbb529bb7ce38f8082112682524616046452",
)
TOKENIZER = PinnedFile(
    remote="tokenizer.json",
    local="tokenizer.json",
    size=466_247,
    sha256="be50c3628f2bf5bb5e3a7f17b1f74611b2561a3a27eeab05e5aa30f411572037",
)
PINNED = (MODEL, TOKENIZER)

Opener = Callable[[str], BinaryIO]
ONNXRUNTIME_WARNING = b"[W:onnxruntime:"


class ModelError(Exception):
    pass


class ModelMissingError(ModelError):
    pass


class ModelCheckError(ModelError):
    pass


class ModelRunError(ModelError):
    pass


class ModelFolderRefusedError(ModelError):
    pass


def _outside_work(where: Path, root: Path) -> bool:
    work = (where / ".work").resolve()
    target = root.resolve()
    return target.is_relative_to(where.resolve()) and not (
        target != work and target.is_relative_to(work)
    )


def default_root() -> Path:
    where = sandbox()
    chosen = os.environ.get(MODEL_DIR_ENV)
    if chosen:
        root = Path(chosen).expanduser()
        if where is not None and (library_refusal(root) is not None or _outside_work(where, root)):
            raise ModelFolderRefusedError(
                f"{MODEL_DIR_ENV} is {root}, which is not a folder inside the .work folder of "
                f"the git worktree {where}, and not outside your home folder. Set it to a folder "
                f"in {where / '.work'} instead."
            )
        return root
    if where is not None:
        raise ModelFolderRefusedError(
            f"{MODEL_DIR_ENV} is not set, and this runs from the git worktree {where}: the search "
            f"model would go into your own app folder. Set {MODEL_DIR_ENV} to a folder in "
            f"{where / '.work'}, for example {where / '.work' / 'models'}."
        )
    if sys.platform == "darwin":
        base = Path.home() / "Library" / "Application Support"
        if (
            not (base / "Fathom" / "models").exists()
            and (base / "Grounded Class Tutor" / "models").exists()
        ):
            return base / "Grounded Class Tutor" / "models"
        return base / "Fathom" / "models"
    cache = os.environ.get("XDG_CACHE_HOME") or str(Path.home() / ".cache")
    return Path(cache) / "fathom" / "models"


def model_dir(root: Path | None = None) -> Path:
    return (root if root is not None else default_root()) / NAME


def url(pinned: PinnedFile) -> str:
    return f"https://huggingface.co/{REPOSITORY}/resolve/{REVISION}/{pinned.remote}"


def _check(pinned: PinnedFile, data: bytes, where: str) -> None:
    if len(data) != pinned.size or hashlib.sha256(data).hexdigest() != pinned.sha256:
        raise ModelCheckError(
            f"{where} is not the pinned {pinned.remote} of {REPOSITORY} at {REVISION}: "
            f"expected {pinned.size} bytes with sha256 {pinned.sha256}, got {len(data)} bytes "
            f"with sha256 {hashlib.sha256(data).hexdigest()}."
        )


def _read_checked(pinned: PinnedFile, folder: Path) -> bytes:
    path = folder / pinned.local
    try:
        data = path.read_bytes()
    except FileNotFoundError:
        raise ModelMissingError(
            f"The search model is not at {folder}. Fetch it with "
            "`uv run python -m gct.search.model`."
        ) from None
    _check(pinned, data, str(path))
    return data


def _is_checked(pinned: PinnedFile, folder: Path) -> bool:
    try:
        _read_checked(pinned, folder)
    except ModelError:
        return False
    return True


def problem(root: Path | None = None) -> str | None:
    try:
        folder = model_dir(root)
        for pinned in PINNED:
            _read_checked(pinned, folder)
    except ModelError:
        return (
            "Fathom cannot search your files by meaning yet, because its search model is missing "
            "or damaged. Questions may miss pages until it is installed again."
        )
    return None


def _download(pinned: PinnedFile, opener: Opener) -> bytes:
    with opener(url(pinned)) as response:
        return response.read(pinned.size + 1)


def _urlopen(address: str) -> BinaryIO:
    response: BinaryIO = urllib.request.urlopen(address, timeout=60)
    return response


def fetch(root: Path | None = None, *, opener: Opener = _urlopen) -> list[str]:
    folder = model_dir(root)
    folder.mkdir(parents=True, exist_ok=True)
    fetched: list[str] = []
    for pinned in PINNED:
        if _is_checked(pinned, folder):
            continue
        data = _download(pinned, opener)
        _check(pinned, data, url(pinned))
        handle, temporary = tempfile.mkstemp(dir=folder, prefix=f".{pinned.local}.")
        try:
            with os.fdopen(handle, "wb") as out:
                out.write(data)
            os.replace(temporary, folder / pinned.local)
        except BaseException:
            Path(temporary).unlink(missing_ok=True)
            raise
        fetched.append(pinned.local)
    return fetched


def quietly[T](action: Callable[[], T]) -> T:
    sys.stderr.flush()
    saved = os.dup(2)
    with tempfile.TemporaryFile() as caught:
        os.dup2(caught.fileno(), 2)
        try:
            return action()
        finally:
            sys.stderr.flush()
            os.dup2(saved, 2)
            os.close(saved)
            caught.seek(0)
            kept = b"".join(line for line in caught if ONNXRUNTIME_WARNING not in line)
            sys.stderr.write(kept.decode(errors="replace"))
            sys.stderr.flush()


def _start_session(model: bytes) -> onnxruntime.InferenceSession:
    import onnxruntime

    # One thread per run. onnxruntime's default pool splits each step of a run across a thread per
    # core, and its threads spin while they wait for each other, so on a busy Mac a run waits for
    # its slowest thread. Timed there, the pool used four to five times the computing time of one
    # thread and still answered later. Several texts run side by side instead, in `Embedder.embed`.
    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = 1
    return onnxruntime.InferenceSession(
        model, sess_options=options, providers=["CPUExecutionProvider"]
    )


class Embedder:
    def __init__(self, model: bytes, tokenizer: str) -> None:
        try:
            self._session = quietly(lambda: _start_session(model))
            self._tokenizer = Tokenizer.from_str(tokenizer)
            self._tokenizer.enable_truncation(MAX_TOKENS)
            self._tokenizer.no_padding()
        except Exception as exc:
            raise ModelRunError(f"The search model could not be started: {exc}") from exc

    def embed(self, texts: Sequence[str]) -> npt.NDArray[np.float32]:
        if isinstance(texts, str):
            raise TypeError("Pass a list of texts, not one string.")
        result = np.zeros((len(texts), DIMENSIONS), dtype=np.float32)
        at_once = min(len(texts), os.process_cpu_count() or 1)
        try:
            if at_once <= 1:
                for row, text in enumerate(texts):
                    result[row] = self._embed_one(text)
            else:
                # Each text is its own one-thread run, so a run held up on a busy Mac delays only
                # its own text. onnxruntime lets several threads run one session at once.
                with ThreadPoolExecutor(max_workers=at_once) as pool:
                    for row, vector in enumerate(pool.map(self._embed_one, texts)):
                        result[row] = vector
        except Exception as exc:
            raise ModelRunError(f"The search model did not run: {exc}") from exc
        return result

    def _embed_one(self, text: str) -> npt.NDArray[np.float32]:
        encoding = self._tokenizer.encode(text)
        (tokens,) = self._session.run(
            ["last_hidden_state"],
            {
                "input_ids": np.array([encoding.ids], dtype=np.int64),
                "attention_mask": np.array([encoding.attention_mask], dtype=np.int64),
                "token_type_ids": np.array([encoding.type_ids], dtype=np.int64),
            },
        )
        mean = np.asarray(tokens, dtype=np.float32)[0].mean(axis=0)
        vector: npt.NDArray[np.float32] = mean / max(float(np.linalg.norm(mean)), 1e-12)
        return vector


def load(root: Path | None = None) -> Embedder:
    folder = model_dir(root)
    model = _read_checked(MODEL, folder)
    tokenizer = _read_checked(TOKENIZER, folder)
    return Embedder(model, tokenizer.decode("utf-8"))


def main() -> int:
    try:
        folder = model_dir()
        fetched = fetch(folder.parent)
    except (ModelError, OSError) as error:
        print(f"Could not fetch the search model: {error}", file=sys.stderr)
        return 1
    if fetched:
        print(f"Fetched and checked {', '.join(fetched)} into {folder}")
    else:
        print(f"The search model is already in {folder} and passes its check; nothing fetched.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
