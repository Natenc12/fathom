# Component: window

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

The window is the screen the person uses. It shows the classes, the imported files, the Ask box,
the answers with their citations, Guide me, review questions, the course map and the voice button.
It holds no course data and makes no decisions about answers: it asks the bridge for what
it needs and draws what comes back.

## How it connects

- It calls only the `tutor` object that the bridge puts on the page. Every call returns a promise,
  except adding a listener and reading the paths of dropped files. The type of that object is
  written out in the renderer, so a call that the bridge does not provide fails at build time.
- It receives events from the bridge: import progress, the stage of an answer, a menu command, what
  the voice listener reports, and a notice that the helper stopped.
- Its modules are plain TypeScript, loaded as separate files from the app's own origin. There is no
  bundler step and no code loaded from the network. The library that draws formulas, Temml, is served
  the same way from its own package.
- Answers are not drawn until the bridge returns a state. A Grounded answer, a Partial one and an
  Integrity-flagged one each get their own look, and a Refusal is drawn calmly, never as an error.
  A practice problem comes back as Made up and is drawn as its own practice card, with no heading
  above it.

## Key decisions and why

- **A strict page policy.** The page allows scripts only from its own origin, styles from there or
  written inline, and images only as inline data. Nothing on the page can load a remote script, style
  or image. (`desktop/renderer/index.html`)
- **Each answer state looks different.** A checked answer and an unchecked one must never look alike,
  and a refusal is not an error. The window is where a person would notice a mix-up, so that is where
  it is pinned. (Decisions 0012 and 0015, and the requirements page.) The owner chose how a refusal
  looks: no box, a short red "Not answered" line, a plain sentence that the files do not cover the
  question, and an "Add files that cover it" button. How the adding goes shows under it, in that chat only. The sentence names the picked files when the
  question was limited to them, and adds that nothing in them matched when search found nothing. A
  Worked example or Practice problem can be refused on a topic the files do explain, so there, when
  search did find pages, the sentence says Fathom found no solved problem on it, and an "Answer now"
  button asks the same question as a plain one, on the same files. Once the picked files are
  deleted that button is off, and the sentence no longer points to it. It does not say
  there is none, because a request reads only the best matching pages. A refusal keeps its words and
  buttons when its chat is opened again, until a file is added after the question, the chat is
  moved to another class or Fathom is quit. From then on the sentence names the files it searched, not
  the class's. The window remembers the mode of each question and each move only until then, and the
  library saves neither. So after a quit a refusal, a plain question's too, says only what is true
  either way: that Fathom did not find what was asked for in the files it searched. The same holds
  once a move is undone, if something was asked in the other class meanwhile.
  "Add files that cover it" opens the Files screen's file picker and shows the import under that refusal, so the person
  stays in their chat. "Ask again" stands before it, and after "Answer now", where the files searched may not be the files of
  the class now: once a file was added after the question, in a chat moved from another class,
  and in any chat from before Fathom was last quit. Otherwise it is not there, since the same files would be searched. It asks the question as it was understood, at the
  end of the chat, in the mode the message box shows. It searches what the message box
  shows, unless that leaves out every file added since. Then a question that searched the whole class
  searches the whole class again, and the picked files are taken off; one limited to picked files
  takes the added files along, if the box still has the ones the refusal names that are left in the
  class. When the question was limited to picked files, "Ask all 36 files" stands there too, with the
  class's own number. It asks the same question of the whole class, in the mode it was asked in, and
  takes the picked files off that chat. The box of a partly answered reply and a guide that the picked
  files did not cover have it as well. It is offered only while the class has a file that was not
  searched. A renamed file counts as searched. In a chat opened again, a name the class does not have may
  be a renamed file, so it is offered only if more files are left than such names. It reads "Ask your other file" when that is the only file left. In a
  chat opened again it stands instead of "Ask again", unless a file was added since. Red marks that nothing was answered; the words and the button keep it calm and
  unlike the Failed state.
  The owner chose how a partly answered reply looks: no amber heading or bar, and a short dark-yellow
  "Partly answered" line after the sources line. It opens a pale-yellow box listing what the files do
  not cover, and starts closed. Where a refusal would name the files it searched and offer "Ask
  again", the box and the copied text name them too, and the box has the same button. An answer whose citations could not be checked is not shown, as the
  vision says: a grey "Not checked" line, a plain sentence that it could not be checked against the
  files, and an "Ask again" button that sends the same question again in the same chat, in the mode
  the message box shows. Its text, sources and the reasons it failed are not drawn, so it still looks
  unlike a checked or a partly answered reply.
- **Home takes page counts from the library.** Saving a checked answer with citations or
  moving or deleting a chat can change which pages count. If Home is visible it refreshes
  the class list at once. Otherwise it waits until Home opens, so several answers need only
  one read. Each request has a number so a late list cannot replace a newer one.
- **Citations must render inline.** Citations are the trust surface, so they are drawn beside the text
  they support. A non-visual check cannot prove this, so the live run is the check.
- **Speaker notes say so wherever they are cited.** A slide's notes are not on the slide, so a
  source that is speaker notes reads "slide N · speaker notes" in the sources list, in the copied
  answer and in the source reader's header. The reader puts a "Speaker notes" label above the quote,
  calls the picture "The slide these notes belong to" and says its picture carries no mark because
  notes are not on the slide. Slide text keeps "A slide is one passage", and a passage from before
  the library update, which the helper names no part, reads as it did (vision line 4, ruling 5).
- **A cited page without words says where the answer came from.** Claude can be shown the picture of
  a page that has no words. The reader then has nothing to quote, so in the quote's place stands
  "This slide has no text of its own, so the answer was read from its picture." There is no Copy
  quote and no line about a missing mark.
- **A slide waiting to be drawn again is asked for again.** The window keeps each source it has
  fetched, so that source opens at once the next time. While a library update still has slides to
  draw again, the helper marks such a slide's picture `earlier`. The window shows it, and asks for
  the source again when it is next opened, so the new picture shows once it is drawn. If that asking
  meets trouble, the slide on screen stays. Once its deck is finished no slide is marked, so one that
  could not be drawn again is not asked for any more.
- **The cited words keep their lines.** Beside an answer a slide's title and points each have a line
  of their own. On a page a short title, a new paragraph and a list item with its mark do too, where
  they can be told from the lines that were only wrapped, which are joined.
  Copy quote still gives one line. (`quoteParts` in `desktop/renderer/prose.ts`)
- **An older answer's sources come without their pictures.** Opening a chat fetches every cited
  source ahead, so its words show on hover. Only the twelve newest answers with sources bring page
  pictures too. Any other picture is fetched when its source is opened: the quote shows
  at once, with a waiting line in the picture's place. A long chat would otherwise
  hold hundreds of pictures nobody looks at. Sources that arrive are drawn together, and the wait
  before the next drawing grows with the time the last one took, up to two seconds.
- **A file can be read by page number.** The file and source readers share one page box, "Page 60 of
  80": a number past either end opens the nearest page, and anything else gives way to the page on
  show. While the cursor is in the panel and not in a text field, the left and right arrows and Page
  Up and Page Down turn pages, and Home and End go to the ends. A held key
  waits for each page to show. In the file reader one page is fetched at a time, and quick presses go
  straight to the page they add up to. In the source reader each press asks for its page at once, so
  a page still to be drawn holds up no other.
  Previous and Next are off only at the ends of the file, not while a page loads. A click on the
  page puts the cursor there, and so does a page arrow that goes off under it, not on the other
  arrow, where one more Return would turn back. From there the page keys turn pages and Down and Space scroll.
  The page box and the arrows stand in the header of both readers, so they stay under the pointer
  while pages turn, and the header names the page that is shown. A turned page starts at its top,
  with its words under its picture. In the source reader the cited quote goes with the cited page.
  Pressing a source's number again, or Show the page in Review, goes back to both, and the page box
  follows. A number being typed stays until the cursor leaves the box.
  A file opened again from Files is on the page it was left at, until Fathom quits. Its page shows
  the picture above the text. The helper sends the picture along only when it is already drawn, so
  the text never waits for a drawing. A page opened before that shows its text alone, and its picture
  the next time it is opened or turned to.
- **A control says what it is by name alone.** The mode button is "Mode: Guide me", the message box
  is "Your try" while a guide's step waits for one, a topic on the Map says whether it was asked
  about, and Where this sits says that it goes to the Map. Opening a source or a file puts the
  cursor on its close button, which a screen reader describes with the file's name and page. It stays
  there when the page comes. A page's
  picture is called by its page and file. (`desktop/renderer/view.ts`)
- **Pacing is the window's job.** Timed pauses between streamed stages, so a fast answer does not
  flash past. (`desktop/renderer/pacing.ts`)
- **The waiting line says what is known.** It names the stage, and while an answer is written it says what
  Claude is doing as soon as Claude shows it: thinking, writing, busy, out of reach, or asked again after a problem. When ten seconds
  bring no sign it says it is waiting for Claude. (`waitingLine` in `desktop/renderer/workspace.ts`)
- **The message box stands out from the chat.** It is one box in Answer now, Guide me and Worked
  example: pure white on the off-white page, or the card colour in dark, with an outline and a soft
  shadow of its own. Both deepen under the pointer, and the outline stays as strong while you type.
  In Guide me you can type your try in it too, and it speaks of picking only while there are choices
  to pick. If that step fails, the try is back in the box, or in
  the card's own field when the box holds new words or another chat or class is open. The separate fields for your own answers, in Guide
  me, a worked example and Review, are not this box. The names of the picked files scroll inside the
  box after three and a half rows, so in the smallest window the typing line and Send stay on screen
  and the top bar stays free however many are picked. In a window under 620px high, as when zoomed in,
  they stand in one row that scrolls sideways, so the answer keeps its lines. Where the box still has no room to grow downward,
  as when zoomed in, it grows upward over the class's name, so Send stays in the window or can be scrolled to.
  (`desktop/renderer/style.css`)
- **An earlier Guide me step has its number, not a tick.** Under it stands what the student tried, or that a hint was
  asked for. The window is not told whether a try was right: only the next step's hint says so, in words.
  (`desktop/renderer/view.ts`)
