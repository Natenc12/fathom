# Component: bridge

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

The bridge is the only door between the window and everything that does work. On one side it
offers the window a fixed set of named calls. On the other it sends those calls, one JSON line at a
time, to the Python helper, and it starts the voice listener. It also opens the window itself, sets
its menu, and remembers where the window was.

## How it connects

- **Window to bridge:** the preload script builds the `tutor` object with a fixed list of calls and
  puts it on the page. Each call is a named channel. The window can use nothing else.
- **Bridge to helper:** the main process starts the Python helper as a child process and talks to it
  over its standard input and output, one JSON line per request. Output that is not a reply is
  ignored.
- **Bridge to voice input:** it starts and stops the listener process.
- **Who may call:** only the app's own page may call the bridge. Each call is checked against the
  page that sent it.

## Key decisions and why

- **Isolation on.** The window runs with its own context, without Node access, and with the sandbox
  on. New windows are refused, and navigation outside the app's own page is blocked. This keeps a
  compromised page from reaching the file system.
- **Only the tutor's own page may call the tutor.** The window's calls are checked on each one, not
  only at start-up.
- **Python runs isolated.** The helper starts with isolated-mode and no bytecode writes, so the
  helper does not load stray files from the folder it runs in.
- **A dev run keeps its data in the worktree.** In development the app's data folder is redirected
  into the checkout's scratch folder, so a dev run never touches the packaged app's data.
- **A built app does not open inside a git worktree.** Its helper would meet the worktree's guards
  on the library, the search model folder and Claude, whose advice needs shell settings that a
  Finder launch cannot give. So the app stops before its window, and its message asks for the app
  to be moved out of the worktree first.
- **Window position is saved with a short delay.** The position is written 500 ms after the last
  change, and a window on a display that is no longer there is brought back on screen.
- **Helper requests are finished or refused, never lost.** A request that did not finish gets a
  clear "not finished" reply.

## Code files

- `desktop/main.ts`: creates the window, starts the app, quits it.
- `desktop/main-helper.ts`: starts the helper and holds the calls that go to it.
- `desktop/main-page.ts`: serves the app's own pages and maps channel names to calls.
- `desktop/main-listen.ts`: the voice listener's process (see [voice input](voice-input.md)).
- `desktop/preload.ts`: builds the `tutor` object.
- `desktop/preload-bridge.ts`: the channel names and the object's name.
- `desktop/menu.ts`: the application menu.
- `desktop/install.ts`: picks the setup (development or packaged) and the helper's arguments.
- `desktop/window-state.ts`: saves and restores the window's position.
- Tests: `desktop/library-calls.test.ts`, `desktop/install.test.ts`, `desktop/menu.test.ts`,
  `desktop/served-paths.test.ts`, `desktop/window-state.test.ts`.
