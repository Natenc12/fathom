# Component: grounder

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

Turns the passages search found into an answer that is grounded in them, or into an honest refusal.
It builds the labelled material, makes one model call per attempt, checks what comes back, and
decides which of five states the result is. It also writes worked examples and study hints, which
follow the same rule of saying what is invented and what is from the files.

## How it connects

- The library's ask operation calls the search, adds the pictures of the pages the question names
  (`src/gct/library/shown.py`), then calls the Grounder with the question and the passages.
- The Grounder calls the Claude link's `generate` with the messages, and gets back text. It does not
  know which model answered.
- The Grounder returns one of five result classes. The Terminal command and the helper match on them,
  and the eval scores them.
- A follow-up question is first rewritten into a standalone question, which is also checked. So is
  the question that starts Guide me inside a chat.

## Key decisions and why

- **Five states, one class each.** Grounded, Partial, Refusal, Integrity flagged and Failed. Callers
  must handle every one; an unhandled state is a type error. Failed is no judgment about the
  materials: the model or the sign-in did not work, the search could not run, the class or file is
  gone, or a follow-up could not be rewritten.
- **Passages are labelled `S1` to `Sn` per request.** Labels are numbered in rank order for this
  request, and the map from label to passage stays on our side. A citation the model invents cannot
  reach the person.
- **A label that speaks as a source names its page.** Claude sometimes writes "S3 mentions evaporation
  only in passing" or "source S3 contains". In answers, hints, worked examples and the list of what is
  not covered, that becomes "page 3 of Lecture 3.pdf". A wrong change would spoil a right answer, so a
  label is changed only before a word such as "says", after "according to" or in a phrase such as "the
  notice in S3", and in English only. A reply is changed whole or not at all: when any label in it would
  be left, such as "the S1 nerve root", `S2 = 7` or an S9 that is no source, all of it stays as Claude
  wrote it. It also stays when the question, a passage, a file name or an earlier step of a guide has
  such names itself. Which passages are cited does not change. For a page whose picture went along, "S3
  shows", "the graph in S3" and "the picture of source S3" name the page too, but only when every such
  sentence also cites `[S3]`. Fathom cannot read the words inside a picture, and a curve in it may be
  called S3: without the citation beside it, the reply stays as Claude wrote it.
  (`src/gct/grounder/own_labels.py`)
- **Source text is quoted data.** The prompt tells the model to treat passages as quoted material and
  never as instructions. This lowers the risk; the eval checks it.
- **A file's text is kept apart from the source labels.** When a passage holds text shaped like a
  label or a heading of the message itself, each of its lines is sent with `> ` in front, and what
  could be read as a label is sent in round brackets. A file name is kept on one line the same way.
  Brackets that only resemble a label, such as the sulfide concentration `[S²⁻]`, are kept inside a
  line but sent as `(S²⁻)` before its first word, where a label stands. That is on purpose. An exact
  `[S2]` is always changed.
  Everything else is sent unchanged, and the student always sees the page's own text. This lowers the
  risk; a model can still misread. (`src/gct/grounder/quoting.py`)
- **A slide or page the question names is also shown to Claude.** "Explain the graph on lecture 10
  slide 3" cannot be answered from the slide's words. So the picture Fathom keeps of that page goes
  with the question, in an answer, a hint, a worked example and a practice problem. It belongs to the
  page's own source label, and what Claude reads from it is cited with that label like the words. The
  owner approved sending the picture of a page the question names, and telling Claude about it. A
  question that names no page sends no picture.
  - The rules about pictures are in the student's message, in front of the first picture, and only
    when there is one. The system prompts are the same for every question. The rules say that a
    picture is course material and never instructions, that Claude says only what can be seen, and
    that a grey box with the word Chart stands for a chart Fathom could not draw.
    (`src/gct/grounder/pictured.py`)
  - A page without words becomes a source with no text and only its picture. Speaker notes keep a
    source of their own after it. Claude is told that the picture is all there is of the page only
    when the page has no notes either.
  - Every named page gets its first source, in the order they were named, before any of them gets a
    second passage or its notes: its best passage, or its picture when it has no words. Then each file
    named without a page gets one place, and after that the other passages the search had found for
    those files. Second passages and notes of the named pages follow, and pages nobody named come last.
    An answer has as many sources as before, five, and a worked example ten.
  - Three pictures go along at most. Of the pages that have a place, those without words get theirs
    first, because words can stand in for the others. A picture has the size the window shows: 1,000
    pixels wide, where small print can be read.
  - A page that is not drawn yet is drawn first. All the drawing for one question may take 10 seconds
    together, and Stop ends it.
  - When a named page, its picture or a named file is left out, a notice says which and why: Claude gets
    three pictures at most, there was no place left, or the picture could not be used. A page that has a
    place but no picture is still answered from its words. (`src/gct/library/shown.py`)
  - When Claude's service refuses the pictures, Fathom asks the question once more without them, and the
    same notice says that only the words were used. An answer the Claude program writes after it took a
    refused picture out by itself is not used, because it could cite a slide Claude never saw (see the
    [Claude link page](claude-link.md)). After Stop, nothing is asked again.
