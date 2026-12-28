# imagii — Testing Guide

imagii ships five complementary test layers. Each catches a different
class of regression; together they make a clean `npm run verify`
followed by `npm run test:e2e:build` and `npm run test:media` enough
confidence to tag a release.

---

## Layer 1: vitest unit tests (`src/**/*.test.ts`)

**Run with:** `npm test` (or `npm run test:watch` for an interactive
re-run loop).

**Environment.** node, no DOM. Configured by `vitest.config.ts`.

**What it covers.**

- Every pure helper in `src/shared/` (path safety, filename templating,
  highlight scoring, caption parsing, validators, custom-preset
  parsing, project validation, chat-log parsing, window sizing,
  moodboard JSON parsing, search-result validation).
- The store-backed CRUD modules in `src/main/` — audio presets, video
  custom-export presets, moodboard collections, autosave write/read.
  These import `electron` so each test file mocks
  `app.getPath('userData')` to a per-test `mkdtempSync` and runs the
  real file IO against a tempdir.
- The ffmpeg/whisper cancel-helpers and accumulator caps. Long-running
  ffmpeg processes are not actually spawned in unit tests — instead we
  cover the cancel-when-empty path, the regex parsers (`parseEbur128`,
  `parseSrt`), the filter-string builders (`buildForceStyle`), and the
  pure path/duration helpers.
- IPC validator surfaces. `settingsKnownKeys.test.ts` and
  `searchValidate.test.ts` both lock the rejection classes (unknown
  key, hostile string, oversized payload) so a future refactor that
  loosens the gate breaks the build.
- **Structural checks over the renderer source** (round 23). No DOM
  means a mounted component can't be rendered here — but the questions
  the round-22 sweep found unanswered are answerable statically, and
  four tests in `tests/unit/` now answer them: `interactiveNesting`
  parses every `.tsx` with the TypeScript TSX parser and fails on a
  control nested inside another; `tutorialTargets` resolves every
  tutorial step's selector against the components its route can render;
  `hotkeyTable` requires each HotkeyOverlay row to be a real binding
  found in that route's tree or a listed mouse hint; `interactionWiring`
  pins that each control the sweep found orphaned is actually mounted.
  `routeSources.ts` (a helper, not a spec) does the import-graph walk
  they share. Round 52 added two more in the same style: `tutorialCopy`
  (every control a tutorial step names in 'single quotes' is a real label in
  the studio it is shown in, none of the words that were once wrong or were
  jargon comes back, a step is two short sentences with no number of its own)
  and `truthInCopy` (the six promises of T-85 — screened thumbnails, a
  reframe that follows action, a one-stop OBS replacement, a watermark on
  every export, an absolute "runs locally", "full app state" — stay out of
  the source and out of the guides). Two rules for this style: it cannot see conditional
  rendering, so a green run means "reachable", not "on screen"; and it
  reads source text, so **always run it against the broken state first**
  — `tutorialTargets` initially passed with both missing attributes
  deleted, because the tutorial definition files contain the selector
  strings and are reachable from every studio.

