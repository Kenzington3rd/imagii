# imagii — interaction coverage ledger

The enforcement artifact for the standing bar in `CLAUDE.md`: every
interactive element is driven to its real end state by a test, or has a
disposition row here naming the OS boundary that stops it and the
deepest layer covered instead. An element missing from this ledger is a
bug.

**State: round-26 edition (2026-08-15) — the coverage fleet is
complete.** Element inventory from the round-22 renderer sweep;
dispositions for every group are recorded in the round-25 (Wave A) and
round-26 (Wave B) sections below. Gates at round 26: 757 unit / 97 E2E
green. Counts at sweep time (historical baseline): ~343 interactive
elements; ~11 E2E-covered (~3%); 58 headless-limited; 8 native
confirm/prompt dialogs; 6 orphaned (unreachable) controls.

**Changed by T-13..T-20 (round 23):** the 6 orphaned controls are now
mounted and reachable (0 orphaned, so PresetPanel's delete confirm is a
live dialog rather than a dead one); the native-dialog inventory grows
from 8 to 9 with Audio Studio's new Close confirm; Video Studio gains
Undo/Redo buttons plus a Ctrl+Z/Y/Shift+Z binding. Every element added
or altered carries unit-level coverage in this round and is named below
with the fleet ticket that will drive its end state.

Flags: `HL` = headless-limited (reason given) · `COV` = E2E-covered at
sweep time · `NAT` = native confirm/prompt (needs a Playwright dialog
handler).

Global test hooks: `window.__imagiiStage` (Konva Stage, Canvas.tsx:360),
`window.__imagiiVideoEl` (Player.tsx, E2E handle only since T-38),
`window.__imagiiCrashTest` (App.tsx — arms the #/__crash ErrorBoundary
harness; unarmed, the route redirects to Home like any unknown hash.
SHIPS IN THE PRODUCTION BUNDLE BY DESIGN, double-gated — do not remove
without replacing the T-35 coverage).

---

## Summary by route

| Group | Elements | Covered at sweep | HL | NAT |
|---|---|---|---|---|
| Welcome | 1 | 0 (bypassed by seeding) | 0 | 0 |
| Home | 15 | 5 (NavCards) | 2 | 0 |
| Record | 17 | 1 | 13 | 1 |
| Video | 151 (149 + 2 undo/redo, T-15) | 4 + 2 render-only | 27 | 3 |
| Audio | 48 (4 of them un-orphaned by T-14) | 1 | 5 | 2 (Close, T-19) |
| Image | 66 | 1 | 6 | 0 |
| References | 20 | 1 | 5 | 3 |
| Shared | 23 (21 + HotkeyOverlay x2, T-13) | 2 | 0 | 0 |
| Orphaned | 0 (was 6) | — | — | — |
| **Total** | **~345** | **~11 (~3%)** | **58** | **9** |

---

## Defects found by the sweep (ticketed)

All eight are FIXED in round 23. Each row keeps the original finding and
adds what landed, the unit-level coverage that ships with it, and the
fleet ticket that will drive its end state.

1. **HotkeyOverlay never mounted** (`components/HotkeyOverlay.tsx`) —
   the `?` shortcut it owns is advertised in Player.tsx hint copy
   and its SHORTCUTS_BY_ROUTE table is the only shortcut documentation.
   Two dead interactions. → T-13 **FIXED**: mounted app-wide in
   `App.tsx` outside `<Routes>`; `?` toggles on every route (INPUT/
   TEXTAREA guarded), Escape and the "Esc" close button both dismiss via
   `Modal`. Table drift corrected in the same change (Audio's phantom
   Space row removed, Video's Ctrl+Z added, Delete row now says Delete /
   Backspace). Covered: `HotkeyOverlay.test.ts` (toggle predicate, route
   lookup), `tests/unit/hotkeyTable.test.ts` (every row is either a real
   binding found in that route's component tree or a listed mouse hint),
   `tests/unit/interactionWiring.test.ts` (mount + close control).
   E2E: T-21.
2. **PresetPanel (audio cleanup presets) never mounted** — four dead
   controls; `audio:listPresets/savePreset/deletePreset` IPC channels
   live in main with no reachable UI. → T-14 **FIXED**: rendered in
   Audio Studio's right column between Levels and Add-a-second-track
   (card + `PanelHeader icon="gear"`, per DESIGN_GUIDE). Markup already
   matched current conventions; unchanged. Covered:
   `interactionWiring.test.ts` (mounted, reachable from `/audio`, all
   four controls still reach the IPC, delete still behind a confirm) +
   the existing main-side `audio/presets.test.ts`. E2E: T-24.
3. **Video Studio has no undo affordance** — no header buttons, no
   Ctrl+Z listener (Audio has one, Image has one).
   videoStore.undo/redo only reachable from Home's global button.
   → T-15 **FIXED**: header Undo/Redo buttons (disabled off
   `canUndo`/`canRedo`) + Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z. The branch all
   three studios had copied is now one hook,
   `hooks/useUndoRedoHotkeys.ts`. Covered:
   `useUndoRedoHotkeys.test.ts` (10 cases incl. the INPUT/TEXTAREA
   guard), `interactionWiring.test.ts` (buttons + hook in all three
   studios, no fourth copy). E2E: T-22.
4. **Tutorial coachmarks target nonexistent selectors** —
   `[data-tutorial="video-crop"]` and `[data-tutorial="audio-multitrack"]`
   highlight nothing. → T-16 **FIXED**: `video-crop` on CropOverlay's
   control row; `audio-multitrack` on the SecondaryTrackPanel host
   wrapper in AudioStudio (the panel root already carries `audio-music`
   for the ducking step). Covered: `tests/unit/tutorialTargets.test.ts`
   walks EVERY step of ALL FOUR tutorials and resolves each selector
   against the components that route can actually render, so the next
   coachmark added without its host fails the build. E2E: T-21.
5. **Invalid interactive nesting** — text input inside a button
   (ClipList), remove button inside a label wrapping inputs
   (TextOverlayEditor). Ambiguous roles, testability hazard.
   → T-17 **FIXED**: ClipList's row is a flex row with the rename input
   and the select button as siblings (the input's `stopPropagation` is
   gone with the ancestor handler that needed it; both controls gained
   their own `aria-label`). TextOverlayEditor's label now wraps only its
   own field, with the remove button as a sibling. A third instance the
   sweep missed — seven rotation presets inside PropertiesPanel's
   Rotation label — is fixed with them. Covered:
   `tests/unit/interactiveNesting.test.ts` parses every renderer `.tsx`
   with the TypeScript TSX parser and fails on any control nested in
   another (repo-wide, not just these three), plus
   `interactionWiring.test.ts` for behavior preservation. No existing
   E2E selector changed — `smoke.spec` and `export.spec` both pass
   unmodified. E2E: T-22.
6. **RecentFilesMenu dismisses only on mouse-leave** (no click-outside,
   no Escape) — hover-dependent, flaky headless. → T-18 **FIXED**:
   Escape (window keydown) and click-outside (document mousedown,
   measured against the wrapper so the toggle button still closes what
   it opened) added; mouse-leave retained. Covered:
   `RecentFilesMenu.test.ts` (pure dismissal policy, all four cases),
   `interactionWiring.test.ts` (listeners registered and removed).
   E2E: T-21.
7. **Audio Studio Close has no confirm** while Video Studio's does;
   both drop unexported work. → T-19 **FIXED**: `confirmAudioClose`
   asks before `clearSource()` whenever the chain differs from
   `DEFAULT_CHAIN_SPEC`, cut regions exist, or a second track is loaded;
   an untouched chain still closes with no nag. Copy mirrors
   VideoStudio's. Covered: `AudioStudio.test.ts` (17 cases: message per
   edit kind, and the declined branch asserted separately).
   E2E: T-24.
8. **PostChecklist diary lives in localStorage** (`imagii.postingDiary`)
   — excluded from project save/load and autosave, unlike all other
   studio state; wiped with the Chromium profile. → T-20 **FIXED**:
   moved to the settings store under the new `postingDiary` key (added
   to `SettingsKey`, the IPC allowlist, and the electron-store schema),
   with a one-time localStorage migration that also retires a corrupt
   legacy blob. Covered: `src/shared/postingDiary.test.ts` (23 cases:
   parse/normalize, round trip, migration, corrupt-JSON path),
   `settingsKnownKeys.test.ts` (new key accepted; allowlist and store
   schema pinned against each other). E2E: T-23.

Also noted, not ticketed: Tutorial's scrim click ADVANCES rather than
dismisses (Tutorial.tsx:212) — by design, but tests must not click the
scrim to escape; Image emote-pack export (112x112 + PNG) silently emits
three files from one click (ExportDialog.tsx:77-89) — intended feature,
covered by T-25 (round 26). The orphaned getStageDataUrl() this note
used to flag was deleted in round 29 (T-53 rider); ThumbnailVariants'
private copy — the last raw stage.toDataURL() in the renderer, and the
one that HAD reintroduced T-45 — went in round 40 (T-46). Every capture
in the renderer now goes through `captureDocument`, pinned in
interactionWiring.test.ts.

---

## Native-dialog inventory (each needs a Playwright dialog handler)

| Call | file:line |
|---|---|
| confirm("A recording is in progress. Stop and save it…") | RecordStudio.tsx:434 |
| confirm("Close this video? N clip(s)…") | VideoStudio.tsx:45 |
| confirm("Remove clip \"X\"?") | ClipList.tsx:111 |
| confirm("Delete preset \"X\"?") | CustomPresetManager.tsx:69 |
| confirm("Delete preset \"X\"?") | PresetPanel.tsx:46 (reachable since T-14) |
| confirm("Close this audio? … will be discarded.") | AudioStudio.tsx (T-19) |
| prompt("Name your first mood board:") | ReferencePanel.tsx:31 |
| prompt("Rename mood board", name) | MoodBoardPanel.tsx:68 |
| confirm("Delete \"X\" and all N item(s)?") | MoodBoardPanel.tsx:75 |

## Headless-limited categories

58 elements at sweep time; rounds 25-26 shrank this hard. Three rows
were WRONG and are corrected below — the boundary either did not exist
under xvfb or had a deeper crossing than the sweep assumed. Verify a
boundary by probing before dispositioning against it.

| Boundary | Elements | Deepest coverable layer |
|---|---|---|
| Native open/save/dir dialogs | the OS chooser itself, everywhere | **Crossed in-house (rounds 25-26):** stub `dialog.show*Dialog` in the MAIN process via `app.evaluate` (queue variant `stubDialogs` for multi-ask flows) — click, IPC, validators, job, and bytes on disk all stay real. Only the OS chrome is untestable. |
| shell.showItemInFolder / openExternal / openPath | every "Show" toast action + reveal button, whisper doc links, bin/models folder buttons | the IPC call recorded in main with its exact argument (round 26); the OS side is untestable headless |
| ~~desktopCapturer + MediaRecorder + media devices (13 elements)~~ | **CORRECTED (T-27): only the mic/webcam `<select>`s (2 elements).** desktopCapturer, `getUserMedia({chromeMediaSource:'desktop'})` and MediaRecorder all work under xvfb; the other 11 elements are real E2E now. Only `enumerateDevices()` is empty in a container, and `--use-fake-device-for-media-capture` does not survive Electron's command line | reveal-gates driven both ways + zero-device branches asserted; real devices need HAND-TEST 2-3 |
| whisper-cli.exe (or the older whisper.exe) + 141 MB model download | transcribe, model install/cancel | not-ready branch E2E (setup panel), burn-in already Layer 5 (and, since T-89, driven through the panel in E2E) |
| Live DuckDuckGo network | search input/button, result Save, remote thumbnails | duckduckgo.ts parser unit tests on fixture HTML + error-path E2E |
| ~~Clipboard~~ | **RETIRED (T-23 + T-25).** Both directions covered for real: main-process `clipboard.readText()` after the copy buttons; main-process `clipboard.writeImage` + a real Ctrl+V for paste | — |
| ~~Browser download (a[download])~~ | **RETIRED (T-91).** Image export and variants no longer click a hidden download link: they save through main (`image:save` / `image:saveMany`), so the row became a native-dialog row. Driven by replacing `dialog.showSaveDialog` / `showOpenDialog` IN MAIN (`answerDialogs`: save / cancel / unwritable) and asserting files and the toast log — the cancel path the old `will-download` crossing (T-25) could not reach | — |
| Image Save dialog + emote-pack / variants folder picker | Image Export, Variants Save, Save all | the dialogs' chrome (incl. the "Save here" button label) is HL-dialog; the call options, answers, written bytes and toasts are asserted (image.spec.ts, `ipc/image.test.ts`) |

---

## Full element inventory

