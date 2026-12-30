# Component: Claude link

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

The one place that talks to a language model. It offers a single call, `generate`, that takes
messages and returns text. A message can carry pictures beside its words. Three implementations sit behind it: Claude through the Claude Agent SDK,
a free local stand-in that gives deterministic answers, and recorded replies that play back saved
Claude answers for the eval.

## How it connects

- The Grounder, Guide me, the worked examples and the review code all call `generate`. None
  of them knows which implementation answered.
- The Terminal command and the helper choose the implementation from the provider setting, and an
  unset setting means Claude, except in a git worktree.
- The eval plays back recorded replies, and the recorder that saves replies is run only by the
  owner.
- The helper's status reply says whether Claude is signed in on this Mac, and the window starts
  Claude's own sign-in from its Sign in button (#418). Both run the program described below.

## Key decisions and why

- **Text in, text out.** The interface has no structured-output features. The Grounder parses citations
  from the text, so the same interface works with any model. (Decision 0013.)
- **Pictures go before the words, in the same message.** A message that carries pictures becomes one user
  message of blocks: for each picture its line of words and then the picture, and last the same words
  that would go without it. The Agent SDK takes blocks only as a stream of messages, so such a question
  is sent as a stream of one. Every option stays the same, and a message without pictures is sent exactly
  as before, as one text. That is why the replies recorded before pictures still match. A recorded reply
  to a question with pictures is matched on them too, and in the stand-in's form by a checksum of each
  picture.
- **Refused pictures are told apart.** The service can refuse a picture, for example because it is too
  large. The Claude program then takes the picture out by itself, says so in an `invalid_request` message,
  and asks again, so a normal answer can follow that never saw the picture. When pictures went along and
  such a message came, the link does not use that answer and does not wait for its end. It raises
  `PicturesRefusedError`. It does the same when the request itself ends in 400, 413 or an
  `invalid_request` without a number. The question is then asked once more without the pictures. The link
  does not read the reason out of the text of the error, so that second request can fail as well. Then its
  error is the one the person sees.
- **Swappable, and the product does not change.** Grounding logic sits above this layer, so a
  different model never changes what the person sees. (Decision 0004 and the architecture page.)
- **Claude uses the person's login.** The Claude implementation removes API-key and cloud-provider
  environment variables, so the app signs in with the Mac's own login and never sends a key.
  It also removes the settings that would send the Claude program's reports, or write its logs,
  somewhere of their own, and turns the same ones off for an answer if Claude's own settings hold
  them.
- **The Claude program's own usage reports are off.** By itself the program reports its own use to
  Anthropic: a device number, the model, times, memory use, the system and what is installed beside
  it. `DISABLE_TELEMETRY` stops that. With it, the program also no longer fetches the features
  Anthropic switches on from afar, and uses its built-in ones. The question itself is sent as before,
  with the device number.
