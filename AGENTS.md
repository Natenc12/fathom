# Working on Fathom

These instructions are for anyone who changes this repository, people and coding agents alike.
What the app is for, and what it will and will not do, is in [`docs/vision.md`](docs/vision.md).
That page belongs to the owner, and every change must fit its principles.

## How a change lands

- Make an ordinary branch from `main` for each change. Never commit to `main` directly.
- Open one pull request for the change. Say which line of the vision it moves forward, or that it
  is a fix, a test or upkeep.
- Every pull request gets an independent review, by someone other than its author, before it
  merges.
- Only the owner merges, by hand, once the review is done and CI is green. Nothing merges by
  itself.
- The repository is public: anyone can read what is pushed, its history included. Do not change
  its visibility, and do not copy its code, course files or recorded replies anywhere else. Before
  a push, make sure the branch holds nothing from "Files that never go in git" below.
- CI runs on standard GitHub-hosted runners, Linux for `check` and Linux and macOS for the work
  behind `desktop`, not on the owner's Mac. Keep the Actions setting that makes a pull request from any outside
  contributor wait for the owner's approval before its workflows run (Settings → Actions →
  General, "Require approval for all external contributors").
- Commit messages and pull request text carry no AI attribution: no `Co-Authored-By` line for a
  model or a tool, and no "generated with" note.

## Choices that need the owner

Inner workings are the builder's call. These are not: each needs the owner's word on the pull
request, or a line in the vision.

- Anything that changes what Claude is told or allowed to do: the grounder's prompt, what counts
  as a cited answer or a refusal, and which model answers.
- The eval questions, their expected answers and Claude's recorded replies
  (`eval/synthetic/replies/claude.json`). Changing them changes what the grounder is measured
  against. Only the owner re-records Claude's replies, on the owner's own login
  (`scripts/record_replies.py`; `--guide` records `eval/synthetic/replies/claude_guide.json`,
  Guide me's replies, and `--suite examples` records `eval/examples/replies/claude.json`, the
  worked-example eval's replies).
- Anything on the vision's Out list, and any edit to `docs/vision.md` itself.

## Running the tutor safely

- Never open the owner's real library: `~/Library/Application Support/Fathom/tutor.sqlite3`, or
  `~/tutor.sqlite3`, where earlier versions kept it. Never print or read `.env`; the tutor
  reads its settings only from the shell.
- Before any `tutor` command, search model fetch, test run or drive, export these, each as its own
  command, with your own scratch folder. From a git worktree, the model fetch, the test run and
  search by meaning refuse to start without `GCT_MODEL_DIR`, so they never touch the owner's own
  app folder:

  ```sh
  export GCT_PROVIDERS=standin
  export GCT_LIBRARY=<scratch folder>/lib.sqlite3
  export GCT_MODEL_DIR=<scratch folder>/models
  ```

  Never rely on a `--library` path held in a shell variable: zsh, the Mac's shell, does not split
  words.
- Run from a git worktree, the tutor opens a library only inside that worktree (its refusal
  suggests a `.work/` folder there) or outside your home folder. Keep scratch folders out of
  commits.
- Make no real calls to Claude and run nothing marked `live`. Always give pytest `-m "not live"`: a
  bare `uv run pytest` runs a test that calls Claude on the owner's login. With `GCT_PROVIDERS`
  unset or `claude`, any command that generates an answer (`tutor ask`, the recorder) calls Claude
  on the owner's login even with no `claude` on `PATH`, because the Claude Agent SDK bundles its
  own copy. From a git worktree, those commands refuse an unset `GCT_PROVIDERS` and call Claude only
  when it is set to `claude`; a test marked `live` calls Claude whatever it is set to. Test the
  unset and `claude` cases through the provider selection function, the command overview or
  `--help`, never through `ask`.
- Do not open the desktop window (`npm run desktop`, or an app that `npm run build-app` built)
  from an automated run: it opens on the owner's screen. Test desktop code without a window.

## Files that never go in git

`checks/repository.test.ts` fails when any of these is tracked: `.env` files, `auth.json`,
`*-credentials.json`, SQLite files (`*.sqlite`, `*.sqlite3`), anything under `data/staging/`, and
anything under `data/dogfood/` except its `manifest.md` files. `.gitignore` also keeps SQLite
files (`*.sqlite`, `*.sqlite3` and their `-journal` files) from being staged. Real course files
stay on the owner's Mac.

## Checks before a pull request

CI (`.github/workflows/ci.yml`) reports two checks: `check`, the Python checks, on Linux, and
`desktop`, the TypeScript checks and the Python tests that only run on a Mac. `desktop` passes when
all the jobs behind it did: tsc, eslint and `checks/window-redraw.test.ts` on Linux, the rest on
Macs (`checks/parts.ts`), with the checks in `window-redraw` of what a Mac does its own way
(`checks/window-browser/share.ts`). A run on `main` has all of `window-redraw` on Macs too.
Run both sets below first. None of them calls Claude. A ruleset on `main` can require these checks by
their job names.
Read the checks it requires from GitHub (Settings → Rules → Rulesets) rather than from any copy
in this repository, and rename or remove a job only together with that rule: a required name no
job reports holds every pull request.

```sh
uv sync --extra dev
uv run python -m gct.search.model   # once per GCT_MODEL_DIR: about 91 MB, needs a network
uv run ruff check
uv run ruff format --check .
uv run mypy
uv run python tools/type_escapes.py --base "$(git merge-base origin/main HEAD)"
uv run python tools/drive.py
uv run pytest -m "not live" -n auto

npm ci
npm run check                       # tsc, eslint and the node tests in checks/ and desktop/
```

- Without the search model, `tools/drive.py` fails and the tests that search by meaning skip. CI
  sets `GCT_REQUIRE_MODEL=1`, which makes those tests fail instead.
- The window checks in `checks/window-redraw.test.ts` and `checks/window-layout.test.ts` drive
  the desktop window in Google Chrome, hidden, with a throwaway profile: `/Applications/Google
  Chrome.app` on a Mac, `/usr/bin/google-chrome` on Linux. Without Chrome they skip
  locally; CI sets `FATHOM_REQUIRE_BROWSER=1`, which makes them fail instead.
- The eval suites under `tests/gct/eval` run inside pytest on the free stand-in and on Claude's
  recorded replies, so they cost nothing. The worked-example suite replays the committed Claude
  recording in `eval/examples/replies/claude.json`, the same way the practice exam does.
- No check finds a pull request that deletes a test that exists on `main`, or edits or moves one
  so that it no longer catches a broken version of the code it caught there. The pull request's
  review has to. Weakening or deleting a test is the owner's choice: bring such a change to the
  owner.

## What is left of the nstack template

The template's reviewer, merge gate, risk labels, file pin, board settings, weakened-test check
and self-hosted runners are gone. Branches cut before the removal still carry its `review` and
`Risk gate` workflow files.

- If GitHub lists the `review` or `Risk gate` workflow again, disable it in the repository's
  Actions settings: the `review` workflow can merge or close a pull request by itself.