**Count.** 2731 tests across 136 files (T-148 grew `filters.test.ts`, and Layer 5 to 197 cases; T-147 added `windowsCheckout.test.ts`, which keeps the source buildable on Windows; round 62 added `audioPreviewIpc.test.ts` and grew `audio.test.ts` and `truthInCopy.test.ts`; round 61 added `src/shared/reframeLayout.test.ts`, `src/shared/markers.test.ts`, `src/main/ffmpeg/reframe.test.ts`, `src/main/recordings.test.ts` and `readEvenVolume.test.ts` for the stacked layout, markers, auto-saved recordings and Even volume, and grew `safeZone.test.ts`, `filters.test.ts`, `recordingStream.test.ts`, `presets.test.ts` and `ExportPanel.test.ts`; round 60 grew `templateTruth.test.ts`, `canvas.test.ts`, `canvasStore.test.ts` and `ProjectIO.test.ts` for the sample-text and Include-in-export rules; round 59 added `src/shared/undoHistory.test.ts`, the one gesture-coalescing helper every store now uses, and `audioStore.test.ts`; round 58, the 2026-12-22 review, added 25 files: the structural scanners `noRawColors.test.ts`, `inputClass.test.ts` and `accessibleMarkup.test.ts`, which read the renderer source; `shellHardening.test.ts` and `shellGuards.test.ts` for the main-process window and navigation guards; `project.test.ts`, `workingFiles.test.ts`, `assetStore.test.ts`, `autosaveSchedule.test.ts` and `replaceWork.test.ts` for project persistence; `videoJobs.test.ts`, `videoBatchCancel.test.ts` and `leftovers.test.ts` for the job lifecycle; `frame.test.ts`, `extract.test.ts`, `probe.test.ts`, `paths.test.ts`, `clip.test.ts`, `fonts.test.ts`, `clampDraft.test.ts`, `transportKeys.test.ts`, `recordingBitrate.test.ts`, `audioLufsClamp.test.ts`, `captionsCopySrt.test.ts` and `HookIndicator.test.ts`; the Layer 5 suite grew to 194 cases, 10 of them win32-gated drawtext pixel checks — round 57 added three files —
`src/main/ipc/videoCropPayload.test.ts`, the IPC gate on the crop that Compile and GIF now carry
(both handlers driven through a captured `ipcMain.handle` with the runners mocked: ten malformed
crops refused before ffmpeg is spawned, a good one handed through untouched), and
`src/main/ffmpeg/concat.test.ts` / `gif.test.ts`, the pure per-segment and GIF filter builders —
and grew `filters.test.ts` (`cropToFrame`, the one crop chain three runners share),
`validators.test.ts` (`assertOptionalCropRect`), and `presets.test.ts` / `clipKit.test.ts`, whose
verdicts now take the clip: the size check against the crop's frame, and every length at the clip's
speed (T-96, T-97); round 56 added four files —
`src/renderer/src/components/AppToaster.test.tsx`, which pins the toast card click-through (see
the 2026-10-09 T-92 entry in `LESSONS_LEARNED.md`);
`tests/unit/copyConventions.test.ts`, the T-92 copy scan: it parses every renderer
source with the TypeScript parser, takes the strings a person reads (JSX text, copy
attributes and properties, toast and `confirm` arguments, the strings a JSX
expression chooses between — `tests/unit/renderedStrings.ts`, a helper, not a spec)
and fails on a retired name, a `(s)` plural, an unspaced unit, a cut-short word, a
lowercase button or panel header, a bare "Show" button, an "Esc" / "Done" dismiss
button, a trailing period on a one-sentence result toast and the other rules in
`docs/BRANDING_GUIDE.md` "Copy conventions"; it pins `countOf` at every site that once
hand-wrote a plural, and its discrimination block runs the scanner over the copy that
shipped (35 failures against HEAD before the sweep). `src/renderer/src/lib/savedToast.test.tsx`
reads the element tree of a `toast.success` (the renderer has no DOM here) to prove an
action toast lasts 8 s and names "Show in folder"; `src/shared/units.test.ts`, the fps
formatter — and grew `highlights.test.ts` (the 0-100 score, old vs new),
`customPresets.test.ts` (`normalizeBitrate` / `formatBitrate`), `presetTablesInSync.test.ts`
(fps in both tables) and `interactionWiring.test.ts`; round 55 added eleven files — `src/shared/audioPreset.test.ts`
and `PresetPanel.test.ts`, the T-90 old-shape preset fixture driven through the real
store (the cut times an older build saved must not come back); `fixPatch.test.ts`, all
18 answer combinations held to the patch the wizard applies; `src/shared/audio.test.ts`;
`src/main/ipc/audioSaveFormat.test.ts`, the real save-dialog handlers (AAC asks for
`.m4a`, the re-attach `mp4` no longer throws); `tests/unit/audioStudioCopy.test.ts`, a
syntax-tree scan for engineer's words in anything Audio Studio shows;
`src/shared/canvas.test.ts`; `canvasStore.test.ts`, a retyped placeholder stops being a
hint; `templateTruth.test.ts`, every template and asset card checked against its own
data; and `src/main/imageSave.test.ts` plus `src/main/ipc/image.test.ts`, the
renderer-to-disk trust boundary and the one-dialog-per-set contract — and grew
`chain.test.ts` (the mains frequency), `presets.test.ts`, `LevelsPanel.test.ts` (every
picker row round-trips) and `ExportDialog.test.ts` (hint nodes hidden for the capture,
the output readout); round 54 added four files —
`src/renderer/src/modules/record-studio/devices.test.ts`, the T-88 device scan
against a fake `mediaDevices` that rejects a missing kind the way the real one
does, so a combined probe fails it; `saveCard.test.ts`, the post-Stop card's
copy and Discard availability per state; `src/main/sidecars/paths.test.ts`, the
captions engine found under either of its two names; and
`src/main/sidecars/captionsProgress.test.ts`, the real `runTranscribe` and
`runBurnIn` driven through a fake child to prove that no progress number is
invented and that a burn says whether it was captioned — and grew
`captions.test.ts` (the size derivation, the phase labels, the toasts),
`recordingCancel.test.ts` (the save dialog's title), `truthInCopy.test.ts` and
`interactionWiring.test.ts`; round 53 added two files — `src/renderer/src/modules/video-studio/PostChecklist.test.ts`, the T-87 cross-product of every title starter (patterns x verbs x subjects) with its article and placeholder checks, and `tests/unit/releaseWorkflowShape.test.ts`, which pins the release workflow's `on:` block to `workflow_dispatch` and a `v*` tag push; round 52 added six files —
`src/shared/watermark.test.ts`, the one constructor of a `WatermarkSpec` that
the Export panel and Clip Kit now share, fed the untrusted values a settings
file can hold; `clipKit.test.ts`, the jobs Clip Kit queues (the saved watermark
on all five, the vertical-source YouTube Short swap) and its one long-clip
question; `tests/unit/clipKitWatermark.test.ts`, those jobs followed into main's
real filter graph; `useTutorial.test.ts`, the target-gating rule as two pure
functions against a fake page; and the two structural files named above;
round 51 added four files —
`src/main/ffmpeg/cancelSentinel.test.ts`, the table that drives twelve real
cancellable runners (video export, GIF, compile, PiP, reframe, highlight
scan, audio export and re-attach, caption burn-in, transcription, convert,
frame extract) against a fake child and asks, for every way the app can stop
each one under both exit shapes a SIGKILL produces, that the rejection is the
cancel sentinel — and that the same exit nobody asked for is not; plus the
superseded hook analysis, the model download and the convert subclass;
`src/shared/cancel.test.ts`; `src/shared/userFacingError.test.ts`, the helper
every renderer `catch` goes through, exercised on the real strings main
produces wrapped the way Electron wraps them; and
`tests/unit/failurePathLanguage.test.ts`, a TypeScript-AST scan of the renderer
that fails on a `catch` reading its variable's `.message` or a `toast.error`
handed one, lists every site that must stay routed through the helper, and
proves on a bad snippet that the scanner itself discriminates — and grew the
`applyProject` block in `ProjectIO.test.ts` (each studio's failure leaves the
others applied), the `describeImportError` table for both importer kinds, the
rewritten search notice in `duckduckgo.test.ts` / `search.test.ts`, and the
rejected-search case in `referencesStore.test.ts`; round 50 added three files —
`presets.test.ts`, the first unit test of `evaluateSuccess`, the export
grid's per-platform verdict, now with reason-specific labels;
`ExportPanel.test.ts`, the first for `findSafeZoneIssues`, now read against
a clip's effective frame (it imports the component module directly, which
works under the node config because nothing renders); and
`src/shared/plural.test.ts` — plus the T-83 crop-chain block in
`filters.test.ts`, `cropFrameSize` / `outputSourceRect` in
`safeZone.test.ts`, and the T-94 pristine-predicate table and
scanner-action block in `videoStore.test.ts`; round 49 added
`src/shared/captions.test.ts` — the T-81 `shiftSrtToRange` cases plus
`tsToSeconds`, which moved there from `whisperManager.test.ts` along with
its helper, a first unit pin for `escapeSubtitlesPath`, and the
shifted-copy naming/sweep agreement —, the T-82 cut-expression block in
`chain.test.ts`, `assertOptionalTimeRange` in `validators.test.ts`, the
handler-level `src/main/ipc/captionsBurnIn.test.ts` (the first IPC handler
test that drives a captured `ipcMain.handle` with the runner mocked, to
prove "rejected before any work"), and the captions-family case in
`tempCleanup.test.ts`, whose userData folders are isolated through a
`setUserDataDirForTest` seam the way its tmpdir families are isolated by
`TEMP_SUBDIRS`; round 48 added the T-80
`endsGestureOnPointerUp` block to `videoStore.test.ts` — a pure
predicate, which is why the DOM question "does a caret click end the
undo gesture" is answerable here at all — and rewrote the T-29
clear-vs-trim block in `moodboard.test.ts` as the clear's own, T-79
having removed the budget it was trimming against).
Fresh-run time on a
mid-range laptop: ~7 seconds. (The count moves most rounds; treat the
`npm run verify` output as the source of truth and this line as the
last-updated marker.)

