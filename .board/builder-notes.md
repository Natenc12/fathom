- Tests: `uv run pytest -m "not live" -q`.
- Before any `tutor` command, run `export GCT_LIBRARY=<your scratch folder>/lib.sqlite3` and
  `export GCT_PROVIDERS=standin`, each as its own command. Never rely on a `--library` path held in a
  shell variable: this shell is zsh and does not split words.
- Never open `~/tutor.sqlite3`, the owner's real library.
- Make no real calls to Claude and run nothing marked `live`. With `GCT_PROVIDERS` unset or `claude`,
  any command that generates an answer (`tutor ask`, the recorder) makes a real call on the owner's
  login even with no `claude` on `PATH`: the Claude Agent SDK bundles its own copy. Test those cases
  through the selection function, the overview or `--help`, never through `ask`.
- Never print or read `.env`.
