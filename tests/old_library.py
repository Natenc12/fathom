"""Undo a library version, for the tests that make older libraries.

They make a library with today's code, then take out what came later. `undo_version_15` takes out
the number each class keeps for its shape and colour. `undo_version_14` does that too, puts each
passage's words back on one line, as every library up to version 13 kept them, and takes out the
list of passages to read further for search by meaning. `undo_version_13` does that too, puts back
the word list that every library up to version 12 kept in step with its passages, and takes out
the list of slide pictures to draw again. The caller stamps the version it wants.
"""

from __future__ import annotations

import sqlite3
from pathlib import Path

WORD_LIST = (
    """
    CREATE VIRTUAL TABLE passages_fts USING fts5 (
        search_text,
        content = 'passages',
        content_rowid = 'id',
        tokenize = 'porter unicode61'
    )
    """,
    """
    CREATE TRIGGER passages_fts_insert AFTER INSERT ON passages BEGIN
        INSERT INTO passages_fts (rowid, search_text) VALUES (new.id, new.search_text);
    END
    """,
    """
    CREATE TRIGGER passages_fts_delete AFTER DELETE ON passages BEGIN
        INSERT INTO passages_fts (passages_fts, rowid, search_text)
            VALUES ('delete', old.id, old.search_text);
    END
    """,
    """
    CREATE TRIGGER passages_fts_update AFTER UPDATE ON passages BEGIN
        INSERT INTO passages_fts (passages_fts, rowid, search_text)
            VALUES ('delete', old.id, old.search_text);
        INSERT INTO passages_fts (rowid, search_text) VALUES (new.id, new.search_text);
    END
    """,
    "INSERT INTO passages_fts (passages_fts) VALUES ('rebuild')",
)


def undo_version_15(path: Path) -> None:
    connection = sqlite3.connect(path, isolation_level=None)
    try:
        connection.execute("ALTER TABLE classes DROP COLUMN pair")
    finally:
        connection.close()


def undo_version_14(path: Path) -> None:
    undo_version_15(path)
    connection = sqlite3.connect(path, isolation_level=None)
    try:
        passages = connection.execute("SELECT id, text FROM passages").fetchall()
        connection.executemany(
            "UPDATE passages SET text = ? WHERE id = ?",
            [(" ".join(text.split()), passage_id) for passage_id, text in passages],
        )
        connection.execute("DROP TABLE passages_to_read")
    finally:
        connection.close()


def undo_version_13(path: Path) -> None:
    undo_version_14(path)
    connection = sqlite3.connect(path, isolation_level=None)
    try:
        for statement in WORD_LIST:
            connection.execute(statement)
        connection.execute("DROP TABLE earlier_pictures")
    finally:
        connection.close()
