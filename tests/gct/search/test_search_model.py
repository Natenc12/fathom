"""The pinned MiniLM search model: a checked download, and nothing unchecked is loaded (#281).

Most tests here use small stand-in files under stand-in fingerprints, so they need no network and
no model. The tests marked "needs the model" use the real pinned files from `GCT_MODEL_DIR` (fetch
them with `uv run python -m gct.search.model`). Without them those tests skip locally, but with
`GCT_REQUIRE_MODEL=1`, as the merge check sets, a missing model fails instead of skipping.
"""

from __future__ import annotations

import hashlib
import io
import json
import os
import subprocess
import sys
import threading
from pathlib import Path

import numpy as np
import pytest
from tokenizers import Tokenizer

from gct.search import model

RECORDED = Path(__file__).with_name("minilm_fixed_sentence.json")


def _pin(local: str, data: bytes) -> model.PinnedFile:
    return model.PinnedFile(
        remote=f"remote/{local}",
        local=local,
        size=len(data),
        sha256=hashlib.sha256(data).hexdigest(),
    )


class _Server:
    """A stand-in for the download site: serves fixed bytes per URL and counts requests."""

    def __init__(self, files: dict[str, bytes]) -> None:
        self.files = files
        self.requests: list[str] = []

    def __call__(self, address: str) -> io.BytesIO:
        self.requests.append(address)
        return io.BytesIO(self.files[address])


@pytest.fixture
def stand_in(monkeypatch):
    """Pin two small stand-in files in place of the real model and tokenizer."""
    weights, vocab = b"stand-in model bytes", b'{"stand-in": "tokenizer"}'
    pins = (_pin("model.onnx", weights), _pin("tokenizer.json", vocab))
    monkeypatch.setattr(model, "PINNED", pins)
    monkeypatch.setattr(model, "MODEL", pins[0])
    monkeypatch.setattr(model, "TOKENIZER", pins[1])
    good = {model.url(pins[0]): weights, model.url(pins[1]): vocab}
    return pins, good


def test_fetch_downloads_each_pinned_file_once_and_a_second_run_downloads_nothing(
    tmp_path, stand_in
):
    pins, good = stand_in
    server = _Server(good)

    assert model.fetch(tmp_path, opener=server) == ["model.onnx", "tokenizer.json"]
    assert sorted(server.requests) == sorted(good)
    folder = model.model_dir(tmp_path)
    assert (folder / "model.onnx").read_bytes() == good[model.url(pins[0])]

    server.requests.clear()
    assert model.fetch(tmp_path, opener=server) == []
    assert server.requests == []


def test_fetch_refuses_a_download_whose_fingerprint_does_not_match_and_keeps_nothing(
    tmp_path, stand_in
):
    pins, good = stand_in
    tampered = dict(good)
    tampered[model.url(pins[0])] = b"stand-in model bytez"  # same size, different bytes

    with pytest.raises(model.ModelCheckError, match="sha256"):
        model.fetch(tmp_path, opener=_Server(tampered))

    assert list(model.model_dir(tmp_path).iterdir()) == []


def test_fetch_refuses_a_download_longer_than_the_pinned_size(tmp_path, stand_in):
    pins, good = stand_in
    longer = dict(good)
    longer[model.url(pins[0])] = good[model.url(pins[0])] + b"extra"

    with pytest.raises(model.ModelCheckError):
        model.fetch(tmp_path, opener=_Server(longer))

    assert list(model.model_dir(tmp_path).iterdir()) == []


def test_fetch_replaces_a_damaged_file_already_on_disk(tmp_path, stand_in):
    pins, good = stand_in
    folder = model.model_dir(tmp_path)
    folder.mkdir(parents=True)
    (folder / "model.onnx").write_bytes(b"half a download")
    (folder / "tokenizer.json").write_bytes(good[model.url(pins[1])])
    server = _Server(good)

    assert model.fetch(tmp_path, opener=server) == ["model.onnx"]
    assert server.requests == [model.url(pins[0])]
    assert (folder / "model.onnx").read_bytes() == good[model.url(pins[0])]


def test_fetch_replaces_a_file_already_on_disk_that_cannot_be_read(tmp_path, stand_in, monkeypatch):
    pins, good = stand_in
    folder = model.model_dir(tmp_path)
    folder.mkdir(parents=True)
    (folder / "model.onnx").write_bytes(b"on a bad patch of the disk")

    def refused(path: Path) -> bytes:
        raise OSError(5, "Input/output error", str(path))

    with monkeypatch.context() as damaged_disk:
        damaged_disk.setattr(Path, "read_bytes", refused)
        assert model.fetch(tmp_path, opener=_Server(good)) == ["model.onnx", "tokenizer.json"]

    assert (folder / "model.onnx").read_bytes() == good[model.url(pins[0])]


