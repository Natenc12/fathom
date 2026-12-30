# Component: search

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

Given a question and a class, finds the passages most likely to answer it. It ranks the class's
passages two ways, by the words in the question and by meaning, then combines the two rankings and
keeps the best few, at most one per page, where a slide's speaker notes count as a place of their
own. The page that fits best by meaning is one of them. A slide or page that the question names comes
before all of these. A file named without a page gets the last two places, or all of them when the
question is only about that file. This search sees one class only.

It also finds pages for the window's Search while the words are typed, in every class. That is a list
of pages to open, never an answer, and it is a way of its own through the same words and vectors.

## How it connects

- The `ask` operation in the library calls the combined search. The eval calls it too.
- Keyword search reads the class's passages from the library, builds a temporary SQLite full text
  index of them in memory for each question, and scores them itself, so a word's rarity is counted
  by page. The library file keeps no index of its own.
- Meaning search loads the pinned search model and reads each passage's stored vector. The model is
  downloaded into its own folder and checked against fixed checksums before use.
- The result is a list of passages, each with a score. The score is the combined score: higher means
  a better match. The Grounder receives the passages in rank order, after those of a named page, and
  does not read the score. The result also lists the pages the question named, each with its file and
  the passages found on it, so a later step does not have to guess them from the text.

## Key decisions and why

- **Two rankings, combined.** Keyword search finds exact terms; meaning search finds passages that
  say the same thing in other words. Each contributes by rank, not by raw score, so neither dominates
  because of its scale. Both compare text in one Unicode form (NFKC), because PDFs often join letters
  such as fi into one character; the passage itself keeps the text as extracted.
- **Arabic, Persian and Hebrew words match however they are typed.** Most people leave out the hamza, the
  vowel marks and the stretched lines, and type ى for ي, ة for ه, or the Persian ک and ی for the Arabic ones.
  Keyword search and finding pages read both the words typed and the text searched in one spelling
  (`one_spelling` in `src/gct/text_forms.py`), and Search in the window does the same with names and
  questions (`plain` in `desktop/renderer/palette.ts`). One table of examples, `tests/gct/search/letter_forms.json`, holds both to
  the same rules. This is for matching only: the text stored, shown, quoted, checked and given to Claude keeps
  its own spelling. Text with no Hebrew or Arabic letter is left as it is.
- **One passage per page, and a slide's notes are a place of their own.** Only the best passage
  from each page is kept, so one dense page cannot fill every slot. A slide's own text and its
  speaker notes count as two places, so both can reach the Grounder, as they could when they shared
  a passage. Keyword search still judges how rare a word is by the pages that hold it.
- **The page that fits best by meaning always has a place.** Adding the two rankings favours pages
  that both of them find, so in a full class a page that says the same thing in other words lost its
  place to pages that only share words with the question. When the five leave out the page that comes
  first by meaning, it takes the last place and the fifth page drops out. The other four, their order
  and every score stay as they were. Only a file named without a page (below) can take that place back.
  Without the search model there is no such page, and nothing changes.
- **A slide or page the question names comes first, and whole.** The words and the meaning of a page do not
  say which file it is in or what number it has. For "What does slide 13 of Lecture 10 show?" the ranking
  alone brings slides of other lectures, so the names of the class's files and the numbers Fathom shows for
  their pages are read too. All the passages of the named page come first, a slide's speaker notes among
  them, and the usual ranking fills the places left. There are never more passages than usual: when several
  pages are named, each gets one place before any gets a second, and a slide's own text goes before its notes.
  When a name fits two or three files, "slide 2" brings the slide of each deck and "page 2" the page of each
  PDF, or of every file when there is none of that kind.
