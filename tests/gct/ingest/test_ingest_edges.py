"""A deck exactly at the size limits is read."""

from __future__ import annotations

import zipfile

import pytest

from gct.ingest import parse


@pytest.mark.parametrize("declared", [True, False], ids=["by its own sizes", "by what is unpacked"])
def test_a_deck_exactly_at_the_unpacked_limits_is_read(pptx_factory, monkeypatch, declared: bool):
    path = pptx_factory("deck.pptx", ["Base flow is fed by groundwater."])
    with zipfile.ZipFile(path) as archive:
        sizes = [part.file_size for part in archive.infolist()]
    monkeypatch.setattr(parse, "_PPTX_MAX_PARTS", len(sizes))
    monkeypatch.setattr(parse, "_PPTX_MAX_PART_BYTES", max(sizes))
    monkeypatch.setattr(parse, "_PPTX_MAX_TOTAL_BYTES", sum(sizes))
    if not declared:
        monkeypatch.setattr(parse, "_check_declared_sizes", lambda path, parts: None)

    [slide] = parse.parse_file(path)

    assert slide.text == "Base flow is fed by groundwater."
