from __future__ import annotations

from collections.abc import Mapping

APPLICATION_ID = 0x4743544C
VERSION = 12

PASSAGE_VECTORS = """
    CREATE TABLE passage_vectors (
        passage_id INTEGER PRIMARY KEY REFERENCES passages (id) ON DELETE CASCADE,
        model TEXT NOT NULL CHECK (trim(model) <> ''),
        vector BLOB NOT NULL CHECK (length(vector) > 0 AND length(vector) % 4 = 0)
    ) STRICT
    """

MESSAGES = """
    CREATE TABLE messages (
        id INTEGER PRIMARY KEY,
        conversation_id INTEGER NOT NULL REFERENCES conversations (id) ON DELETE CASCADE,
        position INTEGER NOT NULL CHECK (position >= 1),
        asked_at TEXT NOT NULL CHECK (
            asked_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:*'
        ),
        question TEXT NOT NULL CHECK (trim(question) <> ''),
        state TEXT NOT NULL
            CHECK (state IN ('GROUNDED', 'PARTIAL', 'REFUSAL', 'INTEGRITY_FLAGGED', 'MADE_UP')),
        answer TEXT,
        nothing_matched INTEGER NOT NULL CHECK (nothing_matched IN (0, 1)),
        gaps TEXT NOT NULL CHECK (json_valid(gaps) AND json_type(gaps) = 'array'),
        unchecked_because TEXT NOT NULL
            CHECK (json_valid(unchecked_because) AND json_type(unchecked_because) = 'array'),
        answered_by TEXT NOT NULL CHECK (trim(answered_by) <> ''),
        UNIQUE (conversation_id, position)
    ) STRICT
    """

CONVERSATIONS = (
    """
    CREATE TABLE conversations (
        id INTEGER PRIMARY KEY,
        class_id TEXT NOT NULL REFERENCES classes (id) ON DELETE CASCADE,
        number INTEGER NOT NULL CHECK (number >= 1),
        UNIQUE (class_id, number)
    ) STRICT
    """,
    MESSAGES,
    """
    CREATE TABLE citations (
        message_id INTEGER NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
        ordinal INTEGER NOT NULL CHECK (ordinal >= 1),
        label TEXT NOT NULL CHECK (trim(label) <> ''),
        file TEXT NOT NULL CHECK (trim(file) <> ''),
        page_or_slide INTEGER NOT NULL CHECK (page_or_slide >= 1),
        passage_id TEXT NOT NULL,
        PRIMARY KEY (message_id, ordinal)
    ) STRICT, WITHOUT ROWID
    """,
)

UNDERSTOOD_AS = """
    CREATE TABLE understood_as (
        message_id INTEGER PRIMARY KEY REFERENCES messages (id) ON DELETE CASCADE,
        question TEXT NOT NULL CHECK (trim(question) <> '')
    ) STRICT
    """

PICTURES = (
    """
    CREATE TABLE page_pictures (
        document_id TEXT NOT NULL,
        page_or_slide INTEGER NOT NULL,
        width INTEGER NOT NULL CHECK (width >= 1),
        height INTEGER NOT NULL CHECK (height >= 1),
        image BLOB NOT NULL CHECK (length(image) > 0),
        PRIMARY KEY (document_id, page_or_slide),
        FOREIGN KEY (document_id, page_or_slide) REFERENCES pages (document_id, page_or_slide)
            ON DELETE CASCADE
    ) STRICT, WITHOUT ROWID
    """,
    """
    CREATE TABLE passage_marks (
        passage_id INTEGER NOT NULL REFERENCES passages (id) ON DELETE CASCADE,
        position INTEGER NOT NULL CHECK (position >= 0),
        x0 REAL NOT NULL,
        y0 REAL NOT NULL,
        x1 REAL NOT NULL,
        y1 REAL NOT NULL,
        PRIMARY KEY (passage_id, position),
        CHECK (0 <= x0 AND x0 < x1 AND x1 <= 1 AND 0 <= y0 AND y0 < y1 AND y1 <= 1)
    ) STRICT, WITHOUT ROWID
    """,
    """
    CREATE TABLE document_pictures (
        document_id TEXT PRIMARY KEY REFERENCES documents (id) ON DELETE CASCADE,
        state TEXT NOT NULL CHECK (state IN ('drawing', 'drawn', 'unavailable')),
        skipped TEXT NOT NULL DEFAULT '[]'
            CHECK (json_valid(skipped) AND json_type(skipped) = 'array')
    ) STRICT
    """,
)