- **A Guide me step that cannot be checked does not end the guide.** The step is not shown. The card
  says so in one line, without the reasons, and stays on the step before it, where the student can
  try again, ask for a hint or, once they have tried, have it explained. A first step that cannot be
  checked leaves no step to go back to, so the guide ends, and Ask again starts it again.
  (`desktop/renderer/workspace.ts`)
- **A guide the files do not cover offers the ways on of a refusal.** "Add files that cover it" shows
  the import on the guide's card. Once a file was added after the last step was asked for, the card
  names the files searched and has "Ask again", which starts the guide again on the files an ordinary
  refusal's Ask again would search. "Answer now" is there only when a step was shown before the guide
  ended, since the files hold something then, and not when the guide's answer is already above it. It
  searches the files the guide was on. Stop guiding takes the card away. An import still running stays on
  the card when the guide is asked again. The line that files were added stays with the guide that ended.
  (`desktop/renderer/workspace.ts`, `desktop/renderer/view.ts`)
- **A guide stays with its chat.** It is kept in the window, with its steps, tries and picked files,
  until Stop guiding or until the explanation from Explain it to me has arrived. While that is written the
  guide is out of sight and the words typed in it are in the message box. If it fails or is stopped, the
  guide is back in its chat at its last step, with its tries and those words, and says why. There is no
  card for the question beside it. A refusal, or an explanation that could not be checked, explains nothing: it is shown in
  the chat, and the guide goes on under it. When a next question waits in that chat, it goes ahead as it
  says it will and the guide ends, also after Stop. If the explanation fails, the waiting question is not sent: the
  guide is back and the question is in the message box again when the guide is over. A quit while it is written brings the guide back too. After Fathom is quit or crashes it is put aside in its chat
  with its row, at the last step that had come, and does not open by itself. A try sent for a step still being written
  is back in its box. A guide whose first step had not come is not kept: its question is, like any
  question Fathom was closed on. One that ended is not kept. How it is saved is on the
  [bridge](bridge.md) page. Another chat, a new chat, another
  class or Home puts it aside, also while its next step is being written. That step goes to its own
  guide with anything said about it, and one that fails or cannot be checked is told in the usual
  notice. A guide that comes back on screen shows its last step. While the guide is under way, the chat's
  row in the class list then says "Guide me", unless it says "Not answered" or "New", and a guide started in a new chat has a row with its question above the saved chats.
  Search lists every guide put aside, so the way back is there with the sidebar hidden too. A guide
  that ended because the files do not cover it has no "Guide me" on its row and is not in Search. Its
  card, with its ways on, is still there after a look at another class or Home, and goes when another
  chat or a new chat is opened in its class. Each chat has at most one
  guide. While it is under way, Ask again, Answer now under a refusal and Guide me through this
  in that chat only say to stop it first. In that chat the mode in the message box shows Guide me and is locked, because what is typed
  is a try at the step. Its menu says so and has Stop guiding. After the guide the mode is the one
  chosen before it, or since then in another chat of the class, except that Explain it to me turns Guide me into
  Answer now. The locked button hides that mode, so it is not used: Explain it to me, and a question
  from search or the Map, get a plain answer. A question from search, Ask about it on the Map and Guide me on another topic open a new
  chat instead, and Guide me on the same topic goes back to its guide. Explain it to me
  searches the files the guide was on, less any deleted since. A guide follows a moved chat
  and a renamed class. It goes with a deleted one, once Undo can no longer bring it back.
  (`desktop/renderer/workspace.ts`, `desktop/renderer/view.ts`)
- **Clicking the chat already open keeps what is only in the window.** An answer that could not be
  saved and the steps of Guide me are not in the library, so a chat that holds one is shown as it is,
  also when it is clicked from Home, another class or another page. Any other chat is loaded again. (`desktop/renderer/workspace.ts`)
- **Picked files belong to one chat, the one they were picked in.** The files named in the box are the
  ones Return and the buttons on that chat's answers search. They stay until their × is pressed. The
  chat that is not made yet has its own too: New chat leads back to them until its first question is
  asked. Then they go with that question's chat, also when it fails, and the next new chat searches all
  files. If that question is taken off again, they are back on the new chat. "Ask all" takes them off.
  "Ask again" on a refusal after files were added may add those files or take the picks off, as told
  above, in that chat only. Stop puts a question back in the box with the files it was sent with. They
  follow a renamed class. One that is deleted, also while files are added to its class, leaves the box at once,
  and Undo brings it back. A chat moved to another class loses them, because the files stay behind, and
  the notice says so. Undoing the move or the delete of a chat brings them back.
  Words not sent yet show in every chat of the class; the picks do not go with them. The words of a
  question that waits for another chat are the exception: the box shows that question's files with them,
  without a ×, until it has gone. A quit keeps the words with the files the box names, and both come back,
  on the new chat the class opens on if nothing else was left. A question or practice problem Fathom was closed on besides them is
  then on a card in its own chat, with its own files and none of those. Words without files, or
  with the same files as that question, come back in that chat, below its card.
  Picks without words are not kept, but a guide keeps the files it is on.
  A question asked from Search, or asked or guided from the Map, searches all files and leaves the picks
  alone. Search's row says "about all files" when the open chat has some. If such a question is stopped
  while the box names other files, it goes on a card.
  A question limited to picked files says so in a small line under it, "Asked only about" and their
  names, also in a chat opened again: the library keeps the names with the answer.
  (`desktop/renderer/workspace.ts`)
- **The list of files to pick can be searched.** "Ask about specific files" has a "Find a file" field on
  top once the class has more than six files, and the cursor starts in it. With fewer, the field comes
  when a letter is typed. It matches as Search does (`rank` in `desktop/renderer/palette.ts`), the best
  match first, and Return ticks that one and selects the words, so the next name can be typed at once.
  The arrows go from the field to the files and back, and Space ticks the file the cursor is on. A
  letter typed there starts a new search instead. Ticked files that do not match stand under the
  matches as "Picked". Escape clears the words first and then closes the list. A long list keeps its
  height, so the field stays put. How many files match is said once the typing pauses.
  (`desktop/renderer/view.ts`, `desktop/renderer/mount.ts`)
- **Only a citation becomes a source button.** The helper numbers an answer's citations, so `[S1]`
  reaches the window as `[1]`, which looks the same as an index the answer wrote, such as
  `scores[1]`. So the helper also sends `plain_brackets`: the places, counted from 0 among the
  bracketed numbers in the text, that are the answer's own words. The window leaves those as text.
  The helper works this out from the saved text each time, so chats saved earlier are drawn the
  same way. (`src/gct/library/helper.py`, `desktop/renderer/view.ts`)
- **Code and lists in an answer are drawn, not shown as marks.** Claude puts code between two lines
  of three backticks, and starts the lines of a list with `- `, `* ` or `1. `. The window draws that
  code as a block that keeps its spaces and scrolls sideways inside itself, and those lines as real
  lists with the numbers Claude wrote, so a screen reader is told of both. A divider of spaced
  dashes, `- - -`, stays as written. This covers answers,
  worked examples and practice problems. The words stay as Claude wrote them; only the marks go, with
  the name of the language after the first backticks, such as `python`. Copy still gives the text
  with its marks. Guide me's hints and Review's questions reach the window as one line each, so they
  have no lists or code blocks. (`desktop/renderer/prose.ts`, `desktop/renderer/view.ts`)
- **Formulas are drawn as a textbook prints them.** Claude writes a formula in LaTeX, between `\(` and
  `\)` in a line and between `\[` and `\]` on a line of its own, also when that runs over several
  lines. The window draws it wherever Claude's words show: answers, what is not covered, worked
  examples and practice problems, the words after Check, Guide me's hints, questions and choices, and
  Review's questions. Code, between backticks too, the student's own question and the text of course
  files are never read as formulas. Temml, a library in the app, turns the LaTeX into MathML, which the
  window draws with the Mac's own mathematics font and a screen reader can read, so nothing is loaded
  and the page's policy stays as it is. It is pinned to an exact version, because `formula.ts` calls a
  function Temml keeps for itself, the one that gives its drawing as data instead of a page.
  (`desktop/renderer/latex.ts`, `desktop/renderer/formula.ts`)
- **A formula marked another way is read too.** Claude is told never to use dollar signs, but if it
  does, what stands between them is a formula when it holds a LaTeX command, and money when it does
  not. So is a bare `\begin{align}` with its end. Words after a mark that is never closed are read as
  text, up to the end of the line, when they look like a formula. `\[1\]` and `\[draft\]` stay as
  written. (`desktop/renderer/latex.ts`)
- **A formula can only draw.** Claude's text is not trusted, so the window draws a formula only when it
  knows every command in it by name, and only up to a length and a depth. The names it knows cannot
  bring in a link, a picture, a class or a style, cannot make new commands, cannot reach far outside
  their place, and do not freeze the window when one is written inside another: how deep commands and
  tables may stand inside each other is limited too, and so is the space `\hspace` may ask for. Of what
  the library makes, the window keeps the mathematics elements and sizes it knows; a colour is left out.
  Any other formula shows as text, such as `(n choose k)` for a binomial. A formula drawn once is kept,
  so redrawing the page does not draw it again. Names, notices and what is said to a screen reader use
  the same text, so no backslash is read out. Copy keeps the LaTeX, so a formula pastes as one where
  LaTeX is understood. (`desktop/renderer/formula.ts`, `desktop/renderer/latex.ts`,
  `desktop/renderer/workspace.ts`)
- **A long formula loses no part.** In a line it goes on to a new line after a sign such as `=` or `+`
  or after a comma, inside brackets too. A part that cannot be broken, such as a long fraction, scrolls
  sideways in its own box, as does a formula on a line of its own. One of Guide me's choices is a
  button, where scrolling is awkward, so a long fraction or root there is written in one line that
  wraps, with the brackets that keep its meaning: `√((a + b)/(n − 1))`. A wide matrix or set of cases
  cannot be written that way and still scrolls there. The source buttons and the full stop after a
  formula stay with its end, and source buttons alone under a formula stand beside it. A source number
  that Claude wrote inside a formula is put after it. (`desktop/renderer/pieces.ts`,
  `desktop/renderer/style.css`, `desktop/renderer/view.ts`, `desktop/renderer/prose.ts`)