- **A file named without a page gets the last two places, and the best three pages stay.** "When is homework
  3 due?" names the homework and is answered by the syllabus, so the usual ranking keeps its three best pages
  in their order, and Claude reads those first. The named file is then sure of two pages: those it has among
  the best three count, and its next best ones take the last places. Two or three files named that way are
  sure of one page each, as far as the two places go.
  - Beside a named slide or page, each file named without one is sure of one place, right after the first
    source of every named page. Its other passages from the rule above come next, before second passages and
    notes of the named pages and before anything the question does not name. So a file loses one of them only
    to a named page or to another named file. The search hands on those files with their passages, best first,
    and the step that adds the pictures gives out the places. A file for which there is no place left is named
    in a notice (see the [grounder page](grounder.md)).
- **A question that is only about one file gets that file.** "What is lecture 4 about?" and "Summarize
  lecture 4" hold no other word to search by. When no page is named and only asking words are left, the
  file's first two pages with text come first, because they usually say what it is about, and then its best
  others. The usual ranking only fills places that a short file leaves. "Compare lectures 4 and 5" shares the
  places between the two in turn, and between three files at most.
  - The asking words are the list `_ASKING` in `src/gct/search/named.py`. One word that is not in it is a
    word of substance, and so is a number, as in "What does lecture 4 say about 1948?". Then the rule above
    holds. Only "in 3 bullet points" and its like may keep their number.
  - The rule above also holds for work to hand in and for exams ("What does exam 2 cover?" is answered by the
    syllabus), for a question that begins with "is", "does" or "will", and for "a chapter 7", which is a kind
    of thing and not a file.
- **A name that is not clear brings nothing.** The usual search runs instead, and when the question asks for
  a slide or page of that name, a notice says that Fathom could not tell which file it is in. A name is a
  word for a course file and its number ("lecture 3", "Lec 03", "ch. 3", "HW3", "lecture three"), a file's
  whole name with its ending ("notes.pdf"), or "syllabus" or "textbook" where a file is called that. Lecture
  3 is never lecture 13 or 30, and `Lecture 9-12.pptx` is not lecture 9. Where no file is called a lecture,
  "lecture 3" is the file whose name starts with that number. Names that stand together are read as one, as
  in "week 3 lecture 1". Numbers are read as words from one to twenty, because a spoken question may be
  written that way.
  - A name that then fits more than three files names none of them. In a class with `Chapter 3.1` to
    `Chapter 3.9`, "What does chapter 3 say about the chain rule?" is an ordinary question.
  - "Chapter 3 of the Miller diary" is not `Chapter 3 Rebuilding.pdf`: words after "of" that are not in that
    file's name mean something else. In a question without a page, so does a word from another file's name,
    as in "chapter 11 bankruptcy". Beside a slide or page number, a kind and number that fit one file are
    enough: "On slide 13 of lecture 10 the variance is ..." is lecture 10, also where another lecture is
    called Variance. A name after "not" or "except" is left out.
  - Any other words of a file's name count only beside a slide or page number, as in "page 7 of the survey"
    or "Goods, page 7". A number that follows such a word has to follow it in the name too: "page 3 of part
    2" is never a page of `Part 1 Intro.pdf`. Forms that can mean something else, such as "L10 s13" and "ch4
    p13", also count only there.
  - A slide or page number alone counts only when one file is searched, only with the whole word ("slide 13",
    "pages 3 to 5"), and only where the question asks about it. "Pages 1, 2, 3 are referenced", "a block
    slides 5 m" and "(Smith, p. 25)" name nothing. Because "Is page 4 in memory?" may mean another kind of
    page, the usual three best pages stay beside a page that is named this way, as far as there are places.
  - A question longer than 5,000 characters is not read for names.
- **A named page that Fathom cannot use is said, not replaced.** When a file has no such page, or the file is
  not clear, the usual search still runs, and a notice with the answer says so. That a file has no such page
  is only said when the name and the page stand together: "For homework 3 I have to read page 45" may mean a
  book. The search lists every named page with all its passages, also a page that got no place among the
  passages found and a page that is only a picture and has none. The step after it gives each a source, or
  says why the answer does not use it (see the [grounder page](grounder.md)).
- **A page number means the page of the file, and the printed one when Fathom can see it.** A textbook's page
  12 is often a later page of the PDF. When exactly one other page of that PDF has a passage that begins or
  ends with a line that is only that number, both pages are brought and a notice names them. Otherwise only
  the file's own page is. For several pages of one file, as in "pages 3 to 5", printed numbers are not read.
