# imagii — tickets

The work queue for the model-routing workflow in `CLAUDE.md`: Fable
writes and expedites tickets; Opus implements them. One ticket = one
branch = one PR.

**Format.** Each ticket has an ID (`T-NN`, allocated sequentially), a
spec reference (which guide or analysis it comes from), acceptance
criteria (checkable, not vibes), and a status line. The expediter marks
a ticket done only after re-running the checks itself — the
implementer's own report is not sufficient. Done tickets keep their
entry with the commit hash; do not delete history.

Statuses: `open` -> `in-progress (worker)` -> `review (expediter)` ->
`done (commit)` or back to `open` with rework notes.

---

## T-01 — Layer 5 real-media test for PiP reframe

- **Spec:** `docs/TESTING.md` Layer 2.5 + IMG-PREC. From the 2026-08-14
  test-gap analysis: `src/main/ffmpeg/reframe.ts` (195 lines) has zero
  real-ffmpeg coverage, and PiP is the feature whose IPC validator
  rejected every call until round 18 — the fix has never been proven
  against a real run.
- **Acceptance criteria:**
  - [ ] `tests/integration/media.spec.ts` gains a test that runs the
        real reframe/PiP job on generated fixtures (main + overlay),
        asserting output dimensions, both streams present, and overlay
        actually composited (probe alone is not enough — sample a pixel
        region or assert stream count + duration).
  - [ ] Covers at least two overlay positions/sizes.
  - [ ] `npm run test:media` green.
- **Status:** done (round 21 — see Done)

## T-02 — Layer 5 real-media test for multi-clip concat

- **Spec:** same analysis. `src/main/ffmpeg/concat.ts` (298 lines),
  zero real-media coverage; concat classically fails on mismatched
  timebase/SAR/codec params with silent desync.
- **Acceptance criteria:**
  - [ ] Layer 5 test joins two generated clips with deliberately
        different properties (resolution and/or fps), asserts output
        duration equals the sum (±0.5 s) and both streams decode.
  - [ ] A second case joins clips where one has no audio stream, and
        asserts the job either succeeds with defined behavior or fails
        with a clear error — whichever the code intends, pinned.
  - [ ] `npm run test:media` green.
- **Status:** done (round 21 — see Done)

## T-03 — E2E: import a file and export it through the real UI

- **Spec:** `docs/TESTING.md` Layer 2 is navigate-and-screenshot only.
  One import→export pass through the built app would have caught both
  the PiP validator bug and the protocol round-trip bug on day one.
- **Acceptance criteria:**
  - [ ] Playwright test: launch built app, load a small generated mp4
        into Video Studio (drag-drop path or seeded recent-file), run
        an export, assert the output file exists and ffprobe accepts it.
  - [ ] Runs headless under xvfb in `npm run test:e2e:build`.
- **Status:** done (round 21 — see Done)

## T-04 — Real-media coverage for highlight clip cutting

- **Spec:** `src/main/ffmpeg/highlights.ts` is unit-tested for scoring
  but the seek/cut boundary behavior has never run against ffmpeg.
- **Acceptance criteria:**
  - [ ] Layer 5 test cuts a clip at a known timestamp from a generated
        source and asserts output duration and start-content (not just
        exit 0).
  - [ ] `npm run test:media` green.
- **Status:** done (round 21 — see Done)

## T-05 — Whisper burn-in real-media test

- **Spec:** subtitle *path escaping* has Layer 5 coverage; the burn-in
  job itself does not. A canned `.srt` makes this cheap.
- **Acceptance criteria:**
  - [ ] Layer 5 test burns a 2-line fixture `.srt` into a generated
        clip; asserts exit 0 and output frames differ from input frames
        in the subtitle region (or at minimum output probes clean and
        is larger/different from a no-subtitle control).
  - [ ] Skipped cleanly (with reason) if the whisper sidecar layout is
        required and absent — burn-in uses ffmpeg only, so this should
        not need the model.
- **Status:** done (round 21 — see Done)

## T-06 — Protocol handler trust-boundary test

- **Spec:** `src/main/protocol.ts` uses tested `pathSafety` helpers,
  but nothing proves the handler actually wires them in — a traversal
  regression would be invisible.
- **Acceptance criteria:**
  - [ ] Unit test (or E2E fetch) proving a traversal-shaped
        `imagii-file://` request is refused and a legitimate one
        resolves. The existing E2E protocol assertions may be extended
        instead of a new file — expediter's call.
- **Status:** done (round 21 — see Done)

## T-07 — ProjectIO + autosave data-loss tests

- **Spec:** `ProjectIO.ts` and `useAutosave.ts` are untested; autosave
  already produced one logged bug (round 18). Data loss is the failure
  imagii can least afford.
- **Acceptance criteria:**
  - [ ] Save→load round-trip test at the store level: a project with
        content in all studios survives serialize→validate→restore.
  - [ ] Corrupted-autosave path: a truncated/garbage autosave file is
        refused without crashing and without clobbering good state.
- **Status:** done (round 21 — see Done)

## T-08 — probeVideo accepts text files as video (ansi demuxer)

- **Spec:** found by T-03's negative test. ffmpeg's `ansi` demuxer claims
  `.txt`, so any text file probes as a 640x400 "video" and imports with
  a full export panel. Root cause: no codec floor in
  `src/main/ffmpeg/probe.ts`.
- **Acceptance criteria:**
  - [ ] `probeVideo` rejects `ansi` (or applies an equivalent
        plausibility floor) with a specific, user-readable error.
  - [ ] Covers drop, picker, and recent-files paths (they all route
        through probe).
  - [ ] Layer 5 negative test: a `.txt` fixture is refused with the
        exact error; E2E negative in `export.spec.ts` upgraded from
        `.log` to `.txt` once refused.
  - [ ] LESSONS_LEARNED entry per IMG-PREC.
- **Status:** done (round 23 — see Done)

## T-09 — findHighlights is 100% non-functional (framelog=quiet)

- **Spec:** found by T-04's pinned test. `ffmpeg/highlights.ts` scans
  with `ebur128=...:framelog=quiet:...` then parses per-frame lines that
  `framelog=quiet` suppresses — `parseEbur128` always sees zero samples,
  so every VOD returns zero highlight candidates. Same class as the
  round-18 autoZoom/ducking/denoise failures. Verified: `framelog=info`
  yields 60 frame lines and 4 candidates on the test fixture.
- **Acceptance criteria:**
  - [ ] `framelog=info` (or equivalent) in the scan command; candidates
        returned on the burst fixture.
  - [ ] Flip the `KNOWN BUG` pin in media.spec.ts into a positive test
        asserting candidate presence and rough timestamp.
  - [ ] LESSONS_LEARNED entry per IMG-PREC.
- **Status:** done (round 23 — see Done)

## T-10 — analyzeClipHook always reports the -70 LUFS floor

- **Spec:** same root class as T-09: `metadata=1` demotes framelog to
  debug, so the hook indicator scores every clip identically at -70.
  With `framelog=info` the same windows read -21.8 vs -55.7 LUFS.
- **Acceptance criteria:**
  - [ ] Loud and quiet windows produce distinct, plausible LUFS.
  - [ ] Flip the `KNOWN BUG` pin into a positive discrimination test.
  - [ ] LESSONS_LEARNED entry (may share T-09's).
- **Status:** done (round 23 — see Done)

## T-11 — caption positions top/middle render in the wrong place

- **Spec:** found by T-05. `alignmentForPosition` in
  `sidecars/whisperManager.ts` writes libass-internal Alignment values
  where ASS numpad values are required: `top` renders left+middle,
  `middle` renders left+top; both lose centring. Correct values: top=6,
  middle=10 (confirmed by mutation proof). `bottom`=2 is right by
  coincidence.
- **Acceptance criteria:**
  - [ ] top/middle/bottom each render centred in the correct third
        (PSNR-banded Layer 5 assertions — flip the `KNOWN BUG` pin).
  - [ ] LESSONS_LEARNED entry per IMG-PREC.
- **Status:** done (round 23 — see Done)

## T-12 — reframe output carries non-square SAR (cosmetic)

- **Spec:** T-01 observation, unpinned: `runReframe` output has SAR
  404:405 (DAR 101:180 instead of 9:16) — `scale` preserves source DAR;
  nothing sets `setsar=1` after the crop. Sub-1% geometry error.
- **Acceptance criteria:**
  - [ ] `setsar=1` (or equivalent) in the reframe graph; Layer 5 asserts
        SAR 1:1 on reframe output.
- **Status:** done (round 23 — see Done; this status line was stale
  until round 44: the fix and its Layer 5 assertions shipped with
  T-08..T-12, but only the Done entry was updated)

## T-13 — mount HotkeyOverlay (dead `?` shortcut, advertised in-app)

- **Spec:** round-22 inventory. `components/HotkeyOverlay.tsx` is never
  mounted; Player.tsx:188 hint copy advertises `?`, and its
  SHORTCUTS_BY_ROUTE table is the app's only shortcut documentation.
- **Acceptance criteria:**
  - [ ] Overlay mounted app-wide (App.tsx); `?` toggles it on every
        route; Esc and its close button dismiss; INPUT/TEXTAREA guarded.
  - [ ] Unit or E2E coverage driving open + close paths.
- **Status:** done (round 23 — see Done)

## T-14 — mount PresetPanel (audio cleanup presets unreachable)

- **Spec:** inventory. Four dead controls; audio:listPresets/savePreset/
  deletePreset IPC live with no reachable UI; main-process CRUD already
  unit-tested (audio/presets.test.ts).
- **Acceptance criteria:**
  - [ ] Panel rendered in AudioStudio (placement per DESIGN_GUIDE panel
        conventions); save/apply/delete flows work end to end.
  - [ ] E2E: save a preset, mutate chain, apply restores it, delete
        removes it (confirm dialog handled).
- **Status:** done (round 24 — see Done)

## T-15 — Video Studio has no undo affordance

- **Spec:** inventory finding 4. videoStore has full history (round 18)
  but the studio has no Ctrl+Z listener and no header buttons; undo only
  reachable from Home. Timeline drags, clip removal, and color grades
  are effectively un-undoable in place.
- **Acceptance criteria:**
  - [ ] Header Undo/Redo buttons + Ctrl+Z/Ctrl+Y/Ctrl+Shift+Z listener,
        parity with AudioStudio.tsx:31 pattern (INPUT/TEXTAREA guarded).
  - [ ] E2E: make a change, undo restores prior state, redo reapplies.
- **Status:** done (round 24 — see Done)

## T-16 — tutorial coachmarks target nonexistent selectors

- **Spec:** inventory. `[data-tutorial="video-crop"]`
  (videoTutorial.ts:53) and `[data-tutorial="audio-multitrack"]`
  (audioTutorial.ts:60) match nothing; those steps render no cutout.
- **Acceptance criteria:**
  - [ ] Attributes added to the intended hosts (CropOverlay container,
        SecondaryTrackPanel host) or steps retargeted; every tutorial
        step's selector resolves.
  - [ ] Test iterating all tutorial steps asserting each target exists.
- **Status:** done (round 24 — see Done)

## T-17 — invalid interactive nesting (input-in-button, button-in-label)

- **Spec:** inventory. ClipList.tsx:90-100 nests the rename input inside
  the row select button; TextOverlayEditor.tsx:171 nests the remove
  button inside a label wrapping inputs. Ambiguous roles; a11y hazard.
- **Acceptance criteria:**
  - [ ] Restructured to valid nesting with identical behavior (row
        select still works, rename still stops propagation).
  - [ ] a11y-reviewer agent passes the two components; existing E2E
        selectors updated if affected.
- **Status:** done (round 24 — see Done)

## T-18 — RecentFilesMenu dismisses only on mouse-leave

- **Spec:** inventory. No click-outside or Escape dismissal; hover-only
  is flaky headless and unfriendly on touchpads.
- **Acceptance criteria:**
  - [ ] Escape and click-outside both close the menu; mouse-leave
        behavior retained.
  - [ ] Unit/E2E coverage of both new dismissal paths.
- **Status:** done (round 24 — see Done)

## T-19 — Audio Studio Close drops work without confirm

- **Spec:** inventory. VideoStudio Close confirms; AudioStudio Close
  (AudioStudio.tsx:75) discards chain edits and cut regions silently.
- **Acceptance criteria:**
  - [ ] Confirm before clearing when a source is loaded and the chain
        differs from defaults (or cut regions/secondary track exist).
  - [ ] E2E: dialog-handler test covering accept and dismiss branches.
- **Status:** done (round 24 — see Done)

## T-20 — PostChecklist diary excluded from save/autosave (localStorage)

- **Spec:** inventory. imagii.postingDiary lives in localStorage —
  wiped with the Chromium profile, absent from project files and
  autosave, unlike all other studio state.
- **Acceptance criteria:**
  - [ ] Diary migrated to the settings store (new known key, validated
        in settingsKnownKeys) with one-time localStorage migration.
  - [ ] Unit test for migration + persistence round trip.
- **Status:** done (round 24 — see Done)

## T-21 — coverage: Home, Welcome, and shared chrome

- **Spec:** ledger rows Welcome(1), Home(15), Shared(21). All
  headless-safe except project save/load (native dialogs).
- **Acceptance criteria:**
  - [ ] Welcome "Let's go" clicked for real once (no welcomeSeen seed in
        that test): asserts settings write + Home renders.
  - [ ] Global Undo/Redo buttons round-trip a change from each studio;
        "last:" readout asserted.
  - [ ] AutosaveRestore all five buttons: seeded good autosave ->
        Restore rehydrates stores; Discard deletes file; Later dismisses;
        seeded corrupt autosave -> Clear/Dismiss variants.
  - [ ] Modal contract on at least two dialogs: Escape, scrim click,
        focus trap (activeElement stays inside), focus restore to opener.
  - [ ] Tutorial full run: Next-to-Done persists tutorialSeen; Skip does
        NOT persist; Back works; scrim click ADVANCES (asserted as
        designed); all four key bindings.
  - [ ] RecentFilesMenu: toggle, pick loads file, clear empties setting,
        Escape + click-outside dismiss (post-T-18).
  - [ ] Project save/load dispositioned: IPC-layer tests + ledger rows
        marked HL-dialog.
  - [ ] Every touched ledger row gets its disposition filled.
- **Status:** done (round 25 — see Done)

## T-22 — coverage: Video Studio core editing surface

- **Spec:** ledger Video 4a-4f, 4h, 4i, 4q. Post-T-15 (undo affordance)
  and post-T-17 (nesting fixes) selectors.
- **Acceptance criteria:**
  - [ ] Player: play/pause, frame steps, safe-zones toggle, all seven
        keyboard bindings incl. I/O markers moving Timeline handles.
  - [ ] Timeline: both trim drags via mouse down/move/up; In/Length
        readouts + store range asserted; undo reverses the drag
        (post-T-15, in-studio).
  - [ ] ClipList: add, select, rename (post-T-17 structure), speed
        slider + reset, remove with confirm handler both branches.
  - [ ] CropOverlay: enable, all five aspect presets, Rnd drag + resize
        (store rect asserted), reset, uncheck-clears.
  - [ ] ColorGrade: four sliders + reset + both checkboxes asserted in
        store; OutputPreview platform select redraws (screenshot or
        canvas hash delta).
  - [ ] TextOverlayEditor: add, every field, remove (post-T-17).
  - [ ] Studio chrome: Clean audio handoff (wav extract -> Audio Studio
        navigation), Close confirm both branches, tutorial button.
  - [ ] Ledger dispositions filled for every row in scope.
- **Status:** done (round 25 — see Done)

## T-23 — coverage: Video Studio pipelines and export surface

- **Spec:** ledger Video 4g, 4j-4p, 4r-4t. Post-T-09/T-10 (working
  highlights) and post-T-20 (diary in settings).
- **Acceptance criteria:**
  - [ ] ChatHighlightPanel: find spikes -> +clip -> ClipList row (pure
        renderer path); parse-error negative with exact toast.
  - [ ] HighlightPanel: scan a generated burst fixture -> candidates
        rendered -> +Clip; chat-log rescoring; cancel mid-scan.
  - [ ] CaptionsPanel not-ready branch (setup panel, refresh status);
        with a seeded srtPath: style presets, font slider, position
        select, color inputs, trim checkbox all asserted in store; save
        .srt and burn-in dispositioned HL-dialog (burn-in itself is
        Layer 5 covered).
  - [ ] ExportPanel: multi-preset queue (2+ clips x presets), cancel
        modal both branches, watermark + template inputs persisted,
        safe-zone warning modal both branches (fixture that trips it),
        per-row Show dispositioned HL-shell.
  - [ ] CustomPresetManager: full CRUD with confirm handler; validation
        toasts (negative: bad width) asserted exactly.
  - [ ] ClipKit: cancel-confirm modal branches; run dispositioned
        HL-dialog with IPC-layer coverage of makeKitDir/copySrtTo.
  - [ ] Reframe/Gif/Compilation/PiP panels: all parameter controls
        asserted in state; jobs dispositioned (Layer 5 covers the
        runners; dir pickers HL) — cancel buttons E2E via seeded dirs
        where feasible.
  - [ ] PostChecklist: titles, hashtag pack select, platform toggles,
        log post -> diary row (settings-backed post-T-20), delete
        entry, perf inputs; copy buttons via granted clipboard
        permission or dispositioned.
  - [ ] Ledger dispositions filled for every row in scope.
- **Status:** done (round 26 — see Done; a round-25 edit marked this
  ticket done by mistake where T-26 was meant — both corrected here)

## T-24 — coverage: Audio Studio full surface

- **Spec:** ledger Audio(48) + PresetPanel post-T-14 + close-confirm
  post-T-19.
- **Acceptance criteria:**
  - [ ] Import: drop wav (real load, waveform ready), recents, extract
        path from a video drop; picker dispositioned HL.
  - [ ] Waveform: play/pause, click-seek, region drag creates cut
        (chip + store), chip removal, multiple cuts.
  - [ ] Every chain control asserted in audioStore: denoise x5 +
        parametric sliders, rumble/hum/de-ess, compressor x4, loudnorm
        + LUFS + platform select interplay (custom detection), gain.
  - [ ] Secondary track: role add via... pickers are HL — seed via
        store or disposition; gain/match/duck + four duck sliders.
  - [ ] FixWizard: full three-question run -> Apply reconfigures
        Cleanup+Levels visibly; Start over; Escape resets.
  - [ ] PresetPanel (post-T-14): save/apply/delete with confirm
        handler; Enter-to-save.
  - [ ] Undo/redo keys + buttons; Close confirm both branches
        (post-T-19). Export dispositioned HL-dialog (Layer 5 covers
        runAudioExport/mux).
  - [ ] Ledger dispositions filled.
- **Status:** done (round 25 — see Done)

## T-25 — coverage: Image Studio full surface

- **Spec:** ledger Image(66).
- **Acceptance criteria:**
  - [ ] Templates: empty-state card apply, dialog open/apply/cancel/
        close/Escape/scrim.
  - [ ] Tools: all five via buttons AND keyboard (V/R/O/L/P), +More
        disclosure; draw-commit on the Konva stage for rect, ellipse,
        line, pencil (layer count + LayerPanel row asserted via
        __imagiiStage); grid/snap/grid-size affecting draw coords.
  - [ ] Selection: shape click -> Transformer attaches; drag-end and
        transform-end persist geometry; Delete/Backspace keys.
  - [ ] LayerPanel: all six per-row buttons; PropertiesPanel: every
        field incl. rotation presets x7 and text-layer fields.
  - [ ] Import: drop (both states), Playwright filechooser for +Import,
        +Add text; paste dispositioned HL-clipboard.
  - [ ] Export: PNG and JPG via download events; emote-pack branch
        asserts THREE downloads from one click; scale select affects
        pixel dimensions of downloaded file; Variants generate ->
        four tiles -> save one + save-all download counts.
  - [ ] Undo/redo restores canvas doc across a draw + a delete.
  - [ ] Ledger dispositions filled.
- **Status:** done (round 26 — see Done)

## T-26 — coverage: References + search parser

- **Spec:** ledger References(20). Live DuckDuckGo is HL — the parser
  gets unit coverage on fixture HTML instead.
- **Acceptance criteria:**
  - [ ] Tabs x3 switch panels; tutorial targets resolve (post-T-16).
  - [ ] Mood boards: create (button + Enter), select, rename + delete
        with prompt/confirm handlers, item remove, clear thumb cache
        (store emptied on disk), ->Canvas bridge asserts navigation +
        overlay layer at 0.4 opacity in canvasStore.
  - [ ] Asset Library: card click replaces canvas doc + navigates;
        at least two categories exercised.
  - [ ] duckduckgo.ts: unit tests on saved fixture HTML — happy parse,
        malformed HTML, vqd-missing, empty results; searchValidate
        rejection paths asserted by exact reason.
  - [ ] Search UI: error-path E2E (network blocked) asserting the
        error card copy; live search dispositioned HL-network.
  - [ ] Ledger dispositions filled.
- **Status:** done (round 25 — see Done; this ticket shipped in Wave A
  but a round-25 edit marked T-23 instead)

## T-27 — coverage: Record Studio reachable subset + dispositions

- **Spec:** ledger Record(17), 13 HL. The capture pipeline cannot run
  headless; everything around it can.
- **Acceptance criteria:**
  - [ ] UI wiring: mic/webcam checkboxes reveal selects; corner select
        persists record.webcamCorner; convert checkbox state; refresh
        sources button surfaces the empty-sources state gracefully
        (assert no crash + user-visible message).
  - [ ] compositor.ts already unit-tested — extend if corner math
        uncovered branches exist.
  - [ ] HomeLink capture-phase confirm: dispositioned (requires
        recording phase) with the confirm copy pinned in a unit test if
        extractable.
  - [ ] Every HL row dispositioned: desktopCapturer/MediaRecorder/
        devices/save-dialog/shell marked for the Windows hand-test
        checklist with exact steps.
  - [ ] Ledger dispositions filled; a docs section lists the manual
        Windows verification steps for the capture pipeline.
- **Status:** done (round 26 — see Done). Note: the ticket's premise
  was wrong in the right direction — the capture pipeline DOES run
  headless (only device enumeration doesn't), so 15/17 elements got
  real E2E instead of dispositions, and the hand-test shrank to a
  14-step checklist (ledger HAND-TEST section).

## T-28 — mood board rename and first-save are dead: Electron has no prompt()

- **Spec:** found by T-26's coverage. MoodBoardPanel.onRename and
  ReferencePanel.ensureCollection both call window.prompt(), which
  Electron does not implement — the renderer throws, no dialog appears,
  nothing is renamed, and saving a search result with no board yet is
  impossible. Pinned by the defect tests in references.spec.ts.
- **Acceptance criteria:**
  - [ ] Both flows use the in-app Modal with an inline input (the
        create-board field pattern), no window.prompt anywhere in src/
        (add a static check or extend interactiveNesting-style scanning
        if cheap).
  - [ ] Flip both defect pins into positive tests (rename persists to
        disk; first-save creates the board and saves the item).
  - [ ] LESSONS entry per IMG-PREC.
- **Status:** done (round 46 — see Done)

## T-29 — "Clear thumbnail cache" only trims above a 500 MB budget
   (Round-38 note: T-58 moved the eager per-delete thumb reap to a
   launch-time sweepOrphanThumbs so undo can resurrect boards whole;
   the 500 MB LRU still never runs on its own. When this ticket gives
   the button a real clear, consider running the LRU at startup next
   to the sweep.)

- **Spec:** T-26 finding. The button calls moodboard:prune ->
  pruneThumbCache() with the default budget — an LRU trim — while
  toasting "Thumbnail cache cleared". Under 500 MB it deletes nothing.
  Pinned in both directions in references.spec.ts.
- **Acceptance criteria:**
  - [ ] A true clear path (pruneThumbCache(0) via a dedicated channel or
        argument), leaving the budgeted trim for the automatic path.
  - [ ] Flip the defect pin: cache dir emptied under the budget too.
  - [ ] LESSONS entry.
- **Status:** done (round 47 — see Done; the round-38 LRU note was
  implemented: the budget runs at launch, chained after the orphan
  sweep)

## T-30 — first-hop search failure leaks raw IPC error text
   (Round-32 note: T-44 established the house shape for this class —
   throw a typed sentinel at the origin, branch on it at the IPC
   boundary, never string-match ffmpeg/IPC text in the renderer. Reuse
   it here, and see T-59 for the recording-side remainder.)

- **Spec:** T-26 finding. getVqd() runs outside searchDuckduckgoImages's
  try/catch: hop-1 failures reject the IPC and the error card shows
  "Error invoking remote method 'search:images': ..." while hop-2
  failures get friendly copy. Pinned by the unit test "rejects — it
  does not notice — when the vqd page itself fails".
- **Acceptance criteria:**
  - [ ] Hop-1 failures produce the same friendly notice shape as hop-2.
  - [ ] Flip the pin; E2E error-card assertion updated to the friendly
        copy exactly.
- **Status:** done (round 38 — see Done)

## T-31 — Home never mounts the toast surface

- **Spec:** T-21 finding A. Every studio mounts AppToaster; Home does
  not, so "Project saved/loaded", "Restored from autosave", "Autosave
  discarded." and all four error toasts on Home are dispatched into a
  page that never renders them.
- **Acceptance criteria:**
  - [ ] AppToaster mounted once at the app level (App.tsx) and the
        per-studio duplicates removed. (Usability ruling: notifications
        are expected everywhere, including future routes — app-level is
        the expectation-safe default; only keep per-studio if reading
        the history reveals a hard technical reason.)
  - [ ] E2E: a Home toast (e.g. Restore) is visible; flip T-21's
        finding-A contrast into a positive.
  - [ ] LESSONS entry.
- **Status:** done (round 31 — see Done)

## T-32 — Home global undo cannot see studio work; Redo never enables

- **Spec:** T-21 findings B+C. useGlobalUndo's tracker only arms on
  store mutations while Home is mounted, and its own undo() suppresses
  the re-render that would refresh canUndo/canRedo — Redo is unreachable
  through the UI.
- **Acceptance criteria:**
  - [ ] Tracker survives route changes (module-level or store-level
        last-change record) so edits in any studio arm Home's Undo.
  - [ ] Enablement refreshes after undo/redo clicks; Redo reachable.
  - [ ] Flip T-21's two defect tests into positives (cross-route undo;
        redo re-applies).
  - [ ] LESSONS entry.
- **Status:** done (round 31 — see Done)

## T-33 — corrupt-autosave banner is dead code (info shape mismatch)

- **Spec:** T-21 finding D. AutosaveRestore gates the corruption UI on
  info.ageMs, which main/autosave.ts omits exactly when validation
  fails — so a corrupt autosave renders nothing: no banner, no Clear,
  no "Last autosave:" line.
- **Acceptance criteria:**
  - [ ] Corrupt autosave surfaces the corruption banner with working
        Clear + Dismiss (pick the field contract deliberately and pin
        it in tests/unit/autosaveCorruptInfo.test.ts, which currently
        pins the mismatch). (Usability ruling: a user with a corrupt
        autosave EXPECTS to be told — silence is the worst outcome.)
  - [ ] Flip T-21's "offers nothing" defect test into the positive
        banner path.
  - [ ] LESSONS entry.
- **Status:** done (round 34 — see Done)

## T-34 — tutorial tooltips overflow the window; Enter double-advances

- **Spec:** T-21 findings E+F. Tooltip clamping exists only for
  top/bottom placements — left/right can render offscreen (Video step 2
  buttons unclickable at 1280px; 8 steps across the four tutorials use
  left/right). Enter's keydown advances, then focus lands on Next and
  the default action advances again.
- **Acceptance criteria:**
  - [ ] Clamp all placements into the viewport; E2E asserts the
        coachmark's buttons are clickable on a left/right step at
        1280x800.
  - [ ] Enter advances exactly one step (preventDefault or focus
        sequencing); T-21's counter-based test updated to pin one-step.
  - [ ] LESSONS entry.
- **Status:** done (round 36 — see Done)

## T-35 — ErrorBoundary coverage (forced renderer crash)

- **Spec:** T-21 dispositioned ErrorBoundary as NOT COVERED — needs a
  deliberately induced render throw.
- **Acceptance criteria:**
  - [ ] A test route/flag or component-level unit harness that forces a
        render error; asserts the fallback renders (raw-hex exception
        styling intact), details disclosure expands, "Reload to Home"
        recovers to a working Home.
  - [ ] Ledger row updated from NOT COVERED.
- **Status:** done (round 36 — see Done)

## T-36 — waveform drag-to-cut needs two gestures instead of one

- **Spec:** T-24 finding. WaveformView subscribes to the new region's
  update-end inside the plugin's region-created handler, but wavesurfer
  7.12 emits region-created at drag END — so the first gesture leaves a
  region and no cut; only manipulating that region afterwards commits
  one. The panel copy promises a single gesture. Pinned as a tripwire
  (toHaveCount(0) after gesture 1) in audio.spec.ts, with the fixer's
  trap documented in place: store-driven cut regions also emit
  region-created and their __cut marker is set after addRegion returns,
  so the guard must key on the cut- id prefix.
- **Acceptance criteria:**
  - [ ] One drag gesture creates the cut (commit on region-created, or
        equivalent), store-rendered cut regions still don't
        self-duplicate.
  - [ ] Flip the tripwire: chip count 1 after gesture 1; delete the
        second gesture from the test's dragCut helper.
  - [ ] LESSONS entry.
- **Status:** done (round 33 — see Done)

## T-37 — P1: video seeking is broken (imagii-file:// ignores Range requests)

- **Spec:** T-22 finding BUG-SEEK. protocol.ts serves media via
  net.fetch(file://...), which ignores Range headers -> Chromium reports
  video.seekable as [0,0] and clamps EVERY currentTime assignment to 0.
  Frame steps, arrow nudges, and precise positioning are all broken in
  the shipped app; playback works only because it streams sequentially.
  Evidence pinned in video-core.spec.ts (seek-request assertions note
  the blocked end state).
- **Acceptance criteria:**
  - [ ] Protocol handler answers Range requests (206 with correct
        Content-Range from a stream/slice; also correct Content-Length
        on full reads); seekable spans the duration.
  - [ ] video-core.spec.ts seek assertions upgraded from
        "seek requested" to "playhead lands there" for nudges, frame
        steps, and both buttons.
  - [ ] Layer 5 or E2E proof of a mid-file seek (e.g. park at 1.5s of a
        2s clip without playing through).
  - [ ] LESSONS entry.
- **Status:** done (round 27 — see Done)

## T-38 — preview canvas is blank until the first undoable edit

- **Spec:** T-22 BUG-PREVIEW. PreviewWrapper reads window.__imagiiVideoEl
  during a render that happens before Player attaches the element, and
  VideoStudio only re-renders on source/clips.length/canUndo/canRedo.
- **Acceptance criteria:**
  - [ ] Freshly imported video shows the output preview immediately
        (ref callback, effect, or store-driven attach signal).
  - [ ] E2E asserts a non-default preview canvas right after import.
- **Status:** done (round 35 — see Done)

## T-39 — crop/safe-zone overlays draw over the letterbox; crop row sits inside the frame

- **Spec:** T-22 findings 3+4. Both overlays anchor to the wrapper, not
  the video box, so guides/crop draw over black bars whenever aspect
  differs; the Crop control row renders beside the picture inside the
  player's black box while the tutorial says "above the player".
- **Acceptance criteria:**
  - [ ] Overlays anchored to the rendered video rect (correct at
        multiple window widths); E2E asserts guide geometry against the
        video element's box, not the wrapper.
  - [ ] Crop controls moved above the player per the tutorial copy.
        (Usability ruling 2026-08-15: the tutorial's promise defines
        expected placement — move the controls, don't edit the copy.)
- **Status:** done (round 35 — see Done)

## T-40 — undo coalescing never closes a gesture

- **Spec:** T-22 finding 5. historyKey only resets on discrete actions,
  undo/redo and selectClip — consecutive trim drags or repeated preset
  clicks collapse into one undo step. video-core.spec.ts works around
  it (comment marks the spot).
- **Acceptance criteria:**
  - [ ] Gesture end (Timeline onUp, Rnd stop, slider commit) closes the
        coalescing window; two consecutive drags = two undo steps.
  - [ ] Unit test on the store; E2E workaround removed with the pin
        flipped.
- **Status:** done (round 47 — see Done)

## T-47 — session continuity: close the app, reopen where you were (owner request, 2026-08-15)

- **Spec:** owner directive. Closing imagii and reopening should offer
  to continue exactly where the user was — their choice via the
  existing restore banner, never forced. Today's autosave captures
  project DATA (stores) but not PLACE: restore lands on Home with
  selections lost, the last few seconds of work can miss the snapshot,
  and the window forgets its size. Builds on T-32/T-33 (same files).
- **Acceptance criteria:**
  - [ ] Autosave snapshot gains a place record: active route, selected
        clip id (video), selected layer id (canvas), references tab,
        player currentTime — versioned in the schema, validated like
        every other field, old snapshots without it still restore.
  - [ ] A final autosave flush runs on quit (before-quit path, and the
        window-close path) so the snapshot is the LAST state, not the
        last debounce tick. Quit must never hang on a slow disk —
        bounded, best-effort, tested both ways.
  - [ ] Restore returns the user to the captured route with selections
        and playhead applied (playhead lands within the T-37-fixed
        seek behavior; if T-37 is not yet merged, park via the same
        mechanism the player uses).
  - [ ] Window bounds (size/position, maximized flag) persist across
        launches independently of the banner choice — but never
        restore a window onto a disconnected display (validate against
        current screen geometry; center on primary as fallback).
  - [ ] Declining the banner ("Later"/dismiss) or discarding must
        leave a fresh-start session untouched — continuity is opt-in
        per the owner's wording, asserted in both branches.
  - [ ] Known non-goals documented in the ticket close: in-flight
        exports/recordings do not survive a restart (their cancel/reap
        behavior on quit is already covered); References search
        results are not persisted (network state).
  - [ ] E2E: edit in two studios -> quit via window close -> relaunch
        on the same userData -> Restore -> assert route, selections,
        playhead, and window bounds. Negative: corrupt place record
        degrades to today's data-only restore, never a crash (extends
        the T-33 contract + autosaveCorruptInfo pins).
  - [ ] LESSONS entry if any bug is found while building; ledger rows
        for the new/changed elements in the same PR per the standing
        bar.
- **Status:** done (round 34 — see Done). Non-goals, as the ticket
  required: in-flight exports/recordings do not survive a restart
  (their quit cancel/reap behavior was already covered); References
  SEARCH RESULTS are not persisted (network state) — only the active
  tab is. Both documented in continuity.spec.ts's header.

## Fix-wave plan (dispatches when Wave B lands; owner tiebreaker applies)

Priority by usability impact, per the owner's 2026-08-15 ruling that
expected behavior wins every call:

1. **T-37** seeking (P1 — core editing is broken without it)
2. **T-32** global undo tracker + Redo reachability
3. **T-31** Home toast surface (silent success/failure)
4. **T-36** one-gesture waveform cut (panel copy is the promise)
5. **T-33** corruption banner (user must be told)
5b. **T-47** session continuity (owner request; same subsystem as
    T-32/T-33 — place record, quit flush, route+selection restore,
    window bounds)
6. **T-34** tutorial clamp + Enter=one step
7. **T-38** preview blank until first edit
8. **T-39** overlay anchoring + crop controls above player
9. **T-28** mood-board rename/first-save via in-app Modal
10. **T-29** true cache clear
11. **T-40** undo gesture granularity
12. **T-30** friendly first-hop search errors
13. **T-35** ErrorBoundary coverage

Wave B findings slot in by the same usability ruling:

- **T-45** (P1: exports lie about their size, Twitch rejects the emote
  pack) runs immediately after T-37 — the two P1s first.
- **T-44** (discard reports as a crash + strands a broken file) and
  **T-48** (silent false "Clip added") join the top half — silent or
  alarming wrong feedback is the same class as T-31/T-33.
- **T-50** (custom presets are a dead end) and **T-42** (webcam
  silently dropped) follow — features that promise and don't deliver.
- **T-41, T-43, T-46, T-49** ride the tail with the polish tickets.
- **T-51** (win32-gated drawtext pixels) is test infrastructure — pair
  it with the first release-workflow run after the fix waves.
- **T-52** (timeline click-to-scrub + seek edges, filed round 27) runs
  right after T-45: with seeking fixed, the un-clickable timeline is
  the most visible affordance gap in the app.
- **T-53** (P1, filed round 28: selection handles and grid baked into
  export bytes) joins the P1 tier — wrong pixels in the deliverable
  beat every polish item. **T-54** (background dropped from exports)
  follows it; **T-55** (suite contention flake) is test infrastructure
  and can run any time a worker is otherwise idle.

Every fix flips its pin; every flip is red-green evidenced; LESSONS per
IMG-PREC.

## T-41 — zero capture sources is indistinguishable from never-searched

- **Spec:** T-27 finding A. chooseSource flips phase to 'choosing' but
  both branches render the same button — no message, spinner, or
  disabled state. On denied-permission systems the button looks dead.
- **Acceptance criteria:** empty result renders a distinct, helpful
  state (what happened + what to try); pin flipped in record.spec.ts.
- **Status:** done (round 41 — see Done)

## T-42 — webcam checkbox with zero cameras silently drops the PiP

- **Spec:** T-27 finding B. No zero-camera hint (mic has one); checkbox
  stays ticked, Corner picker appears, recording proceeds screen-only
  with no warning — the exact UI-vs-output mismatch the effectiveCamId
  comment says it set out to kill.
- **Acceptance criteria:** zero-camera state mirrors the mic warning;
  recording with a ticked-but-unavailable webcam surfaces the existing
  webcam-failure toast; pins flipped.
- **Status:** done (round 37 — see Done)

## T-43 — Record settings persistence is inconsistent (MP4 checkbox; mount-writes)

- **Spec:** T-27 findings C+D. convertToMp4 is component-local state
  (the only Record preference that resets), while the corner-persist
  effect writes config.json on mere mount with no user-touched guard.
- **Acceptance criteria:** MP4 choice persists like the corner; no
  settings write occurs from mounting the route untouched (relaunch
  test asserts both); pins flipped.
- **Status:** done (round 41 — see Done)

## T-44 — "Discard recording" reports as a crash and strands a broken file

- **Spec:** T-27 finding E. Cancel SIGKILLs ffmpeg and the rejection
  surfaces as raw IPC text (same class as T-30); the calm "Recording
  discarded." copy exists but is never used on this path — and the
  half-written output .mp4 at the user's chosen path is never reaped
  (promoteTempWebm's finally reaps only its temp .webm).
- **Acceptance criteria:** deliberate cancel yields the calm copy, no
  error styling; the partial output file is deleted; pins flipped;
  usability ruling applies (user expects a discard, not a crash).
- **Status:** done (round 32 — see Done)

## T-45 — P1: image exports render at screen zoom, not document size

- **Spec:** T-25 findings BUG-EXPORT-ZOOM + BUG-EMOTE-SIZES (same root).
  ExportDialog captures stage.width() = doc.width x fit-to-container
  zoom, so a 1280x720 template exports at 956x537 at "1x" and the size
  varies with the window. The emote pack inherits it and hits the 4x
  zoom cap: labeled 28/56/112, actually 112/224/448 — Twitch rejects.
  Pinned in image.spec.ts (dimension pin + emote tripwire).
- **Acceptance criteria:**
  - [ ] Export pixelRatio computed against doc dimensions (independent
        of window size); "1x" emits exactly doc.width x doc.height.
  - [ ] Emote pack emits exactly 28/56/112; tripwire flipped.
  - [ ] Window-resize invariance asserted (two sizes, same bytes-dims).
  - [ ] LESSONS entry. Usability ruling: the labels are the promise.
- **Status:** done (round 28 — see Done)

## T-46 — variants dialog shows stale previews of a dead canvas, and saves at screen zoom

- **Spec:** T-25 BUG-VARIANTS-STALE. previews state survives close, so
  reopening after canvas changes shows renders of a canvas that no
  longer exists and hides the Generate button. EXTENDED round 28: the
  T-45 worker probed that `ThumbnailVariants.tsx:118` has the same
  screen-zoom capture bug T-45 just fixed in ExportDialog — saving the
  "Warm" variant of a 1280x720 template writes 956x537, and the
  existing variants test only asserts `w > 0`, so nothing pins it.
  `captureDocument` is exported from ExportDialog.tsx and fixes it in
  one line.
- **Acceptance criteria:** reopen regenerates or clears (Generate
  visible); stale pin flipped; variant saves go through
  `captureDocument` and a dimension pin asserts doc-size bytes.
- **Status:** done (round 40 — see Done)

## T-48 — chat highlight "+ clip" reports success for a clip it never adds

- **Spec:** T-23 FINDING-1. `addPeak` clamps the padded END to the
  source duration but never the START
  (`ChatHighlightPanel.tsx:83-89`), so when the chat log's timestamps
  run past the loaded source the range comes out reversed;
  `addClipFromRange` rejects it silently and `toast.success('Clip
  added')` fires anyway. Pinned in video-pipelines.spec.ts (toast
  fires, `Clips (1)` unchanged).
- **Acceptance criteria:**
  - [ ] A peak outside the source either lands as a valid clamped
        range or is refused with honest copy — the success toast fires
        only when the clip actually appears.
  - [ ] Pin flipped red-green; LESSONS entry (silent-success class).
- **Status:** done (round 32 — see Done)

## T-49 — watermark position never persists; dead "No presets" error path

- **Spec:** T-23 FINDINGS 2+3, same panel. `runExportQueue` persists
  `streamerHandle` + `filenameTemplate` only (`ExportPanel.tsx:177-178`)
  — a user who picks "top left" gets bottom-right back next launch.
  And `"No presets selected on any clip"` (`ExportPanel.tsx:204-207`)
  is unreachable: the Export button is disabled at `totalQueued === 0`
  and the queue is built from the same sum. Both pinned in
  video-pipelines.spec.ts.
- **Acceptance criteria:**
  - [ ] Watermark position persists and restores like the handle.
  - [ ] The dead path is removed (or made genuinely reachable and
        tested); no unreachable user-facing copy remains in the panel.
  - [ ] Pins flipped red-green.
- **Status:** done (round 41 — see Done)

## T-50 — custom presets can never be used for an export

- **Spec:** T-23 FINDING-4. A saved custom preset round-trips to disk
  but never becomes an export target — the per-clip preset grid maps
  `ALL_PLATFORM_IDS` only (`ExportPanel.tsx:357`), and the manager
  modal's own footer admits it. The whole feature is a dead end.
  Pinned in both directions (5 platform checkboxes, no custom entry).
- **Acceptance criteria:**
  - [ ] Saved custom presets appear alongside the platform presets in
        the per-clip grid and export at their stored dimensions
        (ffprobe-verified E2E).
  - [ ] Deleting a custom preset that clips have queued degrades
        safely (unqueue, never a crash or a ghost row).
  - [ ] Pins flipped red-green; usability ruling applies (saving a
        preset promises it can be used).
- **Status:** done (round 37 — see Done)

## T-52 — timeline click-to-scrub, and two seek edges the T-37 fix exposed

- **Spec:** T-37 worker findings, not fixed there. (a) Timeline renders
  a playhead from currentTime but has NO click handler — "click the
  timeline to scrub" is the most obvious seeking gesture and it does
  nothing; now that seeking works this is the most visible remaining
  gap (usability ruling: the playhead invites the click). (b)
  `Player.tsx:28` resets `currentTime = 0` whenever `source?.url`
  identity changes — a no-op while seeking was broken, a real playhead
  rewind now if source identity ever churns. (c) `nudge()` clamps to
  the ffprobe duration (2.0) rather than the media element's
  (2.020136), so tail nudges stop ~20 ms short of the real end.
- **Acceptance criteria:**
  - [ ] Clicking (and dragging) on the Timeline track seeks there;
        landed-playhead E2E like the T-37 assertions.
  - [ ] Source-change effect only resets the playhead on a genuinely
        different file (or is removed if redundant); regression test.
  - [ ] Tail nudge reaches the media element's own duration; unit or
        E2E pin.
  - [ ] Ledger rows for the new interactive surface in the same PR.
- **Status:** done (round 30 — see Done)

## T-53 — P1: selection handles and the grid are baked into image exports

- **Spec:** T-45 worker finding, probed on the fixed build. Konva's
  `Stage._toKonvaCanvas` draws ALL visible layers, and Canvas.tsx puts
  the Transformer (selection handles/border) and the grid overlay in
  stage layers — so exporting with a layer selected, or with Grid
  checked, writes them into the PNG/JPG bytes. Reachable from the
  default flow: select a shape, hit Export. The canvas-vs-export bytes
  differ exactly by the chrome.
- **Acceptance criteria:**
  - [ ] Exports (single, emote pack, and variants once T-46 routes
        them through `captureDocument`) exclude the Transformer and
        grid layers — hide-for-capture inside `captureDocument` (same
        neutralise-and-restore pattern, `finally`-guarded).
  - [ ] E2E: export with a selection and with Grid on produces bytes
        identical to the deselected/grid-off export of the same doc.
  - [ ] Riders (same files, deletion over addition): remove the dead
        `Canvas.tsx:446 getStageDataUrl()` (zero callers); refresh
        `defaultExportScale`'s doc comment, whose "match what the user
        sees" rationale described the bug T-45 removed.
  - [ ] LESSONS entry.
- **Status:** done (round 29 — see Done)

## T-54 — exports drop the document background

- **Spec:** T-45 worker finding. `doc.background` is a CSS style on
  the stage element, not a Konva layer, so no export captures it: PNGs
  come out transparent and JPGs composite onto black, while the canvas
  shows the template's background (e.g. the thumbnail templates'
  dark fill). Usability ruling: the user expects what the canvas
  shows. Nuance: the emote pack and overlay-style docs WANT
  transparency — that is the point of an emote.
- **Acceptance criteria:**
  - [ ] Exports paint `doc.background` behind the layers (PNG and
        JPG); the emote-pack path stays transparent; if a per-export
        "transparent background" choice is added, it defaults to
        matching the canvas.
  - [ ] E2E samples a background pixel from the exported bytes both
        ways.
- **Status:** done (round 40 — see Done)

## T-55 — full-suite E2E runs drop one roaming test under runner contention

- **Spec:** observed across rounds 27-28: full-suite runs (99 tests,
  ~2.3m) intermittently fail exactly one mouse-timing test — a
  different one each run (video-core trim drag, audio waveform drag,
  references tabs) — and every one is green standalone and in-file,
  across two workers' runs and the expediter's. The runner hosts
  several concurrent agent sessions; video-pipelines.spec.ts's header
  documents observed 50-100x slowdowns. Cost: every expedite now burns
  a re-run to discriminate flake from regression.
- **Acceptance criteria:**
  - [ ] Identify the shared timing assumption in the drag/gesture
        helpers (likely fixed-step mouse moves racing rAF-driven
        layout) and replace with condition-based waits, matching the
        deterministic-wait house style — no bare retries that would
        mask real regressions, no sleeps.
  - [ ] Ten consecutive full-suite runs green on a loaded box, or the
        specific failing gestures hardened with evidence of the race.
- **Status:** done (round 33 — see Done; closed on the AC's second
  branch — mechanism proven with a deterministic intruder harness,
  helpers hardened, 0 truncations post-fix across every arm)

## T-59 — a genuine convert crash still strands its partial output and toasts raw IPC text

- **Spec:** T-44 findings 1+2 — T-44 fixed the DELIBERATE-cancel
  branch only. A real ffmpeg crash mid-convert still (a) leaves the
  half-written .mp4 at the user's chosen path (pinned as a known gap
  in recordingCancel.test.ts so a fix flips it) and (b) surfaces in
  the renderer as `Error invoking remote method 'recording:finalize':
  ...` verbatim. Same class as T-30; use the T-44 sentinel shape.
  Rider: HighlightPanel.tsx:111-114 has the same unconditional
  toast.success — addClipFromRange now returns boolean, so the gate is
  one line (not currently reachable as a false success, but the shape
  is the disease).
- **Acceptance criteria:** crash branch reaps the partial file AND
  still reports an error, in friendly copy naming what failed; the
  known-gap pin flips; HighlightPanel gate added; negative tests
  discriminate per round-21 protocol.
- **Status:** done (round 39 — see Done)

## T-60 — the single-slot convert registry lets Discard kill an unrelated import

- **Spec:** T-44 finding 3, pre-existing. cancelActiveConvert() kills
  whatever convert child is in flight: an import transcode
  (convertForImport — flv/ts/wmv) running while a recording finishes
  would be killed by "Discard recording", and vice versa. Two
  long-running converts can also race the single slot.
- **Acceptance criteria:** cancellation is scoped to the job that
  asked (keyed registry or per-job handle); a Layer 5 or E2E proof
  that discarding a recording leaves a concurrent import transcode
  running to completion.
- **Status:** done (round 39 — see Done)

## T-57 — discarding an autosave has no error path

- **SEVERITY RAISED round 34:** the corruption banner's Clear button
  (dead code until T-33) now reaches discard() — a failing
  autosave:clear leaves the button spinning with no message, on a
  surface users can actually hit. Rider: the `lastRoute` settings key
  is dead (in SettingsKey, allowlist, and schema; zero readers or
  writers — T-47 restores route via the snapshot's place record
  instead). Delete it in this fix.
- **Spec:** T-31/T-32 worker finding. `AutosaveRestore.discard()`
  awaits `window.api.autosave.clear()` with no catch: a failed clear
  rejects unhandled and the user sees nothing (the "Autosave
  discarded." toast simply never appears, and the banner state is
  ambiguous). Now that Home renders toasts (T-31), an error toast has
  somewhere to land.
- **Acceptance criteria:** failed clear surfaces a specific error
  toast and leaves the banner in a truthful state; negative test
  proves the copy discriminates (round-21 protocol).
- **Status:** done (round 39 — see Done)

## T-58 — give References an undo history (owner ruled: yes, 2026-08-16)

- **Spec:** T-32 worker finding; the owner ruled that References gets
  a history like the other studios rather than a documented boundary.
  The references/moodboard store currently has none, so Home's "Undo
  last action" can never target reference work, and deleting a mood
  board is destructive-with-confirm while every other studio's
  destructive action is undoable.
- **Acceptance criteria:**
  - [ ] referencesStore gains the same history shape the other three
        studios use (past/future, canUndo/canRedo, the 50-step cap) —
        reuse the existing store history pattern, no fourth variant.
  - [ ] Undoable: board create/rename/delete (delete restores the
        board WITH its items), item add/remove, asset-canvas bridge
        state if it lives in this store. The delete confirm stays
        (it guards more than the store: cached thumbs), but a
        confirmed delete is now reversible.
  - [ ] References joins useGlobalUndo's module-level tracker (the
        counting reconciler picks it up from the store subscription
        list) and Home's "last:" readout names it.
  - [ ] Studio-level undo affordance consistent with the others
        (useUndoRedoHotkeys + header buttons per the T-15 pattern).
  - [ ] E2E: delete a board -> Undo restores it with items; cross-
        studio ordering test extended to a references edit; ledger
        rows updated.
  - [ ] Snapshot/restore interplay: the T-47 post-restore contract
        (Undo disabled after restore) applies to this store too.
