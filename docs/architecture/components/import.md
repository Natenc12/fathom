# Component: import

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

Turns a PDF or PowerPoint file into passages the search can find and the Grounder can cite. It
reads each page or slide, cuts a PDF page into passages of a few hundred words and a slide into its
own text and its speaker notes, notes where each one came from, saves them to the library, and draws
pictures of pages and slides for the window.

## How it connects

- The helper's import operation calls the importer with the class and the file.
- The importer checks the file, parses it, splits it into passages, and saves them through the
  library's store. It then prepares the passages for meaning search.
- The window receives progress events while a file is read, and then how much of it is ready: the
  first half is its pictures, the second half its passages prepared for meaning search, with
  any that an earlier file still had waiting.
- A file that cannot be read is refused with a plain reason, and nothing from it is saved.

## Key decisions and why

- **Every passage knows its file and page.** Each passage sits within one page or slide. This
  is the citation's source, so a passage that spans two pages is never made.
- **PDF passages are a few hundred words, with a short overlap.** A PDF page is cut into
  250-word passages that overlap by 40. The size is a starting value. The chunking strategy is tuned
  against the eval, not guessed, because it is the largest quality lever in retrieval.
- **A passage keeps the lines of its page.** Claude reads a passage with the page's line breaks and
  the spaces or tabs at the start of its lines, so code arrives the way the page shows it. Blank
  lines are left out, so that in what Claude is sent a blank line only ever separates one source from
  the next. Spaces inside a line are single, and a space of another kind in an indent becomes a plain
  one. Where the words are cut does not depend on the lines, and a passage's id is made from its words
  on one line, so both are what they were before passages kept their lines. Two kinds of file still
  lose something. A PDF that places its code by position, instead of with spaces or tabs, gives the
  lines, but its indents are missing or cannot be trusted. In a slide's own text a soft line break
  (Shift+Enter) is read as a space, so code typed that way still reaches Claude as one line, and an
  indent made with the slide's list level is lost.
- **A slide's own text is one whole passage; its speaker notes are another.** This is vision line 4:
  a slide's picture carries no mark, so the cited text must be the whole slide, however long. The
  reader stores a slide's notes after its own text under a
  `Speaker notes:` heading, and one function splits the stored text at that heading. A slide's own
  lines are never blank, so the notes begin at the first blank line followed by the heading; the one
  stored text this misreads is a slide without notes whose first line is the heading itself, which
  reads as notes. The notes passage keeps the heading as its first words, so the model reads it as
  notes, and it is marked as notes in the library. A slide with only notes has only the notes
  passage. In a passage's id, the slide's own text takes position 0 and its notes position 1, so a
  slide of 250 words or fewer without notes keeps the id it had when slides were cut every 250
  words.
- **A slide's words are read and drawn as the slide shows them.** PowerPoint saves a shape that holds
  an equation or ink as several versions in one wrapper, which python-pptx skips. The reader and the
  slide's picture use the first version that holds a shape python-pptx can open, never two, so its
  words appear once. A newer chart opens but cannot be read, so it is drawn as the grey "Diagram" box,
  even when PowerPoint kept a picture of it. A chart in 3D, a pie of pie, a stock chart and a surface
  are read like the flat kind, a value that is no number is left blank, and a damaged series is left
  out. Ink itself is left out, because python-pptx fails on it.
  An equation is read as one line, `Q = −KA(dh/dl)`, and drawn as that line. Brackets are added wherever
  the line could be read another way: a fraction, a stack of lines and a matrix go without them only
  when alone on their line, and cases that open with a brace get one that closes them, `{1; 2}+1`. An
  equation with a part Fathom does not know becomes `[equation]`, whole, in both the text and the
  picture, so a formula is never half read. So does one nested over 100 elements deep, and every
  equation after the first 50,000 elements of equations on a slide. The line that says a deck was
  added names the slides where that happened, or says how many when there are more than five. A drawn
  shape whose file does not say what form it has (rectangle, oval and so on: no `prstGeom` or
  `custGeom`) is only its words: no fill or line is drawn. A line break inside a paragraph is a space,
  and a slide number adds nothing.
- **Arabic and Hebrew on a slide are drawn from right to left.** Pillow cannot be counted on to do it on
  a Mac, so Fathom joins the Arabic letters and puts each line in drawing order itself. A paragraph runs
  from the right when it, its shape, the slide master's title or body style or, for a text box, the
  deck's default style says so (`rtl="1"`): its full stop then stands on the left and its bullet on the
  right. As in LibreOffice, it still stands at the left of its box unless its alignment says otherwise,
  and a justified one stands at the right. A joined letter that the font lacks is drawn plain.
