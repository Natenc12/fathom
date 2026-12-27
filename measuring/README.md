# Measuring scripts

Scripts from the performance rounds, kept as they were used. This branch is not meant to be merged.
They measure a real Fathom with the free stand-in model, on made-up libraries that they build
themselves. They never call Claude and never open a real library.

## Before you start

The paths are written into the scripts:

- `/home/user/scratch/tools`: this folder. Copy it there first.
- `/home/user/scratch/models`: the search model (`GCT_MODEL_DIR=... uv run python -m gct.search.model`).
- `/home/user/scratch/libraries`: the libraries that `build.py` makes, with `extra/` (files to add).
- `/home/user/wt/<tree>`: a git worktree for each version, with `uv sync --extra dev` and `npm ci`
  (or a copy of `node_modules`) done. `<tree>` below is its folder name.

Then, in every shell:

    export GCT_PROVIDERS=standin GCT_LIBRARY=/home/user/scratch/x.sqlite3 GCT_MODEL_DIR=/home/user/scratch/models
    export PATH=/opt/node26/bin:$PATH

The app opens on a virtual display (`xvfb-run`). Run it only on a machine without a person's screen.
Measure one thing at a time, on a quiet machine.

## Making files and libraries

| Script | What it makes |
|---|---|
| `build.py <path without ending> small\|normal\|large` | a library: 1 class with 4 files, 3 with 40, or 9 with 560 |
| `meta.py <path without ending>` | the `.json` beside it, which names the chat to open and the question |
| `heavyfiles.py` | `heavy/`: a 60-page scan (127 MB) and a 1,000-page PDF |
| `huge.py` | `heavy2/`: poster-size pictures in a PDF and in slides |
| `photodeck.py` | `heavy3/`: 30 slides with phone photos |

Run them with a worktree's `.venv/bin/python`.

## Measuring the app

| Script | What it measures |
|---|---|
| `one.sh <tree> <size> [out.jsonl]` | a student's day (`day.mjs`): open, chat, type, ask, search, Map, Files, add, delete, Review, quit |
| `table.py <out.jsonl>...` | a table of those results, version by version |
| `S=first PAUSE=0 scene.sh <tree> <size>` | the first question after opening; `PAUSE` waits that many ms first |
| `S=scene`, `S=prof` with `scene.sh` | scrolling and drawing cost, with changed styles; made by `mkscene.mjs` and `mkprof.mjs`, whose arguments are at their top |
| `limits.sh 1500M 1200M ...` | the app with really limited memory (`mem.mjs`), in the cgroup `/sys/fs/cgroup/memory/fathomtest`; make it first (cgroup v1, root) |
| `kills.sh` | what the window says when the helper or the window's page is killed while files are added |

`mkmem.mjs` makes a `mem.mjs` without the last corrections; use `mem.mjs` as it is.

## Measuring the helper and the parts below it

| Script | What it measures |
|---|---|
| `startops.py <worktree path> <size>` | each request that the window sends at the start |
| `listtime.py <worktree path> <library>` | the first list after a start |
| `addmany.py <worktree path> <n> <files pattern>` | adding n files, with the time in each step |
| `helperquit.py <worktree path>` | how fast the helper ends |
| `peaks.py <files>` | most memory and time of the reading and the drawing process |
| `phases.py`, `overlap.py`, `embed.py`, `drawcpu.py` | parts of an import: steps, two at once, search preparation, drawing |

## Measuring the checks

| Script | What it does |
|---|---|
| `checks.sh <worktree path> [py]` | every check in AGENTS.md, results in `/home/user/scratch/checks` |
| `npmtest.sh <n>` | `npm test` n times with processor use; the worktree is written inside |
| `shares.sh <redraw> <layout> <n>` | the window checks in so many shares side by side |
| `ci.sh <commit>` | how long each job on GitHub took |

## Round 4

`<tree>` is a worktree's name under `/tmp/w`. Put `taskset -c 0` in front for one busy processor.

| Script | What it measures |
|---|---|
| `SC=busy ./sc.sh <tree> <size>` | a whole session in the real app (ask, cite, Map, Review, long chat, Guide me) while files are added; `ADD=0` without, `ROUNDS=n` |
| `SC=busyp ./sc.sh <tree> <size>` | the same, with a profile of the window during the second question and what the page said when |
| `SC=longprof ./sc.sh <tree>` | processor time and profiles of the app and the window while a 150-question chat opens |
| `SC=firstapp`, `SC=click`, `SC=cls`, `SC=rename` | first day; a click right after a long chat; a class made, and a chat opened after a rename, during an import |
| `SC=oldcite ./sc.sh <tree>` | how soon an old citation of a long chat shows its quote and its page |
| `SC=searchall ./sc.sh <tree>` | each key typed in Search over a term's 3,184 questions |
| `ci_times.py <run id>` | the steps and lengths of a CI run's jobs |
| `cpuwho.py` | which part of Fathom uses the processor, twice a second |
| `sampled.py`, `stall.py <worktree path> <seconds>` | what every helper thread is doing, ten times a second |
| `mapsize.py`, `maplinks.py <worktree path>` | size and time of the Map's reply |
| `beside.py`, `term.py`, `bigclass.py`, `firstday.py`, `srcs.py` | the helper alone: beside an import, a term, a 1 GB class, a first day, sources of a long chat |
| `killpack.py <worktree path> [quit]` | the library after a kill or a quit while space is given back |
| `deadlock.py` | requests that once made the helper wait for itself |

## Round 5

`<tree>` is a worktree's name under `/home/user/wt`. Every script here uses the free stand-in.

| Script | What it does |
|---|---|
| `runs.sh <out> <rounds> <size> <tree>...` | a student's evening in the real app, the versions in turn; `<size>` is `evening` or `big` (made by `build.py`) |
| `evtable.py <jsonl>...` | the medians of those runs, side by side |
| `SC=clicks` | Map topic, Search and Review opened many times, alone |
| `SC=slow` | what the window says while a made-up Claude is busy, thinks and writes slowly (`slow/sitecustomize.py`) |
| `SC=idlewait` | processor time while a question waits |
| `quitplain.mjs`, `quitadd.mjs <tree>` | how long quitting takes, with nothing added and after adding files |
| `reaped.py <command>` | runs a command and clears away ended processes, so quitting is timed as on a Mac |
| `SC=sleepy` | the app and its helper stopped and let go on, as in a sleep; written, never run |
| `full.sh <worktree path> [base]` | every check in AGENTS.md, results in `/home/user/scratch/checks/<tree>` |

## Pitfalls

- A stall is not always where the processor time goes. Look at what the page says when, and at what each thread waits for, before changing anything.
- One big reply holds up every later one: they share one pipe.

- Measure scrolling at 2x scale (`DPR=2`). At 1x, Linux repaints everything and the numbers mislead.
- After adding files, quitting looks 1.5 s slower in a container: ended processes wait for PID 1.
- Without `GCT_MODEL_DIR` the preparation for search is skipped without a word in `phases.py`.
- A background command here is stopped after 30 minutes unless it is given more time.

The made-up long chats store their citations' labels as `[S1]`; Fathom stores `S1`, so nothing there can be clicked. Copy the library and run `update citations set label = trim(label, '[]')` first (that is `largecite`).
