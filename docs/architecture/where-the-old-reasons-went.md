# Where the old design reasons went

The design pages and decision notes under `design/` described the app as it was built first. The pages and the notes nothing else cites were removed; the notes still cited stay in `design/decisions/`, with a status index. Some
of their reasons still hold for the Mac app, and this page says where each one now lives. A reason
belongs here if it is still true; history (dates, who decided, the hosted web app, old provider
choices) is not carried.

The old files were removed once every reason below was in a page of this set. Decision notes
named here stay in the project's history after removal.

## Trust and product promise

| Old source | Reason | Now in |
|---|---|---|
| requirements.md:3-10 | Still true: cited answers or an honest refusal; sources as quoted data; the eval file. | [overview](overview.md) trust rules; [eval](components/eval.md) |
| requirements.md:7, roadmap.md:52-53 | Trust clause: course text is quoted data, never instructions (N13). | [overview](overview.md) trust rules; [grounder](components/grounder.md) |
| requirements.md:106-112 | N13 is a mitigation, not a prevention; a prompt clause lowers the hit rate, so the eval must score it. | [grounder](components/grounder.md); [eval](components/eval.md) |
| requirements.md:22-24 | The grounding loop (retrieval, citations, refusal) exists from the first version. | [overview](overview.md) how a question becomes an answer |
| requirements.md:45-47 | No general-knowledge fallback and no web search. | [overview](overview.md) trust rules |
| requirements.md:61-63 | Generation sits behind a provider interface, so the model is swappable. | [claude link](components/claude-link.md) |
| requirements.md:65-72, 78-92 | The eval file is versioned; numeric bars are starting numbers valid on real course files, with baselines captured before tuning. | [eval](components/eval.md) |
| requirements.md:113-115 | Provider credentials stay out of window code. | [claude link](components/claude-link.md) (login, no key sent) |
| requirements.md:125-127 | Citations must render cleanly inline; a non-visual check cannot prove it. | [window](components/window.md) |
| requirements.md:138 | Validate on real course materials, not synthetic-only data. | [eval](components/eval.md) |
| requirements.md:143-149 | "Demoable, not yet measured" caveat. | [overview](overview.md) decisions (measure before tuning) |
| requirements.md:153-162 | Chunking is the largest quality lever and is tuned against the eval. | [import](components/import.md) |
| roadmap.md:18-25 | Callable core first; the eval file makes spike outputs rankable. | [overview](overview.md) decisions |
| roadmap.md:41-54 | The ingest pipeline is a pure pipeline, kept apart from any job wrapper. | [import](components/import.md) |
| roadmap.md:55-56 | The eval file ships with about twelve smoke questions, in-corpus and out-of-corpus. | [eval](components/eval.md) |
| roadmap.md:62-69, 101-115 | Validate before tuning; each spike tunes a default scored against the same file. | [eval](components/eval.md) |
| START-HERE.md:3-10 | What the tutor is for; trust is the point. | [overview](overview.md) |
| START-HERE.md:33-42 | Every answer is either grounded and cited, or an honest "not in your materials". | [overview](overview.md) how a question becomes an answer |
| START-HERE.md:86-90 | Doc-set rule: the current architecture pages are the truth. Process, not product design. | [README](README.md) |
| START-HERE.md:158-168 | "It builds and demos" is not "trustworthy". | [eval](components/eval.md) |
| HANDOFF.md:98-102 | "Green = buildable. Validated is not proven faithful." | [eval](components/eval.md) |

## Glossary