- **A raised or lowered character stays raised or lowered in the text.** Otherwise 10²³ reads as 1023.
  Where every character has a raised or lowered form in Unicode it is written with those (`10²³`,
  `CO₂`), and otherwise as `^(1,2)` or `_(d)`. `1st` and marks such as ® stay plain. On a slide
  PowerPoint says what is raised, and the slide's picture draws it so. A PDF does not say, so the reader
  looks at where the words are drawn, and changes a number of up to three digits, with or without a
  sign, only where the page leaves no doubt: it is clearly smaller, starts where its base ends, sits
  clearly above or below the line, and nothing stands over it, under it or after it at its height.
  A number beside a root sign, or beside a line drawn over what follows, stays plain. This is a step
  of its own after the file is read, in the same separate process, with small limits (5 seconds of
  work and 0.05 for each page, at most 60, four times that in all, and 512 MB). When it runs over them or stops,
  the pages it finished keep their marks and the rest keep the text as it was read. A page of over 10,000 separately placed pieces of
  text is not looked at. Fractions, longer exponents, letters, answers typed into a form and the unseen
  text layer of a scan keep the text as it was. A
  form drawn inside the page is not looked at, unless it is the whole page. Search folds these forms, so
  `CO2` finds `CO₂`, `10^23` finds `10²³`, and a word is found with a note mark behind it. Files added
  earlier keep the text they were read with until they are deleted and added again.
- **An Arabic or Hebrew PDF page is read by where its letters stand.** A PDF holds such a page as
  letters placed from left to right, often without its spaces. pypdf reads every page first. When
  more than half of a page's letters are Arabic or Hebrew, a second step in the same separate process
  asks PDFium for the letters with their places, puts them in lines, and writes each line in the order
  it is read: numbers, words and formulas in Latin letters keep their own order inside it, and brackets,
  full stops and minus signs go where the reader meets them. Where the places alone do not settle which
  way a run of numbers goes, the order that pypdf gave is kept.
- **Some of those pages keep pypdf's text exactly as it was, faults included.** The new text is used for
  the whole page or not at all. The old text stays when:
  - four fifths of the pairs of neighbouring words were already right in it;
  - a formula in it (a stretch without Arabic or Hebrew letters that holds a digit, at least two numbers or
    names, and a sign such as `+`, `=`, `<` or `√`) is not in the new text, or the new text holds a number
    of two or more digits that the old one does not. Pages with stacked fractions mostly fall here;
  - the page has over 50,000 letters or 1,000 on one line, or PDFium cannot read it or gives less than
    three quarters of it, or gives other words, as it can in a damaged file;
  - some page of the file could not be read, or only in part;
  - reading it again takes over 2 seconds of work or ends the process. After three such pages, or after a
    minute and a quarter of a second for each page, ten minutes at most, the pages left keep their old
    text too. The file is always added.
- **A cited passage on such a page is found in three ways.** It is looked for in the reading order, then in
  the order PDFium gives the letters, and last by its words in any order, at the place nearest to the
  passage's own. So most passages are marked on the pages that kept their old text, and in files added
  before this step. A file that names its own letters wrongly still reads wrongly.
- **What was typed into a PDF form is part of the page.** Text boxes and chosen options are drawn in the
  page's picture. Their words are read after the question they stand beside or below, each on a line of
  its own. On a turned page, on one with over 500 filled boxes, or when the page's words cannot be
  placed, they come after its text. A cited answer is marked by its whole box, unless the page has over
  2,000. Ticks are drawn and add no words. Passwords, hidden boxes and boxes
  with no room on the page add no words either, and typed words past 50,000 letters on one page are
  left out. Typed words
  do not make a scan readable: whether a page is a scan is decided by its printed words alone.
- **Failed imports are refused with a plain reason.** An unreadable file, a file with
  the wrong ending, or one over the size limits is refused with a reason. A disk-full error or a
  temporary failure is refused with a message to try again; nothing retries it automatically.
- **A file that is partly scans says so.** A page or slide without text is skipped, so nothing on it can
  be found by a search. A question that names the page by its number shows Claude its picture instead
  (see the [grounder page](grounder.md)). When a quarter or more of a file's pages hold a picture and no
  text, the file is still added, and the message says how many of its pages search cannot find, and that
  such a page can be asked about by its number. Handwriting (ink), a shape
  filled with a picture, and a chart or embedded object whose words cannot be read, count as pictures on
  a slide; blank pages, other drawn shapes and empty tables are not counted. A PDF page also counts when
  a picture covers at least half of it and its only words are its page number, the name of a
  scanner's app ("Scanned with …") or a few short lines, 60 letters at most, that stand on four fifths
  of the file's pages with text, three at least. The file is refused as a scan only when no page has
  more than the first two. A page number may
  start anywhere if it goes up by one from page to page; numbers from 1,000 that do so may be years, so
  they lead to the message, not to a refusal. Once the import ends, the
  window shows the message above the class's files, or under the refusal the files were added from,
  until the file is deleted, more files are added or the app closes.
