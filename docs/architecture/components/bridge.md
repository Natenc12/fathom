# Component: bridge

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

The bridge is the only door between the window and everything that does work. On one side it
offers the window a fixed set of named calls. On the other it sends those calls, one JSON line at a
time, to the Python helper, and it starts the voice listener. It also opens the window itself, sets
its menu, and remembers where the window was, how wide its sidebars were, words not yet sent, and the
question or the files Fathom was closed on.

## How it connects

- **Window to bridge:** the preload script builds the `tutor` object with a fixed list of calls and
  puts it on the page. Each call is a named channel. The window can use nothing else.
- **Bridge to helper:** the main process starts the Python helper as a child process and talks to it
  over its standard input and output, one JSON line per request. Output that is not a reply is
  ignored.
- **Bridge to voice input:** it starts and stops the listener process.
- **Bridge to Claude's sign-in:** it starts Claude's own browser sign-in as a separate process, and
  ends it on Cancel, on quit or after 10 minutes.
- **Who may call:** only the app's own page may call the bridge. Each call is checked against the
  page that sent it.

## Key decisions and why

- **Isolation on.** The window runs with its own context, without Node access, and with the sandbox
  on. New windows are refused, and navigation outside the app's own page is blocked. This keeps a
  compromised page from reaching the file system.
- **The page gets only what it uses.** Of all the permissions a web page can ask for, it may only copy
  text; the microphone belongs to the separate voice listener. Before the page opens, its connections
  are pointed at an address that answers nothing and no name is looked up, because everything it shows comes from the app
  itself and its content policy does not cover every kind of connection.
- **Only the tutor's own page may call the tutor.** The window's calls are checked on each one, not
  only at start-up.
- **The end of an import comes after everything told about its files.** While the window is busy
  drawing, Electron can hand it the reply to a call before events that were sent earlier. The bridge
  sends one last event when an import ends, on the events' own way, and the preload holds the reply
  until that event is there. The window can then count the files that could not be added. The last
  event about a file that was added carries the id it is saved under and, if its name was taken by just one file, the id of that file, so the window can tell the new
  file from the one that already had its name.
- **One copy of Fathom at a time.** A second copy, also one in another folder, closes itself and
  brings the open window forward, so two never write the same kept words. If the first is already
  quitting, the second one opens again once it has ended. When Fathom's own folder cannot be written, it says
  so, because that also looks like a second copy. A copy run from a worktree has a folder of its
  own and opens beside the installed app.
- **Quitting leaves nothing running.** The window closes at once, and the app ends when everything
  it started has stopped. The helper gets three seconds to finish. Deletes still being
  saved, and the library file being packed, are waited for first, up to a minute: clearing the
  text of a very large class from the file can take longer than three seconds. Then it and every program it started are asked to stop, which is what ends Claude in
  the middle of an answer, and anything still running two seconds later is killed. The programs of a
  helper that ends first, or crashes, are ended the same way.
- **Python runs isolated.** The helper starts with isolated-mode and no bytecode writes, so the
  helper does not load stray files from the folder it runs in. That is the built app's helper; a
  dev run starts its own through `uv`, without either setting.
- **A dev run from a git worktree keeps its data there.** The app's data folder is redirected into
  the worktree's `.work` folder, and the helper refuses a library in the home folder outside the
  worktree. A dev run from an ordinary checkout has neither guard: it opens, and may move, the same
  library as the built app unless `GCT_LIBRARY` is set.
- **A built app does not open inside a git worktree.** Its helper would meet the worktree's guards
  on the library, the search model folder and Claude, whose advice needs shell settings that a
  Finder launch cannot give. So the app stops before its window, and its message asks for the app
  to be moved out of the worktree first.
- **The helper says where the library is.** File > Show library in Finder asks the helper which file
  it really uses, because the usual library can be in one of two places and a setting can name
  another. With no library there, a message says so. The bridge looks for itself only to tell whether
  someone is new: neither usual place holds anything and no setting names a file.
  `tests/desktop/test_usual_library.py` holds it to the helper's two places.
