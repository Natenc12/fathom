- Tests: `uv run pytest -m "not live" -q`.
- Start every `tutor` command with `GCT_LIBRARY=<your sandbox>/.work/<ticket>/lib.sqlite3
  GCT_PROVIDERS=standin`, on the same command part as the tutor, with `<your sandbox>` written out
  as an absolute path, for example `cd <your sandbox> &&
  GCT_LIBRARY=<your sandbox>/.work/<ticket>/lib.sqlite3 GCT_PROVIDERS=standin uv run tutor list`.
  An `export` earlier in the command does not count, and a `--library` argument must also be an
  absolute path inside `<your sandbox>/.work/`: `tools/hooks/library_guard.py` refuses the command
  otherwise. Never rely on a `--library` path held in a shell variable: this shell is zsh and does
  not split words.
- Never open `~/tutor.sqlite3`, the owner's real library.
- Make no real calls to Claude and run nothing marked `live`. With `GCT_PROVIDERS` unset or `claude`,
  any command that generates an answer (`tutor ask`, the recorder) makes a real call on the owner's
  login even with no `claude` on `PATH`: the Claude Agent SDK bundles its own copy. Test those cases
  through the selection function, the overview or `--help`, never through `ask`.
- Never print or read `.env`.
