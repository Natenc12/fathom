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
  create a new library and import the files again. Nothing is changed in either case.
- **Upgrades are all or nothing, and copied first.** Each step runs in one transaction, so a failing
  step undoes the earlier steps too. The file is copied before any step runs, and the copy is never
  overwritten.
- **Shape is checked, not just the version.** The stored table definitions are compared with the
  expected shape, so a reformatted definition still opens while a changed one does not.
- **Each passage has one page or slide.** A passage's position is a single page or slide, never a
  range, so a citation always names one place.
- **The file name is stored once, on the document.** Stored passages carry no file name; search reads it from the document. The name travels with each search result and with each saved citation, so a citation shown on screen needs no extra lookup.
- **A document is either fully there or not there.** Its record, pages and passages are written in one
  transaction, so a partial import never shows up in search.
- **Versions 2 to 8 upgrade; version 1 is refused.** The upgrade chain is listed in one place, and
  a new version needs a new step, an entry and a test.

## Code files

- `src/gct/library/schema.py`: the table definitions, the application id, the version and the upgrade
  steps.
- `src/gct/library/store.py`: opens the library, runs upgrades, checks shape, and saves exchanges.
- `src/gct/sandbox.py`: the rule that refuses library paths outside the allowed places.
- `src/gct/search/passages.py` reads passages through its own read-only connection; see [search](search.md).
- Tests: `tests/gct/library/test_library_open.py`, `tests/gct/library/test_library_upgrade.py`,
  `tests/gct/library/test_library_writes.py`, `tests/gct/library/test_library_rules.py`,
  `tests/gct/library/test_library_classes.py`, `tests/gct/library/test_library_documents.py`,
  `tests/gct/library/test_library_document_failures.py`, `tests/gct/library/test_library_organise.py`.