REVIEW = (
    """
    CREATE TABLE review_questions (
        id INTEGER PRIMARY KEY,
        class_id TEXT NOT NULL REFERENCES classes (id) ON DELETE CASCADE,
        passage_id INTEGER NOT NULL REFERENCES passages (id) ON DELETE CASCADE,
        question TEXT NOT NULL CHECK (trim(question) <> ''),
        reference TEXT NOT NULL CHECK (trim(reference) <> ''),
        written_by TEXT NOT NULL CHECK (trim(written_by) <> ''),
        source TEXT NOT NULL CHECK (source IN ('pages', 'answer', 'guide')),
        created_on TEXT NOT NULL
            CHECK (created_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        due_on TEXT NOT NULL CHECK (due_on GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
        streak INTEGER NOT NULL CHECK (streak >= 0),
        UNIQUE (class_id, passage_id)
    ) STRICT
    """,
    """
    CREATE TABLE review_attempts (
        id INTEGER PRIMARY KEY,
        question_id INTEGER NOT NULL REFERENCES review_questions (id) ON DELETE CASCADE,
        answered_at TEXT NOT NULL CHECK (
            answered_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:*'
        ),
        outcome TEXT NOT NULL CHECK (outcome IN ('remembered', 'missed')),
        given TEXT NOT NULL
    ) STRICT
    """,
)

WORKED_EXAMPLES = """
    CREATE TABLE worked_examples (
        message_id INTEGER PRIMARY KEY REFERENCES messages (id) ON DELETE CASCADE,
        payload TEXT NOT NULL CHECK (json_valid(payload) AND json_type(payload) = 'object')
    ) STRICT
    """

DOCUMENT_ADDED = """
    CREATE TABLE document_added (
        document_id TEXT PRIMARY KEY REFERENCES documents (id) ON DELETE CASCADE,
        added_at TEXT NOT NULL CHECK (
            added_at GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:*'
        )
    ) STRICT
    """

CONVERSATION_TITLES = """
    CREATE TABLE conversation_titles (
        conversation_id INTEGER PRIMARY KEY REFERENCES conversations (id) ON DELETE CASCADE,
        title TEXT NOT NULL CHECK (trim(title) <> '' AND title = trim(title))
    ) STRICT
    """

MESSAGE_FILES = """
    CREATE TABLE message_files (
        message_id INTEGER NOT NULL REFERENCES messages (id) ON DELETE CASCADE,
        ordinal INTEGER NOT NULL CHECK (ordinal >= 1),
        document_id TEXT NOT NULL,
        filename TEXT NOT NULL CHECK (trim(filename) <> ''),
        PRIMARY KEY (message_id, ordinal)
    ) STRICT, WITHOUT ROWID
    """

SLIDE_PASSAGES = (
    """
    CREATE TABLE notes_passages (
        passage_id INTEGER PRIMARY KEY REFERENCES passages (id) ON DELETE CASCADE
    ) STRICT
    """,
    """
    CREATE TABLE earlier_passages (
        passage_id INTEGER PRIMARY KEY REFERENCES passages (id) ON DELETE CASCADE
    ) STRICT
    """,
)

IS_NOTES = "EXISTS (SELECT 1 FROM notes_passages WHERE notes_passages.passage_id = passages.id)"
IS_EARLIER = (
    "EXISTS (SELECT 1 FROM earlier_passages WHERE earlier_passages.passage_id = passages.id)"
)
CURRENT = f"NOT {IS_EARLIER}"

MADE_UP_CITES_NOTHING = """
    CREATE TRIGGER made_up_cites_nothing BEFORE INSERT ON citations
    WHEN (SELECT state FROM messages WHERE id = new.message_id) = 'MADE_UP'
    BEGIN
        SELECT RAISE(ABORT, 'a made-up practice problem cannot cite a source');
    END
    """

