# Component: voice input

Layer 2 design doc. Part of the [overview](../overview.md).

## What it does

Lets the person speak a question instead of typing it. A small Swift program listens through the
Mac's speech recognition, streams the words it hears back to the app, and stops when told to, or by
itself when the speech recognition hears no speech at all or ends. The words land in the Ask box;
nothing is asked on the person's behalf.

## How it connects

- The window's voice button calls the bridge's start and stop calls.
- The bridge starts the listener as a child process and reads its output one JSON line per event.
- Each event is either the start of listening, a meter reading, a partial transcript, a final
  transcript, a quiet stop, or a failure. The bridge drops any reading that arrives after a stop.
- The listener is compiled into one program that carries its own property list, with the two privacy
  usage strings. The build step checks those strings are present.

## Key decisions and why

- **Audio never leaves the Mac.** Every request sets on-device recognition, and it never falls back
  to Apple's server recognition. This is a privacy promise the app makes to the person, so it is
  stated in the listener's own code and tested through its build.
- **Only the built app listens.** Voice input works only in the built Fathom app. In development the
  button explains this instead of starting a listener.
- **One session at a time.** Starting a new session ends the earlier one first, so two listeners never
  run at once.
- **Typing takes over.** Typing in the question box stops a session that is on. Words heard after
  that, including the last ones after a stop, are dropped, so they never replace what was typed.
  (`desktop/renderer/workspace.ts`)
- **The last words are waited for.** Pressing the microphone again before the last words of the
  dictation just stopped have come does not lose them: they still go into the box, and the next
  dictation goes on after them. (`desktop/renderer/workspace.ts`, `desktop/renderer/mount.ts`)
- **Silence is not an error.** When the person says nothing, the listener stops quietly. Only real
  failures are reported.
- **A change of microphone is never silent.** When headphones connect or a microphone is unplugged,
  the Mac stops recording. The listener goes on with the microphone the Mac now uses, or ends and says
  so.
- **A stop has a grace period.** The bridge asks the listener to stop, and ends it if it is still
  running after three seconds, by force after six. A dead listener is reported as stopped
  unexpectedly. Once it has ended, the words shown stay in the box as if typed, even if no last words
  came. (`desktop/renderer/perform.ts`)

## Code files

- `desktop/speech/listen.swift`: the listener: recognition, the event lines, and stopping.
- `desktop/speech/Info.plist`: the listener's identity and the two privacy usage strings.
- `desktop/main-listen.ts`: starts, stops and reads the listener's events.
- `desktop/packaging/speech-build.ts`: compiles the listener and checks its usage strings.
- Tests: `desktop/main-listen.test.ts`, `desktop/packaging/speech-build.test.ts`.
