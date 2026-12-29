# Component: packaging

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

Builds the Mac app from the repository and proves the built copy works. It decides which parts of
the window's code ship, refuses a build in a git worktree unless its search model folder is inside the worktree's `.work` folder, checks the built app
for forbidden files, and proves that its own Python has the pinned packages, that the search model it
carries runs, and that a class is still there after the helper restarts.

## How it connects

- The build step is run by the owner's build command, `npm run build-app`.
- It compiles the voice listener, and it checks the listener's two usage strings are present.
- It copies the Python package and the search model into the app.
- The proof step starts the built helper on a throwaway library, makes a class, restarts the helper
  and checks the class is still listed. It adds no file and asks no question.

## Key decisions and why

- **Only the app's own code ships.** Tests, fixtures, the packaging code and the speech source stay out
  of the window's shipped files.
- **A build in a git worktree is refused unless `GCT_MODEL_DIR` names a folder inside its `.work`
  folder.** The build then never reads or fills your own model folder. The model is pinned, fetched and
  checked by the build; a build that cannot get it stops with a message.
- **One Node library ships.** The window loads Temml, which draws formulas, from
  `node_modules/temml` beside its own code. The build copies its one code file, its `package.json` and
  its MIT licence there. If the installed version is not the one `package-lock.json` pins, the build
  installs the Node packages first, and the proof checks that the app holds that version and nothing
  else from Node.
- **Forbidden paths are checked in the built app.** The proof fails if the built app contains the
  checkout, any build folder, or the person's home folder.
- **The proof uses a made-up class and names the stand-in.** Its library is a throwaway file and its
  provider setting is the free stand-in, so it never calls Claude and never touches the owner's
  library.
- **The proof starts the app's Python from a copy moved out of the build folder.** A built app does
  not open inside a git worktree, so its checks run where a person would open it.
- **Electron's developer switches are off in the built app.** Electron ships with switches meant for
  developers. The build turns off the three that Fathom does not need, and the app ignores the two
  debugging options that have no such switch. That changes signed code, so the build signs the app
  again, for this Mac only (an ad hoc signature, not notarized). The signature now covers the whole
  app, so macOS may treat a build with changed contents as a new app and ask for the microphone and
  speech recognition again.
- **The built app is not opened by an automated run.** Opening it would show a window on the owner's
  screen, so tests run without one. The proof does start its Electron, in a copy whose own code is
  swapped for a few lines that open no window, because a wrongly signed app would not start at all.
- **Parts of this are not unit-tested.** The build, clean and proof scripts have no test file of their
  own; the proof run is their check.

## Code files

- `desktop/packaging/build-app.ts`: builds the app.
- `desktop/packaging/clean-build.ts`: builds the app from a fresh clone of the code git tracks, moves the
  clone, and checks the built app still passes its proof. A build whose checks fail leaves the earlier app as it was.
- `desktop/packaging/prove-app.ts`: runs the proof on the built app.
- `desktop/packaging/electron-package.ts`: tells whether the installed Electron and Temml are the versions `package-lock.json` names. If not, the build installs the Node packages first.
- `desktop/packaging/harden.ts`: turns off Electron's developer switches, makes the app readable by every account and
  changeable only by its owner, signs it and tries starting it.
- `desktop/packaging/inspect.ts`: checks the built app for forbidden files.
- `desktop/packaging/layout.ts`: decides which window files ship, and copies Temml.
- `desktop/packaging/model-folder.ts`: refuses a build in a git worktree unless `GCT_MODEL_DIR` is inside its `.work` folder.
- `desktop/packaging/speech-build.ts`: compiles the voice listener.
- Tests: `desktop/packaging/electron-package.test.ts`, `desktop/packaging/harden.test.ts`, `desktop/packaging/inspect.test.ts`, `desktop/packaging/layout.test.ts`,
  `desktop/packaging/model-folder.test.ts`, `desktop/packaging/speech-build.test.ts`.
