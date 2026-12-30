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
- **Keep useful findings from a damaged library.** If SQLite reports damage during `tutor check`,
  Fathom checks the links in each table separately. One unreadable table can no longer hide
  broken links in another. The check reports any interruption once, after the findings.
- **Upgrades are all or nothing, and copied first.** Each step runs in one transaction, so a failing
  step undoes the earlier steps too. The file is copied before any step runs, and the copy is never
  overwritten by another.
- **An upgrade can rebuild a table, so it checks the links itself.** SQLite cannot widen a table's
  rules in place, so a step may copy a table out, drop it and make it again with the same row ids.
  Foreign keys are turned off for the upgrade, or dropping the table would delete every row that
  points at it. Before the upgrade is kept, a foreign-key check runs; any broken link undoes the
  whole upgrade. Foreign keys are turned back on, and confirmed, whether or not it succeeded.
- **The usual library lives in Fathom's own folder.** It is
  `~/Library/Application Support/Fathom/tutor.sqlite3`. Earlier versions kept it at `~/tutor.sqlite3`.
  One module decides which of the two is in use, each time the library is opened: the new place,
  unless only the old one holds something. A file named by `GCT_LIBRARY` or `--library` is used where
  it is and never moved, whatever its name. If that name is the old place and the library has moved,
  the refusal says where it is now, and no second library is made there.
- **A second library is named, not touched.** An older Fathom looks only in the old place, so making a
  class in it starts another library there. When both places hold a Fathom library, the window and
  each Terminal command say so, with both paths, until one is renamed or moved.
- **Moving is one rename, and only when nothing is in doubt.** The helper and each Terminal command
  try it as they start, before they open the library. SQLite first undoes a write that a crash cut
  off and takes the exclusive lock, so nobody is reading or writing. That lock does not show a
  program that has the library open but idle, as a Fathom does while Claude answers, so `lsof` must
  also list this process and no other. A program that opened the old path meanwhile waits for the
  lock, then sees the file has moved and opens the new place. The rename leaves the file whole in one
  place or the other, even if the power fails.
- **Otherwise the library stays and is used where it is.** That is the case when the old file is a
  link, is not a Fathom library, is locked or open elsewhere, or has a `-journal` or `-wal` file
  left; when such a file waits in the new place, because SQLite would play it into the library; when
  the new place already holds a library, which then wins; when `lsof` gives no answer; and when the
  rename fails, as it does between two disks. The next start tries again. Only making a class ever
  creates a library file, so an open that comes too late never leaves an empty one in the old place.
- **Upgrade copies move with the library and then go by themselves.** A copy that cannot be moved
  stays and stops nothing. All of them stay while a second library is in the home folder, or while
  the library in use is a link, because then a copy could belong to the other one. Beside the usual library, once a newer copy exists the older ones are
  deleted, and the newest is deleted two weeks after it was made. A file counts as a copy only when
  its whole name fits, it is a Fathom library older than the version in its name, no unfinished write
  is left beside it, and it shares a class with the library in use or holds none.
- **A copy with a class that may exist nowhere else is never deleted.** Someone can open a copy with
  the Fathom that fits it and make a class there. SQLite numbers classes and files in the order they
  are written, so when the copy has a class, or a file in another class, that came after this one or
  its first file and that the library still holds, this class was in the library once and has been
  deleted from it since: it does not keep the copy. Any other class does. A brand-new library shares
  nothing with the copies of a lost one, so it never deletes them. Work added to a class that both
  hold, or that the library once held, does not keep a copy. All this is true only while a file never
  changes class and no id is ever written twice: a feature that changes either must change this rule
  first.
- **Deleting has two more conditions.** The library must be an ordinary file, because a link could
  lead to one of the copies. It must also open at the current version and pass SQLite's `quick_check`.
  A copy dated in the future is kept.
- **Shape is checked, not just the version.** The stored table definitions are compared with the
  expected shape, so a reformatted definition still opens while a changed one does not.
- **Each passage has one page or slide.** A passage's position is a single page or slide, never a
  range, so a citation always names one place.
- **The file name is stored once, on the document.** Stored passages carry no file name; search reads it from the document. The name travels with each search result and with each saved citation, so a citation shown on screen needs no extra lookup. While the file is in the library, a saved
  citation shows the name the file has now. Deleting a file or its class writes its last name into the
  citations and picked files that name it, so an old answer never takes the name of another file.
- **A page without words can be cited too.** It has no passage, so a citation of it names the page
  itself: `page:`, the file's checksum, the class and the page number. Such a citation opens the page
  with no words marked, follows a new file name, and counts as a cited page on Home and the map, as
  any other. Nothing was added to the library's shape for it. An older Fathom that opens the library
  shows the saved answer, and says of such a source that it may have been deleted. It cannot be added to
  Review, because there are no words to ask about.
- **A document is either fully there or not there.** Its record, pages and passages are written in one
  transaction, so a partial import never shows up in search.