- **A PDF page that cannot be read costs only itself.** The other pages are added under their own
  numbers. The message names each broken page, or counts them when there are more than five, apart from
  any scans. pypdf often gives a damaged page back as an empty one, so the import checks for itself that
  the page's content is there, can be unpacked and does not break off inside a string or an instruction; a
  blank page passes, and so does a page that is only written carelessly. A page the file lists but no
  longer holds, as after a download with a hole in it, is counted and named the same way, up to the 2,000
  pages a file may have. Where such a hole makes pypdf read the next piece of the file in place of the
  lost one, the import leaves it out, so a lost page does not get the next page's words. A hole that
  starts inside one page and ends inside the next can still join the two. When some words of a damaged
  page were read they are kept, and the message says that the page could be read only in part. Nothing
  about it is stored: opened later, such a page says that no text was found and that it may be a scan, a
  picture or damaged. A file with no page to read is refused, and so is one that passes a limit. pypdf
  also reports some plain damage, such as a broken font table, as a passed limit; that costs only its
  page, as does a page packed in a way this copy of pypdf cannot unpack.
- **A page's picture is of the page its words came from.** pypdf reads the words and PDFium draws, and in a
  damaged file the two can put the pages in another order. So when a PDF page with words is drawn, the
  drawing process compares the words PDFium finds on it with the stored ones. When under 70% are shared it
  asks the helper for the stored words of the whole file and compares every page. The order counts as wrong
  only when at least two pages, and at least half of those whose words are not in their place, stand on
  another page whose own words are not there either. Then each page is drawn from the one PDFium page whose
  words match it best. A page whose words are on none, or on several equally, has no picture, and neither
  has a page without words. In every other case each page is drawn as PDFium numbers it, so a font that the
  two read differently costs no picture. A comparison that stops the drawing process or takes over 20
  seconds of work is given up for that file, and blamed on no page. The file and its stored text are never
  changed. Five gaps are left: a page without words that is drawn before a page out of place is met, a file
  with a single page out of place, a file where PDFium finds fewer than half of the pages out of place, a
  file whose page numbers PDFium changes while its pages are loaded, which may then still get another
  page's picture, and pictures drawn before this step, which stay until the file is deleted and added
  again.
- **Input has a ceiling.** Size and page limits guard against pathological input. They are not a cost
  cap: the ceiling refuses oversize input before the work is done. The file's size is checked before
  it is read, and its number of pages or slides as soon as the first one has been read. The exact
  numbers have been revised since the first design; the principle stands.
  A page or slide of over 4 million characters, or a file of over 30 million, is refused while it is
  read. A small file can unpack to far more text than its size says, and saving a text cannot be
  stopped part way. A dense textbook of 2,000 pages holds about 10 million.
- **Drawing a slide has a ceiling too.** A slide picture is at most 1,000 pixels wide and 2,000 high,
  and only the part of an image that lies on the slide is resized. An image file with over 100 million
  pixels is drawn as the grey "Picture" box, unless it is a JPEG under about 179 million, which can be
  opened at a smaller size; so is any image that is not a BMP, GIF, JPEG, PNG, TIFF or WebP file. A shape or group more than
  20 times the slide's longer side is left out.
- **PDF repair is limited to opening and counting pages.** To read a PDF with a damaged index,
  pypdf may need to scan the whole file. During that step the declared stream limit can grow
  to the size of the open file. Page extraction and progress callbacks use the usual limits
  again. The 16 MB stream limit also covers ASCII85 decoding.
- **A file is never read again by itself.** It keeps the words and page numbers it was added with. When it
  is added again and is now read with other words or page numbers, the message says that it is read
  differently now, that deleting it and adding it again gives the new reading, and that its Review
  questions and some old answers' sources are lost by it. A file that would now be refused gets no such
  advice, and differences in spacing alone are not mentioned. The file is known by its contents, so it is
  read only to compare it and never saved again. When that reading is stopped, fails or takes over
  20 seconds, the message only says that the file is already in the class.
- **Slow parsing never runs on the window's path.** Parsing runs outside the window and outside the
  helper, so the window stays responsive and the helper can answer other requests.
- **A file is opened once to draw it.** Pictures are drawn and saved twelve pages at a time. The drawing
  process keeps the file open between those steps. It lets the file go when another comes, when the
  process holds over 512 MB, or when it ends. A few pictures are packed side by side while the next page
  is drawn. If the process then stops with several pages begun, none is blamed: they are drawn again one
  at a time, which shows the page at fault.
