# Component: import

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

Turns a PDF or PowerPoint file into passages the search can find and the Grounder can cite. It
reads each page or slide, cuts a PDF page into passages of a few hundred words and a slide into its
own text and its speaker notes, notes where each one came from, saves them to the library, and draws
pictures of pages and slides for the window.

## How it connects

- The helper's import operation calls the importer with the class and the file.
- The importer checks the file, parses it, splits it into passages, and saves them through the
  library's store. It then prepares the passages for meaning search.
- The window receives progress events while a file is read.
- A file that cannot be read is refused with a plain reason, and nothing from it is saved.

## Key decisions and why

- **Every passage knows its file and page.** Each passage sits within one page or slide. This
  is the citation's source, so a passage that spans two pages is never made.
- **PDF passages are a few hundred words, with a short overlap.** A PDF page is cut into
  250-word passages that overlap by 40. The size is a starting value. The chunking strategy is tuned
  against the eval, not guessed, because it is the largest quality lever in retrieval.
- **A slide's own text is one whole passage; its speaker notes are another.** This is vision line 4:
  a slide's picture carries no mark, so the cited text must be the whole slide, however long. The
  reader stores a slide's notes after its own text under a
  `Speaker notes:` heading, and one function splits the stored text at that heading. A slide's own
  lines are never blank, so the notes begin at the first blank line followed by the heading; the one
  stored text this misreads is a slide without notes whose first line is the heading itself, which
  reads as notes. The notes passage keeps the heading as its first words, so the model reads it as
  notes, and it is marked as notes in the library. A slide with only notes has only the notes
  passage. In a passage's id, the slide's own text takes position 0 and its notes position 1, so a
  slide of 250 words or fewer without notes keeps the id it had when slides were cut every 250
  words.
- **Failed imports are refused with a plain reason.** An unreadable file, a file with
  the wrong ending, or one over the size limits is refused with a reason. A disk-full error or a
  temporary failure is refused with a message to try again; nothing retries it automatically.
- **A file that is partly scans says so.** A page or slide without text is skipped, so nothing on it can
  be found or cited. When a quarter or more of a file's pages hold a picture and no text, the file is
  still added, and the message says how many of its pages answers cannot use. Handwriting (ink), a shape
  filled with a picture, and a chart or embedded object whose words cannot be read, count as pictures on
  a slide; blank pages, other drawn shapes and empty tables are not counted. Once the import ends, the
  window shows the message above the class's files, or under the refusal the files were added from,
  until the file is deleted, more files are added or the app closes.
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
- `src/gct/ingest/parse.py`: reads PDF and PowerPoint files, with their size limits, and splits a
  slide's stored text at its notes heading.
- `src/gct/ingest/chunk.py`: cuts a PDF page into passages, with the word counts, and a slide into
  its own text and its notes.
- `src/gct/ingest/pictures.py`: draws pages and slides as images, and counts those that hold a picture.
- `src/gct/library/pictures.py`: the picture step for the library.
- Tests: `tests/gct/ingest/test_chunk.py`, `tests/gct/ingest/test_parse.py`,
  `tests/gct/ingest/test_pure.py`, `tests/gct/library/test_library_import.py`,
  `tests/gct/library/test_library_pictures.py`, `tests/gct/library/test_library_slides.py`.