- **The library is its owner's alone, and deleted text is cleared.** A new library is made readable only
  by the account that owns it, and opening one gives it, and the copies earlier upgrades kept beside it,
  the same protection. So do a second library and copies left in the home folder, though nothing in them
  is changed. SQLite marks
  deleted pages as free but leaves their text in the file; every connection here turns on
  `secure_delete`, which writes over them. Some deleted text can still be in a file: what versions
  before this one deleted, and a small piece SQLite left behind when it moved rows between pages, stay
  until that space is used again or the library is packed; a copy from before an upgrade keeps what it
  held until it is deleted. Clearing needs about as much free disk space as the text being deleted, so
  a delete that does not have it is done again without clearing: making room comes first.
- **A copy opened in Preview does not stay for good.** Open in Preview hands the Mac a private copy in
  the temporary folder. Copies more than a day old are removed when Fathom next opens, also one that
  is still open. A newer one stays, also when its file is deleted, because Preview may be showing it.
  (`src/gct/library/previews.py`)
- **An upgrade cut off part way leaves one copy, not one for each try.** Before it changes anything, an
  upgrade looks for a copy beside the library that holds exactly the same bytes, and uses that one
  again. A copy that differs is never replaced, and a copy used again is kept even if the upgrade fails.
- **A large delete gives its space back.** SQLite keeps the pages a delete empties inside the file
  and fills them again later, so the file never shrinks by itself. After a class or file is deleted
  in the window, the library is packed (`VACUUM`) if its empty pages come to at least 50 MB and a
  tenth of the file. Less than 50 MB is little to a Mac, and the next files fill it. A pack rewrites
  everything that is kept, so the tenth keeps a large library from being rewritten for a little
  space, while one class out of several still counts. Every empty page counts, whichever delete left
  it. The [helper](helper-and-terminal.md) picks the moment. The window asks again after each start,
  because a quit right after a delete leaves the space in the file.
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
- **Versions 2 to 14 upgrade; version 1 is refused.** The upgrade chain is listed in one place, and
  a new version needs a new step, an entry and a test. A step is SQL statements; the steps to
  versions 11, 13 and 14 also run one Python step each in the same transaction, which goes through
  the slide decks, or for version 14 every file.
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
- **Version 14 gives old passages the lines of their pages.** Each passage's text is laid out again
  from the page text stored when the file was read, so no file is opened. It finds a passage by its
  id, which is made from its words on one line, so only the white space inside its text changes; ids,
  chats, review questions, marks and the words search reads stay as they are. A passage that no
  longer matches its page keeps its text. Search by meaning also began to read twice as far into a
  passage with this version. The upgrade keeps every vector, so the next question is answered with
  what is there, and lists every current passage in `passages_to_read`, unless the library holds no
  vector at all. While the window is open, the background work that draws old files' pictures then
  goes through that list, eight passages at a time. A passage with no vector, such as one that version
  13 took it from, comes first. One that was never cut short leaves the list with the vector it has,
  and a longer one is read again. `tutor` commands do not do this work; they search with the earlier
  vectors until the window has.
- **Every class keeps a number for its shape and colour.** The window draws 25 pairs. A new class
  takes the first number from 0 that no other class has, and a rename leaves it alone. Once all 25
  are taken, it takes the lowest of those the fewest classes have. A class in the window's Undo
  notice is still in the library, so it still has its number. Version 15 added the number, and gave
  the classes already there theirs in the order of the class list, so each looks as it did before.
- **Files come in the order of their numbers everywhere.** "Week 2" is before "Week 10" in Files,
  Review, Map, the message box's file list and `tutor list`, and in which pages Review asks about
  first. The library sorts them inside SQLite with the rule Map uses (`natural_key`), so no caller
  sorts for itself.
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
- `src/gct/library/usual.py`: which file is the usual library, its move, and deleting old copies.
- `src/gct/app_folder.py`: Fathom's folder, shared with the search model.
- `src/gct/sandbox.py`: the rule that refuses library paths outside the allowed places.
- `src/gct/search/passages.py` reads passages through its own read-only connection; see [search](search.md).
- Tests: `tests/gct/library/test_library_open.py`, `tests/gct/library/test_library_upgrade.py`,
  `tests/gct/library/test_library_usual_place.py`,
  `tests/gct/library/test_library_writes.py`, `tests/gct/library/test_library_rules.py`,
  `tests/gct/library/test_library_classes.py`, `tests/gct/library/test_library_documents.py`,
  `tests/gct/library/test_library_pack.py`,
  `tests/gct/library/test_library_document_failures.py`, `tests/gct/library/test_library_organise.py`,
  `tests/gct/library/test_library_slides.py`,
  `tests/gct/library/test_library_examples.py` (the made-up label and its upgrade),
  `tests/gct/library/test_library_refresh.py` (the upgrade to version 13),
  `tests/gct/library/test_library_line_breaks.py` (the upgrade to version 14),
  `tests/gct/library/test_library_class_pairs.py` (the upgrade to version 15).