- **A selection copied by hand gives a formula in words.** The browser would put each sign on a line of
  its own. While the selection is copied, its formulas stand there as text and its source buttons as
  `[1]`, so a source number never reads as part of a formula. A formula of which only a part was
  selected is copied whole. A selection without a formula is copied as ever.
  (`desktop/renderer/page.ts`)
- **The last answer shows its buttons.** Copy, Add to Review, Where this sits and Guide me through this
  are always there under the last answer, with when the question was asked, also while the next question
  is waiting. Under an earlier answer they show when the pointer or the keyboard is on it, in room kept
  for them, so nothing moves.
  (`desktop/renderer/style.css`)
- **Increase contrast makes the edges plain.** With that Mac setting on, the edges of fields, sources,
  file cards and small buttons, and of what is selected, stand out at least 3 to 1 from the page. The
  tracks behind progress stay pale, so the progress on them can still be told apart.
  (`desktop/renderer/style.css`)
- **A mark that may mean something else stays as written.** This holds for backticks that are never
  closed and all the lines after them, up to the next finished block of code, and for "3. of May"
  with no 2 or 4 beside it. It also holds for dashes that may be minus signs, because a dash too
  many is harmless and a lost minus is a wrong answer. Dashes right under a line that ends in a
  colon are a list. Dashes right under a line with an `=` in it never are, so a formula over several
  lines keeps its minus signs. Two or more dashes under a line that starts with a capital, like a
  title, are a list when words follow them. Under any other line that is no finished sentence they
  may be a sum, so they stay unless they are indented under a list item. After a blank line, two or
  more dashes are a list however short they are, unless the line above has an `=` and no words
  follow the dashes. One dash alone in front of a number stays a dash, also after a colon.
  (`desktop/renderer/prose.ts`)
- **Elements that come and go, or move, carry a key.** The page is patched in place, matching
  unkeyed elements by tag and position. An element that appears beside a same-tag sibling, or a
  list whose items move, needs a key in `view.ts`, or it takes over the sibling's element and
  its scroll position. (`desktop/renderer/mount.ts`)
- **Coming back shows the place you left.** A chat, Files, the Map and Review each open where they were
  last scrolled to. For a chat that is a message and how far into it, so it holds when the page is
  wider than before. If an answer came in meanwhile, the chat opens on that answer, once. A chat
  with a guide under way opens on the guide's step, or its card when there is no step to show, instead of the place left. Where this
  sits still opens the Map on its topic, and adding files opens Files at its top. A place follows its
  class through a rename and its chat to another class, and goes when either is deleted. Scrolling
  while a side panel still slides wins over the place left. Places are kept in memory only: a chat opened for the first time since Fathom started shows its last message.
  (`desktop/renderer/mount.ts`)
- **An answer does not take a student from what they read.** Someone within 40px of the chat's end when an answer,
  a failure or a Guide me step arrives is shown it. Someone who scrolled up, or went to an earlier question
  through Search, since sending keeps their place, and a small button over the message box says "Answer ready",
  "Hint ready" or "Not answered". It goes there, with the cursor on the answer when pressed from the
  keyboard, and goes away once the answer is in sight or the next question is sent. A page that only changed
  its size does not count as scrolled. (`desktop/renderer/mount.ts`)
- **Each file can be used as soon as it is in.** After every file that goes in while more are to come, the
  window asks for the class list again, one reading at a time and once more if files went in meanwhile, so
  the file opens, can be picked and is searched from then on. The Map is read again with it while it is on screen: the row with the cursor or under the pointer, or else the top row, stays in place, and so does the topic beside the list. An answer
  keeps which files its class listed when it was asked, so a part it did not cover offers Ask again as soon as another file is in.
  What the helper says about an answer, such as that files were still being added, stands under that answer, also when it came
  while another chat was open, until Fathom is closed. A refusal or a guide that files are being added under changes its
  words and buttons only once they are all in, so Stop adding keeps its place. In a library of 40 classes and 600 files a reading takes
  about 25 ms. (`desktop/renderer/workspace.ts`)
- **Files being added hold up only the class itself.** While they go in, renaming or deleting the class says to
  wait. Its chats and its files can be renamed, deleted and moved meanwhile, as the helper takes those past an
  import. While the class answers a question or checks an answer, all of them say to wait.
  (`desktop/renderer/workspace.ts`)
- **A delete waits for its Undo.** What was deleted leaves the screen at once, and the library is
  asked to delete it seven seconds later. The notice stays while the cursor or the pointer is on it, and
  for seven seconds after both have left. Every delete and chat move has a notice of its own, with its
  own time. They stand one above the other, the newest lowest, and the cursor or the pointer on one
  holds them all. As many show as fit whole, three of one line where there is room.
  The highest says how many are above it, and the pointer or the cursor on one brings those up, whole too. In a
  small window (under 900px wide or 620px high) only the newest shows, with how many are under it, and
  the pointer or the cursor on it brings up the rest, over the message box of a new chat too. Every page and the chat keep room at their end for
  the notices, so all of them can be scrolled clear. That room stays after a notice goes for as long as
  taking it away would move the page. While Search is open the notices are at the foot of the window,
  and its list ends above them. A notice that sends the person back to a question goes when that chat is
  on screen, though a screen reader is left to finish its words, and one that says to wait names the
  class that is busy. A notice without
  a button is said beside the newest Undo on offer, not in its place. Whenever an Undo goes unpressed, its delete
  is sent then, also when the window closes. A class's delete is sent after those waiting inside it.
  Undo of a chat in a class deleted since brings it back with the class. Undo of a move is not offered
  while the chat was moved on or deleted, or the class it came from was deleted; it comes back, with its
  full time, if that is undone. The library gives chat numbers out again, so a notice points to the
  notice of its chat's next move and never looks a chat up by its number. A class's delete waits until
  a chat that Undo moves out of it is out; if the move is refused, the class's Undo has its full time
  again, and if the window closes first, the class is kept. A delete waits while its class is being renamed and is sent under the new
  name. If the rename itself has to wait for other work, the delete is sent first. Adding files to a class first sends a file delete waiting
  in that class. Making a class, or renaming one, first sends the waiting delete of a class with that name, and
  renaming a file that of a file with the new name in the same class, whatever the capitals or the
  way accents are stored, because the library refuses names that read the same. Anything that has Claude write
  from a class's files (an answer, an example, a practice problem, a hint or a review question)
  first sends a file delete waiting in that class, so what it writes uses only the files on screen.
  Add to Review writes from one page, the first with words that the answer cites, so it sends no delete while that
  page's file is on screen. If the delete fails, the file is back on screen with the reason before
  the answer comes. Checking an answer to a question already on screen sends no delete, and while a
  file delete waits in the class under review, the next review question is not written ahead, only
  once the person asks for it. Guide me drops a picked file that has been deleted, and searches the
  whole class when none is left. Deleting something else sends no other delete, and closing the window sends them all.
  (`desktop/renderer/workspace.ts`)
- **A class with no files cannot be asked.** Fathom answers only from a class's own files, so an
  empty class says "Adding files…" while its first files are being added, and otherwise shows what
  to add and an Add files button that opens the same file picker as the + menu's Add files (issue
  #418). It has no message box until a file is in. When the first one is, the box comes while the others are still read, with the
  cursor in it, unless the person is typing elsewhere or has text selected. Files added from this
  page, with the button or a drop, leave the person on it, and it turns into the new chat page once
  the first is in. Files added anywhere else open the Files screen, or stay under the refusal they were
  added from. If none of them is in yet when one was not added or only partly read, or the adding was stopped or failed, this page
  opens the Files screen too, because that says which and why. Once one is in, the person stays and a notice names Files. It does the same when the files are in
  but the class list cannot be read after it: Files still says how many were added. Nobody who went to
  another page or class is moved, and the name being typed for a new class stays. A class whose files
  were all deleted still opens its old chats, where the box shows but stays off.
  (`desktop/renderer/workspace.ts`, `desktop/renderer/view.ts`, `desktop/renderer/mount.ts`)
- **A textbook does not keep the lectures waiting.** Files chosen or dropped together are sent in the
  order they were given, except that files over 8 MB come last, the smallest first. A class with no
  files opens for questions with its first one. A file whose size is not known within a second counts as a small one.
  (`desktop/renderer/words.ts`, `desktop/main-helper.ts`, `desktop/renderer/mount.ts`)
- **Files added while others are read wait their turn.** The window holds them, each with the class
  they were added to, and sends the next lot when the one before has ended, so a drop or Add files is
  never refused because of an import. Their class's Files screen shows them as waiting, and so does
  its Ask page while it has no files. A file already on its way to the class is not added twice. They
  follow a renamed class, wait while the class's delete, or that of one of its files, can still be
  undone, and go with a deleted class. A lot that fails does not stop the next one, but the helper
  stopping does, and what was not added then says why. What was not added stays listed in its class until
  that file is added again or the × on its row takes it off the list, whatever is added to this or
  another class meanwhile and also after Fathom is quit. The next start shows the same rows with the same reasons, without a
  notice or a count. A file whose adding again was stopped before it was read is listed again. After the × the cursor goes to the next row's, and a file taken off is not counted any more. A
  file of the same name from another folder takes it off once it is in the class, one for one among files added
  together. Entries of that name that came from separate sets all go off with one good file. After a quit each is known by its name alone, so one file of that name takes one off the list, and the file has to be chosen or dropped again to try it. The
  count of files added is that of the latest lots in the class. Closing Fathom drops the ones
  waiting; the window tells the bridge which wait each time that changes, so the next start can name them with those
  that were being added: one notice says how many, and each class's Files screen lists its own.
  (`desktop/renderer/workspace.ts`)
