# Component: search

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

Given a question and a class, finds the passages most likely to answer it. It ranks the class's
passages two ways, by the words in the question and by meaning, then combines the two rankings and
keeps the best few, at most one per page. It always searches one class only.

## How it connects

- The `ask` operation in the library calls the combined search. The eval calls it too.
- Keyword search reads the class's passages from the library and ranks them with the SQLite full
  text index.
- Meaning search loads the pinned search model and reads each passage's stored vector. The model is
  downloaded into its own folder and checked against fixed checksums before use.
- The result is a list of passages, each with a score. The score is the combined score: higher means
  a better match. The Grounder receives the passages in rank order and does not read the score.

## Key decisions and why

- **Two rankings, combined.** Keyword search finds exact terms; meaning search finds passages that
  say the same thing in other words. Each contributes by rank, not by raw score, so neither dominates
  because of its scale.
- **One passage per page, and a slide's notes are a place of their own.** Only the best passage
  from each page is kept, so one dense page cannot fill every slot. A slide's own text and its
  speaker notes count as two places, so both can reach the Grounder, as they could when they shared
  a passage. Keyword search still judges how rare a word is by the pages that hold it.
- **Only current passages are searched.** Passages a library update marked earlier stay for saved
  chats and review cards but are never ranked or prepared for search by meaning; see
  [library](library.md).
- **Missing model means keyword only, with a notice.** If the model is missing or fails its check,
  the answer still comes, using keyword search alone, with a notice that says so. The Terminal
  command adds the command that fetches the model; the window, which has no Terminal, does not. The
  notice is never hidden.
- **Retrieval is always scoped to one class.** A search never sees another class's passages.
- **A question can be limited to picked files.** When the person picks files in the message box, only
  those files' passages are ranked, so the best few come from them alone; a file from another class is
  refused. Answer now, Worked example (with its Practice problem) and Guide me all take the same list. A saved answer remembers the files it was limited to, so a reopened
  answer names them; answers saved before library version 10 name none.
- **The model is pinned and checked.** A fixed revision and checksums mean the model that searched a
  class is the one that was checked. A damaged file is refused, not used.
- **Two models are never mixed in one ranking.** Each stored vector records the model that made it. A
  vector from another model is made again with the current model and overwrites the old one. Decision
  0018 asked for a loud failure instead; the app re-makes the vector, and the rule against mixing
  models still holds.
- **One thread per text, several texts side by side.** The model works out each text on one thread.
  onnxruntime's default splits every step across a thread per core, and those threads spin while
  they wait for each other; on a busy Mac that took four to five times the computing time of one
  thread and answered later. Preparing many passages, as an import does, runs one text per core at
  once instead, so a long file still uses every core on a quiet Mac. The timings behind this are in
  the pull request that made the change.
- **The score stays at the boundary.** A score is converted into "higher is better" where it is
  made, so every later step can rely on that. (Decisions 0017 and 0024.)

## Code files

- `src/gct/search/combined.py`: combines the two rankings and applies the one-per-page rule.
- `src/gct/search/keyword.py`: keyword ranking with the SQLite full text index.
- `src/gct/search/meaning.py`: meaning ranking and preparing a class's passages.
- `src/gct/search/model.py`: the pinned model, its folder, its checks and its download command.
- `src/gct/search/passages.py`: reads a class's passages from the library.
- Tests: `tests/gct/search/test_keyword_search.py`, `tests/gct/search/test_keyword_search_unicode_forms.py`,
  `tests/gct/search/test_model_root.py`, `tests/gct/search/test_one_page_one_place.py`,
  `tests/gct/search/test_search_by_meaning.py`, `tests/gct/search/test_search_model.py`,
  `tests/gct/library/test_library_slides.py`, fixture `tests/gct/search/minilm_fixed_sentence.json`.