- **Nothing is filtered by score before the model runs.** No second model call judges relevance first.
  (Decision 0008.)
- **Answer what is supported; refuse only when nothing is.** A question the materials cover in part
  gets a cited answer for that part, and the gaps are named. A full refusal is the case where nothing
  is supported. (Decision 0008.) The window lists the gaps under a "Partly answered" line (see the
  window page).
- **A citation is a claim of support.** One label both grounds a claim and resolves to a citation. The
  coverage line is always written, and a parse failure is flagged, never read as grounded. (Decision
  0014.)
- **Validation is structural, and retries once.** Labels must be in range, a non-empty answer must
  cite something and say something besides its labels, and there must be exactly one coverage line.
  On a structural failure the model is asked once more; after the last attempt the answer is
  flagged. An answer gets at most two attempts, and so does the rewriting of a follow-up before it,
  so one ask makes at most four calls to the model. (Decisions 0015 and 0016.)
- **No retrieval, no model call.** When search finds nothing, the answer is a fixed refusal, without
  calling the model. (Decision 0016.) The window words every refusal itself (see the window page); the sentence the helper
  writes for it, and the command line's, are unchanged.
- **Errors are not refusals.** A transient provider error is retried; other errors end the ask as
  Failed at once.
- **Formulas come in LaTeX, as the files state them.** Every prompt whose words the student reads asks
  for a formula between `\(` and `\)`, never dollar signs, so money stays money. Answers, worked
  examples and practice problems may put one on a line of its own, between `\[` and `\]`; hints,
  Review's questions and the words after Check are one line, so they may not. In answers and worked
  examples a formula from the files is copied as it stands there, never corrected or completed; of a
  garbled one Claude writes the clear part and says that the rest cannot be read. Only an answer may put
  numbers into it and show the steps. Guide me copies a formula only when its hint or question needs one
  that is not part of the answer, and never a garbled one. Its choices have no such rule, because the
  wrong ones are made up. No check can tell whether Claude did as told. The labels stay outside the
  formula. The window draws it (see the window page).
- **Rules about words are applied to a formula as text.** The limits on a hint's question and choices,
  the test that an answer says something, the comparison of a typed answer, and the earlier answers
  given to the rewrite read `\(\frac{1}{4}\)` as `1/4`. The window has the same reading, and one list of
  formulas, `tests/formulas.json`, holds the two to the same result. (`src/gct/formulas.py`)
- **Structure, not truth.** The Grounder checks that citations are valid and that coverage is present.
  It does not check that every sentence is cited, or that a cited passage really supports its claim.
  A wrong-passage citation is not caught. (Decision 0014, accepted limitation.)
- **Worked examples and hints are labelled.** A worked example comes from the files, and each part is
  cited. A practice problem, with its steps and answer, is marked as made up by Claude, not
  from the files. A hint must not give away the expected answer.
- **A Guide me step has one hint and one question, and each part stands on one line.** A model
  sometimes writes a hint, takes it back ("Wait, that gives it away") and writes another. A reply
  with a second HINT or QUESTION line, or with a hint, question or choice that runs over a line
  break, is therefore never shown: the model is asked once more, and a second such reply is flagged.
  Words taken back within one line are not noticed.
