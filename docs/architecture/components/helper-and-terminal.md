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

- The bridge starts the helper and sends it operations. The helper answers them in the same
  order, one at a time, except two that never wait: stopping an import, and the status, which
  has its own worker because its Claude sign-in check can take up to 20 seconds. The status
  leaves out the quieting of the PDF reader's log that the other operations run inside: that log
  level is shared, and two threads saving and restoring it out of order would leave it silenced.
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
  `null` when Claude is not the chosen model, or `{"state": "ready", "email", "plan"}`,
  `{"state": "signed-out"}` or `{"state": "unknown"}` from the check on the
  [Claude link](claude-link.md) page. The window checks at start and whenever it regains focus.
  The helper reads the search model once and keeps the answer, because reading it hashes about
  90 MB and the status comes on every return to the window. A model installed while the app runs
  shows once the app is opened again.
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
  or notice the helper sends it says what to do in the app instead: build the app again, sign in
  to Claude, add a file, make a class. Where the Terminal command shares the failure it keeps its
  own words, with the command to type. `tests/gct/library/test_window_words.py` reads every error
  and notice for a command.
- **Limits are named constants.** Thumbnail, pacing and interrupt limits are named constants. The
  thumbnail limit is also written in the bridge, so a change must touch both.

## Code files

- `src/gct/library/helper.py`: the JSON-lines server and its operation table.
- `src/gct/library/cli.py`: the `tutor` command, the provider choice and the library location.
- `src/gct/library/__main__.py`: runs the `tutor` command as a module.
- Tests: `tests/gct/library/test_library_helper.py`, `tests/gct/library/test_library_helper_organise.py`,
  `tests/gct/library/test_library_cli.py`, `tests/gct/library/test_library_ask.py`,
  `tests/gct/library/test_library_check.py`, `tests/gct/library/test_library_conversations.py`,
  `tests/gct/library/test_library_examples.py`, `tests/gct/library/test_window_words.py`.
