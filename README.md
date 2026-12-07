# Grounded Class Tutor

A study tutor that answers from **your own course materials** — every answer is either cited to
the exact slide/page it came from, or an honest *"that's not in your materials."* Trust is the
product. [`design/START-HERE.md`](design/START-HERE.md) explains the idea and the words used; it
was written for the hosted web app, so read the note at its top first.

## Who this is for

This is a personal project, built for the owner's own use on his own Mac and his own Claude
subscription. It is not a service, and it does not offer Claude to anyone else.

The tutor gets its answers from Claude through the Claude Agent SDK, using the Claude login
already on the machine. It has no sign-in screen of its own and needs no API key. Today it runs
as a Terminal command (`uv run tutor`, below); a desktop window is planned
([#216](https://github.com/Natenc12/grounded-class-tutor/issues/216)).

The code is public, but if you clone it, you run it on your own responsibility, with your own
account. This is a statement of intended use, not legal advice.

## Status

**Where it is going:** [`docs/vision.md`](docs/vision.md) says what the app is when it is
finished.

**Now: a personal app on one Mac, built in stages.**
[#216](https://github.com/Natenc12/grounded-class-tutor/issues/216) tracks the move from the hosted
web app to a desktop app. Stage 1 is merged: one SQLite library file holds your classes and their
files, PDF and PowerPoint files are imported into it, and answers come from Claude on the Mac's
login, all through the `tutor` command (see Local setup). Stage 2 has removed the hosted web app:
the web client, the HTTP API, the job queue and worker, Postgres and the OpenAI provider are gone.
Search combines keyword search with search by meaning, which runs on a free local model
([#282](https://github.com/Natenc12/grounded-class-tutor/issues/282)). The desktop window is
planned; #216 lists the stages.

**Before the move: the hosted web app (history).** These slices were built for the hosted app.
Stage 2 removed their web, queue and database code; the grounding core they proved (the Grounder,
the file reader and chunker, and the eval scoring) is still in use.

- **Slice 0 — Foundation: complete** (schema + swappable provider interfaces, smoke-verified).
- **Slice 1 — Tracer bullet: complete** — the grounding loop end-to-end (parse → chunk → embed →
  index → retrieve → ground → cited answer / refusal), driven by a script, proven on real course
  materials. See [`eval/FINDINGS.md`](eval/FINDINGS.md) for what the live runs showed.
- **Spike Pass 1 — validation: complete.** Chunking + generation run on the tracer; the verdict, and
  the bars it does not clear, are [ADR 0026](design/decisions/0026-spike-pass-1-verdict.md).
- **Slice 2 — Real write path: complete** — upload becomes a real job: queued → processing →
  ready/failed, at-least-once, crash-safe with one worker, with no partially-indexed file ever
  visible.
- **Slice 3 — API adapter: complete** — a thin HTTP layer over the core: create a class, upload,
  poll status, ask.
- **Slice 4 (client): not finished.** The React client only got as far as a typed API client and a
  placeholder page.

[The ready frontier](https://github.com/Natenc12/grounded-class-tutor/issues?q=is%3Aopen+label%3Aready)
tracks what's ready to pick up — the board is the single writer for that, so this file doesn't
restate it.

#216 has the live build sequence. [`design/roadmap.md`](design/roadmap.md) is the original plan for
the hosted app, kept as history.

## Local setup

Prereqs: Python 3.14 and [uv](https://docs.astral.sh/uv/). For real answers, a Claude login on this
Mac.

```sh
# 1. Python deps. --extra dev brings the Claude Agent SDK, pytest and ruff; a bare
#    `uv sync` leaves them out, and uninstalls them if they are there.
uv sync --extra dev

# 2. Fetch the free local search model, which search by meaning needs.
uv run python -m gct.search.model

# 3. Make a class, add a course file to it, and ask it a question (keep the quotes).
uv run tutor add-class Hydrology
uv run tutor import Hydrology ~/Downloads/notes.pdf
uv run tutor ask Hydrology "What is base flow?"

# 4. See your classes and their files, and check the library is sound.
uv run tutor list
uv run tutor check
```

- `uv run tutor` on its own lists the commands; `uv run tutor ask --help` explains one.
- The library is the file `~/tutor.sqlite3`. To use another file, add `--library PATH` to a
  command, or set `GCT_LIBRARY`.
- Answers come from Claude on this Mac's login, and each question uses your Claude plan's limits.
  If the login is missing or has expired, the tutor stops and says how to sign in.
  `GCT_CLAUDE_MODEL` picks the Claude model (`sonnet` if unset).
- `GCT_PROVIDERS=standin` swaps in a free stand-in model that matches words and does not really
  read. It is for trying the commands and for tests, not for study. Unset, the tutor uses Claude.
- `uv run python -m gct.search.model` fetches the free local search model (MiniLM, about 91 MB)
  that search by meaning needs, in one pinned version, and checks it before keeping it. It is
  kept in `~/Library/Application Support/Grounded Class Tutor/models`, or in `GCT_MODEL_DIR` if
  set. Running it again with the model already there downloads nothing.
- Search combines keyword search with search by meaning. With the model there, `tutor import`
  prepares each file for search by meaning and `tutor ask` searches both ways. Without it (or when
  it fails its check or does not run), `tutor ask` uses keyword search alone and prints one line
  saying search by meaning is off and keyword search was used; `tutor import` skips the
  preparation and says nothing.
- Settings come only from the shell environment; nothing reads a `.env` file.

The checks the merge check runs, all free: none calls Claude or any other answer model. The drive
and the tests that search by meaning need the local search model, so fetch it first (step 2
above). Without it the drive fails and those tests skip; the merge check sets
`GCT_REQUIRE_MODEL=1`, which makes them fail instead.

```sh
uv run ruff check
uv run ruff format --check .
uv run python tools/drive.py      # the whole tutor on the stand-in model and a throwaway library
uv run pytest -m "not live"       # `live` tests call Claude on your login; run them only by hand
```

## Build the Mac app

Prereqs: Node 26 and npm, and uv. On a fresh clone, one command builds the app:

```sh
npm run build-app
```

- It makes `dist/Grounded Class Tutor.app`. Drag it to Applications and open it from the Dock.
  It is unsigned and built for this Mac.
- The app carries everything it runs on: the desktop window, its own Python 3.14 with the tutor
  and the packages in `uv.lock`, and the pinned search model. Once built, it needs neither the
  repo, uv nor Node, so moving, renaming or deleting the repo does not affect it.
- The command installs the Node packages if they are missing, and fetches the search model if it
  is not on this Mac yet (step 2 of Local setup). Building again replaces the app in `dist/`.
- The app uses the Claude login already on this Mac and the same library as the `tutor`
  command, `~/tutor.sqlite3`.
- At the end the command opens the built app once, on the free stand-in model and a throwaway
  library, and fails if the app does not work. To run that proof again on a built app:
  `node checks/run-tests.ts desktop/packaging/prove-app.ts`.