**Adding a test.** Drop `foo.test.ts` next to `foo.ts`. Vitest picks it
up automatically. If the module under test imports `electron`, see
`src/main/audio/presets.test.ts` for the `vi.mock('electron', …)`
pattern.

---

## The interaction-coverage bar

Standing owner directive (2026-08-14, see CLAUDE.md): every interactive
element is driven to its real end state by a test, or has an explicit
disposition row in `docs/INTERACTION_COVERAGE.md`. Layer 2 is where most
of that lives; elements whose end state crosses an OS boundary are
covered at the deepest reachable layer instead and the ledger says so.

## Layer 2: Playwright Electron smoke (`tests/e2e/smoke.spec.ts`)

**Run with:** `npm run test:e2e` (after `npm run build`), or
`npm run test:e2e:build` for the one-shot variant.

**Environment.** The real built Electron app, launched via
`@playwright/test`'s `_electron` driver against a hermetic
`userDataDir` pre-seeded with `welcomeSeen: true`.

**What it covers.**

- App launches without throwing.
- Home page renders with all five NavCards visible (Record, Video
  Studio, Audio Studio, Stream Graphics, References).
- Each NavCard routes to its studio.
- Every studio renders without throwing in its initial state.
- HomeLink works from every studio.
- A PNG screenshot of each route lands in `tests/e2e/screenshots/` for
  visual review.