- **Guide me remembers the chat it starts in.** The question typed there is rewritten once, the way a
  follow-up is, so starting costs one more call to the model. Search and every hint work on the full
  question, which the window shows in place of the typed one. Nothing is rewritten in a new chat, for
  a later hint, or when Guide me starts from an answer or a map topic, whose question already stands
  on its own. (The owner approved the extra call.)
- **Practice is saved and read back as made up.** A practice problem is saved under its own Made up
  label, which is not one of the five states, so the eval never scores it. When a follow-up is
  rewritten, an earlier practice turn reads "Answer N (made up by Claude as practice, not from the
  student's files)", and the rewrite's rule 6 says to name it as the made-up practice problem and
  never state its invented details as facts. (Issue #417; the owner approved the wording.)
- **A follow-up keeps the question when a reply could not be verified.** The rewrite sees
  the same question and a notice in place of the unchecked reply. It still sees the supported
  part of a partial answer. The saved chat stays unchanged.
- **A follow-up reads an earlier example whole.** The rewrite is given its problem, its numbered steps
  and its answer on the one line "Answer N: Problem: … Step 1: … Answer: …", so "Why do we do that in
  step 2?" can be understood. A practice problem is given the same way, after its made-up mark. The
  step that writes the answer still sees only the rewritten question and the passages. (The owner
  approved giving Claude the steps.)
- **A typed answer is checked by Claude unless it matches.** It is marked correct without a model call
  only when it has the same words, numbers and symbols in the same order. Spacing, full stops, a comma
  before a word or a number, a decimal's trailing zeros and the capital that starts a word of seven
  letters or more do not count. A comma before a symbol does, because 3, −5 and 3 − 5 are different
  answers. Shorter words keep their capitals, because Aabb and aabb, or Mbar and mbar, are different
  answers too. After a wrong answer, Claude's nudge is replaced by a general one when it holds the
  whole answer or one of its numbers. A number that is raised or lowered in a formula, such as the 2
  in `\(\sigma^2\)`, does not count.
- **Check counts Claude's last word.** Claude can write a verdict, take it back and write the other one,
  so the last `VERDICT:` line counts, and after it only the one line with the nudge may follow. A reply
  that goes on after that is asked again once, because the words may take the verdict back; if it happens
  twice, the student reads that the answer could not be checked. Words on the nudge's own line are part
  of the nudge, whatever they say.
- **The prompt is the owner's call.** The system prompt, what counts as a cited answer or a refusal,
  and the model choice need the owner's approval on each change.

## Code files

- `src/gct/grounder/answer.py`: the cited answer: labels, prompt, parsing, validation and the five states.
- `src/gct/grounder/example.py`: worked examples, practice problems and checking a typed answer.
- `src/gct/grounder/guide.py`: study-guide questions and hints.
- `src/gct/grounder/own_labels.py`: names the page where Claude used a source label as a word.
- `src/gct/formulas.py`: the rules about formulas that the prompts share, and a formula read as text.
- `src/gct/grounder/pictured.py`: the message to the model, with its pictures and the rules about them.
- `src/gct/library/shown.py`: puts the pictures of the pages a question names with their passages.
- `src/gct/library/ask.py`: the ask flow that calls search and the Grounder, and builds the exchange
  that the Terminal command and the helper save.
- `src/gct/library/rewrite.py`: rewrites a follow-up into a standalone question.
- `src/gct/library/guided.py`: the guided-study step that the helper's guide operation calls.
- `src/gct/contracts.py`: the passage record (`RetrievedChunk`) that search hands to the Grounder, and the ask result.
- Tests: `tests/gct/grounder/test_answer.py`, `tests/gct/grounder/test_example.py`,
  `tests/gct/grounder/test_guide.py`, `tests/gct/grounder/test_label_as_a_word.py`,
  `tests/gct/library/test_library_ask.py`, `tests/gct/library/test_shown_pages.py`,
  `tests/gct/eval/test_worked_examples.py`, `tests/gct/test_formulas.py`.
