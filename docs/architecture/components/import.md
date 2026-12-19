# Component: import

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

Turns a PDF or PowerPoint file into passages the search can find and the Grounder can cite. It
reads each page or slide, splits the text into passages of a few hundred words, notes where each
one came from, saves them to the library, and draws pictures of pages and slides for the window.

## How it connects

- The helper's import operation calls the importer with the class and the file.
- The importer checks the file, parses it, splits it into passages, and saves them through the
  library's store. It then prepares the passages for meaning search.
- The window receives progress events while a file is read.
- A file that cannot be read is refused with a plain reason, and nothing from it is saved.

## Key decisions and why

- **Every passage knows its file and page.** Each passage sits within one page or slide. This
  is the citation's source, so a passage that spans two pages is never made.
- **Chunks are a few hundred words, with a short overlap.** The size is a starting value. The
  chunking strategy is tuned against the eval, not guessed, because it is the largest quality lever
  in retrieval.
- **Failed imports are refused with a plain reason.** An unreadable file, a file with
  the wrong ending, or one over the size limits is refused with a reason. A disk-full error or a
  temporary failure is refused with a message to try again; nothing retries it automatically.
- **Input has a ceiling.** Size and page limits guard against pathological input. They are not a cost
  cap: the ceiling refuses oversize input before any work is done. The exact numbers have been revised
  since the first design; the principle stands.
- **Slow parsing never runs on the window's path.** Parsing runs in the helper, so the window stays
  responsive.
- **The copy is checked before parsing.** The importer works on a checked copy of the file, and a file
  saved after a stop request is removed again.
- **A file's ending decides its reader.** A name with neither `.pdf` nor `.pptx` is refused, with a
  message asking the person to fix the name.

## Code files

- `src/gct/library/importer.py`: the import pipeline and its refusals.
- `src/gct/ingest/parse.py`: reads PDF and PowerPoint files, with their size limits.
- `src/gct/ingest/chunk.py`: splits the text into passages, with the word counts.
- `src/gct/ingest/pictures.py`: draws pages and slides as images.
- `src/gct/library/pictures.py`: the picture step for the library.
- Tests: `tests/gct/ingest/test_chunk.py`, `tests/gct/ingest/test_parse.py`,
  `tests/gct/ingest/test_pure.py`, `tests/gct/library/test_library_import.py`,
  `tests/gct/library/test_library_pictures.py`.