- **One program, one environment, for answering and signing in.** `claude_program()` finds the
  Claude program that comes with the Claude Agent SDK (or `claude` on the path), and
  `claude_environment()` is the environment answering uses: the login overrides removed and the
  same settings the SDK passes. The sign-in check, `signed_in_state()`, runs that program as
  `auth status --json` with a 20-second limit and keeps only whether it is signed in, the email
  and the plan: `loggedIn` true is ready, false is signed out, and anything else is could not
  check. Beside it, `auth status --text` says whether the settings that answers follow
  (`~/.claude.json` and a school's managed ones, not `~/.claude/settings.json`) send questions through
  another address; only that host or service is kept, and no reply in 5 seconds means none is named. The recorder uses the same check with its own one-minute limit. Nothing reads, logs or
  keeps a token.
- **Signing in without Terminal.** The window's main process runs `python -m gct.providers.sign_in`,
  which runs that program as `auth login --claudeai` in the same environment, so the sign-in
  lands where answering reads it. The program opens Claude's sign-in page in the browser itself,
  and its exit code is the module's: 0 means signed in. The module stays the program's parent
  and ends it when its own input closes, because the window holds that input open and never
  writes to it: if the window goes away, even in a crash, the sign-in ends too.
- **Prompts go out as written.** Claude Code adds the contents of any file named by an `@path` in a
  prompt, even with every tool off. The link turns that off for every call, so a path in a course
  page or a question cannot pull a file off the Mac into the request. It also stops lines Claude Code
  adds for some words, such as "ultrathink". The option is left out of the request that recorded
  replies are matched on, because every recorded prompt is sent the same either way.
- **A question leaves nothing behind outside the library.** By itself, the Claude program saves each
  conversation in its own history in the home folder and sends the question a second time to name that
  conversation. The link turns both off for every call: `--no-session-persistence` stops the saved
  copy, and `CLAUDE_CODE_DISABLE_TERMINAL_TITLE` stops the request for a name. Both are added after
  the request that recorded replies are matched on, because the answering request is the same either
  way. A test runs the real program against a pretend server on the same machine, so an update that
  brings either back fails there.
- **A running request can be ended.** `ClaudeGeneration.stop()` may be called from another thread.
  It cancels the request inside its time limit, so the stream is closed and the Claude program ends:
  the Agent SDK gives it five seconds to leave by itself, then ends it. An answer that has already
  arrived is kept. A test runs the real program against a server that never answers and checks that
  no program is left. The stand-in and the recorded replies need no stop.
- **What Claude is doing is told while it answers.** The program passes on each piece of a reply as it
  comes. The link tells whoever asked only a sign, each time it changes: Claude is thinking, is writing, is
  busy, cannot be reached, or is being asked again after another problem. The words stay here until the answer is whole, because an answer is checked before
  it is shown. The option is added after the request that recorded replies are matched on, and what
  Claude is sent is the same with it.
- **Time limit and failure kinds.** A request ends after two minutes in which nothing came, and after five
  minutes in all, so an answer that is still coming is not cut off. Rate limits, server errors and
  overload are transient and retried by the Grounder; a sign-in failure is an error at once, never a
  refusal, and the helper marks it with its own kind so the window can offer to sign in. The Claude
  program keeps trying by itself and reports each failed try. Four in a row with no reply from any
  server end the request with an error about the connection, which is not retried, so asking offline
  does not wait out the limit. If two minutes pass in silence and the last failed try found Claude busy, the
  error says that instead. A request ended at five minutes is not retried, busy or not. A provider's batch and token limits belong inside this layer, not in the
  pipeline above it.
- **The stand-in is for tests and the free path.** It answers by quoting sentences from the top
  passages that share words with the question. It does not understand them, and it does not look at
  pictures. Tests use it by default.
- **Recorded replies are the owner's.** The eval replays recorded Claude answers. Only the owner
  re-records them, on the owner's login.
- **Which model answers.** An unset provider setting means Claude, except in a git worktree, where
  anything that needs Claude or the stand-in is refused until the setting names one of them. Tests
  marked live do call Claude on the owner's login, so the gate runs pytest with `-m "not live"`.
  Tests of the provider choice go through the choice, not through a live answer.

## Code files

- `src/gct/providers/base.py`: the `generate` interface, its transient error, and the mode names.
- `src/gct/providers/claude.py`: the Claude implementation, its login settings, its failure kinds,
  the program lookup and the sign-in check.
- `src/gct/providers/sign_in.py`: starts Claude's own sign-in for the window.
- `src/gct/providers/standin.py`: the free stand-in implementation.
- `src/gct/providers/replay.py`: plays back and records saved replies.
- `src/gct/providers/active.py`: the provider setting and its choices.
- Tests: `tests/gct/providers/test_claude.py`, `tests/gct/providers/test_replay.py`,
  `tests/gct/providers/test_standin.py`, `tests/gct/providers/test_below_the_grounder.py`,
  `tests/gct/providers/test_claude_sign_in.py`.