| Old source | Term | Now in |
|---|---|---|
| START-HERE.md:95-96 | Corpus | [glossary](glossary.md) |
| START-HERE.md:97-99 | RAG | [glossary](glossary.md) (as grounding and retrieval) |
| START-HERE.md:100-101 | Chunk | [glossary](glossary.md); [import](components/import.md) |
| START-HERE.md:102-103 | Embedding | [glossary](glossary.md); [search](components/search.md) |
| START-HERE.md:104-106 | Vector search | [search](components/search.md) (meaning search) |
| START-HERE.md:107-108 | Retrieval, top-k | [glossary](glossary.md); [search](components/search.md) |
| START-HERE.md:109-110 | Grounding | [glossary](glossary.md); [grounder](components/grounder.md) |
| START-HERE.md:111-112 | Refusal | [glossary](glossary.md); [grounder](components/grounder.md) |
| START-HERE.md:113-115 | Citation, citation spine | [glossary](glossary.md); [overview](overview.md) |
| START-HERE.md:116-119 | Slice, tracer bullet | [glossary](glossary.md) (tracer bullet; slices are build history) |
| START-HERE.md:120-122 | Two-signal eval | [glossary](glossary.md); [eval](components/eval.md) |

## Architecture page

| Old source | Reason | Now in |
|---|---|---|
| architecture.md:21-28 | A callable core does the work; the window, the Terminal command and the eval are thin callers. | [overview](overview.md) decisions |
| architecture.md:63-64 | The refusal decision lives in the Grounder, not in a pre-generation gate. | [grounder](components/grounder.md) |
| architecture.md:81-83 | Grounding sits above the provider interface, so swapping providers never changes behavior. | [claude link](components/claude-link.md); [overview](overview.md) |
| architecture.md:97-102 | The citation spine: the page or slide is set at parse, rendered into labels, and resolved back; the model only references labels it was handed. | [overview](overview.md); [grounder](components/grounder.md) |
| architecture.md:104-109 | Retrieval is always scoped to one class. | [search](components/search.md) |
| architecture.md:110-113 | No partial index is ever visible; reprocessing is safe to repeat. | [import](components/import.md); [library](components/library.md) |
| architecture.md:143-148 | Chunking, top-k, thresholds, parser and faithfulness scoring are decided by measurement, not by the architecture. | [import](components/import.md); [eval](components/eval.md) |

## Data model page

| Old source | Reason | Now in |
|---|---|---|
| data-model.md:3-10 | The schema's reference is the schema code; a passage's position is one page or slide, never a range. | [library](components/library.md) |
| data-model.md:51-52 | Kept: a document's passages are written together, so a partial import never shows up in search. Not kept: the ready status and the terminal-versus-transient failure split. | [library](components/library.md); [import](components/import.md) |
| data-model.md:68, 114 | Kept: two models are never mixed in one ranking. Not kept: a mismatch fails loudly; the app re-makes the vector instead. | [search](components/search.md) |
| data-model.md:75-78 | Kept: the name travels with each search result and each saved citation, so a citation needs no join at display time. Not kept: stored passages carry no file name (it is read from the document), and the worker is the only writer; there is no worker. | [library](components/library.md) |
| data-model.md:109-110 | The page or slide position stays a single value everywhere. | [library](components/library.md); [import](components/import.md) |

## First proposal and pre-mortem

| Old source | Reason | Now in |
|---|---|---|
| first-proposal.md:3-15 | The problem and the promise: answers only from the person's own files, cited, or an honest refusal. | [overview](overview.md) |
| first-proposal.md:54-67 | Non-goals: no general-knowledge chatbot, no web search; grounding to the class's files is the point. | [overview](overview.md) trust rules |
| first-proposal.md:91-93 | Ingestion quality limits retrieval; chunking is where much of the gain or loss lives. | [import](components/import.md) |
| first-proposal.md:112-115 | The make-or-break is empirical and can only be proven on real course materials. | [eval](components/eval.md) |
| pre-mortem.md:3-8 | The fix for the scoring problem is carried by the scoring code. | [eval](components/eval.md) |
| pre-mortem.md:22-29 | Five states do not map onto pass or fail; PARTIAL must not auto-pass. | [eval](components/eval.md); [grounder](components/grounder.md) |
| pre-mortem.md:31-38 | A provider's batch and token limits belong inside the adapter. | [claude link](components/claude-link.md) |
| pre-mortem.md:40-46 | Slow parsing must not run on the window's path. | [import](components/import.md) |
| pre-mortem.md:68-73 | Green means buildable, not validated. | [eval](components/eval.md) |

## Decision notes

Notes are named by number only. Each reason is stated in the page shown.

