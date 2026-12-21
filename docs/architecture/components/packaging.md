# Component: packaging

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

Builds the Mac app from the repository and proves the built copy works. It decides which parts of
the window's code ship, refuses a build in a git worktree unless its search model folder is inside the worktree's `.work` folder, checks the built app
for forbidden files, and runs a small end-to-end proof against a fixture class with the stand-in model.

## How it connects

- The build step is run by the owner's build command, `npm run build-app`.
- It compiles the voice listener, and it checks the listener's two usage strings are present.
- It copies the Python package and the search model into the app.
- The proof step starts the built helper on a fixture class and checks the library it writes.

## Key decisions and why

- **Only the app's own code ships.** Tests, fixtures, the packaging code and the speech source stay out
  of the window's shipped files.
- **A build in a git worktree is refused unless `GCT_MODEL_DIR` names a folder inside its `.work`
  folder.** The build then never reads or fills your own model folder. The model is pinned, fetched and
  checked by the build; a build that cannot get it stops with a message.
- **Forbidden paths are checked in the built app.** The proof fails if the built app contains the
  checkout, any build folder, or the person's home folder.
- **The proof uses a fixture and the stand-in.** The end-to-end proof uses a made-up class and the
  free stand-in, so it never calls Claude and never touches the owner's library.
- **The proof starts the app's Python from a copy moved out of the build folder.** A built app does
  not open inside a git worktree, so its checks run where a person would open it.
- **The built app is not opened by an automated run.** Opening it would show a window on the owner's
  screen, so tests run without one.
- **Parts of this are not unit-tested.** The build, clean and proof scripts have no test file of their
  own; the proof run is their check.

## Code files

- `desktop/packaging/build-app.ts`: builds the app.
- `desktop/packaging/clean-build.ts`: builds the app from a fresh clone of the code git tracks, moves the
  clone, and checks the built app still passes its proof. A build whose checks fail leaves the earlier app as it was.
- `desktop/packaging/prove-app.ts`: runs the end-to-end proof on the built app.
- `desktop/packaging/inspect.ts`: checks the built app for forbidden files.
- `desktop/packaging/layout.ts`: decides which window files ship.
- `desktop/packaging/model-folder.ts`: refuses a build in a git worktree unless `GCT_MODEL_DIR` is inside its `.work` folder.
- `desktop/packaging/speech-build.ts`: compiles the voice listener.
- Tests: `desktop/packaging/inspect.test.ts`, `desktop/packaging/layout.test.ts`,
  `desktop/packaging/model-folder.test.ts`, `desktop/packaging/speech-build.test.ts`.
