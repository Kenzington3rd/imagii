# imagii — Style Guide

Code-level conventions for the imagii renderer and shared code. The
**visual** system is in `DESIGN_GUIDE.md`; this document is about how
the code is written. The `design-reviewer` agent enforces it.

---

## The no-emoji rule

**No emoji in the UI.** Emoji pictographs render differently on every OS
and every OS version — a 🎬 is not the same glyph on Windows 10,
Windows 11, and macOS, and some render in color, some in monochrome.
That inconsistency is unacceptable for a polished product.

Replace every emoji with the `Icon` component:

```tsx
// Wrong
<button>💾 Save project</button>
const LABELS = { overlay: '🎮 Overlays' }
toast('Done', { icon: '🗑' })

// Right
<button className="inline-flex items-center gap-1.5">
  <Icon name="save" size={15} /> Save project
</button>
const LABELS = { overlay: 'Overlays' }            // icon rendered separately
toast('Done', { icon: <Icon name="trash" size={18} /> })
```

**Allowed:** geometric typographic glyphs that render identically
everywhere — `✕` (close), `·` (separator), `–`/`—` (dashes), `→`/`←`
inside body copy. These are punctuation, not emoji. For *new* close
controls prefer `<Icon name="close" />`; existing `✕` buttons are fine.

**Enforcement:** a `PreToolUse`/`Stop` hook (see `.claude/settings.json`)
greps `src/` for emoji ranges on every change. CI-style: if it fires,
the emoji must be removed before the change is considered done.

---

## The Icon system

One icon set: `components/Icon.tsx`. Inline SVG, 24×24 viewBox, 2px
strokes, `currentColor`.

- Add an icon by adding a key to the `IconName` union and a path to
  `ICON_PATHS`. TypeScript's `Record<IconName, JSX.Element>` guarantees
  every name has a path.
- Never inline a one-off `<svg>` in a component. Never use an `<img>`
  for an icon. Never use a glyph character where an `Icon` fits.
- Decorative by default (`aria-hidden`); pass `title` for a meaningful,
  labelled icon.

---

## Shared affordances

Repeated UI is a component, not copy-paste:

- **`HomeLink`** — the "back to Home" link in every studio header.
- **`OutputDirLabel`** — the folder-icon + basename chip in export
  panels. Its `basename()` helper is pure and unit-tested.
- **`AppToaster`** — the app-wide toast surface. Its cards are **click-through**
  (`TOAST_STYLE.pointerEvents: 'none'`, T-92): react-hot-toast draws each card with
  `pointer-events: auto`, so a toast over the Export button swallowed the click for its
  whole life and, because the library pauses a
  hovered toast, indefinitely while the pointer rested on it. A button inside a toast
  opts back in with `pointer-events-auto` (`lib/savedToast.tsx` does). Mounted exactly once, in
  `App.tsx` beside `HotkeyOverlay`, so every route has it. Never mount a
  second one in a studio: react-hot-toast keeps one toast store per
  toaster id and each `<Toaster>` draws all of it, so two mounts render
  every toast twice (T-31).
- **`reportFailure(err, { failed, canceled? })`** (`lib/reportFailure.ts`,
  over `userFacingError` in `@shared/userFacingError`) — what EVERY `catch`
  around a `window.api.*` call does (T-84). Electron wraps anything an
  `ipcMain.handle` handler throws in
  `Error invoking remote method '<channel>': Error: …`, and the runners'
  own messages are ffmpeg's ("FFmpeg exit 1: …"), so
  `toast.error(err.message)` showed the user a channel name, the word
  "remote" for work that never left their machine, and an encoder's stderr
  (T-30, T-59, T-84). The helper strips the envelope, maps known shapes (an
  encoder exit, a missing or locked file, a full disk, no network, a refused
  capture device) to the caller's `failed` sentence plus one plain cause,
  lets a finished sentence main wrote stand alone, and otherwise shows just
  `failed`; **the raw error always goes to the console**. `failed` is a full
  sentence with its period ("GIF export failed."). A failure raises
  `toast.error` for 8 s. **Never write `toast.error(err.message)`, or read
  `.message` in a `catch` outside a `console` call** —
  `tests/unit/failurePathLanguage.test.ts` parses the renderer and fails on
  it, and lists every site that must route through the helper.
