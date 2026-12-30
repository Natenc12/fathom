# Component: helper and Terminal command

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

Two front doors to the same library code.

- **The helper** is a Python process the app starts. It reads one JSON request per line on its
  input, runs the named operation (add a class, import a file, ask, guide, review, map and so on),
  and writes one JSON reply per line on its output. It is the only Python the window's world sees.
- **The Terminal command**, `tutor`, makes classes, adds files, asks questions, shows past
  conversations, and lists and checks the library from a shell, for the owner's own use. It prints
  each answer state under its own heading.

## How it connects

- The bridge starts the helper and sends it operations. Changes, such as a new
  class, a rename, a move or a delete, run on one worker, one at a time, in the order they were sent.
- Long work (adding files, drawing the pages that are left, packing, a clean-up) has a line of its own,
  also one at a time. Each starts only when everything sent before it is done. Files are read and pages
  drawn in separate processes, which that line waits for, and only one page is drawn at a time.
- A change does not wait for files that are being added, so neither do the clicks and questions after
  it. There are three exceptions. Renaming or deleting the class that gets the files waits for them,
  and so does a check of the library. Deleting the file that is being added waits for that one file.
  A file deleted meanwhile stays deleted when the same file comes again later in the same lot.
- An import looks up its class by name at its place in the order of changes, not when its turn for long
  work comes. The files go to that class even if another copy of Fathom renames it while they wait. If it
  is deleted, the import is refused, also when a new class has its name.
- What asks Claude (a question, an example, Guide me, an answer check, a review question) has a worker
  of its own, so it starts while files are being added. The review overview runs there too, after the
  review question whose result it counts. A question waits there for the last change sent before it, and
  for packing or a clean-up that is under way, but never for an import. A
  change sent after it that names its class, or names no class, waits for the answer, and so does an
  import or a pack. Any other change goes ahead, so tidying up one class while Claude answers in another
  holds nothing up. Changes keep the order they were sent in, so one that waits also holds up those
  sent after it. A review overview that is still waiting its turn there holds no change up.
- A file that is still being added is left out of answers, new review questions, what Review counts and the Map
  until it is completely in, because Stop can still take it out again. If a class, or the picked files, hold
  nothing else, the question is refused with those words and nothing is saved.
  (`src/gct/library/adding.py`)
- While files are being added to the class, "not found" is never saved, because the answer may be in a
  file that is not in yet: the student is told to ask again once they are in, and the reply carries
  `"error_kind": "not-found-yet"`. Any other answer carries a
  notice that it may not use all the files, and what it says the files do not cover is saved with
  the words that some files were still being added. A picked file that is still being added isn't listed with
  the saved answer. From the moment an import is sent, its class counts as having files being added. The window
  sends one lot at a time, so files of the class that still wait for their turn are told with the question
  (`files_waiting`), and count the same.
- The worker for what asks Claude draws nothing, with one exception: a page that the question names,
  because its picture goes with the question. Only one page is drawn at a time, so while files are
  being added such a question may wait for its turn, for 10 seconds at most. Then it is answered from
  the words.
- Saving a very large file can keep the library locked for a while, so whatever is asked for
  while files are being added waits up to a minute for it. At other times what asks Claude, the review
  overview and the drawing of the pages that are left still wait that long, and everything else waits five seconds.
- Requests that only look something up, such as a chat, a source, the list of files or the pages for Search, have a
  second worker, so they are answered while an import or an answer is still running. A lookup sent
  after a change, such as a new class or a rename, waits for it. Each lookup also keeps its place in
  the order of changes, so a change never overtakes a lookup sent before it. When that place is
  reached, the lookup is done there if the second worker could not. That happens
  when a page is not drawn yet, when the library is locked as the lookup opens it, and whenever the
  lookup is refused, as when its chat or file is gone. A page that must be drawn while files are being
  added is the one exception: it waits behind them in the line for long work, and changes go past it.
  Nothing runs beside the first request, because opening an older library upgrades it.
- Quitting is the one time a change does not wait its turn. The bridge's last line is `quit`. The
  helper then drops the questions, imports and lookups still waiting for their turn, and does
  the waiting changes on the lookups' worker, in order, after any lookups already there, while the
  others finish what they are doing. An import finishes the file it is adding, if it can in the three
  seconds there are, and starts none after it. A later change that names a class of a refused change
  waits with it, and one that names a class of a change still running waits until that one is done,
  so a class is not deleted while a chat is on its way out. If the library refuses that chat's move
  again, the class stays. Changes to other classes do not wait. A change refused there, as when the
  library is locked, is tried once more. It waits at most a quarter of a second for an answer or an
  import, and is then tried beside it, so quitting does not take as long as they do. The answer goes
  on, and is saved if it ends before the bridge ends the helper. From `quit` on, Python's threads
  also take turns far more often than usual, so work that keeps Python busy elsewhere does not hold
  up these changes. Input that closes without that line is not a quit: what was sent is still done,
  in order, except that adding files ends at the next thing it has to say about them, because nobody
  is left to hear it.
- Packing the library file after a large delete takes its turn in the line for long work, so it never
  runs while Claude answers or files are being added. It is put off if anything the person asked for
  is waiting when its turn comes, or arrives while SQLite gathers what is kept. Writing that back
  over the file cannot be stopped, and is about three quarters of the time: whatever is sent then,
  lookups included, waits for it to end. A pack that meets another program using the library is put
  off as well. Quitting is treated like something the person asked for. The Terminal command deletes
  nothing, so it never packs.
- Four operations never wait: stopping an import, stopping a question, saying which library file is in use, and the
  status, which has its own worker because its Claude sign-in check can take up to 20 seconds.