- **A new file whose name was taken says so, and offers to delete the file that had it.** When a file
  got a number because its class already had a file of that exact name, the class's Files screen
  names both, with "Delete the Lecture 3.pdf that was already there" and "Keep both" (issue #1033).
  Fathom knows which file was there first, not which version is newer, so it says no more than that. The helper tells which
  file had the name when the new one was added, and one renamed to it later is not offered. When two files
  of an older library had the name, there is no offer. Several are one offer: a
  row with its own button for each file, in a list that scrolls by itself, then one button for all of
  them and "Keep all". Files added under an unanswered question say it there too. A file with another
  name is never offered, however alike its numbered name looks, nor is one added in the same lot.
  Nothing is deleted without a press, and the press is an ordinary delete with its seven seconds of Undo.
  Files deleted together come back together, and one that could not be deleted is named. What
  goes with a deleted file stands in the offer: its Review questions with their progress, and the pages behind
  answers that cite it. The offer for a file comes when the whole of its batch
  is in, at the moment it is spoken, and one from an earlier batch stays as it is until then. Its delete goes ahead while files are being
  added, and waits only while the class answers a question, checks an answer, or is being renamed, or a chat moves into or out of it.
  The button for one file never turns into the one for several, nor that into one for more: when the offer grows under the
  cursor, the cursor goes to the same file's own Delete, or to the offer's words, and for 0.7 seconds after it changed by itself a click or Return in it does nothing,
  since it was meant for what stood there before. A double click on a row's Delete deletes that file only, though the next row moves under the pointer. The offer stays until it is answered; a rename or delete of either file ends
  it, and Undo of the delete brings it back. A file that was kept is not offered again while the window
  is open. After a quit there is no offer, and both files stay. On another page the notice that the files
  are ready says that a name was taken. The offer stays at the top while the files scroll under it, and the
  page keeps its measured height clear, so what the cursor is on is not under it. In the smallest window, while an Undo notice is up too, a card may not
  fit whole between them, and the cursor can be partly covered. The new file
  keeps its number once the earlier one is gone, because old answers still show that file's name. So the plain name is free again: a further version gets
  it, and there is no offer then.
  (`desktop/renderer/workspace.ts`, `desktop/renderer/view.ts`, `desktop/renderer/mount.ts`)
- **Files being added can be seen and stopped from any page.** A line at the foot of the class list, or
  under the top bar while the list is hidden, names the class, how far it is and how many wait. Its
  bar gives reading the first half of a file and making it ready to search the second, so it only grows
  within one batch. The next batch that waits starts it again from the left. The
  class's own Files screen says it instead, also when its files only wait for a rename or an Undo.
  What asks Claude does not wait for files being added, but files sent while an answer, a hint, a check or Review is under way
  wait for it. Until their first file begins, the line, the Files screen, its tiles and the class's empty chat say that they wait
  and for what, and Stop is there. A review that is starting says the same of an answer, a check, another review or an adding to Review that was sent before it, but not of files, since it starts while they are added. A question that
  has not begun says in the same way that it waits for a check or for Review. Each names only work sent before it, the first of it,
  since the helper asks Claude in the order things were sent. The review's one
  button to stop it is called Cancel while it waits, and Stop writing once its questions are being written.
  Stop ends what is being added and everything waiting, and keeps the files that are in; a notice says how many that is unless the Files screen on show does, or the card the files were added on, and
  goes once files are added again. When
  that Stop does not get through, the lot being read goes on, the waiting files stay out and the notice
  says so. In a narrow window the line stays above an open source. A
  screen reader hears each lot begin and how many wait, that files wait, Stop and how each lot ended, once each and
  in the hidden line, not each page. A lot that begins behind another is said with how that one ended. Under an
  unanswered question the files are followed only in the chat they were added in. A class made meanwhile does not
  wait for the lot being read, nor for what Claude is writing or checking in another class; nor does a rename, a move or a delete.
  Changes are done one after the other, though, so when one names the class in which Claude is at work, as when a class is
  renamed while a review answer in it is checked, that one and those after it wait, and a rename, a move or a new class says so. A new class
  that has to wait stays in the window and stands in the list at once, marked as waiting. While
  its form stays open, another name and Return replace its name. Classes named after the form was closed wait too, and all are
  made in order, before the next lot. The window goes to a class it made only while the open form still holds that class's
  name, or when the form is closed and no class is open. A form with other words keeps them and the cursor, and why an earlier name was refused is then a notice that names it. The names are not kept on disk, so a forced quit loses the classes still waiting. A new class
  with the name of one just deleted ends that delete's Undo when it is made, and waits while a chat is still being moved out of the deleted one.
  (`desktop/renderer/view.ts`, `desktop/renderer/workspace.ts`)
- **A new chat stands in the middle.** The class's shape, "Ask about" with its name, what its files
  hold and the message box are together a little above the middle, and a class with no files is laid
  out the same way without the box. The box grows downward, so the lines above it stay put. Its
  menus open below it, or above it when a small window or a long question leaves no room below.
  While the list of files is open the picked ones are ticked there and named in the box only once it
  closes, so the list never moves under the pointer. Sending the first question puts the box at the
  bottom, where it stays in every chat: it slides there, or is there at once for people who ask for
  less motion. It is one element throughout, so its words, the cursor and a dictation carry on. A
  chat that is opening or could not be opened, a first question that failed, Guide me, and a
  question that came back after Fathom was closed all have the box at the bottom.
  (`desktop/renderer/view.ts`, `desktop/renderer/mount.ts`, `desktop/renderer/style.css`)
- **Each class keeps the words typed in its message box.** They are there after another tab, chat, class
  or Home, and after Fathom is quit, until they are sent or erased, so a question never sits in another
  class's box ready to be sent there. The mode is not kept with them. They follow a renamed class. They
  also follow the open chat to another class when it is moved, unless words are waiting there. Undo
  brings them back with the chat, also from another class or Home, and never takes the words that were
  waiting there. They stay where they are if other words now wait in the class the chat came from, or if
  they were changed and the chat then closed. Deleting
  the class drops them once Undo can no longer bring it back. Dictated words are kept as they are
  heard, in the class they were spoken in, so leaving or quitting before a dictation ends keeps what
  the box showed. How they are saved is on the [bridge](bridge.md) page.
  (`desktop/renderer/workspace.ts`, `desktop/renderer/mount.ts`)
- **A guide has a message box of its own.** While a guide is under way in the open chat, the box holds
  that guide's try, and the class's own words wait out of sight. If there are any, the empty box says
  they are kept, until the first step is answered. Any other chat shows the class's own words
  again, and the try is back when its chat is opened. So a try is never sent as a question or to
  another guide, nor a question as a try. When the guide ends, its unsent words, also those in the
  card's own field, go into the class's box: under the words waiting there, on a new line. If it ends while its
  chat is not open, they go there when that chat is opened. One exception: words typed ahead in a guide
  started from an answer, whose first step is stopped from another chat, go straight into the box open
  there. No words replace others, and sending one try leaves words typed in the other field. A try goes with
  its chat when that is moved, and is deleted with it, unless Undo is pressed. After a quit the tries are
  back in their guide. Words typed ahead of a first step that had not come, and those of a guide that ended,
  are in the class's box at the next start. A dictation stops
  when the box changes owner, and what was heard stays with the box it was spoken into.
  (`desktop/renderer/workspace.ts`, `desktop/renderer/mount.ts`)
- **A question that failed stays until it is asked again or removed.** Its card keeps its place in
  its chat, with the reason, Ask again and Remove. Ask again sends the same words and mode in the
  same chat, limited to the picked files the class still has, also under a new name. Once it
  has none of them, the card says that Ask again searches all its files. If Claude is signed out it
  offers the sign-in first.
  Remove takes the question away for good, also from the next start, and empties the message box if
  that still holds just its words. The words also go back in the message box when that class is open
  and the box is empty. Sending them from the box as they came back is asking that question again, in whichever chat
  of the class it is done, also after New chat took them along: its card goes, and if it fails again it has one card, in the chat it was sent in. The same
  words typed afresh in another chat, or asked there from Search, leave the card. The failure is still there after another chat or class was opened. A new
  chat whose first question failed has no saved chat to come back to, so it keeps a row above the
  class's saved chats until it is answered or removed. A failure that arrives while another class,
  Home or another tab is open is told in a notice that names the class. Every failed question is also
  kept over a quit, and over the next ones, until it is asked again or removed. Changing or erasing its words, New chat
  and having seen it end nothing. At the next start it belongs in
  the message box if its words still stood there, if it had not been on screen yet, or if New chat took its words
  out of the box. Its card remembers the last of these (`cleared`), until
  that question is asked again anywhere in the class, or anything else is put in the class's box, also if that is
  then erased. Any other is back on its card (`onCard`), so words the student erased or replaced do not return
  to the box, and when all are on cards Fathom opens on Home. A failed practice problem is always
  on its card. A start puts one question in a box, so when failed words stood in the boxes of two classes, the other is
  on its card. The one in the box has no card while the box holds just its words and its chat stays open. After that it
  is on its card in its own chat, with Ask again and Remove (`onCardOnceOutOfBox`). Sending just its words asks it
  again, also when another chat of the class was opened meanwhile. It stays kept while others are asked.
  The reason it failed is not kept: the card, or the line above the box, then says that it was not answered.
  Ask again on a card that came back sends the same words, mode and files, and a Guide me follow-up still goes on from its chat.
  Failed questions follow a moved chat and a renamed class, and go with a deleted one. When a moved chat takes one along,
  its words do not stay in the message box of the old class, and words of one that failed in another chat do not go
  along. A chat with a question on such a card says Not answered in the class list while it is not on screen, until the
  question is asked again or removed. A chat's row has one mark at most, so that its name keeps room: Not answered, else New, else Guide me. A class whose chats are folded away says it for them, in place of how many cards are
  due, unless it says New. A row's name for a screen reader says all of it (`unansweredElsewhere`). A later Guide me step that
  failed has no card: its try stays in the guide, ready to send, until the guide is closed, also after a quit.
  The reason it failed is not kept.
  (`desktop/renderer/workspace.ts`, `desktop/renderer/view.ts`)
- **A failed question that is back in the box says so.** When its words could go back, a notice and the hidden
  line say "Your question is back in the message box.", until it is changed, erased or sent.
  Its card remembers that the box has it (`inBox`), until the words are changed. It is `untouched` until the mode or a
  picked file is changed, or an arrow
  key or a click in the box shows that the student is using it. Until then it is selected whenever the cursor is or
  comes in the box, so the next words typed, or spoken, take its place, and New chat leaves it on its card. A chat
  that is moved, or moved back, takes the mark along only when the words in the box go along, and in a deleted chat
  it is no longer untouched, also after Undo: words the student typed are never taken for the returned question. A question
  that was stopped, one from before a quit, and a try in a Guide me step that failed are never selected, because only
  the box has them. New chat takes such a question along, but leaves one from before a quit on its card. When another class's waiting question was not sent because
  of the failure, the same notice says both. The reason starts with what happened. Only the Terminal puts "ERROR: no answer." before it, and
  only there does an unclear follow-up speak of the model's reply.
  (`desktop/renderer/workspace.ts`, `desktop/renderer/mount.ts`, `src/gct/library/helper.py`)
- **Each class has its own mode, kept with its unsent words.** A class not asked yet starts in Answer now, and so does
  a new chat, also one opened because the open chat was deleted, unless a mode was picked in the empty chat or unsent
  words go along. A question that waits takes its mode along when it leaves for its own chat. What is chosen or opened in one class changes nothing in another. A question that failed or was
  stopped goes back in its class with its own mode. A question from Search in a class that is not open gets a plain
  answer, and unsent words there keep their mode. A renamed class keeps its mode. After a quit it is Answer now,
  but for a question that is back in the box, which has its own.
  (`modeIn` in `desktop/renderer/workspace.ts`)
- **A shown step is said and has the cursor.** Show step and Show the answer say the words that came, not only
  that they came. From the keyboard the cursor is then on the step, so a second Return shows nothing more and Tab
  goes on through its sources to the next button. After a click it stays on the button.
  (`desktop/renderer/workspace.ts`, `desktop/renderer/mount.ts`)
- **An answer can be stopped.** While a question, an example, a practice problem or a Guide me step is
  being made, Stop has Send's place. In another class or another chat, a line in the message box says where Fathom is still at work, with the same Stop. The box suggests nothing meanwhile, so Tab reaches Stop. Enter stops
  nothing, and a second press does nothing while the page says Stopping…. The question then
  goes back in its class's message box, with its mode and picked files. If other words are there, or
  its chat is not the open one, the question is on its own card with Ask again instead. A practice problem, and a Guide me started from an answer, just end. A later Guide me step
  leaves the guide where it was and gives back a typed try. A notice says what happened. That a
  question is back in the box is said only while it is: the words go once it is changed, erased or sent, and
  when they name no class, once another class or Home is opened. An answer
  that was already finished is shown and saved. After a quit the question is there once: from the box
  as unsent words, or on its card, which says it was stopped, not that Fathom closed.
  Every question on such a card is kept over a quit, and so is every question that failed or was not sent. At the next
  start the latest that belongs in the box is ready to send again and the others are on cards in their own chats. Those that
  shared an unsaved new chat share one again. None is sent by itself. One notice names the classes of
  those that are not on screen. It has Open if it is about one question, and none if it is about several. If a class was already open, or an answer is on its way, all of them are
  on cards.
  (`desktop/renderer/workspace.ts`, `desktop/renderer/view.ts`, `desktop/main-helper.ts`)
- **One question can wait its turn.** Return or Send next, pressed while an answer is being written there or
  elsewhere, leaves the words in the box and says "Sends when this answer is ready". The question goes by itself to
  its own chat once Fathom has answered, refused or stopped, also from another page, which stays as it
  is. The answer that came stays in sight, with the next question below it. It goes only as it was left:
  a change to its words, mode or picked files, Don't send yet, its chat or class deleted or moved, or an
  answer that failed takes it back, which is said once, and the words stay in the box. One not found while files are being added keeps its card, and the next goes on. Looking at another chat does
  not: the box there says "Sends in its own chat when …" and names the question's files, and that chat stays on show when it goes.
  Don't send yet there, another mode or any change to its words, typed, pasted over, erased or spoken, opens the
  question's own chat, with the words, the mode and the files in the box and the cursor where it was. A mode changed in another
  class changes nothing here. If the answer fails or a picked file is deleted
  meanwhile, the chat on show stays, the question is on a card in its own chat with Ask again, and the notice says so.
  That chat then opens with the card in sight.
  A renamed class keeps it. A quit keeps the words, unsent, and such a card
  too, whether it was seen or not. While a file deleted in its class can still be brought back, it waits on, so
  that Undo stays, and goes once the file is gone or back. Meanwhile Search says of another question to open the chat and send it there. When it goes,
  the other pages say that the next question is being answered, the notice that an answer is
  ready elsewhere stays, and what is said names the class or chat it went to if the finished answer was in
  another. For the length of a double click after that, Stop does nothing, and nor does the microphone
  once an answer has landed while Send next stood there. A cursor on Don't send yet or Send next goes to
  the message box when the button goes. A second class's question is refused while one waits, and so is a try at a Guide me
  step that is still being written.
  (`next`, `nextStays` and `sendsNext` in `desktop/renderer/workspace.ts`, `showNextBelow` and
  `heldOff` in `desktop/renderer/mount.ts`)
- **A check of an example's answer, and Add to Review, can be stopped.** Stop checking stands between
  the typed answer and "Checking…" under a worked example and a practice problem, so "Checking…" keeps
  Check's place under the pointer. In a narrow window it is only its icon, so the answer can still be
  read. The typed answer stays in its box, ready to check again, and the cursor goes there. While a
  question is being added to Review, a Stop stands last among the answer's buttons, which stay in sight
  and do not move, and the button is back at Add to Review afterwards. If the work ends while the cursor
  is on Stop, the cursor goes to the typed answer, to the shown answer when it was right, or to the
  Review button. The question is saved whole or not at all. A verdict or question that was already
  finished is shown. A notice says what was stopped, and a new
  check or adding again takes its notice away.
  (`desktop/renderer/workspace.ts`, `desktop/renderer/review.ts`, `desktop/renderer/view.ts`,
  `desktop/renderer/mount.ts`, `desktop/renderer/style.css`)
- **A Stop that does not get through comes back.** When the call to stop an answer, a check, a question
  being added to Review or adding files is refused or fails, the button can be pressed again and a notice says so. Nothing is
  said if that work has ended meanwhile, or for an earlier press than the one still on its way. The words
  go when Stop is pressed again or the work ends. The cursor
  goes to the message box, the answer or, on the Files screen, its heading when Stop is pressed, and
  stays there.
  (`desktop/renderer/workspace.ts`, `desktop/renderer/perform.ts`, `desktop/renderer/mount.ts`, `desktop/main-helper.ts`)
- **A question Fathom was closed on comes back.** The library saves a question only together with its
  answer. So the window hands each question to the bridge before it sends it, and lets it go
  once the answer, a refusal or an error the person has seen is in. At the next start a question still
  waiting opens its class and chat, or a new chat if that one is gone, and is put in the message box
  with its mode and picked files and a plain line saying why: Fathom closed before it was answered, you stopped it,
  or, when it had failed (`failed` on the kept question), only that it was not answered. Nothing is sent by itself. It comes back
  at each start until it is asked again, answered or removed. The line stands while the
  box holds just its words. Once they are changed or erased, the line leaves the page and the question is on its card as it was asked, with
  its mode and picked files. The changed words stay in the box, and both are there at the next start. A picked file that
  is renamed while the question waits stays picked. If the class has no files left, the line says the
  question can be sent once it has one, and the usual Add files button is under it; in a new chat the
  box, with the question in it, comes with the first file. That is the question being asked, or else the
  latest one kept. Earlier ones that were stopped, or that failed and the person has not seen yet, come back on their cards. A Guide me question whose first step had not come starts again from it. If other words were left in
  that class's box, the question or practice problem is on a card with Ask again, as one that failed. Its
  chat opens with the card in sight and the words in the box. If the words have other picked files than the question,
  the class opens on a new chat with both instead, and the card waits in its own chat. A notice then names
  the class and has Open, which leads to the card. It follows the chat or class when that is moved or
  renamed, stays beside a notice with Undo, and goes once the chat is opened. If the person has already opened a class when the question comes
  back, they stay there, a notice names the question's class, and the question is on such a card, as it is when a guide is under way in its chat. (A
  practice problem then waits for the next start.) A
  class that is deleted takes its question along, also when Fathom is quit before Undo runs out. One
  that the library could not delete keeps it.