- **Cancel is a fact, not a string.** Pressing Cancel SIGKILLs the child,
  which exits non-zero exactly like a crash. Main marks the kill —
  `killAsCancelled(child)` in a runner's cancel function,
  `cancelledOr(child, failure)` in its close handler
  (`src/main/ffmpeg/cancelMark.ts`) — and the rejection carries the one
  sentinel `CANCELLED_MESSAGE` (`@shared/cancel`; `ConvertCancelledError`
  is a subclass). `userFacingError` reports it as `cancelled: true` and
  `reportFailure` raises a plain `toast(canceled)` in the feature's own
  words — never `toast.error`, never in ffmpeg's. **The renderer never
  string-matches ffmpeg text to detect a cancel.** A new cancellable runner
  needs both halves and a row in
  `src/main/ffmpeg/cancelSentinel.test.ts`. Rows that stopped (the export
  queue) keep saying "Failed" or "Canceled" after the toast fades.
- **A progress number is a measurement, or it is absent (T-89).** A progress
  event carries `percent` only when main KNOWS how far along the work is — a
  download's byte count, `done` = 100, a burn-in's output time over the probed
  duration (T-107). (The MP4-convert percentage is still an estimate from
  encode time — a known gap, listed in the round-54 section of
  `INTERACTION_COVERAGE.md`.) A phase of unknown
  length (extracting audio, running the speech engine, writing the SRT) sends
  the phase with NO `percent`, and the renderer draws an indeterminate bar:
  `role="progressbar"` with no `aria-valuenow`, and the `.progress-indeterminate`
  segment from `styles/index.css` (a third of the track sliding across; under
  Reduce motion it is a static third, never a full bar). Never invent a number to
  make a bar move — the captions panel used to show `15 + Math.random() * 10`.
  Phase ids are never shown: a pure `captionPhaseLabel`-style table gives each a
  plain label ("Transcribing…", not "TRANSCRIBING").
- **A success toast follows a real save (T-91).** Stream Graphics never clicks a
  hidden `<a download>`: that hands the file to the browser and tells the
  renderer nothing, which is how "PNG saved" was raised before the Save dialog
  had answered (and for a Cancel). Saves go through main —
  `window.api.image.save(...)` (one file, a native Save dialog) and
  `window.api.image.saveMany(...)` (a set, ONE folder picker) — which answer only
  after the bytes are on disk, with `null` for a canceled dialog. A caller toasts
  success after a non-null answer, says **nothing** after `null` (the user changed
  their mind: not a success, not an error), and routes a rejection through
  `reportFailure`. The IPC payload is untrusted: `main/imageSave.ts` checks
  magic bytes, size and file names before anything is written.
- **A layer can be a hint (T-91).** `BaseLayer.hint` marks guidance for the
  person editing — a facecam hole, "@yourhandle", a mood-board reference. It
  draws and is saved in the project, and `captureDocument` leaves it out of every
  export by switching off the nodes `Canvas.tsx` names `hint` (the same
  mechanism as the editor `chrome` layers); the Layers panel tags it from the
  shared `hintTag`. Retyping a hint TEXT layer clears the flag — a user's own
  words are not a placeholder. Flag a template layer with `asHint(...)`;
  `templateTruth.test.ts` holds every template and asset to the rule.