- **Search by meaning reads a passage to its end.** The model reads a text as pieces of words, 512 at
  most, which its own table of positions sets. A full 250-word passage of the readings measured was
  about 280 to 400 pieces, so the limit of 256 used before left the end of it unread; only dense
  pages of symbols, tables or references still run past 512. A text of 256 pieces or fewer gets the same
  numbers under both limits, bit for bit, so only the vectors of longer passages were made again;
  see [library](library.md).
- **Line breaks change no search.** Passages keep the lines of their page for Claude to read. The
  model splits text at any white space, so a line break or an indent gives the same vector as a
  space, and keyword search reads the passage's words on one line.
- **Only current passages are searched.** Passages a library update marked earlier stay for saved
  chats and review cards but are never ranked or prepared for search by meaning; see
  [library](library.md).
- **Passages are prepared a few at a time.** The vectors for each few passages are saved before the
  next few are made, so quitting partway loses little and the next question prepares only the rest.
- **Missing model means keyword only, with a notice.** If the model is missing or fails its check,
  the answer still comes, using keyword search alone, with a notice that says so. The Terminal
  command adds the command that fetches the model; the window, which has no Terminal, does not. The
  notice is never hidden.
- **Contractions are small words too.** Keyword search leaves out words like "what" and "is", so it
  leaves out "what's", "don't" and "we're" whole. Split at the apostrophe, "what's" would leave an
  "s" that matches every "river's" in the class, and "don't" a "don" and a "t". A possessive ("the
  river's") and a name in capitals ("the WHO's") are still searched.
- **Retrieval is always scoped to one class.** A search for an answer never sees another class's
  passages. Finding pages for Search looks in every class, and nothing it finds goes to Claude.
- **Search lists a page only when it holds the words or is really close in meaning.** A page has to hold
  every word, small words aside; the last one may be unfinished, so "kreb" finds Krebs. Words match as
  in keyword search: by their stem, in one Unicode form, without accents ("resume" finds "Résumé" and
  the other way round). A page is also found by what it holds in two pieces: a variable without the mark of its
  subscript, as in the search for questions ("KM" finds "K_(M)", and so does "K M"; "C6H12O6" finds "C_(6)H_(12)O_(6)"), and a word broken by a hyphen at
  the end of a line ("transpira-" and "tion"), whole or by its halves. In writing without spaces between words, as in Chinese, Japanese, Thai, Lao, Khmer and
  Burmese, a word is found inside the run of letters it stands in, unless a line of the page breaks it in two.
  In every other script a word has to start as the typed one does. An Arabic word is also found behind its
  article (ال, with و, ف, ب, ك or ل before it), and, below those, behind one of these letters alone, where "كرة" also
  finds "فكرة"; that is no title with the word. A word with a letter that only Persian or Urdu has is not looked for behind
  others. Typed with the article, it does not find the word without it. Hebrew letters joined to a word are not
  looked behind, and questions look for the word as it is typed. A word in another language finds only pages that hold it. Six pages
  at most come back, one row for each page, where a slide's speaker notes count as the slide: finished words before longer words that start
  the same, then pages with the words in their title, then the open class, then the shortest title,
  then how often the words are there. One file has three of the six places at most while other files have
  pages too. A search starts from the second character, or from the first in writing without spaces between words, where one
  character can be a word. Only the first 300 characters and 12 words typed count, so a long paste does not hold the
  library. When two pages or fewer hold the words, the places left go to pages at least 0.36 alike in meaning, and
  no more than 0.1 below the closest one; they come below the ones that hold the words. The model reads English, so words with a letter that is not
  Latin are never looked for by meaning: whatever they say, it finds the same unrelated pages. On the practice courses and a biology course, 73 words
  and phrases that had nothing to do with them stayed below 0.36, and 13 of 20 questions in other words than their page's still
  found it, with one wrong page for every two questions.
- **Finding pages writes nothing and keeps the words of the pages in memory.** Each file's words are read
  once and dropped when the file is gone; files added since are read at the next search. They are read a few files at
  a time and made ready in between, while the library is free to save, and what is shown is looked up at the end, so a
  file deleted meanwhile is not shown. Pages of a file still being added are left out until it is in. A plain look
  through them is quicker than building an index for each letter typed. Opening Search asks with no words, which
  reads the files, so the first letters do not wait. The model takes about 250 MB, so it is loaded only when
  a search finds two pages or fewer by its words, and that search waits for it. Without the
  model the words alone are used, and nothing says so; the next such search tries to load it again. Passages that are not prepared yet are left
  out, not prepared.
- **What a found page shows is the page's own words.** Its title, when its first line is one, and one
  line of about 90 characters around the match, cut between words. For a page found by meaning, the line is where the closest passage starts.
- **A question can be limited to picked files.** When the person picks files in the message box, only
  those files' passages are ranked, so the best few come from them alone; a file from another class is
  refused. A page named from a file that was not picked is not brought. Answer now, Worked example (with its
  Practice problem) and Guide me all take the same list. A saved answer remembers the files it was limited to, so a reopened
  answer names them; answers saved before library version 10 name none.
- **The model is pinned and checked.** A fixed revision and checksums mean the model that searched a
  class is the one that was checked. A file that is damaged or cannot be read fails the check and is
  refused, not used.
- **Two models are never mixed in one ranking.** Each stored vector records the model that made it. A
  vector from another model is made again with the current model and overwrites the old one. Decision
  0018 asked for a loud failure instead; the app re-makes the vector, and the rule against mixing
  models still holds.
- **The model's threads sleep while they wait, and several texts run side by side.** onnxruntime
  splits each step of the model across a thread per core. By default those threads spin while they
  wait for each other, so on a busy Mac they hold processors the other threads need: timed under
  heavy load, they used three to four times the computing time of threads that sleep, and answered
  later. With spinning turned off, a question still uses every core and stays quick on a busy Mac.
  One thread per text was tried too: it used the least computing time, but under heavy load
  questions asked one after another took hundreds of milliseconds each, against a few with
  sleeping threads. Preparing many passages, as an import does, runs one text per core at once,
  up to the eight it prepares in each step, which made 40 long pages several times quicker to
  prepare on a busy Mac. The timings behind this are in the pull request that made the change.
- **The library that runs the model reports to nobody.** onnxruntime sends its maker, Microsoft,
  reports of its own unless `ORT_DISABLE_TELEMETRY` is set before it starts, so Fathom sets it.
- **The score stays at the boundary.** A score is converted into "higher is better" where it is
  made, so every later step can rely on that. (Decisions 0017 and 0024.)

## Code files

- `src/gct/search/combined.py`: combines the two rankings, applies the one-per-page rule, keeps a place for
  the page that fits best by meaning, and puts what the question names first.
- `src/gct/search/named.py`: finds the files, slides and pages that a question names.
- `src/gct/search/keyword.py`: keyword ranking over a temporary full text index.
- `src/gct/search/meaning.py`: meaning ranking, preparing a class's passages, and reading passages
  again that were cut short.
- `src/gct/search/model.py`: the pinned model, its folder, its checks and its download command.
- `src/gct/search/pages.py`: finds pages for Search in every class, and the line each one shows.
- `src/gct/search/passages.py`: reads a class's files and passages from the library.
- Tests: `tests/gct/search/test_keyword_search.py`, `tests/gct/search/test_keyword_search_unicode_forms.py`,
  `tests/gct/search/test_model_root.py`, `tests/gct/search/test_one_page_one_place.py`,
  `tests/gct/search/test_closest_page.py`, `tests/gct/search/test_named_pages.py`,
  `tests/gct/search/test_find_pages.py`,
  `tests/gct/search/test_search_by_meaning.py`, `tests/gct/search/test_search_model.py`,
  `tests/gct/library/test_library_slides.py`, fixture `tests/gct/search/minilm_fixed_sentence.json`.