- **Status:** done (round 38 — see Done)

## T-56 — Timeline playhead is a raw palette color; track space stops at the probe duration

- **Spec:** T-52 worker findings. (a) The playhead marker is
  `bg-pink-400` — a raw Tailwind palette color, violating the
  colors-from-tokens non-negotiable; predates round 19's retheme, and
  several E2E locators key on the class, so the swap needs its own
  change with locator updates. WIDENED round 33: WaveformView.tsx
  carries two raw rgba() literals in JS context (the drag-selection
  fill and the cut-region fill rgba(244,63,94,…) — rose-500, not even
  the accent) despite importing tokens.ts two lines up; same disease,
  same fix pass. (b) The track's coordinate space is the
  ffprobe duration, so its right edge sits ~20 ms short of the media
  element's real end — the last frames are unreachable by click or the
  End key (the Player's own nudge already reaches them post-T-52);
  upgrade path is publishing the element's duration into the store on
  `durationchange`.
- **Acceptance criteria:**
  - [ ] Playhead color comes from tokens.ts/tailwind.config.js (WCAG
        AA against the track); all dependent locators updated; the
        designTokensInSync check stays green.
  - [ ] Track space (click, drag, End, aria-valuemax) reaches the
        element's duration; the T-52 tail pin extended to the track.
- **Status:** done (round 42 — see Done)

## T-64 — the tutorial coachmark is aria-modal but traps no focus

- **Spec:** T-34/T-35 worker finding, pre-existing. The coachmark is
  role="dialog" aria-modal="true" with NO Tab focus trap and no focus
  restore on close — Tab walks out into the studio behind the scrim.
  Modal.tsx (98-112) already does both; the tutorial predates it.
  Rider: Tutorial polls its target every 300 ms with a fresh rect
  object AND re-issues scrollIntoView({behavior:'smooth'}) each tick —
  an open coachmark re-renders ~3x/s while nothing moves.
- **Acceptance criteria:** Tab cycles inside the coachmark; focus
  restores on close/skip (reuse Modal's mechanism per the ladder);
  poll only updates state when the rect actually changed and
  scrollIntoView fires once per step; E2E + unit per the standing bar.
- **Status:** done (round 46 — see Done)

## T-63 — Space on a focused crop button both clicks it and toggles playback

- **Spec:** T-38/T-39 worker finding, pre-existing. Player's key
  handler sits on the column with tabIndex=0 and exempts only
  INPUT/TEXTAREA, so Space on a focused crop preset button activates
  the button AND toggles playback. Now more visible with the crop row
  above the player.
- **Acceptance criteria:** Space on a focused button activates only
  the button (exempt BUTTON, or scope the handler); E2E asserts no
  playback toggle; existing Space-toggles-playback coverage still
  green.
- **Status:** done (round 42 — see Done)

## T-61 — a cut drag that starts on top of an existing cut does nothing

- **Spec:** T-36 worker finding, pre-existing. Every stored cut region
  gets its own makeDraggable even with drag:false/resize:false, and
  its document-level pointermove handler calls preventDefault() first;
  enableDragSelection's handler then bails on defaultPrevented. So
  dragging a new cut starting inside an existing one silently does
  nothing — the exact gesture a user makes to widen a cut. Usability
  ruling applies.
- **Acceptance criteria:** a drag starting inside an existing cut
  creates its own cut (or visibly extends — pick the behavior a user
  expects and say why); E2E asserts it; the T-36 overlap test's
  "starts in the gap" workaround note is retired.
- **Status:** done (round 42 — see Done)

## T-74 — text overlays never render on a clip that does not start at 0

- **Spec:** T-51 worker finding, proven on linux with drawbox as a
  build-independent stand-in. drawTextFilter emits
  enable='between(t,startSec,endSec)' in SOURCE-absolute seconds (the
  editor's Time fields show that same timeline), but runExportJob uses
  -ss clip.startSec — INPUT seeking, so frames reach the filter graph
  at t=0 and the window is clip-relative. For a clip starting at S
  with duration D the overlay shows only during t in [S, D] — late by
  S seconds, and gone entirely once S > D. Only a clip starting at
  0.00 behaves as promised. Transcript: clip 10->13 with the editor's
  default [10,13] window -> overlay ABSENT at all probed times; the
  same clip with [0,3] -> visible at all four.
- **Acceptance criteria:** the enable window is built clip-relative
  (subtract clip.startSec, or store it clip-relative — pick and
  document); Layer 5 case on a non-zero-start clip (drawbox stand-in
  on linux, drawtext under the win32 gate); the T-51 pixel tests'
  startSec: 0 note updated; LESSONS entry (two timebases, one field).
- **Status:** done (round 47 — see Done; the fix also divides by the
  speed multiplier, since setpts=PTS/speed moves the same clock — one
  step past the ticket's wording, proven by its own Layer 5 case)

## T-73 — one Escape closes every stacked modal at once

- **Spec:** T-72 worker finding, pre-existing. Each open Modal
  registers its own window keydown, so with a confirm stacked inside
  ExportDialog one Escape fires both handlers. Harmless today (the
  inner closing the outer is usually wanted) but it is the same
  topmost-claim gap T-72 fixed for ?; Modal now exposes
  openModalCount, so a per-instance depth claim is cheap.
- **Acceptance criteria:** Escape closes only the topmost modal;
  the stacked-confirm E2E asserts the outer dialog survives one
  Escape; existing single-modal Escape coverage green.
- **Status:** done (round 46 — see Done. The ticketed premise was
  wrong: no confirm ever stacks inside ExportDialog — no Modal opens
  over another anywhere. The REAL reachable stack was `?` over a
  tutorial coachmark, where one Escape did take both, plus a z-order
  bug leaving the overlay dimmed UNDER the coachmark scrim; both
  fixed via a shared topmost-claim stack, and Modal-over-Modal is
  pinned structurally for the day it becomes reachable.)

## T-72 — HotkeyOverlay's ? toggle stacks over open dialogs

- **Spec:** T-68 worker finding. The ? window listener has only the
  tagName guard, so ? behind an open Variants/Templates dialog stacks
  the overlay on top of it. It cannot take isModalOpen() naively — it
  renders its own Modal and would be unable to close itself; needs a
  topmost-modal notion or a self-exemption. Rider: RecordStudio's
  Escape-to-stop has the same shape, harmless today only because no
  Modal is reachable while recording — leave a guard or a comment so a
  future modal doesn't make Escape both close it and end the take.
- **Acceptance criteria:** ? is inert behind other modals but the
  overlay can still dismiss itself; E2E both ways; the Record Escape
  shape addressed or documented in place.
- **Status:** done (round 44 — see Done)

## T-71 — no semantic color tier: rose/amber/emerald raw palette classes repo-wide

- **Spec:** T-56 worker finding. There is no danger/warn/ok token
  tier, so text-rose-300, bg-rose-500, bg-amber-300, bg-emerald-400,
  border-amber-400/40 carry those meanings across ~12 files
  (VolumeMeter, SuccessIndicator, ReferencePanel notice + error cards,
  most delete buttons). Same disease as T-56's playhead, larger scope.
  Rider: hand-copied alpha literals of real tokens are now mechanical
  with withAlpha — Canvas.tsx:87,98 (INK_MUTED@0.18),
  canvasStore.ts:259,281; templates.ts/assetCatalog.ts are arguably
  document content, decide and document.
- **Acceptance criteria:** danger/warn/ok tokens added to both files
  + the sync test, WCAG AA shown per pairing; all semantic palette
  classes migrated with locators updated; withAlpha adopted for the
  alpha literals; owner screenshot review flagged (visual deltas).
- **Status:** done (round 44 — see Done)

## T-69 — a stale source selection keeps Start enabled after a refresh into nothing

- **Spec:** T-41/T-43 worker finding, pre-existing. selectedSourceId
  survives a refresh that returns an empty or changed list, so a user
  who picked a source and refreshed into nothing keeps Start recording
  enabled, pointing at a source that no longer exists (fails later at
  getUserMedia).
- **Acceptance criteria:** a refresh reconciles the selection against
  the new list (drop or reselect-first per the existing auto-select
  behavior); E2E: select real -> stub empty -> refresh -> Start
  disabled + the T-41 empty state shown.
- **Status:** done (round 43 — see Done)

## T-70 — installToastLog records every mounted element, not toasts

- **Spec:** T-41 worker finding. record.spec.ts's installToastLog (the
  export.spec pattern) logs the text of every element mounted under
  body, so panel copy pollutes ~12 assertions in that file (it broke
  the old T-41 pin's toEqual([]) on the fixed build).
  references.spec.ts already has the narrowed [role="status"] version.
- **Acceptance criteria:** the narrowed helper adopted repo-wide (one
  shared helper file per the ladder); the polluted assertions
  re-verified; a mutation proof that the narrow version still catches
  a real toast.
- **Status:** done (round 43 — see Done)

## T-68 — image hotkeys fire through open modals

- **Spec:** T-46/T-54 worker finding, pre-existing. ImageStudio's
  global key handler guards only INPUT/TEXTAREA, not "a modal is
  open" — with the Variants or Templates dialog up, Delete still
  removes the selected layer behind the scrim and R/O/L/P still
  switch the canvas tool.
- **Acceptance criteria:** studio hotkeys are inert while a Modal is
  open (shared mechanism if another studio has the same hole — grep
  first); E2E asserts Delete behind the Variants dialog removes
  nothing; existing hotkey coverage stays green.
- **Status:** done (round 43 — see Done)

## T-67 — tempCleanup.test.ts is polluted by other suites' temp families

- **Spec:** T-59/T-60 worker finding, pre-existing. The test clears
  only imagii-audio and imagii-concat, but pruneStaleTempFiles also
  scans imagii-import — running test:media (whose linux
  mpegts-segfault pin leaves a partial there) before npm test makes
  "handles a missing tempdir gracefully" fail with expected 0 to be 2.
- **Acceptance criteria:** the test isolates every family the
  function scans (clear or tempdir-scope them all); running test:media
  then npm test back-to-back is green.
- **Status:** done (round 43 — see Done)

## T-66 — References polish: failure notice contradicted by "No results."; delete toast should advertise undo

- **Spec:** T-58/T-30 worker findings. (a) ReferencePanel renders
  "No results." underneath a failure notice — now the COMMON failure
  view since hop-1 routes there too; reads as "the search ran and
  found nothing". One condition fixes it. (b) MoodBoardPanel's delete
  toast still says only "Deleted." — the action is reversible since
  T-58 and the toast is where the other studios advertise it.
- **Acceptance criteria:** no "No results." while a notice is shown
  (both asserted); delete toast names the undo path; copy per
  BRANDING_GUIDE.
- **Status:** done (round 42 — see Done)

## T-65 — auto-cropped exports carry a non-square SAR (anamorphic by ~0.25%)

- **Spec:** T-50 worker finding, pre-existing on the platform path.
  autoCropForAspect rounds crops to even pixels (1080x606 off a
  1080x1920 source is 1.782:1, not 1.778:1) and ffmpeg records the
  difference as SAR 405:404 instead of scaling — T-12's square-pixel
  rule is enforced only in runReframe. The T-50 Layer 5 suite asserts
  custom and platform paths are geometrically identical and documents
  this at the assertion.
- **Acceptance criteria:** export path emits SAR 1:1 (setsar or
  scale-after-crop, matching runReframe's approach); Layer 5 asserts
  square pixels on an odd-aspect crop; pins updated.
- **Status:** done (round 44 — see Done)

## T-62 — remaining mouse gestures still on the truncatable shape

- **Spec:** T-55 follow-through. The hardened drag.ts helper (send
  redundantly, poll the app's drawn state before release) covers the
  roster that actually failed; the same exposure remains in
  image.spec.ts's Transformer move/resize drags (~3 sites) and
  video-core.spec.ts's crop-overlay drag/resize. They have not failed
  yet; the mechanism (pointerout mid-drag when a sibling window maps)
  applies to them identically.
- **Acceptance criteria:** those call sites route through drag.ts (or
  its pattern); one loaded-box roster loop green. WIDENED round 37:
  image.spec.ts:1168 (layer-panel end-state test) asserts a
  gesture-derived coordinate at precision 0 instead of the file's own
  MOUSE_TOL — deterministically red at 1600x1200 Xvfb geometry, green
  at 1920x1080 (fit-zoom changes pointer->document rounding). Fix the
  tolerance in the same pass. WIDENED round 39: under the T-59 worker's
  self-generated load (two extra Electron launches at 2 workers), the
  audio waveform drag helper's readiness read returned NaN and the
  drag failed reproducibly — passes on an idle box at the same worker
  count (expediter confirmed 120/120). Harden the readiness read (poll
  a number, not a first read); `--workers=1` remains the documented
  fallback if flakes continue after conversion.
- **Status:** done (round 43 — see Done; closed on the fallback
  branch: workers pinned to 1 in playwright.config.ts after the
  residual crossing-event window was proven unpollable)

## T-51 — nothing anywhere renders watermark/text-overlay pixels (drawtext)

- **Spec:** T-23 finding 5 — a per-platform capability gap, same class
  as the round-20 mpegts segfault. The linux ffmpeg-static build has
  NO `drawtext` filter: any export carrying a watermark or a text
  overlay dies at graph init on dev boxes, so every dev/CI execution
  asserts drawtext's command string at most — its pixels are proven on
  no platform. The shipped win32 (gyan.dev) build has the filter, and
  the release workflow is the de facto Windows CI (LESSONS 2026-08-15).
- **Acceptance criteria:**
  - [ ] Layer 5 test gated `it.skipIf(process.platform !== 'win32')`
        proving watermark/text-overlay pixels land (diff vs a clean
        render of the same source — nonzero where the text sits, zero
        elsewhere; the caption burn-in PSNR-band technique applies).
  - [ ] A linux pin that FAILS when ffmpeg-static gains drawtext, so
        the gate gets lifted instead of rotting (mirror the mpegts
        segfault pin).
  - [ ] Runs in the release workflow's verify step; documented in
        mediaFormats-style per-platform caveat comment where the
        watermark graph is built.
- **Status:** done (round 45 — see Done; the win32 positives' first
  real execution is the v1.5.0 release run, by design)

## T-75 — studio hotkeys fire under an open tutorial coachmark

- **Spec:** T-73/T-64 worker finding, pre-existing. The T-68 hotkey
  guard reads `openModalCount()`, and the coachmark deliberately stays
  out of that count so `?` stays pressable during a tutorial (the
  T-72 exemption). Side effect: with a coachmark open over a studio,
  the bare-letter tool keys and Delete still reach the canvas behind
  the scrim — exactly the T-68 failure, resurrected through the one
  dialog the count ignores. The claim stack in `hooks/useFocusTrap.ts`
  now counts every open dialog including the coachmark, so the right
  reader exists; the studios just don't consult it.
- **Acceptance criteria:** bare-letter/Delete studio hotkeys are inert
  while a coachmark is open (guard on the claim stack, not
  `openModalCount` — `?` must stay live per T-72); E2E drives a letter
  key under an open coachmark and asserts the canvas did not change;
  existing hotkey and `?`-during-tutorial coverage green.
- **Status:** done (29bf594)

## T-76 — saving a result already on the board toasts "Saved to X" without saving

- **Spec:** T-73/T-28 worker finding, T-48 class (false success copy).
  `addToCollection` (src/main/search/moodboard.ts:221) silently
  returns the collection unchanged when the result's fullUrl is
  already on the board — the dedupe is right — but
  `ReferencePanel.saveInto` toasts `Saved to "X"` unconditionally, so
  a duplicate save reports a write that never happened. Usability
  ruling: the toast must tell the truth.
- **Acceptance criteria:** a duplicate save gets its own honest toast
  (e.g. already-saved wording), distinct from the success copy; the
  renderer learns the difference from the call it already makes (item
  count, or a flag on the IPC result — pick and document); E2E drives
  the double save and asserts both toasts; the negative discriminates
  per round-21 protocol.
- **Status:** done (131ef62)

## T-77 — aria-modal is a promise the DOM does not keep: background stays in the AT tree

- **Spec:** a11y review, round 46 (MED). Every dialog is
  `aria-modal="true"`, but Chromium does not enforce aria-modal for
  virtual-cursor/browse-mode navigation — the studio behind the scrim
  stays in the accessibility tree, so a screen reader can walk out of
  the dialog the Tab trap correctly contains. The honest mechanism is
  `inert` (or `aria-hidden`) on the app root while any dialog claim is
  live; the claim stack from T-73 is the single source of truth for
  "any dialog open".
- **Acceptance criteria:** while any Modal or coachmark is open the
  app root behind it is inert/aria-hidden and interactive content
  behind the scrim is out of the AT tree; released when the last claim
  drops (stacked dialogs must not un-hide early); unit-pin the
  claim-count edge; E2E asserts the attribute toggles with the dialog
  lifecycle.
- **Status:** done (7fbe336)

## T-78 — Audio and Image sliders have T-40's mirror-image bug: no undo coalescing at all

- **Spec:** T-40 worker finding, pre-existing. `audioStore.patchChain`
  (audio-studio/state/audioStore.ts:99-103) pushes a history step per
  call, and the Cleanup/Levels/secondary-track sliders call it on every
  `input` event (CleanupPanel.tsx:135, LevelsPanel.tsx:127,
  SecondaryTrackPanel.tsx:110,219); same for `canvasStore.updateLayer`
  behind the image-studio opacity slider (PropertiesPanel.tsx:83-88).
  One drag fills the undo stack with dozens of steps and Ctrl+Z moves
  the value one notch — the exact inverse of T-40's video-studio bug,
  and the same usability ruling applies: one gesture, one undo step.
  (Konva canvas drags are fine — they commit on onDragEnd /
  onTransformEnd.)
- **Acceptance criteria:** both stores get the video store's
  `historyKey` + `endGesture` pair (one binding, one implementation —
  extract if the ladder says so, per the T-15 precedent); a slider drag
  is one undo step and two consecutive drags are two; unit tests on
  both stores; E2E drives a real drag per studio and walks Undo once
  back to the pre-drag value; existing undo coverage green.
- **Status:** done (5c27663)

## T-79 — the launch-time thumbnail LRU deletes images boards still reference

- **Spec:** guide-sync QA review (HIGH), a round-47 decision reversed
  on evidence. `pruneThumbCache` is a pure mtime LRU with no
  reference check; round 47 chained it after `sweepOrphanThumbs` on
  every launch. But the sweep already removes every orphan, so by the
  time the LRU runs, every surviving file is one a board points to —
  past 500 MB it can ONLY delete referenced images, silently breaking
  saved boards. Worse, the tile `<img>` (MoodBoardPanel.tsx:183-196)
  has no error fallback: `cachedThumbPath` set + file gone = broken
  tile forever, which means the now-working Clear button breaks every
  tile too. Referenced thumbnails are user data, not cache overhead;
  a budget must never eat them (usability ruling).
- **Acceptance criteria:** the launch chain runs the sweep only — no
  LRU (with its only other caller gone, the budget machinery goes
  too: dead code); the Clear button keeps a true clear; the tile
  falls back to `item.thumbnail` when the cached file fails to load,
  so a cleared cache heals from the network instead of breaking; the
  round-47 launch-LRU E2E flips into a protection test (launch over
  budget deletes NO board-owned thumb); a fallback E2E drives Clear
  and asserts the tile recovers; USER_GUIDE / TESTING.md / ledger
  corrected; LESSONS entry (a maintenance pass chained after a
  correctness pass inherits its guarantees or breaks them).
- **Status:** done (round 48 — see Done)

## T-80 — a caret click inside a focused text field ends the undo gesture

- **Spec:** guide-sync QA review (MED), T-40 follow-on. The panel-level
  `onPointerUp={endGesture}` in ClipList.tsx:33 and
  TextOverlayEditor.tsx:42 catches slider releases — but a plain click
  INSIDE an already-focused text or number input (repositioning the
  caret mid-edit, double-clicking a word) bubbles the same pointerup,
  so one caption edit splits into several undo steps. Exactly the
  mid-gesture close T-40's design promised not to have; blur is the
  documented gesture end for text fields.
- **Acceptance criteria:** pointerup whose target is the focused
  text-entry control (text/number input, textarea — NOT range/
  checkbox, whose releases must keep ending gestures) does not end
  the gesture; one shared implementation for both panels with the
  decision as a pure exported predicate, unit-tested (node, no DOM);
  E2E types, caret-clicks, types again, and ONE undo restores the
  whole edit (discriminates: red against the unguarded handler);
  existing T-40 slider/drag coverage green.
- **Status:** done (round 48 — see Done)

## T-81 — captions burned over a clip range show the wrong part of the transcript

- **Spec:** content review 2026-10-09 (streamer lens), T-74's sibling.
  `whisperManager.ts` ~344-362: the clip-range burn pushes `-ss`/`-to`
  BEFORE `-i` (input seek resets timestamps to 0) and then applies
  `subtitles=<whole-source SRT>`, whose cues are in source-absolute
  time. A clip cut from minute 40 is captioned with words from the
  stream's first minutes. Every existing burn-in Layer 5 test uses
  startSec 0 — the same blind spot that hid T-74.
- **Acceptance criteria:** the burned window shows the cues for that
  span (`-copyts` + output-side seek, or shift the cues — pick and
  document at the seam, citing the T-74 LESSONS entry); Layer 5 case
  with startSec > 0 proving real cue text/pixels land in-range
  (red-first against today's code); LESSONS entry.
- **Status:** done (round 49 — see Done)

## T-82 — audio cuts + "Re-attach to video" desync the sound and cut the video's tail

- **Spec:** content review (streamer lens). `audio/chain.ts` ~55-63
  closes cut gaps (`aselect…asetpts` — audio shortens);
  `audio/process.ts` ~231-256 muxes `-c:v copy` + `-shortest`. From
  the first cut on, sound runs ahead of picture and the video's last
  N seconds drop. The waveform copy ("Drag…to select a region to
  cut") never says the video is untouched, and "Re-attach to video"
  defaults ON. Rider: `ExportDialog.tsx:53` leaves
  `<name>.cleaned.wav` (~0.7 GB/hour) beside the MP4 forever — no
  unlink anywhere.
- **Acceptance criteria:** decide per the usability tiebreaker —
  either cut the video too when re-attaching (matching what a user
  means by "cut"), or block/warn the cuts+re-attach combination with
  honest copy; Layer 5 case proving the shipped behavior; the temp
  WAV is deleted after a successful mux (and the failure path leaves
  no litter); LESSONS entry.
- **Status:** done (round 49 — see Done)

## T-83 — a manual crop is applied to every ticked platform and stretched to fit

- **Spec:** content review (streamer lens). `ffmpeg/filters.ts`
  ~274-282: `clip.cropRect` is applied verbatim, then
  `scaleFilter(preset)` forces the preset's exact WxH — a 9:16 crop
  with YouTube still ticked (the default) stretches ~3x wide. Nothing
  warns: `ExportPanel.tsx` passes `cropAspect={null}` so the
  red/green grid never reflects the crop, the red label reads "Trim"
  even when the reason is aspect ("Trim" says shorten the clip), and
  the reason text is hover-only. The safe-zone modal uses "clip" as
  noun and verb and fires on every Clip Kit run.
- **Acceptance criteria:** a cropped clip exports without distortion
  on every ticked platform (pad, per-platform crop, or refuse with a
  clear message — pick per the tiebreaker and document); the grid
  gets the real crop aspect; red labels say WHY ("Wrong shape" /
  "Too long") with the reason visible, durations in minutes; the
  safe-zone modal copy rewritten in plain words; Layer 5 case on a
  cropped clip exported to a mismatched preset; LESSONS entry.
- **Status:** done (round 50 — see Done)

## T-84 — the failure path speaks ffmpeg, not English

- **Spec:** content review (all three lenses agree; the largest
  cluster). ~22 catch sites toast raw `err.message` — the user reads
  "Error invoking remote method 'video:exportBatch': Error: FFmpeg
  exit 1: …" for ~4 seconds (STYLE_GUIDE already mandates
  `ipcErrorMessage`; only 3 sites comply). Worse classes: pressing
  Cancel reports as a red failure (SIGKILL → nonzero exit → the same
  catch) across export/ClipKit/GIF/compile/reframe/PiP/highlights/
  audio/model-download; the corrupt-autosave banner and project-load
  toast print validator strings ("videoStudio.clips not array");
  a moved video file aborts project load half-restored with a raw
  probe error; search failures name a "provider switch" that does
  not exist; `importDiagnostics` prepends raw ENOENT text; the
  ErrorBoundary says "render error" and asks the user to "report"
  with no channel. Sites: Home.tsx:15,33; AutosaveRestore.tsx:109;
  ExportPanel.tsx:312; ClipKitButton.tsx:160; GifPanel.tsx:66;
  CompilationPanel.tsx:63; ReframePanel.tsx:95; PipPanel.tsx:66;
  CaptionsPanel.tsx:91,139,161; HighlightPanel.tsx:105;
  VideoStudio.tsx:81; audio+image ExportDialog; ImportPanel.tsx:77;
  ThumbnailVariants.tsx:167; MoodBoardPanel.tsx:45;
  RecordStudio.tsx:376,396; referencesStore.ts:130.
- **Acceptance criteria:** one shared helper turns any error into
  plain language (strips the IPC envelope, maps known failures,
  keeps the raw text in the console); cancellation is neutral
  ("Export canceled. Files already finished are in your folder."),
  never a red error, across every cancellable job; failed export
  rows show a visible failed state after the toast fades; error
  toasts get a longer duration; the autosave banner / project-load /
  search / import / crash-screen copy rewritten per the review's
  suggested lines; project load keeps applying the studios it can
  and names the missing file; E2E drives a cancel and a failure per
  class and asserts the visible copy (discriminating negatives per
  round-21); LESSONS entry.
- **Status:** done (round 51 — see Done)

## T-85 — copy that promises what the code does not do

- **Spec:** content review (all three lenses). Confirmed falsehoods
  reaching users: ReferencePanel ~93-98 "All thumbnails are screened
  locally before display" (no screening code exists anywhere — only
  DuckDuckGo's own SafeSearch parameter); the reframe tutorial/panel
  "follow the action" / "Auto" (code: 'smart' === 'center', a fixed
  strip); Home "Capture screen + webcam + mic … one-stop alternative
  to OBS" (no game/desktop audio — `audio: false` on the screen
  stream; webcam-only impossible; Esc-to-stop only with focus);
  "the watermark field stamps your @handle on every export" while
  Clip Kit passes `watermark: null` and GIF/reframe/compile/PiP take
  none; absolute "Everything runs locally" while Reference Search
  and the caption-model download go online (BRANDING honesty rule);
  HotkeyOverlay "Save full app state" while mood boards are not in
  the project file.
- **Acceptance criteria:** per the usability tiebreaker, each item is
  ruled code-to-promise or promise-to-truth and documented: Clip Kit
  APPLIES the saved watermark (code fix + Layer 5 pixel check on one
  kit output) and warns on over-limit durations; Clip Kit also stops
  asking the safe-zone question on every run — the kit's whole point
  is all five platforms, so the answer is already given (round-50
  note: only the modal's copy changed; the frequency is this
  ticket's); the rest are copy fixes using the review's suggested lines (SafeSearch line names
  DuckDuckGo as the filter and search as the one online feature;
  reframe renamed a centered 9:16 crop with Left/Center/Right and
  the duplicate "Auto (centered)" option dropped; Record copy names
  what is and is not captured, incl. no game audio; local-first copy
  names its two online exceptions, guide updated to match); E2E pins
  the new copy where tests exist; LESSONS entry.
- **Status:** done (round 52 — see Done)

## T-86 — tutorials auto-run over empty screens, can't be skipped, and describe a different app

- **Spec:** content review (all three lenses). `useTutorial.ts` opens
  the tour on first visit, but with no media loaded the studios
  render only the importer, so the coachmark floats over nothing and
  tells the user to drag handles that don't exist. "Skip" calls
  `onClose(false)` and never persists, so the tour returns every
  visit. Step copy is stale or false: "pink line" (playhead is
  ember), "Open Auto-Highlights" (no such control), captions "into
  the export" (separate file), watermark claims (see T-85),
  'Choose file…' / 'Duck under voice' / "Quick fix wizard" naming
  mismatches, "Image Canvas" (see T-92), "Two tabs" (three), the
  14-format list summarized as "pretty much anything", "New:" tags
  on shipped features, and LUFS/whisper.cpp/FFmpeg jargon.
- **Acceptance criteria:** a tour step only shows when its target
  exists (or the tour starts after first import — pick per the
  tiebreaker); Skip persists (or is labeled honestly); every step's
  text matches the live UI's control names and real behavior, jargon
  removed, "New:" dropped; E2E: tour on an empty studio shows no
  orphaned steps, Skip then revisit shows no tour; existing tutorial
  coverage green; LESSONS entry.
- **Status:** done (round 52 — see Done)

## T-87 — "Suggest 4 titles" writes broken English

- **Spec:** content review (all three lenses, verified). PostChecklist
  VERB_BANK is past tense ('clutched', 'reacted to') while patterns
  append d/ing: "I clutchedd a boss fight so you don't have to",
  "Day 41 of reacted toing glitch". The {game} bank is five random
  titles the streamer may not play; "a achievement" breaks the
  article.
- **Acceptance criteria:** every generatable title is grammatical
  (base-form verbs + correct conjugation, a/an handled, or patterns
  that need none); the game comes from the user or is omitted;
  button relabeled "Title starters" per the review; unit test
  generates the full cross-product and asserts no "dd"/"toing"/
  "a a" artifacts; E2E keeps the copy-to-clipboard path green.
- **Status:** done (round 53 — see Done)

## T-88 — Record: the recovery hint points at a button that can't help, and Cancel eats the take

- **Spec:** content review (UX + streamer lenses). "No microphone
  found. Click 'Refresh sources'…" but Refresh only re-lists
  screens/windows; device lists load once on mount, and the single
  combined `getUserMedia({audio:true, video:true})` probe means a
  missing camera also blanks the mic list (silent catch). The
  native save dialog is titled "Save recording" but Cancel discards
  the take with no warning; "Discard recording" during a
  non-convert save is a no-op; "converting and writing to disk…"
  shows when nothing converts.
- **Acceptance criteria:** Refresh re-scans devices; the mic and
  camera probes are split so one missing device doesn't blank the
  other; the save dialog says Cancel discards; discard/convert copy
  tells the truth per state; the hints name the real recovery
  (Windows privacy settings); E2E/unit per the standing bar for the
  reachable parts, dispositions for the OS-dialog boundary;
  LESSONS entry.
- **Status:** done (round 54 — see Done)

## T-89 — captions: setup copy, English-only truth, and "Font px" that isn't pixels

- **Spec:** content review (streamer lens). The setup card sends the
  user to fetch "whisper.exe" (current whisper.cpp builds ship
  `whisper-cli.exe`; the internal resources path is shown raw); the
  model download never says it goes online; "the model file you
  choose determines languages" but the model and language are
  hard-coded English; "Font px" is scaled by libass PlayResY 288 so
  the default 32 renders ~120 px on 1080p (the LESSONS entry already
  documents the scaling); progress shows raw phase ids
  ("BUILDING-SRT") and a jittering fake percent (15 + random*10);
  burn-in runs on the original file, which no copy says.
- **Acceptance criteria:** setup copy matches the real binary name
  and says in one line what is manual vs automatic and that the
  download is online-once; English-only stated plainly; the size
  control is honest (relabel + show the effective size, or map the
  number to real pixels); phases get plain labels and the fake
  percent becomes an indeterminate bar; a line says captions burn
  into the original video, not the platform exports; existing
  caption tests green; LESSONS entry.
- **Status:** done (round 54 — see Done)

## T-90 — audio studio copy: broadcast-engineer language, a wizard that misreports, presets that over-save

- **Spec:** content review (all three lenses). LevelsPanel ships a
  developer note ("fixed at −1.5 dBTP this round"); the −14 preset
  pair snaps to the wrong entry (first-match lookup); FixWizard's
  summary derives from different logic than the patch it applies
  (highpass can read "off" while on) and "Start over" closes the
  dialog; cleanup presets silently save cut regions and the
  second-track file and re-impose old cut times on new recordings;
  the waveform cut copy never says cuts apply at export only; hum
  removal is fixed at 60 Hz (US mains); "AAC" exports a bare .aac;
  save/delete preset calls have no catch. Jargon sweep: loudnorm/
  LUFS/dBTP/highpass/de-ess/sidechain/mux in rendered copy.
- **Acceptance criteria:** the summary renders from the exact patch
  object applied; Start over restarts; presets save cleanup settings
  only (or say exactly what they include); the merged −14 entry or a
  fixed lookup; cut copy says "removed when you export"; loudness
  copy in creator terms per the review's lines; 50 Hz available or
  the label names 60 Hz mains; .m4a container or honest label;
  failures toast; unit/E2E per the standing bar; LESSONS entry.
- **Status:** done (round 55 — see Done)

## T-91 — Stream Graphics: toasts before saves, template labels that mislead, exports that carry hints

- **Spec:** content review (UX + streamer lenses). Export/variants
  toast "saved" before the native Save dialog resolves (a canceled
  dialog still gets a success toast; the emote pack means three
  dialogs); "Generate 3 variants" then "Save all 4"; the Twitch
  banner template's size story doesn't match what platforms accept;
  the "4K thumbnail … crisp shorts" line mislabels a 16:9 asset; the
  facecam "hole" is a tinted rect + hint text that BAKES INTO the
  export with no warning, same for "@yourhandle"/"Game name"
  placeholders and the 40%-opacity reference layer from mood boards;
  export scale shows no output pixels/size (2x default can exceed
  YouTube's thumbnail cap); the lower-third asset copy implies a
  video overlay imagii doesn't do.
- **Acceptance criteria:** success toasts fire only after a real
  save (or main sets the path); counts say "3 + original"; template
  and asset copy tells the truth about sizes and destinations; the
  hint layers are named as to-delete (or stripped on export — pick
  per the tiebreaker and document); the reference layer's copy says
  delete before exporting (or export skips it — same ruling); a
  pixel readout ("Output: 2560x1440") next to scale; E2E per the
  standing bar for the reachable parts; LESSONS entry.
- **Status:** done (round 55 — see Done)

## T-92 — terminology and microcopy: one name per concept, plurals, jargon, toast mechanics

- **Spec:** content review (voice audit's tables + both other
  lenses). One studio, four names ("Stream Graphics" vs "Image
  Canvas" on Home's last-undo line, tutorials, README/FOR_MIKE);
  highlights under five names; posting log vs diary; delete vs
  remove vs clear vs discard crossed between button and confirm;
  "Top L/Bot R" vs "Top left"; "Rect" vs "Rectangle"; lowercase
  outliers ("copy", "+ clip", "✕ delete"); "1 clip(s)" / "Found 1
  candidates" plural bugs across six sites; completion verbs vary
  (saved/exported/done — "PiP done."); success toasts carrying the
  only action ("Edit in Video Studio") last ~2 s and "Show" doesn't
  say "Show in folder"; raw ids and units in labels (BUILDING-SRT →
  T-89, "sustained-loud", "ig reels general", h264 · aac, LUFS
  tooltips, "Bucket sec"/"Pad sec", "V bitrate" + digits-only
  bitrates read as bits/sec, "30fps" vs "30.00 fps", missing GIF
  width unit, exports silently 30 fps with no label); highlight
  scores cap at 40 without chat; dialog dismiss labels vary
  (Esc/✕/Close/Done); dialect mix ("cancelled"/"tick" vs US
  spelling); color-grade sliders have no preview and no copy saying
  so; "Safe zones" means crop guides; Compilation hidden until 2
  clips; bare "+" board button lacks an aria-label. Round-50 add:
  the export grid's visible reason text now sits inside each
  platform `<label>`, bloating the checkbox's accessible name —
  restructure so AT hears the platform, not the paragraph.
- **Acceptance criteria:** BRANDING_GUIDE gains the copy-conventions
  section the audit recommends (canonical name table, sentence case,
  delete/remove rule, toast punctuation, voice) and the renderer is
  swept to match it; plurals correct at every site; action toasts
  get duration + "Show in folder"; digits-only bitrates rejected or
  auto-suffixed (unit test); the jargon list relabeled per the
  review; interactionWiring-style pin where cheap (e.g. the plural
  helper); guide-sync's reviewers re-run clean on the sweep;
  LESSONS entry.
- **Status:** done (round 56 — see Done; the guide-sync criterion
  rides the wave-close pass with T-93's)

## T-93 — USER_GUIDE and release notes: a feature list where a first session needs a walkthrough

- **Spec:** content review (streamer lens, section B/C). The guide
  starts at "Home" with no first-launch page (SmartScreen, the
  10-15 s silent unpack, antivirus, where data lives, Windows-only);
  no end-to-end "long recording → posted clip" recipe (pick folder,
  Clip 1 behavior, Export runs all clips, Show reveals the file); no
  "what imagii does not do" box (no game audio, no face tracking,
  English-only captions, projects store paths not media); stale or
  wrong lines: "or your webcam", "stamp your handle on every
  export", template sizes "1080p, 2K, 4K", the export-scale
  sentence, the cache bullet under the wrong studio, "no internet
  required (except image search)" contradicting the captions
  download; Chat spikes, Posting helpers, Compile, and the per-studio
  tutorial button are uncovered. The release body omits the file
  size, the slow first launch, the Windows requirement, and that
  "Source code (zip)" sits beside the exe.
- **Acceptance criteria:** the guide gains first-launch,
  first-clip-out, and limitations sections and every stale line is
  corrected against the code; the release body in release.yml
  follows the review's suggested text (dispatch/tag triggers
  untouched); claims spot-checked against handlers the way this
  review did; LESSONS entry not required (docs), but guide-sync
  re-run clean.
- **Status:** done (round 53 — see Done; the guide-sync criterion is
  satisfied by the wave-close guide-sync pass, scheduled after the
  last fix round)

## T-94 — the whole-video "Clip 1" rides along in every export and compilation

- **Spec:** content review (streamer lens, verified).
  `videoStore.ts` ~147-156: loading a source creates Clip 1 spanning
  the full duration with YouTube ticked; highlights add clips beside
  it; Export and Compile run ALL clips. Scan a 3-hour VOD, add five
  highlights, press Export — the full VOD re-encodes too, and the
  button only says "Export 6".
- **Acceptance criteria:** the user can tell and choose what
  exports (per the tiebreaker: e.g. adding the first highlight
  offers to drop/untick the whole-video clip, or export honors
  selection); the button says what it will produce; E2E drives the
  VOD+highlights path and asserts the full source is not silently
  re-encoded (or is clearly chosen); existing export coverage
  green; LESSONS entry.
- **Status:** done (round 50 — see Done)

## T-95 — the References "+" button overflows its column and the detail card eats the click

- **Spec:** found at round-49 expedite: two long-green E2E tests red
  in a fresh container. The sidebar's create row (`flex-1` input +
  button) overflows the 220 px clamped column because a flex item's
  default `min-width:auto` keeps the input at its placeholder's
  intrinsic width — which is FONT-dependent, so the same build is
  green or red per environment, and the shipped Windows app can hit
  it at ordinary window widths. The button lands under the detail
  card, which intercepts every click.
- **Acceptance criteria:** `min-w-0` on the input; the same token on
  every `flex-1` form control in the renderer (the class dies, not
  the instance); the two catching tests green; LESSONS entry.
- **Status:** done (round 49 — expediter fix; see Done)

## T-96 — a cropped clip compiled or GIF'd comes out uncropped

- **Spec:** round-50 worker finding, the wrong-file class. `concat`
  segments carry only start/end/name, and GIF export takes no
  cropRect either — a clip the user cropped to 9:16 is compiled or
  GIF'd at the full frame, silently. The T-83 fix covers platform
  exports only.
- **Acceptance criteria:** Compile and GIF honor the clip's crop
  through the same crop-is-the-new-frame chain T-83 built (one
  implementation — extend, don't copy); Layer 5 case each
  (red-first); existing concat/GIF coverage green; LESSONS entry.
- **Status:** done (round 57 — see Done)

## T-97 — the export grid can say "Great" while upscaling a small crop

- **Spec:** round-50 worker finding. The "picture is smaller than
  this output" check still reads the FULL source size, so a quarter-
  frame crop exported at 1080p upscales 2x and the card still says
  "Great". The crop now defines the frame everywhere else (T-83);
  this check is the straggler. Round-52 add: duration checks (the
  grid's and Clip Kit's shared limits) read SOURCE seconds and
  ignore `speedMultiplier`, so a 2x clip is warned "Too long" at
  half its real output length — same honesty straggler, same fix
  shape (evaluate the effective value).
- **Acceptance criteria:** the resolution check reads the effective
  frame (`cropFrameSize`); the reason copy says what happens
  ("smaller than this output — it will be scaled up and look soft");
  unit cases in presets.test.ts both ways; the grid E2E extended
  with a small-crop row; existing grid coverage green.
- **Status:** done (round 57 — see Done)

## T-98 — Cancel is not a latch: clicked between jobs, it cancels nothing

- **Spec:** round-51 worker finding. `video:cancelAll` only kills
  LIVE export children — a Cancel clicked in the gap between a
  batch's jobs is a no-op and the batch continues; Clip Kit's Cancel
  cannot stop its three thumbnail `extractFrame` calls at all
  (`cancelAllFrameJobs` is quit-only). The T-84 copy promises
  "Export canceled" — the click must make that true whenever it
  lands.
- **Acceptance criteria:** cancellation latches per batch/kit: jobs
  not yet started don't start, frame extracts are cancellable, and
  the T-84 sentinel flows from the latch too; a cancel landing
  BEFORE a runner's child spawns (the probe phase — round-57 note:
  Compile and cropped GIF probe first, as do platform export and
  Reframe) also latches; E2E lands a cancel in
  the between-jobs gap deterministically and asserts nothing more is
  written; existing cancel coverage green; LESSONS entry.
- **Status:** done (cfcd6ac (folded into T-112))

## T-99 — a project that extracted audio from a video points at a temp file the next launch deletes

- **Spec:** round-51 worker finding. Extracting audio from a video
  writes a WAV under the `imagii-audio` temp family; saving a
  project then stores THAT path, and launch-time temp pruning
  removes it — reopening says "Couldn't find aB3dE5fG7h.wav" with no
  way back. User data must never point into a temp family.
- **Acceptance criteria:** the project stores the original video
  path (+ re-extracts on open), or the extracted WAV is promoted out
  of the temp family when a project references it — pick per the
  tiebreaker and document; unit/E2E proves save -> prune -> reopen
  works; LESSONS entry.
- **Status:** done (530354a (folded into T-115))

## T-100 — cancel/failure leftovers: partial files, red "Canceled" bars, unlabeled audio rows

- **Spec:** round-51 worker finding, polish cluster on T-84's new
  states. A cancelled or failed export/GIF/reframe leaves its
  half-written output in the folder while the toast says finished
  files are there; a Canceled queue row keeps the danger-red bar
  under its neutral label; the audio ExportDialog's progress row has
  no Failed/Canceled label at all.
- **Acceptance criteria:** the half-written output of the job that
  was cancelled/failed is deleted (finished files stay; respect the
  T-59-era partial-output conventions and document any deliberate
  exception); Canceled rows drop the danger tint; the audio dialog
  gains the same Failed/Canceled labels; round-54 add: the captions
  progress row is cleared (or labeled) after a cancelled or failed
  burn-in instead of freezing at "Burning in… N%" with a dead
  Cancel button; round-55 add: the audio export's measure and
  render passes each restart the bar at 0 — label the passes or
  make one continuous bar so it does not read as a stall; round-56
  adds (same microcopy class, found by the sweep):
  ClipKitButton's `SRT not bundled (reason)` toast carries main's
  raw fragment; the audio waveform readout prints the raw codec id
  (pcm_s16le); reframe's progress prints raw phase ids; E2E pins
  each; LESSONS entry.
- **Status:** done (7b3e876, 8d6000b; folded into T-112)

## T-101 — addClipFromRange has no caller: dead code or a missing control

- **Spec:** round-53 worker finding. `videoStore.addClipFromRange`
  is exercised by tests only — no renderer control calls it (the
  old USER_GUIDE line about "mark ranges and add them" was stale
  for the same reason). Either the ladder's deletion rule applies,
  or a range-to-clip control was always intended and never wired.
  Round-54 add: `recording.save` (the legacy buffered save handler)
  is still exposed through preload and api.ts with no renderer
  caller — same class, same ruling.
- **Acceptance criteria:** decide (owner may rule): delete the
  action and retarget its tests at `addScannedClip`'s shared
  `appendRange`, OR wire a real "add range as clip" control with
  full interaction coverage. Either way, no exported store action
  without a caller survives; ledger updated.
- **Status:** done (32a0eac (folded into T-117))

## T-102 — the captions setup path may not exist or survive on the portable exe

- **Spec:** round-54 worker finding, the wave's most important
  open question for the shipped build. The setup card tells the
  user to place whisper-cli.exe at
  `process.resourcesPath/app.asar.unpacked/resources/bin`, but
  electron-builder.yml does not unpack `resources/bin`, and the
  portable exe unpacks itself to %TEMP% — so the folder may not
  exist, and a binary placed there may not survive a relaunch or an
  app update. If so, the entire captions feature is impossible to
  set up on the shipped artifact while the card claims otherwise.
  NEEDS A WINDOWS HAND-TEST first (owner checklist); the likely fix
  is a stable user-writable location (userData/bin) checked first
  by the resolver, plus the card naming that path.
- **Acceptance criteria:** hand-test confirms or denies; the
  resolver prefers a per-user stable directory that survives
  relaunch; the setup card names a path that is real on the
  portable build; unit tests for the resolver order; the release
  checklist covers a captions setup on a clean Windows machine.
- **Status:** open (blocked on the Windows hand-test)

## T-103 — which template sample texts strip on export (owner ruling)

- **Spec:** round-55 follow-on. The hint-layer mechanism now strips
  guide layers and placeholders ("Facecam goes here", "@yourhandle",
  safe-area frames, "Drop clip here") from exports, with a visible
  "won't export" tag and a rule-based table check over all 21
  template/asset cards. Three edges need the owner's call: (1)
  design-copy samples deliberately left exporting ("YOUR TITLE
  HERE", "Your Name", "TUTORIAL", the banner schedule line) — an
  unedited one still ships in a user's export; (2) there is no
  control to KEEP a hint layer in an export (workarounds: retype the
  text, which clears the flag by design, or delete-and-redraw); (3)
  mood-board reference layers saved in pre-round-55 projects carry
  no flag and still export (indistinguishable from user images —
  no reliable migration exists; documented disposition).
- **Acceptance criteria:** owner rules each edge; whatever is ruled
  gets the hint-table treatment (flag + tag + templateTruth row +
  pixel E2E) or a documented disposition.
- **Owner ruling (2026-12-23, "do what makes the most sense to an end
  user"):** (1) sample copy stays in the export, but never silently:
  a template's design-copy text layers ("YOUR TITLE HERE", "Your
  Name", "TUTORIAL", the schedule line) carry `sample: true` the way
  hints carry `hint`, editing the words clears it (the T-91 retype
  rule), and the image Export dialog, when any layer still holds its
  sample text, lists those layers by name with "still has the
  template's sample text" and its primary button reads "Export
  anyway" (the user can go back and edit, or ship it knowingly).
  (2) Every layer gets an "Include in export" checkbox in Properties
  (checked = not a hint); the LayerPanel tag stays as the indicator,
  so a safe-area frame or a reference can be kept on purpose and an
  ordinary layer can be left out. (3) pre-round-55 mood-board
  references: documented disposition, no migration.
- **Acceptance criteria (as ruled):** `sample` flag on BaseLayer,
  set by the template data, cleared on retype, round-trips through
  save/load; `templateTruth.test.ts` row: every design-copy text in
  every template is `sample`, every hint is `hint`, nothing is both;
  Export dialog names the sample layers and reads "Export anyway"
  only when one remains (red-first E2E: a fresh template export shows
  the notice and the button text, retyping the title clears both);
  "Include in export" checkbox on every layer, unit-pinned on the
  store, E2E: untick an ordinary layer and its pixels are absent from
  the export, tick a hint and its pixels are present (red first);
  ledger rows; LESSONS; the disposition for (3) restated in the
  ledger.
- **Status:** done (7dd937d, ce504c8)

## T-104 — raw palette hex in the highlight bars and safe-zone overlays

- **Spec:** round-56 worker finding, a non-negotiable breach found
  in passing (not copy, so not fixed in the sweep):
  `HighlightPanel.tsx` draws its two signal bars with raw hex
  (#f472b6, #fbbf24) and `SafeZoneOverlay.tsx` its three overlay
  colors (#f472b6, #fbbf24, #22d3ee) — the colors-from-tokens rule
  says these come from tokens.ts, and designTokensInSync cannot see
  them where they are.
- **Acceptance criteria:** the five literals come from tokens.ts
  (new tokens if no existing ones match, WCAG-checked per the
  rule); a structural pin keeps raw hex out of renderer source the
  way the no-prompt scanner works (scoped to src/renderer, test
  files excluded); existing visual coverage green.
- **Status:** done (32a0eac (folded into T-117))

## T-105 — Compile and GIF run a different recipe than the clip the user built

- **Spec:** round-57 worker finding, the wrong-file class. Compile
  ignores a clip's speed, color grade, text overlays, auto zoom and
  hype shake (a 2x clip compiles at 1x, audio included) — the crop
  now carries (T-96) but nothing else does; the GIF panel's "over
  about 10 s" warning reads source seconds and ignores its own
  speed select (the T-97 shape); the speed normalization exists in
  four copies (runExportJob x2, buildVideoFilter, outputDurationSec)
  — extract one `clipSpeed` as part of this; the Compile card has
  no verdict row telling the user what a crop loses.
- **Acceptance criteria:** a compiled segment carries the clip's
  full recipe through the same builders the platform export uses
  (one implementation; the audio side included for speed); the GIF
  warning reads output seconds; `clipSpeed` is the one speed read;
  Layer 5 red-first per carried stage (speed at minimum; grade/
  overlays as the builders allow); the Compile card shows a verdict
  line consistent with the grid's; existing coverage green; LESSONS
  entry.
- **Status:** done (944d1eb (folded into T-120))

## T-106 — export outputs can silently overwrite each other, and one boundary is unvalidated

- **Spec:** round-57 worker finding. `<source>_<w>px_<fps>fps.gif`
  and `<source>_compilation.mp4` are fixed names — the next job with
  the same settings silently overwrites the last; and
  `video:exportBatch` does not validate `clip.cropRect` at the IPC
  boundary (`assertOptionalCropRect` exists and is applied to the
  two new payloads only; a hand-edited project file reaches ffmpeg
  unchecked).
- **Acceptance criteria:** outputs never silently overwrite (a
  numbered suffix or a timestamp — follow whatever the platform
  export already does for collisions, or document that it has the
  same gap and fix both); exportBatch validates cropRect with the
  shared validator (note: this changes what a hand-edited project
  export does — the refusal must speak the T-84 voice); unit + E2E
  per the standing bar; LESSONS entry.
- **Status:** done (32a0eac (folded into T-117))

## T-107 — ffmpeg filter graphs that change the clip's length, drop its text, or refuse its frame

- **Spec:** 2026-12-22 full review, ffmpeg-pipeline + QA reviewers; every
  item reproduced against the bundled binary. (1) `autoZoomFilter`
  (`filters.ts`) omits `fps=` from `zoompan`, which restamps to 25 fps: a
  3 s 30 fps clip exports 3.6 s of video against 3 s of audio (60 fps: 2x).
  It also zooms toward the top-left (x/y default 0). (2) `escapeDrawtext`
  writes `\'` inside a single-quoted value, which the filtergraph parser does
  not honour: "Don't miss" drops the apostrophe or fails the graph, `%` is
  expanded, and `\n` renders a literal n. (3) `convertToMp4` (`convert.ts`),
  burn-in (`whisperManager.ts`), and PiP (`concat.ts`) hand odd-sized frames
  to libx264, which refuses them ("width not divisible by 2") — a 641x361
  window capture cannot be converted. (4) `probeVideo` returns coded
  width/height, so a phone video with rotation ±90 is treated as landscape
  and squashed. (5) PiP uses `-shortest`, so a longer overlay runs on a
  frozen base when the base has no audio, and a shorter one truncates the
  base. (6) Burn-in copies the source audio (Opus/PCM) into MP4.
  (7) Burn-in progress reads `out_time_ms` as milliseconds (it is
  microseconds) and ignores the duration, so the number is invented.
- **Acceptance criteria:**
  - [ ] Auto Zoom carries `fps=<preset.fps>` (one `fps=` stage before it as
        well, so VFR input is regular) and zooms on centre; Layer 5 asserts
        output duration equals the clip's (±0.1 s) for a 30 fps and a 60 fps
        source — red first.
  - [ ] Overlay/watermark text reaches drawtext through `textfile=` (a
        per-job temp file under the `imagii-export` temp family, removed
        after the run) with `expansion=none`; unit tests pin apostrophe,
        `%`, `:` , backslash and newline round-trips through the builder;
        the drawtext string shape test is updated. Layer 5 stays win32-gated
        for pixels, but a Linux Layer 5 case proves the graph PARSES with an
        apostrophe (use a stand-in filter if drawtext is absent, as the
        reviewer did).
  - [ ] One shared even-dimension stage (`cropToEven` or the existing
        `even()` helper, applied as `scale=trunc(iw/2)*2:trunc(ih/2)*2`) in
        convertToMp4, burn-in and PiP; Layer 5 converts a 641x361 source and
        PiPs an odd base — red first.
  - [ ] `probeVideo` swaps width/height when the stream's rotation (side
        data or `tags.rotate`) is ±90/270; unit test on a captured ffprobe
        JSON fixture.
  - [ ] PiP bounds output to the base's duration (`-t <base duration>`
        from the probe, no `-shortest`); Layer 5 with a longer overlay — red
        first.
  - [ ] Burn-in encodes audio as AAC 192k; Layer 5 burns into a WebM/Opus
        source and probes `aac` — red first.
  - [ ] Burn-in progress divides output µs by the probed duration; unit test
        on the parser with a fake child (the existing captionsProgress harness).
  - [ ] `npm run verify` and `npm run test:media` green; LESSONS entry.
- **Status:** done (4557ad7)

## T-108 — Record studio can lose the take: failed saves delete it, the X deletes it, Esc deletes it

- **Spec:** 2026-12-22 review, QA + Electron + UX reviewers agree. (1)
  `recording.ts` `finally { unlink(tempPath) }` runs on a FAILED convert or
  copy, so disk-full or the odd-size failure of T-107 deletes the only copy
  while the toast says "try again". (2) Closing the window or quitting while
  recording, converting, or at the save dialog runs
  `abandonAllRecordingStreams` with no confirmation. (3) Esc stops the
  recording and opens Save; a second Esc cancels the dialog and the take is
  deleted — the dialog title is the only warning. (4) With "Convert to MP4"
  off, the WebM is `copyFile`d as-is; MediaRecorder writes no duration
  header, `probeVideo` rejects `duration=N/A`, so "Edit in Video Studio"
  fails on every kept-WebM take. (5) `backgroundThrottling` is left on and
  the compositor draws on `requestAnimationFrame`, so a webcam PiP
  recording freezes when imagii is minimised behind the game. (6) Start
  stays enabled during setup (double-click starts two recorders); no
  `ended` handler on the capture track (a closed game window records
  frozen frames silently).
- **Acceptance criteria:**
  - [ ] The temp recording is deleted only on a successful save or an
        explicit Discard; on failure it is kept and the error names the
        path and offers "Show in folder" and Retry (the post-Stop card
        stays up with the take). Unit test with the recordingCancel harness:
        convert throws -> temp file still exists.
  - [ ] Cancelling the save dialog does not delete the take: the card
        returns to its "Save / Discard" state. Discard asks "Discard this
        recording?" (the shared confirm). recordingCancel tests updated.
  - [ ] `recording.ts` exports `hasLiveRecording()`; `index.ts` `close` and
        `before-quit` show a native confirm ("A recording is in progress.
        Quit and discard it?") when it is true; unit test on the predicate.
  - [ ] Kept-WebM saves remux with `-c copy` (writes the duration/cues);
        Layer 5 probes a MediaRecorder-style headerless WebM fixture (pipe
        ffmpeg's webm output through stdout to make one) after remux and
        gets a finite duration — red first.
  - [ ] `backgroundThrottling: false` on the BrowserWindow (document in
        LESSONS why: the compositor); Start disabled while setup is in
        flight; a capture track `ended` stops the recording and toasts
        "The window you were recording closed — recording stopped and
        saved" (then the normal save card).
  - [ ] MediaRecorder gets `videoBitsPerSecond` scaled by capture area
        (12 Mbps at 1080p30, 20 Mbps at 1080p60, proportional otherwise;
        shared pure helper, unit-tested) — Chrome's 2.5 Mbps default turns
        gameplay to mush before any re-encode.
  - [ ] Ledger rows updated for Start/Stop/Discard/Save; verify green;
        LESSONS entry.
- **Status:** done (9cb82ed)

## T-109 — the shell phones home for dictionaries and leaves the renderer unguarded

- **Spec:** 2026-12-22 privacy + Electron reviewers. Electron's
  spellchecker is on by default and on Windows downloads Hunspell
  dictionaries from Google's CDN with no user action — a phone-home, a
  bug under the local-first promise. Also: no `requestSingleInstanceLock`
  (the portable exe shows nothing for 10 s, a second double-click runs
  two instances over one autosave); no `render-process-gone` handler
  (a renderer crash leaves a blank window); `ELECTRON_RENDERER_URL` is
  honoured in the packaged app; no `will-navigate` guard, no
  permission-request handler, default menu keeps DevTools; CSP allows
  `connect-src ws:` everywhere and lacks `object-src`/`base-uri`/
  `form-action`; no `<meta name="referrer">`; default User-Agent names
  the app and Electron version to thumbnail hosts; `asarUnpack` ships
  ffprobe/ffmpeg for darwin/linux/ia32 (hundreds of MB the Windows user
  downloads and unpacks every launch); `fluent-ffmpeg`, `music-metadata`,
  `file-type`, `pdf-lib` are dependencies with no import in `src/`.
- **Acceptance criteria:**
  - [ ] `spellcheck: false` in webPreferences and
        `session.defaultSession.setSpellCheckerEnabled(false)`; a unit test
        over `index.ts` source (the structural style) pins both.
  - [ ] Single-instance lock with focus-existing-window; `render-process-gone`
        reloads the window (and logs the reason); renderer URL gated on
        `!app.isPackaged`; `will-navigate` denies everything but the app's
        own file URL; `setPermissionRequestHandler` allows only `media`
        and `display-capture`; `Menu.setApplicationMenu(null)` when packaged.
  - [ ] CSP: `ws:` only in dev (electron-vite's dev flag), add
        `object-src 'none'; base-uri 'none'; form-action 'none'`; add
        `<meta name="referrer" content="no-referrer">`; set
        `app.userAgentFallback` to a generic Chromium UA.
  - [ ] electron-builder.yml excludes non-win32-x64 binaries from both
        static packages (verify with `npm run build` + an inspection of
        the files list, documented in LESSONS); the four unused packages are
        removed from package.json (grep proves no import).
  - [ ] PRODUCT_GUIDE/README network list mentions the model download and
        the two external links; verify green; LESSONS entry.
- **Status:** done (736d0dc)

## T-110 — project files and boards can reach the network without the user asking

- **Spec:** 2026-12-22 privacy reviewer. (1) `projectValidation.ts` checks
  only that an image layer's `doc` is an object, so a shared
  `.imagii.json` can carry `src: https://…` and the canvas fetches it
  (a tracking pixel) on open. (2) `MoodBoardPanel` falls back to the
  REMOTE thumbnail URL whenever the cached file is missing and never
  re-caches; dropping that result onto the canvas stores the remote URL
  in the layer. (3) `moodboard.ts` fetches whatever URL the result
  carries (`http:`, `file:`). (4) A DuckDuckGo query starting with a bang
  (`!g`) can redirect to a third party; `net.fetch` follows. (5) A
  failed board save shows no toast.
- **Acceptance criteria:**
  - [ ] Image-layer `src` must be `data:` or `imagii-file:` to load; a
        project with an `https:` src is refused with the T-84 voice; unit
        test red first.
  - [ ] A missing cached thumbnail shows a placeholder (the existing
        broken-image state) and re-caches through main on next save; a
        canvas drop only ever carries the cached local path; unit/E2E.
  - [ ] Thumbnail fetch requires `https:`; DDG queries strip leading
        `!`/`\` tokens and fetch with `redirect: 'error'`; searchValidate
        tests extended.
  - [ ] Board save failure calls `reportFailure`; verify green; LESSONS.
- **Status:** done (24e3d8b)

## T-111 — the audio mix bus drops the voice 6 dB, runs to the music's length, and fails on silence

- **Spec:** 2026-12-22 audio-engineer + ffmpeg reviewers, measured.
  (1) `process.ts` `amix … weights='1 1'` leaves `normalize=1`, so adding
  a second track scales the voice by 0.5 (-6 dB), and when the shorter
  track ends the level jumps back. (2) `duration=longest`: a 4 s voice
  over a 12 s bed exports 12 s; ducked it stops at the shorter input, so
  the file length depends on the duck checkbox. (3) `parseLoudnormJson`
  passes `-inf` strings through; pass 2 rejects `measured_I=-inf`, so a
  muted-mic take with Even volume fails with a raw ffmpeg error.
  (4) Manual gain runs BEFORE loudnorm, so with Even volume on the
  slider does nothing. (5) Non-loudnorm chains have no limiter: compressor
  makeup (+6 dB) plus gain (+12 dB) clips. (6) Re-attach with cuts uses
  `setpts=N/FRAME_RATE/TB` on VFR video (every screen recording): a 10 s
  take with a 1 s cut came out 4.8 s and out of sync. (7) `afftdn` `nf`
  moves inversely to strength (Light assumes the loudest noise).
  (8) Fix Wizard: "a little" noise -> Medium; music gets Aggressive speech
  denoise and -16; hum notch always on. (9) LevelsPanel coerces every
  keystroke (`|| -16`), so `-18` cannot be typed; IPC allows targets up to
  0 that loudnorm refuses (-70..-5). (10) Copy: CleanupPanel's "-25 is
  about Medium" is Light's value; SecondaryTrackPanel says the track dips
  even when ducking is off.
- **Acceptance criteria:**
  - [ ] Both `amix` graphs carry `normalize=0` and end in
        `alimiter=limit=0.84:level=false` (-1.5 dBTP) before any mix-bus
        loudnorm; Layer 5 measures the voice's mean level with and without
        a silent bed within 0.5 dB — red first.
  - [ ] Both graphs use `duration=first`; Layer 5: 4 s voice + 12 s bed
        -> 4 s file, ducked and unducked — red first.
  - [ ] A non-finite measurement makes `parseLoudnormJson` return null and
        the caller skips loudnorm with the toast "This audio is silent, so
        volume levelling was skipped" (T-84 voice); Layer 5 on an
        `anullsrc` source succeeds — red first.
  - [ ] Manual gain is applied after loudnorm (then the limiter); unit on
        the chain builder; `audio:process` IPC clamps the target to
        -70..-5 and LevelsPanel keeps a draft string, clamping on blur
        (unit on the pure clamp).
  - [ ] Re-attach prefixes `fps=<probed avg fps>` before `select`; Layer 5
        on a VFR fixture (generate with `-vsync vfr` or a stuttered
        timestamp source) asserts duration = source - cut ±0.1 s — red
        first; the even-dimension stage from T-107 applied here too.
  - [ ] `nf` fixed at -30 for all three strengths, `nr` varies; wizard:
        mild -> Light, music -> Light + -14, hum asked separately with a
        50/60 Hz choice; fixPatch.test.ts updated for every combination.
  - [ ] The two copy lines corrected (second one conditional on duck);
        audioStudioCopy test green; verify + test:media green; LESSONS.
- **Status:** done (82d6897)

## T-112 — a studio forgets its running job when you leave it, and one panel's Cancel kills another's batch

- **Spec:** 2026-12-22 QA + UX + Electron reviewers; extends T-98/T-100.
  Export, Clip Kit, audio Export, highlight scan, chat log and transcript
  state live in component state (`ExportPanel.tsx`, `ClipKitButton.tsx`,
  `audio ExportDialog.tsx`, `HighlightPanel`, `ChatHighlightPanel`,
  `CaptionsPanel`): visiting another studio mid-job drops progress,
  results and Cancel, and the idle-looking button starts a second batch on
  top. Clip Kit's Cancel calls `video:cancelAll`, which also kills the
  Export panel's batch. Transcribe has no Cancel (main has
  `cancelTranscribe`, no IPC/preload); import conversion has no progress
  or Cancel; `audio/extract.ts` spawns an unregistered child that survives
  quit. A transcription finishing after the user loaded a different video
  attaches to the new one (`CaptionsPanel.tsx:95`).
- **Acceptance criteria:**
  - [ ] Job state (running, progress, results, jobIds) for Export, Clip
        Kit, audio Export, highlights, chat spikes and captions moves into
        the studio stores (not persisted to project); navigating away and
        back shows the live bar and a working Cancel; the Start button is
        disabled while its own batch runs; E2E for Export at minimum.
  - [ ] Cancel is per batch: Export cancels its jobIds, Clip Kit its own
        (frame extracts included) — folds in T-98's latch.
  - [ ] `captions:cancelTranscribe` IPC + preload + a Cancel on the panel
        during transcription; the completed transcript is dropped if the
        source path changed meanwhile (unit on the guard).
  - [ ] `video:convertForImport` reports progress and takes a jobId;
        Importer shows percent and Cancel; extract's child registered in
        the cancel registry (quit reaps it).
  - [ ] Ledger rows for every new/changed control; verify green; LESSONS.
- **Status:** done (cfcd6ac)

## T-113 — Video Studio: "+ Add text" makes an export that cannot run, and other wrong-file bugs

- **Spec:** 2026-12-22 QA + UX reviewers. (1) `TextOverlayEditor`'s
  default is `colorHex: 'white'`; `isValidTextOverlay` demands 6-digit
  hex, so "+ Add text" then Export/Clip Kit/Save project is rejected
  (`textOverlays[0] malformed`) and the autosave is refused as damaged.
  (2) The font picker has no effect: the filter always uses arialbd.
  (3) Overlays are placed blind — neither player nor OutputPreview draws
  them. (4) Clearing the watermark field never saves blank: Clip Kit
  keeps stamping the old handle. (5) Export toasts "Choose an output
  folder first" where GIF/Compile open the picker. (6) Selecting a clip
  neither seeks to In nor stops at Out — a clip cannot be previewed.
  (7) I/O/Space work only with focus in the Player, the timeline hint
  says "press I / O", the trim handles are tab stops with no keys.
  (8) ChatHighlightPanel's default padding never merges adjacent spikes
  (overlapping duplicates). (9) Number fields clamp per keystroke (size
  64 -> 84; times reformat mid-typing).
- **Acceptance criteria:**
  - [ ] Default `#ffffff`; `projectValidation`/store load migrates a
        literal `white` to `#ffffff` (regression test on the saved shape);
        E2E: add text -> export succeeds.
  - [ ] The font select maps to a real Windows font file (Arial, Arial
        Black, Impact, Verdana, Georgia, Trebuchet MS, Comic Sans MS —
        `C:/Windows/Fonts/*.ttf`) through one shared table used by
        drawtext and the preview; unit pins the table; unknown -> Arial.
  - [ ] OutputPreview draws each overlay's text at its x/y in its colour
        and relative size (Konva or absolutely positioned spans); E2E
        asserts the text is visible in the preview.
  - [ ] Watermark text persists as '' when cleared (settings test).
  - [ ] Export with no folder opens the folder picker and continues.
  - [ ] Selecting a clip seeks to its In; a "Play clip" control plays In
        to Out and stops; E2E.
  - [ ] Studio-level key handling for Space, I, O, `,`, `.`; trim handles
        are `role="slider"` with arrow keys (frame step, Shift = 1 s);
        HotkeyOverlay rows stay true (hotkeyTable test).
  - [ ] Spike merge uses a minimum gap so adjacent spikes merge and
        extend; unit red first.
  - [ ] Number inputs in TextOverlayEditor and PipPanel hold a draft
        string and clamp on blur (unit on the pure clamp).
  - [ ] Ledger rows; verify green; LESSONS.
- **Status:** done (2128e8e)

## T-114 — Stream Graphics: images cannot be resized, new text can be invisible, the layout breaks at 1080p windows

- **Spec:** 2026-12-22 QA + UX + design + a11y reviewers. (1)
  `Canvas.tsx` passes image layers a throwaway ref object, so `nodeRefs`
  never holds an image: no transform handles, or handles left on the
  previously selected shape. (2) The transformer effect does not depend
  on `tool`, so handles vanish after R then V. (3) `canvasStore.addText`
  fills with `BG_BASE`, the exact background of several templates —
  invisible text. (4) No "Blank canvas"; deleting the last layer removes
  the canvas and tools. (5) Line/pencil layers show no stroke controls;
  no W/H fields. (6) `LayerPanel` rows are `li onClick` — not keyboard
  selectable; MoodBoardPanel boards likewise. (7) Rotation presets
  overflow behind a scrollbar; layer names truncate at 1280. (8) Below
  the `lg` breakpoint (a 1024x640 window) the canvas paints over Layers
  and Export is off-screen with no scroll (`min-h-[400px]`, root
  `overflow-hidden`). (9) Transformer uses Konva's default blue.
- **Acceptance criteria:**
  - [ ] Image nodes register through `setNodeRef`; transformer clears when
        the node is missing and re-attaches on tool change; E2E resizes an
        imported image and asserts the layer's width changed.
  - [ ] New text picks `INK_BASE` or `BG_BASE` by the document
        background's luminance (shared helper, unit-tested both ways).
  - [ ] "Blank canvas" in ImportPanel (preset size picker); deleting the
        last layer keeps the empty document.
  - [ ] PropertiesPanel shows stroke colour/width for line and pencil;
        W/H fields for every sized layer.
  - [ ] Layer rows and board rows: the name is a `<button aria-pressed>`
        (interactiveNesting test green); rotation presets `flex-wrap`; the
        hint tag shortened so names survive at 1280.
  - [ ] Root scrolls below `lg`/short heights; canvas minimum height
        removed; a Playwright check at 1024x640 asserts Export is
        reachable.
  - [ ] Transformer border/anchor use `ACCENT` from tokens.
  - [ ] Ledger rows; verify green; LESSONS.
- **Status:** done (564362f)

## T-115 — projects that save but cannot reopen, and loads that replace work without asking

- **Spec:** 2026-12-22 QA + Electron + UX reviewers; extends T-99.
  (1) `project:save` has no size check; load refuses over 50 MB; images
  are stored as data URLs, so a few screenshots give "Project saved" then
  "Couldn't open", and autosave stops with only a console warning.
  (2) Converted imports (`imagii-import` temp family) are referenced by
  path like T-99's WAVs and pruned after 6 h. (3) "Edit in Video Studio",
  "Clean audio" and Home's Open replace the current studio state (and
  wipe undo) with no confirmation; Close asks. (4) Opening a project keeps
  studios absent from the file. (5) The restore banner returns on every
  Home visit offering the CURRENT session; "Later" is overwritten by the
  next autosave. (6) `useAutosave` debounce has no max wait and playhead
  updates keep resetting it, so nothing saves during playback.
- **Acceptance criteria:**
  - [ ] Save and autosave enforce the same cap with a visible message
        naming the cause ("This project holds N MB of images…") — unit red
        first; imported images over 2 MB are written to
        `userData/projects/assets/<hash>.<ext>` and referenced by
        `imagii-file:` path (T-110's allowlist admits it); projectValidation
        accepts the path form; round-trip test.
  - [ ] T-99 + import working copies: `userData/working/` instead of the
        temp family, with a project-referenced-files sweep at launch that
        only removes files no recent project or autosave points at (the
        T-79 pattern); unit on the sweep's `referenced` set; LESSONS.
  - [ ] One shared "Replace your current work?" guard used by Home Open,
        Edit in Video Studio, Clean audio, and project open; skipped when
        the target studio is pristine (the existing dirty predicates);
        E2E.
  - [ ] Project open resets studios absent from the file to defaults.
  - [ ] The restore offer appears once per launch and only for a snapshot
        older than the session start; "Later" hides it for the session.
  - [ ] Autosave: max wait 30 s regardless of resets; playhead changes do
        not schedule a save (unit).
  - [ ] Ledger rows; verify green; LESSONS.
- **Status:** done (530354a)

## T-116 — renderer-wide: native controls in Chromium blue, no focus ring, selected state by colour only, unnamed inputs

- **Spec:** 2026-12-22 design + a11y reviewers (grouped, counts in the
  reports). No `color-scheme: dark`/`accent-color` so ~60 checkboxes,
  sliders and scrollbars render light/blue; most raw buttons/inputs have no
  accent focus ring and `.btn-primary`'s ring is accent-on-accent;
  disabled styling inconsistent; inputs on cards have no border (1.06:1);
  selected state has no `aria-pressed` (9 sites); placeholder is the only
  label (10 sites) and two controls have no name; progress bars have no
  role (6 sites); hover-only buttons stay at opacity 0 on focus (2
  sites); action toasts expire before a keyboard user can reach them;
  accent-on-wash text fails AA (2 sites); many `.btn-primary` per view;
  toaster icons default green/red; "→ Canvas" label; no `<main>`; modals
  render two headings; Tutorial body not announced and smooth-scroll
  ignores reduced motion; Home not centred at 4K; Video Studio's side
  column is 12 stacked panels with the player scrolling away.
- **Acceptance criteria:**
  - [ ] `:root { color-scheme: dark; accent-color: theme(accent) }`; a
        global `:focus-visible` ring from tokens with `ring-offset-2
        ring-offset-bg-base` (`.btn-primary` included); `.btn-*` carry
        `disabled:opacity-50 disabled:pointer-events-none disabled:shadow-none`;
        a shared `.input` class with an `ink-dim` border applied to every
        bare input/select/textarea (structural test: no bare
        `<input`/`<select` without `.input` or an allowlisted class).
  - [ ] `aria-pressed`/`aria-current` on every selected-state control named
        in the a11y report; `aria-label` on every placeholder-only input and
        the two unnamed controls; one shared `ProgressBar` with
        `role="progressbar"` replacing the six hand bars; structural tests
        pin "no `<input` without a label or aria-label" and "no progress
        div outside ProgressBar".
  - [ ] Hover-only actions get `group-focus-within:opacity-100`; action
        toasts (`savedToast`) persist until dismissed or pause on
        focus/hover; Tutorial title+body `aria-live="polite"` and scroll
        honours `prefers-reduced-motion`.
  - [ ] Accent-on-wash text -> `text-ink-base`; one `.btn-primary` per
        studio view (Export), panel actions `.btn-ghost`; toaster icon
        themes from tokens; "Add to canvas"; `<main>` per route with focus
        moved to the h1 on route change; Modal renders one heading;
        Home `mx-auto`; Video Studio player sticky within its column.
  - [ ] designTokensInSync and copyConventions green; verify green;
        LESSONS.
- **Status:** done (af5e456)

## T-117 — hygiene: dead code, raw colours, output collisions, a validator that production can switch off

- **Spec:** folds T-101, T-104 and T-106 with the 2026-12-22 additions:
  design found eight more raw colours (`Tutorial.tsx` scrim,
  `Canvas.tsx`/`CropOverlay.tsx` shadows, `index.css` accent rgba,
  `OutputPreview.tsx` `#000`, `bg-black` in RecordStudio/Player,
  `bg-black/60` in MoodBoardPanel/ReferencePanel, ErrorBoundary's
  off-palette red); QA found that clip names repeat (`clips.length+1`
  after a delete) so two clips export to one path, and Reframe/PiP use
  fixed names; `video:exportBatch` does not check `outputFilename` is a
  bare filename; `assert.ts` turns every IPC validator into a warning
  when `NODE_ENV=production` is set in the user's environment.
- **Acceptance criteria:**
  - [ ] T-101: `addClipFromRange` and `recording.save` deleted, tests
        retargeted at `appendRange`.
  - [ ] T-104 + the eight sites: every colour from tokens (`withAlpha`
        for rgba; `theme()` in CSS); a structural test keeps raw hex/rgb/
        `bg-black` out of `src/renderer` (tests excluded, the documented
        ErrorBoundary exception listed explicitly with token values).
  - [ ] T-106 + QA: one `uniqueOutputPath(dir, name)` in
        `main/ffmpeg/paths.ts` adds ` (2)`, ` (3)` before the extension on
        collision, used by export, GIF, concat, reframe, PiP; clip names
        use the next unused number; `exportBatch` validates `cropRect` and
        `basename(outputFilename) === outputFilename`; unit + Layer 5
        (two jobs, two files) red first.
  - [ ] `assert()` always throws; the production-warn branch removed; test.
  - [ ] Ledger; verify + test:media green; LESSONS.
- **Status:** done (32a0eac; folds T-101, T-104, T-106)

## T-118 — burned captions are sized against a 288-line script, and no export can carry them

- **Spec:** 2026-12-22 streamer-workflow reviewer, confirmed against
  libass behaviour: `subtitles=` on an SRT assumes PlayResY=288, so
  `FontSize=56` ("TikTok bold") renders ~210 px on 1080p and ~373 px on
  1080x1920; the default 32 is ~213 px on vertical; `MarginV=40` is ~267
  px on vertical, under TikTok's UI. Cues have no word limit (a Whisper
  segment can be a whole sentence). Captions burn only into the ORIGINAL
  file; the platform exports and Clip Kit carry none, and burning first
  then cropping cuts the text — so there is no path to the single most
  posted artefact, a captioned vertical clip.
- **Acceptance criteria:**
  - [ ] `buildForceStyle` takes the output height and scales:
        `FontSize = round(px * 288 / outputHeight)` so the number in the
        panel is the pixel height on the OUTPUT; MarginV scales the same
        way from a per-position pixel margin (bottom: 10% of height on
        vertical, 5% on landscape); unit tests pin 1080p and 1080x1920.
  - [ ] Transcript cues are re-chunked to at most 6 words / 2 lines
        (shared pure helper, unit-tested) before the SRT is written.
  - [ ] `ExportJobSpec` gains optional `captions: { srtPath, style }`;
        `buildVideoFilter` appends `subtitles=` AFTER crop/scale with the
        scaled style; the Export panel and Clip Kit offer "Burn captions"
        when a transcript exists for the source; IPC validates the path
        (assertSafeAbsolutePath, `.srt`); Layer 5 burns into a 1080x1920
        export and asserts the frame differs from a control render — red
        first.
  - [ ] Ledger rows; verify + test:media green; LESSONS.
- **Status:** done (5034566)

## T-119 — platform presets and the kit: 30 fps everywhere, no Shorts, vertical sources crushed for X/Facebook

- **Spec:** 2026-12-22 streamer-workflow reviewer with sources. Every
  preset forces `fps: 30` (YouTube: keep the source rate; 60 fps gameplay
  is the norm) and the bitrate table is 30 fps's; there is no YouTube
  Shorts preset in the grid, and the kit makes a Short only when the
  source is already vertical (Shorts run to 3 min); from a vertical
  source the kit centre-crops X and Facebook to 16:9, keeping ~32% of the
  picture with no warning; kit thumbnails ignore the clip's crop and are
  not 1280x720; the hook badge grades the clip's first 3 s, which the
  scanner fills with 5 s of pre-roll, so it grades lead-in.
- **Acceptance criteria:**
  - [ ] Presets carry `maxFps: 60`; the runner emits
        `-r min(sourceFps, maxFps)` and picks the bitrate row for the
        resulting rate (1080p: 8M at ≤30, 12M at >30; vertical 1080x1920
        the same; 720p: 5M/7.5M); presetTablesInSync and the grid
        verdicts updated; Layer 5: a 60 fps source exports at 60 — red
        first.
  - [ ] A `youtube-shorts` preset (1080x1920, sweet spot 15-60 s, hard
        limit 180 s) in both tables, the grid, and the kit (the kit makes
        a Short from any source; the vertical-source swap becomes "YouTube
        1080p -> Shorts" with the existing suffix); clipKit tests updated.
  - [ ] From a vertical source the X and Facebook kit jobs keep 9:16
        (both platforms accept vertical) — no centre crop; clipKit test red
        first.
  - [ ] Kit thumbnails apply the clip's crop and scale to 1280x720
        (`extractFrame` takes an optional cropRect + size); unit on the
        args, Layer 5 on the dimensions.
  - [ ] The hook analysis window starts at the scanner's peak time
        (clip start + pre-roll) when the clip came from the scanner;
        unit.
  - [ ] Ledger; verify + test:media green; LESSONS.
- **Status:** done (d3eaeec)

## T-120 — one recipe: Compile, GIF and Reframe run the clip the user built

- **Spec:** folds T-105 with the 2026-12-22 streamer finding that
  Reframe also ignores the clip's manual crop, speed, grade, text and
  watermark and names its output without the clip (clip 2 overwrites
  clip 1). After T-107 and T-117 land, the builders and the unique-name
  helper exist to route all three through.
- **Acceptance criteria:** T-105's criteria verbatim, plus: Reframe's
  segment goes through `buildVideoFilter` (crop -> reframe strip ->
  grade/overlays/zoom/shake -> watermark) with `clipSpeed`, and its
  output name carries the clip name through `uniqueOutputPath`; Layer 5
  red-first for speed on Reframe as well; LESSONS.
- **Status:** done (944d1eb; folds T-105)

## T-121 — streamer features the review recommends (owner decision)

- **Spec:** 2026-12-22 streamer-workflow reviewer. Not bugs — features
  the five-minute loop wants. Listed for the owner to rank; none is
  dispatched in this round.
  1. Reframe layout "facecam over gameplay": two crop boxes stacked
     into 9:16 (the corner webcam is cut in half or lost by every fixed
     strip today).
  2. Game/desktop audio capture on Windows (WASAPI loopback via
     `desktopCapturer` audio or a loopback device) — gameplay clips
     without game sound are rarely postable.
  3. A global hotkey to stop recording and to drop a marker; markers
     become clips.
  4. Platform UI safe zones (TikTok/Reels/Shorts) in SafeZoneOverlay.
  5. Thumbnail export: byte-size readout and a JPG suggestion over 2 MB.
  6. An "even volume" (loudnorm -14) toggle on video export, default on
     for short-form.
  7. A processed-audio preview in Audio Studio so a setting can be heard
     before export.
  8. Auto-save recordings to a default folder and a persistent "Last
     recording" card, removing the Save dialog from the hot path.
- **Ranking (expediter, on the owner's "rank it yourself and ship the
  top ones", 2026-12-23).** Ordered by what the five-minute clip loop
  gains per hour of build, with "verifiable here" as the tiebreaker:
  1 (facecam over gameplay) -> T-129; 8 (auto-save recordings, Last
  recording card) -> T-130; 6 (Even volume on video export) -> T-131;
  3 (stop/marker hotkey, markers become clips) -> T-132; 4 (platform
  UI safe zones) -> T-133; 5 (thumbnail byte size, JPG nudge) ->
  T-134. Deferred: 2 (game audio capture) is Windows-only loopback
  that cannot be verified on this Linux runner and needs the same
  hand-test as T-102, filed as T-135 blocked; 7 (processed-audio
  preview) is the costliest item for a benefit Audio Studio's export
  already gives in one step, next round.
- **Status:** done (ranked; shipped as T-129 to T-134, T-135 blocked)

## T-122 — the Clip Kit's bundled .srt is on the source video's clock

- **Spec:** 2026-12-22 T-118 worker finding. The kit copies the
  transcript's `.srt` into the kit folder unchanged, so its cues are
  timed against the full source video. A clip that starts at 2:10
  gets a caption file whose first cue fires at 2:10 of a 20-second
  upload, which every platform's caption uploader then shows late or
  not at all. T-118 already shifts and speed-divides cues when it
  BURNS them into an export (the temp SRT per job); the copied file
  needs the same treatment.
- **Acceptance criteria:** the kit writes a per-clip `.srt` shifted to
  the clip's clock (start at In, divided by `clipSpeed`, cues outside
  the clip dropped), reusing T-118's shift helper; a clip with no cue
  in range gets no `.srt` and the toast says so in the T-100 voice;
  unit test on the shifted text red first; the Clip Kit E2E asserts
  the bundled file's first cue time; ledger row; LESSONS.
- **Status:** done (93a7932)

## T-123 — a Clip Kit with burned captions also bundles the .srt, and says it twice

- **Spec:** 2026-12-22 T-122 worker finding. With "Burn captions into
  exports" on, the kit writes captioned videos AND the matching `.srt`
  (T-122); a streamer who uploads both gets captions drawn twice, once
  in the picture and once by the platform. And when the clip has
  nothing said, two toasts fire: T-118's "saved without captions" and
  T-122's "no captions fall inside this clip".
- **Acceptance criteria:** when burn is on, the kit writes no `.srt`
  and the success toast says the captions are in the videos; when burn
  is off, the `.srt` is bundled as T-122 made it. A clip with nothing
  said raises ONE toast whichever way burn is set, saying the videos
  were saved with no captions because none fall inside the clip. The
  kit button's title names which it will do. Unit tests on the message
  selection red first; the Clip Kit E2E covers both settings; ledger
  row; LESSONS.
- **Status:** done (42ba8cb)

## T-124 — the GIF still ignores the clip's colour grade and text

- **Spec:** 2026-12-22 T-120 worker finding. After T-120, Compile and
  Reframe run the clip's full recipe through `buildVideoFilter`, but
  `buildGifFilter` (src/main/ffmpeg/gif.ts) still builds its own chain:
  crop, speed and scale only. A graded or captioned clip exports as a
  plain GIF.
- **Acceptance criteria:** the GIF's chain is `buildVideoFilter` with a
  GIF-shaped preset (the chosen width, height from the crop's aspect,
  the panel's fps) followed by the palette stages; speed is the
  panel's; Layer 5 red first on a saturation-0 grade (grey GIF frame vs
  coloured control); existing GIF tests green; LESSONS.
- **Status:** done (9b7c5bc)

## T-125 — video colour sliders split one drag into two undo steps when another slider has focus

- **Spec:** T-78 worker finding, 2026-12-23. `ColorGradePanel.tsx`
  ends the gesture with `onBlur={endGesture}` on the panel. Dragging
  slider B while slider A still has focus fires B's first `input`
  before A's `blur`, so B's drag records two steps (the audio sliders
  showed exactly this: `Expected "12" Received "26"` until blur was
  dropped). The video panel keeps the fault.
- **Acceptance criteria:** the grade sliders end a gesture on
  pointer-up and key-up only, as the T-78 audio and image sliders now
  do; E2E drags Brightness then Contrast back to back, presses Ctrl+Z
  once, and Contrast alone returns to its pre-drag value (red first
  against the blur version); existing colour-grade undo coverage
  green; LESSONS.
- **Status:** done (45482ee)

## T-126 — typed fields record an undo step per keystroke

- **Spec:** T-78 worker finding, 2026-12-23. Stream Graphics' layer
  Name, x/y, W/H, rotation, stroke px, text and colour fields (and the
  Video Studio text-overlay fields) call the store on every change
  with no history key, so typing "Intro" is five undo steps; Ctrl+Z is
  ignored while the field has focus (T-78 kept typed fields out of the
  hotkey) and afterwards walks back one character at a time. One edit
  should be one step.
- **Acceptance criteria:** a typed field passes a per-field history
  key and ends the gesture on blur or Enter (blur is right here: a
  typed field cannot be "dragged into" while another has focus); unit
  tests on the canvas store and the video store for a typed sequence
  = one step; E2E types a layer name, tabs away, presses Ctrl+Z once
  and the name is back to what it was; existing coverage green;
  LESSONS.
- **Status:** done (8e4890d)

## T-127 — Ctrl+V adds an image layer behind an open dialog or coachmark

- **Spec:** T-75 worker finding, 2026-12-23 (read, not run). The
  `paste` listener in `src/renderer/src/modules/image-studio/ImportPanel.tsx`
  has no dialog guard, so pasting while a Modal or tutorial coachmark
  is open still drops a layer on the canvas behind the scrim: the T-68
  failure through one more key.
- **Acceptance criteria:** the paste handler returns early when
  `hasDialogClaim()` is true (the T-75 reader); unit or E2E proves a
  paste under an open coachmark adds no layer and the same paste after
  closing it does (red first); existing paste coverage green; LESSONS
  and a ledger row.
- **Status:** done (791e245)

## T-128 — one control's blur ends another control's gesture

- **Spec:** T-125 worker finding, 2026-12-23; root cause of T-78's
  and T-125's "two steps" symptom. `endGesture` clears the store's
  single `historyKey` whoever calls it. `ClipList.tsx:40`,
  `Timeline.tsx:164` and `TextOverlayEditor.tsx:110` still end on
  blur, so a slider drag begun while the clip-name field or the
  timeline has focus records its first notch, is reset by that blur,
  and records the rest as a second step. Dropping blur per site (T-125)
  treats the symptom; the shared function is the fix.
- **Acceptance criteria:** `recordStep`/`endGesture` in
  `src/shared/undoHistory.ts` take the caller's key and clear the
  history key only when it matches (a stale blur is a no-op); every
  caller in the three stores passes its key; unit test: patch with key
  A, endGesture(B), patch with key A again = still one step; E2E:
  focus the clip-name field, drag the speed slider, Ctrl+Z once, the
  whole drag is undone and the name is untouched (red first);
  existing undo coverage green; LESSONS.
- **Status:** done (cfedd5e)

## T-129 — Reframe layout "Facecam over gameplay"

- **Spec:** T-121 item 1. Every fixed 9:16 strip cuts the corner
  webcam in half or loses it. A vertical gaming clip is two pictures
  stacked: the facecam on top, the gameplay below.
- **Acceptance criteria:** ReframePanel gains a fourth layout
  "Facecam over gameplay" beside Left/Center/Right; choosing it shows
  two draggable boxes on the player (reuse the crop-handle mechanism;
  one labelled "Facecam", one "Gameplay"), defaulting to the top-left
  corner (facecam) and the centre strip (gameplay); the export runs
  `buildVideoFilter` on the clip for colour, text and speed, then the
  two crops are scaled to 1080 wide and stacked with `vstack` into
  1080x1920, with the facecam taking the top third and the gameplay
  the rest (even sizes, letterbox-free: each crop is cut to its slot's
  aspect first); the payload carries both rects through the existing
  crop validator; Layer 5: two coloured regions in a test source end
  up top and bottom in the output, red first; E2E drives the layout
  button, both boxes and the export to a file; the preview's platform
  select shows the stacked result for this layout; ledger rows,
  LESSONS, PRODUCT_GUIDE one line.
- **Status:** done (c1d09f3)

## T-130 — recordings auto-save to a folder, with a "Last recording" card

- **Spec:** T-121 item 8. The Save dialog sits in the hot path: stop,
  dialog, type a name, convert. A streamer who just clipped something
  wants it kept and on with the show.
- **Acceptance criteria:** Record studio's Output card gains a
  recordings folder (default `Videos/imagii`, shown with
  `OutputDirLabel`, "Change…" opens the folder picker, persisted in
  settings); Stop saves straight into it with the T-107 filename
  template (no dialog) and the saving card shows the written path
  with "Show in folder", "Open in Video Studio" and "Rename…"; the
  Save-dialog path survives as "Save as…" on the card for the person
  who wants a different place; a failed write keeps the T-108 Retry
  flow; a "Last recording" card on the Record studio's idle screen
  shows the newest file in the folder with the same three actions and
  disappears if the file is gone; E2E: stop a recording, the file is
  in the folder with no dialog, the card names it, "Open in Video
  Studio" loads it; red first; ledger rows, LESSONS, PRODUCT_GUIDE
  and USER_GUIDE lines.
- **Status:** done (16e52cd)

## T-131 — "Even volume" on video export, default on for short-form

- **Spec:** T-121 item 6. Clips go out at whatever level the stream
  was. Platforms normalise, but a quiet clip loses the first second.
- **Acceptance criteria:** ExportPanel gains an "Even volume" checkbox
  (persisted; default on when every selected platform is short-form,
  off otherwise, shown on first open); when on, the export's audio
  chain appends single-pass `loudnorm=I=-14:TP=-1.5:LRA=11` after the
  speed filter (one `-af`, never two); the same flag reaches the Clip
  Kit and Compile; Layer 5: a -30 LUFS test tone exports to within 2
  LU of -14 with the flag on and stays near -30 with it off (measure
  with `ebur128`), red first; E2E toggles the box and asserts the
  persisted value; ledger row, LESSONS, PRODUCT_GUIDE line.
- **Status:** done (d133166)

## T-132 — global hotkey to stop recording and to drop a marker; markers become clips

- **Spec:** T-121 item 3. While streaming, the app is behind the
  game. Stopping a recording or flagging "that was good" must not
  need alt-tab.
- **Acceptance criteria:** main registers two `globalShortcut`s while
  a recording is in progress (defaults Ctrl+Shift+F9 stop,
  Ctrl+Shift+F8 marker; shown in the Record studio with the hotkey
  copy conventions; unregistered the moment the recording ends or the
  window closes; a registration failure is a visible notice naming the
  key, not silence); a marker stores the elapsed seconds in the
  recording's sidecar JSON next to the file; opening that recording in
  Video Studio offers "Make clips from 3 markers" which creates one
  clip per marker (15 s before to 5 s after, clamped to the file) as
  one undo step; unit tests on the marker-to-clip math and the sidecar
  read/write; E2E: a recording with two markers (driven over IPC, since
  Playwright cannot press a global shortcut) opens with the offer and
  makes two clips; red first; ledger rows (the global key itself is an
  OS boundary: HL disposition naming the IPC test), LESSONS,
  PRODUCT_GUIDE and USER_GUIDE lines.
- **Status:** done (0433fa8)

## T-133 — platform UI safe zones in the overlay

- **Spec:** T-121 item 4. The overlay shows aspect frames. TikTok,
  Reels and Shorts also paint their own UI (caption, buttons, progress
  bar) over the bottom and right of the picture.
- **Acceptance criteria:** `src/shared/safeZone.ts` gains per-platform
  UI insets for 9:16 (TikTok: bottom ~20%, right ~12%; Reels: bottom
  ~22%, right ~10%; Shorts: bottom ~18%, right ~12%; cite the source
  in a comment and keep the numbers in one table), the overlay shades
  the union of the selected platforms' insets inside the 9:16 frame
  with a one-word label, the T-113 text overlays flagged inside an
  inset get the existing pre-flight warning ("Title sits under
  TikTok's buttons"); unit tests on the inset math; E2E toggles the
  overlay with TikTok selected and sees the shaded region and label;
  ledger row, LESSONS.
- **Status:** done (4968f07)

## T-134 — thumbnail export: byte size and a JPG nudge

- **Spec:** T-121 item 5. YouTube refuses thumbnails over 2 MB; a
  1280x720 PNG often is one.
- **Acceptance criteria:** the image Export dialog shows the size of
  the file it will write ("about 2.4 MB"), computed from the real
  encode at the chosen format and quality (debounced, off the main
  thread's hot path); over 2 MB with a 16:9 thumbnail-shaped document
  the note reads "YouTube's limit is 2 MB. JPG at 90% would be about
  0.4 MB." with a one-click "Use JPG" that switches the format; the
  readout updates when format or quality changes; unit test on the
  note copy and threshold; E2E on a template export asserts the
  readout and the nudge, then the written file's size matches within
  10%; red first; ledger row, LESSONS.
- **Status:** done (05a38b5)

## T-135 — game/desktop audio capture on Windows (blocked: Windows hand-test)

- **Spec:** T-121 item 2. Gameplay clips without game sound are rarely
  postable. Chromium's `desktopCapturer` offers loopback audio only
  on Windows, and this runner is Linux.
- **Acceptance criteria:** owner hand-tests on Windows that
  `getUserMedia` with `chromeMediaSource: 'desktop'` audio returns a
  loopback track for a screen source; if so, the Record studio adds
  "Game audio" as a third checkbox beside Mic and Webcam, mixed into
  the recording; if not, the ticket records the finding and the
  fallback (a loopback device hint).
- **Status:** open (blocked on the Windows hand-test, like T-102)

## T-136 — the export size readout encodes on the UI thread

- **Spec:** T-134 worker finding, 2026-12-23. The "about 2.4 MB"
  readout re-encodes the whole document with synchronous `toDataURL`
  after every edit pause (twice when the JPG alternative is also
  measured). On a 4K document at 3x that is a visible hitch while the
  person is still working.
- **Acceptance criteria:** the measurement uses `canvas.toBlob` (async,
  encoder off the UI thread) and reports `blob.size`; a measurement
  started for a stale document/format/quality/scale is discarded
  when it resolves; the two encodes (current + JPG alternative) run
  one after the other, never in parallel; the readout, the nudge and
  the T-134 E2E stay green unchanged; a unit test on the stale-result
  guard; LESSONS.
- **Status:** done (e060460)

## T-137 — platform UI insets: Shorts is too small, and the top band is missing

- **Spec:** T-133 worker finding, checked by the expediter against
  published safe-zone checkers on 2026-12-23 (Socialync, Revid,
  AdManage, Kapwing, Adaptlypost; no platform publishes official pixel
  values, so the table stays an approximation and says so). Agreement
  points: Shorts covers about 672 of 1920 px at the bottom (title,
  channel, Subscribe, sound) and 192 px on the right, far more than
  the 18%/12% shipped; every platform also covers a top band (status
  bar, "Reels"/"Shorts" title, TikTok's Following/For You tabs) that
  the overlay does not shade, and a title placed at the top of a
  Short is the common case. A guide that under-shades is worse than
  none: the person trusts the clear area.
- **Acceptance criteria:** `PLATFORM_UI_INSETS` gains `top` and reads
  TikTok { top 0.06, bottom 0.20, right 0.12 }, Reels { top 0.11,
  bottom 0.22, right 0.10 }, Shorts { top 0.15, bottom 0.30, right
  0.16 }, with the comment naming the checkers and the date and
  calling the figures approximations; `uiSafeRect` subtracts the top
  too; the overlay shades the top band with the same label style; the
  pre-flight line covers text under the top band ("sits under
  Shorts' title"); unit tests updated and extended for `top`; the
  T-133 E2E stays green; LESSONS.
- **Status:** done (02a9f48)

## T-138 — "Export to TikTok" and the Clip Kit ignore the stacked Reframe layout

- **Spec:** T-129 worker finding, 2026-12-23. A clip set to "Facecam
  over gameplay" exports stacked only through the Reframe panel; the
  platform grid's 9:16 exports (TikTok, Reels, Shorts) and the Clip
  Kit still cut a strip, so the person builds the layout and then
  loses it on the button they actually press.
- **Acceptance criteria:** when a clip has `reframeLayout.stacked`,
  every 9:16 platform export and the kit's vertical files use the
  stacked graph (one implementation: the T-129 builder, called from
  the export path when the preset is 9:16); non-vertical platforms are
  untouched and the preview says so (it already does for Reframe);
  the kit's `.srt` and burned captions still line up; Layer 5: a
  stacked clip exported to the tiktok preset has the red region on
  top, red first; E2E: set the layout, Export to TikTok, assert the
  output's top-third pixel; LESSONS, PRODUCT_GUIDE line.
- **Status:** done (cb69442)

## T-139 — the watermark's default corner is under every short-form platform's buttons

- **Spec:** T-133 worker finding, 2026-12-23. The watermark defaults
  to bottom-right, which TikTok, Reels and Shorts cover with their
  action column. The pre-flight does not check it, so the one brand
  mark the person adds is the one thing the platform hides.
- **Acceptance criteria:** for a 9:16 export of a short-form
  platform, the watermark is placed inside that platform's
  `uiSafeRect` (T-133/T-137): the chosen corner, moved inward past
  the insets, not a different corner; the Settings copy for the
  position says so in one line; unit test on the placement math;
  Layer 5: the watermark's pixels land above the bottom inset on a
  tiktok export (red first against today's bottom-right); the
  pre-flight does not need a new line once placement is right;
  LESSONS, ledger row.
- **Status:** done (ced87f6)

## T-140 — Reframe's vertical file ignores "Even volume"

- **Spec:** T-131 worker finding, 2026-12-23. Platform exports, the
  Clip Kit and Compile follow the Even volume box; Reframe writes a
  vertical clip with sound and does not, so the one vertical file a
  streamer posts most is the one left at stream level.
- **Acceptance criteria:** the reframe request carries `evenVolume`
  (read by the panel through `readEvenVolume`, validated as an
  optional boolean), and reframe.ts builds its `-af` with
  `buildExportAudioFilter(speed, evenVolume)` plus `-ar 48000` when
  on, the same as export.ts; Layer 5: a -30 LUFS source reframed with
  the flag lands within 2 LU of -14 (red first); LESSONS line under
  T-131.
- **Status:** done (ced87f6)

## T-141 — Reframe levels by default: it only ever makes a short-form file

- **Spec:** T-139/T-140 worker finding, 2026-12-23. With no saved
  Even volume choice, the box defaults from the ticked platforms; a
  new clip ticks YouTube, so Reframe's vertical file, which is only
  ever for TikTok, Reels or Shorts, goes out at stream level. The
  person did not choose that; the default did.
- **Acceptance criteria:** `readEvenVolume` takes what the export is
  for: Reframe asks as short-form, so an unset choice reads on; an
  explicit saved choice (the box ticked or unticked by hand) is
  honoured everywhere; the Reframe panel says in one line "Sound is
  levelled to what TikTok, Reels and Shorts expect." with a "Keep
  original sound" button (saves the choice off), or "The original
  sound is kept." with "Level the sound" (expediter amendment: a
  one-click action, never a tick-then-untick instruction); unit test
  on the three cases
  (unset+short-form = on, saved off = off, saved on = on); the T-140
  Reframe E2E asserts 48 kHz without ticking the box first; LESSONS
  line under T-131.
- **Status:** done (5adf016, ea5f9f8)

## T-142 — the crop guides draw a centre strip on a stacked clip

- **Spec:** T-138 worker finding, 2026-12-23. With "Facecam over
  gameplay" set, the player's Crop guides still draw the centre 9:16
  strip with the app-UI shading inside it. Since T-138 that strip is
  not what any vertical export produces; the two boxes are.
- **Acceptance criteria:** when the selected clip's layout is
  stacked, the 9:16 guide and the short-form UI shading are drawn on
  the two boxes' stacked result instead (the facecam box as the top
  third, the gameplay box below, each with its slot's shading: the
  top band on the facecam, the bottom and right bands on the
  gameplay), and the other ratio guides are hidden with the overlay
  legend saying "Guides follow the Facecam over gameplay layout"; the
  pre-flight's text check judges text against the stacked frame too;
  unit test on the stacked-frame guide math; E2E: set the layout,
  turn guides on, assert the centre-strip rect is gone and the two
  box outlines carry the shading; red first; LESSONS, ledger row.
- **Status:** done (335d653)

## T-143 — the live preview while recording is black

- **Spec:** T-132 worker finding, 2026-12-23, confirmed in source. In
  `startRecording` (src/renderer/src/modules/record-studio/RecordStudio.tsx)
  `previewRef.current.srcObject` and `camPreviewRef.current.srcObject`
  are set before `setPhase('recording')`, but both `<video>` elements
  render only when `phase === 'recording'`, so the refs are null and
  nothing is attached. The recording view shows an empty area where
  the screen and webcam should be; the person cannot see what they are
  capturing.
- **Acceptance criteria:** the preview and webcam `<video>` elements
  get their streams once mounted (a callback ref or an effect on
  `phase` reading `streamRef`/the cam stream), and again if the
  elements remount; E2E: during a recording, both preview elements
  report `srcObject` set and `videoWidth > 0` (red first: today both
  are null); the webcam preview is absent when no webcam is on;
  LESSONS, ledger row.
- **Status:** done (e5db916)

## T-144 — the webcam shows twice while recording

- **Spec:** T-143 worker finding, 2026-12-23. The recording view's main
  preview is the composed picture, webcam included. A second, separate
  webcam thumbnail floats at the bottom right of it. Until T-143 both
  were black; now that they work, a streamer sees two of themselves and
  can reasonably think the file has two webcams. The thumbnail can also
  cover part of the preview.
- **Acceptance criteria:** the recording view has one preview, the
  picture that is being written to the file; the separate thumbnail and
  the code that only served it are gone, while the camera is still
  released on Stop and when it cannot join; E2E: with a webcam in the
  take there is exactly one `<video>` in the recording view and the
  webcam's pixels are in it at the chosen corner (red first on the
  count); LESSONS, ledger row, and any guide text naming the thumbnail.
- **Status:** done (3cefd63)

## T-145 — hear the cleaned sound before exporting

- **Spec:** T-121 item 7, deferred from round 61. Audio Studio plays
  only the original. To hear what Denoise, Even volume or ducking did, a
  person has to export a file, find it, and play it, once per setting.
- **Acceptance criteria:**
  1. The waveform card has a "Hear it cleaned" button beside Play. It
     plays about 15 seconds from the playhead through the same chain the
     export runs, second track and removed parts included. If the
     playhead is at the end, it starts early enough to have sound.
  2. It is what the export will sound like: Even volume uses the gain
     measured on the WHOLE file, never on the 15 seconds, so a quiet
     passage is not played louder than the export will have it. The
     measurement is kept while the source and the settings that affect
     it are unchanged, so the second listen is quick.
  3. While it prepares, the card says so with real progress and the
     button becomes "Cancel"; while it plays, the button is "Stop".
     Pressing Play on the original stops the preview and the reverse;
     the two never sound together.
  4. Changing any setting, or closing the source, stops a preview that
     no longer matches. Nothing plays by itself afterwards.
  5. A failure says what happened in plain words and leaves the button
     usable. A silent take previews, unlevelled, without an error.
  6. No preview file is left behind: a new one replaces the last, and
     closing the source, leaving the studio or quitting removes it.
  7. Layer 5: the previewed span matches the same span of a real export
     for (a) Even volume on a file with a quiet and a loud half, (b) a
     removed part inside the span, (c) a second track, which must be at
     the same moment of the music. Each must fail against the naive
     version (window-measured gain, unshifted cuts, music from 0:00).
     E2E: the button to audible playback, Stop, Cancel, mutual
     exclusion, a setting change, and the failure path. LESSONS only if
     a bug is found; ledger rows, PRODUCT_GUIDE and USER_GUIDE.
- **Status:** done (ef749f3)

## T-146 — Audio Studio's labels and menu spill out of their boxes

- **Spec:** expediter screenshot check, 2026-12-26. In the Cleanup panel
  "Medium", "Aggressive" and "Custom" ran past their buttons below
  1920 px wide, and "Aggressive" at 1920 too. In Levels, the Platform menu
  ran past the panel. While "Hear it cleaned" played, the meter sat at
  -60 dB because it was wired to the original's player only.
- **Acceptance criteria:** nothing leaves its button or panel at 1100,
  1366 and 1920 px wide; the meter follows whichever sound is playing;
  E2E for both, red first; LESSONS, ledger row.
- **Status:** done (60f9571)

## T-147 — The 1.6.0 release does not build on Windows

- **Spec:** release run 52195620047, 2026-12-28, failed at the typecheck.
  `FixWizard.tsx` and `fixWizard.ts` are one name on Windows. CRLF
  checkouts would have failed next. Run 52196103332 then failed on two
  tests that assumed Linux paths and file closing.
- **Acceptance criteria:** no two modules differ only by case; checkouts
  are LF on every platform; a unit test guards both, red first; the
  Windows release run passes; LESSONS.
- **Status:** done (1b2f2f7, 4f494f6; Windows run 52199485561 passed)

## T-148 — A sped-up clip's picture runs behind its sound

- **Spec:** release run 52196433856, 2026-12-28: the T-118 caption test
  failed on Windows only. With ffmpeg 6.1.1 a clip above 1x carries up to
  two extra frames, so the picture is up to 67 ms late.
- **Acceptance criteria:** export, Compile and Reframe of a 4 s clip at 2x
  hold exactly 60 frames on both ffmpeg versions; the T-118 test passes
  unchanged; Layer 5 tests, red first; LESSONS.
- **Status:** done (a7613f6)

---

## Done

### Round 62 (2026-12-26) — hear it before you export

The last item from T-121: "Hear it cleaned" plays 15 seconds through the
export's own chain, levelled by the whole file's measure (T-145). The recording
view shows the webcam once, in the picture being recorded (T-144). Audio
Studio's buttons and menu stay inside their boxes, and its meter follows the
preview (T-146). The guides
now say which files carry the watermark and where saves go, and the test behind
that claim reads the code instead of pinning a sentence.

### Round 61 (2026-12-23) — T-121's top items, and what shipping them uncovered

Ranked and shipped from T-121: a "Facecam over gameplay" Reframe layout (T-129) that
the 9:16 platform exports and Clip Kit's vertical files also use (T-138), with the
crop guides drawn on its two boxes (T-142); recordings that save themselves to
`Videos/imagii` with a "Last recording" card (T-130), global hotkeys to stop or
drop a marker from inside a game and "Make clips from N markers" (T-132), and the
live preview while recording, which had been black since the recorder was built
(T-143); "Even volume" on video export, default on for short-form (T-131), which
Reframe follows (T-140) and levels by default with a one-button "Keep original
sound" / "Level the sound" (T-141); platform UI safe zones in the overlay (T-133)
with corrected Shorts insets and the top band (T-137), and a watermark that moves
in past the buttons (T-139); the thumbnail's byte size with a JPG nudge (T-134),
read off the UI thread (T-136). T-135 (game audio on Windows) waits on a Windows
hand-test, with T-102.

Round 60 — T-103 ruled and built. Template sample copy ("YOUR TITLE
HERE", "Your Name") still exports, but the Export and Thumbnail
variants dialogs name every layer that still holds it and the button
reads "Export anyway"; retyping clears the flag; ready-to-post lines
("BE RIGHT BACK", "STARTING SOON") are not nagged. Every layer has an
"Include in export" checkbox, the person's choice outranks the
placeholder rule, and a layer they excluded is tagged "won't export"
rather than "hint". Pre-round-55 mood-board references stay a
documented disposition. Expedite: verify 2591/2591 (129 files), E2E
image + home-chrome + references + continuity 83/83.

Round 59 — the four tickets left open before the review, and the
four their fixes uncovered. T-75: studio hotkeys and Ctrl+Z are
inert under a tutorial coachmark (the claim stack's
`hasDialogClaim()`, not `openModalCount`); T-127: so is Ctrl+V.
T-76: saving a picture already on a board says `Already on "X"`
instead of claiming a write, and pushes no undo step. T-77: the app
root is `inert` while any dialog claim is live, so a screen
reader's browse cursor cannot walk out of a dialog; Modal, the
coachmark and the toaster portal to `document.body` to stay live.
T-78, T-125, T-126, T-128: one gesture is one undo step everywhere
— audio and image sliders, the video colour sliders, every typed
field, and a drag begun while another control has focus — through
one `recordStep`/`endGestureFor(key)` pair in `src/shared/undoHistory.ts`
that every store uses; Ctrl+Z works with a slider focused. Expedite:
verify 2559/2559 (129 files), test:media 154 passed, 8 skipped, full Playwright
219/219 under xvfb.

Round 58 — the 2026-12-22 full review, as tickets and fixes:
T-107 to T-124 (folding T-98, T-99, T-100, T-101, T-104, T-105,
T-106). Nine review agents swept the code; every finding that held
against the source or the real ffmpeg binary became a ticket, each
shipped by a worker on its own commit and expedited here with its
checks re-run. ffmpeg: Auto Zoom no longer retimes clips to 25 fps,
drawtext reads its text from files, odd frames are snapped even, the
mix bus keeps the voice at level and the export at the clip's length,
captions are sized in output pixels and reach every platform export
and the kit, and Compile, GIF and Reframe run the clip's whole recipe
through the one builder with unique output names. Shell and privacy:
no dictionary download on launch, one guarded window, crash recovery,
local-only image layers, honest thumbnails, no redirect follows. Record
never loses a take; projects reopen and a load over work asks first;
jobs keep running across studios and leave no half-written files;
exports keep 60 fps, Shorts exists, vertical video is not cut down for
X and Facebook. Renderer-wide: focus rings, names, states, one
ProgressBar, one dialog heading, a <main> per page, action toasts that
wait. Expedite: verify 2525/2525 (127 files), test:media 154 passed, 8 skipped, full
Playwright 210/210 under xvfb. Owner items: T-121 (feature
recommendations, needs ranking), T-102 (Windows hand-test), T-103
(ruling on template sample text).

Round 57 — content fix wave batch 10: T-96 + T-97, the last of the
review's wrong-file class. T-96: the crop stage extracted byte for
byte from buildVideoFilter into `cropToFrame(crop, source,
targetAspect)` — one implementation, three callers. Compile
segments carry the clip's crop, then a centered cut to the
compilation's 16:9, then the normalizing scale (the worker's
correct veto of my "keep the mixed-sizes mechanism" direction: that
mechanism WAS the stretch, and an uncropped non-16:9 source now
center-cuts instead of stretching — T-83's rule extended to its
last holdout, flagged and accepted). GIFs keep the shape the user
drew (null aspect skips the cut; height follows width). Both IPC
payloads carry the rect, validated by the repo's first rect
validator (with a 1% edge tolerance for Rnd's whole-pixel
rounding). Layer 5 proves exclusion: a red marker the crop excludes
yields zero red pixels in the compiled and GIF'd outputs
(red-first: 17956 and 1154 leaked pixels at HEAD). T-97: verdicts
take the CLIP — `evaluateSuccess` and `platformsOverLimit` share
`outputDurationSec` (speed-divided) and `cropFrameSize`, so the
grid and the kit cannot disagree; a small crop reads "The picture
is smaller than this output — it will be scaled up and look soft";
a 2x clip is judged at its real output length (red-first: TikTok
never reached "Great" at 2x on HEAD, and the kit raised its modal
for a file that fit). Expedite: verify 2177/2177 (102 files), build
clean, test:media 101/101 (+6 gates; mandatory), full Playwright
173/173; worker's six mutations reviewed (incl. the narrow redo of
an over-broad one — the discipline holding), one independent
expediter mutation at the untouched null-aspect seam (the skip
removed -> 5 named reds across gif/filters pins, concat rightly
green — per-caller semantics proven; byte-identical restore ->
45/45). Worker findings filed: T-105 (Compile ignores
speed/grade/overlays — the recipe class continues; GIF's 10 s
warning; the four speed copies; a Compile verdict row) and T-106
(fixed output names silently overwrite; exportBatch's unvalidated
cropRect boundary); the probe-phase cancel gap amended into T-98.

Round 56 — content fix wave batch 9: T-92, the terminology sweep,
plus a latent click-eater fixed at its root. BRANDING_GUIDE now has
the Copy conventions section (canonical name table, sentence case,
Delete/Remove/Clear/Discard verb rules — the worker's sharper
definitions accepted: Delete = a saved thing, always confirms;
Remove = an item in what you're editing — toast rules, voice,
dismiss labels) and the renderer was swept to match: Stream
Graphics everywhere at last (Home's last-undo line, README,
FOR_MIKE, the history doc), highlight naming unified ("Chat spike
finder"; "Found 1 highlight" plural-correct via countOf at ten
pinned sites), posting log unified, corners spelled out, verbs
paired between button and confirm (the posting-log delete gained
the confirm its verb requires), dismiss labels one "Close" per
dialog (two duplicate footers deleted), US spelling, units spaced,
"Crop guides", the compile card visible-but-disabled at one clip
with its reason, the board "+" labeled for AT. Behavior fixes
inside the sweep: digits-only bitrates auto-suffix to kilobits
(and a lowercase m becomes M — ffmpeg reads m as MILLIbits; bare
numbers over 100000 are refused with the working spelling);
highlight scores renormalize over the weights in play, so a
chatless scan can reach 100 instead of capping at 40; the export
grid's reason text moved to aria-describedby so a checkbox's
accessible name is "YouTube", not a paragraph (plus the
pointer-interception fix that made the tiles clickable for
Playwright and mice alike). The send-back: my gate run caught the
emote-pack E2E timing out under a success toast — the worker proved
the interception LATENT at HEAD (react-hot-toast cards take pointer
events; run order had hidden it) and fixed it at the root: every
toast card is pointer-events none, only the reveal buttons are
auto, with unit + click-through E2E pins and a mutation proving
both layers (accepted cost, documented: hover no longer pauses a
toast). Enforcement: copyConventions.test.ts scans rendered strings
(and all literals for the name rules — the original "Image Canvas"
hid in a Record value) with a discrimination block; 35 reds against
HEAD source. Expedite: verify 2113/2113 (99 files), build clean, no
main/preload changes so no test:media (claim verified by diff),
full Playwright 167/167; worker's five mutations reviewed, one
independent expediter mutation at the untouched suffix seam
(normalization dropped -> the named m-is-mega pin red,
byte-identical restore -> 18/18). Findings: T-104 filed (raw hex in
the highlight bars and safe-zone overlays — a token-rule breach the
sweep could not touch), three microcopy stragglers folded into
T-100, main's lenient isValidBitrate boundary kept deliberately
(old preset files still load; the form is the strict layer) and
documented.

Round 55 — content fix wave batch 8 (recovered through two container
restarts with the tree intact): T-90 + T-91, plus a blocker found
and fixed on the way. The found bug: EVERY audio export taken from a
video threw before its Save dialog opened — the default "Re-attach
to video" asks the name/pick IPC for format mp4, which both handlers
rejected, and Layer 5 had always driven below the IPC so nothing
caught it (AUDIO_SAVE_FORMATS now shared, E2E through the real
panel, LESSONS'd). T-90: the FixWizard builds ONE patch and renders
its summary from it (it can no longer report "off" while applying
"on"); Start over restarts; presets save cleanup settings ONLY —
stripped at save AND ignored at apply for old files on disk, so a
pre-existing preset cannot re-impose cut times; the two −14 loudness
entries merged (killing the snap-back); hum removal gained the 50 Hz
mains option (red-first Layer 5: tones at five frequencies through
both settings); AAC writes a real .m4a (Layer 5: container
verified); the waveform cut copy says WHEN cuts apply; the
engineer's vocabulary left the rendered copy under an AST scan with
a discrimination block. T-91: image saves moved from the blind
a[download] to main-owned IPC saves — the toast follows the WRITE, a
canceled dialog toasts nothing, the emote pack is one folder picker;
the new trust boundary validates magic bytes, caps allocation
before decoding, and reduces names to traversal-proof leaves;
template hint layers (facecam guide, "@yourhandle", safe-area
frames) carry a visible "won't export" tag and are stripped by
captureDocument's chrome mechanism — retyping a hint text layer
clears the flag so a user's real handle can never silently vanish
(worker's correct extension, mutation-proved); mood-board reference
layers get the same flag at creation; every size/destination claim
across all 21 template/asset cards is table-checked
(templateTruth.test.ts), with the social clip card's well corrected
to a true 9:16 and the "Twitch banner" renamed to the profile
banner it actually is; the export dialog shows the real output
pixels and warns past YouTube's thumbnail size. Expedite: verify
1955/1955 (95 files), build clean, test:media 95/95 (+6 gates;
mandatory — hum argv + .m4a container), full Playwright 164/164;
worker's three mutations reviewed, one independent expediter
mutation at the untouched sanitizer seam (separators survive into
the file name -> the named traversal pin red, byte-identical
restore -> 13/13). Findings routed: T-103 filed (owner ruling on
design-sample copy in exports; keep-a-hint control; the documented
no-migration disposition for pre-round-55 reference layers), the
two-bars audio export note folded into T-100. hum60's stored name
kept for project/preset compatibility, documented.

Round 54 — content fix wave batch 7: T-88 + T-89. T-88: device
scanning extracted pure (`devices.ts`) — the mic and camera probes
are SEPARATE, each in its own try/catch, so a missing camera can no
longer blank the mic list; "Refresh sources" re-scans devices too
(with a scan-sequence guard so racing clicks cannot interleave
state); stale device picks are dropped on every scan; the hints
name the real recoveries (plug it in / Windows privacy settings /
Refresh); the native save dialog says "Save recording (Cancel
discards it)"; the post-Stop card tells the truth per state
("converting…" only when converting, Discard disabled when nothing
cancellable remains) via pure `saveCard.ts`. T-89: the resolver
accepts whisper-cli.exe (current builds) first and whisper.exe
second; the setup card divides the manual and automatic steps in
one honest line and says the model download goes online once;
"Captions are English only." stated plainly; "Font px" is now
"Size" with the true rendered height beside it ("about 120 px tall
on 1080p" for the default 32 — PlayResY 288, stored semantics
untouched); the made-up progress percents are GONE — phases without
a measurement render an indeterminate bar (reduced-motion safe),
per the new STYLE_GUIDE rule "a progress number is a measurement or
absent"; a ranged burn with no cues toasts "No captions in this
range — exported without captions" (runBurnIn reports `captioned`);
the References online line re-ruled and fixed in panel AND tour.
Expedite: verify 1735/1735 (84 files), build clean, test:media
93/93 (+6 gates; no argv changed — the caption block re-asserted
with `captioned`), full Playwright 155/155; worker's six mutations
reviewed, one independent expediter mutation at the untouched
reconcile seam (stale picks survive -> 2 named reds, byte-identical
restore -> 18/18). Deviations accepted: the discard path was
already sentinel-safe via T-44 (belt-and-braces branch kept), the
other two invented percents removed as the same family. Findings:
T-102 filed (the portable exe's captions setup path may not exist
or survive — NEEDS the Windows hand-test; flagged for the owner
checklist), the frozen progress row after a cancelled burn folded
into T-100, the dead legacy `recording.save` export folded into
T-101. Residual noted: a user with only the deprecated whisper.exe
stub reads as ready and fails at transcribe with a plain error.

Round 53 — content fix wave batch 6, the first HAIKU round: T-87 +
T-93. T-87: the title generator is table-driven — every verb form
(base/past/gerund) comes from a conjugation table, patterns name
the form they need, articles come from article(), the random game
bank is gone (the game is the user's to name), and the button says
"Title starters". The old generator's quoted output ("I clutchedd a
boss fight", "Day 41 of reacted toing glitch") is pinned
unreproducible by a full 8x6x4 cross-product test (no dd/toing/
"a a"/placeholders/exclamations); the worker also caught that the
old code's single .replace only ever filled a pattern's FIRST slot
occurrence — replaceAll now. T-93: USER_GUIDE gains "First launch"
(SmartScreen path, the 10-15 s silent unpack, ~170 MB, data in
%APPDATA%\imagii), "Your first clip" (a walkthrough verified
against the post-wave app), "What imagii does not do" (no game
audio, center-crop reframe, English-only captions, projects store
paths), coverage for chat spikes / posting helpers / Compile / the
two different "?" controls, and every stale line re-checked against
current source; the release.yml body follows the review's text with
the captions line softened to "one-time setup" (expediter edit —
the setup is a manual exe fetch plus a download, not one download);
releaseWorkflowShape.test.ts pins the dispatch/tag-only triggers so
the standing CI-cost rule cannot be silently widened (fixture-
proven to reject a widened trigger). Expedite (closer line review
for the first Haiku round — the diffs held up): verify 1665/1665
(80 files), build clean, full Playwright 149/149, no ffmpeg surface
so no test:media; worker's two mutations reviewed (its glued-suffix
pattern test is sharper than the suggested mutation), one
independent expediter mutation (article() always 'a' -> 4 named
reds, byte-identical restore -> 20/20). Haiku deviations accepted:
'achievement' removed from SUBJECTS (article() still built and
tested), my ungrammatical sample pattern corrected, bare {subject}
replaced by {a_subject} everywhere. Worker findings: the References
"one feature that goes online" line conflicts with the two-
exceptions ruling (re-ruled; fix rides round 54 with T-89), the
CaptionsPanel language line is T-89's as filed, T-101 filed
(addClipFromRange has no caller). T-93's guide-sync criterion is
deferred to the wave-close guide-sync pass by design.

Round 52 — content fix wave batch 5: T-85 + T-86. T-85, ruled item
by item (the table is in LESSONS): Clip Kit now STAMPS the saved
watermark (code-to-promise — buildWatermark in src/shared is the
one WatermarkSpec constructor; the kit's pure half extracted to
clipKit.ts so Layer 5 drives the exact jobs it queues; linux pin +
win32-gated pixel case in the T-51 pattern, the pixel case's first
real run is the next release dispatch, by design), asks its one
honest question (a long-clip confirm naming the platforms over
their typical limits) and no longer raises the safe-zone modal at
all — choosing all five platforms IS that answer; 'smart' is gone
from the reframe API end to end (panel: "Reframe to 9:16 (center
crop)", Left/Center/Right, says plainly it does not track faces);
SafeSearch copy tells the truth (DuckDuckGo filters; imagii does
not scan); Record copy names what is and is not captured (no game/
desktop sound); "Everything runs locally" carries its two honest
exceptions everywhere including BRANDING_GUIDE itself (the guide
was wrong; ruled and fixed); HotkeyOverlay's save line stops
claiming mood boards. T-86: tours are target-gated AND
content-gated (the worker's correct extension: the importer's own
target resolves on an empty studio, so `ready` carries "content
loaded"); an auto-tour never opens over an empty studio and the
first-visit flag survives until content exists; Skip/Escape/Done
all persist; all four tutorial files rewritten against live
control names with the false steps dead and one false step
deleted outright; tutorialCopy.test.ts structurally pins every
quoted control name against the route's source and bans the stale
words. Expedite: verify 1641/1641 (78 files), build clean,
test:media 93/93 (+6 gates), full Playwright 149/149; worker's
three mutations reviewed, one independent expediter mutation at
the untouched limit seam (platformsOverLimit never fires -> 5
named unit reds incl. the kit-grid shared-limits cross-pin,
byte-identical restore -> 15/15). Accepted deviations: the `ready`
flag, "one feature" over my "one part" (more honest — the model
download is online too), a false multi-track step deleted, kit
coachmark E2Es now start from `?`. Noted: a handle typed but never
exported is not stamped (tutorial says so honestly — acceptable
semantics); kit/grid duration checks ignore speedMultiplier
(amended into T-97); README "Image Canvas" + FOR_MIKE naming
belong to T-92 as filed.

Round 51 — content fix wave batch 3: T-84, the failure-path
overhaul (the review's largest cluster). Cancellation is now a fact
main records, not a string the renderer parses: `killAsCancelled`
flags the child before the SIGKILL, every runner's close handler
rejects through `cancelledOr`, one sentinel (`imagii:cancelled`,
with ConvertCancelledError now extending the shared CancelledError
— one mechanism, not two), and the old treat-any-SIGKILL-as-cancel
guess is gone, so an outside kill is a failure again. One renderer
helper (`userFacingError` + the `reportFailure` toast wrapper)
feeds all ~22 sites: envelope stripped, known shapes mapped to
plain causes, raw error always in the console, cancel = neutral
6 s toast, failure = 8 s error toast. Export queue rows carry
visible Failed/Canceled labels that outlive the toast. Project
load survives a moved file: each studio applies independently, one
message names what's missing, and Open/Restore toast a warning
instead of a false "Project loaded". Copy rewrites landed for the
autosave banner (validator reason to console; T-33 pins moved with
the words, the exists-only gate untouched), Home load, the search
notice (the fictional "switch provider" died), import diagnostics
(raw prefix gone, audio wording for audio files), and the
ErrorBoundary (details collapsed, no report-nowhere ask).
Structural enforcement: failurePathLanguage.test.ts scans the
renderer for raw `.message` reads and toast.error(message) calls
the way the no-prompt scanner does. Expedite: verify 1449/1449 (72
files), build clean, test:media 92/92 (+5 gates; run though not
required — the SIGKILL paths flow through it), full Playwright
144/144; the worker's seven mutation proofs reviewed (incl. a
three-mutation E2E build and a kind-vs-words discrimination on the
cancel toast), one independent expediter mutation at the import-
diagnostics seam (raw prefix re-prepended -> 14 named unit reds on
the "without printing the raw message" pins, byte-identical
restore -> 31/31). Worker deviations accepted: cancels log at
console.info, the audio dialog's cancel race fixed in-scope, no
global toaster duration change. Findings filed: T-98 (cancel is
not a latch between jobs; Clip Kit thumbnails unstoppable), T-99
(projects can reference a temp WAV the next launch prunes), T-100
(partial outputs + Canceled-row tint + audio-row labels).

Round 50 — content fix wave batch 2: T-83 + T-94. T-83: a manual
crop is now the new SOURCE FRAME — crop (user's) ->
autoCropForAspect against the CROPPED size -> scale, one
implementation with two callers, so nothing is ever stretched: each
platform takes a centered cut of the user's chosen content. Layer 5
proves it with a known white square measured from decoded pixels
across 4:3->Reels, 9:16->YouTube, 1:1->X, an odd-sized source, and
a matching-shape control (red-first: the old filter returned
180x426 for a 427 px square). The grid tells the truth to match:
the real crop aspect flows in (cropAspect was hard-coded null),
labels are reason-specific ("Wrong shape" / "Too long") with the
reasons visible on the card rather than hover-only, durations read
as words, caps read "typical limit", and a 9:16 crop can now turn
TikTok/Reels green (E2E-pinned). Shared geometry readers
(cropFrameSize / outputSourceRect in src/shared/safeZone.ts) give
the grid, pre-flight, and OutputPreview one answer; the safe-zone
modal got its plain-words rewrite ("Some platforms will crop the
picture"). T-94: a PRISTINE whole-video Clip 1 (table-driven
predicate) steps aside when a SCANNER adds its first clip — removed
in the same undo step as the add, neutral toast with the Ctrl+Z
path; manual adds never trigger it, a touched or renamed clip is
the user's and stays. Export/Compile buttons say what they produce
("Export {n} files", plural-correct via the new shared countOf).
Expedite: verify 1259/1259 (68 files), build clean, test:media
92/92 (+5 win32 gates), full Playwright 137/137; the worker's three
mutations reviewed (incl. red-first E2E driven against a clean
HEAD build), one independent expediter mutation at the untouched
shared-geometry seam (platform cut dropped from outputSourceRect ->
3 named unit reds, pre-flight E2E rightly unaffected — the
containment half is its reader; byte-identical restore -> 25/25).
Worker findings filed as T-96 (Compile/GIF ignore cropRect — the
wrong-file class again) and T-97 (the resolution check still reads
the full source size, so a small crop upscales under a "Great"
card); the Clip Kit ask-every-run modal folded into T-85's
criteria, the checkbox accessible-name bloat into T-92's. Worker
deviations accepted: hour wording for 2h+ caps, both toasts on a
scanner retire, OutputPreview re-pointed in-scope (its caption
promised the fixed behavior), the shared plural helper T-92 will
reuse.

Round 49 — content fix wave batch 1: T-81 + T-82 + T-95 (the two
wrong-file ffmpeg bugs, plus the layout bug the gate surfaced). First
round under the amended routing: a Sonnet worker implemented from the
expediter's pre-made mechanism decisions, with two scoped extensions
mid-round. T-81: ranged caption burns now shift the SRT onto the clip
clock (pure `shiftSrtToRange` in src/shared — drop outside, clamp
straddlers, whole-ms arithmetic; a latent variable-length-fraction
parse bug in tsToSeconds fixed in passing), temp copy unlinked in a
finally and its orphan family swept by tempCleanup under a strict
matcher so real transcripts are untouchable; the empty window burns
uncaptioned (ffmpeg cannot open a cue-less SRT — documented ruling);
`captions:burnIn` validates ranges at the IPC boundary. T-82: cuts
now remove the same spans from the PICTURE — a shared keepExpression
drives matching select/aselect so the streams cannot drift; with a
secondary track the cut applies once, post-mix, so music is cut with
the voice; re-encode only on the cut path (fps passthrough after the
worker caught ffmpeg's silent 25 fps CFR fallback), stream-copy
byte-identity proven on the no-cut path; `-shortest` kept as the
long-music-bed bound with its true rationale documented; the
intermediate WAV dies with the job in main (`runAudioReattach`),
asserted against clobbering its own inputs. Worker's honest note of
record: its first long-bed discriminator was ducked and already
short — it split the cases rather than ship a weak proof. T-95
(expediter): two long-green E2E went red in this fresh container
because the References create row overflowed its 220 px column —
flex min-width:auto makes placeholder-intrinsic width font-dependent
— leaving the "+" button under the detail card; min-w-0 on every
flex-1 form control kills the class. Expedite: verify 1178/1178,
build clean, test:media 87/87 (+5 win32 gates), full Playwright
131/131; the worker's thirteen mutations reviewed, one independent
mutation re-executed personally at the untouched seam (the burn
call-site wired back to the ORIGINAL SRT -> both ranged cases red,
no-cue case rightly green, byte-identical restore -> 5/5). Noted,
not ticketed (worker edge probes, no repro): unknown-frame-rate
sources vs setpts, nonzero video start_time offsets, CRF 23 on very
high-bitrate sources; "cuts + Re-attach take longer" UI hint folded
into T-90's copy scope; the empty-window "Captions burned in" toast
folded into T-89's.

Round 48 — guide-sync QA follow-ons: T-79 + T-80, the same-day
reversal of round 47's launch-LRU decision. The guide-sync reviewers
ran over rounds 46-47; design returned zero violations, QA returned
1 HIGH + 1 MED, both verified against source before ticketing.
T-79 (HIGH): chaining the 500 MB LRU behind sweepOrphanThumbs meant
that by the time it ran, every orphan was gone — past the budget it
could ONLY delete images boards still reference, silently and
unrecoverably, and the tile <img> had no fallback, so even the
now-working Clear button broke every tile. Fix: launch maintenance
is the sweep alone (it deletes by REFERENCE, the only safe kind);
the budget machinery is deleted outright (pruneThumbCache ->
clearThumbCache(), no parameter — "prune" was the word the budget
hid inside); the tile falls back one-way per item to item.thumbnail
on load error, so a clear costs a re-download, never a board. The
round-47 launch test flipped into the protection test (600 MB of
board-owned thumbs + launch = zero deletions, with an orphan as the
the-chain-ran signal). T-80 (MED): the T-40 panel-level onPointerUp
also caught the click that repositions a caret inside a focused
text field, splitting one caption edit into several undo steps —
pure predicate endsGestureOnPointerUp (release types range/checkbox/
radio/color/button-ish end gestures; text-like and unknown types do
not; unfocused targets always do) + one DOM-facing wrapper shared by
ClipList and TextOverlayEditor; ColorGradePanel verified range-only
and left alone. Expedite: verify 1133/1133, build clean, full
Playwright 131/131; worker's red-first evidence for all three new
tests + two mutations reviewed, and a third independent mutation
re-executed personally (clearThumbCache's unlink gutted -> ONLY the
clear-button test red, protection test green -> byte-identical
restore -> 11/11). The first mutation attempt hit the count guard
(the unlink line exists in the sweep too) and was retargeted on
unique context — the guard doing its job. Note for T-78: when audio/
image stores gain coalescing, their panels must use
endsGestureOnPointerUp from day one. USER_GUIDE/TESTING/ledger
corrected in-commit; the round-47 ledger rows amended in place with
the reversal named rather than rewritten.

Round 47 — backlog batch 20: T-29 + T-40 + T-74 (the final open
trio; the backlog is clear). Three controls measured against the
wrong number, each correct only on the one input where the numbers
coincide. T-74: overlay times are stored SOURCE-absolute (the
editor's Time fields' own promise) but -ss-before--i hands the graph
clip-relative frames, and setpts=PTS/speed divides the same clock
again — so `buildVideoFilter`, the one place that sees clip and
overlay together, converts: t_graph = (t_source - clip.startSec) /
speed. The speed divisor is one step past the ticket's wording and
load-bearing: the expediter's independent mutation removed ONLY that
division and the sped-up Layer 5 case went red at the pixel level
(overlay overstaying to t=3.6) while the plain clip-relative case
stayed green — exact discrimination. Layer 5 now cuts every T-51
clip at CLIP_START=2, with two all-platform cases running the real
runExportJob with drawtext swapped for drawbox (name substituted,
enable argument byte-identical — the stand-in rule now in
TESTING.md). T-29: "Clear thumbnail cache" called the 500 MB LRU
trim, which under the budget deletes nothing — a new
moodboard:clearThumbs channel calls pruneThumbCache(0) ("keep
nothing", so a zero-byte truncated write cannot survive on size
arithmetic), and the budgeted trim — which had NO automatic caller —
now runs once per launch, chained after sweepOrphanThumbs (round-38
note implemented; both unlink from one dir, so chained not
concurrent). Defect pin flipped to two positives, one driven by
launching alone. T-40: historyKey could tell "a different kind of
edit" but never "a second gesture of the same kind" — endGesture()
closes the window at gesture end (Timeline mouseup, crop drag/resize
stop, marker presses, and a bubbling onPointerUp+onBlur pair per
panel so future controls inherit it); two consecutive trim drags are
two undo steps, the video-core workaround retired. Expedite: verify
1126/1126, build clean, test:media 73/73 (+5 win32 gates), full
Playwright 129/129, worker's three mutation proofs reviewed + the
speed-divisor one re-executed personally (content-replace, restored
byte-identically). Worker finding filed as T-78 (audio/image sliders
have the mirror-image bug: no coalescing at all, one drag = dozens
of steps). Also noted, not ticketed: watermarks carry no enable
window — nothing in the app offers to time one, so there is no
promise to break; the T-74 comment sits above both drawtext users if
that changes.

Round 46 — backlog batch 19: T-73 + T-28 + T-64 (the modal cluster).
T-73's ticketed stack turned out not to exist — no Modal ever opens
over another — but the CLASS was real where the ticket didn't look:
`?` raised over a tutorial coachmark, where one Escape closed both
AND a z-order bug (Modal z-[800] under the coachmark's z-[1000])
left the overlay dimmed beneath the scrim it was raised over. Fix is
a shared numbered-claim stack in the new `hooks/useFocusTrap.ts`:
every open dialog takes an identity claim and consults
`isTopmost()` before acting on Escape or Tab, released by ID so
out-of-order closes stay correct; Modal moved to z-[1200]. T-64
rides the same extraction — the coachmark (aria-modal since it
shipped, trapping nothing) now calls the one trap Modal uses, and
the red-first E2E proved Tab used to walk out (landed on Home).
Rider fixed too: scrollIntoView once per step and a sameRect
epsilon gate (7 calls per 2 s -> 1, instrumented in the live page).
T-28: `window.prompt` — which Electron does not implement — replaced
by the in-app `<NameDialog>` for rename and first-save; both flows
driven to disk (rename preserves id/createdAt and is undoable;
first save creates the board, saves the item, and the cached
thumbnail's BYTES are asserted through a test-owned HTTP server +
net.fetch); an AST scanner in interactionWiring.test.ts bans
prompt/alert/confirm in src/ forever. Worker fixed an Enter
double-fire found mid-build (confirm closes the dialog, focus
restores to the opener, and the same keypress's default action
clicks it — reopening the dialog; `e.preventDefault()`, the T-34
mechanism). Expedite: verify 1112/1112, build clean, full Playwright
127/127, worker's mutations reviewed + one re-run personally
(Enter-guard -> named red -> byte-identical restore -> green 9/9).
a11y review: 0 HIGH; the MED (aria-modal not honest for AT virtual
cursor) filed as T-77, the latent zero-focusable Tab fallback
hardened in-batch (tabIndex before focus), the two LOWs are
inherited house patterns, noted and accepted. Worker findings filed
as T-75 (hotkeys fire under a coachmark — the T-72 exemption's side
effect) and T-76 (duplicate save toasts "Saved to X" without
saving). Expediter also retired Modal.tsx's fictional
"confirm-over-ExportDialog" comments — the stack cited three times
never existed; comments now name the real one.

Round 45 — T-51 (the release-paired Layer 5 capability ticket) +
the v1.5.0 version bump. Watermark and text-overlay PIXELS are now
proven where they can be: five win32-gated Layer 5 tests against a
flat mid-gray fixture at preset geometry (crop/scale no-ops, so
drawtext is the only thing that can move a pixel and untouched
regions re-encode bit-identically — exact assertions, not drift
bands); four watermark corners each leaving the other three flat;
two overlays in one export proving position, per-overlay colour by
dominant-channel counting, and the enable gate both ways; a font
preflight so a runner without Arial fails legibly. Two linux pins
mirror the mpegts pattern and name their own obsolescence condition;
discrimination proved the pin reads the real -filters table (486
parsed, scale/subtitles asserted present) and — the ticket's premise
confirmed — that NO other test anywhere catches a broken watermark
graph: drawtext->drawtxt left all 1082 unit tests green and only the
Layer 5 pin red. release.yml gains a test:media step (dispatch/tag
triggers untouched; timeout 30->45), so the win32 positives' first
real execution is the release run — structured for legible failure
by design. Expediter re-ran the pin inversion personally (named red,
restore, 71/5). The worker's deep-read found T-74 (text overlays
never render on clips not starting at 0 — enable windows are
source-absolute while -ss makes frames clip-relative; proven with
drawbox), deliberately NOT pinned yet so a wrong pin could not block
the release; filed with the full transcript and noted in the v1.5.0
release notes as a known issue.

Round 44 — fix wave batch 18: T-65 + T-71 + T-72 (the final product
trio). T-65: scaleFilter was the only crop-then-scale graph without
setsar=1 (runReframe and concat both had it) — one line on the shared
filter covers every platform preset, custom preset, and stacked
effect; Layer 5 red captured the exact 405:404, and the T-50 identity
suite gained ABSOLUTE 1:1/16:9 pins after the mutation proved
relative equality passes when both paths agree on the wrong value.
T-71: the semantic tier is a RENAME, not a redesign — danger/
danger-soft/danger-strong, warn, ok/ok-strong carry the exact palette
values already on screen (WCAG table in the worker report, all AA);
amber-400 IS ember to the byte so those surfaces moved onto the
existing token with a new no-second-token-owns-this-hex test. One
pre-existing AA failure found and fixed (MoodBoard remove chip hover
2.93:1 -> 7.20:1, the one deliberate visible delta beyond three
one-step tone changes — owner screenshot review flagged). withAlpha
riders converted incl. two same-disease literals two lines away;
templates/assetCatalog stay literal as a documented fourth
DESIGN_GUIDE exception (artwork specs are the user's pixels, not
chrome; the app's DEFAULT marks do follow tokens, the blank page's
white does not — one line to overrule). T-72: the overlay's pure
predicate now counts modal claims and subtracts its own
(openModals <= overlayOpen ? 1 : 0) — inert behind any other dialog,
still self-closing, yields to anything above it. The Record rider was
REACHABLE, not speculative: /record advertises Esc and ?, one Escape
mid-take reached both handlers (E2E red captured "Still recording:
the phase never changed"... inverted — the take kept rolling? No: the
overlay ate the phase change); guarded with isModalOpen. Worker
mutations per ticket (setsar removed; hex tweak; wrong-token swap;
naive guard -> the overlay trapped open behind its own claim exactly
as the ticket predicted). Expediter's own: the Record Escape guard
disabled -> exactly the extended Esc E2E red, restore, 17/17. Gates:
1082 unit / 69+2 Layer 5 / 123 E2E at workers:1. T-12's stale status
line corrected (fixed since round 23; only the Done entry had been
updated). T-73 filed to backlog (Escape closes every stacked modal).

Round 43 — fix wave batch 17: T-62 + T-67 + T-70 (test infra) +
T-68 + T-69 (product). T-62: five gesture call sites converted to
drag.ts (Transformer move/anchor with live-node extents; the locked
drag as the documented commit-nothing case; crop move/resize against
the rnd box); the geometry-fragile layer-panel assertion split — the
app's own +20 arithmetic asserted exactly, the drag-derived nominal
under MOUSE_TOL — red at 1600x1200 before, 20/20 after; dragCut's
readiness read is settledBox (two agreeing numeric reads). The
residual audio flake was then cornered honestly: planning boxes
proven byte-identical before/after settling, so the only mechanism
left is the crossing event landing between mouse.down and the first
processed move — a window no polled condition can wait out. CLOSED ON
THE FALLBACK BRANCH: workers: 1 pinned in playwright.config.ts (the
config comment carries the full why), 123/123 at 4.4m vs the 2/9
failure rate at 2 workers under load; the expediter re-ran green.
T-67: the clear list derives from the function's own TEMP_SUBDIRS so
a new family is isolated on the same commit; deterministic repro red
(a planted imagii-import partial) then green with all three families
polluted; the acceptance sequence run (test:media -> npm test green —
with the honest note that /tmp/imagii-import is empty after
test:media on THIS box, so the repro, not the sequence, is the
proof). T-70: one shared tests/e2e/toastLog.ts — selector
[data-rht-toaster] [role="status"] (both halves load-bearing: the
export panel renders a per-job role=status readout the wide version
logged as a toast), de-duped by element identity not text (two
identical refusal toasts must count as two); 197 duplicated helper
lines deleted across 8 specs; mutation proof via selector redirect.
T-68: Modal owns a module-level open COUNTER (dialogs stack;
ExportDialog's confirm opens over ExportDialog) read at event time;
the same hole was found and fixed in the shared undo hotkeys (Ctrl+Z
behind Variants rewrote the document the dialog rendered from);
red-first (Delete removed the layer behind the scrim), and the
after-close half proves the fix is not hotkeys-off. Expediter
mutation: the counter threshold made unreachable -> exactly the T-68
E2E red (the worker had mutated the consumer check — both halves now
proven). T-69: one reconcile subsumes the old
first-selection-only auto-select — keep if listed, else first, else
null; the catch branch reconciles against [] (a refused refresh has
no claim to a stale id); three branches asserted (empty/changed/
refused) with two branch-isolating mutations. Gates: 1070 unit /
123 E2E x2 (+ the workers:1 rerun), test:media -> npm test sequence
green. Findings: T-72 filed (? stacks over dialogs, Record Escape
rider); tests/ outside the tsconfig includes noted (spec type errors
surface only at run time).

Round 42 — fix wave batch 16: T-56 + T-61 + T-63 + T-66 (UI residues).
T-56: the playhead is bg-ember — EMBER already IS the Audio Studio's
playhead (wavesurfer cursor), so one mark now has one color in both
timed studios; 9.99:1 on the bare track, 7.35:1 over the clip fill
(accent rejected: the range/handles are accent and the old pink sat
at 1.38:1 where the handles paint over the marker). The two waveform
rgba literals route through a new tokens.ts withAlpha helper — the
drag fill was ACCENT@0.25 exactly (byte-identical output); the cut
fill goes rose->accent DELIBERATELY, chips moved with it (the chip is
the legend for the mark) — owner screenshot review flagged. Track
space: the Player publishes the element duration on durationchange;
playableDuration feeds the track, aria-valuemax, the transport
readout, and requestSeek's clamp, so the readout can no longer say
0:02.00 while the playhead sits at 2.02. T-61: wavesurfer attaches
makeDraggable to every region unconditionally (drag:false only gates
onMove) and its preventDefault starves enableDragSelection — stored
cuts are marks, not controls, so pointer-events: none on the cut
elements kills the interception at the root; a drag starting inside a
cut now creates its own cut (extend-under-press would make one
gesture mean two things). T-63: the bug was WORSE than ticketed — the
container's preventDefault also suppressed Chromium's keyup button
activation, so Space on a focused preset applied nothing and only
started playback. Per-key exemption (BUTTON owns Space; arrows/,/.
stay global in the column — target-scoping would have silently cost
those four bindings after any click). T-66: one condition kills "No
results." under a notice, with a NEW empty-but-successful-search
phase (main-stub) so deleting the branch outright cannot pass;
delete toast: "Deleted — press Ctrl+Z to undo." Red-green on all
pins; worker mutations per ticket; EXPEDITER CORRECTION: the batch's
new right-edge-click test was geometry-fragile — at the runner's
1280 screen the strip right of the trim-end handle is sub-pixel
(measured 895.5 on an 896 track; resizing wider is clamped by
windowSizing), so the click landed on the handle, which has drag
priority BY DESIGN. Rewritten as the honest pointer gesture: a drag
that starts on the scrub surface and carries under the handle to the
edge, expectation derived from the real boxes — 19/19 + 121/121
after. Expediter mutation: playableDuration ignoring the element ->
3 named units + the keyboard-scrubber E2E red, restore, green.
Gates: 1069 unit / 121 E2E. Findings: T-71 filed (semantic color
tier, repo-wide); clip ranges still clamp to probe (deliberate,
export path untouched); the T-47 restore-park probe-clamp residual
bounded under SEEK_TOLERANCE and unit-pinned.

Round 41 — fix wave batch 15: T-49 + T-41 + T-43 (the persistence/
honesty trio; one shared lesson — a control is a promise in both
directions). T-49: watermarkPosition persists in the same
if(watermark) block as the handle and restores through the same mount
effect, guarded by a WATERMARK_POSITIONS array that also feeds the
picker so the options and the guard cannot drift; the relaunch E2E
reads both halves back off the live panel. The dead "No presets
selected on any clip" path was judged genuinely unreachable (the
button disables on the same sum the queue iterates) and DELETED, with
source-level pins in interactionWiring (a string nothing renders is
invisible to a DOM test) plus the toast tripwire kept. T-41: the
ambiguous 'choosing' phase deleted rather than patched — the source
card now models never/searching/done and renders three distinct
states (invitation; disabled "Looking for screens and windows...";
the amber twin of the mic/camera warnings), and making the wait real
forced an error path into existence: a rejected listSources now
toasts through ipcErrorMessage instead of hanging the wait forever.
Driven off a 1.5 s-delayed stub (an instant stub cannot show
in-flight) plus a throwing stub for the refusal. T-43: BOTH Record
controls now write from their own onChange — the value-keyed persist
effect is gone, so a write is a user action by construction (one
fewer effect than a guard would cost); the byte/mtime-identical
no-write-on-arrival assertion is snapshotted post-Home because
electron-store legitimately stamps its theme default once per launch
(probed first). record.convertToMp4 + watermarkPosition added to all
four settings registries with the cross-check floor 16 -> 18.
Red-green on all pins; worker mutations per ticket; expediter's own:
the MP4 restore inverted -> exactly the T-43 relaunch test red
(first mutation attempt failed to match and was caught by the test
passing on the unmutated build — the guard against phantom
mutations working as designed), restore, 16/16. Gates: 1055 unit /
121 E2E clean, no flake. Findings: T-69 filed (stale selection keeps
Start enabled), T-70 filed (installToastLog is not a toast log);
USER_GUIDE corrected where its copy contradicted the shipped default.

Round 40 — fix wave batch 14: T-46 + T-54 (the image-capture pair).
T-54's mechanism is the standout: instead of painting the background
at capture time (either capture-side option would re-split the very
property whose split WAS the bug, and would drag DOM dependencies
into the node-testable captureDocument), doc.background became a
permanent Rect — first child of the document layer, listening=false,
NOT tagged chrome (the T-53 trap, pinned) — and the CSS background on
the Stage is deleted. One property, one renderer: screen and every
capture path agree by construction, and captureDocument needed zero
changes. fill="transparent" draws nothing, so the 7
overlay/emote templates keep their alpha with no branch and no
speculative UI (the AC's optional control skipped, stated). T-46:
variants route through captureDocument (the last raw toDataURL in the
renderer deleted); stale previews are keyed to the document they were
rendered from — reopening an untouched canvas keeps the tiles,
reopening after any edit shows Generate (chosen over clear-on-close:
discarding a render nobody invalidated loses under the tiebreaker;
store identity is exactly the question). Red-green: PNG {0,0,0,0} and
JPG r=0 flipped to the canvas's #241614; variants save 956x537
flipped to 1280x720 (the ticket's exact numbers); the stale pin
inverted. Byte-identity interplay re-verified: the T-45
window-invariance and T-53 four-way chrome tests stay green with the
background painted. Worker mutations: background Rect deleted, raw
toDataURL restored, doc-identity check dropped. Expediter's own: the
background tagged chrome -> exactly the not-chrome unit pins + the
background-pixel E2E red, restore, green — the T-53 trap guard
discriminates. Gates: 1052 unit / 121 E2E (one T-62 audio-drag drop
under parallelism, green standalone; image suite 19/19 twice). E2E
pixel technique recorded: sample via bundled ffmpeg with format
BEFORE crop (JPEG chroma subsampling rounds a 1x1 crop to 0x0
otherwise). Findings: T-68 filed (hotkeys fire through modals); the
no-background-control gap noted as a future owner call (setBackground
has zero callers — the natural home if a transparent-background
choice is ever wanted); duplicate round-39 ledger section deduped.

Round 39 — fix wave batch 13: T-57 + T-59 + T-60 (the error-path
cluster). T-60 first, because T-59 builds on it: the single convert
slot became a keyed registry — each job's entry carries its owner
('recording' | 'import') and its own T-44 cancelled flag; Discard
cancels only 'recording', convertForImport owns 'import', before-quit
cancels all. The red transcript is the ticket's exact disaster run
live: two real encodes, "Discard recording" -> the IMPORT died with
ConvertCancelledError while the recording's own convert ran to
completion untouched. Green: a Layer 5 concurrency test (stream_loop
long fixtures, cancel one owner, ffprobe the survivor) — "which
process did the SIGKILL reach" is a question no fake child can
answer; convertCancel.test.ts 10 -> 18 incl. the second latent slot
bug (a finished convert evicting other registrations). T-59: the
partial-output unlink moved ABOVE the cancel/crash branch so both
reap; ffmpeg's real text stays in main's log; the IPC carries a
friendly typed message and the renderer strips Electron's envelope
via the new shared ipcErrorMessage (STYLE_GUIDE entry) — the
known-gap pin flipped, and a real-crash E2E asserts the plain copy
with envelope/ffmpeg vocabulary absent. HighlightPanel rider gated.
T-57: the root cause was TWO-layered — clearAutosave swallowed unlink
errors, so the toast lied before discard() could even fail; main now
verifies the files are gone and throws naming survivors, discard()
catches, toasts the reason + "It's still on disk", and dismisses
NOTHING (banner + Clear stay, asserted). lastRoute rider deleted from
all four registries with the cross-check updated. Worker mutations
per ticket (owner-blind cancel; unlink-in-cancel-only; raw toast
restored; gate removed; swallow restored) — each red by name.
Expediter's own: ipcErrorMessage envelope-strip disabled -> 3 units +
the real-crash E2E red, restore, 13/13 + 16/16. Gates: 1045 unit /
68+2 Layer 5 / 120 E2E (worker green at --workers=1 under its own
load; expediter 120/120 at default workers on an idle box — the
discrepancy recorded in T-62, which gains the readiness-read
hardening; workers:1 stays a documented fallback, not a config
change no ticket asked for). tempCleanup cross-suite pollution noted
below as a new ticket.

Round 38 — fix wave batch 12: T-58 + T-30 (the References pair; T-58
per the owner's 2026-08-16 ruling). T-58: referencesStore gains the
house history shape copied field-for-field from videoStore (past/
future, 50-step cap, history identity changing EXACTLY on history
events — pinned by identity, not length; setTab/select/search never
rebuild it). Undo reaches DISK through one inverse: moodboard:restore
writes every board in the target snapshot and unlinks the rest, so
create/rename/delete/item-add/item-remove all reverse through one
gated path (assertSafeId/assertBoardName + parseCollection +
confineThumbPath — the same trust gates as the read side) and a
restored board keeps its id, items, and createdAt. Writes chain on a
module promise that refreshCollections awaits, so a panel mount right
after Ctrl+Z cannot re-read the pre-undo directory and silently put
the change back; a failed write makes the store adopt what disk says.
Thumbnails: the per-delete reap MOVED to a launch-time
sweepOrphanThumbs (an undone delete showing grey squares is not an
undo) which refuses to run if any board fails to parse and skips
files newer than the sweep — both disk states tested. References
joins the global tracker, the "last:" readout, and the shared
useUndoRedoHotkeys + header buttons; hotkeyTable and
interactionWiring extended to four studios; the T-47 post-restore
reset applies. T-30: SearchUnavailableError thrown over the WHOLE
first hop (including URL build — encodeURIComponent throws on a lone
surrogate, same bug one line earlier), runImageSearch lifted out of
ipcMain.handle for testability, one searchFailureNotice() shared with
hop 2; exact copy asserted in the amber card with the rose card
absent. Red-green via revert-the-product-change (md5-verified);
worker mutations: tracker subscription dropped, history push dropped,
getVqd re-exposed. Expediter's own: restoreCollections made a disk
no-op — both disk-asserting E2Es red ("comes back whole" and
"Remove is undoable") + 3 moodboard units, restore, 12/12 + 8/8 (one
botched restore attempt was caught by the red tests and redone —
the tests policed the expediter too). Gates: 1010 unit / 118 E2E.
Findings: T-66 filed (notice + "No results." contradiction; delete
toast should advertise undo), T-29 annotated (launch LRU),
one continuity-spec load flake observed once and green on repeats.

Round 37 — fix wave batch 11: T-50 + T-42 (the promised-affordance
pair; the batch survived a container restart mid-run and was resumed
with the tree intact). T-50: custom presets are real export targets —
one queuedPresets helper resolves platform + custom targets for the
grid, the Export-N count, the safe-zone pre-flight and the job queue
(a custom preset is a row, not a parallel path); resolveExportPreset
in main swaps geometry/fps/bitrates with aspectRatio RE-DERIVED from
the custom dimensions (inheriting the base aspect would crop-and-
stretch); ExportJobSpec carries the whole preset so an in-flight job
finishes at the dimensions it resolved, race-free by construction.
Delete-while-queued: prune drops the id from every clip (deliberately
NOT undoable — undo must never re-queue a deleted preset's file);
JobStatus carries presetLabel so a finished row keeps its true name.
Manager footer copy now states what presets DO; two new trust-boundary
guards (isValidBitrate both ends — these strings reach -b:v argv;
basePlatformId constrained to the five platforms, closing a latent
manager crash on hand-edited files). IMG-PREC attached: the export
resolution path changed, so Layer 5 gained a 6-case custom-preset
suite (67/2 green, worker and expediter runs). T-42: zero-camera state
mirrors the mic warning verbatim-but-the-noun; the Corner picker gates
like the device select; the effectiveCamId guard moved INSIDE the try
so a ticked-but-absent webcam lands in the EXISTING failure path
("Webcam failed: ... Recording screen only.") — one failure path, no
silent hole. New stubCameras E2E helper lifts the Webcam select out of
the HL block (Record HL 2 -> 1; HAND-TEST narrows to mic + live
compositor). All four pins flipped red-green. Worker mutations:
resolveExportPreset ignoring its custom arg (6 Layer 5 red), warning
render disabled (2 named E2E red). Expediter's own: pruneCustomPresets
no-op'd — E2E stayed GREEN (queuedPresets filters dead ids at every
consumer) while exactly the three prune unit tests went red; recorded
as the layers discriminating different things — the prune's contract
(stored-state hygiene, not-undoable) lives at the unit layer. Gates:
979 unit / 67+2 Layer 5 / 117 E2E. Worker's restart note: Xvfb
geometry changes fit-zoom rounding — a pre-existing image.spec
assertion is deterministically geometry-dependent, folded into T-62;
T-65 filed (anamorphic SAR on auto-crop, pre-existing platform-path
bug the new Layer 5 test documents).

Round 36 — fix wave batch 10: T-34 + T-35 (the last two items on the
original fix-wave list). T-34: one placement pipeline for all four
sides — requested side, opposite side, cross axis, then a clamp of
last resort into the window; never shrink (harder-to-read copy loses
under the tiebreaker); geometry runs on the card's MEASURED size via
useLayoutEffect (the 448x320 reservation overshot by 2 px in a real
case and wrongly bounced the card to the side), settling in one pass.
Enter is preventDefault'd where the window handler consumes it, with
the button-focus defer branch intact and the decision extracted pure
(tutorialKeyIntent); pinned one-step from BOTH focus states. Red at
HEAD: card right edge 1486.6 px in a 1280 window; Enter 1 -> 3.
Tutorial.test.ts adds 61 unit cases; the E2E hit-tests each button
via elementFromPoint before clicking through. Worker mutations: one
clamp arm (14 units red, E2E green — the layers discriminate
different things, reported honestly), full pre-T-34 geometry (the
exact unfixed 1486.6 red), preventDefault. T-35: ErrorBoundary driven
in the REAL app via a #/__crash route double-gated (unlinked hash +
window.__imagiiCrashTest, same family as the __imagii* test hooks);
unarmed it redirects like any unknown hash and the spec asserts that
guard FIRST. Fallback copy + verbatim thrown message + the documented
raw-hex exception styling (DESIGN_GUIDE:45-48 — deliberately not
tokens) + stack disclosure + Reload-to-Home recovering to a WORKING
Home (routing, toaster, hotkeys, an edit) with the boundary re-armed;
componentDidCatch probed to fire exactly once through recovery (6/6
incl. 5x repeat). Worker discrimination: boundary sabotaged to render
children -> named red. Expediter's own mutation: guard forced armed ->
exactly the T-35 test red on its unarmed-redirect assertion, restore,
15/15. Gates: 948 unit / 114 E2E clean. The crash route ships in the
production bundle BY DESIGN (gated, documented) — recorded in the
ledger so it is not later cleaned up without replacing the coverage.
Findings: T-64 filed (aria-modal coachmark traps no focus; 300 ms
poll churn rider).

Round 35 — fix wave batch 9: T-38 + T-39 (the video-preview pair).
T-38: the element now reaches OutputPreview through an owned attach
signal — Player takes onVideoElement, VideoStudio owns the state,
PreviewWrapper is deleted, and the ref is a useCallback so the
per-render detach/reattach churn from the T-37 report is gone
(deliberately NOT a store field: a DOM node has no place in a
serializable store that captureProject reads). Second independent
defect found and fixed on the way: the preview redrew on loadeddata,
which promises DATA, not a painted frame — instrumented drawImage off
that event was black about half the time, which is why the old tests
had to play the clip for pixels. One requestVideoFrameCallback,
re-armed in its own callback, now covers first frame, seeks, and
playback; the two tests that carried the playback workaround dropped
it and parkPlayhead is deleted. T-39: both overlays consume one
useVideoContentRect (element offset + the contain fit) — the fit math
was already computeCropBox read the other way round, so no second
copy; four unit tests pin that reading. The observer watches the
CONTAINER as well as the element (a resize moves a centered video
without resizing it — an element-only ResizeObserver never fires,
which was half the bug). Crop controls split out and moved above the
player per the tutorial's promise, coachmark still resolving (39/39);
the crop rectangle stays inside for the shadow-clip reason documented
in place. Rider on the same lines: applyAspectPreset normalizes
against the SOURCE frame, fixing 1:1 presets exporting non-square
under the old squeezed layout. Red-green: the T-22 pins flipped
(preview 300x150 default -> real 135x240 frame with Undo asserted
disabled both sides; guides at the box edge -> on the picture to the
pixel at two window sizes, with the letterbox first asserted 40+ px
wide so a box-anchored overlay cannot pass). Worker mutations: attach
call deleted, rect anchored to the container; expediter's own:
computeCropBox x-centering dropped -> exactly the three
centering/pillarbox unit tests red, restore, 14/14 + video-core
19/19. Gates: 887 unit / 112 E2E, no drops. Crop drags NOT converted
to drag.ts (worker's edits never touched those lines — T-62 stays
open and honest). Findings: T-63 filed (Space double-fires on focused
crop buttons); canvasSnapshot's bare querySelector noted; preload
note recorded.

Round 34 — fix wave batch 8: T-33 + T-47 (the corrupt-autosave banner,
and the owner's session-continuity feature). T-33: the renderer's
corruption branch gates on info.exists alone — age is decoration and
staleness is not a gate (a corrupt autosave is never restorable, so
hiding an old one just strands it); ageMs comes from the file's mtime
when the in-file timestamp can't be trusted, keeping the "(5 min ago)"
copy honest; savedAt stays undefined for corrupt files. T-21's
"offers nothing" pin flipped to the full banner path (copy verbatim,
Clear deletes + toasts, Dismiss keeps the file and reveals the
Last-autosave line, reload persistence both ways). T-47: snapshot
schema v3 adds a validated place record (route, video clip id, canvas
layer id, references tab, playhead) with per-field degradation — a bad
place is never fatal, and every-field-bad degrades to exactly the
pre-T-47 data-only restore; old v1/v2 snapshots restore unchanged
(fixture-asserted). Quit flush: 1.5 s bounded race on both paths
(window close intercepts, before-quit backstops — they overlap by
design since each is the only event on its path), silent-in-main on
failure per the T-44 rule, timeout branch tested with a write that
never settles. Window bounds: hand-rolled (no new dependency),
getNormalBounds + maximized flag so maximizing never destroys the
normal size, resolveWindowBounds validates against live displays and
centers-on-primary keeping size when the display is gone; exact
round-trip E2E + off-screen recovery E2E. Playhead parks via
requestSeek; found and fixed a real ordering bug — the T-52 mount
reset zeroed a park that happened before /video mounted, so
seekRequest is now a one-reader mailbox the mount effect applies
instead of rewinding. Post-restore Undo contract per the round-31
note: Undo AND Redo disabled after restore in every studio
(applyProject now resets canvas history rather than pushing a step);
the two T-32 E2Es re-armed with a real edit and additionally prove the
restored layer survives the Undo. Red-first discipline for a
greenfield feature: the first continuity.spec asserted TODAY'S
behavior green (seven gaps pinned in one transcript), then flipped.
Worker mutations: ageMs re-omit, old renderer gate, sanitizePlace
drop, close-flush disable, both-flush disable; expediter's own:
off-screen visibility threshold broken -> exactly the two
display-gone unit tests red, restore, 19/19 + continuity 5/5.
Gates: 883 unit / 110 E2E green (worker and expediter runs). One
mid-run drop of the T-52 scrub test in a worker intermediate run
(green before/after + 3 isolated repeats; uses the hardened helper, so
NOT the T-55 shape — logged, watching for recurrence). Findings:
T-57 severity raised (Clear now reachable) + lastRoute dead key added
as its rider; StrictMode dev-only double-mount cosmetic noted;
USER_GUIDE updated with the continuity promise; TESTING.md count
refreshed by the expediter.

Round 33 — fix wave batch 7: T-36 + T-55 (one-gesture cuts, and the
roaming flake mechanism). T-36: wavesurfer 7.12 emits region-created
when the button comes up (saveRegion's last statement) and never emits
update-end for the drag that created a region — so the old
subscribe-inside-created shape could only commit on a second gesture.
The commit now happens on region-created, keyed on the cut- id prefix
(the ONLY marker that exists that early: addRegion emits the event
synchronously before the caller can set a property — the documented
trap, now the documented mechanism), and the __cut expando is gone so
there is one marker, not two. Tripwire flipped (chip after ONE
gesture, second gesture deleted from dragCut); overlap and
no-self-duplicate coverage added. T-55: the mechanism is NOT rAF and
NOT the app — Playwright's CDP mouse never moves the real X pointer,
so when a sibling Electron window maps over screen centre mid-drag,
the display server's crossing event surfaces as a document-level
pointerout (relatedTarget null) with the button down; wavesurfer's
makeDraggable treats pointerout as pointerup and saves the region
short, Konva drops its cached pointer. Proven with an instrumented
probe (region stopped to the pixel at the last move before the
pointerout) and a deterministic intruder harness (3/3 then 5/5
truncations on the old shape, 0/5 on the new; --workers=1 control
25/25 green). tests/e2e/drag.ts is the house gesture helper now: send
redundantly, press+move in one batch, poll the app's own drawn state
until the extent lands before releasing — a truncated gesture fails by
name instead of committing a plausible wrong value. Failure rates:
5/60 then 2/10 truncations pre-fix; 0/30, 0/9, 0/5 post-fix; final
suite 105/105 x2 by the worker and x2 by the expediter. Closed on the
AC's hardened-gestures branch (ten-consecutive-loaded-runs was not
achieved with the intermediate helper; the final shape was). Worker
honestly flagged its M2 mutation proof failing as a livelock rather
than a named assertion. Expediter mutation: id-prefix guard inverted
-> exactly the cuts test red, restore, 13/13. Batch was interrupted
mid-measurement by a session gap and resumed a day later with the
tree intact; the worker's ledger edit (region-drag row) was deliberate
and kept. Findings ticketed: T-61 (drag starting on an existing cut is
swallowed), T-62 (Transformer/crop drags still on the old shape);
T-56 widened (WaveformView raw rgba literals). workers:1 rejected as
the fix — 2x wall time is a real cost and the helper fix removes the
disease, not the trigger.

Round 32 — fix wave batch 6: T-44 + T-48 (the false-feedback pair).
T-44: the cancelled-vs-crashed distinction is made at the origin —
convert.ts's single-slot registry carries a `cancelled` flag set
before the SIGKILL, and the child's close/error handlers reject with a
typed ConvertCancelledError instead of raw stderr; promoteTempWebm
(the tail shared by both save paths) catches exactly that class,
unlinks the partial .mp4 at the user's chosen path, and returns the
same null the cancelled save dialog returns — which the renderer
already renders as the calm "Recording discarded." Zero renderer
changes; a real crash still throws with its text intact (asserted).
T-48: addClipFromRange returns boolean and the chat panel's success
toast is gated on it; a peak wholly past the end refuses with honest
copy in the panel's own register, a peak that merely overruns clamps
and lands (both branches asserted). Worker honestly reported that the
start clamp alone flips nothing — the store's reversed-range guard
already refused those; the behaviour change is carried by the
return-value gate, the clamp is defence-in-depth. Red-green on both
pins; worker mutations (unlink dropped, toast unconditional, guard
inverted) plus the expediter's own (sentinel instanceof disabled ->
exactly the discard positive red, restore, green). Gates: 831 unit /
105 E2E (one roaming T-55 flake — image draw-commit, a NEW roster
member — green standalone; record+pipelines 34/34); test:media 61/2
run although no command changed. New unit suites:
convertCancel.test.ts (10), recordingCancel.test.ts rewritten (6,
incl. the crash-still-strands gap pinned for T-59). Findings ticketed:
T-59 (crash branch: strand + raw text, incl. HighlightPanel gate
rider), T-60 (single-slot registry cross-kill); T-30 annotated with
the sentinel house shape.

Round 31 — fix wave batch 5: T-31 + T-32 (Home chrome). T-31: one
AppToaster at app level beside HotkeyOverlay, all five per-studio
mounts deleted — react-hot-toast keeps a global store per toasterId
and every bare Toaster renders the whole default bucket, so app-level
plus per-studio would draw every toast twice; single-mount is now a
STYLE_GUIDE rule pinned by an interactionWiring block and a
container-count E2E assertion. T-32: useGlobalUndo rewritten —
module-level undo/redo order arrays fed by store subscriptions
registered at import (outside any component lifecycle), reconciled by
COUNTING each store's own history lengths (handles change/undo/redo/
reset identically, including a studio's own Ctrl+Z moving the global
order), reference-identity test on the history object filters
non-history mutations and coalesced trims, React bound via
useSyncExternalStore over a version counter so enablement re-derives
after the hook's own click. Cross-studio ordering: newest actionable
entry first, Redo mirrors; the "last:" readout names what the next
Undo would revert. Red-green: T-21's finding-A contrast and both B/C
pins captured red post-fix in pinned form, flipped to positives
(cross-route undo, Redo re-applies, newest-first ordering). Worker
mutation proofs: toaster unmount, Home-scoped re-scope, bump no-op,
capped-push, redoOrder reconcile; expediter's own: newest-first loop
reversed -> exactly the ordering E2E red, restore, 13/13 + 11/11.
Gates: 813 unit / 105 E2E (worker hit the T-55 roaming flake once,
green standalone; expediter's full run 105/105 clean). Findings
ticketed: T-57 (discard() unhandled rejection), T-58 (References
invisible to global Undo — owner call); TESTING.md stale count fixed.
T-47 note recorded: module-level tracker makes restore-to-route
independent of undo state, but a silent continuity restore must apply
the document through a non-history path or the app opens offering to
undo the restore itself.

Round 30 — fix wave batch 4: T-52 (timeline click-to-scrub + two seek
edges). The Timeline gains a dedicated scrub surface — its own
`role="slider"` layer under the trim handles (slider children are
presentational, so the role on the track itself would have hidden the
handle buttons from assistive tech; sibling paint order gives handles
drag priority with no stopPropagation) — click seeks, drag scrubs
continuously through the existing window-level gesture loop, ←/→
nudge 0.1 s, Home/End jump, full ARIA value wiring, focus ring from
tokens. Scrub-while-paused stays paused; scrub-while-playing keeps
playing (both asserted). Seeks flow through one new store channel
(`requestSeek`, fresh-object identity so repeat seeks to the same
second still fire; clamped, NaN-rejected, optimistic currentTime).
Edge (b): the Player's reset effect now keys on the actual file path
and clamps instead of zeroing — store churn/remounts with the same
file no longer rewind (pinned by "the playhead never lies", whose
remount half was red pre-fix at a 60% marker over a 0s video). Edge
(c): tail nudges clamp to the media element's duration, not ffprobe's
(pinned — was 20 ms short). Tutorial trim step corrected ("purple
handles" survived the round-19 retheme; it now teaches the scrub the
copy already promised). HotkeyOverlay gains Home/End + Click timeline
rows, pinned by the 35-case hotkey checker. Red-green on all four new
tests; two worker mutation proofs (proportion math, reset dep array)
plus the expediter's own (End key -> 0: exactly the keyboard-scrubber
test red, restore, green). Gates: 799 unit / 104 E2E green twice, no
T-55 flake; the worker also killed a flake-in-waiting by polling for
Chromium's refined duration instead of reading it once. Findings
ticketed T-56 (raw pink-400 playhead + track space ends at probe
duration); Player ref-callback churn left to T-38's neighborhood.

Round 29 — fix wave batch 3: T-53 (P1 editor chrome in exports).
Canvas.tsx names its two editor-only stage layers with Konva's
whole-token tag (`grid chrome`, `overlay chrome`); captureDocument
hides every `hasName('chrome')` layer for the capture and restores
each layer's PRIOR visibility in the finally (never a blanket
show-all), with the scale mutation moved inside the try so a throw
can't strand a neutralised stage. Exclusion is enumerated, not
inferred: a future editor layer becomes export-invisible the moment it
carries the tag. No-flicker argued from Konva source (hide/capture/
restore is one synchronous block; redraw is rAF-deferred) and asserted
observably in E2E. Red-green: the new four-way byte-comparison test
failed on the unfixed build with all three chrome states leaking, green
after. Riders: dead getStageDataUrl deleted (grep-verified zero
importers — it was the last raw stage.toDataURL() outside
ThumbnailVariants); defaultExportScale's comment rewritten in
post-T-45 terms. Expedited by Fable: 790 unit / 100 E2E (one T-55
roaming flake — same audio drag test, green standalone, image suite
18/18); overlay-tag mutation re-executed personally (exactly the two
"selected" cases red — the inverse half of the worker's grid-tag
proof), byte-level restore verified by diff stat and green re-run.
T-54 confirmed from the render tree side (background is CSS, not a
node — needs an explicit fill, not visibility work).

Round 28 — fix wave batch 2: T-45 (P1 image exports). Exports now
render at DOCUMENT resolution via `captureDocument` (neutralise the
fit-to-container stage scale, pass the doc box explicitly, restore in
a `finally`) — chosen over ratio compensation because Konva sizes the
output canvas `width x pixelRatio`, so 112 x 0.25 is exactly 28 while
the compensated quotient can truncate a pixel. Both export paths
(single PNG/JPG, emote pack) go through it; on-screen rendering is
untouched. Red-green: both round-26 pins went red with the exact
pre-fix numbers after the rebuild (1280x720 delivered where 956x537
was pinned; 28/56/112 where 112/224/448 was pinned; the emote
tripwire's own named red captured), then flipped to positive
assertions. New E2E: same doc exported at two window sizes is
byte-identical. Unit 782 -> 786 (capture-at-scale-1, restore-on-throw,
exact trio arithmetic). Expedited by Fable: 786 unit green; full suite
run twice — each dropped ONE roaming mouse-timing test (audio drag,
then references tabs), both green standalone and unreachable by this
image-only diff, matching the contention signature two workers
independently hit -> accepted as flake and ticketed T-55 rather than
waved off. Worker findings verified and ticketed: T-53 (P1: Transformer
handles + grid bake into export bytes — probed real), T-54 (background
dropped from exports), T-46 extended (variants share the screen-zoom
root cause, unpinned today). LESSONS: screen state leaking into
deliverable bytes; the labels are the promise.

Round 27 — fix wave batch 1: T-37 (P1 seeking). The protocol handler
now serves bytes itself (streamed fs read, RFC 9110 Range semantics:
206/Content-Range, 416 only for a valid range that misses the file,
invalid input ignored per §14.2) instead of `net.fetch(file://…)`,
which dropped Range and made Chromium report every video non-seekable.
Removing `net.fetch` also removed `pathToFileURL` — the
platform-pinned-URL class from the v1.3.0 release failure is gone from
the handler rather than re-tested. protocol.test.ts 17 -> 42 (real
tmpdir files, one named case per malformed-Range form, path-safety
refusals kept verbatim + a Range-present hostile-path case, no-file-
access teeth preserved); video-core.spec.ts seek pins upgraded from
"requested" to "landed within half a frame", plus a new
seekable-spans-duration + park-at-1.5s-without-playing test.
Red-green: both E2E pins failed on the unfixed build (`seek to 0.4s
landed at 0s`; seekable end 0) and pass rebuilt. Expedited by Fable:
782 unit / 98 E2E green under the expediter's own runs; reversed-range
mutation re-executed personally (exactly the named test red, restore,
42/42; an expediter git-checkout slip during the proof was recovered
by byte-exact reconstruction, verified by the same 42 tests and diff
stat). Worker findings ticketed as T-52 (timeline click-to-scrub +
two seek edges); T-38/T-40 confirmed still pinned. LESSONS entry: a
protocol handler is an HTTP server — ignored request headers fail as
silently missing capabilities, and "the binding requested the right
thing" is not an end state.

Round 26 — Wave B of the coverage fleet (T-23, T-25, T-27; expedited
by Fable: 757 unit / 97 E2E full-suite green under the expediter's own
runs in 2.2m; "Recording discarded." bundle-mutation discrimination
re-executed personally on record.spec.ts — named red with the mutated
copy visible in the live toast log, md5-verified byte-identical
restore, green). 50 E2E tests (record 13, image 16, video-pipelines
21) + 10 compositor corner-math unit tests added. The coverage
campaign's interactive-surface pass is COMPLETE: every element is
either driven to its real end state or dispositioned in the ledger,
and the manual residue is a single 14-step Windows hand-test (ledger
HAND-TEST section). Wave B found 8 more shipped defects, ticketed:
T-41..T-44 (Record: indistinguishable zero-sources, silent webcam
drop, inconsistent persistence, discard-reports-as-crash),
T-45..T-46 (Image: P1 exports at screen zoom with a mislabeled emote
pack, stale variants), T-48..T-50 (Video export: silent false "Clip
added", unpersisted watermark position + dead error path, custom
presets unreachable as export targets) — plus T-51 (drawtext pixels
proven on no platform; win32-gated Layer 5). T-27 also disproved the
sweep's 13-element headless assumption by probing: the capture
pipeline runs under xvfb, only device enumeration doesn't. Techniques
now house patterns (ledger HL table): queued main-process dialog
stubs, session.will-download, main-process clipboard both directions,
project-file seeding, -stream_loop long fixtures.

Round 25 — Wave A of the coverage fleet (T-21, T-22, T-24, T-26;
expedited by Fable: 747 unit / 47 E2E full-suite green under the
expediter's own runs; confirm-copy discrimination re-executed personally
on video-core). 44 E2E tests + 32 unit tests added across four suites;
ledger dispositions applied (see INTERACTION_COVERAGE.md round-25
section). The fleet found 12 more shipped defects, ticketed:
T-28..T-30 (References: dead prompt() flows, cache-clear lie, raw IPC
error), T-31..T-35 (Home/shared: toastless Home, mount-scoped global
undo, dead corruption banner, offscreen/double-step tutorials,
ErrorBoundary gap), T-36 (two-gesture waveform cut), T-37..T-40 (Video:
P1 broken seeking, blank preview, letterboxed overlays, gesture
coalescing). Remaining Wave B: T-23, T-25, T-27.

Round 24 (T-13..T-20; expedited by Fable — gates re-run independently:
715 unit / build / 3 e2e; tutorial-target scanner discrimination
re-executed personally: attribute deleted -> named failure -> restored
-> 39/39. The worker's two beyond-ticket calls are ACCEPTED: the
third-copy extraction of useUndoRedoHotkeys across all three studios,
and the PropertiesPanel nesting fix its repo-wide scanner forced —
both are the ladder and the coverage bar working as written):

- **T-13** HotkeyOverlay mounted app-wide; shortcut table corrected
  against real bindings and pinned by a 32-case checker that fails on
  any row not backed by a real binding.
- **T-14** PresetPanel mounted in Audio; wiring covered.
- **T-15** Video Studio undo: header buttons + hotkeys via the new
  shared useUndoRedoHotkeys (third copy eliminated).
- **T-16** Coachmark targets fixed; 39-case scanner walks every step of
  all four tutorials — and the worker caught its own first version
  passing with the attributes deleted, rebuilt it to discriminate.
- **T-17** Nesting fixed in ClipList, TextOverlayEditor, and a third
  instance (PropertiesPanel) found by the new repo-wide TSX parser
  (75 cases); no E2E selector fallout.
- **T-18** RecentFilesMenu: Escape + click-outside, toggle-aware.
- **T-19** Audio Close confirm with default-chain field comparison;
  declined branch asserted separately; two mutation proofs.
- **T-20** Diary migrated to settings (validated key, bounded parser,
  corrupt-blob retirement); 23 tests + allowlist/schema sync check.

238 new unit tests (477 -> 715), including three standing static
checkers (nesting, tutorial targets, hotkey table). LESSONS round-23b:
seven entries incl. the self-satisfying-test near-miss.

Round 23 (T-08..T-12; expedited by Fable — gates re-run independently:
477 unit / 61 passed + 2 platform-skipped media / 3 e2e; T-09 red-green
re-executed personally: framelog reverted -> burst test fails ->
restored byte-identical -> passes):

- **T-08** probe codec floor — text files refused with their own
  user-readable sentence across drop/picker/recents; E2E negative
  upgraded to .txt.
- **T-09/T-10** findHighlights + analyzeClipHook — framelog=info makes
  the parser's input exist; pins flipped to positives (burst found at
  the right timestamps; loud/quiet windows ~34 LU apart).
- **T-11** caption alignment — ASS numpad values; render test proves
  each position paints its own third, centred, by PSNR symmetry.
- **T-12** reframe setsar=1 — square pixels, 9:16 DAR asserted.

All four LESSONS entries written. Find Highlights and correct caption
positioning ship for the first time.

Round 21 (all seven initial tickets; expedited by Fable — gates re-run
independently: 477 unit / 60 passed + 2 platform-skipped media / 3 e2e
including the new export spec; protocol-guard discrimination proof
re-executed by the expediter personally: bypass -> exactly the 5
path-safety negatives fail -> restore -> 17/17):

- **T-01** reframe/PiP Layer 5 — 7 tests incl. pixel-level overlay
  discriminators and two named-error negatives.
- **T-02** concat Layer 5 — 4 tests; API reality documented (one source,
  N ranges); no-audio behavior pinned as defined success; reversed-range
  guard asserted by exact message.
- **T-03** E2E import->export — real renderer drop -> UI export ->
  ffprobe-verified artifact; negative asserts exact refusal copy and
  no loaded state. Found T-08.
- **T-04** highlight cutting Layer 5 — 8 tests; ramp-clock fixture makes
  every frame self-timestamping; found T-09/T-10 and pinned both.
- **T-05** caption burn-in Layer 5 — 3 tests; PSNR-banded proof that
  text lands in the caption band only; found T-11 and pinned it.
- **T-06** protocol trust boundary — 17 tests; refusal shape asserted as
  403/'Path rejected'/no-filesystem-touch; two mutation proofs.
- **T-07** ProjectIO + autosave — 28 tests across round-trip, refusal
  matrix (7 corruption classes with exact reasons), no-clobber
  guarantees; four mutation proofs.

All discrimination proofs were performed by the implementing workers
and left zero residue (verified: `git diff -- src/` empty at expedite
time). Commit: the commit introducing this Done entry.
