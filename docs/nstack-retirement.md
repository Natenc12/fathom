# Retiring the nstack template automation

The repository took the nstack template in #301. It brought a Claude reviewer that comments on,
closes and merges pull requests by itself, a risk label for each pull request, a 300-line limit,
a pin on the template's own files and a check for weakened tests. Changes now land through
ordinary branches, pull requests, an independent review and the owner's own merge
([`AGENTS.md`](../AGENTS.md)), so that automation is being retired.

This page lists what is left to do, in order. Delete it in the change that finishes the list.

## What stays

- The `check` job in `.github/workflows/ci.yml`: ruff, ruff format, mypy, the type escape guard,
  the lockfile check, the search model check, `tools/drive.py` and `pytest -m "not live"`.
- The TypeScript checks in `.github/workflows/check.yml`: `tsc --noEmit`, eslint and
  `node checks/run-tests.ts`. They are the only checks of the desktop code, so they move into
  `ci.yml` before `check.yml` goes.
- `checks/run-tests.ts`, `checks/scratch.ts` (desktop tests use it), `checks/lint-folders.test.ts`,
  `checks/vision.test.ts`, `eslint.config.ts` and `tsconfig.json`.
- The private-file guard in `checks/repository.test.ts`.
- The check in `tests/github/test_runner_pools.py` that pull-request code runs only on the
  pull-request runner pool, for as long as the runners are self-hosted.
- The Python suites, `tools/drive.py`, `tools/type_escapes.py`, `type_probes/`, `eval/`,
  `docs/vision.md` and `design/`.

## Before any push or pull request

1. Keep the `review` workflow (`.github/workflows/review.yml`) and the `Risk gate` workflow
   (`.github/workflows/risk-gate.yml`) disabled in the repository's Actions settings, as they are
   now, until step 4 deletes them. Before any push, confirm that both still read disabled. If
   `review` were enabled again, every non-draft pull request would get a Claude review on the
   owner's token. One that closes an issue labelled `ready`, has at most 300 counted lines, passes
   its checks and draws no review findings would be merged by the workflow itself, and editing
   such an issue would start the review again. Draft pull requests skip `review`; `Risk gate`, if
   enabled again, labels drafts too.

## The retirement change

One pull request, made while step 1 holds, covers steps 2 to 11.

2. Move the desktop checks into CI. Add a `desktop` job to `ci.yml` that runs on
   `[self-hosted, factory-mac-pr]` with `contents: read`, `timeout-minutes: 10` and actions pinned
   to commit SHAs, like the `check` job. It sets up Node 26 and runs `npm ci`, `npx tsc --noEmit`,
   `npx eslint . --max-warnings 0 --flag unstable_native_nodejs_ts_config` and
   `node checks/run-tests.ts` with `TMPDIR` set to the runner's temporary folder. Then delete
   `.github/workflows/check.yml`.
3. In `ci.yml`, raise the `check` job's `timeout-minutes` from 10 to 20. Rewrite its comments that
   name `review/gate.ts` and `tests/github/test_ci_check.py`. On the last run on `main` the job
   took 9 min 18 s, 8 min 27 s of it in pytest, and the last two pull-request runs were cancelled
   at the limit. Finding the slow tests (`pytest --durations`) is separate work.
4. Delete the reviewer, the merge gate and the risk label: `.github/workflows/review.yml`,
   `review/` (13 files), `.github/workflows/risk-gate.yml`, `.github/risk/`,
   `tests/github/test_risk_gate.py` and `tests/github/test_ci_check.py`. In the same commit, remove
   `test_the_risk_gate_labels_from_the_trusted_pool` from `tests/github/test_runner_pools.py` and
   reword its docstring. `test_risk_gate.py` and `test_ci_check.py` read the deleted files when
   pytest collects them, so deleting the files without them stops the whole Python suite at
   collection.
5. Delete the template pin and the board settings: `checks/template.test.ts`,
   `.board/template.json`, `checks/project.ts`, `checks/project.test.ts`, `checks/test-files.ts`,
   `.board/project.json`, `.board/weakened-tests.json` and `.board/sandbox-setup.sh`.
6. Delete the weakened-test check: `checks/weakened-tests.ts`, `checks/weakened-tests.test.ts`,
   `checks/weakened_tests.py`, `checks/swapped-files.ts` and `checks/test-outcomes.ts`.
7. In `checks/repository.test.ts`, write the three `privateFiles` patterns from
   `.board/project.json` into the test itself, and remove the prose test, which rejects any prose
   file the board does not list.
8. Delete `.board/builder-notes.md`. Its rules, and the board's notes on which changes are product
   choices, are already in `AGENTS.md`. With it, `.board/` is gone.
9. Add `*.sqlite`, `*.sqlite3` and `*.sqlite3-journal` to `.gitignore`, so a library cannot be
   staged by accident. Today only `checks/repository.test.ts` stops one.
10. Optional: delete `tools/hooks/model_dir_guard.py` and `tests/tools/test_model_dir_guard.py`.
    Nothing registers the hook.
11. Update what the change makes stale: the template section of `AGENTS.md`, the check lists in
    `AGENTS.md` and `README.md`, and the "Working the issue board" section of
    `design/HANDOFF.md`. Delete this page.

Before it merges, run the checks in `AGENTS.md`. Then
`git grep -nE "review/|\.board/|risk-gate|weakened|template\.json"` should show only lines meant
to stay.

## After the retirement change merges

Each step here needs the owner's yes. Steps 12, 14 and 16 are GitHub writes that can be made
through the owner's sign-in once the owner agrees. Revoking the Claude token in step 12 and the
check in step 13 need the owner in person: the token was made in the owner's Claude account, and
the API cannot read the rules on this plan.

12. Delete the repository secrets `CLAUDE_CODE_OAUTH_TOKEN`, which only the `review` workflow
    used, and `OPENAI_API_KEY`, which nothing uses. The owner revokes the Claude token where it
    was made.
13. `risk-gate.yml` says the `risk-gate` check is required on `main` by a classic branch rule and
    by a ruleset named "main — CI gate". A private repository on GitHub's free plan does not
    enforce either, and the API cannot show whether they still exist. Look in Settings → Rules →
    Rulesets and in Settings → Branches. If they exist, delete them, or make them require `check`
    and `desktop` instead: should they come back into force, a missing `risk-gate` check would
    block every pull request.
14. Close pull request #365, a template update, and delete the branches `template/no-window-tests`
    and `govern/opus-only`. Decide the other open pull requests one at a time.
15. Leave the `ready`, `needs-owner` and `risk:*` labels as they are. Nothing acts on them once the
    workflows are gone.
16. Optional, later: unregister the self-hosted runners of the trusted pool (`factory-mac`), which
    only the retired workflows use. Removing the runner software from the Mac afterwards needs an
    administrator there. Keep the pull-request pool (`factory-mac-pr`) for CI, or move CI to
    GitHub-hosted runners so that pull-request code no longer runs on the owner's Mac.

## Decisions for the owner

- Lines 25 to 27 of `docs/vision.md` came with the template: "Every change has its own ticket, one
  reviewed pull request and a green merge check", "Inner workings are the builder's call" and
  "What was promised gets fixed". Keep, reword or drop each one.
- Once the template pin is gone, the desktop renderer can have real DOM types, from its own
  `tsconfig.json` and a second `tsc -p`, in place of the hand-written types in
  `desktop/renderer/page.ts`.