| Note | Reason | Now in |
|---|---|---|
| 0001 | Rigor is set per project; this project is deep. | [overview](overview.md) decisions |
| 0002 | Scope: cited questions and answers for PDFs and slides; no OCR in this version. Not kept: no practice modes; Review is a quiz and the app writes practice problems. | [overview](overview.md) decisions |
| 0003 | An owned RAG pipeline, because frameworks lose the file and page metadata that citations rest on, and it is easier to measure. | [overview](overview.md) decisions |
| 0004 | Provider-agnostic: a thin, swappable generation interface with no vendor lock-in. | [claude link](components/claude-link.md) |
| 0006 | Python because parsing and eval tooling are Python-native; pypdf and python-pptx are the parsers. | [import](components/import.md) |
| 0008 | Answer what is supported, flag the rest, never fill gaps from outside knowledge; full refusal only when nothing is supported. | [grounder](components/grounder.md) |
| 0009 | The core needs a clean query entry point, not a question string built into the handler. | [overview](overview.md) decisions |
| 0012 | The window shows only the answer and status surfaces, and citation rendering is checked in the real window. | [window](components/window.md) |
| 0013 | Generation is text in, text out; the Grounder parses citations; provider-agnosticism has a ceiling. | [claude link](components/claude-link.md) |
| 0014 | A citation asserts support; the coverage line is always written; a parse failure flags and never reads as grounded; structure, not entailment. | [grounder](components/grounder.md) |
| 0015 | Labels are per-request ordinals, not database ids; validate, retry once, then flag; verified and flagged answers must look different; refusal is calm, never an error. | [grounder](components/grounder.md); [window](components/window.md) |
| 0016 | Empty retrieval gets a fixed refusal with no model call; a provider error is an error, never a refusal; at most two attempts per answer. | [grounder](components/grounder.md) |
| 0017 | The score seam speaks relevance: higher is better, converted at the boundary. | [search](components/search.md) |
| 0018 | Kept: two models are never mixed in one ranking. Not kept: a mismatch fails loudly; the app re-makes the vector instead. | [search](components/search.md) |
| 0019 | Each chunk carries its file and page, and sits within one page or slide; the strategy is measured, the contract is fixed. | [import](components/import.md) |
| 0020 | Kept: bad input is refused at once with a plain reason; a document is saved all or nothing. Not kept: automatic retry; transient failures are refused with a try-again message. | [import](components/import.md); [library](components/library.md) |
| 0021 | Kept: the questions are version-controlled; suites are membership; the schema only grows. Not kept: one file for the smoke test and the harness. | [eval](components/eval.md) |
| 0022 | Validate on the bench before tuning. | [eval](components/eval.md) |
| 0023 | Two signals; PARTIAL is a tracked bucket, never folded into pass or fail; ERROR is excluded and logged. | [eval](components/eval.md) |
| 0024 | The score is clamped at the boundary where it is made. | [search](components/search.md) |
| 0029 | Input has a finite ceiling against pathological input, not a cost cap; oversize input is refused before any paid call. | [import](components/import.md) |

Decision notes 0005, 0007, 0010, 0011, 0025 to 0028, 0030 to 0032 record choices the desktop app no
longer makes (embeddings through a hosted service, hosted worker, hosted client tooling). Their
lasting reasons: none still holds for the Mac app, and their history stays in the project history.

## Handoff and roadmap pages

| Old source | Reason | Now in |
|---|---|---|
| HANDOFF.md:3-10 | The Grounder and its five states, the citation spine and two-signal scoring remain true. | [grounder](components/grounder.md); [eval](components/eval.md) |
| HANDOFF.md:27 | The five states. | [overview](overview.md); [grounder](components/grounder.md) |
| HANDOFF.md:104-111 | Retrieval and grounding are scored separately; PARTIAL is a tracked bucket; ERROR is excluded and logged. | [eval](components/eval.md) |
| HANDOFF.md:119-120 | The specs fix the shape of the labelled context and the coverage line; the prompt wording is measured. | [grounder](components/grounder.md) |
