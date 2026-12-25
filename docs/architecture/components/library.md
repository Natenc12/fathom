# Component: library and upgrades

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

The library is the person's data: one SQLite file holding every class, every imported file, its
passages with their page or slide positions, a full copy of each imported file, pictures of its pages, the saved conversations, and the review schedule. This
component defines the file's shape, opens it, writes to it, and upgrades older files to the current
shape.

## How it connects

- The library's store is the only writer. Search opens its own read-only connection to read passages.
- The importer writes files and passages; the search reads passages; the Grounder's exchanges are
  saved as conversations; the review code writes its schedule.
- The shape is recorded in the file itself, as an application id and a version number.
- Before an upgrade, the file is copied beside itself. The sandbox rules refuse a library path
  that is not allowed.

## Key decisions and why

- **Refuse what it cannot read, and say what to do.** A file from a newer app is refused with a
  message to update the app. A file older than any known upgrade step is refused with a message to
  create a new library and import the files again. When SQLite says the file is damaged, for example
  because a copy was cut short, the message says so and says to restore it from a backup. Nothing is
  changed in any of these cases.
- **Upgrades are all or nothing, and copied first.** Each step runs in one transaction, so a failing
  step undoes the earlier steps too. The file is copied before any step runs, and the copy is never
  overwritten.
- **An upgrade can rebuild a table, so it checks the links itself.** SQLite cannot widen a table's
  rules in place, so a step may copy a table out, drop it and make it again with the same row ids.
  Foreign keys are turned off for the upgrade, or dropping the table would delete every row that
  points at it. Before the upgrade is kept, a foreign-key check runs; any broken link undoes the
  whole upgrade. Foreign keys are turned back on, and confirmed, whether or not it succeeded.
- **Shape is checked, not just the version.** The stored table definitions are compared with the
  expected shape, so a reformatted definition still opens while a changed one does not.
- **Each passage has one page or slide.** A passage's position is a single page or slide, never a
  range, so a citation always names one place.
- **The file name is stored once, on the document.** Stored passages carry no file name; search reads it from the document. The name travels with each search result and with each saved citation, so a citation shown on screen needs no extra lookup.
- **A document is either fully there or not there.** Its record, pages and passages are written in one
  transaction, so a partial import never shows up in search.
- **A large delete gives its space back.** SQLite keeps the pages a delete empties inside the file
  and fills them again later, so the file never shrinks by itself. After a class or file is deleted
  in the window, the library is packed (`VACUUM`) if its empty pages come to at least 50 MB and a
  tenth of the file. Less than 50 MB is little to a Mac, and the next files fill it. A pack rewrites
  everything that is kept, so the tenth keeps a large library from being rewritten for a little
  space, while one class out of several still counts. Every empty page counts, whichever delete left
  it. The [helper](helper-and-terminal.md) picks the moment.
- **A pack that fails leaves the library as it was.** It needs spare disk space of up to twice what is
  kept, for a few seconds, and does not start without it. SQLite notes the old pages in a journal
  beside the library before it writes over them. If the pack fails, or the app or the Mac stops half
  way, the old file is put back from that journal, at once or when the library is next opened. The
  journal is flushed to the disk itself first (`fullfsync`, which only macOS has), with a 64 MB page
  cache so that there are few of these flushes. A pack that fails is not shown, because the delete
  has already been saved.
- **Made-up practice is saved under its own label.** A saved answer's label is Grounded, Partial,
  Refusal, Integrity flagged or Made up. A practice problem Claude made up is saved as Made up,
  never as a cited answer, and a trigger on the file refuses any citation on a Made up answer. The
  practice stays in the library file, so every copy keeps it. Version 12 rebuilt the saved answers
  to allow the label and relabelled each saved practice problem; nothing else in them changed.
  (Issue #417.)
- **Versions 2 to 12 upgrade; version 1 is refused.** The upgrade chain is listed in one place, and
  a new version needs a new step, an entry and a test. A step is SQL statements; the steps to
  versions 11 and 13 also run one Python step each in the same transaction, which goes through the
  slide decks.
- **Version 11 cuts decks again and deletes nothing.** Each slide is cut again from the text stored
  when it was read, so no file is opened and the stored text never changes. A passage that comes out
  the same stays as it is, with its id and its search-by-meaning vector. A changed slide gets new
  passages, stored after its old ones whatever their position in the id, and its old passages stay,
  marked earlier, so a saved citation or review card that points at one still opens it with the same
  words marked.
- **Version 13 gives old files the fixes new files get.** Slides are drawn better than they used to
  be, so every slide deck is put back in line to be drawn in the background, a few slides at a time.
  Its old pictures are listed as earlier ones and stay until the new one of the same slide is saved,
  and a slide that cannot be drawn again keeps its old one. A deck leaves that list when its drawing
  ends, whether or not every slide could be drawn. PDF pages are not drawn again. The vectors of
  passages whose text holds joined letters or other forms that search now reads as plain ones are
  removed, so the next question in the class prepares those passages again. The keyword index that
  no search read, `passages_fts`, is dropped. The space it took is reused by new files; the library
  file does not get smaller.
- **One definition of current.** Passages marked earlier are left out of both search rankings, of
  preparing search by meaning, of picking passages for review questions and of the course map. That
  rule is written once, in the schema module, and every one of those reads uses it. Review also
  skips a slide that already has a question on one of its earlier passages, so it never writes a
  near-copy of that question.
- **A passage knows whether it is slide text or notes.** Notes passages are marked in their own
  table. Answers, saved chats and the source reply give each slide passage's part, slide text or
  speaker notes, and give none for a PDF page or an earlier passage. An opened notes passage is
  marked from the first word after its heading.

## Code files

- `src/gct/library/schema.py`: the table definitions, the application id, the version and the upgrade
  steps.
- `src/gct/library/store.py`: opens the library, runs upgrades, checks shape, and saves exchanges.
- `src/gct/sandbox.py`: the rule that refuses library paths outside the allowed places.
- `src/gct/search/passages.py` reads passages through its own read-only connection; see [search](search.md).
- Tests: `tests/gct/library/test_library_open.py`, `tests/gct/library/test_library_upgrade.py`,
  `tests/gct/library/test_library_writes.py`, `tests/gct/library/test_library_rules.py`,
  `tests/gct/library/test_library_classes.py`, `tests/gct/library/test_library_documents.py`,
  `tests/gct/library/test_library_pack.py`,
  `tests/gct/library/test_library_document_failures.py`, `tests/gct/library/test_library_organise.py`,
  `tests/gct/library/test_library_slides.py`,
  `tests/gct/library/test_library_examples.py` (the made-up label and its upgrade),
  `tests/gct/library/test_library_refresh.py` (the upgrade to version 13).