The complete per-element tables (file:line, selector, handler chain,
end state, flags) produced by the round-22 sweep live in the section
below. Dispositions ("covered by <test>" / "covered at <layer> because
<boundary>") are being appended per element by the coverage campaign;
until a row carries one, treat it as OPEN.

### Welcome (1)

| Element | file:line | Chain | End state | Flags |
|---|---|---|---|---|
| Button "Let's go" | Welcome.tsx:43 | settings.set('welcomeSeen') | config.json written; Home renders | never directly clicked in any test |

### Home (15)

| Element | file:line | Chain | End state | Flags |
|---|---|---|---|---|
| Undo button | Home.tsx:55 | useGlobalUndo -> last store .undo() | state reverts | |
| Redo button | Home.tsx:63 | store .redo() | state advances | |
| "last:" readout | Home.tsx:71 | readout | assertion target | |
| Open project | Home.tsx:74 | project:load -> showOpenDialog -> applyProject | stores rehydrated; toast | HL dialog |
| Save project | Home.tsx:80 | project:save -> showSaveDialog | .imagii.json written; toast | HL dialog |
| NavCard x5 | Home.tsx:92-120 | router | route change | COV smoke |
| AutosaveRestore: Restore / Discard / Later / Clear / Dismiss | AutosaveRestore.tsx:179-199,155-167 | applyProject / autosave:clear / dismiss | stores rehydrated / file deleted / banner hidden; a clear that fails toasts the reason and KEEPS the banner (T-57) | |

### Record (17; 13 HL)

Stop, Refresh sources, source thumbnails, mic checkbox+select, webcam
checkbox+select, corner select, mp4 checkbox, Start recording, Esc
binding, Discard recording, Show toast, Edit-in-Video-Studio toast,
HomeLink (+ capture-phase confirm intercept), finalize save dialog.
Full chains in the sweep; capture pipeline is HL (desktopCapturer /
MediaRecorder / devices absent headless); corner select persists
record.webcamCorner via settings; convert checkbox drives finalize
format. HomeLink COV.

### Video (149) — by panel

- **Chrome (6):** HomeLink (COV), Undo + Redo buttons and the
  Ctrl+Z/Y/Shift+Z binding (T-15; `useUndoRedoHotkeys.test.ts` +
  `interactionWiring.test.ts`, E2E T-22), Clean audio (extract->wav->
  Audio Studio->navigate), Close (NAT confirm), TutorialButton.
- **Importer (6):** dragover/leave/drop (COV export.spec both paths),
  Choose file (HL dialog), RecentFilesMenu pick/clear.
- **Player (13):** play/pause, frame step x2, safe-zones checkbox,
  video events, keyboard Space/arrows/,/./I/O (7 bindings).
- **CropOverlay (5):** enable checkbox, aspect presets x5, reset, Rnd
  drag, Rnd resize. Control row hosts `data-tutorial="video-crop"`
  since T-16.
- **Timeline (2):** trim-start drag, trim-end drag (mousedown/move/up).
- **ClipList (6):** add clip, speed slider, speed reset, row select
  (button, `aria-label="Select clip …"`), name input (sibling of the
  select button since T-17, `aria-label="Rename clip …"`), remove (NAT).
- **ClipKit (6):** start (HL dir dialog+shell), cancel, keep-running,
  cancel-jobs, long-clip confirm cancel/continue (T-85; it was the safe-zone
  modal until the kit stopped asking that — see round 52).
- **OutputPreview (1):** platform select (canvas redraw).
- **ColorGrade (7):** 4 sliders, reset, auto-zoom + hype-shake boxes.
- **HighlightPanel (5):** scan, chat disclosure, chat textarea
  (debounced rescore), cancel, +Clip per candidate.
- **ChatHighlightPanel (5):** textarea, bucket, pad, find spikes (pure
  renderer — prime E2E candidate), +clip per peak.
- **ReframePanel (5):** position x4, output dir (HL), reframe (HL first
  run), cancel, Show (HL shell).
- **GifPanel (7):** width/fps/speed selects, dir (HL), export (HL),
  cancel, Show (HL).
- **CompilationPanel (5):** crossfade slider, dir (HL), compile (HL),
  cancel, Show (HL).
- **PipPanel (9):** base/overlay pickers (HL), width/margin numbers,
  position select, dir (HL), composite (HL), cancel, Show (HL).
- **CaptionsPanel (18):** transcribe (HL whisper; not-ready branch
  testable), setup toggle, external links x2 (HL shell), open folders
  x2 (HL shell), model download/cancel (HL network), refresh status,
  burn-in cancel, style presets, font slider, position select, color
  inputs x2, trim checkbox, save .srt (HL dialog), burn (HL dialog).
- **TextOverlayEditor (10):** add, text/font/size/color/x/y/start/end
  fields (start/end gained aria-labels in T-17), remove (sibling of the
  time label since T-17).
- **ExportPanel (13):** presets gear, output dir (HL; label COV
  render-only), Export N (COV export.spec end-to-end), cancel + modal
  keep/cancel-jobs, watermark input+position, filename template,
  preset checkboxes x5, Show per row (HL shell; COV render-only),
  safe-zone modal cancel/continue.
- **CustomPresetManager (12):** close, name, base select, w/h/fps,
  bitrates x2, save, delete (NAT), done, Escape/scrim.
- **PostChecklist (10):** title starters, copy x2 (HL clipboard),
  hashtag select, name input, platform toggles x6, notes, log post
  (writes `settings.postingDiary` since T-20), delete entry, perf
  inputs x3. Persistence covered by `shared/postingDiary.test.ts`;
  E2E T-23.

### Audio (48)

HomeLink (COV), undo/redo buttons + Ctrl+Z/Y/Shift+Z bindings (shared
`useUndoRedoHotkeys` since T-15), Close (NAT confirm since T-19),
TutorialButton, FixWizard trigger + 8 option
buttons + close/start-over/apply + modal escape/scrim, drop zone
(dragover/leave/drop), Choose file (HL), RecentFilesMenu, waveform
region-drag -> cut region, click-seek, play/pause, cut chip removal,
denoise buttons x5 + parametric sliders x2, rumble/hum/de-ess boxes (+ the
power-line frequency select that appears with hum removal, T-90),
compressor x4, loudnorm box + LUFS number + platform select, gain
slider, secondary role buttons x3 (HL dialog), remove, gain slider,
match-loudness + duck boxes, duck sliders x4, format/bitrate selects,
mux-back box, Export (HL dialog), cancel, Show (HL shell).
PresetPanel x4 (name input + Enter, Save current, Apply per row, remove
per row with NAT confirm) — mounted and reachable since T-14.

### Image (66)

HomeLink (COV), undo/redo, TutorialButton, 10 keyboard bindings
(Ctrl+Z/Y/Shift+Z, Delete, Backspace, V/R/O/L/P), paste listener (HL
clipboard), drop zones (both states), +Import (HL file chooser — but
Playwright filechooser event can drive it), +Add text, Templates
button + empty-state template cards + dialog cards/close/cancel,
empty-state import/start-with-text, tool buttons x5 + More, grid/snap
boxes + grid-size number, Konva stage mousedown/move/up (draw commit),
shape click-select/drag-end/transform-end, layer rows + eye/lock/
up/down/duplicate/delete x6 per row, properties: name/x/y/rotation +
presets x7/opacity/fill/stroke/stroke-px/text/size/color, export
format/quality/scale selects, Variants (generate/save/regenerate/
save-all — native Save / folder dialogs since T-91), Export (native Save
dialog; emote-pack one-folder branch), the Output readout and size note
(read-only, T-91), modal escape/scrim.

### References (26)

HomeLink (COV), TutorialButton, tabs x3, search input + Enter + button
(HL live DDG), result Save (live results HL; the SAVE and its
first-board flow are covered since T-28), remote thumbs (HL), board
name input + Enter + "+" button, board row select, clear thumb cache,
rename button, delete (NAT), item ->Canvas (cross-studio bridge), item
remove, asset cards (headless-safe canvas replacement). **T-28 added
six**: the rename dialog's field / Cancel / Rename, and the first-save
dialog's field / Cancel / Create & save — one `<NameDialog>` serving
both, so Modal's own rows cover the scrim, Escape and focus restore.

### Shared (21)

Modal scrim/stopPropagation/Escape/focus-trap, Tutorial scrim-advance /
Skip (no persist) / Back / Next-Done (persists tutorialSeen) + 4 key
bindings, **the coachmark's own Tab cycle + focus restore and the
topmost-claim Escape (T-64/T-73 — Modal and Tutorial share one trap)**,
RecentFilesMenu toggle/mouse-leave/item/
clear **+ Escape and click-outside (T-18)**, TutorialButton x4,
HomeLink x5 (COV), ErrorBoundary reload + details disclosure,
AppToaster surface (MutationObserver pattern from export.spec),
HotkeyOverlay `?` binding + Esc button (app-wide since T-13).

### Orphaned (0)

Empty since round 23. The six controls listed here at sweep time —
HotkeyOverlay's `?` binding and Esc button, PresetPanel's input/Enter/
save/apply/remove — are all mounted (T-13, T-14). A control that becomes
unreachable again belongs in this section with the ticket that will
mount it.


---

## Dispositions — round 25 (Wave A)

Recorded by the expediter from the four worker reports; test names are
in tests/e2e/{home-chrome,video-core,audio,references}.spec.ts and the
unit files named inline. Defect-pinned rows cite their ticket.

### Welcome + Home + Shared (T-21)
"Let's go" -> welcomeSeen E2E. Global Undo/readout -> restored-canvas
E2E; Redo -> defect pin [T-32] at round 25 — UPGRADED round 31 to
positives (cross-route undo, Redo re-applies, newest-first ordering),
see the round-31 section. Open/Save project -> HL-dialog (deepest:
ProjectIO + projectValidation units). AutosaveRestore: Restore/Discard/
Later -> E2E; Clear/Dismiss -> corrupt-offers-nothing pin + unit
[T-33, unreachable today] — UPGRADED round 34: the corruption banner
renders and both buttons are driven E2E, see the round-34 section. Modal contract (scrim/stop/Escape/trap/
restore) -> Templates + FixWizard E2E. Tutorial: full-run/Back/arrows/
scrim-advance/Skip-no-persist -> E2E; Enter -> pin [T-34 double-step]
— UPGRADED round 36: Enter exactly-one-step from both focus states;
left/right coachmark clamped at 1280x800 with every button hit-tested
(elementFromPoint) and clicked through; Tutorial.test.ts 61 units.
RecentFilesMenu (toggle/item/clear/Escape/click-outside) -> E2E;
mouse-leave -> unit policy. HotkeyOverlay ?/Esc -> E2E. AppToaster ->
E2E on studios; absent on Home [T-31] at round 25 — UPGRADED round 31:
one app-level mount, asserted on Home and a studio route.
ErrorBoundary -> OPEN [T-35] — UPGRADED round 36: real render throw
via the gated #/__crash harness; fallback + raw-hex exception styling
(the DESIGN_GUIDE-documented exception) + stack disclosure +
Reload-to-Home recovery to a working Home; the unarmed guard asserted
first. Expediter mutation: guard forced armed -> that assertion red.

### Video core (T-22)
Chrome: Undo/Redo buttons + Ctrl+Z/Y -> trim-drag E2E (Ctrl+Shift+Z
unit); Clean audio -> extract-handoff E2E; Close both branches -> E2E;
TutorialButton -> E2E. Importer: drop -> export.spec + every launch;
picker -> HL-dialog. Player: transport/Space/safe-zones/events -> E2E;
nudges + frame steps + ,/. -> seek-request E2E, end-state blocked by
[T-37 BUG-SEEK] at round 25 — UPGRADED round 27 to landed-playhead
E2E, see the round-27 section; I/O -> E2E. CropOverlay: all 10 rows -> E2E incl.
uncheck-clears-store proof. Timeline: both drags -> E2E + undo. ClipList:
all 6 rows -> E2E incl. confirm both branches. OutputPreview select ->
dataURL-delta E2E. ColorGrade: all 7 rows -> E2E. TextOverlayEditor:
all 10 rows -> E2E.

### Audio (T-24)
Import drop/hover -> E2E; .txt negative -> exact-toast E2E; video
extract -> real-ffmpeg E2E; recents + Choose-file -> E2E with
main-process dialog stub (OS chooser itself HL); waveform seek/play/
pause -> E2E; region-drag -> ONE gesture, one cut (T-36 fixed the
two-gesture defect the tripwire pinned) + overlapping-drag and
no-self-duplicate-on-re-render E2E + chip lifecycle E2E; all
Cleanup/Levels/gain controls -> E2E with readout assertions;
undo/redo + INPUT guard -> E2E; FixWizard all paths -> E2E; PresetPanel
save/apply/delete both branches -> E2E + on-disk JSON; secondary track
full subtree -> E2E via dialog stub; Export/Cancel/Show -> HL around a
live job (deepest: Layer 5 runAudioExport/Mux + round17 cancel units);
Close untouched/edited/cuts variants -> E2E with dialog spy.

### References + parser (T-26)
Tabs/tutorial-coachmark-geometry -> E2E. Board CRUD incl. blank-name
refusal, delete both branches -> E2E + on-disk JSON. Item lifecycle ->
E2E (imagii-file:// thumb served for real; ->Canvas bridge to layer at
0.4 opacity; remove unlinks thumb). Asset cards x2 categories ->
replace-not-append E2E. Search: input/Enter/button/in-flight/error-card
-> proxy-hermetic E2E; live search + result Save + remote thumbs ->
HL-network (deepest: duckduckgo.test.ts 27 units + validator
composition). Rename + first-save prompt -> defect pins [T-28] —
UPGRADED round 46 to positives: both flows run through the in-app
`<NameDialog>`, driven to disk (rename incl. undo/redo; first save
creates the board, saves the item and caches its thumbnail bytes), see
the round-46 section. Clear thumb cache -> POSITIVE since [T-29]: the
button empties the cache (it used to call the 500 MB LRU trim, which
under the budget deleted nothing), and since [T-79] the tiles it
empties out from under fall back to their source image; the launch
pass is the orphan sweep alone and is driven by launching the app. See
the round-47 and round-48 sections.

## Dispositions — round 26 (Wave B)

Recorded by the expediter from the three worker reports; test names are
in tests/e2e/{record,image,video-pipelines}.spec.ts and
src/renderer/src/modules/record-studio/compositor.corner.test.ts.
Expediter gates: 757 unit / 97 E2E green; discrimination re-executed
personally on record.spec.ts (bundle mutation of the "Recording
discarded." copy -> the named dialog-cancel test failed showing the
mutated string arriving in the live toast log -> byte-identical restore
verified by md5 -> green).

### Record (T-27) — the 13-element HL block was wrong; it is 2

Probed before writing: under Linux/xvfb, `desktopCapturer.getSources`,
`getUserMedia({chromeMediaSource:'desktop'})` and MediaRecorder ALL
work. Only `enumerateDevices()` is empty (no mic/cam exists in a
container, and Chromium's fake-device switch does not survive
Electron's command line). The screen half of the pipeline is real E2E.

Covered (15/17): Refresh sources + thumbnails + auto-select + Start
enablement -> E2E against the real screen source; zero-sources branch
via a main-side getSources stub [T-41 pin: both branches rendered
identically] — UPGRADED round 41: the stub is held back 1.5 s and all
three source-search states are driven and distinguished (invitation;
"Looking for screens and windows…" with the button disabled; the amber
"No screens or windows found." twin of the mic warning, exact copy +
class), no toast for an empty-but-successful search (`[role="status"]`
count), plus a THROWING getSources stub proving the refusal names the
fault, strips the invoke envelope, and leaves the in-flight state.
Start refusal (mic on, no device) -> E2E, no orphaned temp. Stop -> real WebM on disk (ffprobe: webm container, video stream,
no audio stream) + `Saved N.N MB.` toast. Esc -> real MP4 (ffprobe:
mp4/h264) through the convert phase. Mic checkbox both branches
(zero-device warning asserted, select asserted absent). Webcam checkbox
-> Corner select with its four exact labels [T-42 pin: no zero-camera
hint, PiP silently dropped]. Corner select -> `record.webcamCorner` on
disk AND restored by a second launch on the same userData; the
mount-write was pinned [T-43] — FIXED round 41: both controls persist
from their own onChange, so arriving on /record leaves config.json
byte- and mtime-identical (asserted in both persistence tests). MP4
checkbox -> `record.convertToMp4` on disk on change, kept across a
Home round trip, restored by a second launch, and re-ticked back to
`true` (two-way binding) [was T-43 pin: component-local, reset on
revisit]. Save dialog both branches
(main-process stub): chosen path -> ffprobed file + recents entry;
cancel -> exact "Recording discarded." + temp reaped + no recents.
Discard mid-convert -> real SIGKILL of a live convert [T-44 pin: raw
IPC error text + stranded half-written .mp4] — UPGRADED round 32: calm
"Recording discarded." toast (trash icon, no error styling), partial
output unlinked, recordings dir empty; see the round-32 section. Show ->
`shell.showItemInFolder` recorded in main with the exact output path.
Open in Video Studio -> navigation + the saved file loaded and visible.
HomeLink idle (navigates silently) + capture-phase confirm (exact copy
pinned from the live dialog; dismiss branch keeps the take rolling).
Streaming save proven: exactly one session `.webm` under
`userData/recordings` while recording.

Still HL (2): Microphone `<select>` and Webcam `<select>` — no
audioinput/videoinput device exists in a container. Deepest: both
reveal gates driven both ways; zero-device branches asserted.
HAND-TEST steps 2-3.

Adjacent row added to the inventory: the live compositor path
(`startCompositor` with a real cam stream — offscreen videos, rAF loop,
`canvas.captureStream`) has no E2E anywhere; its pure geometry is
unit-covered incl. the new corner.test.ts branches (camRatio arm + dy
centering, `readyState < 2` guard, zero-dimension fallback, portrait
canvas, 64px clamp edges — with a pin that `computeCornerRect` does NOT
clamp into bounds on tiny canvases). HAND-TEST steps 3-5. The
resolution-adaptive margin is inline in `startCompositor` and
unexported — hand-test only.

### Image (T-25) — no HL rows remain in Image(66)

Templates (12 empty-state cards under 4 headers + dialog + all four
dismissals proven non-applying) -> E2E derived from `CANVAS_TEMPLATES`,
not transcribed. Tools x5 via buttons AND keys (both letter cases) +
`+ More` + Tool badge + Ctrl+V-is-not-Select -> E2E. Draw-commit x4
tools + the sub-4px floor -> E2E via `__imagiiStage` (rect incl. a
backwards drag; ellipse centre+radii; line 4 points; pencil >4).
Grid/snap/grid-size -> E2E: grid is a real third Konva layer with exact
line counts; snapped coords asserted exactly, mutation-proven.
Selection/Transformer -> E2E; the corner-anchor drag IS drivable
(`getAbsolutePosition()`), proven to reach the store by Undo->Redo
round-tripping scaleX — no disposition needed. Delete/Backspace + the
in-field INPUT guard -> E2E, guard mutation-proven; no confirm dialog
asserted via dialog spy. LayerPanel all six row controls -> E2E
(invisible layer stops rendering; locked drag refused with byte-equal
x/y, mutation-proven; both reorder no-op ends; duplicate +20/+20 on
top). PropertiesPanel every field incl. 7 rotation presets, opacity
readout, and the text subtree; line layer offers none -> E2E. Import:
drop in both states + `.txt` exact-copy refusal + `+ Import image` via
Playwright's filechooser (real input path, NOT HL) + `+ Add text` +
paste via a real Electron clipboard image and Ctrl+V -> E2E. Export
PNG/JPG/scale/quality/filename patterns -> E2E on real bytes (PNG
header dims; JPG >=10% smaller at 50%) via `session.will-download`;
export dims are document dims [T-45, fixed round 28], content is the
document only [T-53, fixed round 29] and carries the document
background [T-54, fixed round 40 — probe pixel out of the PNG and the
JPG]. Emote pack -> three downloads, three names, 1:2:4 ratio, three
distinct payloads, transparent alpha kept; JPG takes the single-file
path. Variants generate/save/regenerate/save-all/Close -> E2E incl. a
re-reads-the-canvas proof, saved bytes pinned at document size and the
reopen driven both ways [T-46, fixed round 40]. Undo/redo
buttons + Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z + redo-branch drop -> E2E.

### Video pipelines (T-23) — Video 4g, 4j-4p, 4r-4t

4g ChatHighlightPanel (5/5) -> E2E: spike found in an
arithmetic-designed log, `+ clip` lands the padded range, bucket/pad
inputs re-derive the peak, both exact-copy negatives; the silent
`+ clip` no-op pinned [T-48] — UPGRADED round 32: success toast gated
on the store's answer, past-the-end refusal copy asserted, overrun
clamps and lands; see the round-32 section. 4j HighlightPanel (5/5) -> E2E: real
ebur128 scan of a generated burst fixture, SignalBars, `+ Clip`,
debounced chat rescore moving all three signals 0->100, Cancel kills a
live scan on a ~20-min `-stream_loop -c copy` fixture. 4k Reframe: 4
positions + output dir + real run (ffprobed incl. SAR 1:1 for T-12) ->
E2E; cancel -> HL-timing (a 2 s clip reframes faster than a click can
land; deepest: round-17 cancelReframe unit + the same cancel pattern
driven live in PiP); toast Show -> HL-shell. 4l Gif (3 selects + dir +
real run, frame count proving fps+speed) -> E2E; cancel HL-timing;
Show HL-shell. 4m Compilation (fade slider + dir + real run with
duration = sum of ranges + panel-absent-with-one-clip) -> E2E; cancel
HL-timing; Show HL-shell. 4n PiP (9/9) -> E2E: both file pickers via
the queued dialog stub, all 3 geometry controls, composite ffprobed,
negative, real cancel of a 20-min job. 4o Captions (18): setup toggle,
refresh status, both doc links, both folder buttons, model-download
button, Transcribe-opens-setup, ALL style controls via a
project-file-restored srtPath (the only whisper-free route in), trim,
and Save .srt writing through the main-process confinement check ->
E2E; transcribe execution HL-whisper; model download/cancel HL-network
(141 MB, local-first — deliberately not clicked); burn-in + its cancel
HL-dialog + Layer 5 (`runBurnIn`); the folder buttons' OS side
HL-shell. 4p ClipKit (6/6) -> E2E: full kit run (5 platform MP4s + 3
thumbnails, ffprobed) + `clipKit.lastOutputDir`; safe-zone and cancel
modals both branches, no jpg leak; `copySrtTo` not exercised (needs
srtPath + a kit in one session; deepest: `captions:copySrtTo` IPC
unit). 4r PostChecklist (10/10) -> E2E: title ideas + all 6 hashtag
packs reach the REAL system clipboard (read back in main), all 6
platform toggles, diary -> `settings.postingDiary` on disk with
localStorage proven empty, perf inputs, delete. 4s CustomPresetManager
(12): 11/12 E2E — full CRUD to on-disk JSON, both confirm branches,
both exact validation toasts, Escape/Done/Close; scrim-click owned by
the T-21 Modal contract; custom presets never become export targets,
pinned in both directions [T-50]. 4t ExportPanel (13): 12/13 E2E — 2
clips x 2 presets -> 4 template-named ffprobed files + persisted
settings; watermark reaches the filter graph, and since round 41 BOTH
halves of it persist — handle + `watermarkPosition` on disk, then read
back off the live panel after a relaunch on the same userData, and
absent together when the watermark is blank [was T-49 pin: position
never persisted]. The dead "No presets selected on any clip" branch is
deleted [T-49]; the disabled Export button is the whole refusal, with
the copy's absence pinned in `interactionWiring.test.ts` (a string
nothing renders is invisible to a DOM test) and the E2E toast-log
tripwire kept for the other direction. Safe-zone modal both branches; cancel modal both branches
(real SIGKILL); refusals without an output folder / selection; per-row
Show HL-shell. Watermark PIXELS: proven on win32
since round 45 — the T-51 Layer 5 block (four corners + two overlays
diffed against a control render) executes in the release workflow's
test:media step; two linux pins fail loudly if ffmpeg-static ever
gains drawtext.

---

## HAND-TEST — Windows, real hardware (T-27; the only manual residue)

The two HL elements above plus the live compositor are the entire
manual surface of the app. Run on the portable exe from `npm run dist`,
on a machine with a working mic and webcam. Each step names its
expected end state; anything else is a regression (or the named open
ticket).

1. **Sources grid.** Open Record, click "Pick a screen or window". ->
   Grid fills with one card per monitor AND one per open window, each
   with a live thumbnail, correct title, and `screen`/`window` under
   it. The first card is already ringed and "Start recording" is
   enabled. Click a WINDOW card — ring moves, Start stays enabled.
   (E2E only ever sees one `screen` source; per-window enumeration and
   titles are Windows-only.)
2. **Mic select.** Tick "Record microphone". -> A `<select>` appears
   (not the "No microphone found." warning) listing real device names.
   Pick a non-default device. Record 10 s of speech, save, play back.
   -> Audio present, from THE DEVICE YOU PICKED, in sync.
3. **Webcam select + PiP corner.** Tick "Include webcam in recording".
   -> A camera `<select>` appears alongside the Corner picker. Set
   Corner to Top-left, record 10 s, save, play back. -> Webcam
   composited at the top-left, correct aspect (face not stretched),
   margin scaled to resolution (~19 px at 1080p, ~38 px at 4K). Repeat
   for the other three corners. (Covers what only `computeCornerRect`
   geometry covers today.)
4. **Webcam without touching the dropdown.** Tick the webcam box and
   Start WITHOUT opening the camera select. -> The saved file still
   contains the webcam (`effectiveCamId ?? cams[0]` fallback). If it
   is screen-only, that is a regression.
5. **Mic + cam + screen together.** All three on, record 30 s, save.
   -> One file: screen video, webcam corner, mic audio, all in sync,
   no drift at the 30 s mark.
6. **Esc stop.** Start a recording, press Esc (focus anywhere, not on
   a button). -> Stops immediately, saving card appears, then
   "Recording saved". No dialog.
7. **Convert on.** Leave "Convert to MP4" ticked, record 30 s, stop.
   -> Progress bar advances; the `.mp4` in `Videos/imagii` opens in
   Windows Media Player / Photos.
8. **Convert off.** Untick it, record 30 s, stop. -> A `.webm`,
   near-instant with no progress phase, plays in a browser.
9. **Discard mid-save.** Record 60 s with convert ON, Stop, click
   "Discard recording" while the bar is moving. -> A calm "Recording
   discarded." message (no error styling) and NO file in the recordings
   folder (T-44); `%APPDATA%/imagii/recordings` empty afterwards. A raw
   IPC/ffmpeg error toast or a stranded unplayable `.mp4` is a
   regression.
10. **Save fails.** Set "Change…" to a USB drive, pull it, record,
    Stop. -> Card with Retry, "Save as…", "Show in folder" and "Discard
    recording"; the take still under `%APPDATA%/imagii/recordings`.
    Cancel in "Save as…" keeps the card.
11. **Recording card.** After a save: Show in folder -> Explorer opens
    with the file selected. "Rename…" while the file plays in another
    app -> a plain-words refusal. "Save as…" to another drive -> the
    file moves there. Open in Video Studio -> the recording is loaded,
    correct duration, scrubbable.
12. **Leave mid-recording.** Start recording, click Home. -> Native
    confirm: "A recording is in progress. Stop and save it before
    leaving? (Cancel keeps recording.)" Cancel -> still recording,
    clock running. Again, OK -> stops and runs the normal save flow;
    the take is kept. (E2E covers the copy and the Cancel branch; OK
    needs the native dialog.)
13. **Quit mid-recording.** Start recording, close with the X. ->
    Native box "A recording is in progress. Quit and discard it?" with
    "Keep recording" focused. Keep (or Esc) -> still recording. Quit ->
    app exits, no orphaned `ffmpeg.exe`, no `.webm` partials under
    `%APPDATA%/imagii/recordings`.
13a. **Close the captured window.** Record a game or app window, then
    close it. -> Toast "The window you were recording closed —
    recording stopped", then the save dialog. (E2E fires the track's
    `ended` event itself; only Windows can prove Chromium fires it.)
13b. **Minimised PiP.** Record with the webcam, minimise imagii for
    30 s, save. -> Screen and webcam both keep moving in the file.
14. **OS capture indicator.** Record with the webcam on, Stop. -> The
    Windows "screen is being shared" / camera-in-use indicator clears
    within a second or two. If it lingers, `screenStreamRef` /
    compositor teardown regressed.

---

## Dispositions — round 27 (fix wave batch 1: T-37)

Seeking works, so the seek rows stop being request-level:

- **Player arrow nudges (2), `,`/`.` frame keys (2), frame-step buttons
  (2):** upgraded from "seek requested" to landed-playhead E2E —
  video-core.spec.ts "player keyboard: nudges and frame steps land the
  playhead, I and O move the clip range" asserts both the exact
  requested time AND `currentTime` within half a frame (0.0333 s at the
  15 fps fixture; Chromium lands within 1 microsecond, the tolerance is
  headroom).
- **New row — media seekability itself:** video-core.spec.ts "player
  seeking: the source is seekable and parks mid-file without playing
  (T-37)" — `video.seekable` is one range spanning the duration; a park
  at 1.5 s of a 2 s clip with Play never pressed (readout `0:01.5`,
  timeline playhead at 70-80%, still paused, frame decoded); then a
  backwards seek. No prior row covered the media element's own
  capability, which is exactly where the shipped break lived.
- **Trust boundary widened, refusals intact:** protocol.test.ts 17 ->
  42 — Range is new input at the imagii-file:// boundary; one named
  case per malformed form, 416 only for a valid range missing the
  file, and every original path-safety refusal re-asserted (plus
  hostile-path-with-Range) against the no-file-access recorder.