- After its first request, the helper deletes upgrade copies the usual library no longer needs. This
  runs in the line for long work, so never during an answer or an import. It stops as soon as the person
  asks for something or the app quits, and starts again behind that request. The Terminal command
  deletes nothing. The rules are on the [library](library.md) page.
- The helper calls the import, search, Grounder, review and map code, and the library file. The
  Terminal command calls the same functions to import and to answer. Guide me, making a worked
  example or a practice problem, review and the map are only in the window.
- Model choice is made in one place: the command reads the provider setting, and an unset setting
  means Claude, except in a git worktree. Setting it to the stand-in makes the free path.
- The helper sends all of its logging to its error output, so its replies alone own its standard
  output.

## Key decisions and why

- **One operation table.** Every operation the window can ask for is named in one table. An unknown
  name is refused: the window gets the general "not finished" words, and the helper's error output
  lists the names in that table.
- **The status says whether Claude is signed in.** Its reply holds `search_problem` and `claude`:
  `null` when Claude is not the chosen model, or `{"state": "ready", "email", "plan"}`
  (with `address` when questions go through another address),
  `{"state": "signed-out"}` or `{"state": "unknown"}` from the check on the
  [Claude link](claude-link.md) page. The window checks at start and whenever it regains focus.
  The helper reads the search model once and keeps the answer, because reading it hashes about
  90 MB and the status comes on every return to the window. A model installed while the app runs
  shows once the app is opened again. When there is a second library in the home folder, the reply
  also holds `second_library`: the sentence the window shows about it.
- **A question can be stopped, and so can a check of an answer and Review's work.** `stop-ask` names
  the request to end: an ask, a guide step, a check of an answer, a review question being written or
  one being added to Review. One that has not
  begun, because a change before it is still waiting its turn or an answer is being written, is answered as stopped at once and never begins. One that is
  running has its request to Claude ended, and nothing asks Claude again for it, neither a second
  try nor a retry. Its own reply then comes back with `"error_kind": "stopped"`, and nothing is
  saved. If the answer was finished before the stop took hold, it is saved and sent as usual.
  Stopping a request that is not there changes nothing. (`src/gct/library/helper.py`)
- **An answer the library could not save can be saved later, exactly as it was checked.** When saving
  fails because the disk is full or the library is locked, the reply of the question carries `unsaved`,
  a name for the answer, and the helper keeps the answer in memory: the last 20 of them, until the
  helper ends. `save-answer` names it with the class and the chat (`null` for a new one), and saves it
  once; the window never sends an answer's text back. A new chat goes to the class by its ID, so also
  after a rename, and an answer for a chat goes to the class the chat is in now. It is a change like any
  other: it keeps its place in the order, and at a quit it is saved whole or not at all. A refused save
  keeps the answer for another try. An answer the helper no longer has is refused with
  `"error_kind": "answer-gone"`, and one whose chat or class is gone with `"error_kind": "chat-gone"`.
  (`_kept` and `_save_answer` in `src/gct/library/helper.py`)
- **A signed-out Claude is a kind, not words.** When an ask, a guide step, an answer check or a
  review request fails because Claude is not signed in, its reply carries
  `"error_kind": "claude-signed-out"` beside error text that names no command, so the window can
  offer Sign in to Claude without reading the words. The Terminal command prints its own words,
  which still say how to sign in from Terminal.
- **Standard output is for replies only.** Anything else a library prints goes to the error output.
  A stray print would otherwise corrupt the replies.
- **The provider setting decides which model answers.** An unset setting means Claude, except in a
  git worktree, where anything that needs Claude or the stand-in is refused until the setting
  names one of them. The full rule is on the [Claude link](claude-link.md) page.
- **The window's words name no command.** The window has no Terminal (issue #418), so a refusal
  or notice the helper sends it says what to do in the app instead: put a fresh copy of Fathom on
  this Mac, sign in to Claude, add a file, make a class. Where the Terminal command shares the failure it keeps its
  own words, with the command to type. `tests/gct/library/test_window_words.py` reads every error
  and notice for a command.
- **Both source lists use the same numbers.** The helper and Terminal number passages in
  the order they first appear in the answer. They group passages from the same page or slide
  on one line, with a separate line for speaker notes. The helper includes `part` on a source
  when it knows which part of the slide it came from. Older sources keep their page or slide
  number alone.
- **The Terminal prints a formula as text.** Claude writes formulas in LaTeX, which a terminal cannot
  draw, so `tutor` prints `\(\frac{1}{2}\)` as `1/2`. Code in the answer, between backticks too, stays
  as written. The window and the Terminal take the same words for a formula.
- **A refusal's heading fits a question and a worked example.** `tutor show` also prints chats from
  the window, where a worked example can be refused on a topic the files do explain, because no
  solved problem on it was found. The library does not save which it was, so the heading says that
  what was asked for was not found, not that the files do not cover it.
- **Limits are named constants.** Thumbnail, pacing and interrupt limits are named constants. The
  thumbnail limit is also written in the bridge, so a change must touch both.

## Code files

- `src/gct/library/helper.py`: the JSON-lines server and its operation table.
- `src/gct/library/cli.py`: the `tutor` command, the provider choice and a library the person names.
- `src/gct/library/__main__.py`: runs the `tutor` command as a module.
- Tests: `tests/gct/library/test_library_helper.py`, `tests/gct/library/test_library_helper_organise.py`,
  `tests/gct/library/test_library_cli.py`, `tests/gct/library/test_library_ask.py`,
  `tests/gct/library/test_library_check.py`, `tests/gct/library/test_library_conversations.py`,
  `tests/gct/library/test_library_examples.py`, `tests/gct/library/test_library_helper_reads.py`,
  `tests/gct/library/test_window_words.py`.