- **A library that has gone is said to be gone.** With nothing in either usual place, Home does not ask
  for a first class if there was a library before. It says the library Fathom used last isn't there any
  more, where Fathom looked, and that making a class starts a new, empty one. Fathom makes and moves
  nothing by itself, and until a class is made it keeps what was kept for the old library's classes. The
  bridge knows there was a library from a note in the window's own file, `window.json`, made the first
  time the usual library opens. Without that note it goes by what else was kept for the usual library:
  unsent words, a waiting question, files still to be added, or a copy from before an upgrade. Having
  opened Fathom before is not enough, since no class may have been made. (`desktop/library-before.ts`)
- **Window position is saved with a short delay.** The position is written 500 ms after the last
  change, and a window on a display that is no longer there is brought back on screen. The look, the
  sidebars' widths and whether the class list is hidden are in the same file, each kept when another is
  written. The file is private and replaced in one rename, like `question.json` below. A width outside its
  limits is refused, and one that is missing or wrong in the file is read as the first width.
  (`desktop/window-state.ts`, `desktop/renderer/frame.ts`)
- **A disk that cannot be written does not leave the app without a window.** At launch the app needs
  `preload.js` in its data folder. It is written only when it does not already hold this version's
  text, under another name first and then renamed, so a full disk never leaves half of it. If that
  fails, a message says what is wrong and the app quits. The window's position, look and sidebars
  are written the same way, and when they cannot be saved the student is told nothing.
  (`desktop/saved-files.ts`, `desktop/opening.ts`)
- **A question waiting for its answer is kept in a small file.** `question.json` sits beside the
  window's position in the app's own data folder. Each library has its own entry: the latest question,
  and under `others` the ones still on a card that were stopped, failed or not sent, and one that waits in a message box while
  another is asked. One marked `onCard` comes back on
  its card, not in the message box. A failed practice problem saved by an earlier Fathom, without that mark, is read as if it had it. Each keeps the time it was asked, also when the same words were asked in several new
  chats. A damaged one costs only itself. Each follows its class and its chat, and goes with them. Fathom writes
  a private file in the same folder and flushes it before replacing the previous file in one
  rename. A failed write leaves the previous questions intact. When no question remains, Fathom
  removes the file. A failure to save, clear or read a question shows a notice in the window.
  The helper can still save an answer in the three seconds after the window closes. At startup
  Fathom checks the chat, or the class's chats for a new question, for an answer saved since. So a question that failed in
  a new chat does not come back once the same words were answered in another new chat of that class.
  It checks each question by itself. One asked during this check is kept beside the others, and a class
  renamed meanwhile is looked up under its new name.
  (`desktop/kept-question.ts`)
- **When the window's page crashes, Fathom quits and opens again.** What quitting already takes care
  of then holds here too: a question without its answer is back in its box. Loading only the page
  again would leave it out of step with the answers and imports that are still running. The
  window is gone for as long as quitting takes, usually a second or two. If the page
  crashes again within a minute of that, a message asks whether to try once more or quit, so Fathom
  never opens in a loop. (`desktop/main-crash.ts`)
- **Files that were not added when Fathom closed are named at the next start.** `import.json` sits
  beside `question.json`, private in the same way, with an entry for each library. While files are
  being added it holds the class and the names of those still to come, and of those the window has
  waiting behind them for this or other classes, without their folders. When a waiting lot's turn
  comes, one write moves it from waiting to being added. Stop,
  and an import that ends while Fathom is open with none waiting, delete the entry; quitting, a crash or a helper that
  died leaves it. A Stop that does not get through brings it back for the lot that goes on. It also
  holds which files the class had when the lot began, asked of the helper just before the lot is sent,
  so a file that went in after all is known without comparing times. The next start deletes the entry,
  leaves out such a file, and says the rest once, also when other files were dropped before that.
  (`desktop/kept-import.ts`)
- **Files that were refused are kept until they are added or taken off the list.** The window tells the
  bridge which files each class's Files screen lists as not added, each time that changes, and the bridge
  writes their names and reasons in the same entry of `import.json`, without their folders. So a crash
  keeps them like a quit. Files a quit left out join them once the next start has named them. The bridge holds
  them until the window has asked for them, and leaves out those of a class the library no longer
  lists. A damaged one costs only itself. (`desktop/kept-import.ts`, `desktop/renderer/workspace.ts`)