- **A refused file is not passed over.** If an import ends while its list of files is not on screen,
  a notice names what was not added and to which class. A screen reader hears it with
  how many were added, once the class lists them. Cancelling the file picker keeps the list of
  the last import. (`desktop/renderer/workspace.ts`)
- **A library that is busy at the start can be tried again.** Home says why it could not be opened and
  offers Try again, and coming back to the window tries again too. So does New class, which
  still opens, because it is how a library that is not there yet is started. What Fathom kept from
  last time is asked for once, when the classes are first shown, and a class just made does not keep
  it away. (`desktop/renderer/workspace.ts`)
- **A practice reminder stays with its chat.** A practice problem has no words to put in the
  box. When other words are there, it is on a card as told above; otherwise its chat opens with a reminder. The reminder says which button to press. If the chat fails to open at startup, Fathom
  checks the list of chats and retries once if it finds the chat there. A temporary read failure
  leaves the reminder for the next start. It follows a moved chat and survives Undo. It clears
  when the chat opens on Ask, the person chooses a different chat in that class or the library
  confirms that the original is gone.
  (`desktop/renderer/workspace.ts`, `desktop/renderer/mount.ts`)
- **The chat runs behind the message box.** The box lies over the end of the chat, which can be read
  right up to the box's top edge and stops before its lower corners, so no words show below it.
  Scrolled to its end, the last message stops 26px above the box, or 16px above a notice such as
  Undo that sits there. The box is as tall as its words, up to 160px, and fits them again whenever the page
  gets narrower or wider. The window measures how much the box covers whenever the box changes height,
  and a chat scrolled to its end stays there while the box grows. The top of the box counts as the
  bottom of the chat for all that is scrolled into view, for a button reached with Tab, and for the
  room a source preview has. (`desktop/renderer/mount.ts`, `desktop/renderer/style.css`)
