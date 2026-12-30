# Fathom

A Mac study app that answers from your own course materials. Every answer cites the exact page or slide it came from. When your files cover only part of a question, it answers that part and names what is missing. When they cover none of it, it says so plainly. Practice problems that Claude makes up are always labelled as made up. Trust is the product.

## Who this is for

Fathom is a personal project, built for its owner's own use on his own Mac and his own Claude subscription. It is not a service, and it does not offer Claude to anyone else.

Answers come from Claude through the Claude Agent SDK, using the Claude login on the Mac. Fathom has no account of its own and needs no API key; when Claude is not signed in, it opens Claude's own sign-in in your browser.

The repository is public. If you build or run the code, you do so on your own responsibility, with your own account. This is a statement of intended use, not legal advice.

## The Mac app

The Mac app is a window you open from Finder, like any other app. You build it once from this repository.

```sh
npm ci
npm run build-app      # writes dist/Fathom.app
```

Building needs a Mac, Node 26 with npm, [uv](https://docs.astral.sh/uv/), and the Xcode Command Line Tools, which compile the speech helper. The first build needs a network connection: it fetches Electron, a Python 3.14 of its own, the locked Python packages and the free local search model. Later builds reuse the caches. The app is built for the Mac that builds it: it is signed for that Mac only, and not notarized. After a rebuild that changes the app, macOS may ask again whether Fathom may use the microphone and speech recognition. If voice stays silent though both are allowed, turn Fathom off and on again in System Settings, under Privacy & Security.

In the app you can:

- make a class, add PDF and PowerPoint files, and watch each one being read;
- ask a question about a class. A follow-up joins the same saved conversation. Close Fathom before the answer is in, and the question is back in the message box at the next start, ready to send again.
- start on Home, which shows how many review questions are due today across your classes, with a Review button to open them;
- keep each class's files on its Files screen;
- answer the questions due today on the Review tab, and see how each class is doing;
- open the Map tab for the course map: the topics of your files, in course order, with the pages that cover each;
- see small icon buttons under the last answer, with when the question was asked, and point at an earlier answer, or tab into it, to show its own; the icons are Copy, Add to Review (adds a question about it to Review), Where this sits (shows its topic on the map) and Guide me through this;
- press Guide me through this under an answer for hints first and the full answer on request;
- ask in one of three modes: Answer now (the default, a cited answer from your files), Guide me (hints first, full answer on request), or Worked example (a step-by-step solved problem from your files). A question typed in Guide me inside a chat is read with that chat's last five questions and answers;
- under a worked example, press Practice problem for a problem Claude makes up. It is always labelled "Made up by Claude, not from your files".
- open the page or slide a citation number points to, with the cited words first and, on a PDF page, the passage marked;
- see each class's saved chats in the sidebar, the one with the latest question first, and start a new one with + beside the class;
- copy an answer with its sources, using the Copy icon under it;
- press Cmd-K to search classes, files, chats and actions, or to ask a typed question;
- switch between the light and dark look from Cmd-K, or follow the Mac's setting;
- ask by voice with the microphone button. Voice works only in the built app, and the first press asks for microphone and speech recognition permission. Recognition runs on the Mac and never falls back to a server.

The built app keeps its library in `~/Library/Application Support/Fathom/tutor.sqlite3`, a single file that holds your classes and their files. Macs hide that folder; File > Show library in Finder opens it. Earlier versions kept the library in `~/tutor.sqlite3`. The first time this version opens, it moves that same file into the Fathom folder, together with the copies made before upgrades. When it cannot be sure the move is safe, for example because another program has the library open, it uses the library where it is and tries again next time. Fathom deletes old upgrade copies by itself: only the newest is kept, for two weeks. A copy that holds a class made only in that copy is kept. A class you deleted from your library usually does not keep a copy, so do not count on one to get it back. If it was your newest class, the copy can stay until you delete it yourself. An app that uninstalls other apps may offer to delete the Fathom folder; your library is in it.

**What is sent, and how to remove everything.** The Help menu in the app answers both. In short: a question goes to Claude with the few passages of your files that fit it best, and their file names and page numbers. When the question names a slide or page, the picture of it goes along, for three of them at most. A follow-up also sends up to five earlier questions and answers of the chat, Guide me its earlier hints and your replies, Review and Add to Review a passage at a time, and Check the answer you typed. The rest of your files and chats, Search and your voice stay on the Mac. The Claude program inside Fathom sends a number that stands for this Mac along with each question; Fathom turns off the usage reports that program would otherwise send Anthropic. To remove everything Fathom keeps, quit it, put the folder `~/Library/Application Support/Fathom` in the Trash, with `~/tutor.sqlite3` and any `tutor.before-upgrade` file in your home folder if they are there, and empty the Trash. Earlier versions also left your questions, the passages sent with them and Claude's answers in the Claude program's own history, in `~/.claude/projects`: put only the folders with `gct-claude-` in their name in the Trash, because the others are not Fathom's. New questions leave nothing there. A file opened from Fathom in Preview or another app also left a copy among the Mac's temporary files; Fathom removes it when it opens a day or more later, and without Fathom the Mac clears it. What Claude keeps is set in your Claude account.

Answers search that library, then come from Claude on this Mac's login. Each question uses your Claude plan's limits. The sidebar shows whether Claude is signed in. If the login is missing or has expired, Sign in to Claude opens Claude's own sign-in page in your browser, with no Terminal needed.

## Run from source (for developers)

Running from a checkout uses Terminal. You need Python 3.14, [uv](https://docs.astral.sh/uv/), and for the desktop window, Node 26 and npm.

```sh
# 1. Python packages. --extra dev brings the Claude Agent SDK, pytest and ruff.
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

# 6. The desktop window, run from the checkout.
npm ci
npm run desktop
```

- `uv run tutor` on its own lists the commands; `uv run tutor ask --help` explains one.
- From a checkout, the library is the same file as the built app's, and a command moves one that is still at `~/tutor.sqlite3` in the same way. To use another file, add `--library PATH` to a command, or set `GCT_LIBRARY`; a file you name is never moved, and its upgrade copies are never deleted.
- `GCT_CLAUDE_MODEL` picks the Claude model (`sonnet` if unset).
- `GCT_PROVIDERS=standin` swaps in a free stand-in model that matches words and does not really read. It is for trying the commands and for tests, not for study. Unset, the tutor uses Claude, except in a git worktree, where it answers nothing until the setting names `claude` or `standin`.
- The search model is kept in `~/Library/Application Support/Fathom/models`, or in `GCT_MODEL_DIR` if set. A model already in the old `Grounded Class Tutor/models` folder stays in use until a `Fathom/models` folder exists. Running the fetch again with the model already there downloads nothing.
- Search combines keyword search with search by meaning. With the model there, `tutor import` prepares each file for search by meaning and `tutor ask` searches both ways. Without it, or when it fails its check, `tutor ask` uses keyword search alone and prints one line saying so.
- Settings come only from the shell environment. Nothing reads a `.env` file.

## Checks

The checks CI runs are free. None calls Claude or any other answer model. The drive and the tests that search by meaning need the local search model, so fetch it first. Without it the drive fails and those tests skip; CI sets `GCT_REQUIRE_MODEL=1`, which makes them fail instead. The window checks in `checks/window-redraw.test.ts` and `checks/window-layout.test.ts` need Google Chrome, at `/Applications/Google Chrome.app` on a Mac or `/usr/bin/google-chrome` on Linux; they skip without it, and CI sets `FATHOM_REQUIRE_BROWSER=1`, which makes them fail instead.

```sh
uv run ruff check
uv run ruff format --check .
uv run mypy
uv run python tools/type_escapes.py --base "$(git merge-base origin/main HEAD)"
uv run python tools/drive.py      # the whole tutor on the stand-in model and a throwaway library
uv run pytest -m "not live" -n auto  # `live` tests call Claude on your login; run them only by hand
npm ci && npm run check           # the desktop code: tsc, eslint and the node tests in checks/ and desktop/
```

The clean-build check is not one of the checks CI runs. It builds the whole app, so it needs a Mac and a network connection, and you run it by hand:

```sh
node checks/run-tests.ts desktop/packaging/clean-build.ts   # builds the app from a fresh clone, then moves it
```

In a git worktree, the app build and the clean-build check refuse to start until `GCT_MODEL_DIR` names a folder inside the worktree's `.work` folder. That keeps them from reading or filling your own model folder. The search model download, the test run and search by meaning refuse the same way, unless the folder is outside your home folder.

An app built in a git worktree does not open from there. Opened from Finder, it says so and asks you to move `Fathom.app` out of the worktree, for example into Applications, then open it again. Moved out, it opens as your own app, with your own library and Claude login, and uses the search model it carries.

## Read more

- [How the app is built](docs/architecture/overview.md): the whole app on one page, with its parts, how a question becomes a cited answer, and where your data lives. Each part has its own page in [docs/architecture](docs/architecture/README.md).
- [docs/vision.md](docs/vision.md): what the app is for, and what it will not do.
- [AGENTS.md](AGENTS.md): how changes land, and the checks a change must pass.
