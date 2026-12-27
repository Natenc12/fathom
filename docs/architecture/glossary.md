# Glossary

The words these docs use. Each term is defined once here, with the page that covers it where one does.

- **Corpus.** The collection of materials for one class. A question is *in-corpus* when the
  materials cover it and *out-of-corpus* when they do not. The app refuses an out-of-corpus question.
- **Retrieval.** Finding the passages most likely to answer a question. Here it means search by
  words and by meaning, combined. See [search](components/search.md).
- **Top-k.** The k best-matching passages, one per page, that go to the Grounder. A slide's own text
  and its speaker notes count as two places. The default is five. A worked example or practice
  problem searches twice and joins the results, so it can use up to ten.
- **Chunk.** A passage cut from one page or slide: a few hundred words of a PDF page, a slide's
  whole text, or a slide's speaker notes. A chunk never spans two pages or slides. See
  [import](components/import.md).
- **Embedding.** A passage or question turned into a list of numbers that capture its meaning. Meaning
  search compares these numbers with the question's. See [search](components/search.md).
- **Grounding.** Forcing an answer to come only from the passages found. See
  [grounder](components/grounder.md).
- **Refusal.** A declined answer when the materials do not support one. It is a normal outcome, not a
  failure.
- **Citation.** A pointer from a sentence to the file and page or slide it came from. A citation is
  resolved from the label the model was given, never guessed.
- **Citation spine.** The chain that carries each passage's file and page from import to the citation
  shown on screen, so no step has to guess where a passage came from.
- **Partial.** An answer that covers part of the question and names what the materials do not cover.
- **Integrity flagged.** An answer whose citations or coverage line could not be checked. Its text is
  not shown: the window and the Terminal show a plain notice in its place, and the library keeps the
  text as it was saved.
- **Two-signal eval.** Retrieval and grounding measured separately, so a miss in one cannot hide behind
  the other. See [eval](components/eval.md).
- **Quoted data.** Course text handed to the model as material to read, never as instructions to
  follow.
- **Tracer bullet.** The thinnest end-to-end version of a feature: one file in, one cited answer out.
  Used in the build history, not in the app.