- Gap that remains, now ticketed [T-52]: the Timeline track draws a
  playhead but takes no click — click-to-scrub does not exist; plus two
  seek edges (source-change playhead reset, tail nudge clamping to the
  ffprobe duration ~20 ms short of the element's).

## Dispositions — round 28 (fix wave batch 2: T-45)

- **Image · Export button (PNG/JPG) + Scale select:** end state upgraded
  from screen-zoom bytes to DOCUMENT-size bytes — 0.5x/1x/2x now assert
  exact document multiples (640x360 / 1280x720 / 2560x1440 from the
  1280x720 template), PNG-header verified.
- **Image · emote-pack branch:** asserts exactly 28/56/112 on both
  axes — the labels' promise, Twitch-acceptable.
- **New row — export window-invariance:** image.spec.ts "the export is
  the document, not the window: two window sizes, same bytes" resizes
  the real BrowserWindow (1100x700 -> 1560x980, fit-zoom observed
  moving) and asserts byte-identical PNGs. Expediter mutation re-run:
  removing the scale neutralisation flips exactly this test red while
  the dimension tests stay green — dimensions alone cannot catch zoom
  leaking into content, which is why this row exists.
- Known remaining capture defects, ticketed: [T-53 P1] Transformer
  handles + grid layers bake into export bytes — FIXED round 29, see
  below; [T-54] doc background dropped (transparent PNG / black JPG);
  [T-46 extended] variants save path still captures at screen zoom,
  unpinned today.

## Dispositions — round 29 (fix wave batch 3: T-53)

- **Image · Export button + Scale select:** end state extends from
  document-SIZE bytes (round 28) to document-CONTENT bytes — the PNG is
  identical whatever the selection or grid state. Canvas.tsx tags its
  two editor layers `chrome` (grid, overlay/Transformer);
  captureDocument switches them off for the capture and restores each
  layer's PRIOR flag in the finally.
- **Image · Grid checkbox / Selection + Transformer:** each gains an
  export-side end state — visible on canvas, absent from the file.
- **New row:** image.spec.ts "editor chrome stays out of the file:
  selection and grid leave the bytes alone" — four-way byte comparison
  (baseline / selected / grid on / both) with a determinism guard, plus
  chrome-restored assertions after every capture. Discrimination proven
  from BOTH halves: worker dropped the grid tag (exactly the two grid
  cases red), expediter dropped the overlay tag (exactly the two
  selected cases red).

## Dispositions — round 30 (fix wave batch 4: T-52)

Timeline (2 -> 6 elements) plus one Player upgrade; test names in
tests/e2e/video-core.spec.ts and tests/unit/hotkeyTable.test.ts.

- **Track click (scrub surface, role="slider" aria-label="Playhead"):**
  "timeline: clicking the track scrubs there, dragging scrubs
  continuously, and the trim handles keep priority (T-52)" — landed
  playhead at 25%, drawn marker 24-26%, still paused.
- **Track drag (continuous scrub):** same test — three positions in one
  gesture, each landed; mouseup ends the gesture (a later move scrubs
  nothing).
- **Slider keys Left/Right (0.1 s) + Home/End:** "timeline: the track
  is a keyboard scrubber — arrows nudge, Home and End jump (T-52)" —
  incl. the floor-at-0 negative and aria-valuenow tracking. Expediter
  mutation: End -> 0 flips exactly this test red.
- **Negative — trim-handle priority:** the click/drag test proves a
  drag starting on a handle moves the Out point with the playhead
  unmoved.
- **State honesty:** "timeline: the playhead never lies — store churn
  keeps it, leaving and returning resets it (T-52)" — the marker and
  the media element cannot disagree (pre-fix red: marker at 60% over a
  video at 0).
- **Player tail nudge (row upgrade):** "player: a tail nudge reaches
  the media element own duration, not ffprobe rounded one (T-52)".
- **HotkeyOverlay /video table:** +Home/End, +Click timeline (mouse
  hint), pinned by the hotkey checker (32 -> 35 cases).
- Residue ticketed [T-56]: playhead marker color is raw pink-400 (not
  a token); the track's coordinate space ends at the probe duration,
  ~20 ms shy of the element's.


## Dispositions — round 31 (fix wave batch 5: T-31 + T-32)

- **Shared - AppToaster surface:** app-level single mount (STYLE_GUIDE
  rule; react-hot-toast renders its whole global bucket per bare
  Toaster, so duplicates would double every toast). Covered:
  home-chrome.spec.ts Restore-toast-visible-on-Home positive +
  [data-rht-toaster] count = 1 on Home AND a studio route;
  interactionWiring.test.ts "T-31" block (mounted in App.tsx outside
  Routes, no studio copy).
- **Home - Undo button:** cross-route and newest-first — "Home global
  Undo walks the studios newest-first — a video edit and a canvas
  edit". Expediter mutation: loop reversed to oldest-first flips
  exactly that test.
- **Home - Redo button:** defect pin retired — "Home global Redo
  enables after an Undo and re-applies the change".
- **Home - "last:" readout:** semantics pinned — names the studio the
  NEXT Undo targets (flips as entries are consumed).
- Unit: useGlobalUndo.test.ts (11) — counting reconciler, capped-push,
  reference-identity filter, redo mirror.
- Residue ticketed: [T-57] discard() unhandled rejection; [T-58]
  References work invisible to global Undo (no history store — owner
  call).


## Dispositions — round 32 (fix wave batch 6: T-44 + T-48)

- **Record - Discard recording:** end state upgraded from the T-44 pin
  to the calm path — record.spec.ts '"Discard recording" kills the
  running convert, says so calmly, and leaves no file behind': neutral
  toast with the trash icon (proving toast(), not toast.error), no
  raw-IPC/SIGKILL vocabulary anywhere in the toast log, chosen path
  absent, recordings dir empty, recents untouched. Expediter mutation:
  disabling the ConvertCancelledError instanceof flips exactly that
  test. HAND-TEST step 9 updated to match. The crash branch (real
  ffmpeg failure) still strands its partial output — pinned in
  recordingCancel.test.ts for [T-59].
- **Video 4g - ChatHighlightPanel + clip:** both branches driven —
  wholly-past-the-end refuses with exact copy and no success toast
  ('That spike is past the end of this video — check the log matches
  this source.'), overrun clamps and lands as a real ClipList row.
  addClipFromRange's boolean return is unit-pinned in
  videoStore.test.ts.
- New unit surface: convertCancel.test.ts (10 — sentinel semantics,
  slot lifecycle, crash vocabulary preserved).

## Dispositions — round 33 (fix wave batch 7: T-36 + T-55)

- **Audio - waveform region-drag:** one gesture commits one cut (the
  panel copy's promise); the T-24 tripwire is flipped and the second
  gesture deleted from dragCut. New coverage: second overlapping drag
  gets its own chip; a drag running INTO an existing cut commits;
  store re-render never self-duplicates ([part^="region "] pinned).
  Expediter mutation: id-prefix guard inverted -> exactly the cuts
  test red. Known residue [T-61]: a drag STARTING inside an existing
  cut is swallowed by that region's preventDefault.
- **Test infrastructure (affects every mouse-gesture row):**
  tests/e2e/drag.ts is the house gesture helper — redundant sends,
  press+move in one wire batch, poll the app's own drawn state before
  release. Mechanism it defeats: Playwright's CDP mouse never moves
  the real X pointer, so a sibling window mapping mid-drag fires a
  document-level pointerout that ends drags early (wavesurfer treats
  pointerout as pointerup; Konva drops its cached position). A
  truncated gesture now fails by name instead of committing a short
  value. Converted: audio waveform drag, image draw-commit, video-core
  trim + timeline scrub. Still on the old shape [T-62]: image
  Transformer move/resize, video-core crop overlay.


## Dispositions — round 34 (fix wave batch 8: T-33 + T-47)

New and changed elements; tests in tests/e2e/{continuity,home-chrome}
.spec.ts and the unit files named inline.

- **AutosaveRestore - Restore:** now applyProject -> applyPlace ->
  navigate: stores rehydrated, ROUTE restored, clip + layer selection
  and playhead applied (half-frame tolerance), Undo AND Redo disabled
  post-restore (fresh history — the open-a-file contract). COV
  continuity "two studios..." + home-chrome.
- **AutosaveRestore - Discard / Later:** unchanged semantics, re-proven
  opt-in both ways (fresh-start session untouched). COV both suites.
- **AutosaveRestore - Clear + Dismiss (corruption banner):** were
  "unreachable [T-33]" — now COV: banner + verbatim copy + mtime age,
  Clear deletes the file and toasts "Autosave discarded.", Dismiss
  keeps the file byte-identical and reveals the Last-autosave line,
  reload persistence both ways. Residue [T-57, severity raised]: a
  FAILING clear still spins silently.
- **Window close (X):** bounded 1.5 s autosave flush + synchronous
  bounds persist — the snapshot is the LAST state, proven by a
  3rd-edit-then-immediate-close E2E; timeout branch unit-tested with a
  write that never settles. COV continuity + quitFlush.test.ts.
- **App quit:** before-quit flush backstop (the only event when
  windows are destroyed without the X). COV continuity "quitting the
  APP...". The two paths overlap by design; disabling both fails the
  E2E, disabling either alone is covered by the other.
- **Window move/resize:** debounced windowBounds persist; exact
  {x,y,w,h} round trip across launches asserted BEFORE any banner
  interaction (independent of the choice); off-screen 9000,9000
  recovers centered-on-primary with size kept. Bounds driven via
  app.evaluate — a real title-bar drag is OS chrome, HL-dialog class.
  Expediter mutation: visibility threshold broken -> exactly the two
  display-gone unit tests red.
- **Window maximize/unmaximize:** HL — xvfb runs no window manager
  (probed: maximize() is a no-op, isMaximized() stays false). Deepest:
  windowSizing.test.ts carries-the-maximized-flag case + the
  non-maximized round-trip E2E. Windows hand-test: maximize, quit,
  relaunch -> maximized with the pre-maximize size remembered on
  un-maximize.
- Schema surface: place record v3 per-field degradation table pinned
  in projectValidation.test.ts + ProjectIO.test.ts (bad field drops
  alone; all-bad degrades to data-only; v1/v2 fixtures unchanged).


## Dispositions — round 35 (fix wave batch 9: T-38 + T-39)

- **Video - OutputPreview:** new pin "output preview: a freshly
  imported video draws a real frame with no edit first (T-38)" —
  canvas at the platform's 135x240 (not the undrawn 300x150 default),
  pixels differ from a backdrop-only canvas, Undo asserted disabled on
  both sides so the test cannot pass by editing. The platform-select
  and crop tests no longer need playback for pixels.
- **Video - safe zones + CropOverlay geometry:** "overlays: the crop
  rect and the safe-zone guides sit on the picture, not the letterbox
  (T-39)" — guide svg and crop rect match the element's own
  contain-fit rect to the pixel at two window sizes, with the
  letterbox first asserted 40+ px wide. Expediter mutation:
  computeCropBox centering dropped -> three named unit tests red.
- **Video - Crop control row:** moved above the player (tutorial
  promise); row-clears-the-box asserted; data-tutorial="video-crop"
  still resolves (39/39 checker). Component split CropControls /
  CropOverlay recorded.
- Test-hygiene note: video-core's canvasSnapshot uses a bare
  document.querySelector('canvas') — correct while /video has one
  canvas; revisit if a second lands.
- Residue ticketed [T-63]: Space on a focused crop button double-fires
  (button activation + playback toggle).


## Dispositions — round 36 (fix wave batch 10: T-34 + T-35)

- **Tutorial coachmark placement:** all four placements pass one
  pipeline (side -> opposite -> cross axis -> clamp of last resort);
  measured-size geometry. E2E at 1280x800 on the real Video step 2
  offender; 61 unit cases. Residue ticketed [T-64]: aria-modal without
  a focus trap; 300 ms poll churn.
- **Tutorial Enter:** exactly one step, both focus states, pure
  tutorialKeyIntent unit-covered.
- **ErrorBoundary:** see the upgraded round-25 row above; the
  production-shipping gated crash route is recorded in the hooks line.


## Dispositions — round 37 (fix wave batch 11: T-50 + T-42)

- **Video 4t ExportPanel:** preset checkboxes are x5 platform + one
  per saved custom preset (bordered `custom` tag, existing pinned
  token pairing). T-50's both-direction pin flipped: custom preset
  ticks, exports at its stored dimensions (ffprobe-verified E2E +
  6-case Layer 5), delete-while-queued degrades with no ghost row and
  the in-flight job finishing at resolved dimensions. Store hygiene
  (prune, not-undoable) is unit-owned: videoStore.test.ts x3 —
  expediter's E2E-layer mutation stayed green while exactly those
  three went red, the intended layering.
- **Video 4s CustomPresetManager:** 12 -> 13 elements (new
  bitrate-refusal negative); the dead-end footer clause replaced by
  copy stating what presets do, pinned in both directions; scrim-click
  still owned by the T-21 Modal contract.
- **Record:** Webcam `<select>` LEAVES the HL block via the
  stubCameras helper (labels, value, `selectedCamId ?? cams[0]`
  default asserted). HL count 2 -> 1 (Microphone only). The T-42 pin
  ("no zero-camera hint, PiP silently dropped") flips: "No camera
  found." warning mirrors the mic branch, Corner gates with the
  select, Start with a ticked-but-absent webcam raises the existing
  "Webcam failed: ... Recording screen only." toast. HAND-TEST steps
  2-3 narrow to the microphone select + the live compositor.


## Dispositions — round 38 (fix wave batch 12: T-58 + T-30)

References grows 20 -> 23 elements; tests in references.spec.ts,
home-chrome.spec.ts, referencesStore.test.ts (13), moodboard.test.ts.

- **References - header Undo button (NEW):** "a deleted mood board
  comes back whole — items, thumbnail and file — on Undo" (board +
  items + board JSON restored byte-identical, thumb re-decodes) and
  "a saved item goes to the canvas as a 40% overlay, and Remove is
  undoable". Expediter mutation: restoreCollections made a disk no-op
  -> both E2Es red on their disk assertions.
- **References - header Redo button (NEW):** same E2E, redo phase —
  the board leaves screen AND disk again.
- **References - Ctrl+Z/Ctrl+Y/Ctrl+Shift+Z (NEW, shared hook):** same
  E2E keyboard phase; interactionWiring asserts four studios share the
  binding; hotkeyTable gained the /references rows.
- **Home - "last:" readout:** also names References — the ordering E2E
  now walks video -> mood board -> canvas.
- **Amended:** board delete (NAT confirm stays) and item remove are
  reversible; item-remove's end state changed from thumb-unlinked to
  thumb-survives-for-undo, swept at next launch by sweepOrphanThumbs
  (launch-time element, disposition: covered by moodboard.test.ts both
  ways — reap on sweep, refusal on corrupt board).
- **References - search error path:** upgraded from the raw-IPC pin to
  the friendly amber notice with exact copy, rose error card asserted
  absent ("Reference Search surfaces the friendly notice when the
  network is unreachable").


## Dispositions — round 39 (fix wave batch 13: T-57 + T-59 + T-60)

The error-path cluster. No new elements; three rows change end state,
all in main-process failure handling. Tests in
tests/e2e/{home-chrome,record}.spec.ts, tests/integration/media.spec.ts
and the unit files named inline.

- **Home - AutosaveRestore Clear / Discard:** end state gains its
  refusal branch. A failing `autosave:clear` used to reject unhandled —
  no toast of any kind, the banner in an ambiguous state, and (because
  main swallowed every unlink error) usually no failure reported at
  all. Now: `Couldn't clear the autosave: <reason>. It's still on disk
  — close anything using it and try again.`, the banner STAYS with
  Clear still offered and enabled, and the file is still there. E2E
  "AutosaveRestore: a clear that fails says so and leaves the banner
  and the file alone" drives both halves in one launch — the refusal,
  then the same button succeeding — so the two copies are read side by
  side. Clear also gains `disabled={busy}`, matching Discard. Main's
  half is unit-covered in autosave.test.ts (clearAutosave now reports
  a file that survived the unlink, and names which one).
- **Record - finalize save dialog (crash branch):** was "a real
  ffmpeg failure keeps its error text and travels up" — which meant
  `Error invoking remote method 'recording:finalize': Error:
  convert-to-mp4 exit 1: <stderr tail>` in a toast, and the
  half-written .mp4 left at the user's chosen path (pinned for T-59 in
  round 32). Now: the partial is reaped on both branches, and the
  failure crosses the IPC as `Converting the recording to MP4 failed
  (ffmpeg exit code N). Nothing was saved — try again, or untick
  "Convert to MP4 after recording" to keep the WebM.` E2E "a convert
  that really crashes says so in plain words and leaves nothing
  behind" (real ffmpeg, real failure — an unwritable output path)
  asserts the copy and the absence of the invoke envelope, ffmpeg
  vocabulary, and the calm discard copy; the reaping half is
  recordingCancel.test.ts, where the convert can write bytes and THEN
  fail (the round-32 pin flipped from `toBe(true)` to `toBe(false)`).
- **Record - Discard recording:** unchanged for the user, rebuilt
  underneath. Cancellation is keyed on the owner that started the
  convert, so this button can no longer reach an import transcode.
  Layer 5 "discarding a recording leaves a concurrent import transcode
  running to completion" runs both encodes for real and ffprobes the
  survivor; convertCancel.test.ts covers the registry (18 units, was
  10: per-owner scoping both directions, two jobs in one owner,
  cancelAll, and a finished convert no longer clearing someone else's
  registration).
- **Video 4j - HighlightPanel +Clip:** success toast gated on
  `addClipFromRange`'s boolean, the shape T-48 fixed next door in
  ChatHighlightPanel; a refused range now says "Couldn't add that clip
  — the highlight is outside this video." instead of claiming a clip
  that was never made. Not reachable as a false success today (the
  finder's candidates come from the loaded source), so it is pinned
  structurally in interactionWiring.test.ts rather than driven E2E.
- New shared surface: `src/shared/ipcError.ts` (13 units) — the single
  place Electron's invoke envelope is stripped before a message
  reaches a toast. Used by RecordStudio's finalize catch and
  AutosaveRestore's discard catch.


## Round-39 expediter addendum (dedup note, round 40)

The batch-13 worker wrote the full round-39 section above; this
addendum keeps only what it lacked (an accidental duplicate of the
whole section was removed in round 40): the expediter's independent
mutation — ipcErrorMessage's envelope strip disabled -> 3 units + the
real-crash E2E red — and one Shared row: **ipcErrorMessage** closes
the raw-IPC-text class (T-30/T-44/T-59) at a single tested helper (13
units); every renderer catch routes through it.


## Dispositions — round 40 (fix wave batch 14: T-54 + T-46)

The image-capture pair. No new interactive elements; four rows change
end state, all in `tests/e2e/image.spec.ts` and
`tests/unit/interactionWiring.test.ts`.

- **Image · Export button (PNG/JPG):** end state extends a third time —
  document SIZE (round 28, T-45), document CONTENT (round 29, T-53),
  and now the document's BACKGROUND. New test "the document background
  lands in the bytes, and a transparent doc stays transparent" samples
  one document pixel out of the real exported bytes with the bundled
  ffmpeg (`format=rgba,crop=1:1:x:y`): the PNG reads exactly the
  template's `#241614` at alpha 255, the JPG reads it within a lossy
  tolerance. The probe point is checked against every layer box derived
  from `templates.ts`, so it is provably background. Pre-fix red:
  `rgba(0,0,0,0)` for the PNG, `r=0` (black) for the JPG. Worker
  mutation: deleting the background rect from Canvas.tsx puts both back.
- **Image · emote-pack branch (transparency):** gains an explicit
  negative — the corner of the 112 px pack member is asserted `a === 0`
  after the fix, with the centre pixel asserted to be the circle's own
  fill as a positive control (otherwise a blank export would also pass).
  No per-export "transparent background" control was added: a
  `transparent` fill draws nothing, so the overlay and emote templates
  keep their alpha channel with no UI and no branch.
- **Image · Variants Save / Save all:** end state upgraded from
  `pngSize(w) > 0` — which every PNG satisfies — to exactly the document
  box (1280x720) for the single Save and for all four of Save all,
  after asserting the on-screen stage is NOT 1:1. The dialog now
  captures through the shared `captureDocument`, so variants inherit
  T-45's sizing, T-53's chrome exclusion and T-54's background. Pre-fix
  red: 956x537. Worker mutation: the raw `stage.toDataURL` restored
  writes 956x537 again.
- **Image · Variants button (reopen semantics):** the T-46 stale pin is
  retired and inverted. Reopening an UNTOUCHED canvas keeps the four
  tiles (nothing was invalidated, so nothing is thrown away); reopening
  after any document edit shows zero tiles and the Generate button. Both
  halves are driven in one launch. Regenerate keeps its row: it is the
  same handler as Generate (pinned in interactionWiring.test.ts), and
  the "generating re-reads the canvas" proof runs on the changed-canvas
  path. Worker mutation: dropping the `previews.doc === doc` check puts
  four tiles of the dead canvas back on the reopen.
- Unit: interactionWiring.test.ts +7 (35 in file) — background rect is
  first in the document layer, is not tagged `chrome` (that tag means
  "hide for the capture"), and the CSS `background` is gone; variants
  route through `captureDocument`, keep no raw stage capture, tie
  previews to their document, and share one handler across both buttons.
  All seven proven to discriminate.


## Dispositions — round 41 (fix wave batch 15: T-49 + T-41 + T-43)

- **Video 4t ExportPanel - watermark:** both halves persist and
  restore across a relaunch (handle + position read back off the live
  panel); a blank watermark writes neither key (asserted in the
  four-file queue test). The dead "No presets" copy is deleted;
  source-level pins in interactionWiring keep it dead, the toast
  tripwire keeps the direction covered.
- **Record - zero-sources branch:** the T-41 pin (both branches render
  identically) flips to three driven states — never-searched
  invitation, disabled "Looking for screens and windows...", and the
  amber "No screens or windows found..." — plus a throwing-stub
  refusal that names the fault with the IPC envelope stripped.
- **Record - Corner select:** mount-write pin flips —
  config.json byte/mtime-identical on an untouched visit.
- **Record - MP4 checkbox (was the one non-persisting preference):**
  on-disk write on change, Home round trip, relaunch restore, re-tick
  two-way. Expediter mutation: restore inverted -> exactly that test
  red.


## Dispositions — round 42 (fix wave batch 16: T-56 + T-61 + T-63 + T-66)

- **Video - Timeline playhead:** locator class bg-pink-400 -> bg-ember
  (token; WCAG numbers in the round-42 Done entry). Track space
  reaches the element's duration: aria-valuemax and End read the live
  element; the right-edge POINTER path is a drag (expediter-corrected:
  the strip right of the trim-end handle is sub-pixel at narrow
  geometries and the handle owns clicks by design — the drag carries
  under it, expectation derived from real boxes).
- **Video - Player Space handling:** BUTTON owns Space (activation
  now actually works — pre-fix the container's preventDefault
  suppressed the keyup activation entirely); arrows/,/./I/O stay
  global in the column, asserted from a focused button.
- **Audio - waveform cuts:** a drag STARTING inside a cut commits its
  own cut (pointer-events: none on stored cut marks — wavesurfer
  attaches makeDraggable unconditionally and its preventDefault
  starved the selection handler); the T-36 "starts in the gap"
  workaround retired; cut marks assert the accent fill.
- **References - search:** "No results." never renders under a notice
  (both notice phases), and a NEW empty-but-successful phase proves
  the copy still renders when a search truly finds nothing.
- **References - board delete toast:** "Deleted — press Ctrl+Z to
  undo." pinned verbatim.


## Dispositions — round 43 (fix wave batch 17: T-62/67/70 + T-68/69)

- **Image - studio hotkeys:** new negative end state — Delete/
  Backspace/R/O/L/P/Ctrl+Z all inert behind an open dialog, and each
  drives its real end state again after it closes ("T-68: every studio
  hotkey is inert behind an open dialog, and works again after it
  closes"; useUndoRedoHotkeys.test.ts "never fires while a Modal is
  open"). Mechanism: Modal's module-level open counter, read at event
  time; both halves mutation-proven (worker: consumer check; expediter:
  the counter itself).
- **Record - Refresh sources:** three new negatives — refresh into
  empty (Start disabled + the T-41 card), refresh into a changed list
  (selection moves to a LISTED source, Start enabled), refresh refused
  (selection dropped, error named). "T-69: a refresh reconciles the
  selection...".
- **Test infrastructure:** tests/e2e/toastLog.ts is the one toast
  reader ([data-rht-toaster] [role=status], element-identity dedupe) —
  8 specs converted, 197 duplicated lines gone. drag.ts adoption is
  complete across every mouse gesture. playwright.config.ts pins
  workers: 1 (T-62 fallback branch; the config comment carries the
  mechanism) — full suite 123/123 at ~4.4m, flake class removed.
- Residue ticketed [T-72]: ? stacks the hotkey overlay over open
  dialogs; Record's Escape-to-stop shape noted in the same ticket.


## Dispositions — round 44 (fix wave batch 18: T-65 + T-71 + T-72)

- **HotkeyOverlay ? toggle:** conditional — inert behind any other
  modal, still self-closing (the predicate counts modal claims and
  subtracts its own). Both directions E2E + 4 unit cases; the naive
  guard traps the overlay open behind its own claim (mutation-proven
  by worker), the missing guard stacks dialogs (red-first).
- **Record - Escape mid-take:** guarded by isModalOpen — ? then
  Escape dismisses the overlay only; the next Escape stops the take.
  Expediter mutation: guard disabled -> exactly that E2E red.
- **Export pipeline (Layer 5 surface):** every auto-cropped export
  ships SAR 1:1 (was 405:404 on odd-aspect crops); absolute pins
  added so path-identity cannot mask a shared wrong value.
- **Semantic color tier:** danger/warn/ok tokens across ~28 renderer
  files; five E2E locators renamed in place; MoodBoard remove-chip
  hover is the one behavioral delta (AA fix, 2.93 -> 7.20). The
  NavCard raw accents remain inside their documented exception;
  templates/assetCatalog are now a documented exception of their own
  (artwork specs, not chrome).


## Dispositions — round 45 (T-51 + v1.5.0)

- **Video 4t - watermark / TextOverlayEditor time fields:** pixel end
  states proven on win32 (release runner) — four corners, two
  overlays, enable window both ways, font preflight; linux carries
  the two capability pins. The time fields' SOURCE-vs-clip timebase
  defect is [T-74], filed with a drawbox transcript and noted in the
  v1.5.0 release notes.
- Release infrastructure: release.yml runs test:media on
  windows-latest after verify — the Layer 5 suite now executes on the
  shipping platform every release, closing the "green on linux only"
  gap the v1.3.0 failure exposed.


## Dispositions — round 46 (fix wave batch 19: T-73 + T-28 + T-64)

- **Escape, app-wide:** conditional — the TOPMOST dialog only. Every
  open dialog holds a numbered claim (`hooks/useFocusTrap.ts`) and
  consults it before acting on Escape or Tab. E2E drives the one stack
  a user can build (`?` over a coachmark): one Escape closes the
  overlay, the coachmark survives, a second closes it, and
  `elementFromPoint` proves the overlay is on top rather than dimmed
  under the coachmark's scrim (Modal moved to z-[1200]). Mutation:
  the coachmark's guard removed -> one Escape closes both (red).
  Modal-over-Modal is UNREACHABLE in today's app (no dialog opens
  another; every opener sits behind a scrim) — that half is pinned
  structurally in interactionWiring.test.ts plus 10 pure-predicate
  units, the T-49 precedent.
- **Tutorial coachmark (Shared 21):** Tab cycle + focus restore now
  real, not just claimed by `aria-modal`. E2E: Tab and Shift+Tab stay
  inside the card over 13 presses (red-first: one Tab landed on
  `Home`), Escape and Skip both hand focus back to the opener.
  Mutation: the shared trap disabled -> the coachmark test AND both
  pre-existing Modal-contract tests (Templates, FixWizard) go red,
  which is what "one implementation" means.
- **Tutorial target poll:** `scrollIntoView` fires once per step, and
  the poll only writes state when the rect really moved. Instrumented
  E2E counts the calls in the live page: 7 in two seconds before, 1
  after, and 2 after stepping away and back. `sameRect` unit-pinned
  including a hair over the half-pixel epsilon.
- **References - Rename (was NAT / defect pin [T-28]):** in-app
  `<NameDialog>`. New elements, all E2E-driven to disk in
  references.spec.ts "the Rename dialog renames on Enter and on the
  button, and both cancels leave disk alone": the board-name field
  (pre-filled AND pre-selected, asserted via selection length), Enter
  to confirm, the Rename button to confirm, Cancel, Escape, and the
  blank-name refusal (button disabled, Enter inert, disk untouched).
  Rename goes through the store, so undo/redo are asserted too, and
  the id/createdAt survive (same board, not a new one wearing the
  name). The `pageerror` and native-dialog spies must both stay empty.
- **References - result Save (was HL + NAT first-board prompt
  [T-28]):** the first-save flow is now covered rather than
  dispositioned. references.spec.ts "saving a result with no board yet
  names one, creates it, and saves into it" answers `search:images` in
  MAIN with one synthetic result whose thumbnail is served by an HTTP
  server the test owns, so the cache write is a real `net.fetch`: the
  board JSON, the item, and the cached thumbnail's BYTES are all
  asserted, and the tile is re-read through imagii-file:// with
  naturalWidth 8. Cancel writes nothing. The Save button is no longer
  disabled at zero boards (mutation: re-disable it -> red). Live
  DuckDuckGo results and remote thumbnails remain HL-network.
- **New elements (+6 on References 20 -> 26):** rename dialog field /
  Cancel / Rename; first-save dialog field / Cancel / Create & save.
  Both dialogs are one component (`components/NameDialog.tsx`), so
  Modal's scrim, Escape and focus-restore coverage carries over; the
  per-flow end states are the two tests named above.


## Dispositions — round 47 (fix wave batch 20: T-29 + T-40 + T-74)

- **References - Clear thumbnail cache (was defect pin both directions
  [T-29]):** POSITIVE. `moodboard:clearThumbs` -> `clearThumbCache()`
  (`pruneThumbCache(0)` at the time; renamed by T-79);
  references.spec.ts "Clear thumbnail cache empties the cache under the
  budget too" seeds board-owned thumbs (unowned ones are reaped by
  T-58's launch sweep before anything can be clicked), clicks, and
  asserts an EMPTY directory plus the boards left intact. Mutation: the
  handler put back to the budgeted call -> that assertion red with the
  two files still on disk.
- **New automatic end state (no control):** the 500 MB LRU now runs once
  per launch, chained after `sweepOrphanThumbs`. **Reversed by T-79 —
  see the round-48 section:** behind the sweep the LRU could only delete
  board-owned files, so the budget is gone and this end state with it.
  The launch test it was driven by is now the protection test that no
  board-owned thumbnail is deleted at launch.
- **Video 4e Timeline trim handles / 4i grade sliders + Reset / 4d crop
  rect + aspect presets / 4q overlay fields / Player I-O markers
  ([T-40]):** end state extended from "the edit lands" to "the edit is
  its OWN undo step". `endGesture()` closes the coalescing window at
  each gesture end; two consecutive drags of one handle are two steps
  (video-core.spec.ts "timeline: two consecutive trim drags are two undo
  steps (T-40)", driven with the house `dragTo` helper), and the
  colour-and-motion test now walks Undo/Redo through slider, slider,
  Reset as three separate steps. Mutation: `endGesture` made a no-op ->
  both E2E tests and two store unit cases red. The panel-level
  `onPointerUp` + `onBlur` pair means a control added to any of those
  panels later inherits the behavior; no new interactive elements.
- **Video 4q TextOverlayEditor time fields ([T-74], see round 45):**
  the SOURCE-vs-clip timebase defect is FIXED, so the fields' end state
  is now real pixels on a clip that does not start at 0. Layer 5 cuts
  every T-51 clip at CLIP_START = 2, and two new cases run a real
  `runExportJob` with `drawtext` swapped for `drawbox` (the linux binary
  has no drawtext) — clip-relative window proven on every build,
  including the speed divisor. The win32 drawtext pixel tests carry the
  same claim on the shipping platform via the release runner.


## Dispositions — round 48 (QA follow-ons: T-79 + T-80)

Two rows the round-47 entries above claimed and this round corrects.
No new interactive elements in either ticket; both change what an
existing control's end state is allowed to be.

- **References - mood-board tile `<img>` ([T-79]):** end state extended
  from "the cached bytes decode" to "the tile survives its cache being
  deleted". `onError` swaps the tile to `item.thumbnail`, one way per
  item id. references.spec.ts "a tile whose cached file was cleared
  falls back to its source image (T-79)" drives the real Clear button
  and finds the picture on the next launch — with `naturalWidth`, so
  the fallback is proven to DECODE, not merely to be set. The stand-in
  is the transport, not the code path: the renderer's CSP allows
  `https:` and `data:` for images but not `http:`, so the source URL in
  the fixture is a `data:` URL carrying the same real PNG bytes the
  HTTP-server tests serve to MAIN; live https thumbnails stay
  HL-network as before. Mutation: the `uncachedItemIds` guard removed
  from the src choice -> red, tile still on the dead `imagii-file://`
  URL.
- **References - launch maintenance (no control) ([T-79]):** the
  round-47 budget row is withdrawn — launch runs `sweepOrphanThumbs`
  and nothing else, and the end state under test is now a REFUSAL to
  delete. references.spec.ts "launching far over any budget deletes no
  board-owned thumbnail (T-79)": 600 MB of sparse board-owned thumbs
  plus one unowned orphan; the orphan's removal proves the chain ran,
  and every owned file survives the launch, the app's close and a
  second launch. Red-first against the round-47 chain: three of the
  four board-owned files gone.
- **Video 4f ClipList rename fields / 4q TextOverlayEditor caption,
  colour and number fields ([T-80]):** end state extended from "the
  edit lands and is undoable" to "a caret click inside the field does
  not split it". The panel `onPointerUp` is
  `handleGestureEndPointerUp`, which consults the pure
  `endsGestureOnPointerUp` predicate (unit-tested in
  videoStore.test.ts, node, no DOM) and lets a release inside the
  focused text-entry control through; `onBlur={endGesture}` still ends
  a text edit, and slider/checkbox releases still end a gesture, so
  T-40's coverage is unchanged and green. Driven by video-core.spec.ts
  "clip list: a caret click mid-rename keeps the edit one undo step
  (T-80)" — type, real mouse down/up inside the focused field, type,
  ONE Undo back to "Clip 1", Undo disabled, Redo restores the whole
  edit. Mutation: the predicate's last line forced to `return true` ->
  that E2E red at "HOOK" plus four unit cases red.
- **Video 4i ColorGradePanel ([T-80], verified not changed):** sliders,
  two checkboxes and a button only — no text entry — so its bare
  `onPointerUp={endGesture}` is already correct and was left alone.
- **Video 4i ColorGradePanel sliders and Reset color ([T-125]):** E2E.
  video-core.spec.ts "dragging one grade slider right after another, or
  after Reset, is one undo step" drags Brightness then Contrast with real
  presses, one Ctrl+Z restores Contrast alone, then Reset, drag, Ctrl+Z
  keeps the Reset. The key-up end of the gesture has no E2E of its own;
  the per-slider key is unit-tested in videoStore.test.ts.


## Dispositions — round 49 (T-81 + T-82: two ffmpeg exports that were valid and wrong)

No new interactive elements. Both tickets change what an existing
control's end state is allowed to be, and both end states cross the same
OS boundary as before (the save dialog), so the deepest layer is still
Layer 5 on the production job runner — now with cases that read CONTENT
at an offset, which the earlier cases at startSec 0 / "shorter by the
cut" could not.

- **Video 4o Captions - "Burn into video" button + "Burn captions over
  selected clip range only" checkbox ([T-81]):** end state extended from
  "an MP4 with captions" to "the captions of THE BURNED SPAN, on the clip
  clock". The click stays HL-dialog (`pickBurnInOutput`) plus HL-whisper
  (an SRT needs a transcribe to exist); the end state is proven at
  `runBurnIn` by media.spec.ts, flat-gray source cut 2 -> 5 s: the cue
  inside the range is painted at its shifted output time, the cue before
  it paints nothing where the bug put it, edge-straddling cues keep their
  visible half, a window nobody speaks in yields the clip uncaptioned, and
  the shifted temp SRT is gone after success AND after an ffmpeg failure.
  Pure shifter: src/shared/captions.test.ts. Red-first against the old
  `runBurnIn`; mutation (shifter returns its input) red in both layers.
  The burn's refusal states are covered below the click too: a bad range
  (lone/empty/inverted/NaN/string) is rejected at the `captions:burnIn`
  boundary with a plain message before any work
  (src/main/ipc/captionsBurnIn.test.ts drives the real handler), and the
  shifted temp copy a hard kill could strand is swept at the next launch
  (tempCleanup.test.ts, name-filtered so real transcripts are never touched).
- **Audio - "Re-attach to video" checkbox + Export button ([T-82]):** end
  state extended from "an MP4 with the cleaned sound" to "picture and
  sound cut at the same instants, ending together, with no intermediate
  file left beside it". The Export click stays HL-dialog; its mux-back
  branch is now ONE `audio:mux` call into `runAudioReattach` (the
  renderer no longer names or writes the `.cleaned.wav`), so the whole
  branch below the dialog is exercised by media.spec.ts "audio cuts
  re-attached to video (real ffmpeg, T-82)": stream durations vs source
  minus cut, the frame under a known sound, the sound's burst position,
  frame rate preserved, mux progress moving, the no-cut path
  stream-copied byte for byte, directory contents after success and after
  a failed mux, and the refusal to delete a file the job reads. With the
  checkbox OFF the exported audio file is the deliverable and never goes
  through that function. Red-first against the old behaviour; six
  mutations each red. A secondary (music) track is cut together with the
  voice — one `aselect` on the mix: a burst in the music AFTER the cut
  lands at its shifted output time and all three durations match
  source-minus-cut (media.spec.ts, same block; red-first, and the pre-mix
  cut restored as a mutation -> red).
- **Audio - Cancel button ([T-82], verified not changed):** still kills
  the active ffmpeg child by `jobId` (round-17 units). A cancel now also
  reaches the intermediate WAV's `finally`, which is the same cleanup path
  the failed-mux case covers; a cancel landing in the instant between the
  render and mux passes has no child to kill, as before.


## Dispositions — round 50 (T-83 + T-94: the export grid and the whole-video clip)

No new interactive elements. Both tickets change what an existing
control's end state is allowed to be, and every end state below is
reachable without an OS boundary except the export bytes' save dialog,
which the E2E crosses with the house main-process dialog stub.

- **Video 4d CropOverlay - enable checkbox, aspect presets, drag, resize,
  Reset ([T-83]):** end state extended from "the rect lands in the store
  and the preview redraws" to "every ticked platform exports a centered
  cut OF that rect at its own size, never stretched". Layer 5
  (media.spec.ts "manual crop exported to a mismatched preset (real
  ffmpeg, T-83)") measures a known SQUARE through five real
  `runExportJob` runs — 4:3 -> Reels, 9:16 -> YouTube, 1:1 -> X, an odd
  1919x1079 source, plus the matching-shape control — and asserts it is
  still square, centered and at the hand-derived scale. The same promise
  through the real UI: video-pipelines.spec.ts "a cropped clip exports at
  every ticked platform's own size with square pixels (T-83)" (1:1 crop,
  YouTube + Reels, both files at their preset's size with SAR 1:1).
  Red-first against the old filter: marker 180x426, 568x180, 190x106.
  Mutation (post-crop aspect cut skipped when `cropRect` is set) -> 4
  unit + 4 Layer 5 cases red.
- **Video 4t ExportPanel - platform checkboxes and their SuccessIndicator
  ([T-83]):** end state extended from "the box ticks" to "the card judges
  the frame the export starts from, says WHY, and says it on screen".
  video-pipelines.spec.ts "the grid judges the crop, not the file": on a
  4K 26 s fixture, no crop -> TikTok / Reels "Wrong shape" with the reason
  visible (`getByText`, not `title`); a 9:16 crop drawn through the real
  Crop control -> TikTok and Reels "Great", YouTube / X / Facebook "Wrong
  shape"; unchecking Crop returns the source's verdicts; "Trim" is gone.
  The verdict function itself is `evaluateSuccess`, newly unit-tested in
  presets.test.ts (labels, both-red, minutes wording, every cap is a
  "typical" limit, no reason names a platform, the 9:16-crop matrix).
- **Video 4t ExportPanel + 4p ClipKit - safe-zone modal Cancel / Export
  anyway ([T-83]):** buttons renamed (were "Cancel export" / "Continue
  anyway") with the dialog's title and body rewritten in plain words; same
  two end states as before — declined: no queue, no files, panel
  untouched; accepted: the same batch runs — asserted in the existing
  "safe-zone pre-flight warns before a mixed-aspect batch" and the two
  ClipKit tests, updated to the new copy and the new row format ("<A>
  frame -> cut down for <B>"). New: "with a crop in place the safe-zone
  pre-flight reads the crop" — the same 4:3 clip lists both directions
  uncropped and exactly "TikTok frame -> cut down for YouTube" under a 9:16
  crop (`findSafeZoneIssues` is re-pointed at the clip's effective frame and
  unit-tested in ExportPanel.test.ts for the first time). The modal is not
  one of the Modal-contract tests' named dialogs (Escape / scrim / trap are
  asserted on others); its `<Modal>` wiring is unchanged.
- **Video - OutputPreview platform select ([T-83]):** the canvas now
  draws "your crop, then this platform's shape cut from it" through the
  pure `outputSourceRect` (safeZone.test.ts: with and without a crop, never
  leaves the crop, a crop of the platform's own shape is whole, a corrupt
  rect is no crop). DISPOSITION: the `drawImage` call itself is DOM-bound
  and its pixels under a crop are NOT asserted — the existing video-core
  tests prove the select redraws and that a crop changes the picture; the
  geometry handed to it is the unit-tested part. Candidate follow-up: a
  marker-based canvas read, the preview's version of the Layer 5 case.
- **Video 4f ClipList + 4j HighlightPanel "+ Clip" + 4g ChatHighlightPanel
  "+ clip" ([T-94]):** end state extended from "a clip lands in the list" to
  "the first scanner clip also retires the untouched whole-video clip, in ONE
  undo step, and says so". video-pipelines.spec.ts "the first highlight
  retires the untouched whole-video clip, one undo brings it back, and
  Export writes only what is left (T-94)" drives the VOD path end to end:
  scan the burst fixture, + Clip, the list is exactly [Highlight 1], the
  neutral toast appears once, ONE Ctrl+Z restores "Clip 1" with Undo then
  disabled, Ctrl+Y re-applies both halves, and the export writes exactly the
  excerpt (two files, ~11 s of a 14 s source, none named for Clip 1). Chat
  scanner: "the chat scanner retires it too, a manual + Add clip never does,
  and a clip the user touched is left alone" and "a whole-video clip the
  user has trimmed is theirs". ClipList "+ Add clip" is the negative: a
  manual "Clip 2" of the same whole-video range SURVIVES a scanner add.
  Red-first against the shipped build: `Expected "Clips (1)", Received
  "Clips (2)"`. Mutations: predicate forced false -> unit + both retire
  E2Es red; forced true -> 25 unit cases and the renamed-clip E2E red.
- **Video 4t ExportPanel - Export button ([T-94]):** copy is "Export {n}
  file(s)" (plural-correct through `countOf`, unit-tested in plural.test.ts
  and pinned in interactionWiring.test.ts); the E2E asserts the real
  count at three points (1 file with the whole-video clip, 1 after the
  scan retires it, 2 after a second platform) and that the files on disk
  match it. The pre-existing export tests locate the button by name
  substring ("Export 4") and are green unchanged.
- **Video 4m CompilationPanel - Compile button ([T-94]):** copy is "Compile
  {n} clip(s)" (the panel only renders at 2+ clips). Driven by the
  existing compilation test, updated from the exact name "Compile" to
  "Compile 2 clips"; the header "Compile clips (N)" is unchanged.


## Dispositions — round 51 (T-84: the failure path speaks English)

One new interactive element and a changed END STATE for every control that
can fail or be canceled. The end state used to be "a red toast in ffmpeg's
words"; it is now (a) a plain sentence for a failure, (b) a neutral toast for
a cancel, in kind as well as in words, and (c) a row/banner/screen that says
the same thing after the toast fades. Every `window.api.*` catch in the
renderer now routes through `reportFailure` / `userFacingError`;
`tests/unit/failurePathLanguage.test.ts` parses the renderer and fails on the
old shape, and lists each site that must stay routed.

How the "which kind" question is asserted: `tests/e2e/toastLog.ts` gained
`readToastEntries`, which records whether a toast drew a status icon. A plain
`toast()` draws none; `toast.error` / `toast.success` do. Every cancel E2E
asserts the sentence AND `hasIcon === false` AND that nothing in the log is
in ffmpeg's or the bridge's voice — a cancel raised through `toast.error`
with the right words goes red (mutation below).

- **Video 4t ExportPanel - Cancel / Keep running / Cancel jobs ([T-84]):**
  end state extended from "the batch rejects and rows go red" to "a neutral
  'Export canceled. Files already finished are in your folder.', every row
  that did not finish says **Canceled** (none says Failed), and the label is
  still there after the toaster empties". video-pipelines.spec.ts
  "cancelling a multi-job batch asks first…" (updated). Sentinel plumbing
  below the click: src/main/ffmpeg/cancelSentinel.test.ts, the 'video export'
  rows. Red-first against the old build, quoted: `Received: ["Video loaded",
  "Error invoking remote method 'video:exportBatch': Error: FFmpeg exit null:
  …"]`.
- **Video 4t ExportPanel - Export (a failure) + the queue rows ([T-84]):**
  video-pipelines.spec.ts "a failed export says so in plain words, the row
  keeps saying so after the toast fades, and the next good export is clean":
  the source is removed after import, the REAL job fails, the toast is
  "Export failed. A file imagii needs isn't there. It may have been moved or
  deleted." as an ERROR toast, ffprobe's text is in the console and not on
  screen, the row says **Failed** (one danger bar) and still does once the
  toaster is empty, no file is written, and the next good export carries no
  stale label. The Linux-only watermark test (`drawtext` missing from the
  bundled ffmpeg) now proves the same split: the toast is a plain sentence, the
  console holds `No such filter: 'drawtext'` — still the proof that the
  watermark reached the filter string.
- **Video 4p ClipKit - Cancel / Cancel jobs ([T-84]):** "cancelling a kit
  asks first…" now expects the neutral 'Clip Kit canceled. Files already
  finished are in your folder.' DISPOSITION (unchanged, found): Clip Kit's
  Cancel only reaches the EXPORT phase (`video:cancelAll` kills export jobs);
  a click during the three thumbnail extractions has nothing to kill —
  candidate ticket.
- **Video 4j HighlightPanel - Cancel ([T-84]):** "Cancel kills the scan
  mid-flight…" now expects 'Scan canceled.' (neutral). The old behaviour
  guessed a cancel from ANY SIGTERM/SIGKILL; an outside kill is now a failure
  (cancelSentinel.test.ts, "a kill nobody asked for").
- **Video 4k ReframePanel / 4l GifPanel / 4m CompilationPanel - Cancel
  ([T-84]):** NEW E2E "cancelling a reframe, a GIF and a compilation…" on the
  20-minute source: each panel's own neutral sentence ('Reframe canceled.',
  'GIF canceled.', 'Compilation canceled.'), the button returns, no compilation
  file is left. Failure: "a vanished source fails Reframe, GIF, Compile and
  PiP in each panel's own plain words" — four catch sites, four error toasts
  that lead with their own sentence and end in the one cause, raw errors in the
  console, every panel freed.
- **Video 4n PipPanel - Cancel ([T-84]):** the existing cancel test expects
  'Picture-in-picture canceled.' (neutral); its failure is in the four-panel
  test above.
- **Video 4o CaptionsPanel - Transcribe / Burn into video / burn-in Cancel /
  model download + its cancel button ([T-84]):** DISPOSITION unchanged
  (HL-whisper, HL-network: whisper is not installed in any test environment
  and the model is a 141 MB download). Deepest layer covered, and newly so:
  the runners' own cancel — cancelSentinel.test.ts drives `runTranscribe`,
  `runBurnIn` (both cancel entry points, both exit shapes, the control) and
  `installWhisperModel` (a cancel resolves `{ ok: false, reason:
  CANCELLED_MESSAGE }`; a network error stays a failure) — and the four
  catch/result sites in the panel are pinned routed by the structural test.
- **Audio - Export (success path unchanged) / failure / Cancel ([T-84]):**
  UPGRADED from HL-dialog to E2E: audio.spec.ts stubs the save dialog in the
  main process (the OS chooser itself stays HL, as in video-pipelines) and
  drives the REAL job — a render whose folder does not exist fails with the
  plain sentence and frees the button; Cancel on an hour-long two-pass
  loudness render is ONE neutral 'Audio export canceled.' (the old build raised
  a neutral line from the Cancel handler AND the killed ffmpeg's message in
  red), the button frees, and nothing is written. Behavior change: the Cancel
  handler no longer flips `running` itself — it follows the export call's
  settling, so a Cancel that reaches no child (between passes) cannot re-enable
  Export over a render that is still going.
- **Home - Open project ([T-84]):** end state extended from "toast" to "the
  studios the file can still open ARE open, and ONE message names the file
  that is gone". video-pipelines.spec.ts "Open project with a moved file…"
  (project file + main-process open-dialog stub): canvas, audio and an EMPTY
  video studio; the message exactly; no 'Project loaded' beside it; the
  complete project still says 'Project loaded'. Unit:
  ProjectIO.test.ts — a moved video, a moved audio file, both, none, and a
  place pointing into the empty studio; `describeUnavailableSources`. Red-first:
  `Error: ffprobe exit 1: /home/user/Videos/stream.mp4: No such file or
  directory` (today's abort). Mutation: `loadReporting` rethrowing -> 4 unit
  red, and the E2E red.
- **Home - Save project ([T-84]):** HL-dialog, unchanged; the catch is routed
  (structural test) — a save failure reads "Couldn't save the project." plus a
  cause when one is known.
- **AutosaveRestore - Restore ([T-84]):** same rule as Open project —
  home-chrome.spec.ts "Restore with a moved video opens the rest and names the
  file": the message, no 'Restored from autosave', the canvas layer back, the
  video studio empty.
- **AutosaveRestore - corrupt-autosave banner, Clear, Dismiss ([T-84]):**
  copy rewritten ("imagii found an autosave from a moment ago, but it's damaged
  and can't be restored. Clear it to get rid of it."); the validator's reason
  moved to the console. The two T-33/T-57 E2Es assert the new sentence, that
  'invalid JSON' and 'validation' are NOT on screen, and (after a reload) that
  the reason IS in the console. The structural pins in
  autosaveCorruptInfo.test.ts and interactionWiring.test.ts moved with the
  words in the same change; the branch still gates on `exists` alone.
- **ErrorBoundary - Details disclosure (NEW) / Reload to Home ([T-84]):** the
  screen says "Something went wrong in this studio" and that the work is safe
  and where it is; the thrown message and React's stack are behind a collapsed
  Details. home-chrome.spec.ts (T-35 test, updated): the heading and sentence,
  that the VISIBLE text has no 'render error' or 'report', Details collapsed
  then expanded to the message and a multi-frame stack, the raw-hex styling
  pins unchanged, Reload to Home still recovers.
- **References - Search (button, Enter, in-flight, error card) ([T-84]):** the
  notice is one sentence for both hops and every transport ("Couldn't reach
  DuckDuckGo. Check your internet connection and try again. Your saved boards
  still work offline."); the proxy-hermetic E2E asserts it verbatim on the first
  failure and on the re-run, and that no `net::`, 'DuckDuckGo search failed' or
  'provider' appears. Main's transport detail is in the log
  (duckduckgo.test.ts / search.test.ts assert the `console.error`). The
  rejected-search card (referencesStore) is unit-tested.
- **Video 4a Importer / Audio importer - drop, Choose file ([T-84]):** the
  refusal sentences are exact now, with no IPC preamble (export.spec.ts and
  audio.spec.ts compare the toast entry whole, not as a substring); every
  `describeImportError` branch is unit-tested for both kinds, and an mp3 never
  reads video wording.
- **Record - Start recording failure ([T-84]):** "Start with mic enabled and
  no microphone refuses…" now asserts the plain sentence ("Couldn't start
  recording. That device wasn't found. Check it's plugged in, then try
  again.") and that the browser's 'Requested device not found' is not on
  screen; the webcam fallback toast is "No camera found. Recording screen
  only." (T-42's test updated). DISPOSITION: "Edit in Video Studio" failing
  needs a saved take whose file then vanishes — its catch is the same helper
  call, pinned by the structural test.
- **Stream Graphics - Export / Import / Thumbnail variants; References - Add
  to canvas ([T-84]):** DISPOSITION: the failure branches need a canvas stage
  or an image decoder that fails on cue; their happy paths are unchanged and
  already driven. Each catch is routed through the helper (structural test)
  and the helper is unit-tested on every shape those errors take.


## Dispositions — round 52 (T-85 + T-86: truth in copy, and tours that wait for something to point at)

Two NEW interactive elements (the Clip Kit long-clip confirm's Cancel and
Export anyway) and a changed END STATE for the Clip Kit button, the tutorial's
Skip / Esc, and the first-visit tour of every studio. The rest is copy: no
control changed what it does, so what is asserted is the words on screen and
that the old ones are gone.

- **Video 4p ClipKit - the button ([T-85], end state changed twice):**
  (1) it no longer raises the safe-zone modal — "all five platforms" IS the
  answer to that question, and each platform's centered cut is made on purpose
  (T-83). video-pipelines.spec.ts "one click produces the whole kit…" asserts
  `getByRole('dialog')` has count 0 straight after the click and that the run
  starts without an answer; "cancelling a kit asks first…" no longer has a
  safe-zone decline, and uses a dismissed folder chooser instead (a kit with no
  folder starts nothing, writes nothing, toasts nothing). The manual Export
  path keeps its pre-flight exactly (the T-83 safe-zone tests are untouched).
  Red-first: the old kit raised the modal on every run — the cancel test failed
  with `getByRole('dialog')  Expected: 0  Received: 1`, and the whole-kit test
  failed against the same build.
  (2) it stamps the SAVED watermark (`streamerHandle` + `watermarkPosition`,
  read where the Export panel reads them) on all five platform files. E2E "the
  kit stamps the SAVED watermark on every platform file (T-85)": linux — the
  kit fails in the plain sentence 'Clip Kit failed.', the raw
  `No such filter: 'drawtext'` is in the console and not on screen, no .mp4 is
  written, the saved handle and corner are not rewritten; win32 — five files.
  Deepest layers beneath it: Layer 5 `media.spec.ts` inside the T-51 block
  (the real `runExportJob` driven by the job `buildKitQueue` builds — a win32
  pixel case and a linux pin whose two jobs differ in exactly one field),
  `tests/unit/clipKitWatermark.test.ts` (all five jobs through main's real
  filter graph), `clipKit.test.ts`, `watermark.test.ts`.
  DISPOSITION (OS boundary, not a gap): the win32 pixel case cannot execute on
  the linux runner that builds this repo — the bundled linux ffmpeg has no
  `drawtext`. It is gated exactly like the T-51 cases and runs where the
  product ships (the windows-latest release run); the linux pin beside it fails
  the day drawtext appears, which is what forces the gate to be lifted.
- **Video 4p ClipKit - long-clip confirm: Cancel / Export anyway (NEW,
  [T-85]):** E2E "a clip over a platform's typical limit asks once…" on the
  20-minute source — heading 'This clip is long for some platforms', "This
  clip is 20:0x.", exactly ONE row (Reels — the typical 3-minute limit), no word
  that an upload would be refused; **Cancel** starts nothing, writes nothing and
  never asks for the output folder; **Export anyway** runs the kit with no
  second question (no safe-zone modal follows it) and the run is then cancelled
  through the existing Cancel / Cancel jobs. A clip inside every limit gets no
  question at all (the first kit test). The platform-selection rule is pure and
  unit-tested (`platformsOverLimit`: exactly-at-the-cap is not over, one second
  over names Reels alone, an hour-plus adds TikTok, a vertical source lists
  Reels once, the same caps as the grid's "Too long"). The modal's Escape and
  scrim behaviours are the shared Modal contract (home-chrome.spec.ts), not
  re-asserted per dialog.
- **Video 4t ExportPanel - Watermark field + corner select ([T-85]):**
  unchanged end state, but the spec is now built by the shared
  `buildWatermark` (Export and the kit cannot stamp different looks). The
  T-49 E2E ("the watermark reaches the filter graph, and both halves of it
  survive a relaunch") is green unchanged; interactionWiring.test.ts's pin on
  the handle-and-corner persistence block is green unchanged.
  FOUND, NOT FIXED (candidate ticket): a handle TYPED in the Export panel but
  not yet exported is not "saved", so Clip Kit does not stamp it — the kit uses
  what the last export wrote. The tutorial and USER_GUIDE say so ("After you
  have exported with one, Clip Kit stamps it too"). Saving on blur would close
  it; it was not in the ruling.
- **Video 4k ReframePanel - position buttons ([T-85]):** three buttons
  (Left / Center / Right) where there were four; the fourth, "Auto (centered)",
  was Center under another name. video-pipelines.spec.ts "reframe: the three
  positions are real state…" cycles all three (exactly one active at a time),
  asserts the title 'Reframe to 9:16 (center crop)' and the sentence that it
  does not track faces or action, and that neither 'Auto (centered)' nor
  'Auto-reframe' is on the panel. The `'smart'` position is deleted from the
  renderer type, `shared/api.ts`, main's `ReframePosition` and the IPC
  validator. NOTHING PERSISTS a reframe position (panel-local state, never in a
  project or an autosave), so there is no stored value to migrate — verified by
  grep, not assumed. Layer 5 "left and right positions keep different parts of
  the frame" is unchanged and green.
- **References - Reference Search, the SafeSearch line ([T-85]):** copy only.
  references.spec.ts "the three tabs swap panels…" asserts the exact sentence
  (DuckDuckGo does the filtering; imagii does not scan images itself; search is
  the one feature that goes online) and that "screened locally" is gone.
- **Home - Record NavCard, footer; Welcome - "Let's go" screen ([T-85]):**
  copy only. home-chrome.spec.ts "Welcome \"Let's go\"…" asserts the Welcome
  clause naming the two online exceptions, then on Home the Record card's exact
  sentence (no "one-stop", no "alternative to OBS") and the footer's clause.
- **Record - header ([T-85]):** record.spec.ts asserts the new header ("Capture
  a screen or window, with optional webcam and mic — saved locally as MP4 (or
  WebM)."). DISPOSITION: the behaviour behind it — no game or desktop audio,
  webcam-only impossible, Esc-to-stop only with focus — is T-88's, deliberately
  untouched; RecordStudio's device logic is unchanged.
- **HotkeyOverlay - the Home "Save project" row ([T-85]):** copy only.
  home-chrome.spec.ts "HotkeyOverlay: ? opens the route table…" asserts the new
  description and that "Save full app state" is gone; hotkeyTable.test.ts
  classifies the row by its key and is green unchanged.
- **Tutorial - Skip button, Esc, Done ([T-86], end state changed):** all three
  are one act now and all three PERSIST the first-visit flag. home-chrome.spec.ts
  "Skip persists…" and "Escape persists…" (one test each): import a video, the
  tour opens, close it, poll config.json until `tutorialSeen.video === true`
  (red-first: `Expected: true  Received: undefined` — the old Skip never wrote
  it), leave for Home and come back (no tour), then relaunch on the same
  userData and import again (no tour). The old test "Skip and Escape close it
  WITHOUT persisting" asserted the bug and was deleted.
- **Tutorial - the first-visit tour of every studio ([T-86], end state
  changed):** it waits for something to point at, and shows only steps whose
  target is on the page. "an empty video studio gets no tour; the first import
  opens it…": two seconds on the empty studio with no dialog and the flag
  untouched (red-first: `getByRole('dialog')  Expected: 0  Received: 1`), the
  drop opens it, and walking it visits exactly the steps whose target is on
  screen — each targeted step draws its cutout, the importer's step is absent
  (the importer is gone), the tour is shorter than its definition. "Audio Studio
  and Stream Graphics hold their tours until there is content; References has
  one from the first visit" does the same for the other three studios (a dropped
  wav; a clicked template). Unit: `useTutorial.test.ts` (the rule as pure
  functions against a fake page), `tutorialCopy.test.ts` and
  `tutorialTargets.test.ts` (every step still resolves on its route).
- **Tutorial - TutorialButton '?' ([T-86]):** unchanged control; on an empty
  studio it opens the three-step tour (welcome, importer, sign-off) rather than
  the full one — the T-34 clamp test, the T-64 Tab-trap/focus-restore and
  scroll-once tests and the T-73 stacked-Escape test now start it from this
  button, and are otherwise unchanged in what they assert. Nothing in the
  coachmark chrome (Next, Back, scrim advance, arrows, Enter, the claim stack)
  changed: the run-through test is the same assertions over a loaded studio
  (11 steps, not 12 — the importer's step drops out).
- **Tutorial copy ([T-86]):** every control a step names in 'single quotes' is
  looked up in the studio's own source (the tutorial files themselves excluded),
  and the words that were wrong or were jargon are banned. DISPOSITION: that
  proves the NAME exists on the route, not that the control is on screen at that
  moment — the E2E walk proves the cutouts, and only for the fixtures it loads.

## Dispositions — round 53 (T-87 + T-93: the title starters, and the guide that has to match them)

One interactive element changed its LABEL and its generated output; no control
changed what it does. The button that was "Suggest 4 titles" is "Title starters"
and every starter it writes is grammatical. T-93 is copy and a release body
only: no element, no handler, no trigger changed, so it has no row here.

- **Video 4r PostChecklist - Title starters ([T-87], label and output changed):**
  the button writes four starters from the verb table and the subject list, each
  with its own copy button, and copy writes that starter to the REAL system
  clipboard. E2E (`video-pipelines.spec.ts`, "title ideas and hashtag packs reach
  the real clipboard"): clicks 'Title starters' by its new name, expects four rows,
  copies the first, and reads it back from the MAIN process's clipboard
  (`expect.poll(systemClipboard)` toBe the row's text). DISPOSITION: the OUTPUT is
  not an E2E question (Math.random picks the starter); every generatable starter is
  proven by `PostChecklist.test.ts`, which generates the full cross-product (8 patterns x
  6 verbs x 4 subjects = 192 starters) and asserts no doubled suffix, no
  'toing', no doubled or mismatched article, no placeholder, no exclamation mark,
  and no pattern names a game. The hashtag select, the platform toggles, the log and the
  diary are unchanged and keep their rows above.

## Dispositions — round 54 (T-88 + T-89: Record's recovery and save copy; the captions panel's setup, size and progress)

Two tickets, both bug clusters whose root is one thing: a string, or a number, in the product that nothing held to the code. No new control was added; nine existing ones changed what they do or say.

**Boundaries these rows lean on** (unchanged, restated because they decide what E2E can reach):
HL-dialog — the OS save chooser is never opened; main's `showSaveDialog` is stubbed in the MAIN process, and (new in T-88) the stub records the OPTIONS it was opened with and can hold the "dialog" open, so the saving card and the dialog's title are assertable.
HL-device — a container has no microphone or camera; `getUserMedia` for each rejects for real, and a stub that makes ONE kind appear (installed in the page, exactly the T-42 pattern) is the deepest reach for the with-a-device half. Real hardware and the Windows privacy toggle itself are OS boundaries.
HL-whisper — the whisper binary is not installed in any test environment, so transcription never runs; the panel's progress row IS reachable, because the panel only knows those events as messages on the real `captions:progress` channel and main can send them.

### T-88

- **Record - Refresh sources ([T-88], end state changed):** it re-lists screens and windows AND re-scans the microphones and cameras (the hints under an empty list send people to it; it used to touch only the screens). record.spec.ts "Refresh sources re-scans the microphone and camera, not just the screens": a spy in the page counts the scan — on arrival one enumeration and two `getUserMedia` probes (`{audio:true}` and `{video:true}`, never one call for both); after the click exactly one more enumeration and the same two probes; then a camera is "plugged in" (stub) and the click lists both cameras by name while the missing mic still warns, then "unplugged" and the click takes the stale list away. Red-first: against the old build the arrival scan never enumerates at all (`Expected: 1 / Received: 0`); mutation (`refreshAll` re-lists screens only) -> `Expected: 2 / Received: 1` at the click. Unit: devices.test.ts `scanDevices` against a fake `mediaDevices` that rejects a missing kind the way the real one does.
- **Record - Microphone and Webcam selects / the two "No ... found" hints ([T-88], behaviour and copy changed):** one missing device no longer blanks the other. record.spec.ts "a microphone and NO camera: the mic is listed and only the camera warns" (stub: a mic exists, the real camera probe rejects) and the T-42 "with a camera attached" test, which now also asserts the mic warning is visible beside the camera list. The hints read "No microphone found. Plug one in, or allow microphone access in Windows privacy settings, then click Refresh sources." and the camera twin, asserted exactly. Unit: `noDeviceHint`, `deviceListsFrom` (a kind whose probe failed is empty even when the enumeration names it — the privacy-blocked case), `reconcileDeviceId` (a pick for an unplugged device falls back to the first). Red-first: 6 of 18 devices.test.ts cases fail against the combined `{audio, video}` probe (`expected [] to deeply equal [ { deviceId: 'mic-1', ... } ]`); mutation (probes recombined) -> the same 6, byte-identical restore. DISPOSITION: a real denial in Windows Settings > Privacy is an OS boundary; a denied probe and an absent device are the same rejection to the app, and that path is the one driven.
- **Record - post-Stop "Finishing up" card ([T-88], copy and structure changed):** the status line is per state — "Finishing up — converting to MP4…" with a progress bar only when Convert to MP4 is on, "Finishing up — saving to disk…" with no bar otherwise ("converting and writing to disk…" is gone from every state). record.spec.ts "a WebM take: the card says "saving"..." holds the stubbed dialog open for 6 s and reads the card (no "convert" anywhere on the page, no bar, Discard disabled, the one-line reason on screen); the MP4 tests assert the converting line and an enabled Discard. Unit: saveCard.test.ts (the per-state copy; Discard offered in exactly one state). Red-first against the old build: `locator('div.card').filter({ hasText: 'Finishing up' }).getByText('Finishing up — saving to disk…')` not found.
- **Record - Discard recording ([T-88], end state changed):** live only while a convert is running (the one thing it can stop); disabled, with the reason beside it, for a plain WebM copy, where it used to call a cancel with nothing behind it; "Discarding the recording…" and disabled between the click and the convert's rejection, and back to enabled if the click found nothing to kill. The calm end state is unchanged and still driven: record.spec.ts '"Discard recording" kills the running convert, says so calmly...' (trash-icon neutral toast, no file, no recent). New: "a save that comes back as the cancel sentinel is a discard, not "Save failed"" replaces `recording:finalize` IN MAIN with a handler that rejects with the shared sentinel message and lets the renderer's real catch decide — a neutral "Recording discarded." (trash icon), no "imagii:cancelled" or "Save failed", nothing stranded in userData/recordings. Red-first: the old catch toasted the sentinel in red. NOTE (deviation, reasoned): main already answers a killed convert with `null` (T-44) and the sentinel is the same fact in rejection form; the catch now treats both as a discard, so the toast cannot read as an error whichever shape arrives. DISPOSITION: a click while the native save dialog is open is unreachable (the dialog is modal); the "Discarding..." state lasts milliseconds and is covered at the unit layer (`saveCard(true, true)`).
- **Record - native save dialog ([T-88], title changed):** "Save recording (Cancel discards it)". HL-dialog for the chrome itself. Deepest layers reached: recordingCancel.test.ts drives the real `recording:finalize` handler and asserts the title the dialog is opened with (MP4 and WebM), and that Cancel then resolves `null` and reaps the take (the claim in the title is true); record.spec.ts asserts the same title from the stub's recorded options in the WebM test and in "cancelling the save dialog discards the take". Mutation (title reverted) -> 2 named reds, byte-identical restore.

### T-89

- **Captions - setup card ([T-89], copy and path changed):** names `whisper-cli.exe`, says in one line what is manual and what is automatic and that the download goes online, once; "save it exactly here" frames the resources path (kept visible). video-pipelines.spec.ts "the not-ready branch names what is missing..." asserts the exact line, that every `<code>` reads `whisper-cli.exe`, that `whisper.exe` appears nowhere, and the first path ends `whisper-cli.exe`. Main accepts BOTH names: paths.test.ts (new) — either alone resolves, both prefers `whisper-cli.exe`, neither reports the preferred name as the missing path. Red-first: `Expected pattern: /whisper-cli\.exe$/ / Received: ".../resources/bin/whisper.exe"`. DISPOSITION: placing the binary and the 141 MB download are HL-whisper / HL-network; the "Download model" button is still not clicked.
- **Captions - Size slider (was "Font px") ([T-89], label, readout and accessible name changed):** stored semantics unchanged. video-pipelines.spec.ts "with an SRT restored from a project file..." asserts the label "Size", that "Font px" is gone, the readout for the default (120), three presets (210, 105) and a dragged value (72 -> 270), and the slider's `aria-valuetext`. The accessible name moved from "Caption font size in pixels" to "Caption size" (it claimed pixels). Unit: captions.test.ts `effectiveCaptionPx` / `captionSizeReadout`, with the expected values worked by hand from 1080/288 and the two measurements the T-11 entry recorded from real renders; mutation (derivation returns the raw value) -> 5 named reds, byte-identical restore.
- **Captions - progress row ([T-89], labels and bar changed):** each phase reads in plain words ("Extracting audio…", "Transcribing…", "Building captions…", "Burning in…", "Done"); a phase with no `percent` is an indeterminate bar (`role="progressbar"`, no `aria-valuenow`, the `.progress-indeterminate` segment, no percentage text). video-pipelines.spec.ts "progress reads in plain words..." sends the events from MAIN on the real channel and asserts all five phases, that six transcribing events in a row never put a number on the bar, that burn-in keeps its real 40% with its Cancel button, and that the upper-cased ids are gone. Main: captionsProgress.test.ts drives the real `runTranscribe` with a fake child — no event but `done` carries `percent`, across 60 engine lines. Red-first: 6 of 7 fail against the old whisperManager (the `Math.random` jitter; no `captioned`). DISPOSITION: the engine's own output is HL-whisper; the fake child is the deepest layer that produces transcribing events. FOUND, NOT FIXED: the MP4 convert's percentage is still a position estimated from encode time; it moves monotonically, so it was left. (Burn-in's percentage is a measurement since T-107: output time over the probed duration, or an indeterminate bar when the probe fails.) The row is also not cleared after a cancelled or failed burn-in (it keeps "Burning in… N%" and a Cancel button that reaches nothing).
- **Captions - Burn into video ([T-89], end state changed; was DISPOSITIONED as not clicked):** UPGRADED to E2E — burn-in is ffmpeg only, so it runs for real. video-pipelines.spec.ts "a ranged burn with no cue in its range says so; with a cue it says "burned in"": a project supplies an SRT and two clips, the save chooser is stubbed in main; the clip with no cue in range writes a ~1 s file and toasts "No captions in this range — exported without captions." with its own warning icon and never "Captions burned in"; selecting the clip that holds the cue and pressing the same button toasts "Captions burned in". Layer 5 (`npm run test:media`, "caption burn-in") asserts the `captioned` flag beside the luma reads it must agree with (true on the two painted cases, false on the cue-less window). Red-first: `Received: ["Captions burned in"]`. The IPC handler passes the flag through (captionsBurnIn.test.ts).
- **Captions - Transcribe / model download toasts ([T-89], copy changed):** "Captions ready (N lines)" via the shared plural helper; "Caption model downloaded". HL-whisper / HL-network for the click paths; `captionsReadyMessage` and `burnInDoneMessage` are unit-tested and the strings are pinned in truthInCopy.test.ts.
- **Captions - the two explanatory lines ([T-89], copy added):** "Captions are English only." and "Captions burn into the original video, not the platform exports." are always on the panel (before setup, before and after a transcription). Asserted in both captions E2E tests; the old "the model file you choose determines languages" is asserted gone.
- **References - Reference Search note ([T-89], re-ruled):** "Reference Search goes online; your saved boards stay on your computer." — the old "the one feature that goes online" was false (the caption-model download is online too). references.spec.ts asserts the new sentence and that the old phrase is gone; truthInCopy.test.ts pins both and scans all source; the same false claim in the References tour step (aiTutorial) was corrected too (tutorialCopy.test.ts green).

## Dispositions — round 55 (T-90 + T-91: Audio Studio's words and presets; Stream Graphics' saves, hints and claims)

Two tickets, one root again: a sentence (a summary, a toast, a card, a label) that nothing held to the code under it. One new control (the power-line frequency select) and a dozen existing ones that changed what they do or say; the standing bar is met for every one of them below at the deepest layer reachable.

**Boundaries these rows lean on:**
HL-dialog — the OS Save chooser and folder picker are never opened; `dialog.showSaveDialog` / `showOpenDialog` are replaced IN MAIN (the record.spec pattern). New this round: the stub is steerable (`answerDialogs`: save, cancel, or "a folder that is gone") and records every call's options, so a canceled dialog and a failed write are states the suite can reach. What is NOT reached: the chrome of the real Windows dialog, including its "Save here" button label. Everything after the dialog — the IPC, the validation, the bytes on disk — is real.
HL-ffmpeg-encode — `npm run test:media` (Layer 5) is where the chain's bytes are judged; E2E asserts what the user sees and the file that lands.

### T-90

- **Audio - Fix Wizard - Start over ([T-90], end state changed):** restarts at question one with the dialog open (it closed it). audio.spec.ts "Fix Wizard…": after a full run, Start over leaves one dialog on "Quick fix · 1 of 3" with nothing answered; a different run from there gives a different summary ("Quieter background: off", not the first run's "on (aggressive)"); Close still closes and leaves a fresh wizard behind. Unit: `interactionWiring` pins `onClick={restart}` and that `restart()` never calls `onClose`. Red-first: against the HEAD build the Start over assertion fails `Expected: 1 / Received: 0` (the dialog was gone).
- **Audio - Fix Wizard - summary list and Apply ([T-90], copy and source changed):** the list renders from the exact patch Apply sets ("imagii will set:", "Quieter background: on (aggressive)", "Low rumble removal: on", "Hum removal: on", "Softer harsh 's' sounds: on", "Compressor: voice", "Even volume: on (target −16)"). audio.spec.ts asserts every line for three runs and, for the case the old list got wrong (a quiet room, talking), that the card says rumble ON / hum OFF and the Cleanup panel then shows exactly that. Unit: `fixWizard.test.ts` runs all 18 answer combinations; `interactionWiring` pins one `fixPatch(` call and no answer read in the component.
- **Audio - Cleanup - Quieter background (strength) buttons, Remove low rumble, Hum removal, Softer harsh 's' sounds ([T-90], labels changed):** the five strength buttons and the three boxes keep their end states (audio.spec.ts "every Cleanup control writes through to the chain" drives each by its new accessible name). `audioStudioCopy.test.ts` keeps the engineer's words out of everything shown.
- **Audio - Cleanup - Power-line frequency select ([T-90], NEW):** shown only while hum removal is ticked; 60 Hz (US, Canada) by default, 50 Hz (most other regions); the box relabels ("Hum removal (50 Hz mains)"). audio.spec.ts: absent until the box is ticked, both options listed, selecting 50 and back to 60 relabels the box, unticking hides it again; and the presets test saves a preset with 50 selected and reads `humHz: 50` off the file on disk. Layer 5 (`npm run test:media`, "hum removal notches the mains the user chose") is the end state: a pure tone at each of 50/60/100/120/1000 Hz exported through each setting — the notched tones drop 20+ dB, the others under 1.5 dB; red-first it failed `50 Hz setting should remove the 50 Hz tone (dropped 0.1 dB)` against the fixed-60 chain.
- **Audio - Levels - Even volume checkbox, loudness number, Platform select ([T-90], labels and table changed):** the YouTube/Spotify and TikTok/Reels rows are ONE row; choosing it leaves it chosen. audio.spec.ts "every Levels control writes through to the chain": the four options listed by their new labels, selecting the −14 row by label leaves `streaming` selected (the old test pinned the snap-back and was replaced), the explanation is the creator sentence and not the developer note. Unit: `LevelsPanel.test.ts` round-trips every row.
- **Audio - Cleanup presets - Save current / name input + Enter / Apply / remove ([T-90], scope and failure handling changed):** a preset is cleanup settings only. audio.spec.ts: save with a cut and a music bed on screen (the file has neither), apply (this recording's own cut and bed are untouched, 50 Hz and the loudness target arrive); an old-shape file on disk applies its cleanup and not its cut or music; ENOSPC from main's handler gives "Couldn't save that preset. Your disk is full. Free up some space and try again." (name kept in the box, no "Saved") and the delete twin. The panel's hint line is always visible and asserted. Unit: `presets.test.ts`, `PresetPanel.test.ts`, `audioPreset.test.ts`. Mutation (save stops stripping) -> a named red, byte-identical restore.
- **Audio - Waveform drag, cut chips ([T-90], copy changed):** the empty-state line says the part comes out when you export and the mark puts it back; the chips are labelled "Removed when you export:" and their title is "Click to put this part back". audio.spec.ts "waveform drag makes cut regions…" asserts the hint, the label and the title.
- **Audio - Second track - Match loudness / Duck under your voice / duck sliders ([T-90], labels and hints changed):** end states unchanged and still driven (audio.spec.ts "a second track can be added in every role…" by the new names).
- **Audio - Export - format select, Export, Show, Re-attach to video ([T-90], behavior and copy changed):** AAC reads "AAC (.m4a)" and the save dialog is opened for `.m4a` (suggested name `…-cleaned.m4a`, filter `m4a`). audio.spec.ts "the AAC option asks for, and writes, a real .m4a": the dialog's recorded options and a file whose first bytes are `ftypM4A ` and whose ffprobe container is m4a. Re-attach: audio.spec.ts "Re-attach to video exports a video with the cleaned sound…" drops a video, makes a cut, sees the re-encode note, exports through a stubbed `.mp4` dialog and probes the result (h264 + aac, shorter by the cut). FOUND AND FIXED on the way: `audio:suggestOutputName` and `audio:pickOutputFile` rejected `mp4`, so every export of audio taken from a video threw before its dialog (`audioSaveFormat.test.ts` drives the real handlers; 2 of its 4 HEAD failures are this). The progress row names its phase in words (the E2E reads "Attaching to video…"; `audio.test.ts` pins the three labels). DISPOSITION: the native dialog chrome is HL-dialog; the bytes are Layer 5 ("AAC exports as a real .m4a container…", which also shows the same encode named `.aac` has no container at all).

### T-91

- **Image - Export button, single file ([T-91], end state changed):** Export opens the native Save dialog through main and the toast follows the write. image.spec.ts "a canceled Save dialog writes nothing and says nothing…": canceled -> the dialog was asked once, the button comes back, the toast log is EMPTY and nothing is on disk; saved -> "PNG saved" is raised and the file already exists. "a save that fails says so…": a folder that is gone gives "Export failed. A file imagii needs isn't there…" and never "saved". The "PNG and JPG export real bytes…" test also asserts the dialog's suggested name and filter for PNG and JPEG. Red-first against the HEAD build (cancel the download in `will-download`): `TOASTS=["PNG saved"] COMPLETED=[]`. Unit: `image.test.ts` (the real handler, dialogs stubbed), `imageSave.test.ts` (magic bytes, size, names), `interactionWiring` (no hidden download link; a success toast only after the `null` check).
- **Image - Export - emote pack ([T-91], end state changed):** ONE folder picker for the three files. image.spec.ts "emote pack…": canceled picker -> nothing written, no toast; saved -> exactly two `showOpenDialog` calls over the test (the cancel and the save) and zero `showSaveDialog`, three files of 28/56/112 px keyed by name (a folder has no order), the toast after.
- **Image - Export - Scale select, Output readout, size note ([T-91], end state changed / NEW):** the readout (`Output: 1280x720`, `Output: 2560x1440` at 2×, `Output: 640x360` at 0.5×) is read before every export and the file's PNG header then matches it; at 2× on a 16:9 opaque document the soft note "Bigger than YouTube's thumbnail size (1280x720)." appears and is gone at 1× and 0.5×; a transparent 1920×1080 overlay gets no note; for the emote pack Scale is disabled and the readout names the trio. Unit: `ExportDialog.test.ts` `outputPixels` (floors like Konva's canvas) and `thumbnailSizeNote` tables.
- **Image - Variants - Save (per tile) and Save all (3 + original) ([T-91], end state and copy changed):** image.spec.ts "variants…": a canceled per-tile Save writes nothing and says nothing; saved writes the 1280×720 warm tile; "Save all (3 + original)" canceled -> no files and no toast, then saved -> ONE more folder dialog titled "Choose a folder for the thumbnail variants", four files, and "Saved 4 thumbnails" (the old "Saving 4 variants…" is asserted gone). Generate/Regenerate and the reopen behavior are unchanged and still driven.
- **Image - Layers panel - "hint — won't export" / "reference — won't export" tag ([T-91], NEW, not interactive):** text on the row, not only colour. image.spec.ts asserts the tag on the face guide, its label, the facecam hole, its hint and both placeholders — and its absence on the title, the accent bar and the lower-third plate.
- **Image - Export - hint layers ([T-91], end state changed):** image.spec.ts "the face guide shows on the canvas… and is not in the exported pixels": the guide is on the canvas (the stage still draws it), the probe pixel in the exported file is the plain background (red-first: `{r:76,g:26,b:24}` against `{36,22,20}` on the HEAD build), a positive control (the accent bar's red) is in the same file, and every hint node is visible again afterwards. "an overlay exports transparent where the facecam hole was": alpha 0 in the hole, the lower-third plate still there. "typing your own words over a placeholder makes them part of the export": the tag goes and the export bytes change. Unit: `ExportDialog.test.ts` (hidden at capture, prior flags restored, restored on a throw), `canvasStore.test.ts`, `templateTruth.test.ts` (every guide and placeholder in every template and asset is a hint, nothing else is). Mutation (strip made pass-through) -> 3 unit + 2 E2E reds; (retyping stops clearing the flag) -> 3 unit + 1 E2E red; both byte-identical on restore.
- **References - Mood Boards - → Canvas ([T-91], end state and copy changed):** the picture arrives as a hint: toast "Added to canvas as a reference — it won't be in your export", the row carries "reference — won't export", and an export has plain white under the faded picture (references.spec.ts "a saved item goes to the canvas as a 40% overlay…", which now exports through the stubbed dialog). The panel's note says exports leave it out.
- **Image - Templates dialog / empty-state cards, References - Asset Library cards ([T-91], copy changed):** no control changed. Every card's size and destination claim is held to its own data by `templateTruth.test.ts` (21 cards): the Twitch banner is the 1200×480 PROFILE banner, the 4K thumbnail is not for Shorts, the lower-third says "for OBS or your editor", and the Square clip card's well is a true 9:16 (its geometry changed with it). The existing card-text assertions in image.spec.ts and references.spec.ts read descriptions from the same modules and moved with them.
- **DISPOSITIONS, restated:** the real OS Save and folder dialogs (their chrome, their "Save here" label) are HL-dialog; the choice between "a few Save dialogs" and one folder picker for a set is a product call made by the tiebreaker (one question for one action) and asserted by dialog counts. FOUND, NOT FIXED: no control to keep a hint layer in the export (see LESSONS); other sample copy ("YOUR TITLE HERE", "Your Name") still exports by ruling; projects saved before this round keep their mood-board references as ordinary layers.

## Dispositions — round 56 (T-92: one name per concept, plurals, jargon, toast mechanics)

A sweep, not a feature: no new studio and no new control, but about thirty existing controls changed their label, their verb or their toast, one restructured (the export grid's tile), two were removed as duplicates, and one gained a confirm. Each is below with the test that drives it; the standing bar is met at the deepest layer reachable. **No ffmpeg surface changed** (no filter, argument or chain), so Layer 5 was not part of this round.

**Boundaries these rows lean on:**
HL-shell — "Show in folder" ends in Electron's `shell.showItemInFolder`, which opens Explorer; under xvfb nothing is there to assert. The deepest covered layer is the shell call itself: `tests/e2e/shellReveal.ts` (now shared with record.spec.ts) replaces `showItemInFolder` in main and records its argument, so the click is driven end to end and asserted to deliver exactly the path the job wrote. `savedToast.test.tsx` pins the same contract at the unit layer.
HL-dialog — unchanged from round 55: native `confirm()` dialogs ARE driven (a Playwright `dialog` handler reads the message and answers), the OS file choosers are stubbed in main.

### Renamed or relabeled (end state unchanged, name changed)

- **Home - Undo / Redo + "last: Stream Graphics" ([T-92], copy changed):** the studio is Stream Graphics, not "Image Canvas". home-chrome.spec.ts asserts `last: Stream Graphics` at the five places it used to assert the old name; `useGlobalUndo.test.ts` pins the label for the canvas store.
- **Video - Smart highlight finder - Scan VOD / Re-scan / + Clip ([T-92], copy and arithmetic changed):** "Found 1 highlight" (was "Found 1 candidates"), reasons in capitals with plain fallbacks ("Loud peak", "Long loud stretch" for the ids `loud` / `sustained-loud`), and the score chip reaches 100 without a chat log. video-pipelines.spec.ts "scans a real VOD…" (100, "Loud audio peak", "Found 1 highlight") and "the optional chat log rescoring…" (100 with no chat -> 40 with a chat log that is silent at the moment -> 100 with one that is not -> 100 cleared; the debounce still asserted on the first step). Unit: `highlights.test.ts` (old vs new score, reasons). Red-first and mutation in the LESSONS entry.
- **Video - Chat spike finder - Find chat spikes / + Clip / spike window / extra seconds ([T-92], copy changed):** the panel is "Chat spike finder" (was "Chat highlight reel"), the fields "Spike window (s)" and "Extra seconds around each clip" (were "Bucket sec" / "Pad sec"), the add button "+ Clip" (was "+ clip"), rows read "9 messages" (were "9 msgs"), clips are named "Chat spike N" (were "Chat hype N"), the toast is "Found 1 chat spike". video-pipelines.spec.ts "finds the spike a pasted log actually contains…" and the T-94 chat tests drive all of it, including the labeled fields' default values.
- **Video - Player - "Crop guides" checkbox, Frame / Frame buttons, readout ([T-92], copy changed):** the overlay checkbox is "Crop guides" (was "Safe zones"); the step buttons read "Frame" (were lowercase); the readout reads "320×240 · 15 fps · video h264 · audio aac" (was "15.00 fps · h264 · aac"). video-core.spec.ts "player transport…" drives the checkbox (3 guides appear) and asserts the exact readout. Every `Crop` lookup in the E2E suite became exact, since "Crop guides" now also contains the word.
- **Video - Color & motion - sliders ([T-92], NEW line, not interactive):** "Color changes show up in the exported file, not in this preview." video-core.spec.ts "color and motion…" asserts it before the first slider moves.
- **Video - Export as GIF - Width / Frame rate selects ([T-92], copy changed):** options read "480 px" and "15 fps" (were bare numbers and "FPS"). video-pipelines.spec.ts "gif: the three selects…" lists the option texts and still drives the job.
- **Video - Picture-in-picture - Position select / Overlay width / Margin ([T-92], copy changed):** "Top left … Bottom right" (were "Top L … Bot R"), fields labeled "(px)". "picks both inputs, composites them for real…" asserts the four option texts and the labels.
- **Video - Clip list - "First 3 s:" and the hook badge tooltip ([T-92], copy changed):** the tooltip ends "Based on how loud the first 3 seconds are, not what's on screen" and no longer says LUFS or "peak". video-pipelines.spec.ts "the hook badge says what it measures…".
- **Video - Posting helpers - Copy (title), Copy (hashtags), hashtag pack select, Delete entry ([T-92], copy and behavior changed):** the buttons are "Copy"; the pack picker lists "Twitch clip … YouTube, long video" (ids unchanged, so saved values are); the list is headed "Logged posts (N)", the toast is "Added to your posting log", and **Delete entry now asks first** ("Delete "Second clip" from your posting log?") — Cancel keeps the entry in the store and on disk. video-pipelines.spec.ts "logging a post writes a posting-log entry…" drives both answers; `copyConventions.test.ts` pins the pack labels against the keys.
- **Video - Captions - Open folder ([T-92], copy changed):** the lowercase "open folder" is "Open folder". Not driven (its end state, Explorer, is HL-shell); the label is held by the copyConventions scan.
- **Image - Toolbar - Rectangle ([T-92], copy changed):** "Rect" -> "Rectangle", matching the status line and the layer name. image.spec.ts drives the tool button by its new name in 13 places and the hotkey loop no longer special-cases it.
- **Image - Layers panel - Remove layer ([T-92], copy changed):** was "Delete layer" while the shortcuts dialog said "Remove selected layer"; both are Remove (an item in what you are editing, and Undo brings it back). image.spec.ts drives the button by name in three places.
- **Audio - Cleanup presets - Delete preset ([T-92], copy changed):** was "Remove preset" opening a "Delete preset" confirm; now the button and the confirm agree. audio.spec.ts drives all three call sites.
- **Audio - Close audio confirm ([T-92], copy changed):** "Close this audio? Your cleanup settings, 1 cut will be discarded." (capital, counted). `AudioStudio.test.ts` and audio.spec.ts.
- **References - Mood boards - "Create board" (the "+" button) ([T-92], accessible name NEW):** a bare "+" had no name. home-chrome.spec.ts and references.spec.ts find it by `Create board`. The board delete confirm counts its items ("all 1 item"). Red-first: the lookups by the new name fail against the HEAD build (the name was "+").
- **Home / Video - Autosave banners - Clear (both) ([T-92], copy changed):** the healthy banner's "Discard" and the damaged banner's "Clear" were one call; both read "Clear" (title "Clear the autosave") and the toast is "Autosave cleared". home-chrome.spec.ts (clear deletes the file, the failure path keeps the banner) and continuity.spec.ts (Later and Clear leave a fresh start untouched); `interactionWiring.test.ts` pins both buttons to `clearAutosave` and disabled-while-busy.

### Dismiss labels (one control, one word)

- **Shortcuts dialog - Close ([T-92], copy changed):** the button read "Esc"; it reads "Close" and the footer reads "Press Esc or ? to close." home-chrome.spec.ts opens it, closes it with the button, reopens it and closes it with Escape, and checks the button wins a hit test at its own centre over a coachmark. `interactionWiring.test.ts` pins both.
- **Image - Templates dialog - Close ([T-92], control REMOVED):** the header's "✕" is "Close" and the footer's second dismiss ("Cancel") is gone — two controls closing one window with different words. image.spec.ts drives the three dismissals that remain (Close, Escape, the scrim) and proves none changes the document; home-chrome.spec.ts' focus-trap test now ends the cycle on the last template card.
- **Video - Custom export presets - Close ([T-92], control REMOVED):** the footer's "Done" is gone; the header's "Close" is the only dismiss. video-pipelines.spec.ts closes the dialog with it in five places.
- **Thumbnail variants / audio wizard - Close:** already "Close"; unchanged and still driven.
- **Decision dialogs ([T-92], unchanged):** "Export anyway / Cancel", "Keep running / Cancel jobs", Clip Kit's cancel confirm and the Name dialog keep a verb + "Cancel"; "Done" stays on the tutorial tour's last step.

### Toasts and "Show in folder"

- **Video - GIF / Picture-in-picture / Reframe / Compile - success toast with "Show in folder" ([T-92], copy and duration changed):** "Saved the GIF", "Saved the picture-in-picture video", "Saved the vertical version", "Saved the compilation", each with a "Show in folder" button for 8 s (was a bare "Show" for 2 s). video-pipelines.spec.ts asserts, for each of the four, the toast text, that the button is still there 3.5 s later, and — pressing it — that the stubbed shell received the written file (`expectRevealToast`). Red-first against the HEAD build: `"Show" is still there 3.5 s later` failed. HL-shell for Explorer itself; `savedToast.test.tsx` covers the contract at the unit layer.
- **Record - Saved toast: Show in folder / Edit in Video Studio ([T-92], copy and duration changed):** "Saved 12.3 MB" + both buttons for 8 s. record.spec.ts clicks "Show in folder" (the reveal call is recorded) and "Edit in Video Studio" (the file loads into Video Studio, the route changes).
- **Video - Export queue rows / Audio - Export row - "Show in folder" ([T-92], copy changed):** the inline button beside a finished file, formerly a bare "Show". video-pipelines.spec.ts counts four after a four-file queue and presses the first (the stubbed shell receives `Clip 1-youtube.mp4`, the first row's file); audio.spec.ts shows it after the m4a export and presses it (the shell receives that file); export.spec.ts shows it after the single-clip export. HL-shell for Explorer itself.
- **Result toasts without a period ([T-92], copy changed):** "Recording discarded", "Autosave cleared", "No standout moments detected", "No chat spikes detected", "Deleted — press Ctrl+Z to undo", "<file> may not be a supported video — trying anyway", "Saved your Clip Kit" (was "Clip kit ready"). The E2E assertions that read them moved with them; `copyConventions.test.ts` fails on a one-sentence result toast that ends in a period, and leaves failures (`toast.error`, `reportFailure`) alone — their period is the T-84 contract.

- **Every toast card - click-through ([T-92 send-back], behavior changed):** a live toast no longer catches the click meant for the control under it; the "Show in folder" / "Edit in Video Studio" buttons opt back in. image.spec.ts "emote pack: … ONE folder dialog" (the control beneath is Export, clicked again while the pack toast is up) is the regression test and passes unchanged; video-pipelines.spec.ts' `expectToastClickThrough` runs on each of the four saved toasts; `AppToaster.test.tsx` and `savedToast.test.tsx` pin the two styles. Mutation in the LESSONS entry. FOUND AND FIXED: the same failure occurs on a clean HEAD build in isolation, so the bug predates the 8 s duration.

### The export grid and the custom-preset form

- **Video - Export grid - platform checkboxes ([T-92], restructured):** the checkbox's name is the platform ("YouTube", "Reels", "TikTok", "X / Twitter", "Facebook"; "<name> Custom" for a saved preset); the size and frame rate ("1920×1080 · 30 fps"; a custom preset shows its own) and the verdict are its description. video-pipelines.spec.ts "each export checkbox is named for its platform…": exactly one checkbox per exact name, `toHaveAccessibleName`, `toHaveAccessibleDescription` for the geometry and for "will be enlarged", and a mouse click on the size line still toggles the tile (it is one hit area). Red-first against the HEAD build: the names were the paragraphs (`checkbox "YouTube 1920×1080 OK Under the 1-minute sweet spot · …"`, transcript in the LESSONS entry). The T-83 grid-honesty test and the custom-preset queue test find tiles by `[data-export-target]` and by role.
- **Video - Custom export presets - Video bitrate / Audio bitrate / Save preset / Delete ([T-92], behavior and copy changed):** "8000" saves as "8000k" and "192" as "192k" (written back into the fields), "5000000" is refused with "5000000 is too big to be kilobits per second. Write 5M instead.", "8 Mbps" and "loud" are refused naming the field and an example; the saved list reads "1280×720 · 60 fps · 5 Mbps · Reels"; the row's delete is "Delete" (was "✕ delete") and its confirm says "Delete preset". video-pipelines.spec.ts "saves, lists, queues and deletes…" (refusals, the saved row, the confirm answered both ways, the queue unqueueing) and "the custom-preset form saves a bare bitrate with its unit…" (file on disk, red-first: `"videoBitrate": "8000"` against `"8000k"`). Unit: `customPresets.test.ts` (18 cases incl. the hostile-argument pair), mutation in the LESSONS entry.
- **Video - Compile clips at ONE clip ([T-92], hidden -> disabled with a reason):** the card is always on screen; with one clip its button ("Compile 1 clip") is disabled and the card says "Add a second clip to compile." video-pipelines.spec.ts "compilation: says what it needs at one clip, works at two…" asserts the card, the note, the disabled button, then the note gone and the button enabled after "+ Add clip". Red-first: against the HEAD build the card does not exist at one clip.

### Found, not fixed

- `HighlightPanel.tsx` still draws two signal bars with raw hex (`#f472b6`, `#fbbf24`), and `SafeZoneOverlay.tsx` three overlay colors (`#f472b6`, `#fbbf24`, `#22d3ee`) — raw colors outside the documented exceptions (DESIGN_GUIDE, T-71). Not copy; left for a design round.
- Main's `isValidBitrate` still accepts a lowercase `m` and a bare number, so a hand-edited preset file (or one written before this round) can still reach ffmpeg as milli-bits. The form no longer produces one; main's gate is the trust boundary and stays permissive for old files. `formatBitrate` shows a legacy bare number honestly (as bits per second).
- The Audio Studio readout prints ffprobe's codec id raw (`pcm_s16le`). The Player's was labeled this round; the waveform's was only spaced ("2 ch").
- `assetCatalog.ts` / `templates.ts` layer names (`name:`) are not read by the copyConventions scan (they are document content). Only the one catalog description with "8px" was spaced.
- Projects saved before this round keep their old clip names ("Chat hype 1", "Highlight 1"); names are data.
- Home's "last: Stream Graphics" status keeps its lowercase prefix (a status annotation, not a button, label or header).

## Dispositions — round 57 (T-96 + T-97: the crop reaches Compile and GIF; the grid judges the file, not the source)

No new interactive element. Six existing controls change what their end state is allowed to be. Every end
state below is reachable without an OS boundary: the output folder chooser is the house main-process stub,
and the bytes on disk are decoded by the bundled ffmpeg and read as pixels. **This round touches ffmpeg
filter graphs** (Compile's per-segment graph and the GIF's), so Layer 5 is part of every T-96 row
(IMG-PREC). T-97 changes no graph and no argument: its rows are unit and E2E.

- **Video 4l GifPanel - Export GIF ([T-96], end state changed):** from "a GIF of the clip's range, always the
  whole frame" to "a GIF of the clip's range in the crop the user drew, in the crop's own shape". E2E
  (video-pipelines.spec.ts "gif: the crop drawn for the clip reaches the GIF"): a 1:1 crop drawn through the
  real Crop control -> a 320x320 GIF whose decoded frame has NO red (the fixture's red block is outside the
  crop); Crop unchecked and exported again -> 320x180, red present. Red-first against the HEAD build: `Received:
  1600` red pixels where 0 was expected. Beneath it: Layer 5 "a cropped clip compiled or GIF'd keeps its crop"
  (4:3 and 9:16 crops, marker square and at the hand-derived scale, uncropped control beside each; HEAD:
  `1154 red pixels came out`), `gif.test.ts` (the graph, an uncropped one byte for byte),
  `videoCropPayload.test.ts` (the IPC gate: ten malformed crops refused before ffmpeg). Mutation: the crop
  stage out of `buildGifFilter` alone -> 5 unit + 2 Layer 5 reds, compile green.
- **Video 4m CompilationPanel - Compile N clips ([T-96], end state changed):** from "every clip's range at the
  full frame, scaled to 1920x1080" to "every clip's range in its own crop, cut to 16:9 around the middle,
  scaled to 1920x1080". E2E ("compilation: every clip keeps the crop it was drawn with"): Clip 1 cropped 1:1,
  Clip 2 not -> the first 2 s of the file have no red, the next 2 s have the red block (the control); 1920x1080.
  Red-first: `Received: 58549` red pixels in the cropped half. Layer 5: three crops (4:3, 9:16, and a 16:9
  control) each in a two-segment compile with an uncropped segment beside it, plus an uncropped 4:3 source
  that must come out un-stretched (HEAD: `17956 red pixels came out`, `marker came out 240x180`). Mutation: the
  crop stage out of `buildSegmentFilter` alone -> 6 unit + 4 Layer 5 reds, GIF green.
  **BEHAVIOR CHANGE, flagged:** an UNCROPPED clip of a source that is not 16:9 is now cut to 16:9 around the
  middle instead of being stretched to fit (one chain, no "only when cropped" branch; a 16:9 source is
  unchanged). The panel's sentence ("Stitch all clips into one 1920×1080 montage") is still true.
- **Video 4d CropOverlay - enable checkbox, aspect presets, drag, resize, Reset ([T-96], end state extended
  again):** the rect now reaches three exports, not one (platform exports T-83, GIF and Compile T-96). The two
  E2E rows above draw it through the real control (the `1:1` preset button).
- **Video 4t ExportPanel - platform checkboxes and their SuccessIndicator ([T-97], end state changed twice):**
  (1) the "smaller than this output" reason reads the frame the export starts from, so a crop smaller than a
  platform's size says "The picture is smaller than this output — it will be scaled up and look soft"
  (video-pipelines.spec.ts "a crop smaller than the output says…": a 1920x1080 source, the 16:9 crop button ->
  YouTube "OK" with the reason, X / Twitter and Facebook still "Great" without it, Crop unchecked -> "Great").
  Red-first: the YouTube tile never left "Great". (2) the length checks read the length of the FILE at the clip's
  speed ("the grid judges the length of the file at the clip's speed": a 300 s source — Reels "Too long" at 1x,
  the reason gone and "Over the 1:30 sweet spot" in its place at 2x, "Too long" again at 0.5x; and "a 9:16 clip
  over TikTok's sweet spot at 1x is inside it at 2x": "OK" -> "Great"). Red-first: Reels still read "Longer than
  the typical 3-minute limit" at 2x, TikTok never reached "Great". The old copy ("will be enlarged") is gone from
  the source and from the one E2E assertion that pinned it (the accessible-description test). Unit:
  `presets.test.ts` (both directions of the size check, the boundary and the rounding hair, a custom preset;
  `outputDurationSec` at 0.5x / 1x / 2x; the limit walked across its boundary at each speed) — existing grid
  cases kept their assertions and moved to the clip signature. Mutations: the speed division dropped -> 8 unit
  reds + 3 E2E; the size comparison reading the source again -> 4 unit reds + 1 E2E, T-83 green.
- **Video 4f ClipList - Speed slider ([T-97], end state extended):** was "the clip's speed lands in the store and
  the export"; now also "the grid's length verdicts and Clip Kit's question follow it". The slider is driven
  (`fill('2')`, `fill('0.5')`) in the three E2E rows above and the kit row below.
- **Video 4p ClipKit - the button and the long-clip confirm ([T-97], end state changed):** the question compares
  the length of the files the kit will write, and says it ("This clip is 5:00."). E2E ("the long-clip question
  quotes the length of the file"): a 300 s source at 1x -> the modal names Reels only and quotes 5:00; Cancel;
  speed 2x -> the click goes straight to "Exporting 5 platform versions…" with no dialog, then wound down by
  Cancel jobs. Red-first: at 2x the HEAD build raised the modal. Unit: `clipKit.test.ts` (`platformsOverLimit` at
  0.5x / 1x / 2x on both sides of each platform's cap, and agreeing with the grid's "Too long" across all five
  platforms and three speeds). The confirm's own Cancel / Export anyway are unchanged and still driven by the T-85
  test.
- **DISPOSITIONS, restated:** none new. The folder chooser is the house stub (HL-dialog); "Show in folder" is
  unchanged (HL-shell, `expectRevealToast`).

### Found, not fixed

- **Compile still ignores everything about a clip but its range and its crop.** `segments` carry no speed, no
  colour grade, no text overlays, no auto zoom or hype shake, so a clip set to 2x compiles at 1x with its
  audio at 1x. The same wrong-file class as T-96, one property over; a ticket of its own, since the audio chain
  (`atempo`) is part of it.
- **The GIF panel's "over about 10 s" warning reads the clip's source seconds.** A 20 s clip at 3x makes a ~7 s
  GIF and is told it will "get huge" (and a 6 s clip at 0.5x makes a 12 s one and is not). The T-97 fix shape:
  `outputDurationSec(clip) / speed` with the panel's own speed.
- **`video:exportBatch` does not validate `clip.cropRect`** (`validateExportJob` checks the overlays only).
  `assertOptionalCropRect` is the gate Compile and GIF now use; applying it to the batch changes what a
  hand-edited project's export does, so it was left for a decision.
- **Output names do not carry the crop.** `<source>_<width>px_<fps>fps.gif` and `<source>_compilation.mp4` are
  overwritten by the next job with the same settings, whatever its crop; a second GIF of one clip with a
  different shape replaces the first without a word.
- **The Compile panel says nothing about the edges a crop loses.** A 9:16 crop in a 1920x1080 compilation keeps
  only its middle 32% in height, which the export grid says in words for a platform; the compile card has no
  verdict row.
- **The speed rule has four copies.** `runExportJob` twice, `buildVideoFilter` and `outputDurationSec` (renderer)
  each normalize "missing, zero or negative is 1x"; a shared `clipSpeed` would be one. Left alone to keep this
  diff out of `export.ts`.
- **A cancel in the first moments of a Compile or a cropped GIF finds nothing to kill.** Both now probe the source
  before they spawn, and the job id is registered only at the spawn (a platform export and Reframe already
  behave this way); the window is the length of an ffprobe call.

## T-115 — loading over work, stored pictures, the restore offer (2026-12-22)

| Element | End state | Coverage |
|---|---|---|
| "Replace your current work?" dialog: Keep my work (focused), Replace, Enter | Keep leaves the studio as it was; Replace loads | E2E continuity.spec.ts "a second load asks first"; Escape and outside click are the shared Modal contract (home-chrome.spec.ts) |
| Home - Open project over work | Asks; studios absent from the file reset | same E2E; ProjectIO.test.ts |
| Video Studio - Clean audio | Same video: back to the cleanup in progress. Another video over edits: asks | E2E "Clean audio keeps the cleanup in progress" |
| Record - Edit in Video Studio over work; AutosaveRestore - Restore over work | Asks before loading | Asking pinned structurally (interactionWiring.test.ts) and by replaceWork.test.ts; hand-off end state record.spec.ts, restore continuity.spec.ts. Not driven with work present |
| AutosaveRestore - offer and Later | Previous session only; Later holds for the session | E2E "the restore offer is for the last session only" |
| Stream Graphics - Import image over 2 MB | Stored as a file; project saves small, reopens with the picture, canvas still exports | E2E "a project with a large imported picture"; assetStore.test.ts |
| Home - Save project over the size limit; autosave over the limit | Refusal naming the cause; autosave tells once | project.test.ts, autosave.test.ts, autosaveSchedule.test.ts (a 50 MB project is not built in E2E) |
## Dispositions — round 58 (T-112 + T-98 + T-100: running jobs, batch Cancel, leftovers)

E2E names are in `video-pipelines.spec.ts` "running jobs (T-112 / T-98 / T-100)" unless stated.

- **Video 4t ExportPanel - Export / Cancel (end state changed):** state survives a studio switch, Export stays
  disabled while its batch runs, Cancel stops that batch only, Canceled rows are neutral and leave no file.
  E2E: "leaving the studio and coming back", "a Cancel landing between two jobs", and the T-84 multi-job test.
- **Video 4p ClipKit - button / Cancel (end state changed):** survives a studio switch; Cancel stops the kit
  only, thumbnails included, while an Export batch keeps running. E2E "Clip Kit keeps running across
  studios", which also selects a second clip: the button names the clip being made and keeps its Cancel.
  SRT-left-out toast in plain words: E2E "a canceled
  burn-in says so".
- **Video 4a Importer - conversion progress bar + Cancel (NEW):** measured percentage, survives a studio
  switch, Cancel returns to the empty importer; Choose file is disabled while converting. E2E "an import
  conversion shows a measured percentage". Real-ffmpeg: Layer 5 "cancelled work leaves nothing half-written".
- **Video 4o Captions - transcribe Cancel (NEW) + stopped label:** E2E "Transcribe has a Cancel" (also the
  replaced-video drop). HL-whisper: the engine is not installed, so main's three handlers are stood in;
  main's real cancel latch is unit-covered in `cancelSentinel.test.ts`.
- **Video 4o Captions - burn-in Cancel (end state changed):** the bar clears and reads "Burn-in canceled". E2E
  "a canceled burn-in says so".
- **Video 4j HighlightPanel Scan / Cancel, 4g chat log box (end state extended):** survive a studio switch.
  E2E "a highlight scan and a pasted chat log".
- **Video 4k ReframePanel - progress (label changed):** phases in words, no percentage before rendering. E2E in
  the existing reframe cancel test; unit `videoJobs.test.ts`.
- **Video 4l GifPanel / 4m CompilationPanel - buttons (end state extended):** running state now survives a
  studio switch. Store-backed; no dedicated E2E for the switch (same mechanism as Export).
- **Audio ExportDialog - Export / Cancel (end state changed):** survives leaving the studio, one continuous
  labeled bar, "Canceled" / "Failed" on the row. E2E `audio.spec.ts` "Cancel on a long render".
- **Audio WaveformView - format readout (text):** E2E `audio.spec.ts` import test reads "WAV".
- **Closed from round 57:** a cancel during the Compile / cropped-GIF probe now latches.
- **Video 4n PipPanel - Composite / Cancel running state (T-100 follow-up):** the picks, the folder, the
  running bar (no number: a composite has no measured progress) and Cancel survive a studio switch, and
  Composite stays disabled while its job runs. E2E `video-pipelines.spec.ts` "picks both inputs, composites
  them for real, and cancels a long one"; unit `videoJobs.test.ts`. A Cancel while the base video is still
  being probed starts no encode: unit `leftovers.test.ts`.

## Dispositions — T-108 (Record: the take is kept until you save or discard it)

Supersedes the earlier "Cancel discards it" rows for the Record save dialog and the "nothing left behind" end
state of a failed convert.

- **Record - Start recording:** disabled while setup is in flight. record.spec.ts "Start is off while setting
  up, asks for a gameplay bitrate, and a closed window stops the take" (also asserts the
  `videoBitsPerSecond` handed to MediaRecorder, and the `ended` toast and card). HL: the real window-close
  event (HAND-TEST 13a).
- **Record - Stop (button and Esc):** ends on the save dialog; closing it shows the kept card. "cancelling the
  save dialog keeps the take..." stops with Esc and asserts the file survives a second Esc.
- **Record - kept card: Save recording / Retry, Show in folder, Convert to MP4 checkbox, Discard recording:**
  Save writes a probed file with a duration after a trip to Home and back; "a convert that really crashes...
  keeps the take to retry" drives the failure copy with the kept path, Show in folder (HL-shell: the recorded
  call) and Retry to a real mp4. The checkbox is the Output card's own control, persisted the same way.
- **Record - Discard recording (card and mid-convert):** asks "Discard this recording?"; both answers driven
  on both surfaces.
- **Record - native save dialog:** titled "Save recording". HL-dialog for the chrome; the options object is
  asserted.
- **Window X and app quit with an unsaved take:** "closing or quitting with an unsaved take asks first..."
  drives `BrowserWindow.close()` and `app.quit()` with the native box stubbed in main: Keep leaves window and
  file, Quit closes and reaps. Unit: recordingStream.test.ts (buttons, default, message). HL-dialog for the
  box itself (HAND-TEST 13).
- **Mid-take write failure:** "a disk that fills mid-take stops the recording and keeps what was captured"
  (main's append handler throws ENOSPC on the third chunk; Retry writes a probed file).
## Dispositions — T-111 (the audio mix bus, levels and the Fix Wizard)

- **Audio - Fix Wizard - questions and answer buttons (changed: four questions):** hum is its own question
  ("I don't know, or no hum" / 60 Hz / 50 Hz), off unless a frequency is picked. "A little" noise applies Light;
  music gets Light (never Aggressive) and a -14 target. audio.spec.ts "Fix Wizard reconfigures Cleanup and
  Levels…" drives every run through the hum question and reads the panels; `fixWizard.test.ts` runs all 54
  combinations. home-chrome.spec.ts "Modal contract (FixWizard)".
- **Audio - Levels - loudness target box (changed: a draft, settled on blur or Enter):** audio.spec.ts "every
  Levels control writes through to the chain" types it key by key, sees -2 settle at -5, and junk keep the
  previous number. Unit: `audio.test.ts` (`clampLufsTarget`), `audioLufsClamp.test.ts` (the IPC clamp).
- **Audio - Levels - Manual gain slider (behavior changed):** applied to the finished audio. Layer 5 measures
  -6 dB as 5-7 LU quieter with Even volume on, with and without a second track.
- **Audio - Export with a silent take (new toast):** audio.spec.ts "a silent take with Even volume on still
  exports, and says why it was not levelled". Layer 5 covers the bytes.
- **Audio - Second track - Duck under your voice:** the "dips whenever you talk" line shows only while it is on
  (audio.spec.ts). Layer 5 covers voice level and export length, ducked and unducked.
- **Audio - Re-attach to video with cuts (behavior changed):** Layer 5 on a variable-frame-rate and an
  odd-sized recording.
- **Audio - Cleanup - strength buttons / Custom noise-floor hint:** filter values and hint text changed; end
  states unchanged (audio.spec.ts). Layer 5 "a stronger noise setting removes more noise".

## T-110 — nothing goes online unasked (2026-12-22)

- **References - Mood boards - "Refresh thumbnails" (NEW, shown only while a board is missing one):**
  references.spec.ts "a cleared thumbnail shows a placeholder, refuses the canvas, and refreshes": offline
  error toast with the placeholder kept, then the success toast and the picture decoded; the button goes.
  Only MAIN's thumbnail transport is stood in. Unit: `moodboard.test.ts`.
- **References - mood-board tile (changed):** a missing file is a "No thumbnail" placeholder, never the
  remote address; same test asserts the renderer requested nothing over http(s). Replaces the T-79 fallback.
- **References - "-> Canvas" (changed):** refuses with "This picture isn't cached yet" when the file is gone;
  otherwise the layer holds a stored copy (same test; "a saved item goes to the canvas…").
- **References - result Save (changed, T-76):** a picture already on the board toasts `Already on "X"`,
  not `Saved to "X"`; the board keeps one item and no undo step is added. references.spec.ts "saving a
  result with no board yet..." saves twice and asserts both toasts; `referencesStore.test.ts` and
  `moodboard.test.ts` cover the undo stack and simultaneous saves.
- **References - result Save (changed):** a failed save toasts the board name and the cause (first-save
  test). Thumbnail bytes are stood in because only `https:` is fetched.
- **References - board Create / Rename (failure toast, NEW):** DISPOSITION: the call is asserted
  structurally (`failurePathLanguage.test.ts`); no E2E forces those two writes to fail.
- **Home - Open project (changed):** web-address layers and files over 100 MB are refused with their own
  sentence: `projectValidation.test.ts`. The open dialog itself is HL-dialog.

## Dispositions — T-119 (platform presets and the kit)

- **Video 4t ExportPanel - platform checkboxes:** now six platforms (YouTube Shorts added)
  plus custom presets; `video-pipelines.spec.ts` checks and unchecks all six. The card's
  frame rate follows the source up to 60: `presetTablesInSync.test.ts` (grid and encoder
  agree), Layer 5 "a 60 fps source exports at 60 fps".
- **Video 4p ClipKit - button:** "Clip Kit (6 + thumbs)", or 5 on a vertical clip. The queue
  (Short from any clip; vertical keeps X / Facebook's shape, skips YouTube 1080p) is pinned in
  `clipKit.test.ts`; the full six-file run and 1280x720 thumbnails in `video-pipelines.spec.ts`;
  cropped thumbnail pixels in Layer 5. The bundled captions file (T-122): video-pipelines.spec.ts "the kit's .srt
  is timed for the clip..." asserts its first cue time on a clip with a non-zero In at 2x, then selects a clip with
  nothing said and asserts the toast "No captions fall inside this clip, so no captions file was added to your Clip
  Kit." (on the success toast, the only one about captions) and that no `.srt` is in that folder. With burn on
  (T-123), "with \"Burn captions into exports\" on, the kit adds no .srt..." asserts six MP4s and no `.srt`, the
  "Captions are burned into the videos..." toast, and on a silent clip "...the videos were saved without them.";
  both specs assert the button title (", with a captions file" / ", with captions burned in"); sentence selection
  in `captions.test.ts`; the handler's refusals are in `captionsCopySrt.test.ts`. DISPOSITION: the vertical-clip success toast and label
  have no E2E; the deepest layer covered is the queue unit test.
- **Video 4t ExportPanel Presets / OutputPreview platform selects:** gain the Shorts option
  from the same `ALL_PLATFORM_IDS` list (pinned by `presetTablesInSync.test.ts`).
- **Hook badge (not interactive):** window start is unit-tested in `HookIndicator.test.ts`.

## Dispositions — T-114 (2026-12-22)

All `image.spec.ts` "Image Studio — T-114" unless named. No HL rows.

- **Image · Transformer handles on an imported picture (resize):** "an imported image has handles the moment
  it lands, keeps them across tools, and resizes" (also: handles survive R then V, accent colour, corner keeps
  shape). A locked layer gets no handles.
- **Image · Properties W / H number fields (NEW; text has W only):** the image test types both and reads the
  stage node; the text W is typed in "layer rows select by keyboard...".
- **Image · Properties stroke / stroke px on Line and Pencil (NEW for those types):** "layer rows select by
  keyboard, and line and pencil strokes can be edited".
- **Image · Layer row name button (NEW):** same test, focus + Enter, `aria-pressed`. Mouse select of the row is
  the existing layer-panel test.
- **Image · Blank canvas button (start screen and import strip), dialog preset buttons, Width, Height,
  See-through checkbox, Create, the size refusal (NEW):** "blank canvas: preset and custom sizes; removing the
  last layer keeps the tools" (preset, custom, refusal text, Undo, the last layer removed). The same test
  checks See-through (background node transparent) and Close; Escape and scrim are the shared Modal, covered
  by the Templates dialog test.
- **Image · + Add text (ink follows the background):** "new text is readable on a dark template and on a white
  blank canvas".
- **Image · studio scroll below lg / short windows:** "a 1024x640 window: nothing paints over the panels and
  Export can be scrolled to", run at 1024 and at 1008 (below lg).
- **References · board row name button (NEW):** references.spec.ts "mood boards: create by button and by
  Enter, select, delete (dismiss then accept)", focus + Enter.
- **Image · Undo of the first canvas step:** now leaves an empty canvas with its tools, not the start
  screen (home-chrome.spec.ts global Undo order).

## Dispositions — T-113 (wrong-file bugs in Video Studio)

E2E names are "T-113: ..." in `video-core.spec.ts` unless stated.

- **Video 4q - "+ Add text" (default changed to `#ffffff`):** video-pipelines.spec.ts "\"+ Add text\" then Export
  is accepted and reaches the encoder". On Linux the bundled ffmpeg has no drawtext, so the end state there is
  the encoder's refusal of that filter; a written file is asserted on win32 only.
- **Video 4q - Color (changed: native colour picker, was a text box):** "text overlays: add, edit every field,
  remove" and the preview test. The picker's popup is the OS's; the value is set on the input.
- **Video 4q - Font menu (changed: seven fonts, each a real file):** preview test (CSS family); `filters.test.ts`
  and Layer 5 (the font file in the graph). Glyph pixels in each font: win32 only, no test.
- **Video 4q - Size, X, Y and time fields (changed: draft, saved on blur or Enter):** "typing a number into a
  field never rewrites it mid-typing"; `clampDraft.test.ts`. The same component serves the PiP width and margin
  (PiP test) and the two chat-spike fields (ChatHighlightPanel tests).
- **Video 4h - Output preview text (new):** "\"+ Add text\" shows on the output preview, and only inside its
  time window": text, colour, family, position, hidden outside the window.
- **Video 4c - Play clip (new button) and clip selection seeking:** "selecting a clip jumps to its In, and Play
  clip stops at its Out".
- **Video 4c/4e - Space, I, O, `,`, `.` (now studio-wide):** "Space, I, O and frame keys work from anywhere in
  the studio" (also: a text field and an open dialog keep them); `transportKeys.test.ts`. The open tutorial
  coachmark blocks them by the same flag; no test of its own.
- **Video 4e - Trim handles (now sliders):** "the trim handles are sliders"; the drag tests, unchanged in
  behavior.
- **Video 4k - Export with no folder (behavior changed):** video-pipelines.spec.ts "asks for a folder when none
  is chosen" (backing out, then picking).
- **Video 4k - Watermark field and position (now saved as changed):** video-pipelines.spec.ts "clearing the
  watermark field is remembered" and the T-49 relaunch test.
- **Video 4g - Find chat spikes (merge changed):** `chatLog.test.ts`; the existing panel tests.


## Dispositions — T-117 (names, outputs, refusals)

- **Video 4c - "+ Add clip" (naming changed):** takes the lowest "Clip N" not in use, and a clip added by hand is
  never retired by a highlight scan: `videoStore.test.ts` "default clip names are never reused while in use",
  `clip.test.ts`. The button's E2E rows are unchanged.
- **Video 4k - Export / Clip Kit, 4g - GIF, Compile, Reframe, PiP (a repeat no longer replaces the file):**
  media.spec.ts "a second job never overwrites the first" (two runs, two files, the first byte-identical);
  `paths.test.ts`; the Clip Kit folder in `frame.test.ts`.
- **Video 4k - Export refusal (negative):** `videoCropPayload.test.ts` "video:exportBatch refuses what it must not
  write" asserts the exact toast sentence for a path-shaped file name and for a damaged crop, and that no job ran.
  The panel cannot build a bad file name, and a damaged crop needs a hand-edited project, so there is no E2E.
- **`addScannedClip` is now the only range-to-clip store action;** the `addClipFromRange` mentions in older rows
  above are history.

## Dispositions — T-109 (the shell's guards)

- **Renderer-crash dialog ("imagii had a problem and reloaded." / OK, Show recording):** shell.spec.ts "a
  crashed renderer reloads, says so, and keeps the recording" crashes the real renderer with the native box
  stubbed in main, then reads the reloaded page and the kept file. HL-dialog for the box itself. The
  "keeps running into a problem" variant (Close imagii / Try again) and Show recording (OS shell) are not
  driven; `shellHardening.test.ts` is the layer under them.
- **Second launch:** shell.spec.ts "a second launch quits and leaves one window" (the raise-to-front itself
  is window-manager behavior; the `focus()` call is asserted).
- **Dropping or following a link away from the app (refused) and the Copy buttons under the permission
  list:** shell.spec.ts "the window cannot be navigated away, and Copy still reaches the clipboard".
- **Ctrl +, Ctrl -, Ctrl 0 (packaged app only, replacing the menu):** `shellGuards.test.ts`
  (`zoomLevelForKey`). The packaged wiring is HL (E2E runs unpackaged); driven once by hand against an
  `electron-builder --dir` build with native input events.

## Dispositions — T-118 (captions sized in pixels, and on exports)

- **Video - Export - "Burn captions into exports" checkbox (NEW, shown only when the video has a
  transcript):** video-pipelines.spec.ts '"Burn captions into exports" puts the transcript...' opens a
  project with an SRT, exports one TikTok file unchecked and one checked, and reads changed pixels in the
  lower fifth; then deletes the SRT and asserts the plain-words toast. Absence without a transcript is
  asserted in the not-ready captions test.
- **Video - Clip Kit button (title says ", with captions burned in" when the box is on, T-123):** title asserted in the same
  spec; the jobs carrying the transcript are pinned by clipKit.test.ts. The kit's captioned files are not
  rendered in E2E; the same runner is driven by Layer 5 "captions on exports".
- **Video 4o Captions - Size slider (range 24-160 px, readout "N px tall on the exported video") and the four
  style presets (values changed):** same spec as before, new values.
- **Video 4o Captions - explanatory line (copy changed):** says which button captions the original and which
  box captions the exports; truthInCopy.test.ts and the not-ready E2E.
- **Toast "No captions fall inside the clip's time range...":** `captionsSkippedMessage` unit test and the
  `captionsSkipped` flag in Layer 5; the toast itself is not driven.

## Dispositions — T-120 (Compile, GIF and Reframe run the clip the user built)

- **Video 4m Compile card - per-clip verdict line (new, read-only):** video-pipelines.spec.ts "gif: a 20 s clip at
  2x…" draws a 1:1 crop and reads the trimmed-height sentence in the list "Clips that lose picture"; the wording is
  the export grid's (`presets.test.ts` "evaluateSuccess picture only").
- **Video 4m CompilationPanel - Compile N clips (end state changed):** speed (picture and sound), colour, text,
  zoom, shake, crop and watermark now reach the file. media.spec.ts "Compile and Reframe run the clip the user
  built"; `videoCropPayload.test.ts` for the IPC gate. Text and watermark pixels need `drawtext` (win32), so here
  they are covered by the shared builder's own tests.
- **Video 4k ReframePanel - Reframe to 9:16 (end state changed):** same recipe; the file is
  `<source>_<clip>_vertical_<position>.mp4`. media.spec.ts, and the existing E2E reads the new name.
- **Video 4k ReframePanel - crop note (new, read-only):** says the strip comes out of the clip's crop, or that a
  crop already 9:16 or narrower makes the three positions alike. Same E2E; the narrow-crop sentence is not driven.
- **Video 4l GifPanel - Speed select and long-GIF warning (changed):** starts at the clip's speed (a clip speed not
  in the list is added to it); the warning measures the GIF. Same E2E; `presets.test.ts` "gifRunsLong".
- **Video 4l GifPanel - Export GIF ([T-124], end state changed):** the GIF now carries the clip's colour, text,
  zoom, shake and the saved watermark as well as its crop, at the panel's speed. media.spec.ts "a GIF runs the
  clip the user built" (grade, zoom, shake, speed); video-pipelines.spec.ts "gif: the crop drawn for the clip
  reaches the GIF" proves the panel hands over the clip. Text and watermark pixels need `drawtext`: a win32-gated
  Layer 5 case, plus `gif.test.ts` for the graph.

## Dispositions — T-116 (renderer-wide focus, names, states, toasts, landmarks)

Markup-wide rules (every field has `.input` and a name; chosen buttons carry `aria-pressed`/`aria-current`;
one `ProgressBar`; hover actions appear on focus; one heading per dialog; one `<main>` and focusable `<h1>`
per page; one filled button per view) are read from the source by `inputClass.test.ts` and
`accessibleMarkup.test.ts`. Existing rows' end-state specs still drive the same controls.

- **Record - Start recording, disabled with no source (T-116 follow-up):** the button is never
  silently off; the line "Pick a screen or window above, then Start recording turns on." sits under
  it until a source is chosen. record.spec.ts asserts the line beside the `toBeDisabled` check.
- **Video - Export as GIF panel copy (T-124 follow-up):** the panel says the GIF keeps the clip's
  crop, color, text and effects plus the watermark, the same promise Compile and Reframe make.
  `truthInCopy.test.ts` reads the sentence; Layer 5 "T-124" proves the grade reaches the GIF.

- **All - keyboard focus ring (NEW, global):** references.spec.ts canvas test asserts a ring on a tabbed-to
  button. Its look on other controls, the accent-coloured native checkboxes/sliders/scrollbars and the field
  borders are CSS, pinned by the stylesheet test; not pixel-asserted.
- **All - change of page focuses the `<h1>` (NEW):** home-chrome.spec.ts '... focuses its heading, and the
  first page does not (T-116)', all five studios and back, plus Home centred at 3840 wide.
- **All - action toast "Show in folder" / "Edit in Video Studio" (no timer now) and "Dismiss" (NEW):**
  video-pipelines.spec.ts gif test: still there after 10 s, gone on Dismiss. "Edit in Video Studio" closing
  its own toast: `savedToast.test.tsx`.
- **Video - Export queue bar (now a named `progressbar`):** video-pipelines.spec.ts T-84 failed-export test
  (value, red tone, 100 on success).
- **Video - Captions, Reframe, PiP, Importer bars; Audio export bar:** existing specs by role.
- **Video - Highlight scan bar, Captions model download bar; Record saving bar (now `progressbar`s):** role
  declared once in `ProgressBar.tsx`; these three instances are not asserted by role. The model download is
  live network.
- **Video - preview column stays in view (NEW layout):** video-core.spec.ts '... Export stays reachable
  (T-116)' at 1920x1080 and 2560x1440.
- **References - mood board "Add to canvas" (renamed from "-> Canvas", revealed on focus):** references.spec.ts
  tabs to it, checks it is visible, presses Enter. The search result "Save" overlay shares the class; its
  results need live network (source test only).
- **Tutorial - step text (`aria-live`):** home-chrome.spec.ts Video tutorial run. The reduced-motion scroll
  is source-pinned only (HL: OS preference).
- **aria-pressed / aria-label additions:** source tests; the screen-reader output itself is HL.
- **Video - Player keyboard area (now named "Video preview"):** existing transport specs.
- **Audio - all eight mix sliders: Noise floor, Reduction, Manual gain, second-track Gain, Threshold, Ratio,
  Attack, Release ([T-78], undo behavior changed):** one drag or one arrow tap is one undo step. audio.spec.ts
  "dragging any mix slider is one undo step, and two drags are two" really drags each, presses Ctrl+Z with the
  slider still focused, and reads the pre-drag value.
- **Stream Graphics - Layer opacity slider ([T-78], undo behavior changed):** image.spec.ts "one drag of the
  opacity slider is one undo step, and two drags are two" (Ctrl+Z, then the header Undo button).
- **All studios - Ctrl+Z / Ctrl+Y from a focused slider, tick box or radio ([T-78], changed):** now undoes and
  redoes; typed fields still keep their own. `useUndoRedoHotkeys.test.ts`; driven by the two specs above.
- **Stream Graphics - Properties typed fields: Name, x, y, W, H, Rotation, Fill, Stroke, Stroke px, Text, Size,
  Color ([T-126], undo behavior changed):** one visit to a field is one undo step, ended by leaving it or Enter
  (in Text, Enter is a new line). image.spec.ts "a typed layer name is one undo step" drives Name through Tab,
  Enter and Ctrl+Z; `canvasStore.test.ts` covers the store. The other fields share the same `endsOnLeave` wiring
  and have no undo test of their own.
- **Video Studio - text overlay fields ([T-126], undo behavior changed):** one field edit is one step; Enter ends
  it. video-core.spec.ts "a typed caption is one undo step, and Enter ends it"; `videoStore.test.ts`.
- **Video Studio - clip name, speed slider and Reset, trim handles, text overlay fields ([T-128], undo behavior
  changed):** leaving a control ends only its own undo step, so a slider drag begun while another control has focus
  is one step. video-core.spec.ts "a speed drag begun from the name field is one undo step" drives the name box,
  a real speed drag, Ctrl+Z, then keyboard Reset and an arrow press as two steps. The trim handles and overlay
  fields share the keyed end; no drag-from-focus test of their own.


- **Image / Video / Audio / References - studio hotkeys under a tutorial coachmark ([T-75]):** image.spec.ts
  "T-75: studio hotkeys are inert under an open tutorial coachmark" drives Delete, Backspace, R/O/L/P and
  Ctrl+Z under the tour (canvas and tool unchanged), `?` still toggling the shortcut list, then the same keys
  after the tour closes. Video transport keys and the other studios' Ctrl+Z share the same
  `hasDialogClaim()` reader; no test of their own.
- **Stream Graphics - Ctrl+V paste under a tutorial coachmark or dialog ([T-127], changed):** adds no layer
  while either is open, and pastes once it closes. image.spec.ts "T-127: Ctrl+V adds no layer under a
  tutorial coachmark or dialog, and pastes once it closes" (real Electron clipboard image and a real Ctrl+V;
  coachmark and Blank canvas dialog).

## Dispositions — T-77 (the app behind a dialog is inert)

- **Any dialog or coachmark open - the studio behind it:** inert and out of the
  accessibility tree until the last one closes. E2E home-chrome.spec.ts "T-77 …"
  reads the tree for the coachmark, the `?` overlay stacked over it (closing the
  overlay does not release) and the overlay alone, and checks focus returns to
  the opener; useFocusTrap.test.ts pins the claim count in both close orders.
- **Toasts while a dialog is open:** outside the inert root, so still announced
  and pressable; the same E2E checks where the toaster mounts.

## Dispositions — T-103 (sample text notice, Include in export)

- **Image - Properties - "Include in export" checkbox (NEW, every layer):** image.spec.ts "unchecking
  Include in export leaves an ordinary layer out of the file" (the accent bar's pixel reads as plain
  background, the Layers row gains the hint tag) and "checking Include in export keeps a hint layer in the
  file" (the face guide's red is in the pixels, the tag goes). The same test hides the layer and reads
  "This layer is hidden, so it won't export either way." Unit: `canvasStore.test.ts` (one undo step;
  retyping never overrides the choice), `ProjectIO.test.ts` (survives save and load). Red-first: the
  checkbox did not exist.
- **Image - Export button, "Export anyway" (label changes while sample text remains):** image.spec.ts "a
  fresh template says which sample text is still there, and retyping clears it": the notice names Title,
  the button saves a file, retyping removes notice and label; a three-layer template names all three.
  Unit: `canvas.test.ts` (which layers count, the sentence), `templateTruth.test.ts`.
- **Image - Thumbnail variants dialog (notice added, no new control):** the same E2E reads the sentence in
  the dialog.
- **DISPOSITION, projects saved earlier:** no `sample` flag, so no notice; mood-board references from
  before round 55 carry no `hint` and still export (indistinguishable from the user's own pictures, so no
  migration). Include in export leaves either out by hand.

## Dispositions — T-134 (thumbnail file size and the JPG nudge)

- **Image - Export card, file size readout (NEW, display) and "Use JPG" button (NEW):** image.spec.ts
  "T-134: the dialog says the file size, and offers JPG when a thumbnail PNG is over 2 MB" fills a template
  with a noise picture, reads the size and the sentence, clicks Use JPG (format reads JPG, quality 90%,
  focus moves to the format select, the sentence goes), exports, and the written JPG is within 10% of the
  readout; the quality slider then changes the readout. Unit: `ExportDialog.test.ts` (blob bytes, the
  stale-result guard since T-136,
  KB/MB wording, the 2,000,000 threshold, shape). Red-first: no readout element, none of the functions.
- **DISPOSITION, not driven end to end:** the "Try a lower Quality or a smaller Scale." sentence (a JPG
  over 2 MB) and the emote pack's "in all" total; the sentence is pinned in the unit test.

## Dispositions — T-129 (Reframe layout "Facecam over gameplay")

- **Video 4k ReframePanel - "Facecam over gameplay" button (NEW):** video-pipelines.spec.ts 'reframe: "Facecam
  over gameplay" stacks the two boxes…' (`aria-pressed`, the boxes appear, Center hides them and choosing the
  layout again brings them back where they were). The export writes `<source>_<clip>_vertical_stacked.mp4`;
  the test reads red from its top third and green below. media.spec.ts "Reframe stacks the facecam over the
  gameplay".
- **Video 4a Player - Facecam and Gameplay boxes, drag and resize (NEW):** same E2E, real mouse: both boxes are
  dragged (the exported pixels prove it), one drag is one undo and redo step, and a corner resize of the Facecam
  box keeps the slot's shape. Resizing the Gameplay box shares the code and has no drag of its own. Like the
  crop rectangle, the boxes are pointer-only.
- **Video 4k Output preview - stacked picture and its sentence (changed):** same E2E reads the canvas (red over
  green) and, on YouTube, the line that says to pick a vertical platform. Since T-138 the
  9:16 platform exports and Clip Kit use this layout too (below).

## Dispositions — T-138 (stacked layout in platform exports)

- **Video 4t ExportPanel - Export button, stacked clip (changed):** the video-pipelines.spec.ts "Facecam over
  gameplay" case ticks TikTok, sees no "Wrong shape" on the grid, presses "Export 1 file" and reads red in the
  top third and green below from the written file. media.spec.ts "Platform exports keep the stacked layout".
- **Video 4p Clip Kit button, stacked clip (changed):** no new control; media.spec.ts runs the six jobs
  `buildKitQueue` builds and reads which are stacked. The button's own run is the existing Clip Kit E2E.
- **Video 4k Output preview sentence (changed):** read by the same facecam E2E.
- **Video - Export pre-flight and grid verdicts (changed):** `ExportPanel.test.ts` and `presets.test.ts`
  "stacked layout" cases; the grid's also in the E2E above. No E2E opens the pre-flight on a stacked clip.

## Dispositions — T-133 (platform UI safe zones)

- **Video - Player - "Crop guides" checkbox (now also shades what TikTok, Reels and Shorts cover, and follows
  the manual crop):** video-core.spec.ts "T-133: ..." ticks TikTok, checks the guides, reads the "TikTok"
  label and the shaded box against the picture, applies a 16:9 crop and sees the box shrink, then unticks
  TikTok and sees the shading go. Unit: `safeZone.test.ts`. A custom preset built on a short-form platform is
  unit-covered in the pre-flight (`ExportPanel.test.ts`); its shading has no E2E of its own.
- **Video - Export pre-flight modal (new "text under app buttons" case, same Cancel / Export anyway):** the
  same test reads the title and the line naming the overlay, and Cancel closes it. Export anyway runs the
  queue through the same handler the crop case drives in video-pipelines.spec.ts.
- **Video - "+ Add text" (starts at 60% down, T-137):** the same test reads the preview's `top: 60%`;
  `ExportPanel.test.ts` holds that position clear of all three platforms.
- **T-137 (top band):** the same E2E reads a "TikTok" label on each band, checks the clear area starts 6% down,
  then puts the text at 0.02 and reads the "app titles" dialog and its line; it also ticks Shorts and reads
  the joined "TikTok, Shorts" labels. Shorts' and Reels' figures and the both-lines corner case are
  unit-covered.

## T-130 — recordings save themselves

All in `tests/e2e/record.spec.ts` against real files; only the OS dialogs are stubbed, in main.

| Element | End state covered |
|---|---|
| Stop / Esc (auto-save) | the file is in the recordings folder, no save dialog opened, the card names it |
| Output "Change…" | folder picker stubbed: path on screen, `recordings.outputDir` in config.json, the next take lands there. The dialog itself is an OS boundary |
| Recording card "Open in Video Studio" | Video Studio shows the file, both from "Recording saved" and "Last recording" |
| Recording card "Show in folder" | the exact path reaches `shell.showItemInFolder` (OS boundary past that) |
| Recording card "Rename…" (dialog field and "Rename") | file renamed on disk, recents repointed; a taken name is refused and the other file is untouched. Bad names: `recordings.test.ts` |
| Recording card "Save as…" | closed dialog leaves the file; a chosen path moves it. Cross-drive copy is not driven (needs a second volume) |
| "Last recording" card | shows after leaving and returning; gone after the files are deleted and the window is refocused |
| Kept-take card "Retry" / "Save as…" / "Show in folder" | unwritable folder, then success; closed dialog keeps the take; failed convert keeps it |
| Toast "Open in Video Studio" (save finished off the page) | Video Studio shows the file |


## Dispositions — T-131 (Even volume on video export)

- **Video - Export panel - "Even volume" checkbox (NEW, every layer):** export.spec.ts "Even volume follows
  short-form platforms until the user sets it, then keeps their choice" (off on a wide platform, on when
  only TikTok is ticked with nothing written, then `export.evenVolume` false and true on disk). The files:
  media.spec.ts "Even volume on video export (real ffmpeg, T-131)" (export, 2x, Clip Kit job, Compile,
  loudness measured with ebur128). Unit: `presets.test.ts` (the default), `filters.test.ts` (the one
  `-af`), `videoCropPayload.test.ts` (Compile refuses a non-boolean).

## Dispositions — T-139 + T-140 (watermark clear of app buttons; Reframe follows Even volume)

- **Video - Export panel - "Watermark position" select (changed: on short-form files the corner moves in):**
  the select itself is driven as before (video-pipelines.spec.ts). The placement is in the files:
  media.spec.ts "... (T-139)" for a TikTok export and a Reframe (win32-gated, drawtext); the margins are
  unit-covered in `safeZone.test.ts` and `clipKitWatermark.test.ts`. The new line under the field is copy.
- **Video - Export panel - "Even volume" checkbox (now followed by Reframe):** the file is media.spec.ts
  "Reframe with Even volume ..." (ebur128). That the Reframe button sends the box's value is
  video-pipelines.spec.ts "reframe: the three positions ..." (the file comes out at 48 kHz). IPC refusal of a
  non-boolean: `videoCropPayload.test.ts`.

## T-132 — global hotkeys and markers

`tests/e2e/record.spec.ts` "... (T-132)", two tests. Registration is the real one; the callbacks are captured
in main because Playwright cannot press a global shortcut.

| Element | End state covered |
|---|---|
| Global Ctrl+Shift+F9 (stop) | **HL: the OS key press.** Its callback stops the take and the file is saved; registered only while recording (`isRegistered`). IPC half: `recordingStream.test.ts` "the stop key asks the renderer to stop" |
| Global Ctrl+Shift+F8 (marker) | **HL: the OS key press.** Its callback raises the on-screen count and the saved `.markers.json` holds two times. IPC half: `recordingStream.test.ts` "writes the marker times beside the saved file" |
| "Hotkey is off" notice | a key reported as taken is named while recording |
| Video Studio "Make clips from N markers" | two clips; the offer goes away; one Undo removes both and brings it back |


## Dispositions — T-141 (Reframe levels by default)

- **Video - Reframe panel - "Reframe to 9:16" (changed: levels unless Even volume was switched off):**
  video-pipelines.spec.ts "reframe: the three positions ..." leaves the box unticked and unset and gets a
  48 kHz file. A saved off or on is `readEvenVolume.test.ts`; the levelled audio itself is media.spec.ts
  "Reframe with Even volume ...".
- **Video - Reframe panel - sound line with "Keep original sound" / "Level the sound" (NEW buttons):** the
  same E2E clicks "Keep original sound" (Export box unticks, file at the source's 44.1 kHz), then "Level the
  sound" (box ticks, file at 48 kHz).

## Dispositions — T-142 (crop guides on a stacked clip)

- **Video - Player - "Crop guides" checkbox (now drawn on the two boxes for a "Facecam over gameplay" clip,
  with the line "Guides follow the Facecam over gameplay layout"; 9:16, 1:1 and 4:5 hidden):**
  video-core.spec.ts "T-142: ..." ticks TikTok, sets the layout, checks the ratio guides go and the line
  shows, matches each outline to its box and reads each shaded band, then picks Center and sees the ratio
  guides return. Unit: `safeZone.test.ts`.
- **Video - Export pre-flight on a stacked clip:** the same test opens it on text at the top of the frame
  and reads the line, then Cancels. Unit: `ExportPanel.test.ts`.

## T-143 — live preview while recording

`tests/e2e/record.spec.ts` against a real desktop capture. The webcam is a canvas stream (no camera in a
container); a real camera stays a hand-test.

| Element | End state covered |
|---|---|
| Recording preview (the only one, T-144) | stream attached, playing, `videoWidth > 0` during a take, and again on a second take; exactly one `<video>` in the view; with the webcam on, its pixels are in the chosen corner; the camera track is ended after Stop, and when it cannot join the take |

## Dispositions — T-145 (hear the cleaned sound before exporting)

`tests/e2e/audio.spec.ts`, real renders. Sound is proven by the preview player's clock advancing while
it is not paused. Speakers are an OS boundary.

| Element | End state covered |
|---|---|
| Audio - Waveform - "Hear it cleaned" | a 15 s file named by main plays; an unchanged setting and playhead replays the same file; a failure (source gone) shows the toast and leaves the button enabled; everything cut says so (media.spec.ts) |
| Same button as "Stop" | player paused, label back |
| Same button as "Cancel" (with the progress bar) | a real percentage on an hour-long file, then nothing plays and no file is named |
| Play / Pause beside it | pressing either one stops the other |
| Meter | shows the level of whichever sound is playing; read above -40 dB from the preview's own samples |
| Cleanup strength buttons, Levels Platform menu (T-146) | text and control stay inside their button and panel at 1100, 1366 and 1920 px wide |
| Any setting, Close, leaving the studio, quitting | playback or render stops; the file is removed (Close, leaving, quit and replacement each checked on disk) |

What the sound IS is Layer 5's: media.spec.ts "Hear it cleaned matches the export". Unit:
`previewWindow` in `audio.test.ts`; `audioPreviewIpc.test.ts`.
