# Retiring the nstack template automation

The repository took the nstack template in #301. It brought a Claude reviewer that comments on,
closes and merges pull requests by itself, a risk label for each pull request, a 300-line limit,
a pin on the template's own files and a check for weakened tests. Changes now land through
ordinary branches, pull requests, an independent review and the owner's own merge
([`AGENTS.md`](../AGENTS.md)).

Steps 2 to 11 of this list, the removal itself, are done: the reviewer, the merge gate, the risk
label, the file pin and the board settings are gone, the desktop checks run in
`.github/workflows/ci.yml`, and the weakened-test check runs there too, as the `weakened-tests`
job, instead of being deleted. What is left is on GitHub. Delete this page in the change that
finishes the list.

## Standing condition

1. Keep the `review` workflow and the `Risk gate` workflow disabled in the repository's Actions
   settings, as they are now. Their files are gone from `main` once the removal merges, but
   branches cut before then still carry them. If `review` were enabled again, a pull request from
   such a branch could get a Claude review on the owner's token and be merged by the workflow
   itself.

## On GitHub, after the removal merges

Each step here needs the owner's yes. Steps 12 to 14 and 16 are GitHub changes that can be made
through the owner's sign-in once the owner agrees. Revoking the Claude token in step 12 needs the
owner in person: the token was made in the owner's Claude account.

12. Delete the repository secrets `CLAUDE_CODE_OAUTH_TOKEN`, which only the `review` workflow
    used, and `OPENAI_API_KEY`, which nothing uses. The owner revokes the Claude token where it
    was made.
13. Make the checks that `main` requires match the jobs in `.github/workflows/ci.yml`. The owner
    has already taken the template's `merge-check` and `risk-gate` out of the ruleset "main — CI
    gate". Before changing it again, read what `main` requires now, in Settings → Rules →
    Rulesets or from `GET /repos/{owner}/{repo}/rules/branches/main`, rather than from a copy of
    it in this repository. A required check is matched by the name of the check run a job
    reports, which is the job's `name:` in `ci.yml` (`check`, `desktop`, `weakened-tests`), not
    the workflow's name. A required name that no job reports holds every pull request.
    - Before the removal, `check.yml`'s job also reported as `check`. Since it, `check` is the
      Python checks alone and the desktop checks report as `desktop`, so require `desktop` too for
      them to stay required. `main` has no job by that name until the removal merges, so
      requiring it earlier would hold every pull request.
    - Requiring `weakened-tests` as well would hold every change that deletes or weakens a test
      until the owner overrides the rule.
14. Delete the branches `template/no-window-tests`, the head of the closed template update in pull
    request #365, and `govern/opus-only`, if they still exist (`git ls-remote --heads origin`).
    Decide each other open pull request on its own.
15. Leave the `ready`, `needs-owner` and `risk:*` labels as they are. Nothing acts on them once the
    workflows are gone.
16. Optional, later: unregister the self-hosted runners of the trusted pool (`factory-mac`), which
    only the retired workflows used. Removing the runner software from the Mac afterwards needs an
    administrator there. Keep the pull-request pool (`factory-mac-pr`) for CI, or move CI to
    GitHub-hosted runners so that pull-request code no longer runs on the owner's Mac.

## Decisions for the owner

- Lines 25 to 27 of `docs/vision.md` came with the template: "Every change has its own ticket, one
  reviewed pull request and a green merge check", "Inner workings are the builder's call" and
  "What was promised gets fixed". Keep, reword or drop each one.
- With the template pin gone, the desktop renderer can have real DOM types, from its own
  `tsconfig.json` and a second `tsc -p`, in place of the hand-written types in
  `desktop/renderer/page.ts`.
- Step 10, deleting `tools/hooks/model_dir_guard.py` and its test, was optional and is not done.
  Nothing registers the hook, but it is the project's own guard for the model folder, not part of
  the template; keep it, register it, or delete it.