- **Stand-in copy is a sample; the user's include choice wins (T-103).** `asSample(...)`
  marks template text only the streamer can fill in ("YOUR TITLE HERE"). It
  exports, `sampleNotice` names it beside the Export button (then "Export
  anyway"), and retyping clears it. Every text line in a new template is a hint,
  a sample, or added to `READY_AS_IS` in `templateTruth.test.ts`. "Include in
  export" in Properties writes `hint` and sets `hintChosen`, after which
  retyping never changes `hint`. A new path that writes the canvas to a file
  shows the same notice.
- **A preset is `cleanupSettings(chain)` (T-90).** Audio presets save and apply
  the noise, level and voice settings only; the cut times and the second
  track's file belong to one recording and never enter a preset
  (`@shared/audioPreset`). Both directions go through it, so a preset an older
  build wrote cannot re-impose its cuts.
- **`toastSaved(message, outputPath, extra?)`** (`lib/savedToast.tsx`) — a success
  toast that carries the only way on from a finished file (T-92). The GIF,
  picture-in-picture, reframe and compilation panels and Record all raised a
  `toast.success` holding a bare "Show" button, which react-hot-toast removes after
  2 s. The toast stays until dismissed (T-116: any timer loses the button for a
  keyboard user), ends in a "Dismiss" button, and names the reveal in full,
  "Show in folder"; `extra` adds Record's "Edit in Video Studio" (`dismisses:
  true` closes the toast when the action leaves the page). `message`
  is a completion sentence with no trailing period ("Saved the GIF"). A panel never
  builds its own reveal button inside a toast —
  `tests/unit/copyConventions.test.ts` fails on a bare "Show" button and pins the
  panels to the helper. The wording rules (verbs, names, toast punctuation) are
  `BRANDING_GUIDE.md`, "Copy conventions".
- **`<ProgressBar percent label tone? className?>`** (`components/ProgressBar.tsx`,
  T-116) — the only progress bar. `percent: null` is the indeterminate slide with no
  `aria-valuenow`; `tone` is `canceled` (neutral) or `failed` (red).
  `tests/unit/accessibleMarkup.test.ts` fails on a hand-drawn percent fill.
- **`countOf(n, singular, plural?)`** (`@shared/plural`) — the only way a number and
  its noun meet in copy. "1 clip(s)", "Found 1 candidates" and "5 msgs" were each
  a hand-written plural that read wrong at 1; `copyConventions.test.ts` fails on a
  "(s)" in anything rendered and pins the call at every site that once got it wrong.
- **`ipcErrorMessage(err, fallback)`** (`@shared/ipcError`) — the
  envelope-stripping step `userFacingError` starts with. Still the right
  call for a site that wants only main's own sentence (the T-30/T-59 sites:
  Record's source list and save, the autosave clear).
- **`useUndoRedoHotkeys(undo, redo)`** — the window-level
  Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z binding for a studio's own history
  (`hooks/useUndoRedoHotkeys.ts`). Video, Audio, Image and References all
  call it; its pure `undoRedoIntent` half is what the unit test drives.
  Never hand-roll another copy of the branch.
- **`useFocusTrap(active, ref)`** (`hooks/useFocusTrap.ts`) — the app's
  ONE focus trap: focus in on arrival, Tab cycling, focus restore on
  close. It also takes the dialog's claim on the window and returns the
  `isTopmost()` predicate the caller's own key handler must consult, so
  one Escape closes one dialog (T-73). `Modal` and the tutorial
  coachmark both call it; a third copy of a trap is a bug. Its pure
  `isTopmostClaim` half is what the unit test drives. A window-level
  studio hotkey returns early on `hasDialogClaim()` from the same file, so
  it is inert under a dialog or a coachmark (T-75).
  While any claim is live the app root (`#root`) is `inert` (T-77), because
  `aria-modal` does not stop a screen reader's browse cursor. So anything that
  has to stay usable over a dialog is portaled to `document.body`: `Modal`,
  the coachmark and the toaster. A new overlay outside those three must do
  the same or it goes dead.
- **`useTutorial(def, ready)`** (`hooks/useTutorial.ts`) — drives a studio's
  coachmark tour (T-86). `ready` is "the studio has content for a tour to
  describe" (a loaded video or audio file, a layer on the canvas): until it
  is true the first-visit tour does not open and its flag is left alone, so
  the first import is what opens it. The result's `def` is the tour cut to
  the steps whose target is on the page — render THAT, never the raw
  definition, and never a coachmark over nothing. **Every way out (Skip,
  Esc, Done) is `stop()`, and `stop()` persists the first-visit flag**: a
  Skip that does not makes the tour come back on every visit. A step names a
  control exactly as the screen does, in 'single quotes', and claims only
  what the code does; `tests/unit/tutorialCopy.test.ts` looks each quoted
  name up in the studio's own source and scans for the words that were once
  wrong. Its pure halves (`resolvableSteps`, `pointsAtSomething`,
  `gateTutorial`) are what `useTutorial.test.ts` drives.
- **`evaluateSuccess(platform, clip, sourceW, sourceH)` and `platformsOverLimit(clip, presets)`**
  (`video-studio/presets.ts`, `clipKit.ts`) — a verdict about an export takes the CLIP and reads the
  frame and the length itself (T-97): the frame through `cropFrameSize` (the crop when there is one, else
  the source — used for the shape AND the "smaller than this output" check), the length through
  `outputDurationSec(clip)` (the range at the clip's speed, since a platform's limit is on the file).
  Never hand a verdict the source's size or the source's seconds; the grid and Clip Kit must not be able
  to disagree about either. The main-process counterpart for the crop is `cropToFrame` (filters.ts, T-96):
  a platform export, a compilation segment and a GIF all build their crop stages through it, so a new
  runner that cuts a clip out of a source calls it rather than writing a `crop=`.
- **`buildWatermark(text, position)`** (`@shared/watermark`) — the one place a
  handle and a corner become a `WatermarkSpec`. The Export panel calls it on
  what is typed; Clip Kit calls it on what an earlier export SAVED
  (`streamerHandle`, `watermarkPosition`), so the two cannot stamp different
  looks (T-85). Both inputs are untrusted (the saved ones come off disk).
- **`<NameDialog>`** (`components/NameDialog.tsx`) — "ask the user for
  one name", the whole of it: Modal chrome, a labelled field, Enter or
  the confirm button, a blank name refused, Cancel/Escape/scrim leaving
  the caller untouched. **Never `window.prompt` or `window.alert`** —
  Electron does not implement them, so the call throws inside the click
  handler and the control looks fine while doing nothing (T-28).
  `tests/unit/interactionWiring.test.ts` parses `src/` and fails on any
  `prompt` call.
- **`PanelHeader`** — every panel section header. Renders the standard
  `<h3>` (`text-xs font-semibold uppercase tracking-wide text-ink-muted`,
  an `Icon`, `inline-flex items-center gap-1.5`). Pass an `actions`
  prop for a right-aligned control and it renders the
  `flex items-center justify-between` row for you. **Never hand-write a
  panel-header `<h3>`** — use `<PanelHeader icon="…">Label</PanelHeader>`.

```tsx
<PanelHeader icon="palette">Color & motion</PanelHeader>
<PanelHeader icon="bolt" actions={<button>Scan</button>}>
  Smart highlight finder
</PanelHeader>
```

If you write the same markup a third time, extract it.

---

## TypeScript conventions

- **Strict everywhere.** Both tsconfigs run `noUnusedLocals`,
  `noImplicitReturns`, `noUncheckedIndexedAccess`, etc. Don't fight
  them — fix the root cause.
- **No `!` non-null assertions.** Use `assertDefined(value, name)` from
  `shared/assert.ts`. It throws (dev and prod) with a named message.
- **`assert(cond, msg)`** at the top of functions that take untrusted
  or wide input — Power of Ten rule 5.
- **IPC handlers** validate their inputs at the boundary and return
  `{ ok: false, reason }` rather than throwing across the bridge.

## Power of Ten

imagii follows Holzmann's 10 rules (see
`~/.claude/.../memory/governance_power_of_ten.md`). The ones that bite
most often: functions ≤ ~60 lines, ≥2 assertions per function, all
loops bounded, no recursion, check every return value.

---

## Tests

- Pure logic gets a unit test. Vitest, `environment: 'node'` — **no
  DOM**, so test pure functions, not React rendering.
- Every fixed bug gets a regression test **and** an entry in
  `LESSONS_LEARNED.md`.
- Test files sit next to the code: `foo.ts` → `foo.test.ts`.

---

## When this guide changes

A convention change updates this file in the **same commit** as the
code. The `/guide-sync` command and the `design-reviewer` agent treat
this document as authoritative.