# SQLite cannot widen a CHECK in place, so messages is rebuilt. Rows keep their ids, so the
# citations, understood_as, worked_examples and message_files rows that point at them still match;
# that holds only because the upgrade runs this with foreign keys off, or dropping messages would
# delete every one of those rows.
MADE_UP_LABEL = (
    "CREATE TEMP TABLE messages_before_made_up AS SELECT * FROM messages",
    "DROP TABLE messages",
    MESSAGES,
    """
    INSERT INTO messages (
        id, conversation_id, position, asked_at, question, state, answer, nothing_matched, gaps,
        unchecked_because, answered_by
    )
    SELECT
        earlier.id, earlier.conversation_id, earlier.position, earlier.asked_at, earlier.question,
        CASE
            WHEN EXISTS (
                SELECT 1 FROM worked_examples
                WHERE worked_examples.message_id = earlier.id
                    AND json_extract(worked_examples.payload, '$.kind') = 'practice'
            ) THEN 'MADE_UP'
            ELSE earlier.state
        END,
        earlier.answer, earlier.nothing_matched, earlier.gaps, earlier.unchecked_because,
        earlier.answered_by
    FROM temp.messages_before_made_up AS earlier
    ORDER BY earlier.id
    """,
    "DROP TABLE temp.messages_before_made_up",
    MADE_UP_CITES_NOTHING,
)

UPGRADES: Mapping[int, tuple[str, ...]] = {
    2: (PASSAGE_VECTORS,),
    3: CONVERSATIONS,
    4: (UNDERSTOOD_AS,),
    5: PICTURES,
    6: REVIEW,
    7: (WORKED_EXAMPLES,),
    8: (DOCUMENT_ADDED, CONVERSATION_TITLES),
    9: (MESSAGE_FILES,),
    10: SLIDE_PASSAGES,
    11: MADE_UP_LABEL,
}

STATEMENTS = (
    """
    CREATE TABLE classes (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL UNIQUE CHECK (name <> '' AND name = trim(name))
    ) STRICT
    """,
    """
    CREATE TABLE documents (
        id TEXT PRIMARY KEY,
        class_id TEXT NOT NULL REFERENCES classes (id) ON DELETE CASCADE,
        filename TEXT NOT NULL CHECK (trim(filename) <> ''),
        sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
        page_count INTEGER NOT NULL CHECK (page_count >= 1),
        original BLOB NOT NULL CHECK (length(original) > 0),
        UNIQUE (class_id, sha256),
        UNIQUE (id, page_count),
        FOREIGN KEY (id, page_count) REFERENCES pages (document_id, page_or_slide)
            DEFERRABLE INITIALLY DEFERRED
    ) STRICT
    """,
    """
    CREATE TABLE pages (
        document_id TEXT NOT NULL,
        page_count INTEGER NOT NULL,
        page_or_slide INTEGER NOT NULL,
        previous INTEGER AS (nullif(page_or_slide - 1, 0)),
        text TEXT NOT NULL,
        PRIMARY KEY (document_id, page_or_slide),
        CHECK (page_or_slide BETWEEN 1 AND page_count),
        FOREIGN KEY (document_id, page_count) REFERENCES documents (id, page_count)
            ON DELETE CASCADE,
        FOREIGN KEY (document_id, previous) REFERENCES pages (document_id, page_or_slide)
    ) STRICT, WITHOUT ROWID
    """,
    """
    CREATE TABLE passages (
        id INTEGER PRIMARY KEY,
        stable_id TEXT NOT NULL UNIQUE CHECK (trim(stable_id) <> ''),
        document_id TEXT NOT NULL,
        page_or_slide INTEGER NOT NULL,
        ordinal INTEGER NOT NULL CHECK (ordinal >= 0),
        text TEXT NOT NULL CHECK (trim(text) <> ''),
        search_text TEXT NOT NULL,
        UNIQUE (document_id, page_or_slide, ordinal),
        FOREIGN KEY (document_id, page_or_slide) REFERENCES pages (document_id, page_or_slide)
            ON DELETE CASCADE
    ) STRICT
    """,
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
    PASSAGE_VECTORS,
    *CONVERSATIONS,
    UNDERSTOOD_AS,
    *PICTURES,
    *REVIEW,
    WORKED_EXAMPLES,
    DOCUMENT_ADDED,
    CONVERSATION_TITLES,
    MESSAGE_FILES,
    *SLIDE_PASSAGES,
    MADE_UP_CITES_NOTHING,
)
