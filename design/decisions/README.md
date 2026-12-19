# Decision notes: status index

These are the decision notes that still hold some lasting reason, with each note's status
as of the desktop move ([#216](https://github.com/Natenc12/grounded-class-tutor/issues/216)).
The app as it is today is described in [docs/architecture](../../docs/architecture/README.md).

Notes that described the retired hosted app and that nothing else cites were removed. Their
lasting reasons moved to [where the old reasons went](../../docs/architecture/where-the-old-reasons-went.md).
Removed files stay in the project's history.

| Note | Title | Status |
|---|---|---|
| [0004](0004-api-first-provider-agnostic.md) | Delivery strategy: API-first, provider-agnostic | Partly superseded by #216 |
| [0008](0008-refusal-seam-partial-support.md) | Refusal seam: partial-support policy | Partly superseded by #216 |
| [0010](0010-v1-file-staging-vs-v2-object-storage.md) | V1 file staging vs. V2 object storage | Superseded by #216 |
| [0013](0013-generation-interface-v1-thin-lock-trigger-v3.md) | Generation interface: thin text-parse | Partly superseded by #216 |
| [0014](0014-grounder-partial-support-mechanic.md) | Grounder partial-support mechanic | Accepted |
| [0015](0015-grounder-citation-contract-validation.md) | Grounder citation contract and validation | Partly superseded by #216 |
| [0016](0016-grounder-runtime-failure-modes.md) | Grounder runtime failure modes | Accepted |
| [0017](0017-retriever-score-normalized-similarity.md) | Retriever score seam | Superseded by #216 |
| [0019](0019-chunking-contract-never-span.md) | Chunking contract: never span a page or slide | Partly superseded by #216 |
| [0020](0020-ingestion-failure-idempotency-model.md) | Ingestion failure and idempotency | Partly superseded by #216 |
| [0021](0021-eval-set-version-controlled-artifact.md) | Eval set as a version-controlled artifact | Accepted |
| [0022](0022-spike-sequencing-two-pass.md) | Spike sequencing: two passes | Superseded by #216 |
| [0023](0023-eval-state-collapse-scoring-rule.md) | Eval scoring: two signals | Accepted |
| [0026](0026-spike-pass-1-verdict.md) | Spike Pass 1 verdict | Superseded by #216 |
| [0028](0028-worker-retry-numbers-amends-0020.md) | Worker retry numbers | Superseded by #216 |
| [0029](0029-ingest-input-ceiling-amends-0020.md) | Ingest input ceiling | Superseded by #216 |

"Partly superseded" means the note's status line lists which parts no longer hold and which
still do. "Superseded" means the note is kept as history only.
