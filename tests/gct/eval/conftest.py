"""The eval suites put the same course and the same questions through search many times over. The
search model gives a text the same numbers every time (tests/gct/search/test_search_model.py checks
it), so here the real model reads each text once and later runs reuse its numbers."""

from __future__ import annotations

import pytest

from gct.search import model

_embed_one = model.Embedder._embed_one
_vectors = {}


@pytest.fixture(autouse=True)
def remembered_vectors(monkeypatch):
    """Undone after each test, so the search model's own tests always run the model."""

    def remembered(embedder, text):
        if text not in _vectors:
            _vectors[text] = _embed_one(embedder, text)
        return _vectors[text]

    monkeypatch.setattr(model.Embedder, "_embed_one", remembered)