def test_load_refuses_a_file_whose_fingerprint_does_not_match_and_never_loads_it(
    tmp_path, stand_in, monkeypatch
):
    pins, good = stand_in
    folder = model.model_dir(tmp_path)
    folder.mkdir(parents=True)
    (folder / "model.onnx").write_bytes(b"stand-in model bytez")
    (folder / "tokenizer.json").write_bytes(good[model.url(pins[1])])
    loaded: list[object] = []
    monkeypatch.setattr(model, "_start_session", lambda *a, **k: loaded.append(a))
    monkeypatch.setattr(Tokenizer, "from_str", lambda *a, **k: loaded.append(a))

    with pytest.raises(model.ModelCheckError, match="model.onnx"):
        model.load(tmp_path)

    assert loaded == []


def test_load_with_the_model_absent_says_how_to_fetch_it(tmp_path):
    with pytest.raises(model.ModelMissingError, match="python -m gct.search.model"):
        model.load(tmp_path)


def test_the_model_folder_follows_gct_model_dir(tmp_path, monkeypatch):
    monkeypatch.setenv(model.MODEL_DIR_ENV, str(tmp_path))

    assert model.model_dir() == tmp_path / model.NAME


def test_the_pins_name_one_exact_revision_and_the_free_minilm_files():
    assert len(model.REVISION) == 40 and all(c in "0123456789abcdef" for c in model.REVISION)
    assert model.REPOSITORY == "sentence-transformers/all-MiniLM-L6-v2"
    for pinned in model.PINNED:
        assert model.url(pinned) == (
            f"https://huggingface.co/{model.REPOSITORY}/resolve/{model.REVISION}/{pinned.remote}"
        )


@pytest.fixture(scope="module")
def embedder():
    try:
        return model.load()
    except model.ModelMissingError:
        if os.environ.get("GCT_REQUIRE_MODEL") == "1":
            raise
        pytest.skip("needs the model: run `uv run python -m gct.search.model` first")


def test_needs_the_model_the_loaded_model_gives_the_recorded_numbers(embedder):
    recorded = json.loads(RECORDED.read_text())
    assert recorded["model"] == model.NAME

    (vector,) = embedder.embed([recorded["sentence"]])

    assert vector.shape == (model.DIMENSIONS,)
    assert float(np.abs(vector - np.array(recorded["vector"])).max()) < 1e-3


def test_needs_the_model_a_text_gives_the_same_numbers_alone_or_in_a_batch(embedder):
    texts = ["Base flow comes from groundwater.", "How is stream discharge measured at a gauge?"]

    together = embedder.embed(texts)
    alone = np.vstack([embedder.embed([text]) for text in texts])

    assert together.shape == (2, model.DIMENSIONS)
    assert np.array_equal(together, alone)
    assert np.allclose(np.linalg.norm(together, axis=1), 1.0, atol=1e-5)


LONG_PAGE = " ".join(["Groundwater feeds the base flow of a river between storms."] * 30)


def test_needs_the_model_its_threads_sleep_while_they_wait_instead_of_spinning(embedder):
    options = embedder._session.get_session_options()

    assert options.get_session_config_entry("session.intra_op.allow_spinning") == "0"


def test_needs_the_model_several_texts_are_worked_out_side_by_side(embedder, monkeypatch):
    import onnxruntime

    texts = [f"Page {number}. {LONG_PAGE}" for number in range(4)]
    alone = np.vstack([embedder.embed([text]) for text in texts])
    two_running = threading.Barrier(2, timeout=60)
    run = onnxruntime.InferenceSession.run

    def run_beside_another(session, *arguments, **named):
        two_running.wait()
        return run(session, *arguments, **named)

    monkeypatch.setattr(onnxruntime.InferenceSession, "run", run_beside_another)

    assert np.array_equal(embedder.embed(texts), alone)


@pytest.mark.parametrize(
    ("extracted", "plain"),
    [
        ("in\ufb01ltration of e\ufb03cient \ufb02ow", "infiltration of efficient flow"),
        ("\U0001d465 = \U0001d434\U0001d461", "x = At"),
    ],
    ids=["joined letters", "styled maths letters"],
)
def test_needs_the_model_letters_a_pdf_joins_or_styles_are_read_as_plain_ones(
    embedder, extracted, plain
):
    assert np.array_equal(embedder.embed([extracted]), embedder.embed([plain]))