- **Cmd-Z takes back what came last.** Cmd-Z and Edit > Undo press the newest Undo on screen, also
  behind Search, and the tooltip of that button names the key. If words were typed since then in the
  field the cursor is in, those go first, as in any app; words typed before it go after it. With no Undo
  on screen it only undoes typing: once words were typed in that field it takes back the newest typing on the
  page, which can be in another field. It stops only past 20 million characters kept for a field, about
  6,300 typed one by one. Words that Fathom put in a box or took out of it stay so, as when another class
  shows its own draft or Stop puts a question back. Redo is the system's and only brings words back, those typed in the class on show: in another class it does nothing. Back in the first class it still works if nothing was typed or put in the box
  meanwhile. If the cursor is
  still where the delete left it, it goes to what came back. While a panel of the system has the
  keyboard, such as the file chooser, Cmd-Z goes to that panel.
  (`desktop/menu.ts`, `desktop/renderer/mount.ts`)
- **The top bar has four icons and the chat's title.** The icons are Ask, Review, Map and Files, in
  that order, which is also the order of Cmd-1 to Cmd-4, the View menu and search. They show no words:
  the name and the shortcut are in the tooltip, and Review's name says how many questions are due, as
  a screen reader does too. They stand in the middle of the bar, over the middle of the message box.
  The bar ends where the right sidebar starts, so an open source moves them with the chat. The title
  gives way first and ends in "…"; only when that is not enough do the icons move to the right. The
  title opens the same menu as the chat's row in the class list. A chat that is not saved yet shows its
  first question there, as plain text. A new chat, the other pages and Home show no title. The empty
  parts of the bar move the window. A menu that lies over the bar has to say that it does not, or it
  would lose its clicks to the bar. The icons in the class list, Close and the page arrows in the
  right sidebar, and +, the microphone and Send in the message box have the same thin line as these
  four. Where another page uses one of them, it has that line too.
  (`desktop/renderer/view.ts`, `desktop/renderer/style.css`, `desktop/menu.ts`)
- **The class list hides from its own corner.** The button for it is in the list's top right corner,
  level with the window's own three buttons. The list slides shut, and the button goes along with its
  edge until it stands just right of those three, where it brings the list back. It is one element, so
  it keeps the cursor for a second press. While the list is out of sight, whether hidden or out of the
  way of a source, the top bar shows what only the list had: the class's shape and name before the
  chat's title, and New chat at the right end. On Home the bar is empty but for the button. What has
  no room for a letter and its dots is left out: first the class before a title, then the title's
  words, which leaves the arrow that opens its menu. Without a title the class keeps its shape. That
  the list is hidden is saved with the sidebars' widths. Naming a new class, or renaming a class or a
  chat, brings the list back, because the name field is in it. It then stays, and that is saved too.
  Stepping aside for a source is not. In a full-screen window, which has no buttons of its own there,
  the place left of the button stays empty. The second click of a double click does nothing on the
  four icons, New chat in the top bar, a chat's title or this button, because a sliding sidebar brings
  them under the pointer or has not moved them away yet.
  (`desktop/renderer/view.ts`, `desktop/renderer/workspace.ts`, `desktop/renderer/style.css`)
- **What scrolls up under the top bar fades out.** Over the top 24px, words soften into the colour of
  the page instead of being cut off. The fade belongs to the scrolled page, so it stays off the scroll
  bar, the banners, the menus and the source reader, and it lets clicks through. It shows only once
  the page is scrolled. Whatever is scrolled into view stops clear of it, so a chat whose last answer
  is too long to show whole opens with that question 24px below the bar.
  In a window lower than 620px a Guide me step stands closer together, so its question is clear of
  the fade while its last row is above the message box.
  (`desktop/renderer/style.css`)
- **Claude's sign-in state is under the class list.** The sidebar foot says Claude ready with the
  account's email, Not signed in with Sign in, Signing in…, or Couldn't check with Try again. While
  Claude is signed out, a banner offers Sign in to Claude. A question that failed because Claude is
  signed out shows that block in the chat instead of the banner, and offers Ask again once Claude
  is ready. The banner's buttons go under its words when the chat is too narrow for both, and an email
  too long for the list ends in "…" and shows whole on hover. When Claude's own settings on this Mac
  send questions through another address, for example a school's, Fathom follows them, and the foot
  names it under the email.
  Review does the same when questions could not be made or an answer could not be checked for that
  reason, says which of the two it was, and offers Try again. When the cursor was on a sign-in button it goes to Open the page again
  while the sign-in runs, and then to Ask again, Try again or the message box, unless the student has
  gone elsewhere meanwhile.
  The window checks again when it regains focus, and after a sign-in ends well. It shows
  "Signed in to Claude. Fathom is ready to answer." only once that check says ready. Nothing shows
  when Claude is not the one answering, as in a development run with the stand-in.
  (`desktop/renderer/workspace.ts`, `desktop/renderer/view.ts`)
- **Two sidebars, each with an edge to drag.** The class list is on the left, first 264px wide, from
  220 to 360px. On the right, a source, a file or a Map topic opens in one sidebar as high as the
  window, first 360px wide, from 300 to 520px. All three share that width. The arrow keys move the
  edges too. Dragging changes two widths in the page's style and draws nothing else, so a long chat
  keeps up, and a redraw in the middle writes the same widths. Letting go saves them (see
  [bridge](bridge.md)), and the page asks for them before it first draws, so it never jumps from one
  width to another.
  (`desktop/renderer/frame.ts`, `desktop/renderer/mount.ts`, `desktop/renderer/style.css`)
- **Close and Esc shut the right sidebar.** Esc does not while the cursor is in a field you type in,
  other than Review's answer box, or while Search or a menu is open. The cursor goes back to what
  opened it, also when it was on the sidebar's edge, which goes too. Return on a topic takes the
  cursor to the title of its panel, where a second Return does nothing, and a click leaves it on the topic
  in the list, except below 520px, where the list is out of sight and the title takes it too. Shutting a source opened from
  the Map brings its topic back. A topic that was shut stays shut in that class until a topic, or Where
  this sits under an answer, is clicked. This is not saved, so a closed topic comes back after Fathom
  is quit.
  (`desktop/renderer/workspace.ts`, `desktop/renderer/mount.ts`)
- **A typed answer is not lost on the way.** What is typed under a worked example or practice problem
  stays with it, and each class keeps its own review with the answer being typed. After Fathom is quit
  or crashes, the words are back in the box when that chat is opened or Review or a quiz asks that
  question again, also if they were being checked, until they are graded or erased.
  A review and a quiz that hold the same question share its words. Typed answers go where their chat or class goes, and with its delete, or that of the question's file, once Undo is over.
  An answer typed in Guide me is kept with its guide.
  Coming back to a half-typed answer in Review, the cursor is in it, after its last word. The same goes
  for one under an example, or a try in a guide's card, when the cursor was last in it before the chat
  was left, it is in sight and the message box is empty. Otherwise, and always with ⌘L, the cursor is
  in the message box. A rename or a move that ends does not move it.
  A second quiz in the same class puts a review with a half-typed answer aside until that quiz ends. What the quiz asked, the review leaves out.
  With an answer typed but not checked, Esc ends nothing, so a stray press never closes the review over typed
  words: it puts the cursor on the question, a second one leaves it there, and the next letter typed goes on in
  the answer. Otherwise it ends the review. While an answer is being checked, typed or not, Esc ends nothing, and Stop
  checking is beside it. That puts the card back as it was, with the typed answer and the cursor in
  it, and no grade is saved. A grade that was already saved is shown instead. End review always ends
  the review, and stops what Claude is still doing for it: checking an answer or writing the next
  question. If the grade was already saved, a notice says what it was and when the question comes
  back, and no other review in that class asks it again. While the first questions are being written,
  Stop writing goes back to the start of Review, with the cursor on the button or the file's row that
  started it. If that stop is refused, the writing is shown again
  with its Stop writing, and a notice says so.
  (`desktop/renderer/review.ts`, `desktop/renderer/workspace.ts`)
- **Page Up and Page Down in the message box move the conversation.** The step is most of what is shown of it above
  the box, as in the readers' own scrolling, and the cursor stays in the box. When the box holds more words than it
  shows, the keys are its own.
  (`desktop/renderer/mount.ts`)
- **Back returns from Where this sits.** Go > Back closes an open source first. On the Map that Where this sits
  opened it then goes back to the answer, with the cursor on that button. Once another tab was opened there is
  nothing to go back to.
  (`desktop/renderer/workspace.ts`)
- **The message box shows that it has the cursor.** It has a 2px edge in the accent color, as other fields do, and
  no more than that, because it has the cursor most of the time. A button in it has its own ring instead.
  (`desktop/renderer/style.css`)
- **Menus and rows of choices move with the arrow keys.** Opening a menu puts the cursor on its first
  item, or on the mode chosen. The arrows go round, Home and End go to the ends, Esc closes the menu, and
  Tab closes it and goes on from the button that opened it. Ask, Review, Map and Files, and a Guide me
  step's two ways to answer, are each one stop for Tab. The arrows only move between them: Return or Space
  chooses.
  (`desktop/renderer/mount.ts`)