**What it deliberately doesn't cover.** Media processing flows. Spawning
ffmpeg on a CI runner is slow and flaky; the unit layer covers the
pure parts and the cancel contract. The smoke verifies "did the app
get built correctly and reach every studio" — not "did a 90-minute
reframe finish".

**Why not in `npm run verify`.** E2E requires the `out/` build
artifact. `verify` is the fast pre-commit pass (~10 seconds total);
the E2E layer lives behind `npm run test:e2e:build` for release smoke
(~30 seconds for build + 6 seconds for the spec).

**Adding an E2E case.** Drop `*.spec.ts` into `tests/e2e/`. Keep the
launch hermetic (`os.tmpdir()` userDataDir + cleanup in a `finally`)
so concurrent runs don't collide.

**Two shared helpers, and the rule for each** (the specs are not
typechecked by `npm run verify` — `tsconfig.*.json` cover `src/` only —
so these conventions are held by review and by the suite itself):

- **Every synthetic mouse gesture goes through `tests/e2e/drag.ts`**
  (`dragTo` / `dragThrough`), never raw `mouse.down` + `mouse.move` +
  `mouse.up`. The helper's header explains the crossing-event race it
  closes; what a caller owes it is the `extent` — a read of what the
  app DRAWS while the button is down (the region's right edge, the
  node's `x`, the rnd box's width) and the value it has to reach. A
  gesture that must commit NOTHING is the one legitimate omission. Any
  coordinate the gesture is planned from is polled until it is a real
  number first: a box read before the surface lays out plans the whole
  drag against nothing and fails ten seconds later as `last read: NaN`
  (T-62).
- **Toasts are recorded, never polled for**, via
  `tests/e2e/toastLog.ts` (`installToastLog` before the action,
  `readToastLog` at the assertion; `readToastEntries` adds whether the toast
  drew a status icon, because a cancel in a red `toast.error` carries the
  right words and is still wrong — T-84). It records
  `[data-rht-toaster] [role="status"]` — react-hot-toast's own message
  node inside its own container — so the log holds toasts and nothing
  else. The wide version this replaced logged every element mounted
  under `<body>`, which meant a route change logged a studio's entire
  panel copy as one entry and `toContain` / `toEqual([])` assertions
  were quietly answering questions about the page (T-70).

**One house pattern from round 57** (T-96 needed an end state no filename shows):