- **Words typed but not sent are kept the same way, in `drafts.json`.** Each library has its own entry,
  with the words for each of its classes and the files picked for them. The page hands them over as they change; Fathom writes them
  once typing pauses for half a second, and at once when it closes. A save that failed is tried again
  when Fathom closes. The page asks for them before it
  first draws. Words of a class the library no longer lists are dropped. Files are kept by their id, so
  a renamed one stays picked and a deleted one is left out. Words kept by an earlier version, without
  files, still open. An answer being typed under a
  worked example, a practice problem or a review question is a line in the same entry, named by its
  class with its chat and reply, or its question and file. The next start drops those whose chat or
  file is gone. A Guide me with a step on screen is a line there too, named by its class and chat, or by its
  class alone with a number when its chat was never saved. It holds the question, the earlier hints and tries, the
  last step with its citations, the words not sent and the ids of the picked files. A guide that is damaged, or
  that another version saved in another form, or whose step has a number without its source, is left out, and the rest still opens. (`desktop/kept-question.ts`, `desktop/renderer/words.ts`)
- **A new library starts with nothing kept.** When the first class of a library is made, the bridge drops
  what was kept for the library before it at that place: the question, the typed words and guides, and the
  files still to be added or refused. The window drops them too. What was typed or asked since Fathom opened stays. A
  library that is only missing, on a disk that is not connected, or cannot be opened keeps everything.
  (`desktop/main-page.ts`, `desktop/kept-question.ts`, `desktop/kept-import.ts`)
- **A write that was cut off leaves nothing behind.** At the start the bridge removes the half-written files
  of its kept files and `window.json` from its folder once they are a minute old. A younger one may still be on
  its way to being saved by another copy of Fathom, so the bridge looks once more a little over a minute after
  the start. (`desktop/left-over.ts`)
- **A class just made has nothing from before it.** Its name was free, so the bridge and the window drop
  anything still kept under that name, on disk too. (`desktop/main-page.ts`, `desktop/kept-import.ts`)
- **All three files follow the class.** When the helper has deleted or renamed a class, the bridge drops or
  renames that class's question, typed words, guides, waiting files and refused files itself, whatever the page remembers, so a
  new class with an old name does not normally get them. The question, typed answers and guides also follow a moved chat and go with a deleted
  chat, and typed answers with a deleted file and a graded review question, also when the reply comes after the window has closed.
  (`desktop/main-page.ts`, `desktop/kept-question.ts`, `desktop/kept-import.ts`)
- **Helper requests are finished or refused, never lost.** A request that did not finish gets a
  clear "not finished" reply.
- **Space is given back after the delete, not during it.** The window hears that a class or file is
  deleted as soon as it is. Five seconds later, to let the window's own lookups pass, the bridge
  asks the helper to pack the library file, and asks again five seconds after each time it is put
  off. It asks once more after each start, when the pages still to be drawn are drawn, for a quit
  that came before the first ask. The window is not told how it went. (`desktop/main-helper.ts`)
- **The window closes before the helper stops.** As it closes, the window sends a delete that is
  still waiting for its Undo, so on quit the helper is stopped only once the window has closed.
  What was kept for a class, chat or file goes only when the helper says the delete is done, also when
  that answer comes after the window has closed. If the library refuses the delete, the class or chat
  comes back with its words.
- **A chat whose delete was not answered is looked up first.** Before the bridge sends the delete of a chat
  it notes the chat in `leaving.json`, private like the others, and takes the note away when the answer is
  in. A note still there at the next start holds back that chat's question and words. The window asks
  for them once the classes are listed. They come back if the library still lists the chat and are
  dropped if it does not. If the library cannot be read they wait for the next start. A new chat with that number starts empty.
  The rename of a class is noted the same way, with both names, because a force-quit can come after the library has the
  new name and before the bridge knows. The next start holds back that class's words, picked files,
  questions and guides until the classes are listed, and gives them back under the name the class really has. While the old name is still
  listed the note stays: a helper that a crash left running may do the rename later.
  Words typed in the class before then are saved with those held back, never in their place. A note goes
  when another class gets its new name.
  (`desktop/kept-question.ts`, `desktop/main-page.ts`)