- **The cursor stays near what was just done.** When the control under it goes, it moves to the renamed
  row, the neighbour of a deleted one, what Undo brought back, the answer shown or
  the topic, or the picked file beside one taken off the question. If that is out of sight, or a notice
  goes from under it, it moves to the message box, or to the page's heading where there is none. A row or
  a heading takes it, not the button inside, so a second Return does nothing there.
  When Rename or Move from a menu has to wait, it goes back to the row, or to the chat's title in the top bar
  if the menu was opened there and the class list is hidden. If another name is being typed, it goes back to that
  name, with nothing selected anew.
  Home, Files, Map or Review opened by the menu or its shortcut always puts the cursor on its heading, also from the
  class list, so that a screen reader says where it is; in a review that is going on it goes to the answer box. A
  click on a tab leaves it on the tab. Opened from Search, and Files once files were chosen, do the same when the
  cursor would be lost. Esc in New class opened from nowhere on Home puts it on the New class button there.
  Practice problem waits in the message box too. Pressed from the keyboard it then goes to the start of the new
  problem, unless the student did something there meanwhile; after a click it stays in the box.
  While a Guide me step is written, or files are added with "Add files that cover it", it is in the
  message box. Then it goes back to the card's own field, or to the buttons it came from, unless the
  person has pressed a key, ⌘L or the mouse there, selected words or moved it. A Return still held down sends nothing there.
  When a Stop button goes because its work ended, a Return pressed in the next moment without typing first is taken as
  meant for it, so it neither checks an answer again, nor starts a review again, nor sends what is in the box. After Stop checking or
  Stop writing was pressed it is the same; after an answer was stopped, Return sends the question that came back.
  The same goes when a button puts the cursor in an answer box: Return pressed again at once does not send a half-typed answer.
  Esc is no such press: after it closed a source, Return checks what is typed at once, as it does later.
  A page opened from a Review question closes when the next question comes, or the review ends.
  Return sends what is typed everywhere: a question, an answer in Review, one in a Guide me step and one to a worked example.
  ⌘Return does too, and Shift-Return adds a line where the box has room for more. A held Return sends nothing.
  In Ask, a letter, digit or sign typed while the cursor is anywhere but in a field, also on the pages of a source, goes to the message box, where the
  caret was there, and the cursor with it. The keys that move the pages stay with them. Space, keys with ⌘, Control or Option, and accents still being composed stay where they are,
  and so does everything while a menu, Search or a name field is open or something covers the box.
  After a Rename that has to wait no name field opens, so the letters typed for the name go nowhere, and a Space or the
  Return after them does nothing. That ends with that Return, Esc, Tab, a press of the mouse or a cursor that moved.
  With no letter typed yet it also ends once the class is free or the notice has gone, so a question typed later is not
  lost, and with some typed once the notice has gone and nothing was typed for 3 seconds.
  A menu command that needs a class says "Make a class first." and opens the name field when there is
  none, and says "Open a class first." when none is open. Return or Check with nothing typed says what is missing.
  While an answer is checked the cursor is in its box, while Review questions are written on the line
  that says so, and while files are added to a class without any on "Adding files…", or
  on "Your files are waiting" while another class's files go first. It goes on from
  there to what comes next, or back to Add files when none was chosen. Cancel in signing in leaves it on
  Try again or Sign in to Claude. A Review result is scrolled into sight with Next question, which has the
  cursor. When both do not fit, as at 200% zoom, the cursor is on the start of the result, so that Return
  does not skip what was not read. The room a notice takes at the bottom does not count as in sight. That holds
  too when the result came while a source, Search or Ask was open. Once a result has been seen, closing a source or
  Search, or coming back from Ask, puts the cursor and the page back where they were.
  It moves only when it would be lost, and no outline shows after a click.
  (`desktop/renderer/mount.ts`)
- **The sidebars slide, and the page gives way with them.** A click slides them for 260ms, a menu
  shortcut does not, except the one that shows and hides the class list, and with reduced motion nothing
  slides. A sidebar that is shut stays in the page, out of reach, until its slide ends. Drawing never
  moves an element beside it, because an edge that is taken out and put back loses the pointer that
  drags it. (`desktop/renderer/mount.ts`)
- **What a person or a file wrote decides its own direction.** Hebrew and Arabic run from right to left, in
  an answer, a quote or a name, when most of its words are Hebrew or Arabic (`direction` in
  `desktop/renderer/prose.ts`), and the first letter decides when neither has more. With more English words, only
  clear signs turn it: it opens in Hebrew or Arabic and a small word such as و or في joins its English terms
  ("ما هو ATP و NADH في glycolysis و Krebs cycle"), it ends in "؟", or it opens with "اشرح" or a word like it. A
  text that opens in English needs two such small words. An English sentence, title or word list that names a Hebrew
  or Arabic word stays left to right while most of its words are English, and also when the Hebrew or Arabic is long but stands in quotation marks or
  brackets, or follows an English question or "Translate". In a field, and in
  each line of a question once it is sent, the first letter decides, so sending never moves it to the other
  side. A list keeps its bullets on one side. A name keeps its place in the layout, which stays as it is,
  and inside one of Fathom's sentences it is kept apart, so that it cannot reorder the words around it.
- **What moves the window goes by the order of the page.** Where an area that moves the window and one
  that does not overlap, the later one decides, whatever is drawn on top. So the strip
  along the top that moves the window comes first of all, each edge comes after the headers it lies
  over, and the right sidebar's header, which comes after Search and the menus, stops moving the window
  while one of those is open.
  (`desktop/renderer/view.ts`, `desktop/renderer/style.css`)
- **The page keeps 360px between the sidebars.** When the widths chosen do not fit, the class list
  narrows first and then the right sidebar, and both come back once there is room. Below 880px not even
  their smallest widths fit, so the class list, with the sign-in foot under it, steps aside while the
  right sidebar is open. Closing that brings it back, and so does Show or hide sidebar, which shuts what
  is open on the right. In a small window that is zoomed in, the class list alone can leave the page
  less than 360px, and the chat narrows with it, down to 300px. Below 520px, where even that does not
  fit, the page has the whole window: the class list lies over it only while its button asks for it,
  and goes once something in it is opened, the page is pressed or Esc. None of that is saved. A source,
  a file or a topic then takes the page's place under the top bar, and the Map shows its topics until
  one is clicked. Notices stay in sight above it. When the window gets this narrow while something is
  being typed in the page, what is open on the right closes, so the words go on in their box.
  The list also comes back while a new class is named or a class or chat is renamed,
  because the name field is in it, and the right sidebar steps aside until the field closes or the
  class list is hidden. Opening a source, a file or a topic closes the field, and another tab closes
  that of a new class. Return on a blank name says that a name is needed. A name refused after that shows in a passing notice instead of beside the field.
  A topic's row in a narrow Map drops its progress bar, then its pages, so its name can be read.
  (`desktop/renderer/style.css`, `desktop/renderer/view.ts`, `desktop/renderer/workspace.ts`)
- **One hidden line tells a screen reader how things ended.** A line that arrives with its words
  already in it is often not read out. So one status line, which nobody sees, is always in the page,
  and a short outcome is put in it: an answer, a refusal, a hint with the question it asks, a step
  shown, a try checked, files being added, waiting, stopped or in, a Review result with its quote and page, the end of a review, or
  why any of these failed. That an answer is being checked, and that it can be stopped, is said when the
  check starts. It names the class when that is not the one on screen, and is
  emptied once the student asks again or goes elsewhere. The words on the page for the same outcome
  are not a status or an alert, so nothing is said twice. When a banner says why a question failed,
  the line says only that it was not answered. A question that failed off screen, and anything that was
  stopped, is said in the words of its notice. The words of every passing notice go in the line too,
  with that Undo is there, until the notice goes, and no notice is a status itself. A step for a guide
  that was put aside is said with the guide's question. A Review question is not put in the line: it
  describes its answer box, so it is read when the cursor lands there. When the words of a refused Stop,
  or of a check or an add that was stopped, are taken away again, nothing else in that notice is said a second time. What Undo brings back is
  said too, because ⌘Z leaves the cursor where it was. The line has no marks around a name. A copied
  quote is said there too. Search has a hidden line of its own, which says once that it is
  looking through the questions, and once that nothing matches.
  The same goes for the words that a chat or a new chat waits for the answer, once it is in, and that a
  new class waits, once it is made or refused.
  When a guide starts over unsent words, the line says that they are kept.
  How many files were added is said only once the class lists them, when the cursor goes to the message box, because moving it cuts speech off.
  (`desktop/renderer/workspace.ts`, `desktop/renderer/view.ts`)
- **Questions are headings.** A screen reader can go from question to question in a chat, and to the
  name of an open source or file and of each file on the Map. A practice problem shows no question,
  so its own top line is its heading.
  (`desktop/renderer/view.ts`)
- **Every class has a shape and colour of its own.** They stand in front of its name in the class
  list and in Move to, and above it on a new chat; its card on Home has the colour. Five shapes and
  five colours make 25 pairs, so the first 25 classes all look different. A class keeps the pair saved
  with it in the [library](library.md), so making, renaming or deleting a class changes no other.
  The shapes mean nothing and are hidden from screen readers, which read the name.
  (`desktop/renderer/workspace.ts`, `desktop/renderer/view.ts`)
- **What is open lies on one panel that runs into the page.** Home, or the class you are in with its
  chats, has the page's colour, and nothing else in the sidebar has. A class's panel is drawn behind
  the list and tied to the class's place in it, so it moves as the list scrolls or folds, and a
  scroll bar that takes room does not cut it off from the page. A class's name opens the class with
  the chat last open there. The name of the class you are in goes to its new chat page, or to the
  question on its way there. Under it stands the chat used last first; new chats whose first
  question failed stand above it. A chat goes first when a question is sent in it, not when the
  answer comes: the hand is at the message box then, so rows seldom move under the pointer. The other chats can be opened meanwhile. If the question fails or is stopped, the chat stays
  first until Fathom is quit; after that its last saved question counts. Opening, renaming or moving
  a chat, or being guided in it, does not change its place in the order. A double click on a class or a chat counts as one
  click, because the first click changes what lies under the second. Only the arrow after the name
  folds: it never changes the page, a class without chats has none, and in a folded class the open
  chat stays in the list. A row with an arrow always keeps room for its buttons, so the arrow does
  not move when the pointer comes to it. A new chat gets its row with its first question.
  (`desktop/renderer/view.ts`, `desktop/renderer/workspace.ts`, `desktop/renderer/mount.ts`,
  `desktop/renderer/style.css`)
- **On some buttons the second press of a double click does nothing.** A chat, a class's name, the
  four icons, New chat in the top bar, a chat's title, the button that hides the class list, and Check
  under an example with its Stop take one press, so the cursor stays where that press put it, such as in the message box. On any button
  the second press does nothing when the first was on a different one, so a double click on a class on
  Home does not open a source on the page that came up. A button that stays in place, such as Next
  page, counts every press. So do two that move or are drawn anew, which `data-repeats` marks: the ×
  of a picked file, where the next file's × slides under the pointer, and Give me a hint, a new button
  at each step. The browser says which presses belong together, by time and place, so quick clicks on
  two buttons both count. A press more than two seconds after the last one the page saw always counts
  as a first one, because a click that only brings the window to the front does not reach the page.
  On Send and Stop, which take each other's place, a press within 0.7 seconds of the first and 5 px of
  it also counts as the second one, even when the browser says it is a new click. So a double click on
  Send sends once and stops nothing, and the cursor stays in the message box. A press on Stop after
  that, or after Return, stops the answer, also when it belongs to a fast run of presses.
  (`desktop/renderer/mount.ts`, `desktop/renderer/view.ts`)
