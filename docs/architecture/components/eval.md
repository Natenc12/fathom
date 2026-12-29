# Component: eval

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

Scores the app's answers against fixed question files, so a change can be measured before it is
trusted. The eval asks each question, records what the app did, and reports two separate numbers:
whether the right passage was found, and whether the answer was grounded.

## How it connects

- The runner calls the library's ask and worked-example operations and the search, using the
  question files and the class's files.
- Scoring turns each Grounder state into an outcome: Grounded passes, Partial is a tracked bucket,
  Refusal and Integrity flagged fail in-corpus questions, and Failed is excluded and logged.
- Replayed Claude replies make the eval free and repeatable. The stand-in answers the rest.
- The eval suites run inside the test suite, so they run on every change.

## Key decisions and why

- **Fixed question files, in version control.** Suites are sets of membership, and the schema only
  grows. (Decision 0021.) The scored questions are in these files:
  - `eval/synthetic/questions.jsonl`: the practice exam.
  - `eval/synthetic/search_questions.jsonl`: search by meaning, with questions worded unlike the page.
  - `eval/synthetic/guide_questions.jsonl`: Guide me.
  - `eval/synthetic/review_questions.jsonl`: review.
  - `eval/examples/questions.jsonl`: worked examples.

  `eval/questions.jsonl` holds questions about the owner's real course. Those course files stay on
  the owner's Mac, so CI checks the file itself and scores nothing from it.
- **Two signals.** Retrieval and grounding are reported separately, so a retrieval miss cannot hide
  behind a decent answer. (Decision 0023, and the handoff page.)
- **Partial is not a pass.** A partial answer stays in the denominator as its own bucket. It is never
  folded into pass or fail. (Decision 0023.)
- **Validate before tuning.** Each change is checked on the bench before the defaults are tuned.
  (Decision 0022.)
- **Green is not proof.** A green run means the app builds and its tests pass. It does not mean the
  answers are faithful. Faithfulness is measured on real course materials, not synthetic ones.
  (Handoff page and the requirements page.)
- **The owner owns the questions.** The questions, their expected answers and the recorded Claude
  replies change only with the owner's approval, and only the owner re-records replies.

## Code files

- `src/gct/eval/runner.py`: runs the questions and records what the app did.
- `src/gct/eval/scoring.py`: turns states into outcomes and checks citations. It looks for expected
  words in the answer as a student reads it, so a formula counts as its text.
- `src/gct/eval/questions.py`: reads and checks a question file.
- `src/gct/eval/examples.py`: the worked-example suite.
- `src/gct/eval/guided.py`: the guided-study suite.
- `src/gct/eval/review.py`: the review suite.
- `scripts/record_replies.py`: the owner's recorder that saves Claude's replies for the eval to replay.
- `src/gct/eval/source_coverage.py`: checks an answer's citations against the sources a question expects.
- Tests: `tests/gct/eval/test_runner.py`, `tests/gct/eval/test_scoring.py`,
  `tests/gct/eval/test_questions.py`, `tests/gct/eval/test_worked_examples.py`,
  `tests/gct/eval/test_guided.py`, `tests/gct/eval/test_review_eval.py`,
  `tests/gct/eval/test_replay_examples.py`, `tests/gct/eval/test_replay_practice_exam.py`,
  `tests/gct/eval/test_source_coverage.py`, `tests/gct/eval/test_record_replies.py`,
  `tests/gct/eval/test_synthetic_suite.py` (pins the practice exam's scores),
  `tests/gct/eval/test_synthetic_course.py`, `tests/gct/eval/test_search_questions.py`,
  `tests/gct/eval/test_long_pages.py`.
