# Fathom architecture overview

This is layer 1 of the design docs: the whole app on one page. Each part has its own page under
[components](components/), and the code is layer 3. For what the app is for, read
[docs/vision.md](../vision.md).

## What the app does

Fathom lets a student ask questions about the files of one class: lecture PDFs and PowerPoint
slides. Every answer either points to the passages it came from, or says plainly that the
materials do not cover the question. It never answers from general knowledge.

## The parts

```mermaid
flowchart LR
  subgraph App["Fathom on the Mac"]
    W["Window<br/>desktop/renderer"]
    B["Bridge<br/>desktop/main and preload"]
    V["Voice input<br/>desktop/speech"]
    H["Helper<br/>src/gct/library/helper.py"]
  end
  T["Terminal command<br/>src/gct/library/cli.py"]
  W -->|"calls, over the bridge"| B
  B -->|"starts and listens"| V
  B -->|"JSON lines"| H
  H --> I["Import<br/>src/gct/ingest"]
  H --> S["Search<br/>src/gct/search"]
  H --> G["Grounder<br/>src/gct/grounder"]
  H --> R["Review and map<br/>src/gct/review"]
  I --> L[("Library file<br/>one SQLite file")]
  S --> L
  R --> L
  R --> C
  G --> C["Claude link<br/>src/gct/providers"]
  T --> I
  T --> G
```

| Part | Layer 2 page | One line |
|---|---|---|
| Window | [window](components/window.md) | The screen: the parts a person sees and taps. |
| Bridge | [bridge](components/bridge.md) | The one door between the screen and the Python side. |
| Voice input | [voice-input](components/voice-input.md) | Speech to text, on the Mac, for typed questions. |
| Helper and Terminal command | [helper-and-terminal](components/helper-and-terminal.md) | The Python process the app talks to, and the `tutor` command. |
| Library and upgrades | [library](components/library.md) | The library file, its shape, and how old files are upgraded. |
| Import | [import](components/import.md) | Reads a PDF or PowerPoint into passages. |
| Search | [search](components/search.md) | Finds the passages that match a question. |
| Grounder | [grounder](components/grounder.md) | Writes the cited answer, or the refusal. |
| Claude link | [claude-link](components/claude-link.md) | The one place that talks to Claude, or to the free stand-in. |
| Review and map | [review-and-map](components/review-and-map.md) | Review questions and the course map. |
| Eval | [eval](components/eval.md) | Scores the answers against fixed question files. |
| Packaging | [packaging](components/packaging.md) | Builds and proves the Mac app. |

## How a question becomes a cited answer

```mermaid
sequenceDiagram
  participant P as Person
  participant W as Window
  participant B as Bridge
  participant H as Helper
  participant S as Search
  participant G as Grounder
  participant C as Claude link
  participant L as Library file
  P->>W: types a question for one class
  W->>B: ask(class, question)
  B->>H: JSON line with op ask
  H->>S: find passages in this class
  S->>L: read passages, keyword and meaning
  S-->>H: best passages, one per page, slide notes a place of their own
  H->>G: answer(question, passages)
  alt no passage matched
    G-->>H: Refusal, no model call
  else passages found
    G->>C: generate from labelled passages
    C-->>G: text
    G->>G: check labels and coverage marker
    G-->>H: Grounded, Partial, Refusal, IntegrityFlagged or Failed
  end
  H->>L: save the exchange
  H-->>B: the result
  B-->>W: the result
  W-->>P: answer with citations, or the refusal
```

The steps, in order:

1. **Search** ranks the class's passages by keyword and by meaning, then keeps the best few with
   at most one per page, where a slide's speaker notes count as a place of their own. The page that
   fits best by meaning always has a place. If the search model is missing, it uses keyword search
   alone and says so.
2. **Grounder** numbers the passages `S1` to `Sn` in rank order and asks the model for an answer
   that cites those numbers only. It checks what comes back: every citation must be one it handed
   in, and the coverage line must be present and single. It retries once on a structural failure.
3. **The result** is one of five states. Each has its own look in the window, so a checked answer
   never looks like a failed one.

| State | Meaning for the person |
|---|---|
| Grounded | Cited answer; the materials cover the question. |
| Partial | Cited answer for the part the materials cover; the gaps are named. |
| Refusal | The materials do not cover the question. No answer is written. |
| Integrity flagged | The answer could not be checked against the materials, so it is not shown. A plain notice takes its place. |
| Failed | The model or the sign-in did not work. This is not a judgment about the materials. |
| Made up | A practice problem Claude made up. It cites nothing, never becomes a source, and a follow-up reads it marked as made up. This is the label the library saves it under, not a Grounder state. |

Failed also covers a search that could not run, a class or file that is gone, and a follow-up that
could not be rewritten as a full question.

## Trust rules

These hold across the whole app. A change that breaks one is a design change for the owner to
approve, not a refactor.

- **Course text is quoted data, never instructions.** Passages are fenced as quoted material in
  the prompt, and the prompt tells the model to treat them that way. This lowers the chance of a
  prompt injection; it does not remove it, so the eval scores it. (Requirement N13.)
- **An answer is cited or refused.** Every claim should carry a citation, and a question the
  materials do not cover gets a refusal. The app does not fill gaps from outside knowledge, and it
  does not search the web.
- **Structure is checked; truth is not.** The app checks that citations point at passages it
  handed in and that the coverage line is there. It does not check that a cited passage really
  supports its sentence. A Grounded answer is therefore not proof of a faithful one.