- **Decode the output and count a colour.** `video-pipelines.spec.ts`'s `redPixelCount(file, t)`
  has the bundled ffmpeg write one frame of a GIF or MP4 as raw `rgb24` and counts the strongly red
  pixels. A source with a red block the drawn crop excludes turns "did the crop reach the GIF /
  the compilation" into `0` versus `> 5000`, and the same run's other half (an uncropped clip, or the
  crop cleared) is the control. It was written red-first against the HEAD build
  (`Received: 58549` red pixels in the cropped half of a compilation). Layer 5 asserts the same facts
  with a square marker; the E2E version proves the control the person actually pressed reached them.

**Two house patterns from round 56** (T-92 needed a toast that outlives its default and a button
whose end state is Explorer):

- **Wait past the default to prove a duration.** `expectRevealToast` (video-pipelines.spec.ts)
  finds "Show in folder" on a success toast, waits 3.5 s (react-hot-toast's success toast lasts 2 s)
  and asserts the button is still there — the one place a fixed wait IS the assertion. It was
  written red-first (`"Show" is still there 3.5 s later` against the old build).
- **Stub the shell in MAIN and read what it was handed.** `tests/e2e/shellReveal.ts`
  (`stubShellReveal` / `readRevealCalls`, shared by record.spec.ts, audio.spec.ts and
  video-pipelines.spec.ts) replaces `shell.showItemInFolder` and records its argument, so every
  "Show in folder" button is driven to its real end state — the exact file the job wrote — without
  an Explorer window. `expectToastClickThrough` presses a point on a live toast's own padding and
  reads where the click LANDED through a capture listener that swallows it, so the control beneath
  can be proven to receive the click without being pressed. An accessible name or description is asserted with `toHaveAccessibleName` /
  `toHaveAccessibleDescription`; a tile that holds a checkbox is found by that checkbox, not by its
  text.

**Two more house patterns from round 55** (T-91 needed a save that can be canceled, and
T-90 a frequency a string test cannot vouch for):

- **Stand in for the OS dialog in MAIN, answer it both ways, and read the folder.**
  `image.spec.ts`'s `installSaveStub` replaces `dialog.showSaveDialog` and
  `showOpenDialog` and records every call; `answerDialogs` flips the next answer between
  save, cancel and "a folder that is gone". The assertions are on files in a temp
  directory and on the toast log, so "a canceled save raised no toast and wrote
  nothing" is a state the suite can reach. (The old `<a download>` path was driven
  through `will-download`, which cannot be canceled from a test — that is how the
  cancel bug survived.) A folder has no order: tests that save a set key the files by
  name, never by position.
- **Measure the frequency, not the filter string.** The Layer 5 hum case exports a
  pure tone per frequency (50, 60, 100, 120, 1000 Hz) through each mains setting and
  asserts the tone's own level, so "the 50 Hz notch is at 50" is a drop of 20+ dB on
  the 50 and 100 Hz tones and under 1.5 dB on the others. It was written red-first
  against the fixed-60 chain (`dropped 0.1 dB`).

**Three more house patterns from round 54** (T-88 and T-89 needed states the
container cannot produce on its own):

- **Hold the native dialog open to make a state assertable.** `stubSaveDialog`
  (record.spec.ts) records the options the OS dialog would have been opened with
  and can delay its answer. The card the renderer shows while a save is pending
  is on screen for exactly that long, so its per-state copy (and the dialog's own
  title) is readable without racing a copy that takes milliseconds.
- **Count the calls instead of guessing what a click did.** A wrapper around
  `navigator.mediaDevices` installed in the page (`spyOnDeviceScans`) turns "did
  Refresh re-run the device scan?" into a number the test can read before and
  after. Stubs for a device that is "plugged in" are installed AFTER the spy so
  they delegate to it, and `unstubDevices` puts the originals back.
- **Drive a renderer listener from MAIN on the real channel.** The captions
  progress row is only ever fed by `captions:progress` messages; with no whisper
  binary the engine cannot produce them, but
  `BrowserWindow.getAllWindows()[0].webContents.send('captions:progress', …)`
  from `app.evaluate` runs the same preload listener and the same render a real
  transcription would. The same trick replaces an `ipcMain` handler
  (`removeHandler` then `handle`) to make the renderer's real `catch` see a
  rejection shape that main never produces on its own.