def words_of(tokens: int) -> str:
    """A text the model reads as this many pieces, its own start and end marks included."""
    return " ".join(["water"] * (tokens - 2))


def test_needs_the_model_a_page_of_dense_text_is_read_to_its_last_line(embedder):
    page = f"{LONG_PAGE} {LONG_PAGE.split('.')[0]}."
    salmon, treaty = embedder.embed(
        [f"{page} Salmon return in autumn.", f"{page} The treaty was signed in Paris."]
    )

    assert 256 < len(embedder._tokenizer.encode(page).ids) < 512
    assert not np.array_equal(salmon, treaty)


def test_needs_the_model_a_text_as_long_as_the_model_can_read_still_runs(embedder):
    longest, longer = embedder.embed([words_of(model.MAX_TOKENS), words_of(5_000)])

    assert np.array_equal(longest, longer)


def test_needs_the_model_only_what_was_cut_short_gets_other_numbers(embedder):
    texts = [words_of(256), words_of(257)]
    now = embedder.embed(texts)
    embedder._tokenizer.enable_truncation(256)
    try:
        earlier = embedder.embed(texts)
    finally:
        embedder._tokenizer.enable_truncation(model.MAX_TOKENS)

    assert [embedder.was_cut_short(text) for text in texts] == [False, True]
    assert [np.array_equal(*pair) for pair in zip(earlier, now, strict=True)] == [True, False]


@pytest.mark.parametrize(
    ("extracted", "plain", "cut_short"),
    [("\ufb02ow", "flow", False), ("\U0001d434\U0001d461\U0001d465", "Atx", True)],
    ids=["joined letters", "styled maths letters"],
)
def test_needs_the_model_a_text_is_measured_with_plain_letters_as_it_is_read(
    embedder, extracted, plain, cut_short
):
    """Left as they are, 200 joined words are more than 256 pieces and 200 styled ones fewer."""
    as_extracted, as_read = " ".join([extracted] * 200), " ".join([plain] * 200)

    assert (len(embedder._tokenizer.encode(as_extracted).ids) > 256) is not cut_short
    assert embedder.was_cut_short(as_read) is cut_short
    assert embedder.was_cut_short(as_extracted) is cut_short


def test_needs_the_model_line_breaks_and_indents_change_no_number(embedder):
    code = "def drain(wells):\n    for well in wells:\n\twell.pump()\n  return len(wells)"

    assert np.array_equal(embedder.embed([code]), embedder.embed([" ".join(code.split())]))


def test_needs_the_model_closer_meanings_score_higher(embedder):
    question, near, far = embedder.embed(
        ["What is base flow?", "Groundwater feeds a river between storms.", "The cat sat."]
    )

    assert float(question @ near) > float(question @ far)


def test_onnxruntimes_own_warnings_while_it_starts_are_not_shown(capfd):
    def starting() -> int:
        os.write(
            2,
            b"\x1b[0;93m2026-12-06 07:42:33.768133107 [W:onnxruntime:Default, "
            b"device_discovery.cc:95 GetPciBusId] Skipping pci_bus_id for PCI path\x1b[m\n",
        )
        os.write(2, b"[E:onnxruntime:Default] a real error\n")
        return 7

    assert model.quietly(starting) == 7
    assert capfd.readouterr().err == "[E:onnxruntime:Default] a real error\n"


def test_needs_the_model_the_library_that_runs_it_reports_to_nobody(embedder, tmp_path):
    """onnxruntime sends its maker reports of its own, and keeps a number for the Mac beside them,
    unless it is told not to before it starts. It stays quiet by itself where it sees a build
    server, so this runs with an environment as empty as the Dock's."""
    finished = subprocess.run(
        [sys.executable, "-c", "from gct.search import model; model.load().embed(['stream'])"],
        env={
            "HOME": str(tmp_path),
            "PATH": "/usr/bin:/bin",
            "GCT_MODEL_DIR": str(model.default_root()),
        },
        capture_output=True,
        text=True,
    )

    assert (finished.returncode, finished.stderr) == (0, "")
    assert list(tmp_path.rglob("*")) == []


def test_the_tutor_starts_without_loading_onnxruntime():
    finished = subprocess.run(
        [
            sys.executable,
            "-c",
            "import sys, gct.library.cli, gct.search.combined; print('onnxruntime' in sys.modules)",
        ],
        capture_output=True,
        text=True,
    )

    assert (finished.stdout, finished.stderr) == ("False\n", "")