- **What gets ready elsewhere is told once and marked.** An answer, a Guide me step or a set of files that
  is in while the student is somewhere else is told in a notice that names the class, with Open, which goes
  there. The class, and the chat, say New in the list, and in the row's name for a screen reader, until it
  is opened. A question that failed or was stopped, and files that were refused or stopped, keep their own
  words. The marks are not kept over a quit. A file refused while more of its lot are to come is told then; the
  next one changes the words to how many, and the end of the lot says it only when it is news. A notice that a file was not added, or that something is ready and not yet opened, stays when more is told or
  something is deleted: new words go into it, or beside a newer Undo, and its time starts again. It holds
  three messages at most. Files that are ready make room first, since the list marks them, then the oldest.
  (`ready`, `toldReady` and `withPart` in `desktop/renderer/workspace.ts`)
- **Every chat opens while an answer is on its way.** The chat being answered is put aside as it is, and is
  back with its question, its unsaved answers and its place when it is opened again. A question in a new
  chat has a row with its words meanwhile. The answer, a failure and a stopped question go to the chat the
  question was asked in, also over a quit. In another chat of the class the message box says that Fathom
  is still answering there. An answer that could
  not be saved is kept in the window until its chat is opened. (`asking.away` and `unsavedAway` in
  `desktop/renderer/workspace.ts`)
- **An answer that could not be saved has a Save button under the words that say so.** It saves that very
  answer, without asking Claude again, into its chat, or as a new chat when it had none. The words and
  the button go, the chat gets its row, and a worked example keeps the steps that were opened. When it
  still cannot be saved the new reason stands there and Save can be pressed again. When Fathom no
  longer has the answer it says so and offers Ask again; when the chat or the class is gone it only says
  so. The window sends the name the helper gave the answer, never its words. While one is being saved the
  class counts as changing, so no question is sent in it and nothing in it is renamed, moved or deleted. While
  Claude is at work in the class, Save says what to wait for and sends nothing, because the save would wait
  behind Claude and hold up the library. An answer that can still be saved is kept with its chat when another
  one is opened, also after it was seen. An answer
  saved late stands last in its chat when the chat is opened again. (`saveAnswer` and `answerSaved` in
  `desktop/renderer/workspace.ts`)
- **Search finds names by their words, in any order.** Cmd-K lists classes, chats, actions and the
  files of every class, each file with its class beside it; the class's name also narrows files. A
  word matches at the start of a word or inside one, and letters scattered through a name do not
  count: only the first letters of its words do, last of all. Typed words that end in "?" or the
  Arabic "؟" are a question, so asking them is the row Enter takes. From Home they can go to any class
  with files, so with more than one Enter waits until a class is picked, and a line above the rows says
  so. However many classes there are, the best three other matches keep a place under them. The one row
  above it is a chat of the open class (of any class, from Home) in which that very question was asked. While
  they cannot be asked, no other row is selected, so Enter opens nothing until an arrow key picks a row,
  and a line above the rows says why. A row picked with the arrows stays picked when others come in above
  it, and if it goes, nothing is selected and Enter waits. A press of the mouse on a row that moves away
  before it is let go opens nothing.
  Search stays open with the typed words. Among equal matches the open
  class's files come first. Accents do not matter: "resume" finds "Résumé". Nor does the way
  Arabic, Persian and Hebrew letters are typed: "الاحماض" finds "الأحماض" (see [search](search.md)). (`desktop/renderer/palette.ts`,
  `desktop/renderer/workspace.ts`)
- **Search finds the questions asked in saved chats, and opens the chat at that question.** Such a row
  shows the question, its chat and its class, and stands below every name that has the words. One chat
  fills three rows at most, and a question in the same words as its chat's name has no row of its own.
  Answers and the practice problems Fathom made up are not searched. The questions are read when Search
  opens, not at launch, and let go when it closes. If they arrive after typing began, Enter still does
  what it would have done, also when that is nothing, and the picked row scrolls back into sight unless
  the mouse is held. The question opened goes to the top of the page, over the place left
  in that chat, as soon as the chat is open and on screen. (`desktop/renderer/workspace.ts`, `desktop/renderer/mount.ts`)
- **Search finds pages in the files, and opens the file there.** From the second letter on, or the first in
  writing without spaces between words, once typing
  pauses for 150 ms, Search asks for the pages of every class that fit the words. At most six come in
  below all the other rows, under "In your files", so no row that is there moves and Enter does what it did. Each
  shows the page's title and a line of its own words with the found ones in bold, then its file and page, and its
  class when that is not the open one. While newer words are looked for, the pages of the last
  reply stay as they are, so the rows do not blink, but none is highlighted unless the student moves to it; they
  go when the box is emptied. Files whose delete waits for its Undo, or whose class's does, are named in the request, so
  their places go to other files. When files come or go while Search is open, it looks again. A reply never moves
  the highlight from a row: the one Enter opens stays highlighted, and when it is gone no row is until the student moves.
  A screen reader hears how many pages came, once,
  a second after the last key and never over words said in the last four seconds, and a page's name ends with its line. Choosing one opens the
  Files tab of its class on that page; closing it puts the cursor on the file. Without any row, Search
  says that it looks through the files, and says that nothing matches only once that is done. While files are being
  added, a found page of a file that just came in makes Search ask for the class list again, and it is shown once the
  list has the file. When the files cannot be searched, Search says so under the names it found.
  How pages are chosen is on the [search](search.md) page. (`pageItems` in `desktop/renderer/workspace.ts`)
- **The class list scrolls only to a row that is out of sight.** What is opened or renamed comes into
  sight there, wherever that was started: the chat's own row, the class's row when a class is opened,
  the name field, a class that its new name has moved, and the open chat when a question puts it first. A hidden list that comes back shows the
  row of the open chat, or of its class. A row already in sight stays where it is, so what is pressed
  in the list does not move under the pointer. Deleting or moving a chat, an answer that comes in,
  another page of the same class, and choosing in Search what is already open do not scroll the
  list. A question that comes back when Fathom starts opens its chat before the chats are listed, so
  that chat's row can be out of sight. (`desktop/renderer/mount.ts`)
- **Only the window's own files are served.** The app's own list of served files decides what the
  page can load, and a test pins that every module loaded at run time is on it.
  (`desktop/main-page.ts`, `desktop/served-paths.test.ts`)

## Code files

- `desktop/renderer/index.html`: the page and its policy.
- `desktop/renderer/page.ts`: starts the page, wires the bridge's events and copies a selection.
- `desktop/renderer/mount.ts`: patches the page in place, so only what changed on screen is touched.
- `desktop/renderer/view.ts`: draws every screen from the window's state.
- `desktop/renderer/workspace.ts`: the window's state, and how each message changes it.
- `desktop/renderer/frame.ts`: the sidebars' first widths and their limits.
- `desktop/renderer/perform.ts`: the calls the screen makes (ask, guide, voice).
- `desktop/renderer/pacing.ts`: timed pauses between stages.
- `desktop/renderer/prose.ts` splits answers into paragraphs, code and lists. It also divides
  plain page text into the numbered lines the file and source readers share, keeping citation marks.
- `desktop/renderer/latex.ts`: finds the formulas in Claude's words, and reads one as plain text.
- `desktop/renderer/formula.ts`: draws a formula, or shows its text. `desktop/renderer/temml.d.ts` is the
  type of the part of Temml it calls.
- `desktop/renderer/pieces.ts`: where a long formula may break, and which parts scroll.
- `desktop/renderer/words.ts`: names the box each typed answer belongs to.
- `desktop/renderer/review.ts`: the state of a review, and how each message changes it.
- `desktop/renderer/suggest.ts`: suggested questions. A file name that only says what kind of file it is,
  which copy or when gives none. A range such as "chapters 1-6" or "pages 998 - 1024" stays whole, and one of weeks,
  lectures, sessions, classes or parts is left out whole.
- `desktop/renderer/palette.ts`: the command palette's search ranking, which orders its entries by
  how well they match what the person types.
- `desktop/renderer/contract.ts`: the type of the bridge's object, written out for the window.
- `desktop/renderer/style.css`: the app's look, the colours of the answer states included: the
  colour variables at the top of the file and the rules that colour the answer states.
- `desktop/renderer/fixtures/study.ts`: sample data for tests.
- Tests: `desktop/renderer/formula.test.ts`, `desktop/renderer/formulas-shown.test.ts`,
  `desktop/renderer/latex.test.ts`, `desktop/renderer/mount.test.ts`, `desktop/renderer/pacing.test.ts`,
  `desktop/renderer/palette.test.ts`, `desktop/renderer/perform.test.ts`,
  `desktop/renderer/prose.test.ts`, `desktop/renderer/review.test.ts`,
  `desktop/renderer/suggest.test.ts`, `desktop/renderer/workspace.test.ts`.
- `checks/window-redraw.test.ts` checks interactions and updates. `checks/window-layout.test.ts`
  checks layout and appearance. Node can run the two files in parallel. Both use the actions
  and stand-in bridge in `checks/window-browser/`. The windows of one file share one hidden Chrome
  with a temporary profile, and each window has a browser context of its own, so nothing one check
  leaves behind reaches the next. After a failed check that Chrome is stopped, and the next check
  starts another. Each Chrome is tied to the test process that started it and quits when that
  process ends, even when it is killed. A small helper started beside each Chrome
  (`checks/window-browser/profile-remover.ts`) removes that Chrome's profile folder from the temp
  folder once the test process is gone and Chrome has quit, so a run killed partway leaves no
  profile behind; it never stops Chrome's main process itself.
  `checks/window-browser.test.ts` checks both. Chrome starts with
  `--disable-backgrounding-occluded-windows`, so its page stays visible, and keeps answering, when
  the Mac's display turns off mid-run. A check can ask for scroll bars always shown or
  shown only while scrolling, as on a Mac with or without a mouse, whatever the Mac running it is
  set to; those windows share a Chrome started that way. The browser checks skip without Chrome; CI
  fails instead.
