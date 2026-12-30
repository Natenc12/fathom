# Component: review and map

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

Two study aids built from one class's files.

- **Review** writes short questions from a passage, checks the person's typed answer against the
  passage, and schedules each question to come back later. A question the person gets right moves
  to a longer gap; one they miss comes back sooner.
- **Course map** groups a class's pages and slides under headings and links each to its source
  pages, so the person can find where a topic is covered.

## How it connects

- The helper's review operations start a session, add or check questions, and report what is due and
  how long each class's next review is. They call the review session.
- The review session picks passages, asks the write and check steps to make questions and verdicts
  through the Claude link, and saves the schedule in the library.
- The course map is built by the helper's map operation from the library's passages and headings.
  The helper keeps the topics and links of the last class asked for until that class's files
  change; which pages are cited is counted anew each time.
  Links go to the window as numbers, three for each: the place in the map of the topic that names the
  other, the place of the topic it names, and the page. With both names written out, the links of a
  class of 18 files took 0.9 MB, and the next answer waited behind them.
- The window shows the review screen and the map panel. It asks again what is due after every
  checked answer and every new question, so the class list is right when a review is left halfway.
  When the day changes while the window is open, it asks again too and closes a finished review. A
  review that found nothing to ask also closes once a question in its class is due.
- The guided study step (in the grounder's area) is separate from review and the map.

## Key decisions and why

- **A question follows its file through a rename.** The helper sends the document ID with
  each question. Review uses that ID to update the source label while keeping the typed answer
  and topic page range. A question that arrives late follows the same changes. A deleted file
  cannot supply another question. Older helpers supply only a name, which can be ambiguous in
  libraries with duplicate names.
- **Map keeps same-named files separate.** Some older classes contain two files with the
  same name. Their topics have distinct IDs even when the page numbers match. The document
  ID travels with a request for thumbnails and with the page range for starting, continuing
  or resuming a quiz. An unknown ID cannot redirect a request to another file of
  that name. Requests from older versions that omit the ID still use the filename.
  Where this sits uses the cited passage to choose between duplicates and skips a citation
  when the map cannot tell which file the passage belongs to.
- **An answer is graded only on a question about the passage the card shows.** A new question can get the number of a deleted
  one, so the window sends the card's passage with the answer. If the question with that number is on
  another passage, the check is refused as for a question that is gone. That is looked at before Claude is
  asked and again as the grade is saved.
- **Fixed review gaps.** A question comes back after 3, 7, 14, 30 and 60 days. The gap after a
  right answer moves one step along; a miss brings the question back the next day, and the gaps start
  again from the first step. The daily goal is six questions, about five minutes in total.
- **One answer is counted once.** A check that was running when Fathom was force-quit still finishes.
  The library saves a grade only if no other grade was saved for that question since the check began,
  so the first one counts and the other check reports it. An answer sent again before its question is
  due is not checked again when it was remembered, or when it is the same words that were missed: the
  saved grade is shown. Different words after a miss, and any answer once the question is due, count.
- **The start line gives the review's real length.** A review asks at most six of the questions that
  are due, and fills up to six with new ones while the class has pages left to ask about. The start
  line, shown when a question is due, and the review take their number from one function. While the
  window knows that Claude is signed out, no new question can be written, so the line gives only the
  questions that are due, up to six. Working out the length never asks Claude, so the line cannot
  know beforehand that Claude is busy, that its sign-in will expire partway through or that a page
  will give no question. A page whose replies could not be used still counts, because the next reply
  may be good. The review can then be shorter, and its last card says why. The ring, the
  class list, Home and the class cards still count only what is due. When the review's length is
  another number, the line says how the two fit: "6 of the 40 questions due" or "2 due and 4 new
  questions". Home's Review button names no number.
- **Review says what is left, not only what is due.** With nothing due and pages not asked about yet,
  the start of Review says "Nothing due today", how many of the class's files have questions so far,
  and when the next review is. Its button is New questions, also after a quiz from the Map. "All
  caught up" stands only when nothing is due and nothing is left to write questions from; then there
  is no button. A class whose files hold nothing to write questions from says so, also with no
  button. A file that can never have a question is not counted. The end of a round says "Done for
  now" while more is due or left and "Done for today" when nothing is. When more is due it says how
  many; otherwise it gives the count of files, while some text has no questions yet. The words never
  promise that a new question can be written: pages Claude found nothing worth asking on are
  forgotten when the app quits, and count as left again.
- **A file being deleted is in none of the numbers.** The helper says of each file how many questions
  are due, today and in the week ahead, when its next review is and how many new questions could still
  be written, up to six. While Undo is there the window works out the class's numbers from the files
  that stay, in Review, the class list and Home. A deleted file is taken out of the last count at once,
  because the helper counts again only after what it is writing.
- **One file can be reviewed alone.** A file's row under "Review one file" in Review, or Review this file in its
  ⋯ menu in Files, starts a review of all its pages: its due questions first, then new ones, in the
  same rounds of six. It is the Map's quiz with every page of the file as its range, so grading and
  the gaps are the same. The end says whether the file has more due or text without questions, and
  then offers another round on it. A row with nothing to ask today is plain text; the others carry a
  chevron. Asked from the ⋯ menu, a file with nothing to ask says so by name.
- **Spare passages.** The session keeps a few spare passages, in case a chosen one cannot make a
  question. A passage with nothing worth asking is not sent to Claude again until the app restarts. A
  passage for which Claude's replies could not be used stays available, but goes to the back: it is
  tried again once the passages not tried yet are used up.
- **A review with no question says whether to try again.** While the class still has passages to ask
  about, the window offers Try again. It does not once Claude has found nothing worth asking in all
  of them.
- **Busy is not declined.** If Claude is still busy after one retry, writing stops, the window shows
  Claude's reason, and the passage stays available for the next try.
- **Strict reply formats.** The model must reply in the fixed shape (a verdict and a quote, or a
  question and an answer). A reply in the wrong shape gets one retry (two attempts in all), then is refused, so a broken reply
  never reaches the person as a question. A passage with nothing worth asking is a proper reply and
  is not retried. Passages keep the lines of their page, so an answer or a quote that Claude copied
  over two of those lines is read whole, as long as it is word for word in the passage.
- **Formulas are for the question only.** The question may hold a formula in LaTeX, which the window
  draws. It is copied as the passage has it, and a garbled one is not asked about. The answer line stays
  word for word as the page has it. The question's length, and whether it holds its whole answer, are
  judged on the formula read as text. (`src/gct/review/write.py`)
- **Short references.** A question's reference passage is capped at 45 words.
- **One question per passage.** Add to Review looks for the passage's saved question first, so
  one already in Review costs no call to Claude. A page without words, which an answer can cite by its
  picture, is refused with the reason, also without a call. The window's button takes the first cited page
  that has words.
- **Map headings are kept only when they are real.** Short or generic titles are weak and are not
  used as links, and "(cont.)" suffixes are stripped, so one topic is not split across two headings.
- **Only checked answers count as progress.** The map's pages cited and answers per topic, and the
  class list's pages cited, read citations only from fully or partly answered replies. An answer
  whose sources could not be checked keeps its citations in the library, but its pages do not count.
  When you move a chat, a citation that still points to a passage in the original class gives
  no credit to a file with the same name in the new class. Home and Map count a page once
  per document, even when two files share a name. The class list reads citations for all classes
  together and checks them against the file covers. When an older citation has lost its passage,
  Home counts the filename and page once if the page exists and no known document has already
  earned credit for it. Map credits a topic only when exactly one file of that name has the page.
- **Review is scoped to one class.** Its passages and questions never come from another class.
  A chat moved from another class still opens its own sources, but their pages cannot be added to
  this class's review.

## Code files

- `src/gct/review/session.py`: starts a review, adds questions, records answers, and picks passages.
- `src/gct/review/write.py`: writes a review question from a passage.
- `src/gct/review/check.py`: judges a typed answer against its passage.
- `src/gct/review/schedule.py`: the review gaps and the daily goal.
- `src/gct/library/course_map.py`: builds the course map from headings and passages.
- Tests: `tests/gct/review/test_review.py`, `tests/gct/review/test_helper_review.py`,
  `tests/gct/library/test_library_course_map.py`, `tests/gct/eval/test_review_eval.py`.
