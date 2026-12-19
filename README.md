# Fathom

A study tutor that answers from **your own course materials** — every answer is either cited to
the exact slide/page it came from, or an honest *"that's not in your materials."* Trust is the
product. [`design/START-HERE.md`](design/START-HERE.md) explains the idea and the words used; it
was written for the hosted web app, so read the note at its top first.

## Who this is for

This is a personal project, built for the owner's own use on his own Mac and his own Claude
subscription. It is not a service, and it does not offer Claude to anyone else.

The tutor gets its answers from Claude through the Claude Agent SDK, using the Claude login
already on the machine. It has no sign-in screen of its own and needs no API key. Today it runs
as a Terminal command (`uv run tutor`, below). A first desktop window opens the study workspace:
make a class, add its files, ask, and open the page or slide an answer cites; the rest of the
window is being built ([#216](https://github.com/Natenc12/fathom/issues/216)).

The repository is public. If you run the code, you run it on your own responsibility, with your
own account. This is a statement of intended use, not legal advice.

## Status

**Where it is going:** [`docs/vision.md`](docs/vision.md) says what the app is when it is
finished.

**Now: a personal app on one Mac, built in stages.**
[#216](https://github.com/Natenc12/fathom/issues/216) tracks the move from the hosted
web app to a desktop app. Stage 1 is merged: one SQLite library file holds your classes and their
files, PDF and PowerPoint files are imported into it, and answers come from Claude on the Mac's
login, all through the `tutor` command (see Local setup). Stage 2 has removed the hosted web app:
the web client, the HTTP API, the job queue and worker, Postgres and the OpenAI provider are gone.
Search combines keyword search with search by meaning, which runs on a free local model
([#282](https://github.com/Natenc12/fathom/issues/282)). The desktop window has
started: `npm run desktop` opens an Electron window that starts the tutor in the background and
shows the study workspace. In it you make a class, add PDF and PowerPoint files and watch each
one being read, and ask questions. A follow-up joins the same saved conversation, and a citation
number opens its page or slide with the passage marked. Each class lists its saved chats in the
sidebar, newest first, with + beside it for a new chat: opening one shows its saved replies again without asking
anew, and a follow-up continues it. Each answer has a Copy button, which puts the answer and its
sources on the clipboard. Cmd-K searches classes, chats and actions, asks a typed question in the
class, opens a page the open chat cited, and switches the whole window between the light and dark look,
remembered until you choose Follow the Mac again. #216 lists the stages.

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

Changes land through ordinary branches and pull requests. Each pull request gets an independent
review, and the owner merges it by hand once CI is green; [`AGENTS.md`](AGENTS.md) has the rules
and the checks. #216 has the live build sequence. [`design/roadmap.md`](design/roadmap.md) is the
original plan for the hosted app, kept as history.

## Local setup

Prereqs: Python 3.14 and [uv](https://docs.astral.sh/uv/). For real answers, a Claude login on this
Mac. For the desktop window and the TypeScript checks, Node 26 and npm.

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

# 5. Come back to a conversation: list them, show one again, or ask a follow-up in it.
uv run tutor conversations Hydrology
uv run tutor show Hydrology 1
uv run tutor ask Hydrology "How is it measured?" --in 1

# 6. The desktop window: the same classes, files, questions and cited pages.
npm ci
npm run desktop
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
  kept in `~/Library/Application Support/Fathom/models`, or in `GCT_MODEL_DIR` if
  set. A model already in the old `Grounded Class Tutor/models` folder stays in use until a
  `Fathom/models` folder exists, so keep that folder. Running it again with the model already there downloads nothing.
- Search combines keyword search with search by meaning. With the model there, `tutor import`
  prepares each file for search by meaning and `tutor ask` searches both ways. Without it (or when
  it fails its check or does not run), `tutor ask` uses keyword search alone and prints one line
  saying search by meaning is off and keyword search was used; `tutor import` skips the
  preparation and says nothing.
- Settings come only from the shell environment; nothing reads a `.env` file.

The checks CI runs, all free: none calls Claude or any other answer model. The drive and the
tests that search by meaning need the local search model, so fetch it first (step 2 above).
Without it the drive fails and those tests skip; CI sets `GCT_REQUIRE_MODEL=1`, which makes them
fail instead.

```sh
uv run ruff check
uv run ruff format --check .
uv run mypy
uv run python tools/type_escapes.py --base "$(git merge-base origin/main HEAD)"
uv run python tools/drive.py      # the whole tutor on the stand-in model and a throwaway library
uv run pytest -m "not live"       # `live` tests call Claude on your login; run them only by hand
npm ci && npm run check           # the desktop code: tsc, eslint and the node tests in checks/
```

## Build the Mac app

`npm run build-app` builds `dist/Fathom.app`, the desktop window as an app that needs
no checkout, `uv` or terminal. It carries Electron, its own Python 3.14 with the packages `uv.lock`
pins, the window and tutor code that git tracks, the checked search model, and a small native
speech helper for asking by voice. Opened from Finder,
it uses `~/tutor.sqlite3` and answers from Claude on this Mac's login, as the `tutor` command does.
It is built for the Mac that builds it, and it is not signed or notarized.

The speech helper (`desktop/speech/listen.swift`) is compiled with `xcrun swiftc`, so building needs
the Xcode Command Line Tools. It uses the Mac's on-device speech recognition and never falls back
to a server. The build puts the microphone and speech recognition usage descriptions in the app's
`Info.plist`, so the first press of the microphone button asks for both permissions. A development
run (`npm run desktop`) does not use the helper: macOS checks the speech recognition description of the app that starts it, and the stock Electron used in development carries none, so the microphone button says that voice input works only in the built app.

`npm run build-app -- --demo` builds `dist/Fathom Demo.app`, for showing the tutor
with fictional course files. It shows "Demo · stand-in answers" in its window, answers only from
the free stand-in model, carries no Claude Agent SDK and ignores the shell's settings. Each copy
keeps its library and window data in a `Fathom Demo data` folder beside it, so two
copies in two folders share nothing. Delete that folder to start that copy afresh.

```sh
npm run build-app                              # dist/Fathom.app
npm run build-app -- --demo                    # dist/Fathom Demo.app
node checks/run-tests.ts desktop/packaging/clean-build.ts   # both, from a fresh clone, then moved
```

- The first build needs a network: it fetches Electron, Python, the locked packages and the
  search model. Later builds reuse uv's and npm's caches.
- Each build checks the new app with `desktop/packaging/prove-app.ts`, without opening its window,
  before it replaces the app already in `dist/`. A build that fails its checks leaves that app as
  it was.
- In a git worktree, the build and the clean-build check refuse to start until `GCT_MODEL_DIR`
  names a folder inside the worktree's `.work` folder, so they never read or fill your own model
  folder. The search model download, the test run and search by meaning refuse the same way, with
  a folder outside your home folder also allowed.
