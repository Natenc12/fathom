# Component: helper and Terminal command

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

Two front doors to the same library code.

- **The helper** is a Python process the app starts. It reads one JSON request per line on its
  input, runs the named operation (add a class, import a file, ask, guide, review, map and so on),
  and writes one JSON reply per line on its output. It is the only Python the window's world sees.
- **The Terminal command**, `tutor`, does the same jobs from a shell, for the owner's own use and
  for the eval. It prints each answer state under its own heading.

## How it connects

- The bridge starts the helper and sends it operations. The helper answers in the same order.
- The helper calls the import, search, Grounder, review and map code, and the library file; the
  Terminal command calls the same functions.
- Model choice is made in one place: the command reads the provider setting, and an unset setting
  means Claude. Setting it to the stand-in makes the free path.
- The helper sends all of its logging to its error output, so its replies alone own its standard
  output.

## Key decisions and why

- **One operation table.** Every operation the window can ask for is named in one table. An unknown
  name is refused with the list of names, so a typo does not fail silently.
- **Standard output is for replies only.** Anything else a library prints goes to the error output.
  A stray print would otherwise corrupt the replies.
- **Claude is called only when the provider is named.** The provider setting decides, and test runs
  and the eval set the stand-in on purpose. No test calls Claude.
- **An unset provider means Claude.** This matches the owner's login, and is called out as a sharp
  edge: a test or script must set the stand-in on purpose.
- **Limits are named constants.** Thumbnail, pacing and interrupt limits are named constants. The
  thumbnail limit is also written in the bridge, so a change must touch both.

## Code files

- `src/gct/library/helper.py`: the JSON-lines server and its operation table.
- `src/gct/library/cli.py`: the `tutor` command, the provider choice and the library location.
- `src/gct/library/__main__.py`: runs the `tutor` command as a module.
- Tests: `tests/gct/library/test_library_helper.py`, `tests/gct/library/test_library_helper_organise.py`,
  `tests/gct/library/test_library_cli.py`, `tests/gct/library/test_library_ask.py`,
  `tests/gct/library/test_library_check.py`, `tests/gct/library/test_library_conversations.py`,
  `tests/gct/library/test_library_examples.py`, `tests/gct/library/test_prepare.py`.