- **Pages are drawn in a process of their own.** Drawing runs other people's code on other people's
  files, so one page can crash it, never end or ask for all the Mac's memory. The helper sends the file
  to a small Python process and gets pictures back; that process ends itself when a page takes over 20
  seconds of work or two minutes in all, or when it holds over 3 GB. The page it was on is recorded as
  one without a picture, so no later start tries it again, and the rest are drawn by a new process.
  Finished pictures are saved every few seconds, so slow pages are not drawn from the beginning again
  after quitting. After three such pages the file is left without its remaining pictures. The process
  gets none of the helper's settings, answers in plain data, ends after 20 seconds without work, and
  ends when the helper does.
- **Files are read in a process of their own too.** A second small process, with the same rules, reads
  the words of a file and counts its pages that hold only a picture. It ends itself when one page takes
  over 60 seconds of work or four minutes in all, or when it holds over 3 GB, and the file is refused
  with a reason. The helper asks several times a second whether to stop, so Stop works while one page is
  being read. Reading and drawing have separate processes, so neither waits for the other. The limits are
  for one page. There is none for reading or drawing a whole file, on purpose: a dense book of 2,000 pages
  is read and drawn in a minute or two, but one full of heavy drawings may take much longer on a slow Mac
  and is still worth adding. The page count and the percent show that it goes on, and Stop ends it at
  once. Only two smaller steps have a limit for the whole file, marking raised numbers and counting the
  pages that hold only a picture, and the file is still added when one of them passes it.
- **The parser reads the bytes the library will save.** The importer reads the original once into
  memory. Parsing needs no second file under the student's filename. For PowerPoint, a temporary
  file without a name still holds the checked parts of the deck while they are read.
- **Stopping an import removes a file saved after the stop request.** The importer checks for a
  stop between steps while preparing passages for search, and several times a second while pages are
  read or drawn, so one slow page does not hold the stop up.
  A file that cannot be removed at that moment, as when the disk is full, is still in the class, so
  it is reported as added. The same goes for a file of scans found out only after it was saved; its
  message then says that answers can use none of its pages.
- **A file's ending decides its reader.** A name with neither `.pdf` nor `.pptx` is refused, with a
  message asking the person to fix the name.
- **A new file never takes a name its class already has.** The course map and other parts of the
  window find a file by its name, so a different file with a taken name, whatever its capitals or
  the way its accents are stored, is saved with the next free number: `Lecture 5 (2).pdf`, then
  `(3)`. The window gives the new name, read from the helper's own message, beside how many files
  were added, or what it is called in the offer to delete the file that already had its name
  ([window](window.md)). The same file added again is recognised by its contents and adds nothing. A class that
  already holds two files of one name keeps both names until one is renamed.

## Code files

- `src/gct/library/importer.py`: the import pipeline and its refusals.
- `src/gct/ingest/parse.py`: reads PDF and PowerPoint files, with their size limits, and splits a
  slide's stored text at its notes heading.
- `src/gct/ingest/pdf_text.py`: finds which of a PDF page's numbers are raised or lowered.
- `src/gct/ingest/equations.py`: reads a PowerPoint equation as one line.
- `src/gct/ingest/right_to_left.py`: puts the letters of an Arabic or Hebrew PDF page in reading order.
- `src/gct/ingest/scripts.py`: how a raised or lowered character is written.
- `src/gct/ingest/chunk.py`: cuts a PDF page into passages, with the word counts, and a slide into
  its own text and its notes.
- `src/gct/ingest/pictures.py`: draws pages and slides as images, and counts those that hold a picture.
- `src/gct/ingest/own_page.py`: finds the PDFium page that holds the words read for a page.
- `src/gct/ingest/drawing_order.py`: the order and the joined forms in which the picture of a slide shows
  Arabic and Hebrew letters.
- `src/gct/ingest/apart.py`: the processes that read and draw, their limits, and how the helper talks
  to them.
- `src/gct/library/pictures.py`: the picture step for the library.
- Tests: `tests/gct/ingest/test_chunk.py`, `tests/gct/ingest/test_parse.py`,
  `tests/gct/ingest/test_pdf_text.py`, `tests/gct/ingest/test_right_to_left.py`,
  `tests/gct/ingest/test_equations.py`, `tests/gct/ingest/test_drawing_order.py`,
  `tests/gct/ingest/test_own_page.py`, `tests/gct/ingest/test_pure.py`, `tests/gct/library/test_library_import.py`,
  `tests/gct/library/test_library_pictures.py`, `tests/gct/library/test_library_drawing_stops.py`,
  `tests/gct/library/test_library_reading_stops.py`, `tests/gct/library/test_library_slides.py`.
