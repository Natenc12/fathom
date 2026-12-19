# Fathom architecture docs

These docs describe how the Mac app is built. They are kept beside the code, so a change to a part
of the app is also a change to its page here.

Three layers:

1. **[Overview](overview.md)** — the whole app on one page: the parts, how a question becomes a
   cited answer, the trust rules, and where the person's data lives.
2. **Components** — one page each for the 12 parts, each saying what the part does, how it connects,
   its key decisions and why, and the code files that hold it:
   [window](components/window.md), [bridge](components/bridge.md),
   [voice input](components/voice-input.md),
   [helper and Terminal command](components/helper-and-terminal.md),
   [library and upgrades](components/library.md), [import](components/import.md),
   [search](components/search.md), [grounder](components/grounder.md),
   [Claude link](components/claude-link.md), [review and map](components/review-and-map.md),
   [eval](components/eval.md), [packaging](components/packaging.md).
3. **The code** — the files the component pages name.

Also here: the [glossary](glossary.md), and [where the old design reasons went](where-the-old-reasons-went.md),
which lists every lasting reason from the earlier design pages and maps it to a page here.

## Keeping these docs true

- Pages name code files as repository-root paths in backticks, such as `src/gct/search/combined.py`.
  The check reads only those; links, folder names and module names are not checked.
- A pull request that moves, renames or deletes a code file must update every page that names it. A
  check runs on every pull request and fails, naming the page and the missing file, when a named file
  no longer exists. The check reads only this folder and `design/components/grounder.md`.
- The check cannot tell whether a description is still right. The pull request's review covers that.
- Each page stays about one page long. Line-by-line detail belongs in the code.
- The Mermaid diagrams in the overview are drawn by GitHub; edit them as text.

## Who writes what

These pages describe the app; they do not decide it. The product's purpose is in
[docs/vision.md](../vision.md), which only the owner edits. A change to what the model is told or
allowed to do, or to the eval's questions and recorded replies, needs the owner's word, as
[AGENTS.md](../../AGENTS.md) says.