**A picture the RENDERER has to load cannot come from the test's HTTP
server.** `index.html`'s CSP allows `img-src 'self' data: blob: https:
imagii-file:` — no plain `http:` — so the local server that proves a
MAIN-process fetch (the T-28 first-save test) is the wrong harness for
a fixture the tile itself loads. A `data:` URL carrying the same real
bytes is: it decodes, `naturalWidth` still discriminates, and live
`https:` thumbnails stay HL-network (T-79's fallback test).

**A unit test that asserts an exact count over a shared tmpdir clears
every family the function scans, not just the ones it writes to.**
`tempCleanup.test.ts` cleared `imagii-audio` and `imagii-concat` while
`pruneStaleTempFiles` also scanned `imagii-import`, so `npm run
test:media` (whose linux mpegts pin can crash a convert child
mid-write) followed by `npm test` failed on a test that had nothing to
do with either. The list is derived from the function's own
`TEMP_SUBDIRS` now, so a family added later is isolated on the same
commit (T-67).

---

## Layer 2.5: real-media integration (`tests/integration/media.spec.ts`)

**Run with:** `npm run test:media` (~90 seconds).

**Environment.** node + the real bundled ffmpeg/ffprobe binaries. No
Electron, no DOM. Configured by `vitest.integration.config.ts` so it
stays out of the fast `verify` pass.

**What it covers.** The layer every other layer stops short of: it
drives the actual production job runners (`runExportJob`,
`runAudioExport`, `runGifExport`, `runAudioMux`, `runAudioReattach`,
`runBurnIn`) against tiny generated
sources and asserts on the bytes that come out — dimensions, codecs,
faststart atom order, two-pass loudnorm accuracy (±1 LU), sidechain
ducking depth (measured through a bandpass isolate), cut-region
durations, and subtitle-path escaping against ffmpeg's real filtergraph
parser. Since T-60 it also runs two concurrent encodes and cancels one,
because "which process did the SIGKILL reach" is a question no fake
child can answer.

**Why it exists.** Round 18 proved the gap: three shipped features
(autoZoom, sidechain ducking, parametric denoise) had filter strings
that passed every string-shape unit test and were rejected by ffmpeg at
runtime, 100% of the time. A unit test can pin what we *think* the
filter should say; only real ffmpeg can pin that it *parses and runs*.

**Per-platform cases.** ffmpeg-static ships binaries from different
upstream builders per platform, so some evidence is only obtainable
where the product ships. Two capability gaps are gated here today: the
linux binary SIGSEGVs on mpegts input, and it has no `drawtext` filter
at all, which is the only filter a watermark or a text overlay
produces. Both follow the same shape — `it.skipIf(process.platform
!== 'win32')` positives, plus a **linux pin that fails the moment the
capability appears**, so an ffmpeg-static upgrade forces the gate to be
lifted instead of leaving dead coverage behind.

T-85's Clip Kit case has the same two halves, driven through the job the
kit REALLY builds (`buildKitQueue`, imported from the renderer — the module
is pure): a win32 positive that the saved corner is painted and a kit with no
saved watermark stays flat, and a linux pin in which the same kit job fails at
`drawtext` WITH the watermark and encodes a 1080p file WITHOUT it — two jobs
that differ in exactly one field, so a kit that drops the watermark fails the
first assertion.

A gated positive is not the only option, though: where what is under
test is an ARGUMENT rather than the filter itself, a stand-in runs
everywhere. T-74's `exportWithDrawboxStandIn` drives the real
`runExportJob` with `drawtext` swapped for `drawbox` — same `enable`
expression byte for byte, same x/y and colour, same `-ss`-before-`-i`
command — so the clip-relative overlay window is proven on the linux
binary that has no drawtext at all. Substitute the NAME, never the
argument under test, or the test stops being about the product.

The release workflow
(windows-latest, the de facto Windows CI — see the 2026-08-15 lesson)
runs `npm run test:media` after `verify`, which is where those gated
tests actually execute; nothing else in the project runs them.

**Adding a case.** Generate sources in `beforeAll` with lavfi
(`testsrc2`, `sine`, `anoisesrc`), drive the real exported function, and
assert with `ffprobeJson`/`measureLufs`/`bandMeanVolume` helpers already
in the spec.

**Assert content at an offset, not just lengths.** Round 49's two bugs
(T-81 captions, T-82 re-attach after a cut) each produced a valid file of
a plausible length that was wrong only away from the origin, and T-82's
`-shortest` made the video and audio durations EQUAL on the bug, so a
duration check passed it. The fixtures that catch this are
self-describing ones: the flat-gray source (an untouched region is exactly
flat, so "is a caption painted at this instant" is a luma-spread read of
0 vs > 100) and the ramp (every frame's luma is 12 x its own source
second, plus one loud audio burst, so "which part of the source is under
this sound" is arithmetic). Cut at an offset, never from 0.

**Assert what an output LEFT OUT, with the control beside it (T-96).** Round 57's
Compile and GIF both ignored a clip's crop and produced a file that was the right size,
length and codec, so none of the dimension or duration checks that were already there could
see it. The fixture carries a RED block that every crop excludes and a white square at every
crop's centre; the output is decoded and three pixel facts are read (no red at all, a square
marker, the hand-derived size), and the same call UNcropped sits beside it in the same test
and must still contain the red. A test that asserts only the absence passes when the marker was
never visible. When several runners share one rule (`cropToFrame` has three callers) mutate
each path alone: dropping the stage from Compile alone must fail the Compile cases and leave
the GIF ones green, and the reverse.

**A stretch passes every container check — measure a shape whose truth you
know.** Round 50's T-83 shipped a manual crop squeezed 2-3x on one axis
inside files whose dimensions, codec, SAR and duration were all correct, so
nothing ffprobe can say would have caught it. The fixture is a black frame
carrying one white SQUARE; the export is decoded whole and the square's
bounding box is measured from the pixels (square within 3%, the hand-derived
scale, centered). Two rules: derive the expected scale from the geometry of
the request ("the crop's full height maps onto 1920 px"), never from the
filter string under test; and keep a control whose shape already matches the
preset, so a fix that over-crops cannot pass.

---

## Layer 3: emoji guard (`scripts/check-emoji.mjs`)

**Run with:** `npm run check:emoji` (wraps into `verify`).

**What it covers.** Source files under `src/renderer`, `src/main`, and
`src/shared` are scanned for emoji + pictograph glyphs. Two
typographic glyphs are allowlisted (`✕`, `✓`); everything else fails
the build. Test files are excluded because they legitimately contain
emoji fixtures to prove the app strips them.

**Why it exists.** `docs/STYLE_GUIDE.md` requires every icon to come
from `<Icon name="…" />` — emoji render inconsistently across OSes
and themes. A deterministic grep is the only reliable gate.

**Adding to the allowlist.** Edit `ALLOWED` in
`scripts/check-emoji.mjs`. Default: don't.

---

## Layer 4: per-round LESSONS_LEARNED + regression test pairing

Each bug round adds a dated section to `docs/LESSONS_LEARNED.md`
above the prior round. Every bug entry follows the same shape: **Bug
/ Root cause / Fix / Test / Lesson**, where `Test` cites the file:test
that pins the regression in.

Two outcomes:

1. The lessons doc becomes a searchable index of "we've seen this
   pattern before — here's the file that catches it now."
2. A reviewer can confirm a fix landed correctly by grepping for the
   cited test name; if it doesn't exist or doesn't fail without the
   fix, the entry is incomplete.

Round 17's entry is at the top of `docs/LESSONS_LEARNED.md`.

---

## Troubleshooting

**Playwright complains `out/main/index.js` missing.** Run
`npm run build` first, or use `npm run test:e2e:build`.

**Playwright spec hangs at "waiting for first window".** Electron
cold-start on an underpowered CI box can blow past 30s. The smoke
timeout is 60s; bump it in `playwright.config.ts` if your runner is
slower, but check whether the build artifact is actually present.

**A unit test passes locally but fails in CI.** Most common cause is
a leftover tempdir from a prior aborted run colliding with a fresh
`mkdtempSync`. Each test should use a per-test directory and clean it
up in `afterEach`; check that pattern if you see flakes.

**Emoji guard fails on a glyph that renders identically everywhere.**
Add it to `ALLOWED` in `scripts/check-emoji.mjs`. Reasonable
candidates: typographic glyphs in the U+2300–U+27BF range that aren't
emoji presentations.
