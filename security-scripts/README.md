# Test scripts of the security thread

Not for merging. Copy them into a git-ignored `.work/` folder of the checkout; the paths expect
`/home/user/fathom/.work`. Everything runs on the stand-in, with made-up files and scratch libraries.

- `env.sh`: source it from a worktree's root. Sets the stand-in, a scratch library and the model folder.
- `checks.sh`, `queue.sh`: one full set of checks, and one set at a time over named worktrees:
  `(setsid ./queue.sh wt-a wt-b > out 2>&1 &)`. Never edit a worktree while its checks run.
- `quit.py`: how fast the helper stops when its input closes at awkward moments.
- `fakeclaude.py <path of the bundled claude program>`: a local server in its place, to count what
  the program sends. Run it under `unshare -rn`, so nothing can leave the machine.
- `old/`: libraries written by earlier versions, opened with today's code.
  - `mat.py <folder>` makes the files. For each version N, put that version's code in `old/vN`
    (`git archive <commit> src pyproject.toml | tar x -C old/vN`), then run
    `build.py N <files> libs/vN.sqlite3` with `PYTHONPATH=old/vN/src`.
  - `up.py libs <folder>` compares every row before and after; `kill.py` and `full.sh` try a kill and
    a full disk during the upgrade (`NEW` is the `src` folder to test, `PY` its Python).
    `after.py` checks that a new delete leaves nothing in the file.
  - First commit of each version: 1 a01c6b2, 2 26f546a, 3 70680c7, 4 b40245c, 5 3945aa1, 6 7746618,
    7 d351a09, 8 53e6d93, 9 490dbc6, 10 53f78fb, 11 b498591, 12 d8fa26d, 13 e9f1432, 14 812125c,
    15 5a5dbbf.
- `app/drive.mjs`: opens the real app on a virtual display (xvfb) and clicks, types and drops files.
  Never on the owner's computer. `ask.py` checks that classes stay apart; `proc.py` checks that no
  helper process outlives the app.