- **A delete, rename or move still waiting at the end is saved.**
  The bridge tells the helper `quit` before it closes the helper's input, so a delete, rename or move
  behind an import or an answer is saved in the helper's three seconds, not lost.
  (`desktop/main-helper.ts`)
- **Claude's sign-in runs beside the helper, never through it.** The helper asks Claude for one thing at a
  time, and a sign-in can wait for minutes in the browser. So the main process starts
  `gct.providers.sign_in` as its own process group and holds its input open. That module watches
  its input, so the sign-in also ends if the app dies. Only one sign-in runs at a time: a second
  Sign in joins the first. Open the page again ends the running sign-in and starts a fresh one,
  because the address the program prints leads to a page that asks for a code to paste, and the
  window has nowhere to paste it. With no sign-in running it does nothing, and the window shows it
  only while one runs. Pressing it twice while the first sign-in stops starts just one replacement.
  Cancel and quitting wait for that same stop and prevent a pending replacement from starting.
  They end the whole process group, so nothing the program
  opened is left behind: each process is asked to stop, anything still running two seconds later
  is killed, and quitting waits until the whole group is gone. Exit code 0 means signed in;
  anything else, or 10 minutes, means it did not finish. The bridge reads none of the program's
  output, so no sign-in code or token passes through it. (`desktop/main-sign-in.ts`)
- **Claude being signed out is a kind of failure, not only words.** The helper marks such a
  failure, and the bridge turns it into the window's own sentence, which says what was not done, with
  a flag the window uses to offer Sign in, whatever the helper's text says.

## Code files

- `desktop/main.ts`: creates the window, starts the app, quits it.
- `desktop/main-helper.ts`: starts the helper and holds the calls that go to it.
- `desktop/main-page.ts`: serves the app's own pages and maps channel names to calls.
- `desktop/main-listen.ts`: the voice listener's process (see [voice input](voice-input.md)).
- `desktop/main-sign-in.ts`: Claude's sign-in process: one at a time, its time limit, Cancel and
  quit.
- `desktop/main-crash.ts`: opens Fathom again after the window's page crashed, or asks first.
- `desktop/main-process-group.ts`: ends a process together with everything it started.
- `desktop/preload.ts`: builds the `tutor` object.
- `desktop/preload-bridge.ts`: the channel names and the object's name.
- `desktop/menu.ts`: the application menu.
- `desktop/privacy.ts`: the two answers in the Help menu, what is sent to Claude and how to remove everything.
- `desktop/install.ts`: picks the setup (development or packaged), and the helper's and the
  sign-in's arguments.
- `desktop/window-state.ts`: saves and restores the window's position, its look and the sidebars'
  widths.
- `desktop/library-before.ts`: tells whether there was a usual library before.
- `desktop/left-over.ts`: removes half-written files at the start and once more a minute later.
- `desktop/private-file.ts`: writes a private file whole or not at all.
- `desktop/saved-files.ts`: does the same for the preload script, only when it changed.
- `desktop/opening.ts`: says in plain words why the app cannot open, and keeps one copy open.
- `desktop/kept-question.ts`: keeps the question that waits for its answer.
- `desktop/kept-import.ts`: keeps the names of the files still to be added, and of the refused ones with their reasons.
- Tests: `desktop/library-calls.test.ts`, `desktop/main-helper.test.ts`, `desktop/main-crash.test.ts`, `desktop/install.test.ts`,
  `desktop/main-sign-in.test.ts`, `desktop/menu.test.ts`, `desktop/privacy.test.ts`, `desktop/served-paths.test.ts`,
  `desktop/window-state.test.ts`, `desktop/saved-files.test.ts`, `desktop/opening.test.ts`,
  `desktop/kept-question.test.ts`, `desktop/kept-import.test.ts`.
