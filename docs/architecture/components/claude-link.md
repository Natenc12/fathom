# Component: Claude link

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

The one place that talks to a language model. It offers a single call, `generate`, that takes
messages and returns text. Three implementations sit behind it: Claude through the Claude Agent SDK,
a free local stand-in that gives deterministic answers, and recorded replies that play back saved
Claude answers for the eval.

## How it connects

- The Grounder, the study guide, the worked examples and the review code all call `generate`. None
  of them knows which implementation answered.
- The Terminal command chooses the implementation from the provider setting, and an unset setting
  means Claude.
- The eval plays back recorded replies, and the recorder that saves replies is run only by the
  owner.

## Key decisions and why

- **Text in, text out.** The interface has no structured-output features. The Grounder parses citations
  from the text, so the same interface works with any model. (Decision 0013.)
- **Swappable, and the product does not change.** Grounding logic sits above this layer, so a
  different model never changes what the person sees. (Decision 0004 and the architecture page.)
- **Claude uses the person's login.** The Claude implementation removes API-key and cloud-provider
  environment variables, so the app signs in with the Mac's own login and never sends a key.
- **Time limit and failure kinds.** A request has a two-minute limit. Rate limits, server errors and
  overload are transient and retried by the Grounder; a sign-in failure is an error at once, never a
  refusal. A provider's batch and token limits belong inside this layer, not in the pipeline above it.
- **The stand-in is for tests and the free path.** It answers by quoting sentences from the top
  passages that share words with the question. It does not understand them. Tests use it by default.
- **Recorded replies are the owner's.** The eval replays recorded Claude answers. Only the owner
  re-records them, on the owner's login.
- **Which model answers.** An unset provider setting means Claude, except in a git worktree, where
  a run stops unless the setting names Claude. Tests marked live do call Claude on the owner's login,
  so the gate runs pytest with `-m "not live"`. Tests of the provider choice go through the choice,
  not through a live answer.

## Code files

- `src/gct/providers/base.py`: the `generate` interface, its transient error, and the mode names.
- `src/gct/providers/claude.py`: the Claude implementation, its login settings and its failure kinds.
- `src/gct/providers/standin.py`: the free stand-in implementation.
- `src/gct/providers/replay.py`: plays back and records saved replies.
- `src/gct/providers/active.py`: the provider setting and its choices.
- Tests: `tests/gct/providers/test_claude.py`, `tests/gct/providers/test_replay.py`,
  `tests/gct/providers/test_standin.py`, `tests/gct/providers/test_below_the_grounder.py`.