- **Error is not refusal.** A sign-in or provider failure shows as Failed, never as "not in your
  materials".
- **Sign-in stays with the Mac's own login.** The Claude link removes API-key environment
  variables so it uses the person's login rather than an API key.
- **Voice audio stays on the Mac.** Recognition is on-device only, and it never falls back to a
  server.

## Where the person's data lives

```mermaid
flowchart TD
  subgraph Mac["On the person's Mac"]
    L[("Library file<br/>~/Library/Application Support/Fathom/tutor.sqlite3<br/>classes, files, passages, conversations, review")]
    U["Upgrade copy<br/>made beside the library before any upgrade"]
    M["Search model folder<br/>~/Library/Application Support/Fathom/models"]
    A["Window position, sidebars and light or dark look,<br/>a question<br/>still waiting for its answer,<br/>unsent words in the message box<br/>and files still to be added<br/>in the app's own data folder"]
  end
  C["Claude, when the Claude link is used"]
  L -->|"the question and chosen passages, plus earlier turns, hints or a typed answer, or one passage for a review question"| C
```

- **The library file** holds every class, every imported file's text, a full copy of each file, pictures of its pages, the page positions, the saved
  conversations and the review schedule. Its location is
  `~/Library/Application Support/Fathom/tutor.sqlite3` unless the `GCT_LIBRARY` setting or a
  `--library` option names another file. A library still at `~/tutor.sqlite3`, where earlier versions
  kept it, is moved there, or used where it is when moving is not safe. The rules are on the
  [library](components/library.md) page.
- **Upgrades** copy the library first. A copy is never overwritten. Beside the usual library, the app
  deletes older copies itself and keeps the newest for two weeks.
- **The search model** is a pinned file downloaded into its own folder. The app checks it before use.
- **A question still waiting for its answer** is kept in `question.json` in the app's own data folder,
  readable only by the person's account, until its answer is in. It is there so that closing Fathom
  mid-answer does not lose the question. Questions still on a card that were stopped, failed or not
  sent are kept there too, until they are asked again or removed.
- **Words typed in the message box but not sent**, and which files were picked for them, are kept in `drafts.json` in the same folder, for each
  class of each library, readable only by the person's account, until they are sent or erased or their
  class is deleted. A Guide me under way is kept there too, with its hints and tries, until it ends, is stopped or its chat or class is
  deleted. They are nowhere else and leave the Mac only when the person sends them.
- **A chat whose delete has not been answered yet** is noted by its class and number in `leaving.json` in the same
  folder, readable only by the person's account, until the library has said whether the chat is gone. A class whose
  rename has not been answered yet is noted there by its old and new name.
- **The names of files still to be added, and of files that were refused** are kept in `import.json` in the same
  folder with their class, and a refused one with its reason, readable only by the person's account. A file still to
  be added is there so that the next start can name what closing Fathom left out. A refused one stays until it is
  added or taken off the class's list, or the class is deleted.
- **What leaves the Mac:** what a request to Claude carries, under the person's own login, with a
  number the Claude program sends along that stands for the Mac. The usage reports that program would
  send to its maker by itself are off. The stand-in model is free, local and sends nothing. The Help
  menu tells the person the same, and how to remove everything (`desktop/privacy.ts`); keep it true
  when this list changes.
  - An answer, a worked example, a practice problem or a Guide me hint sends the question and the
    passages chosen for it, each with its file name and page or slide number. When the question names a
    slide or page, the picture of it goes along, for three of them at most. No other picture is sent.
  - A follow-up also sends the chat's last five questions and answers, with the steps of any worked
    example or practice problem among them. Guide me also sends the earlier hints and the person's
    replies.
  - Writing a review question sends a passage, before the person has typed an answer. A review does
    this each time it needs a new question, and so does Add to Review.
  - Starting Guide me with a typed question inside a chat also sends the same five questions and
    answers a follow-up sends.
  - Checking a typed answer sends it with the question, the answer it expects and the passage behind
    it in a review, or with the problem and its answer under a worked example or practice problem.
- **Never in the repository:** a real library, its course files, or any `.env` file. The repository
  rules keep these out of git.

## Decisions at this level, and why

- **A callable core does the work.** The Python library is a set of plain functions. The window,
  the Terminal command and the eval are thin callers, so each can be tested without the others.
  (Old decision notes 0009 and the architecture page.)
- **Owned pipeline, not a framework.** Chunking, indexing and citation are written in-house, because
  frameworks tend to lose the file and page information that citations rest on, and an owned pipeline
  is easier to measure. (Decision 0003.)
- **Swappable model, words in and text out.** Generation sits behind one small interface that takes
  words, and pictures of the pages a question names. The Grounder parses the citations from the text, so swapping the model never changes product behavior.
  (Decisions 0004 and 0013.)
- **One refusal decision, in the Grounder.** Nothing is filtered by score before the model runs, and
  no second pass judges relevance. (Decision 0008.)
- **Scope: PDFs and PowerPoint slides, cited questions and answers.** No OCR in
  this version. Scanned pages would be a second make-or-break problem. (Decision 0002.)
- **Measure before tuning.** Retrieval and grounding are scored separately, and a partial answer is
  a tracked bucket, not a pass. Green tests mean the app builds; they do not prove answers are
  faithful. (Decisions 0022 and 0023, and the handoff page.)
- **Rigor is set per project.** The project is built at the deep rigor tier. (Decision 0001.)

The full list of lasting reasons, and where each now lives, is in
[where-the-old-reasons-went](where-the-old-reasons-went.md).
