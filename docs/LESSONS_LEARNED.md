# imagii — Lessons Learned

A running log of bugs we've found, the lesson each one taught, and the test that pins it from coming back.

The format for each entry:

> **Bug** — what the symptom was.
> **Root cause** — why it happened.
> **Fix** — what changed.
> **Test** — file:test that locks it in.
> **Lesson** — the generalizable takeaway. This is the part future code reviews should reference.

Entries are grouped by date. Most recent first.

---

## 2026-12-28 — T-148: on Windows, a sped-up clip's picture ran up to 67 ms behind its sound

- **Bug.** Export, Compile and Reframe of a clip faster than 1x wrote one or two frames too many, and the picture trailed the sound by that much: up to 67 ms with ffmpeg 6.1.1 (Windows), 33 ms with 7.0.2 (Linux).
- **Root cause.** `setpts` makes frames arrive faster than the file keeps them, and the only thing dropping the extras was `-r`. It waits until the picture is more than a frame behind before it drops one, and never makes that up.
- **Fix.** `buildVideoFilter` adds `fps=` right after `setpts` when the speed is above 1. `runExportJob` passes the rate the file is written at.
- **Test.** `media.spec.ts` "a 2x clip has exactly the frames its length needs" for all three jobs, 60 frames where it was 61 or 62; `filters.test.ts` for the string. The T-118 caption test, unchanged, is what caught it on Windows.
- **Lesson.** **A test that fails on one platform only is evidence, not noise.** Loosening it by a frame would have passed, and shipped the lag. `FFMPEG_BIN=<a 6.1.1 binary> npm run test:media` runs Layer 5 on the version Windows ships; the four "KNOWN linux-binary" pins fail there by design.

## 2026-12-28 — T-147: the 1.6.0 release build stopped because two file names differed only by a capital letter

- **Bug.** The Windows release run failed at the typecheck: `FixWizard` "has no exported member". Nothing was published. The next run stopped on two more tests that only fail on Windows.
- **Root cause.** `FixWizard.tsx` and `fixWizard.ts` sat side by side. Linux sees two files; on Windows both imports resolve to the same one. Separately, Git on Windows checked files out with CRLF, which breaks three tests that match across lines. One test expected a path in its original case where the app lowers it on Windows, and one removed its folder while a file in it was still closing.
- **Fix.** The helper is now `fixPatch.ts`, after the function it exports. `.gitattributes` says `eol=lf`, so every checkout has the same text. `workingFiles.test.ts` compares the Windows key, and `recordingStream.test.ts` removes its folder asynchronously, with retries.
- **Test.** `windowsCheckout.test.ts` fails on any two modules that differ only by case or extension, and on `.gitattributes` losing `eol=lf`.
- **Lesson.** **Green on Linux is not green on the platform that ships.** Work had piled up since August with no Windows run. A scratch clone with `core.autocrlf true` finds the line-ending half in seconds. Imitating separators by patching `path.relative` does not work: it flagged a correct test, and "fixing" that one broke it on real Windows.

## 2026-12-26 — T-146: labels spilled out of their buttons at every common window size

- **Bug.** Audio Studio's "Medium", "Aggressive" and "Custom" ran past their buttons, and the Platform menu ran past its panel.
- **Root cause.** `grid-cols-5` gives five equal columns whatever the words need, and a flex `<select>` will not shrink below its longest option without `min-w-0`.
- **Fix.** The buttons wrap (`flex flex-wrap`, `flex-1`); the menu has `min-w-0`. The preview player has its own meter, kept mounted: a media element can be metered once, and closing its audio context mutes it.
- **Test.** `audio.spec.ts` "nothing spills out of its button or panel at laptop and desktop sizes (T-146)" measures the text, not the box. The T-145 test reads a real level from the meter.
- **Lesson.** **Every test clicked these buttons and none looked at them.** Playwright calls a spilling label visible. Measure the text against its box, and look at a screenshot before calling UI work done.

## 2026-12-26 — the user guide said GIFs, Reframe and Compile carry no watermark, and a test kept it that way

- **Bug.** The README and USER_GUIDE told streamers that GIF, reframe and compilation files take no watermark. They have since T-120 and T-124.
- **Root cause.** `truthInCopy.test.ts` pinned the sentence, not the fact, so when the code changed the test defended the old claim.
- **Fix.** Both guides now name every file that is stamped, and say the handle is saved as you type it.
- **Test.** `truthInCopy.test.ts` "carries a watermark … as the guide says" reads each panel for `buildWatermark(`, so a panel gaining or losing one fails until the guide agrees.
- **Lesson.** **A copy test must check the code behind the sentence.** Pinning wording alone protects a lie as firmly as a truth.

## 2026-12-26 — T-144: the webcam showed twice while recording

**Symptoms.** With a webcam in the take, the recording view showed it in the preview and again in a second
thumbnail over the bottom right of it, which read as two webcams in the file and could cover part of the picture.

**Root cause.** The thumbnail dates from when the webcam was preview-only. Once the compositor put the webcam
into the recorded picture, the main preview carried it too. Both were black until T-143, so nobody saw the pair.

**Fix.** The thumbnail, its ref and its wrapper are gone; the one preview is the composed stream the recorder
gets. The camera stream is still held so Stop and a failed join turn the camera off. The webcam card's text
no longer promises an overlay.

**Test.** `record.spec.ts` "with the webcam on, one preview shows the picture being recorded, webcam in its
corner (T-143, T-144)": one `<video>` in the view, magenta camera pixels in the chosen corner, camera ended
after Stop (red before: 2 videos where 1 was expected).

**Lesson.** **When a preview-only feature reaches the output, remove its stand-in.** A test that asks whether
each element works will not ask whether both should exist.

---

## 2026-12-22 — T-142: the crop guides drew a centre strip no vertical file would use

**Symptoms.** With "Facecam over gameplay" set, "Crop guides" still drew the centre 9:16 strip and shaded the
app's buttons inside it, far from where the webcam and the game end up.

**Root cause.** T-138 gave the renderers and the advice one predicate, but the guides were not on the list:
`SafeZoneOverlay` only knew aspect shapes and a crop.

**Fix.** `stackedGuideFrames` (`shared/safeZone.ts`) maps the platforms' bands on the stacked frame onto the
two boxes: top on the facecam, bottom on the gameplay, the button column down both, as the pre-flight judges
it. The overlay draws those in place of the ratio guides, with a line under the player saying so. The
pre-flight already judged text on the output frame, which is the stacked frame; a test now holds that.

**Test.** `safeZone.test.ts` "stackedGuideFrames (T-142)", `ExportPanel.test.ts` "stacked frame" case,
`video-core.spec.ts` "T-142: ..." (red before: 3 ratio guides where 0 were expected).

**Lesson.** **A preview is one of the renderers.** When a choice changes what file is made, the guides drawn
before export have to follow it too.

---

## 2026-12-22 — T-143: the live preview while recording was black

**Symptoms.** During a take the screen and webcam areas were empty, so the streamer could not see what was
being captured.

**Root cause.** `startRecording` set `srcObject` through refs to `<video>` elements that only render once
`phase === 'recording'`, which it sets afterwards. Both refs were null, and `if (ref.current)` skipped the
work without a word. The E2E counted the `<video>` element and never asked whether it showed anything.

**Fix.** Each preview has a stable callback ref that feeds it the stream when it mounts. The webcam preview
renders only when the webcam is really in the take, and a camera that opens but cannot join is switched off
there and then instead of staying on until Stop.

**Test.** `record.spec.ts` "with the webcam on, the screen and the webcam are both on screen while recording
(T-143)" and "a webcam that cannot join the take ... (T-143)"; the preview checks in the T-42 no-camera and
WebM tests.

**Lesson.** **A null check on a ref hides a timing bug. Attach to an element when it appears, and test what
it shows, not that it exists.**

## 2026-12-22 — T-139: the watermark's default corner was under every short-form app's buttons

**Symptoms.** A bottom-right watermark, the default, was hidden by the caption and action column on TikTok,
Reels and Shorts.

**Root cause.** The watermark sat 20 px from the frame's edges on every output. T-133 taught the preview and
pre-flight what the apps cover, but the one mark the app places itself never read it.

**Fix.** `watermarkOffset` (`shared/safeZone.ts`) adds the platform's insets to the 20 px on the chosen
corner's two sides. Exports, Clip Kit and custom 9:16 presets built on a short-form platform use that
platform's figures. Reframe's file goes to any of the three, so it clears the widest band of each. GIFs and
wide outputs are unchanged.

**Test.** `safeZone.test.ts` "watermarkOffset (T-139)", `clipKitWatermark.test.ts`, `media.spec.ts`
"... clear of the caption and buttons (T-139)" and the Reframe one (win32-gated, drawtext). Both were red
on Linux against the old corner through a drawtext-capable system ffmpeg (`FFMPEG_BIN`).

**Lesson.** **When the app learns where something is hidden, check what the app itself puts there.**

## 2026-12-22 — T-138: the stacked layout was built in Reframe and lost on the TikTok button

**Symptoms.** A clip set to "Facecam over gameplay" exported stacked only from the Reframe panel. Export to
TikTok, Reels or Shorts, and the Clip Kit's vertical files, cut a centre strip. The export grid also called
the clip "Wrong shape" for those platforms, and the pre-flight warned the shapes cut each other down.

**Root cause.** The layout is a property of the clip (`reframeLayout`), but only the Reframe job read it.

**Fix.** `usesStackedLayout(clip, aspect)` (`shared/reframeLayout.ts`) is the one answer to "is this file
the two boxes": the layout is chosen and the shape is 9:16. `buildStackedFilter` moved to `filters.ts` and
both Reframe and `runExportJob` call it, with captions after the stack. The preview, the grid's verdict
(which judges the gameplay box for softness) and the pre-flight ask the same helper. Compile does not use
the layout, so its line still judges the crop.

**Test.** `media.spec.ts` "Platform exports keep the stacked layout" (red on the strip path:
`red at 8,8: expected 0 to be greater than 200`; the kit's six files), `reframeLayout.test.ts`,
`reframe.test.ts`, `presets.test.ts`, `ExportPanel.test.ts`, and the `video-pipelines.spec.ts` facecam case,
which now also presses Export for TikTok and reads the pixels.

**Lesson.** **A choice saved on the clip applies to every button that renders the clip.** When adding one,
list the renderers and the advice written about them, and give them one predicate.

---

## 2026-12-22 — T-132: stopping a take or saving a moment meant leaving the game

**Symptom.** Stop lived in a window that was behind the game, and there was no way to say "that was good"
until the take was over and had to be scrubbed from the start.

**Fix.** Main holds two global shortcuts for exactly as long as a recorder runs. The renderer owns the
MediaRecorder, so the stop key only asks it to stop, and it tells main when the recorder has ended
(`recording:ended`), which covers every way a take can end. Marker times stay with the take and are written
to `<file>.markers.json` on save. The sidecar follows Rename and "Save as…", and a save with no markers
deletes any leftover one. Video Studio offers clips for the markers no clip holds yet (`shared/markers.ts`).

**Tests.** `markers.test.ts`, "recording hotkeys and markers (T-132)" in `recordingStream.test.ts`, the
sidecar cases in `recordings.test.ts`, "addMarkerClips" in `videoStore.test.ts`, two E2E in
`record.spec.ts`.

**Lesson.** **A file kept beside another file is part of it.** Every place that renames, moves or replaces
the first has to do the same to the second, or an old sidecar attaches itself to a new recording that
reuses the name.

## 2026-12-22 — T-137: the guides called the top of a Short clear, and under-shaded its bottom

**Symptoms.** A title placed at the top of a Short, inside the area "Crop guides" left clear, ended up under
the app's own title bar. Shorts' title, channel and Subscribe button covered well above the shaded strip.

**Root cause.** `PLATFORM_UI_INSETS` had no `top` at all, and Shorts' 18% bottom / 12% right were set in the
T-133 ticket without being compared with any safe-zone checker.

**Fix.** The table gains `top`; Shorts is 15% top, 30% bottom, 16% right; TikTok's and Reels' top bands are
6% and 11%. `platformUiUnder` says whether text is under the title, the buttons or both, and the pre-flight
words it that way. With the larger Shorts strip the old "+ Add text" position (70% down) was itself
flagged, so new text now starts at 60% (`NEW_OVERLAY_Y`).

**Test.** `safeZone.test.ts` "platform UI insets (T-133)", `ExportPanel.test.ts` "T-137" cases and the
new-overlay position case, `video-core.spec.ts` "T-133: ...".

**Lesson.** **A guide that under-shades is worse than none**, because the person trusts the clear area. Check
figures that no platform publishes against more than one outside source, and re-check the app's own
defaults whenever the figures move.

---

## 2026-12-22 — T-136: the file size readout encoded the whole picture on the UI thread

**Symptoms.** On a big document at 2x or 3x, the app stuttered a moment after every edit pause, while the
person was still working.

**Root cause.** T-134 measured with `toDataURL`, which renders and encodes before it returns, and did it
twice when the JPG alternative was also measured.

**Fix.** The card renders once with `stage.toCanvas` and encodes with `canvas.toBlob`, reading
`blob.size`. `latestOnly` runs one measurement at a time and drops any that the canvas or settings have
replaced; a thumbnail's JPG figure is encoded after its PNG, off the same render. Export itself still uses
`toDataURL`. The render (not the encode) is still on the UI thread.

**Test.** `ExportDialog.test.ts` "measureExport" (blob bytes, one encode at a time) and "latestOnly"
(stale, cancelled and failed jobs).

**Lesson.** **Background work nobody asked for must not block the person who is working.** Reach for the
asynchronous form of an API, and once it is asynchronous, decide what happens to the answer that arrives
late.

---

## 2026-12-22 — T-134: the export never said how big the file would be, and YouTube said no afterwards

**Symptoms.** A 1280x720 thumbnail saved as PNG was often over 2 MB. The first anyone heard of it was
YouTube refusing the upload.

**Root cause.** The Export card stated the pixel size (T-91) and nothing about bytes, and PNG is the
default.

**Fix.** The card encodes what Export would write, with the same capture and options, 300 ms after the
canvas or the settings stop changing, and shows the size. A thumbnail-shaped PNG over 2,000,000 bytes
quotes a real 90% JPG encode and offers "Use JPG"; a JPG still over the limit says to lower Quality or
Scale. A size measured under other settings is never shown, a failed capture shows none, and Export is
never blocked. A picture decodes after its layer is added, so Canvas.tsx announces it
(`PICTURE_READY_EVENT`) and the card measures again.

**Test.** `ExportDialog.test.ts` (byte count, wording, threshold); image.spec.ts "T-134: the dialog says
the file size…" (nudge, Use JPG, written file within 10% of the readout).

**Lesson.** **If the destination has a limit, say where the file stands before it is written.** And a
value read off a canvas goes stale without the document changing: listen for what actually repaints it.

## 2026-12-22 — T-129: every 9:16 strip cut the webcam in half, so a gaming clip needs two pictures, not one

**Symptoms.** A streamer with a corner webcam could not make a vertical clip that kept both their face and the game:
Left, Center and Right each take one full-height strip.

**Fix.** A fourth Reframe layout, "Facecam over gameplay". Two boxes on the player, held to their slot shapes, are
stored on the clip (`reframeLayout`; absent means a strip, and choosing a strip keeps the boxes). `buildStackedFilter`
cuts, scales and `vstack`s them into 1080x1920, then hands the stacked frame to `buildVideoFilter`, so text and the
watermark keep their place on the output and colour, speed and effects cover both halves.

**Test.** `media.spec.ts` "Reframe stacks the facecam over the gameplay" (red on the strip path:
`red at 8,8: expected 0 to be greater than 200`), `reframe.test.ts`, `reframeLayout.test.ts`, and the
`video-pipelines.spec.ts` T-129 case, which drags both boxes and reads the exported pixels.

**Lesson.** **Composite first, decorate second.** Running the clip's recipe on the composed frame reused the one
builder; running it on the source would have cropped the text the user had placed for the output.

---

## 2026-12-22 — T-133: the app put new text where TikTok covers it, and the crop guides ignored the crop

**Symptoms.** "+ Add text" placed the caption at 85% down, under the caption and buttons TikTok, Reels and
Shorts draw. Nothing on screen or at export said so. With a manual crop, "Crop guides" still cut each shape
from the whole picture, so they marked a frame the export would not make.

**Root cause.** The guides only knew aspect shapes, and computed them with `computeCropBox` on the picture.
T-83 moved export, preview and pre-flight to "crop first, then shape"; the guides were not moved with them.

**Fix.** `PLATFORM_UI_INSETS` (`shared/safeZone.ts`) is the one table of covered strips. The guides shade the
ticked short-form platforms' strips and use `outputSourceRect`, so they follow the crop. The export pre-flight
names each text overlay that reaches into a strip. New overlays start at 70% down.

**Tests.** `safeZone.test.ts` "platform UI insets (T-133)", `ExportPanel.test.ts` "text under app buttons",
`video-core.spec.ts` "T-133: ..." (red before: no shading; with only the crop fix removed, the shaded height
stayed 240 where less than 192 was expected).

**Lesson.** **A default position is advice.** The app must not place something where its own check, or the
platform it is made for, will hide it. When one surface moves to a new frame of reference (the crop), move
every surface that draws that frame.

**Disposition.** The inset figures are approximations for organic posts, not numbers the platforms publish;
their ad guidance reserves more. Text width comes from the canvas's font metrics. The watermark is not
checked, and Clip Kit asks no pre-flight question (T-85).

## 2026-12-22 — T-130: a Save dialog stood between Stop and the next take

**Symptom.** Every Stop opened a dialog: type a name, pick a folder, then wait. Someone who had just
clipped something mid-stream had to do paperwork before getting on with the show.

**Cause.** The only destination the save path knew was the one a dialog returned.

**Fix.** `recording:finalize` takes a `mode`. `auto` (Stop and Retry) writes into the recordings folder
under a free name; `saveAs` asks. One card shows the file just saved, or the newest one in the folder.
Renaming or moving a file that a studio has open repoints the studio (`followRecording.ts`), and is
refused while a job is still reading it.

**Tests.** `recordings.test.ts`, "saving into the recordings folder (T-130)" in `recordingStream.test.ts`,
three E2E in `record.spec.ts` (seen failing against the dialog build first).

**Lesson.** **Once the app chooses where a file goes, the app owns what a dialog used to guarantee:** no
overwrite, a visible path, a way to move it, and no half-written file left behind by a quit. A test that
records real media must also seed the destination, or it writes into the developer's own Videos folder.

## 2026-12-22 — T-131: a clip went out at whatever level the stream was

**Symptoms.** A clip cut from a quiet stream was posted quiet. Platforms even things out late, so the first
second was lost.

**Root cause.** Video export had one `-af`, for the speed change, and nothing set the loudness. Only Audio
Studio could.

**Fix.** An "Even volume" box in the Export panel, followed by Clip Kit and Compile. Until the user sets it,
it is on when every ticked platform is taller than wide. `buildExportAudioFilter` writes the single `-af`:
speed, then `loudnorm=I=-14:TP=-1.5:LRA=11`. `-ar 48000` goes with it, because loudnorm hands on 192 kHz
audio. Compile levels each segment before its fades. Reframe and GIF are unchanged.
**T-140 (follow-up).** Reframe writes a vertical file with sound and was left at stream level. It now builds
the same `-af` from the same box. A feature that says "every export" needs a list of every writer of sound.
Test: the same describe block, "Reframe with Even volume ..." (red: -30.7 LUFS).
**T-141 (follow-up).** With no saved choice the box follows the ticked platforms, and a new clip ticks
YouTube, so Reframe's short-form-only file went out at stream level. `readEvenVolume` now takes what the
file is for; a saved choice still wins. The panel says which it will be and has one button to change it
("Keep original sound" / "Level the sound"), saving the same choice as Export's box.
**A shared default has to ask what each writer makes.** Tests:
`readEvenVolume.test.ts`, video-pipelines.spec.ts "reframe: the three positions ..." (red: 44100 Hz).

**Test.** `tests/integration/media.spec.ts` "Even volume on video export (real ffmpeg, T-131)" measures a
-30 LUFS tone through export, a 2x export, a Clip Kit job and Compile. `filters.test.ts`,
`presets.test.ts`, `videoCropPayload.test.ts`, `export.spec.ts`.

**Lesson.** **A filter can change more than the thing it is named for.** loudnorm also changes the sample
rate. Probe the output's other properties, not only the one the filter was added for.

## 2026-12-22 — T-103: the template's own stand-in words shipped without a word, and there was no way to say what exports

**Symptoms.** A thumbnail posted with "YOUR TITLE HERE" on it; an overlay with "Your Name". A safe-area
frame or a reference a streamer wanted in the file could only be got there by deleting and redrawing it.

**Root cause.** The hint rule (T-91) knew two kinds of layer, guidance and design. Stand-in copy is a
third: it belongs in the file once it is the user's, and nothing recorded that it was not yet. And `hint`
was an internal flag with no control.

**Fix.** `BaseLayer.sample` marks stand-in copy in the template and asset data; retyping the words clears
it. Export (and Thumbnail variants) names the layers that still hold it, and the button reads "Export
anyway" — a heads-up, never a disabled control. Properties has "Include in export" on every layer.
Choosing it sets `hintChosen`, so the older rule "retyping a hint clears it" cannot put back a layer the
user left out.

**Tests.** `canvas.test.ts`, `canvasStore.test.ts`, `templateTruth.test.ts` (every template text line is a
hint, a sample, or listed as ready to post), `ProjectIO.test.ts`, three E2E in `image.spec.ts`.

**Lesson.** **A rule that rewrites a flag automatically must know when the person has set that flag
themselves.** The moment an inferred state gets a control, the inference has to give way to it.

**Disposition.** Projects saved before this change carry no `sample` flag, so their untouched template
copy raises no notice; pre-round-55 mood-board references carry no `hint` and still export (they cannot be
told apart from the user's own pictures). No migration; "Include in export" is the way to leave one out.

### Follow-up — the tag on a layer the person excluded
- The layer list called a user-excluded ordinary layer a "hint" (an image a "reference"), the
  template vocabulary. `hintTag` reads `hintChosen` and says only "won't export" for those: the
  person knows what the layer is; the tag's job is the fact.

## 2026-12-22 — T-128: one field's blur ended another control's drag, so Ctrl+Z gave back half of it

**Symptoms.** In Video Studio, click into the clip-name box, then drag the speed slider: one Ctrl+Z left the speed
part-way through the drag (2.55x, not 1x).

**Cause.** `endGesture` cleared the one `historyKey` whoever called it. A slider fires its first `input` before the
focused control blurs, so that blur ended the drag that had just started. T-78 and T-125 moved single panels off
blur; the clip list, timeline and text overlay editor still had it.

**Fix.** `endGestureFor` in `src/shared/undoHistory.ts` ends a gesture only when the caller's key matches, and all
three stores' `endGesture` go through it. Each blur and Enter names its own key (`historyKeys` in `videoStore.ts`).
A call with no key still ends anything: that is a pointer or key release. Because the store now takes an argument,
release handlers are written `() => endGesture()`; passing `endGesture` straight to a handler would hand it the
event as a key, and the release would end nothing.

**Test.** `undoHistory.test.ts` and `videoStore.test.ts` (T-128), `video-core.spec.ts` "a speed drag begun from the
name field is one undo step"; red first.

**Lesson.** When a shared function is called by many controls, make the caller say which one it is. Fixing the call
sites one at a time left the next one broken.

## 2026-12-22 — T-126: typing a layer name took one Ctrl+Z per letter

**Symptoms.** In Stream Graphics, typing "Intro" into the layer name left five undo steps. Every typed field in the
Properties panel did the same.

**Cause.** T-78 taught the store to coalesce under a history key, but only the slider passed one. In Video Studio
the caption already coalesced, but one key covered a whole overlay and Enter never ended it.

**Fix.** Each typed field passes `layerId:field` and ends it on blur or Enter (not Enter in the multi-line Text
box, where it types a line). The end is scoped (`endFieldGesture`), so a late blur cannot split the slider drag
that just started, and changing the selection closes the edit even if the field unmounted without blurring.
Video overlay keys now name the field too.

**Test.** `canvasStore.test.ts`, `videoStore.test.ts`, `image.spec.ts` "a typed layer name is one undo step",
`video-core.spec.ts` "a typed caption is one undo step, and Enter ends it"; red first.

**Lesson.** **A test of undo has to know whose undo answered.** Ctrl+Z inside a text box is Chromium's own field
undo, which spans fields and put the name back on the broken build. Assert on the app's history from outside a
text field.

## 2026-12-22 — T-76: saving a picture already on the board said "Saved to" without saving

**Symptoms.** A second Save of the same search result toasted `Saved to "X"`; nothing was written. It also
left an undo step that undid nothing and emptied Redo.

**Cause.** `addToCollection` returned the board whether or not it added the picture, so the dedupe was
invisible to its caller and the panel and the store both assumed a write.

**Fix.** `moodboard:addItem` returns `{ collection, added }` (null still means no board). A duplicate toasts
`Already on "X"` and pushes no undo step. A flag rather than an item count compared in the renderer: main
decides it under the board's write lock, so two quick clicks cannot both read as added.

**Test.** `moodboard.test.ts` (two simultaneous saves), `referencesStore.test.ts` (no step, Redo kept),
`references.spec.ts` "saving a result with no board yet..." (both toasts, one item); all red first.

**Lesson.** **A call that may decline to write has to say so.** A "no-op" return shaped like success turns
every message and undo step downstream into a false claim.

## 2026-12-22 — T-125: a colour slider drag split into two undo steps, so Ctrl+Z gave back half of it

**Symptoms.** In Video Studio, drag Brightness, then click-drag Contrast: one Ctrl+Z left Contrast part-way through
the drag.

**Cause.** The grade panel ended the gesture on `onBlur`. The second slider fires its first `input` before the
focused one blurs. T-78 fixed this for audio and images and left the video panel. The blur was also hiding a second
fault: all four sliders and "Reset color" shared the key `grade:<clip>`.

**Fix.** The panel ends a gesture on pointer-up and key-up only. Each slider has its own key and Reset has none, so
neither can be merged into a neighbour's step when no release reaches the panel.

**Test.** `video-core.spec.ts` "dragging one grade slider right after another, or after Reset, is one undo step
(T-125)" (red against the blur version: Contrast Expected "1", Received "1.17"); `videoStore.test.ts` "gives each
grade slider its own step, and Reset another" (red: expected 2 to be 3).

**Lesson.** A drag test must press the track away from the thumb. A press on the thumb changes nothing until after
focus has moved, and the test passes against the broken code.

## 2026-12-22 — T-78: one slider drag filled the undo stack, and Ctrl+Z after it did nothing

**Symptoms.** In Audio Studio and Stream Graphics, one drag of a slider recorded a step per input event, so Ctrl+Z
moved the value one notch.

**Cause.** `patchChain`, `setSecondaryTrack` and `updateLayer` pushed history on every call. Two more faults sat
behind that. A slider keeps focus after a drag, and `undoRedoIntent` ignored Ctrl+Z from every `INPUT`, so the
keystroke right after a drag was dead. And closing the gesture on `onBlur` split drags: dragging slider B while
slider A has focus fires B's first `input` BEFORE A's `blur`, so A's blur closed B's gesture.

**Fix.** `recordStep` in `src/shared/undoHistory.ts` is the one history push for video, audio and canvas. Sliders
pass a key and call `endGesture` on pointer-up and key-up, not on blur. The hotkey guard now yields only to typed
fields; sliders, tick boxes and radios have no undo of their own.

**Test.** `audioStore.test.ts`, `canvasStore.test.ts`, `useUndoRedoHotkeys.test.ts` (red before the fix);
`audio.spec.ts` "dragging any mix slider is one undo step" (red with `onBlur` still wired: Expected "12",
Received "26") and `image.spec.ts` "one drag of the opacity slider is one undo step".

**Lesson.** A gesture ends when its own control is released, not when some other control loses focus. Test
coalescing by dragging one control right after another, not each on a fresh panel.

## 2026-12-22 — T-127: Ctrl+V still added a layer behind a dialog or coachmark

**Symptoms.** With a tour or a dialog open over Stream Graphics, pasting a picture dropped a new layer on the
canvas behind the scrim.

**Root cause.** The T-68 and T-75 guards went on the `keydown` handlers. Paste arrives as a `paste` event, on
its own window listener in `ImportPanel.tsx`, which asked nothing.

**Fix.** The listener returns early when `hasDialogClaim()` is true, before it reads the clipboard, so pasting
text into a dialog's own field still works.

**Test.** `tests/e2e/image.spec.ts` "T-127: Ctrl+V adds no layer under a tutorial coachmark or dialog, and
pastes once it closes". Red before the fix: `Layers (2)image.pngText` where the test wanted `Layers (1)`.

**Lesson.** A guard on keyboard shortcuts does not cover the other events a key can raise. When guarding a
studio against dialogs, check every window-level listener (`paste`, `drop`), not only `keydown`.

## 2026-12-22 — T-75: studio hotkeys reached the canvas under a tutorial coachmark

**Symptoms.** With a tour open over Stream Graphics, Delete removed the selected layer behind the scrim,
R/O/L/P switched the tool and Ctrl+Z rolled the document back.

**Root cause.** The T-68 guard asked `isModalOpen()`, and the coachmark is deliberately not a `Modal` so that
`?` stays live during a tour (T-72). One count was answering two questions.

**Fix.** `hasDialogClaim()` in `hooks/useFocusTrap.ts` reads the claim stack, which includes the coachmark.
The three studios' key handlers and `useUndoRedoHotkeys` ask it. `?` keeps its own rule.

**Test.** `tests/e2e/image.spec.ts` "T-75: studio hotkeys are inert under an open tutorial coachmark". Red before
the fix: `Layers (1)` where the test wanted `Layers (2)`.

**Lesson.** An exemption made for one key should not be inherited by every other reader of the same guard.
When a new kind of dialog is added, the question to ask is which claim each window handler reads.

## 2026-12-22 — T-77: a dialog left the whole studio readable behind it

### Bug (T-77) — `aria-modal` hid nothing from a screen reader

- **Root cause.** Every dialog said `aria-modal="true"` and relied on it.
  Chromium does not enforce that for a screen reader's browse cursor, so the
  Tab trap held the keyboard inside the dialog while the reader could still
  walk into the studio behind the scrim.
- **Fix.** The claim stack in `hooks/useFocusTrap.ts` sets `inert` on `#root`
  while any claim is live. `Modal`, the coachmark and the toaster portal to
  `document.body` so they stay outside it.
- **Test.** `useFocusTrap.test.ts` "the app behind a dialog is inert" (two
  claims, released in both orders; red: `expected false to be true`).
  `home-chrome.spec.ts` "T-77 the app behind a dialog or coachmark is inert"
  reads Chromium's accessibility tree through the lifecycle.
- **Lesson.** **An ARIA attribute describes; it does not enforce.** When the
  platform has the enforcing version (`inert`), use it, and drive it from the
  one place that already knows whether any dialog is open.

---

## 2026-12-22 — T-124: the GIF still ignored the clip's colour grade and text

**Symptoms.** A graded or captioned clip exported as a plain GIF. Auto zoom, hype shake and the watermark were
missing too.

**Cause.** T-120 moved Compile and Reframe onto `buildVideoFilter` and left `buildGifFilter` with its own chain
(speed, crop, scale). The GIF request carried four fields picked off the clip.

**Fix.** The GIF receives the clip and the watermark. `buildGifFilter` is `buildVideoFilter` with a GIF-shaped
preset (chosen width, height from the crop's shape, panel fps), then `fps` and the palette stages. The panel's
speed replaces the clip's, applied once. Overlay `sizePx` is output pixels on a 1080p-class frame, so it is scaled
by the GIF's short side over 1080; unscaled, a 48 px caption on a 480 px GIF is four times too big.

**Test.** `media.spec.ts` "a GIF runs the clip the user built" (red before the fix: `the graded GIF is still
coloured: expected 191 to be less than 12`; the text and watermark pixels are win32-gated), `gif.test.ts`,
`videoCropPayload.test.ts` for the IPC gate.

**Lesson.** When runners are moved onto one builder, move all of them, and check what each size in the recipe is
measured in before drawing it on a smaller frame.
## 2026-12-22 — T-116: the accessibility pass across the whole renderer

### Bug (T-116) — light-blue controls, invisible focus, state told by colour, fields with no name

- **Bug.** Checkboxes, sliders and scrollbars were Chromium light blue on the dark theme; most buttons had no
  focus ring and the filled button's was accent on accent; fields on cards had no visible edge; chosen
  buttons differed only by colour; 11 fields and one focusable area had no name; six-plus hand-drawn progress
  bars were mostly silent to a screen reader; "Show in folder" vanished on a timer; hover-only actions were
  invisible when tabbed to; dialogs announced two headings.
- **Root cause.** Every panel wrote its own field, bar and state classes, and nothing read them as a set.
  A guide line said focus rings were "baked into `.btn-*`", which covered neither raw buttons nor fields.
- **Fix.** One place for each: `color-scheme`/`accent-color` and a global `:focus-visible` in `index.css`,
  `.input`, `ProgressBar`, `useFocusHeadingOnRoute`, Modal's single heading, action toasts that stay until
  "Dismiss", `aria-pressed`/`aria-label` where named.
- **Test.** `tests/unit/inputClass.test.ts` (red: 54 bare fields) and `accessibleMarkup.test.ts` (red: 19 of
  20), `savedToast.test.tsx`, and E2E in home-chrome, references, video-core and video-pipelines.
- **Lesson.** **An affordance every control needs belongs in the stylesheet or in one component, with a test
  that reads the whole tree.** A convention that each file has to remember is followed by some files.


---

## 2026-12-22 — T-123: a kit with burned captions also shipped the .srt, and said it twice

### Bug (T-123) — captions drawn twice, and two toasts for one silent clip

- **Bug.** With "Burn captions into exports" on, the kit wrote captioned videos and the matching `.srt`; uploading
  both draws the captions twice. A clip with nothing said raised one toast from T-118 and another from T-122.
- **Root cause.** The burn step and the bundling step each looked only at "is there a transcript", and each
  reported its own outcome.
- **Fix.** The kit bundles the `.srt` only when burn is off, and one pure function
  (`kitCaptionsOutcomeMessage`) picks the single sentence, which rides on the success toast. The button's title
  says "with captions burned in" or "with a captions file".
- **Test.** `captions.test.ts`; `video-pipelines.spec.ts` "... the kit adds no .srt and says it once (T-123)"
  (red against the old build: `Talk.srt` was in the folder).
- **Lesson.** **Two ways of delivering one thing are a choice, not a pair.** When a second route to the same
  result is added, decide what the first one does when the second is on, and report the outcome from one place.

---

## 2026-12-22 — T-122: the Clip Kit's captions file was timed for the whole video

### Bug (T-122) — a 20-second upload whose first caption was due at 2:10

- **Bug.** The `.srt` bundled with a kit was a byte copy of the transcript, so its cue times belonged to the
  source video. Uploaded with a clip, captions showed late or never.
- **Root cause.** T-118 put burned-in cues on the clip's clock but the kit's copied file went through a second
  path (`captions:copySrtTo`) that knew nothing about the clip.
- **Fix.** The kit sends the clip's range and speed; main writes the cues through the same
  `shiftSrtToRange`. A clip with nothing said gets no file, and a toast saying so.
- **Test.** `captionsCopySrt.test.ts`; `video-pipelines.spec.ts` "the kit's .srt is timed for the clip...";
  `srtNotBundledMessage` in `videoJobs.test.ts`.
- **Lesson.** **A file that travels with a clip is on the clip's clock.** When a time conversion is added to one
  output, find every other output that carries the same times.

---

## 2026-12-22 — T-120 (+ T-105): Compile and Reframe made a different video from the clip the user built

**Symptoms.** A 2x clip compiled and reframed at 1x, sound included. Colour grade, text, auto zoom, hype shake and
the watermark were dropped; Reframe also ignored the manual crop. Two reframes of one source shared a file name.
The GIF panel's "over about 10 s" warning read source seconds, so a 20 s clip at 2x was warned about.

**Cause.** Each runner took a few fields of the clip (`startSec`, `endSec`, `cropRect`) and wrote its own graph. A
field added to a clip reached the platform export and nothing else. The speed rule had four copies.

**Fix.** Compile and Reframe receive the clip and call `buildVideoFilter`, the export's builder; speed goes to the
audio through `buildAudioSpeedFilter`; Reframe's position is the builder's `strip` argument, applied inside the
user's crop. Both follow the source's frame rate as an export does (Compile was fixed at 30). Reframe names its
file after the clip. `clipSpeed` (`shared/clip.ts`) is the one speed read. The GIF starts at the clip's speed
and the warning measures the GIF. The Compile card says what each clip loses, in the export grid's words.

**Test.** `media.spec.ts` "Compile and Reframe run the clip the user built", all five red before the fix
(`video ran 4.02 s`, `expected 193 to be less than 12` for the grade, `old-name (2).mp4` for the names,
`blue at x=10: expected 0 to be greater than 200` for the crop).

**Lesson.** Hand a runner the clip, not fields picked off it, and let one builder turn a clip into a graph.

## 2026-12-22 — T-117: names that repeated, outputs that overwrote, and checks that could be switched off

**Symptoms.** Exporting, making a GIF, compiling, reframing or compositing
twice replaced the first file (ffmpeg runs with `-y` and every name came from
the settings). Two clips could both be "Clip 2" (`clips.length + 1` after a
delete) and so export to one path. `video:exportBatch` checked neither the crop
nor the file name. `NODE_ENV=production` in the user's own environment turned
every `assert()` behind the IPC validators into a console warning.

**Fixes.** `uniqueOutputPath` (`main/ffmpeg/paths.ts`) adds ` (2)` before the
extension, used by every ffmpeg output and by the Clip Kit folder, whose
thumbnails and captions were overwritten the same way. `nextClipName` takes the
lowest number not in use. Since that can hand "Clip 1" to a clip made by hand,
the store remembers hand-added ids so a highlight scan never retires one.
`assert()` always throws.

**Also.** `addClipFromRange` (T-101) had no caller and is gone; its guards are
tested through `addScannedClip`. Raw colors (T-104) are out of the renderer and
`noRawColors.test.ts` keeps them out; artwork colors are its listed exception.

**Rules.** An output name derived from settings is not a new name: ask the disk.
A number derived from a list's length is not unique once things can be removed.
A guard must not read the user's environment to decide whether to guard. A
colour scanner needs its own positive cases: `\brgba(` misses the Tailwind
`shadow-[0_0_4px_rgba(…)]` form, because `_` is a word character.

### Follow-up — the preview test's "blank canvas" was still black
- **Root cause.** T-117 changed OutputPreview's letterbox from `#000` to `BG_BASE`, but the E2E
  helper that paints the "nothing drawn yet" reference kept `#000`. The "has a frame landed?" poll
  then passed on an empty canvas, the Reels snapshot was taken too early, and the TikTok comparison
  failed on every run (`Expected … Received …`, two different PNGs).
- **Fix.** The helper paints `BG_BASE` from tokens.ts, the same constant the component reads.
- **Lesson.** A test that encodes a colour must import the token, never a literal: the scanner
  that keeps literals out of `src/renderer` does not read the tests, so this is the one place a
  stale copy survives.

## 2026-12-22 — T-118: caption sizes were ten times what they read, and no export carried captions

### Bug (T-118) — giant captions, sentence-long cues, and no captioned vertical clip

- **Bug.** "TikTok bold" drew ~210 px text on 1080p and ~373 px on a 1080x1920 video, and the bottom margin
  put it under TikTok's buttons. A cue could be a whole sentence. Captions burned only into the original
  file; burning first and cropping afterwards cut the text off, so there was no way to make a captioned
  vertical clip.
- **Root cause.** libass reads an SRT against a 288-line script, and `force_style` numbers were passed
  through as if they were pixels (T-89 only relabelled them). The export graph had no subtitle stage.
- **Fix.** The stored size is pixels on the output (24-160) and `buildForceStyle` converts it, with the
  margin and outline, for the frame being written. Whisper's SRT is re-cut to at most six words a cue.
  "Burn captions into exports" adds `subtitles=` after crop, scale and watermark, on the clip's own clock at
  its speed; Clip Kit follows the same box.
- **Test.** Layer 5 "captions on exports (real ffmpeg, T-118)": bottom changes and top does not, text height
  in pixels on 1080x1920, cue timing at 2x, no cue in range, missing file. Against the old code the burn-in
  text measured 697 rows tall and the export was identical to the control (PSNR 99).
  `src/shared/captions.test.ts`, `videoBatchCancel.test.ts`, `video-pipelines.spec.ts`.
- **Lesson.** **A unit a library does not use is a conversion somebody has to write.** Relabelling a number
  explains the mistake to the user without fixing it. And a filter added to a graph that already moves the
  clock (`-ss`, `setpts`) must have its times converted: that is T-74 and T-81 again.

---

## 2026-12-22 — T-113: "+ Add text" made an export that could not run

### Bug (T-113) — default text was refused, controls did nothing, and keys and clips ignored the user

- **Bug.** "+ Add text" then Export, Clip Kit or Save project failed with `textOverlays[0] malformed`, and the
  autosave holding it was reported as damaged. The font menu changed nothing. Overlays were placed blind. A
  cleared watermark stayed saved, so Clip Kit kept stamping the old handle. Export with no folder only
  complained. A selected clip could not be previewed. Space, I and O worked only with focus inside the player,
  and the trim handles were tab stops with no keys. Neighbouring chat spikes came out as overlapping
  duplicates. Typing "64" into the text size gave 84.
- **Root cause.** The writer and the validator of one field never met (`'white'` against a six-digit hex
  rule). The filter hardcoded one font. The watermark was saved only inside `if (watermark)`, which a blank
  field never reaches. The spike merge compared a raw window start with a padded one, so at the default
  padding the test could not pass. Number fields clamped inside `onChange`.
- **Fix.** Default `#ffffff`, with a load-time rewrite of a saved `white`; the colour is a native picker, so
  an unusable value cannot be typed. `shared/fonts.ts` is the one font table for drawtext and the preview,
  and the preview draws each overlay at its place, size, colour and time. The watermark saves as typed. Export
  asks for a folder and carries on. Selecting a clip seeks to its In; "Play clip" stops at its Out. Transport
  keys are bound at studio level (`transportIntent`), trim handles are sliders, `findChatSpikes` merges by the
  gap between windows, and number fields hold a draft until blur or Enter.
- **Test.** `projectValidation.test.ts` "the `white` overlay colour", `filters.test.ts` "the overlay font
  reaches drawtext", `chatLog.test.ts` "findChatSpikes merging", `fonts`/`clampDraft`/`transportKeys` tests;
  `video-core.spec.ts` and `video-pipelines.spec.ts` "T-113: ..."; Layer 5 "T-113: an overlay in a
  non-default font".
- **Lesson.** A default value is input too: feed what the UI creates through the validator that will judge it.
  And a control the preview cannot show is a control the user sets blind.

## 2026-12-22 — T-109: the shell phoned home on launch and left the window unguarded

### Bug — every launch downloaded a spellcheck dictionary from Google

- **Bug.** Opening imagii, with no click at all, requested
  `https://redirector.gvt1.com/edgedl/chrome/dict/en-us-10-1.bdic`. It was first seen as two rejected
  connections in a proxy log during an E2E run, then confirmed with Chromium's own net log
  (`--log-net-log=net.json`) against the built app.
- **Root cause.** Electron's spellchecker is on by default and fetches Hunspell dictionaries from
  Google's CDN. **`spellcheck: false` plus `setSpellCheckerEnabled(false)` does not stop the download.**
  Electron 31.7 still requested the file with both set, on first and second launch. So did adding
  `disable-component-update` and `disable-features=OptimizationHints,MediaRouter`. Only
  `session.defaultSession.setSpellCheckerLanguages([])` made the request disappear.
- **Fix.** All three spellcheck settings, with the empty language list doing the work. The component
  switches were not added: they changed nothing.
- **Test.** `tests/unit/shellHardening.test.ts` pins all three calls. Re-check by running the built app
  with `--log-net-log` and grepping the file for `"url":"http`: the list must be empty.
- **Lesson.** **A setting named "disabled" is a claim about behaviour, so observe the behaviour.** For a
  local-first app the check is the network log, not the API name.

### Bug — a crashed, duplicated or misdirected window had no guard

- **Bug.** A renderer crash left a blank window. A second double-click during the portable exe's ten
  silent seconds ran two instances over one autosave. A file dropped outside a drop zone could replace
  the studio. The packaged app honoured `ELECTRON_RENDERER_URL`, kept the DevTools menu, allowed
  websockets and named itself and its Electron version in the user agent.
- **Fix.** Single-instance lock that focuses the open window; crash reload with a plain-language dialog
  (a second crash within a minute asks instead of looping); `will-navigate` allows only the page already
  loaded; a permission allowlist; no menu when packaged; dev-only `ws:` added by a `serve`-only Vite
  hook; `object-src`, `base-uri`, `form-action`, a no-referrer meta and a generic user agent.
- **Found while doing it, all three from trying the change rather than reading it:**
  - Allowing only `media` and `display-capture` broke every Copy button ("Write permission denied") while
    the toast still said "Copied". `clipboard-sanitized-write` is on the list too.
  - A crash mid-recording left the take's session open in the main process. The reloaded window did not
    know it, so quitting offered to discard the only copy. `releaseRecordingStreams` now closes it, keeps
    the file and the dialog says where it is.
  - Removing the default menu also removes Ctrl +, - and 0. They are handled in `before-input-event`,
    because losing text zoom is an accessibility regression.
- **Test.** `tests/unit/shellHardening.test.ts`, `src/shared/shellGuards.test.ts`,
  `recordingStream.test.ts` ("a renderer crash releases the take"), and `tests/e2e/shell.spec.ts`, which
  crashes the real renderer, starts a real second copy and tries to navigate away. Each E2E test was
  seen to fail with its guard removed.
- **Lesson.** **A guard added to the shell is a change to every feature behind it.** List what the app
  asks the platform for before refusing anything.

### Bug — the portable exe unpacked media binaries for other computers

- **Bug.** `asarUnpack` shipped `ffprobe-static`'s whole `bin/` (336 MB: macOS, Linux, 32-bit and 64-bit
  Windows), unpacked on every launch. Four dependencies with no import in `src/` shipped too.
- **Fix.** `files` negations keep `bin/win32/x64` only, and drop an extensionless `ffmpeg` left by a
  non-Windows install. `fluent-ffmpeg`, `@types/fluent-ffmpeg`, `music-metadata`, `file-type` and
  `pdf-lib` removed.
- **Test.** `shellHardening.test.ts` pins the globs and the dependency list. Inspected once with
  `electron-builder --win --x64 --dir` from Linux (a copy of `node_modules/electron/dist` with the binary
  renamed `electron.exe` as `-c.electronDist`, and `-c.win.signAndEditExecutable=false`):
  `app.asar.unpacked` is 61 MB and the only media executable in it is
  `ffprobe-static/bin/win32/x64/ffprobe.exe`. `ffmpeg.exe` is absent there only because `ffmpeg-static`
  downloads the binary of the installing machine; a Windows install has it. A `--linux` target is no use
  for this check, since it strips `.exe` files itself.

---

## 2026-12-22 — T-108: the Record studio could lose the take

### Bug (T-108) — a failed save deleted the recording, and so did the X, Quit and a second Esc

- **Bug.** A convert or copy that failed (disk full, a missing folder, an odd capture size) deleted the only
  copy of the take while the toast said "try again". Closing or quitting during a recording threw it away
  without asking. Esc stopped the recording and opened Save, and a second Esc closed that dialog and deleted
  the file. A kept WebM would not open in Video Studio. A webcam recording froze when imagii was minimised.
  A double-click on Start opened two recorders, and a closed game window recorded a frozen frame.
- **Root cause.** The temp file's lifetime was tied to the save *attempt* (`finally { unlink(tempPath) }`)
  rather than to the user's decision, and "Cancel" in an OS dialog was read as "discard". Separately:
  MediaRecorder streams its WebM, so it has no duration header or cues, and `copyFile` kept it that way; the
  compositor draws on `requestAnimationFrame`, which Electron throttles in a minimised window; Start had no
  in-flight state and the capture track had no `ended` handler; MediaRecorder's default is 2.5 Mbps.
- **Fix.** A session lives until the take is saved or discarded: `finalize` can be called again after a
  failed or closed save, and only a result, a mid-convert discard, `abandon` or an agreed quit unlinks the
  file. The post-Stop card stays up with Save/Retry, Show in folder and Discard (which asks), and survives
  leaving the page. Close and quit ask first, defaulting to "Keep recording". A kept WebM is remuxed with
  `-c copy` (`ffmpeg/remux.ts`). `backgroundThrottling: false`; a `starting` state; track `ended` stops the
  take; `videoBitsPerSecond` scales with capture size (`shared/recordingBitrate.ts`).
- **Test.** `recordingCancel.test.ts` / `recordingStream.test.ts` (temp survives a throwing convert, a
  failed remux and a closed dialog; `hasLiveRecording`; the quit confirm), Layer 5 "the remux gives a
  headerless recording a duration Video Studio accepts", and `record.spec.ts` (the card, Retry, the confirms,
  the closed window, close/quit).
- **Lesson.** **A temp file that is the only copy of the user's work is not a temp file.** Delete it on a
  decision the user made (saved, or said discard), never in a `finally`. And closing a dialog means "not
  now", not "destroy".

---
## 2026-12-22 — T-111: the mix bus dropped the voice, ran to the music's length, and failed on a muted mic

- **Bug.** Adding a second track made the voice 6 dB quieter and it jumped back when the music ended; a 4 s
  voice over a 12 s bed exported 12 s (4 s if ducking was ticked); a muted-mic take with Even volume failed
  with an ffmpeg error; the gain slider did nothing with Even volume on; compressor plus gain clipped; a
  re-attached screen recording with a 1 s cut came out 5.6 s from 10 s; Light noise reduction assumed the
  loudest noise; the loudness box could not take "-18".
- **Root cause.** `amix` defaults (`normalize=1`, and `duration=longest` asked for by name); loudnorm's
  "-inf"/"inf" passed through as measurements; `volume` sat before `loudnorm`; no limiter outside loudnorm;
  `setpts=N/FRAME_RATE/TB` on variable-frame-rate video; `afftdn`'s `nf` (where the noise is) used as a
  strength; a controlled number input coercing every keystroke. A mono mic was also panned to the centre of a
  stereo mix, 3 dB down per speaker.
- **Fix.** `normalize=0:duration=first` then `alimiter=limit=0.84:level=false`; a mono voice is copied to both
  sides before it is measured; non-finite measurements skip levelling and the panel says so; gain runs after
  levelling (after the mix too), then the limiter; `fps=` before `select` and an even-size stage; one noise
  floor (-30) with `nr` 8/14/22; the loudness box keeps text until it is left; targets are clamped to -70..-5.
- **Test.** `tests/integration/media.spec.ts` "audio mix bus, levels and re-attach (real ffmpeg, T-111)";
  `chain.test.ts`, `audio.test.ts`, `audioLufsClamp.test.ts`, `fixPatch.test.ts` (54 combinations); audio.spec.ts.
- **Lesson.** **A mixer's defaults are decisions.** Every level, length and channel choice a filter makes when
  nothing is said has to be said, and then measured on the output: the earlier mix tests read the music and the
  total loudness, never the voice beside silence.

## 2026-12-22 — T-107: filter graphs that changed a clip's length, dropped its text, or refused its frame

Seven faults in the ffmpeg commands, each reproduced against the bundled binary. All of them sat behind
green string-shape tests.

> **Bug** — (1) Auto Zoom turned a 3 s clip into 3.6 s of video (7.2 s from 60 fps) against 3 s of audio,
> and zoomed toward the top-left. (2) "Don't miss" broke an overlay or watermark; `%` was expanded and a
> newline drawn as `n`. (3) A 641x361 window capture could not be converted, captioned or used as a PiP
> base. (4) A rotated phone video was treated as landscape. (5) A longer PiP overlay ran on over a frozen
> base. (6) Burn-in copied Opus/PCM audio into MP4. (7) Burn-in progress was an invented number.
> **Root cause** — (1) `zoompan` restamps to 25 fps without `fps=`, and its `x`/`y` default to 0.
> (2) `\'` does not escape anything inside a single-quoted filter value. (3) libx264 with yuv420p needs even
> sides and only the preset-scaled paths guaranteed them. (4) ffprobe's `width`/`height` are the stored
> pixels; rotation is separate metadata that ffmpeg applies before the filters. (5) `-shortest` only
> compares OUTPUT streams, and the composited video is as long as its longest input. (6) `-c:a copy`.
> (7) `out_time_ms` is microseconds, and no duration was read.
> **Fix** — `fps=` before and inside `zoompan`, centred `x`/`y`. drawtext reads `textfile=` with
> `expansion=none` from a per-job file under `imagii-export`; only the path is escaped
> (`escapeSubtitlesPath`). One `EVEN_DIMENSIONS_FILTER` for convert, burn-in and PiP, which CROPS the spare
> line rather than resampling every pixel of a screen capture. `probeVideo` swaps the sides at ±90/270.
> PiP is bounded by `-t <base duration>`. Burn-in encodes AAC 192k. Progress is output time over the probed
> length, and absent when the length cannot be read.
> **Test** — `media.spec.ts` "T-107: ..." (nine cases, eight red before the fix; the shorter-overlay one is
> a guard), `filters.test.ts` "drawtext text goes through textfile=", `probe.test.ts`,
> `captionsProgress.test.ts` "progress is output time over the clip length".
> **Lesson** — Do not escape user text into a filter graph; give the filter a file. Assert the OUTPUT's
> duration for any filter that can restamp frames. Check that an "odd-sized" fixture really is odd: a 4:2:0
> `testsrc2=size=641x361` silently encodes as 640x360, and the first version of these tests passed against
> the bug because of it.

## 2026-12-22 — T-112 + T-98 + T-100: a job belongs to the app, not to the screen that started it

### Bug (T-112) — leaving a studio orphaned its job, and one panel's Cancel killed another's batch

- **Bug.** Start an export, look at another studio, come back: no bar, no results, no Cancel, and an idle
  Export button that started a second batch on top of the first. Clip Kit's Cancel also killed the Export
  panel's batch. Transcribe had no Cancel, import conversion had no progress or Cancel, a transcript that
  finished after the video was replaced attached to the new one, and audio extraction outlived quit.
- **Root cause.** Running, progress and job ids were `useState` in the panel, and progress listeners
  unmounted with it. Cancel was `video:cancelAll`. The extract child was in no registry.
- **Fix.** Job state lives in `useVideoJobs` / `useAudioJob`, with listeners registered once per app.
  These are SEPARATE stores, not a slice of the studio stores: autosave and global undo subscribe to the
  whole studio store, so a progress tick several times a second would keep resetting autosave's debounce.
  Cancel is `video:cancelBatch(batchId)`; transcribe and import have their own cancel IPC; a result for a
  video that is no longer open is dropped with a plain toast.
- **Test.** `store/videoJobs.test.ts`, `main/ipc/videoBatchCancel.test.ts`, `main/audio/extract.test.ts`,
  `cancelSentinel.test.ts`; E2E "running jobs (T-112 / T-98 / T-100)".
- **Lesson.** **State that outlives a screen must not be owned by it.** If main keeps working after a
  component unmounts, the renderer's record of that work has to keep living too.

### Bug (T-98) — Cancel clicked between jobs cancelled nothing

- **Bug.** Between two jobs of a batch, during a runner's probe, or during Clip Kit's thumbnails there was no
  child to kill, so the Cancel was lost and the work carried on.
- **Root cause.** Cancel meant "kill the running process". It was never remembered.
- **Fix.** Main latches the batch or job id; the loop checks it before each job, runners check
  `isCancelled()` after probing and before spawning, and frame extracts are killable by batch.
- **Test.** `videoBatchCancel.test.ts`, `leftovers.test.ts`; E2E lands the cancel inside the "job finished"
  send and asserts exactly one file.
- **Lesson.** **A cancel is a decision, not a signal to a process.** Store it, and check it at every point
  where new work would start.

### Bug (T-100) — half-written files, red "Canceled" bars, and internal ids on screen

- **Bug.** A cancelled or failed render left a broken file under the finished name; a cancel looked like a
  failure; the audio bar restarted at 0 between its passes; a cancelled burn-in froze at "Burning in… N%";
  "pcm_s16le", raw reframe phase ids and a raw SRT reason reached the user.
- **Fix.** `ffmpeg/partialOutput.ts` removes the file a cancelled or failed export, GIF, reframe, compile,
  composite or frame run created or rewrote. **Deliberate exception:** a file of the same name that the run
  never reopened (an earlier, finished export) is left alone, which is why the guard compares size and
  modification time. Canceled bars are neutral; the audio bar is continuous and labeled; the words are plain.
- **Still open.** Audio export (`audio/process.ts`) and caption burn-in (`whisperManager.ts`) do not yet
  delete their partial output, and an audio Cancel during the initial probe is not latched.
- **Test.** `leftovers.test.ts`, `shared/audio.test.ts`, `videoJobs.test.ts`; Layer 5 "cancelled work leaves
  nothing half-written"; E2E as above plus the audio export and waveform rows.
- **Lesson.** **Cleanup belongs to whoever created the file, and only for the file it actually touched.**

**T-100 follow-up (the "Still open" items above, closed).** Audio export, the re-attach (video and its
`.cleaned.wav`) and caption burn-in now go through `guardOutput`; before, each left the half-written file
under the finished name (`expected [ 'clean.mp3' ] to deeply equal []`, and the same for the other two).
The re-attach also deleted its intermediate unconditionally, so a Cancel during the probe removed an older
`.cleaned.wav` the run had never opened. Audio and burn-in Cancel are now latched for as long as the job
runs, so a click during the probe or between passes spawns nothing. The latch is released when the job
ends: the first version kept ids forever, and `cancelSentinel.test.ts` caught a reused id starting out
cancelled. The PiP panel's running state moved into `useVideoJobs`. The PiP runner also ignored the latch its IPC
handler had set, so a Cancel during the base video's probe was lost (`expected 'spawned 1' to be
'imagii:cancelled'`); it now takes `isCancelled` like the GIF runner. Tests: `leftovers.test.ts`,
`captionsProgress.test.ts`, `videoJobs.test.ts`; Layer 5 "cancelled work leaves nothing half-written".

## 2026-12-22 — T-110: project files and boards could reach the network unasked

### Bug — opening a shared project fetched whatever a layer pointed at
- **Root cause.** The validator checked that `imageCanvas.doc` was an object and never looked at a layer's
  `src`, which the canvas loads on open. An `https:` address is a tracking pixel; a `\\server\share`
  path behind `imagii-file:` goes over the network too.
- **Fix.** A layer picture is `data:` or a local `imagii-file:` path, else the project is refused with one
  sentence. The same round split T-115's single cap: save and autosave stop at 50 MB, load allows 100 MB,
  because older builds saved with no limit.
- **Test.** `projectValidation.test.ts`.
- **Lesson.** A file someone else wrote can name addresses. Allowlist the forms, do not spot the bad ones.

### Bug — a missing thumbnail quietly went online, and into the canvas
- **Root cause.** T-79 healed a cleared cache by loading the picture's original address, forever, and
  "-> Canvas" stored that address in the layer. The fetch also took `http:` and `file:` addresses.
- **Fix.** A placeholder instead. A save to the board, or "Refresh thumbnails", fetches the missing ones
  again (`https:` only). "-> Canvas" uses only the cached file, copied into `projects/assets` first so
  clearing the cache cannot empty a saved layer.
- **Test.** `moodboard.test.ts`, `searchValidate.test.ts`, E2E "a cleared thumbnail shows a placeholder…".
- **Lesson.** A silent fallback to the network is a network call nobody asked for.

### Bug — a `!g` search could be sent on to another company; a failed save said nothing
- **Root cause.** DuckDuckGo redirects bang queries and `net.fetch` follows. Separately, no save path had a
  `catch`, and a save into a vanished board returned `null` and was announced as "Saved".
- **Fix.** Leading `!`/`\` words are dropped and both hops use `redirect: 'error'`. Saves report through
  `reportFailure` with the board's name; a `null` save now throws.
- **Test.** `duckduckgo.test.ts`, `referencesStore.test.ts`, E2E first-save test.
- **Lesson.** "It did not throw" is not "it saved".

### The T-115 CORS wildcard
- `imagii-file:` now echoes only the app's own origin (`file://`, `null`, the dev server). Measured on the
  built app under Linux: the packaged page loads and exports a stored picture with no header at all, so
  the T-115 E2E does not prove the header is needed.

## 2026-12-22 — T-115 (with T-99): projects that saved but would not reopen, and loads that replaced work without asking

### Bug — "Project saved", then "Couldn't open that project"
- **Root cause.** Loading refused anything over 50 MB; `project:save` had no check at all, and pictures were
  stored inside the project as data URLs. Autosave hit the same limit and only wrote a console warning.
- **Fix.** One `PROJECT_MAX_BYTES` / `projectSizeRefusal` for load, save and autosave, measured on the bytes
  written. Save refuses before the dialog and says what to do; autosave says it once per session. Imported
  pictures over 2 MB are stored in `userData/projects/assets/<hash>` and referenced by `imagii-file:` URL.
  The protocol now sends `Access-Control-Allow-Origin`: the canvas loads layers with
  `crossOrigin="anonymous"` and would not show a stored picture without it.
- **Test.** `src/main/ipc/project.test.ts`, `src/main/autosave.test.ts`, `src/main/assetStore.test.ts`,
  `src/main/protocol.test.ts`, E2E "a project with a large imported picture saves small and reopens".
- **Lesson.** A limit on reading is a limit on writing. Put both on one constant and one measurement.

### Bug — a project pointed at a file the next launch deleted (T-99)
- **Root cause.** Extracted audio and converted imports were written to temp families that launch pruned by
  age, while autosaves and projects referenced them by path.
- **Fix.** They go to `userData/working/`, swept by REFERENCE (autosave, its backup, every project saved or
  opened, recent files) plus a 7-day grace; unreadable autosave or project index means nothing is removed.
  `userData/projects/index.json` remembers each project's files, so a moved project keeps them. Temp files
  from older builds are no longer pruned, since saved projects still point at them.
- **Test.** `src/main/workingFiles.test.ts`, `src/main/tempCleanup.test.ts`.
- **Lesson.** User data must never point into a temp family; delete by reference (T-79), never by age alone.

### Bug — a load replaced a studio's work, and opening a project kept the last one's
- **Root cause.** Only Close asked. Open project, Restore, "Edit in Video Studio" and "Clean audio" wrote
  straight over the stores, and `applyProject` skipped studios the file did not mention.
- **Fix.** `confirmReplaceWork` asks when a studio holds work; "Keep my work" has focus. Reloading the file
  already open just goes to it. Studios absent from a project reset to their defaults.
- **Test.** `replaceWork.test.ts`, `ProjectIO.test.ts`, `interactionWiring.test.ts`, E2E "T-115 loads".
- **Lesson.** `window.confirm` defaults to OK; a question about losing work needs its own default.

### Bug — the restore banner offered the current session, and playback stopped autosave
- **Root cause.** The banner re-read the autosave on every Home visit. The debounce had no maximum wait and
  every playhead tick restarted it.
- **Fix.** Offer only an autosave written before this launch, until answered. 30 s maximum wait; playheads
  and view settings do not schedule a save.
- **Test.** `autosaveSchedule.test.ts`, E2E "the restore offer is for the last session only".
- **Lesson.** A debounce without a ceiling is a way to never run.

---

## 2026-12-22 — T-119: presets that halved gameplay, and a kit that cut vertical video down to a strip

- **Bug.** Every export was `-r 30`, so 60 fps gameplay lost every other frame. There was no
  YouTube Shorts preset and the kit made a Short only from a vertical source. From a vertical
  picture the kit centre-cut X and Facebook to 16:9, keeping about a third of it, without a
  word. Kit thumbnails ignored the crop and came out at the source's size. The hook badge
  graded a scanned clip's first 3 s, which are the scanner's 5 s of lead-in.
- **Root cause.** The preset table held a fixed `fps`, a platform's usual shape was treated as
  its only shape, `extractFrame` was never given the clip, and the clip did not remember where
  the loud moment was.
- **Fix.** `maxFps` / `videoBitrateHighFps` and `encodeRate` (mirrored by the renderer's
  `exportFps`, so the grid prints the real rate); a `youtube-shorts` preset; kit jobs carry
  `keepShape` on X / Facebook for a vertical frame (crop or source) and skip YouTube 1080p;
  `extractFrame` takes the crop and a size; `Clip.peakSec` moves the hook window.
- **Test.** Red first: Layer 5 "a 60 fps source exports at 60 fps" (`Expected "60/1", Received
  "30/1"`) and "a kit thumbnail is 1280x720" (`[640, 360]`); `clipKit.test.ts` T-119 block,
  `frame.test.ts`, `HookIndicator.test.ts`.
- **Lesson.** **A preset's frame rate and shape are ceilings, not orders.** Ask what the
  source already has before replacing it, and judge "vertical" on the frame the export starts
  from, not on the file.


## 2026-12-22 — T-114: handles that never came, text the colour of the page, and a canvas that painted over its own panels

### Bug (T-114) — images could not be resized
- **Bug.** An imported picture had no handles, or the previously selected shape kept them. Handles also vanished after pressing R then V. They were Konva's default blue.
- **Root cause.** The image case handed `ImageNode` a throwaway `{ current }` object, so `nodeRefs` never held an image. The Transformer effect left the old node attached when the new one was missing, did not depend on `tool` (which remounts the Transformer), and ran before `use-image` had decoded the bitmap.
- **Fix.** Images register through `setNodeRef`; the effect always sets `nodes()` (empty when there is nothing or the layer is locked), depends on `tool` and on an image-ready counter. A resize is stored as width and height. Pictures and text keep their shape on a corner drag. Accent handles from tokens. A picture that would not fit the canvas is shrunk and centred.
- **Test.** `tests/e2e/image.spec.ts` "an imported image has handles the moment it lands..."; `canvasStore.test.ts` "a picture bigger than the canvas is fitted inside it".
- **Lesson.** **A node that appears after an async load is not there when the selection effect runs.** The loader has to say when it arrived, and "no node" must detach, not do nothing.

### Bug (T-114) — new text could be invisible or off the canvas
- **Bug.** "+ Add text" on a dark template drew text in the template's own background colour. On a 72px badge it landed at (120, 120), off the canvas.
- **Root cause.** A fixed fill (`BG_BASE`) and a fixed spot, both chosen for one white 1200x800 document.
- **Fix.** `inkForBackground(surfaceColorAt(doc, x, y))` picks the ink; a spot off a small canvas is moved onto it.
- **Test.** `src/shared/canvas.test.ts`, `canvasStore.test.ts`, E2E "new text is readable...".
- **Lesson.** **A default that depends on the document has to read the document.**

### Bug (T-114) — removing the last layer took the canvas and tools away
- **Bug.** Deleting the only layer dropped the user back to the template picker; there was no way to start blank.
- **Root cause.** "No canvas" was spelled `layers.length === 0`.
- **Fix.** The store carries `hasDocument`; "Blank canvas" offers streamer sizes and a custom one.
- **Test.** E2E "blank canvas: preset and custom sizes..."; `canvasStore.test.ts` "a canvas stays open".
- **Lesson.** **"Empty" and "absent" are different states; give them different values.**

### Bug (T-114) — rows and fields a keyboard or a mouse could not reach
- **Bug.** Layer and mood-board rows were `li onClick`. Line and pencil had no stroke controls; nothing had W or H. Names truncated to a few letters at 1280.
- **Root cause.** A click handler on a non-control, and a property panel gated on two layer types.
- **Fix.** The row name is a `<button aria-pressed>`; stroke fields for lines; W/H fields; a wider side column, two-line names, a short hint tag, wrapping rotation presets.
- **Test.** E2E "layer rows select by keyboard..." and `references.spec.ts` mood boards.
- **Lesson.** **If it can be clicked it needs to be a control.**

### Bug (T-114) — a 1024x640 window painted the canvas over Layers and hid Export
- **Bug.** Below `lg` the canvas covered the panels and Export was off screen with no scroll.
- **Root cause.** `min-h-[400px]` on the canvas inside an `overflow-hidden` root.
- **Fix.** No minimum; the root scrolls below `lg` or 720px tall and the canvas takes 60vh there.
- **Test.** E2E "a 1024x640 window..." and its 1008px twin (below `lg`), which scroll with the mouse wheel: `scrollIntoView` can scroll an `overflow-hidden` box and would pass against the bug.
- **Lesson.** **A fixed minimum inside a box that cannot scroll is content thrown away.**

---

## 2026-10-10 — T-96 + T-97 (round 57): a crop that stopped at the export grid, and a grid that judged the file instead of the picture

Both tickets are the stragglers of round 50. T-83 made a manual crop "the frame an export starts from" and
fixed `buildVideoFilter` and the grid's SHAPE check; a worker's report said the idea had not reached every
place that already knew a clip's crop. Neither bug produced a broken file or a red error: a GIF and a
compilation opened, played, and were the size they were asked to be, and a green "Great" was printed
beside a picture that would be scaled up 2x. Every one of those surfaces was telling the truth about a
clip it was not exporting. **This round touches ffmpeg filter graphs** (Compile's per-segment graph and the
GIF's), so `npm run test:media` was part of it (IMG-PREC); the transcripts are below.

### Bug (T-96) — a clip cropped to 9:16 was compiled and GIF'd at the full frame

- **Bug.** Draw a 9:16 crop, press Export GIF: the GIF is the whole 16:9 frame. Compile the same clip: the
  whole frame again, and anything that was not 16:9 (a 4:3 source, a phone recording) was STRETCHED to
  1920x1080 by a bare `scale=1920:1080`. The Export panel next to them cut the same crop correctly.
- **Root cause.** The crop-is-the-new-frame chain lived inside `buildVideoFilter`, so the only way for a
  runner to use it was to be a platform export. The two other runners that cut a clip out of a source were
  specified by what they TOOK: `video:concat` segments carried `{ startSec, endSec, name }` and
  `video:exportGif` took no crop at all, so there was nothing to apply and each built its own graph from
  scratch. T-83 grepped for callers of the function it was fixing; the bug was in the callers of the
  *concept* (a clip's crop) that were not callers of the function.
- **Fix.** The crop stages are one function, `cropToFrame(cropRect, source, targetAspect)` (filters.ts),
  extracted from `buildVideoFilter` byte for byte, with THREE callers (the T-82 `keepExpression`
  precedent): a platform export; `buildSegmentFilter` (concat.ts: the clip's crop, then a centered cut of
  it to the compilation's 16:9, then the same normalizing `scale`); and `buildGifFilter` (gif.ts: the crop
  first, then `fps`, `scale=W:-1` and the palette; `targetAspect: null`, because a GIF keeps the shape the
  user drew). The payloads carry the clip's `cropRect` (`CompilationPanel` per segment, `GifPanel`);
  `assertOptionalCropRect` (shared/validators.ts) refuses a string, `NaN`, a rect with no area or one
  outside the frame at the IPC boundary, before any ffmpeg is spawned — the numbers become `crop=` filter
  arguments. Main probes the source's size itself (a platform export does the same); an uncropped GIF
  starts no extra process and its graph is byte-for-byte what it was.
  **One behavior change beyond the ticket, flagged for the owner:** `cropToFrame` has no "only when
  cropped" branch (T-83: "the no-crop path is the same call with the whole source as the frame"), so an
  UNCROPPED segment whose source is not 16:9 is now cut to 16:9 around the middle instead of stretched. A
  16:9 source's graph is unchanged. By the usability tiebreaker a stretch is the worse default, and
  keeping it only for uncropped clips would mean drawing a crop of the whole frame changed the output.
- **Test.** Layer 5 (`media.spec.ts`, "a cropped clip compiled or GIF'd keeps its crop (real ffmpeg,
  T-96)"): a black 1920x1080 frame with a RED block every crop excludes and a white SQUARE at every crop's
  centre. Compile: a cropped segment beside an uncropped one for a 4:3 crop, a 9:16 crop and a 16:9 control
  — the cropped half contains no red at all, its white square is square (0.97-1.03), the hand-derived size
  (the cut's full width onto 1280) and centered, and the uncropped half still has its red (the control); plus
  an uncropped 4:3 source that comes out un-stretched. GIF: 4:3 and 9:16 crops come out in the crop's shape
  with no red, the marker square, and an uncropped GIF beside each still has the red. **Red-first against
  HEAD's ffmpeg sources, quoted:** `the crop excludes the red block, but 17956 red pixels came out` (compile,
  all three crops), `marker came out 240x180 (expected a 240px square)` (uncropped 4:3), `the crop excludes
  the red block, but 1154 red pixels came out` (GIF, both). Unit: `filters.test.ts` (`cropToFrame` in both
  modes, and `buildVideoFilter` starts with its stages for every preset), the new `concat.test.ts`
  (`buildSegmentFilter`) and `gif.test.ts` (`buildGifFilter`, an uncropped graph byte for byte, the crop's
  place after `setpts` and before `fps`), `validators.test.ts` (`assertOptionalCropRect`) and the new
  `src/main/ipc/videoCropPayload.test.ts` (both handlers refuse ten malformed crops before the runner is
  called, and pass a good one through). E2E (`video-pipelines.spec.ts`): "gif: the crop drawn for the
  clip reaches the GIF" (1:1 crop through the real Crop control -> a square GIF with no red; cleared ->
  320x180 with red) and "compilation: every clip keeps the crop it was drawn with" (Clip 1 cropped, Clip 2
  not: no red in the first 2 s, the red block back in the next 2 s). Both red against the HEAD build:
  `Received: 1600` / `Received: 58549` red pixels where 0 was expected. **Mutations**, python content
  replace, count==1, byte-identical restores: (a) `buildSegmentFilter` stops calling `cropToFrame`
  (concat.ts `b7dd46394526`) -> 6 unit reds and the 4 Layer 5 compile cases red (`17956 red pixels came
  out`), the 2 GIF cases and `gif.test.ts` green; (b) `buildGifFilter` stops calling it (gif.ts
  `4e9e1ea22828`) -> 5 unit reds and the 2 Layer 5 GIF cases red (`1154 red pixels came out`), compile
  green — the two paths are pinned independently; (c) each IPC gate removed (video.ts `e8704e671234`) -> 10
  and 11 named reds in `videoCropPayload.test.ts`.
- **Lesson.** **When a fix lands in one consumer of a shared concept, search for the other consumers of the
  INPUT, not of the function.** "Who else cuts a clip out of this source?" finds `concat` and `gif`;
  "who calls `buildVideoFilter`?" never could. Second: **assert what an output LEFT OUT.** A frame the
  right size and length is no evidence a crop happened; a colour that is present in the control and absent
  from the output is. The fixture needs a region the crop excludes, a shape that keeps its proportions, and
  the same call uncropped beside it, so a test cannot pass because the marker was never visible.

### Bug (T-97) — a quarter-frame crop was "Great" at 1080p, and a 2x clip was "Too long" at half its length

- **Bug.** The export grid's "picture is smaller than this output" check read the FULL source's size, so a
  crop a quarter of a 4K frame (1080p of picture) ticked for a 1080p platform said "Great" while the export
  scaled it up 2x. And every duration check (the grid's "Too long" and sweet-spot reasons, Clip Kit's
  long-clip question) read SOURCE seconds and ignored the clip's speed: a 6-minute range at 2x is a 3-minute
  file, and it was warned against Reels' 3-minute limit as though it were six.
- **Root cause.** `evaluateSuccess(platform, clipDuration, sourceWidth, sourceHeight, cropAspect)` took five
  numbers the CALLER had to get right, and T-83 corrected only one of them (the aspect, from `cropFrameSize`).
  The size and the length were the same kind of mistake, one argument over. `platformsOverLimit(durationSec,
  presets)` took a bare number for the same reason, so the kit's question and the grid's verdict agreed on
  the limits and not on what they were limits ON.
- **Fix.** The verdict takes the CLIP: `evaluateSuccess(platform, clip, sourceWidth, sourceHeight)` reads the
  frame through `cropFrameSize` (the one reading of "the picture an export starts from", used for the aspect
  and now the resolution check, in whole pixels so a crop drawn as a fraction does not fail by a rounding
  hair) and the length through the new `outputDurationSec(clip)` (the range divided by the speed, a
  missing, zero, negative or non-finite speed being 1x, as the encoder reads it). `platformsOverLimit(clip,
  presets)` takes the clip too, so the grid and the kit cannot disagree about the file's length, and the
  kit's question quotes that length ("This clip is 3:00"). The reason reads "The picture is smaller than this
  output — it will be scaled up and look soft" (it said "will be enlarged", and named neither the cause nor
  what the viewer would see).
- **Test.** Unit (`presets.test.ts`, `clipKit.test.ts`): a small crop of a big source is soft and the same
  source uncropped says nothing; each platform judged on its own size; a custom preset on ITS size; the
  whole-pixel rounding both ways; a probe with no size never throws; `outputDurationSec` at 0.5x / 1x / 2x
  and for a nonsense speed; and a limit walked at 0.5x / 1x / 2x against Reels' 180 s on both sides of the
  boundary (360 s at 2x is not over, 360.2 s is), for the grid, for Clip Kit, and for both against each other
  across all five platforms. Existing grid cases kept their assertions and moved to the clip signature.
  E2E: "a crop smaller than the output says the picture will be scaled up and look soft" (a 1920x1080 source;
  the 16:9 crop button -> YouTube "OK" with the reason, X and Facebook still "Great", cleared -> "Great"),
  "the grid judges the length of the file at the clip's speed" (a 300 s source: Reels "Too long" at 1x, gone
  at 2x with the 1:30 sweet-spot reason in its place, back at 0.5x), "a 9:16 clip over TikTok's sweet spot at
  1x is inside it at 2x" (OK -> Great), and "the long-clip question quotes the length of the file" (the kit
  asks about 5:00 at 1x and starts without a question at 2x). **Red-first against the HEAD build:** the
  YouTube tile never reached "OK" with the crop, Reels still read "Longer than the typical 3-minute limit" at
  2x, TikTok never reached "Great", and at 2x the kit raised the modal (its button never reached "Exporting 5
  platform versions…"); against HEAD's `presets.ts` / `clipKit.ts` the new unit file fails 30 cases (about
  half of them from the signature, which is why the mutations below are the discrimination proof).
  **Mutations** (byte-identical restores, `presets.ts` `6882f2883be6`): (a) the speed division dropped ->
  8 named unit reds across `outputDurationSec`, `evaluateSuccess` and `platformsOverLimit`, and 3 of the 4
  T-97 E2E cases red (the soft-crop case stays green); (b) only the resolution comparison reading the source's
  size again -> 4 unit reds and the soft-crop E2E red, every T-83 case green.
- **Lesson.** **Hand a verdict the thing, not the numbers read off it.** Five numeric arguments are five
  chances for the caller to read the wrong field, and each of the three bugs here (aspect, size, seconds)
  was one of them. The function that decides "does this fit" should be given the clip and read what it needs
  through the shared helpers, so a new property that matters (a speed, a crop) is one change in one place.
  And **a limit is a limit on the OUTPUT**: every threshold in the grid is about the file the person will
  upload, which is the clip's range at its speed, in the crop's frame.

## 2026-10-09 — T-92 (round 56): one name per idea, a plural that read wrong at 1, a button on a two-second toast, and a score that could not reach its own scale

One ticket from the content review, the last planned copy round of the wave. The thread
through all of it: the same fact was written by hand in several places (a studio's name, a
noun's plural, a button's label, a scale's top) and nothing made the places agree. The
sweep is wide (about thirty files); the five bugs below are the ones with a mechanism, and
the rest is held by `tests/unit/copyConventions.test.ts` reading every string a person can
see. **Nothing here touches ffmpeg**: no filter, argument or chain changed, so
`npm run test:media` was not part of this round (IMG-PREC applies to those changes only).

### Bug (T-92) — four names for the studio, five for a found moment, and a diary that was a log

- **Bug.** Stream Graphics was "Image Canvas" on Home's last-undo line, in the README,
  FOR_MIKE and HOW_IMAGII_WAS_MADE. A found moment was a "candidate", a "hype moment", a
  "Highlight N" and a "Chat hype N"; the chat panel was a "Chat highlight reel". The posting
  log was a "diary" in its toasts, errors and list header. Corners were "Top L / Bot R" in one
  panel and "Top left" in the next; "Rect" sat in the toolbar above a status line that said
  "Tool: Rectangle"; "copy", "+ clip", "open folder" and "✕ delete" were the lowercase
  outliers; the Player's "Safe zones" were crop guides.
- **Root cause.** A name was typed wherever it was needed, so there was no single place to be
  wrong in — and the E2E suite repeated each string a second time, which made the old name
  *load-bearing*: five assertions read `last: Image Canvas`, and one test pinned "Rect"
  against "Rectangle" in the same loop.
- **Fix.** `docs/BRANDING_GUIDE.md` gained "Copy conventions" (the canonical-name table,
  sentence case, the four destruction verbs, toast punctuation, voice, dismiss labels). The
  renderer was swept to it: Stream Graphics everywhere, Smart highlight finder / Chat spike
  finder / highlight / chat spike, Posting log ("Logged posts (N)" for the list), spelled-out
  corners and shapes, `Copy` / `+ Clip` / `Open folder` / `Delete`, **Crop guides**, hashtag
  packs named for people ("Instagram Reels, general", not `ig_reels_general`). Dialect: US
  spelling, and "check" a box, never "tick" it (the tutorials said "Tick" five times).
- **Test.** `tests/unit/copyConventions.test.ts` (new) parses every renderer source and runs
  its rules over the strings a person reads (JSX text, copy attributes and properties, toast
  and confirm arguments, the strings a JSX expression chooses between — never an identifier, a
  comment or a comparison): the retired names, `(s)`, unspaced units, cut-short words, "done"
  on a toast, British spelling, "tick", the first person, an exclamation mark, a lowercase
  button or panel header, a bare "Show" button, an "Esc" / "Done" dismiss button, a trailing
  period on a one-sentence result toast. Its discrimination block runs the scanner over the copy
  that shipped and over copy that must pass. **Run against HEAD's source it fails 35 ways**
  (`AutosaveRestore.tsx:138 [a result toast with a trailing period] "Autosave discarded."`,
  `PipPanel.tsx:57 ["done" as a completion word] "PiP done."`, `ChatHighlightPanel.tsx:111
  ["Chat highlight reel" …]`, `PipPanel.tsx:144 ["Top L" / "Bot R" …] "Top L"`…); green after.
- **Lesson.** **A name needs one owner and a scanner that reads what the screen shows.** A
  grep of the source cannot tell `'sustained-loud'` the id from `sustained-loud` the label,
  and a test that repeats a string freezes it — the fix for the second is the same as for the
  first: one table, one scan, and tests that find a control by what it is (its role and
  accessible name), not by a phrase that was a mistake the day it was copied.

### Bug (T-92) — "1 clip(s)", "Found 1 candidates", "5 msgs", "3 day(s) ago", "1 cut region(s)"

- **Bug.** Six hand-written plurals read wrong at 1 (and two E2E assertions pinned the
  wrong text: `'Close this video? 1 clip(s) and their edits will be discarded.'`). One more,
  `audioCloseMessage`, began its sentence in lower case ("Close this audio? your cleanup
  settings…").
- **Root cause.** `countOf` (round 50) existed; each site predated it or never met it.
- **Fix.** Every site goes through `countOf`: highlights, chat spikes, messages, clips, cuts,
  items, days, templates, running jobs. The audio close sentence capitalizes its list.
- **Test.** `copyConventions.test.ts` bans `\w(s)` in anything rendered and pins the
  `countOf(...)` call at each of the ten sites the review and the sweep found (a pin of the
  call, not the output — the output is `plural.test.ts`'s). The two E2E assertions that
  pinned the bug now pin the singular.
- **Lesson.** **A helper only prevents the bug at the call sites that use it.** The scan is
  what turns "we have `countOf`" into "no number meets a noun without it".

### Bug (T-92) — a success toast carried the only way on, and lasted two seconds

- **Bug.** GIF, picture-in-picture, reframe and compilation raised `toast.success` holding a
  bare "Show"; Record's held "Show" and "Edit in Video Studio". react-hot-toast removes a
  success toast after 2 s. Look away and the way to the file was gone. The completion verb
  was whatever the panel's author felt like: "PiP done.", "GIF saved.", "Vertical version
  saved.", "Clip kit ready".
- **Root cause.** Five hand-built copies of the same toast, none with a duration.
- **Fix.** `lib/savedToast.tsx`: `toastSaved(message, outputPath, extra?)` — one sentence with
  no trailing period, "Show in folder", `ACTION_TOAST_MS` (8 s). Messages are now "Saved the
  GIF", "Saved the picture-in-picture video", "Saved the vertical version", "Saved the
  compilation", "Saved your Clip Kit", "Saved 12.3 MB". The inline "Show" beside a finished
  Export / audio-export row is "Show in folder" too (one name for the control).
- **Test.** Unit, `savedToast.test.tsx`: the duration is `ACTION_TOAST_MS` (>= 8000), the
  toast's buttons are exactly `['Show in folder']` (and `['Show in folder', 'Edit in Video
  Studio']` for Record), and the button's click reveals exactly the path it was given.
  E2E (`expectRevealToast`): PiP, reframe, GIF and compilation each find "Show in
  folder" on the toast, wait 3.5 s (past the 2 s default), find it still there, press it,
  and assert the shell (stubbed in main, `tests/e2e/shellReveal.ts`) received exactly the file
  that was written. **Red-first against the HEAD build**: `Error: "Show" is still there 3.5 s
  later` for the GIF flow. `copyConventions.test.ts` fails on a bare "Show" button and pins the five panels
  to the helper.
- **Lesson.** **A toast is a notification, not a place to keep a button.** If an action is
  worth offering, it outlives the default; and a duration that lives in five call sites is
  five chances to omit it.

### Bug (T-92) — a bare "192" was saved as 192 bits per second

- **Bug.** The custom-preset form took "V bitrate" / "A bitrate" with no unit anywhere.
  ffmpeg reads a bare number as BITS per second, so the "192" a person meant as kilobits
  saved an audio rate nothing could hear, and "8000" video was 8 kbps. (Also: to ffmpeg a
  lowercase `m` is *milli*, and the validator accepted it — "8m" encodes at 0.008 bits/s.)
- **Root cause.** The form validated that a bitrate was *parseable* (T-50) and never asked
  what unit it meant.
- **Fix.** `normalizeBitrate(raw, kind)` in `shared/customPresets.ts`: a bare number is
  kilobits per second (the unit the field's own examples teach) and is saved with its `k`;
  a bare number over 100,000 is refused with the spelling that works ("5000000 is too big to
  be kilobits per second. Write 5M instead."); `m` becomes `M`, `K` becomes `k`; every
  accepted value passes `isValidBitrate`, the gate main applies again. The form writes the
  understood value back into the field, labels the fields "Video bitrate (e.g. 8M)" /
  "Audio bitrate (e.g. 192k)", and says what M and k mean. `formatBitrate` prints "8 Mbps" /
  "192 kbps" in the saved list (and reads a legacy bare number the way ffmpeg does).
- **Test.** Unit, red-first against a stub with today's behavior: **9 failed**
  (`expected { ok: true, value: '192' } to deeply equal { ok: true, value: '192k' }`,
  `expected { ok: true, value: '8m' } to deeply equal { ok: true, value: '8M' }`,
  `expected true to be false` for 5000000). E2E, red-first against the HEAD build: the saved
  file held `"videoBitrate": "8000"` where `"8000k"` was expected. Mutation: the auto-suffix
  returns the text unchanged -> 3 named unit reds, byte-identical restore (`ea70ebdb4a39`).
- **Lesson.** **A unit-less field needs a rule for its unit, applied at the door and shown
  back.** Normalize on entry, put what was understood on screen, and keep the strict gate at
  the trust boundary — the form is the friendly half, `validateExportJob` the safe one.

### Bug (T-92) — highlight scores stopped at 40 without a chat log

- **Bug.** The panel's score chip says "Combined score (0–100)". With no chat pasted, the
  chat and hype weights (0.4 + 0.2) multiplied zeros, so the loudest possible moment scored
  `1 x 0.4 = 40`. Every scan without chat topped out at 40 and read as mediocre. Its fallback
  reason was the scanner's own id ("sustained-loud").
- **Root cause.** A weighted average whose denominator was the sum of ALL weights, not the
  weights in play; the 0–100 was a label, not a property.
- **Fix.** `scoreHighlights` divides by the weights actually in play: audio alone when no
  chat messages exist, all three when any do ("chat present" means messages exist, not that
  they scored — a log that is silent at a moment weighs against it). The fallback reasons are
  "Loud peak" and "Long loud stretch"; the other reasons are capitalized.
- **Test.** Unit, red-first, 9 failed (`expected 0.4 to be close to 1`, `expected 2 to be less
  than or equal to 1`): an audio-only score IS the audio signal at every loudness, the old
  score was audio x 0.4 (pinned, so the change is visible), chat-present weights are
  unchanged, weights that do not sum to 1 still stay in 0..1. E2E: the rescoring test now
  walks 100 (no chat) -> 40 (chat that says nothing about this moment) -> 100 (chat that does)
  -> 100 (cleared). Mutation: drop the division -> 5 reds, byte-identical restore
  (`d36868c6f255`).
- **Lesson.** **A scale printed on the screen is a promise the arithmetic has to be able to
  keep.** And a test that pinned the broken ceiling ("= audio x 0.4") was the clearest
  statement of the bug anyone had written.

### Bug (T-92) — the export checkbox's name was a paragraph

- **Bug.** Round 50 (T-83) moved each platform's reason text *into* its `<label>` so it
  would be visible. A label is a name: a screen reader read "YouTube 1920×1080 OK Under the
  1-minute sweet spot · 25% of the picture's height is trimmed to fit this shape · Picture is
  smaller than this output — it will be enlarged, checkbox" for one tick box.
- **Root cause.** "Visible" and "associated" were treated as one decision; wrapping the
  text in the label achieved both and cost the name.
- **Fix.** The label wraps the checkbox and the platform's name (and the Custom tag) only;
  the size line ("1920×1080 · 30 fps" — the export IS 30 fps, and now says so; a custom
  preset shows its own rate) and the verdict sit beside it as the checkbox's description
  (`aria-describedby`). The label's `::after` is stretched over the card, so the whole
  tile is still one hit area; the input is lifted above it (`relative z-10`) because Playwright
  (rightly) refuses to click a box whose label overlay "intercepts pointer events".
  `PlatformInfo.fps` joins the renderer table, and `presetTablesInSync.test.ts` holds it to
  main's.
- **Test.** E2E, red-first against the HEAD build: `getByRole('checkbox', { name: 'YouTube',
  exact: true })` found 0 (the names were the paragraphs above); green: each of the five has
  exactly the platform as its accessible name and "1920×1080 · 30 fps" / the verdict in its
  accessible description, and a click on the size line still toggles it. The T-83 grid test
  finds a tile by the checkbox it holds (`[data-export-target]`).
- **Lesson.** **Say what a thing is called and what it is like in different places.** ARIA
  gives them different slots (name, description); visible text that is part of the
  description does not belong in the label to be seen.

### Bug (T-92 send-back) — a toast card caught the click meant for the button under it

- **Bug.** After the 8-second action toasts, `image.spec.ts` "emote pack: … ONE folder dialog"
  timed out clicking Export: `<div role="status">Emote pack saved (3 PNGs: 28, 56, 112)</div>
  from <div data-rht-toaster> subtree intercepts pointer events`, 56 retries over 30 s. A user
  could not press any control under a live toast.
- **Root cause.** react-hot-toast draws every card with `pointer-events: auto` (and its
  wrapper's `> * { pointer-events: auto }`), and pauses a hovered toast's timer — so a card over
  the Export button took the click, and a pointer resting on it kept the card alive. The
  emote-pack toast is a plain 2 s `toast.success`, not one of the 8 s toasts: **the same test
  fails against a clean HEAD build in isolation** (checked: `git archive HEAD`, same
  `intercepts pointer events`, same timeout), so T-92's 8 s duration made a latent bug four
  times longer rather than causing it. It passed in the full suite only because where the
  pointer rests moves with run order.
- **Fix.** `AppToaster`'s `TOAST_STYLE` sets `pointerEvents: 'none'` on every card (an inline
  style beats the library's class rule); the one control meant to be pressed opts back in
  (`pointer-events-auto` on the "Show in folder" / "Edit in Video Studio" buttons in
  `lib/savedToast.tsx`), which also keeps a toast up while it is pointed at. One place, so
  every toast shares it; no other toast has interactive content. The emote-pack toast stays a
  plain `toast.success` (it saved to a folder the user picked, but the image saves — "PNG saved",
  "Saved 4 thumbnails", the pack — have no reveal button, and their E2E asserts the exact text).
  Cost: a card can no longer be hovered to pause, so a long error toast is not held open by
  the pointer.
- **Test.** The failing emote-pack E2E goes green unchanged (32.8 s timeout -> 3.0 s).
  `AppToaster.test.tsx` pins `pointerEvents: 'none'` on the mounted element; `savedToast.test.tsx`
  pins `pointer-events-auto` on every button. E2E `expectToastClickThrough` (run on each of the
  four saved toasts) presses the toast's own padding and asserts the click landed on something
  that is not the toaster. **Mutation** (`pointerEvents: 'auto'`): the unit pin goes red
  (`expected 'auto' to be 'none'`), the emote-pack test times out (`intercepts pointer
  events`) and the GIF flow fails `the click reached the control under the toast, not the
  toast`; restore byte-identical (`da8ea4bfacc2`).
- **Lesson.** **A transient surface must never take input it does not need.** Duration and
  pointer capture multiply: lengthening a toast without making it click-through turned a rare
  2 s annoyance into an 8 s wall. And a test that passes only in a particular order is
  reporting the pointer's position, not the product's behavior.

### Smaller fixes with the same root

- **Dismiss labels** were Esc, ✕, Close, Done and Cancel across five dialogs. Every dialog
  with nothing to decide now has ONE dismiss control reading "Close": the shortcuts overlay
  (its Esc hint is its footer), Templates (the footer "Cancel" went — it duplicated the
  header's), Custom export presets (the footer "Done" went), Thumbnail variants, the audio
  wizard. A dialog that asks a question keeps its verb + "Cancel".
- **Destruction verbs** crossed between a button and its confirm: the preset list said
  "Remove preset" and asked "Delete preset"; Layers said "Delete" while the shortcuts dialog
  said "Remove"; the autosave banners said "Discard" and "Clear" for one call. Delete = a
  saved thing (asks first), Remove = an item in what you are editing (undoable), Clear =
  emptying what stays, Discard = something never saved. The posting-log entry's delete (which
  had no confirm and no undo) now asks.
- **Compilation hid until the second clip**, so nobody with one learned it existed; the card
  now always renders and says "Add a second clip to compile." with its button disabled.
- **Jargon and units:** the hook badge's tooltip no longer says "LUFS"; the player reads
  "30 fps · video h264 · audio aac"; GIF width and frame rate carry "px" and "fps"; PiP
  fields say "(px)"; the chat panel's "Bucket sec" / "Pad sec" are "Spike window (s)" and
  "Extra seconds around each clip"; the color panel says its sliders have no preview.
- **Test.** `copyConventions.test.ts`, E2E assertions beside each panel, `units.test.ts`
  for `formatFps`, `interactionWiring.test.ts` for the Close and Clear pins.
- **Lesson.** **One concept, one control, one word.** Two buttons that dismiss one window
  are two chances to disagree; the cheaper fix was deleting one.

## 2026-10-09 — T-90 + T-91 (round 55): a summary that was not what Apply did, a preset that carried last week's cuts, and a "saved" toast raised before anyone had saved

Two tickets from the content review. T-90 is Audio Studio saying one thing and doing
another in four places (the wizard's list, the presets, the loudness picker, the AAC
export), plus the engineer's vocabulary the panels were built from. T-91 is Stream
Graphics promising things its pixels did not keep (a "saved" toast, a "9:16" well, a
facecam hole that shipped in the file). Same root both times: a sentence and the
code under it were written separately and nothing made them agree.

### Bug (T-90) — the wizard's list was its own arithmetic, and "Start over" closed the dialog

- **Bug.** The Fix Wizard's last card printed "Highpass + 60 Hz hum reduction: off" for a
  talking recording in a quiet room, and Apply then switched the highpass ON. "Start
  over" closed the dialog (Close's job). The card said "I'll set".
- **Root cause.** The list was computed inline in the JSX from the answers
  (`noise !== 'none'`); the settings were computed in `applyResult` from the answers
  (`noise !== 'none' || use === 'voice'`). Two derivations of one decision, one line
  for what are two settings.
- **Fix.** `audio-studio/fixPatch.ts` (new, pure): `fixPatch(answers)` builds the patch
  ONCE; `fixSummary(patch)` renders one creator-words line per setting FROM that object
  ("Quieter background: on (aggressive)", "Low rumble removal: on", "Hum removal: off",
  "Softer harsh 's' sounds: on", "Even volume: on (target −16)"); the component builds
  the patch once and hands the same object to both the list and `patchChain` — the T-82
  `keepExpression` precedent. `restart()` resets the steps and answers and keeps the dialog
  open; `close()` (Close, Esc, scrim, Apply) resets and closes. The card speaks as imagii.
- **Test.** Unit: `fixPatch.test.ts` runs all 18 answer combinations and holds each line
  to the patch field it describes, pins the quiet-room-voice case, and shows that changing
  one patch field changes exactly its line. `interactionWiring.test.ts`: one `fixPatch(`
  call in the component, no `answers.backgroundNoise` read there, Start over bound to
  `restart` which never calls `onClose`. E2E (`audio.spec.ts` "Fix Wizard…"): Start over
  leaves the dialog open on question one (and a different run gives a different summary);
  the voice-in-a-quiet-room card says rumble on / hum off and the panels agree after Apply.
- **Lesson.** **If a screen shows what will happen and a button does it, they read one
  object.** A summary computed beside its action is a second implementation that happens to
  agree today.

### Bug (T-90) — a cleanup preset carried one recording's cuts and music

- **Bug.** "Save current" wrote the whole chain, so a preset saved on Monday held Monday's
  cut times and the path to Monday's music, and Apply put both on Tuesday's recording.
- **Root cause.** A preset was typed as a `ChainSpec`; the chain is cleanup settings AND
  that recording's edit (`cutRegions`, `secondaryTrack`), and nothing separated them.
- **Fix.** `@shared/audioPreset`: `CleanupSettings = Omit<ChainSpec, 'cutRegions' |
  'secondaryTrack'>` and `cleanupSettings(chain)`. Main's `savePreset` writes it (so the cut
  times and the music path never reach disk), `parseChainPreset` normalizes through it (so a
  file an older build wrote is read back without them), and the panel's Apply patches
  `presetPatch(p)` = `cleanupSettings(p.chain)`. `ChainPreset.chain` is typed
  `CleanupSettings`. The panel says what a preset keeps. `savePreset` / `deletePreset` sit in
  a `try` and route a failure through `reportFailure` (they were unhandled rejections).
- **Test.** Unit, red-first: `audioPreset.test.ts` and `PresetPanel.test.ts` (an OLD-SHAPE
  fixture applied through the real store) failed 6 ways against today's whole-chain
  behaviour (`expected [ { startSec: 400, endSec: 450 } ] to deeply equal [ { startSec: 3,
  endSec: 4.5 } ]`, `expected { …(5) } to be null`); `presets.test.ts`: the file on disk has
  no `cutRegions`/`secondaryTrack` and does not contain the music's name, and listing an old
  file drops both. E2E: save with a cut and a music bed on screen (file has neither), apply
  (this recording's cut and bed untouched); an old-shape file on disk applies its cleanup and
  nothing else; ENOSPC from main's handler toasts "Couldn't save that preset. Your disk is
  full…" and keeps the typed name. The three E2E fail against the HEAD build.
  Mutation: `savePreset` stops stripping -> the named `presets.test.ts` case, byte-identical
  restore (`d45c57e88bc9`).
- **Lesson.** **Type the thing you mean to keep.** A preset typed as the whole chain keeps
  whatever the chain holds next year; the narrower type turns "what belongs in a preset"
  into a compile error instead of a review comment. And fix BOTH ends: stop writing it, and
  stop believing the old files.

### Bug (T-90) — the loudness picker could not stay on its second −14 row

- **Bug.** YouTube/Spotify and TikTok/Reels were two rows with the same −14. Choosing the
  second wrote −14, the picker looked the number up, found the FIRST row and snapped back.
- **Root cause.** A select whose value is `find(target)` over a table with a duplicate key.
- **Fix.** One row per distinct number ("YouTube, Spotify, TikTok, Reels (−14)"); the table
  is exported. The developer note ("fixed at −1.5 dBTP this round") became the creator
  explanation; `loudnorm`, `LUFS` outside parentheses, `highpass`, `de-ess`, `sidechain` and
  `mux` left every string a user reads.
- **Test.** `LevelsPanel.test.ts`: every row survives the round trip (the property that rules
  the class out), one row per number. `tests/unit/audioStudioCopy.test.ts` reads the audio
  studio's syntax trees (JSX text, attribute values, toast arguments, copy-named properties —
  not identifiers) for the banned words, and proves on a bad snippet that it discriminates.
- **Lesson.** **A lookup that inverts a table needs a table with unique keys — and a test
  that round-trips every row.** And a vocabulary rule is only a rule if a test reads the
  strings the user reads.

### Bug (T-90) — 60 Hz only, AAC as a bare `.aac`, and a re-attach export that threw before its dialog

- **Bug.** Hum removal was fixed at 60 Hz (a notch at the wrong grid removes nothing). The AAC
  option saved a raw ADTS `.aac`. And, found while writing the m4a test: **every export from a
  video threw before the Save dialog opened** — the Export panel asks `audio:suggestOutputName`
  and `audio:pickOutputFile` for the format `mp4` when "Re-attach to video" is ticked (the
  default), and both validated against the four audio formats only. The call was outside any
  `catch`, so the button looked fine and did nothing.
- **Root cause.** The format set was named once for exports and reused for save dialogs that
  take a fifth value; Layer 5 drove `runAudioReattach` directly, so no test ever went through
  the IPC the button uses.
- **Fix.** `ChainSpec.humHz?: 50 | 60` (absent = 60, so every saved project and preset means
  what it meant); `humFrequency()` accepts only the literal 50 and returns 60 for anything else,
  because the value is interpolated into a filter string. A "Power-line frequency" picker
  appears with hum removal and relabels the box. `AUDIO_SAVE_FORMATS` adds `mp4`;
  `audioFileExtension('aac')` is `m4a`, used by the dialog's filter, the suggested name and the
  Export panel's label "AAC (.m4a)". The codec arguments are unchanged — only the container
  around them. The save is wrapped and reported. Phase names are plain words ("Measuring
  loudness…", "Rendering…", "Attaching to video…"), and the first phase is the measuring pass
  when loudness is on. With parts removed, the panel says the picture is re-encoded.
- **Test.** Layer 5, red-first: "hum removal notches the mains the user chose" exports a pure
  tone at 50, 60, 100, 120 and 1000 Hz through each setting and asserts the tone's own level —
  against the fixed-60 chain it failed `50 Hz setting should remove the 50 Hz tone (dropped
  0.1 dB)`; "AAC exports as a real .m4a container" asserts the codec is still aac at 48 kHz,
  `format_name` contains `m4a`, the file opens `ftypM4A `, and the same encode named `.aac` is
  headerless `aac`. Unit: `chain.test.ts` (graph per setting, a hostile `humHz` can never reach
  the string), `audioSaveFormat.test.ts` (the real handlers: `aac` -> `.m4a`, `mp4` opens a
  dialog — 4 cases fail against HEAD, 2 of them the mp4 rejection). E2E: the AAC option asks for
  and writes a real m4a; a video drop exports through Re-attach with a cut, the picture and
  sound both shorter, and the phase label reads "Attaching to video…"; a saved preset carries
  `humHz: 50`.
- **Lesson.** **Test the path the button takes, not only the function it eventually calls.**
  The re-attach job was proven for a year; the call that reaches it was never made. And a
  setting that becomes part of a command string is validated at the string, not only at the
  edge.

### Bug (T-91) — "PNG saved" was raised before any dialog had answered

- **Bug.** Export, the emote pack and the variants dialog clicked a hidden `<a download>` and
  toasted success in the same tick. A canceled Save dialog still got "PNG saved"; the emote
  pack meant three dialogs; "Save all 4" said "Saving 4 variants…" first.
- **Root cause.** `<a download>` hands the file to the browser and reports nothing back, so the
  renderer had nothing to wait for — and the E2E harness drove it through `will-download`,
  which cannot be canceled from a test, so the cancel path was unreachable by construction.
- **Fix.** `image:save` and `image:saveMany` (main/ipc/image.ts): main opens the native Save
  dialog (or ONE folder picker for a set) and writes the bytes, answering only afterwards —
  the path / `{dir, count}`, or `null` for a cancel. The renderer toasts success on a non-null
  answer, says nothing on `null`, and routes a rejection through `reportFailure`. The data URL
  is untrusted now: `main/imageSave.ts` requires the declared format's magic bytes, caps the
  size before decoding, and reduces names to a safe leaf. The emote pack is one folder picker
  writing three files; Scale is disabled for it with the reason on screen. "Save all (3 +
  original)" and "Saved 4 thumbnails" replace the count that did not match "Generate 3".
- **Test.** E2E, red-first against the HEAD build (a canceled download still toasted):
  `TOASTS=["PNG saved"] COMPLETED=[]`. New: a canceled Save writes nothing and raises no toast;
  saved raises it only once the file exists; an unwritable folder is "Export failed…" and never
  "saved"; the emote pack is one folder dialog and no Save dialog; Save all is one folder
  dialog, canceled then saved. Unit: `imageSave.test.ts` (magic bytes, oversize, names that
  climb out of a folder), `image.test.ts` (the real handlers with dialogs stubbed: a cancel
  writes nothing, one bad file refuses the whole set before the picker),
  `interactionWiring.test.ts` (no `.download =`, a toast only after `saved === null` is checked).
- **Lesson.** **A success message belongs after the thing it reports, and the only way to know
  is to be the one who did it.** If a component cannot find out whether the save happened, it
  must not say it did — move the save to where the answer is. And a test that cannot reach the
  failure branch is not a test of it.

### Bug (T-91) — guidance baked into the file: facecam holes, placeholders, safe-area frames, references

- **Bug.** The "Facecam hole" (a tinted rect), "Facecam goes here", "Drop face here",
  "@yourhandle", "NOW PLAYING · Game name", the channel banner's safe-area frames and the
  mood-board reference at 40% opacity were ordinary layers: all of them exported into the PNG a
  streamer posts, with nothing saying they would.
- **Root cause.** The document model had no notion of a layer that is for the editor. The T-53
  `chrome` mechanism hid whole Konva LAYERS, and a document is one layer.
- **Fix.** `BaseLayer.hint?: boolean` (absent = exports, so every saved project is unchanged);
  `asHint()` in the template data; Canvas names a hint's node `hint`; `captureDocument` switches
  off `stage.find('.hint')` beside the chrome layers and restores each node's PRIOR flag in the
  `finally`; the Layers panel tags a row "hint — won't export" / "reference — won't export"
  (text, not only a colour); `makeReferenceLayer` flags the mood-board picture. **Retyping a hint
  text layer clears the flag** (`applyLayerPatch`): "@yourhandle" is a placeholder only until the
  user types their own, and an export that dropped what they typed would be worse than the bug.
- **Test.** Pixel, red-first against HEAD: the probe inside the face guide read `{r:76, g:26,
  b:24}` against a `{36, 22, 20}` background; green now, with a positive control (the accent
  bar's red is in the same file), and an overlay's facecam hole is alpha 0 where it was 26.
  `ExportDialog.test.ts`: hint nodes hidden for the capture and restored, including one that
  was already off and when the capture throws. `canvasStore.test.ts`: moving keeps a hint, new
  words clear it, a duplicate keeps it. `templateTruth.test.ts` holds EVERY template and asset to
  the rule (every guide and `@yourhandle`/`Game name`/`goes here` text is a hint; nothing else is;
  a card with a guide says it does not export). `references.spec.ts`: the reference row carries
  its tag and the exported pixel under the faded picture is plain white. Mutations: the strip
  made pass-through -> 3 unit + 2 E2E reds (`ExportDialog.tsx`, `10684d4ee9bc`); retyping stops
  clearing the flag -> 3 unit reds + the typed-handle E2E (`canvasStore.ts`, `be34a4653048`).
  Both restored byte-identical.
- **Lesson.** **When the editor has things the output must not, give the model a word for
  them.** An enumerated exclusion (the `chrome` tag) scales; "remember to delete the hint" does
  not. And the escape from a rule that hides things is a rule about when they stop being hidden.

### Bug (T-91) — cards that described a different asset than the data beside them

- **Bug.** The Twitch "video-player / offline banner" was 1200×480, Twitch's PROFILE banner size
  (the offline screen is 16:9). The 4K thumbnail was sold for "crisp shorts" (it is 16:9; a Short
  is vertical). The square clip card promised a "9:16 video well" and drew a 13:20 one (520×800).
  The lower-third said "drop into recordings" of a PNG imagii cannot lay over a video. A
  gradient bar was a flat colour.
- **Fix.** Descriptions rewritten from the data: sizes first, destinations named ("transparent
  PNG for OBS", "for OBS or your editor", "the banner on your Twitch channel page. Not the 16:9
  offline screen", "16:9, so not for vertical Shorts"); the Twitch template is "Twitch · Profile
  banner" (id kept — saved projects address it). The clip card's well is now 450×800 (exactly
  9:16, centered), because the promise is a sensible one and the data was the part that was off.
  The export panel shows `Output: WxH` from the capture's own arithmetic (floored, as Konva's
  canvas is) and a soft note when a 16:9 non-transparent export is bigger than 1280×720.
- **Test.** `templateTruth.test.ts` table-checks all 21 cards (12 templates, 9 assets): every W×H a card states is its own
  (or YouTube's, if it says YouTube), a card that says 9:16 has a 9:16 rect, nothing sells 16:9
  for Shorts, transparent docs say PNG for OBS. `ExportDialog.test.ts`: `outputPixels` and
  `thumbnailSizeNote` tables. E2E: the readout moves with Scale and the note appears at 2×.
- **Lesson.** **Copy that states a number must be generated from, or checked against, the thing
  it is a number of.** A table-check over every entry is cheaper than finding the next one.

**Found, not fixed (round 55).** (1) Other sample copy still exports unflagged — "YOUR TITLE
HERE", "Your Name", "TUTORIAL", a schedule line — by ruling (design copy the user rewrites); an
unedited one ships. (2) There is no way to keep a hint layer in the export except deleting it
and drawing a copy, or retyping a text one; a "export this layer anyway" control was not asked
for. (3) Projects saved before this round keep their mood-board references as ordinary layers
(no `hint`), so they still export; no migration was written. (4) `ChainSpec.hum60` now means
"hum removal on" at either frequency; the name is stored in projects, so it was kept. (5) The
audio export progress for the measuring pass is `out_time` over the source duration — a real
measurement, but the second pass restarts the bar at 0.

## 2026-10-09 — T-88 + T-89 (round 54): a hint that pointed at the wrong button, a Cancel that ate the take, and a "px" that was not pixels

Two tickets from the content review, one root: the product said a thing — a
button name, a status line, a dialog title, a unit, a percentage — and nothing
held the thing to what the code did. Both are fixed by making the code and the
sentence come from the same place, and by testing the sentence.

### Bug (T-88) — Record's recovery path did not recover, and its save copy lied about three states

- **Bug.** "No microphone found. Click 'Refresh sources' after granting
  permission." — but Refresh re-listed screens and windows only; the device
  lists loaded once, on arrival, and never again. They came from ONE
  `getUserMedia({ audio: true, video: true })` probe, which rejects if ANY
  requested kind is missing, into a `catch` that said nothing — so a streamer
  with a microphone and no webcam (the common case) read "No microphone found".
  The native save dialog was titled "Save recording" while its Cancel button
  threw the take away. The card after Stop said "converting and writing to
  disk…" with Convert to MP4 OFF (nothing converts), drew a progress bar that sat
  on its 2% floor, and offered "Discard recording", which in that state called a
  cancel with nothing behind it and did nothing at all.
- **Root cause.** Four unrelated strings had each been written once, for the
  case the author was looking at, and never re-read against the others. The
  hint named a control by what it USED to do; the combined probe was a
  convenience that made two independent questions one all-or-nothing answer;
  the dialog title was the verb for the happy path; the card was one sentence
  for three states.
- **Fix.** `modules/record-studio/devices.ts` (new, pure): `scanDevices` probes
  the microphone and the camera SEPARATELY and releases each probe stream at
  once, then lists a kind only if its own probe succeeded (a device Windows will
  not let the app open is not offered, even though the enumeration names it);
  `reconcileDeviceId` drops a pick for a device that has gone (T-69's rule for
  screens, applied to devices); `noDeviceHint` is the one sentence for both
  hints — "No microphone found. Plug one in, or allow microphone access in
  Windows privacy settings, then click Refresh sources." — naming the two real
  recoveries and the button. "Refresh sources" now runs `chooseSource()` AND
  `refreshDevices()`; only the newest scan may write state, because two clicks
  now start two scans. `modules/record-studio/saveCard.ts` (new, pure): the
  card's status line, bar and Discard availability per state — converting
  (bar, Discard live), plain WebM copy ("saving to disk…", no bar, Discard
  disabled with the reason on screen), a discard in flight ("Discarding the
  recording…"). `RecordStudio` keeps a `discarding` flag so the button cannot be
  clicked twice, and re-enables it if the click found nothing to kill.
  `ipc/recording.ts`: the dialog title is "Save recording (Cancel discards it)".
  A save that rejects with the cancel sentinel is announced as the calm
  discard, not a red "Save failed" (main already answers a killed convert with
  `null` since T-44; the sentinel is the same fact in rejection form).
- **Test.** Unit: `devices.test.ts` (18) drives `scanDevices` against a fake
  `mediaDevices` that behaves like the real one where it matters — a request for
  a missing kind rejects, and a request for several kinds rejects if ANY is
  missing — so the test is the machine and a combined probe fails it.
  `saveCard.test.ts` (6): Discard is offered in exactly one state; "converting"
  appears only with Convert on. `recordingCancel.test.ts`: the dialog's options
  object carries the title (MP4 and WebM), and Cancel then resolves `null` and
  reaps the take, so the title's claim is true. `interactionWiring.test.ts`:
  the button is wired to the function that does both jobs, no
  `audio: true, video: true` literal, Discard is gated on the card. E2E
  (`record.spec.ts`): "Refresh sources re-scans the microphone and camera, not
  just the screens" — a spy in the page counts the scan through the click, then a
  camera is plugged in and unplugged by stub; "a microphone and NO camera: the
  mic is listed and only the camera warns"; "a WebM take: the card says "saving",
  has nothing to stop, and the dialog title warns that Cancel discards" (the
  stubbed save dialog now records its options and can be held open, which is
  what makes the card assertable at all); "a save that comes back as the cancel
  sentinel is a discard, not "Save failed"" (the `recording:finalize` handler is
  replaced in main). The existing T-42 stub moved from the combined probe to the
  per-kind one, and the "with a camera attached" test now also asserts the mic
  warning beside the camera list. Red-first: 6 of the 18 device cases fail
  against the combined probe (`expected [] to deeply equal [ { deviceId:
  'mic-1', … } ]`); all four new E2E fail against the old build; and with
  `refreshAll` re-listing screens only the Refresh test fails at the click
  (`Expected: 2  Received: 1`). Mutations (each byte-identical on restore):
  probes recombined into one call -> the 6 device cases; title reverted -> 2
  `recordingCancel` cases; Discard live for a WebM save -> 2 `saveCard` cases.
- **Lesson.** **A recovery hint is a promise about a control: re-read it
  whenever the control changes, and test that the control does what the hint
  says it does** — the Refresh test asks the one question the DOM cannot
  answer (did the click re-run the scan?) by counting calls. **Do not ask two
  independent questions in one call.** An all-or-nothing probe turns "one thing
  is missing" into "everything is missing", and a swallowed `catch` hides it:
  probe each thing alone and let each answer decide only its own list. **A
  button that cannot act should say so, not pretend**: Discard is disabled with
  its reason on screen when there is nothing to stop. And a dialog whose Cancel
  is destructive must say so in its title — the OS chrome is untestable, but the
  options it is opened with are not.

### Bug (T-89) — the captions panel sent people to a file that does not exist, said it was English-only in neither place, and called a scale "px"

- **Bug.** The setup card told the user to fetch `whisper.exe`; current
  whisper.cpp builds ship `whisper-cli.exe`. It never said the model download
  goes online, nor which half of setup is manual. "The model file you choose
  determines languages" — the model and the language are hard-coded English.
  "Font px" is not pixels: libass scales `force_style` FontSize against a
  288-line script (the T-11 entry measured it), so the default 32 paints ~120 px
  on 1080p and the slider's maximum, 96, paints 360. Progress printed raw phase
  ids in capitals ("BUILDING-SRT") and, during transcription, a percentage that
  was `15 + Math.random() * 10` — it jittered between 15 and 25 for as long as
  the engine ran and measured nothing. A burn over a range nobody speaks in wrote
  the clip with no captions and toasted "Captions burned in". Nothing said that
  a burn-in reads the ORIGINAL file, not the platform exports. The References
  panel said Reference Search "is the one feature that goes online", which the
  model download makes false.
- **Root cause.** The same as T-88's, in a panel that had grown by phases: copy
  written for the author's own machine (the old binary name), a unit taken from
  a variable's doc comment ("Pixel font size") instead of from the renderer that
  consumes it, and a progress number invented to make a bar move because the
  type required a `percent`. The ranged burn already KNEW when the shifted SRT
  was empty (T-81 added that branch) and returned a result that could not say so.
- **Fix.** `sidecars/paths.ts`: `WHISPER_EXE_NAMES = ['whisper-cli.exe',
  'whisper.exe']` — the first that exists wins, and with neither the answer is
  the preferred name's path (the file the card asks for); a user who set up under
  the old name is not stranded. `CaptionsPanel`: the card leads with "You
  download the captions engine once (whisper-cli.exe); imagii downloads the
  English model (~141 MB) for you — that download goes online, once." and frames
  the resources path as "save it exactly here"; "Font px" is "Size", with "about
  N px tall on 1080p" under it (`effectiveCaptionPx` = size x 1080 / 288 in
  `shared/captions.ts`; the STORED value and every preset are unchanged — a
  label and a derived readout, no reinterpretation, per the T-74 lesson);
  the slider's accessible name no longer claims pixels. Two lines are always on
  the panel: "Captions are English only." and "Captions burn into the original
  video, not the platform exports." `CaptionsProgress.percent` is optional: main
  sends it only when it is true (`done` is 100; burn-in keeps the encode-time
  estimate it always had — see the ledger's found-not-fixed note) and sends NO percent for extracting, transcribing and building the
  SRT — extraction's fixed 5 and the SRT write's fixed 95 measured nothing
  either, which the ticket did not name; the panel draws an indeterminate bar
  (`role="progressbar"`, no `aria-valuenow`, `.progress-indeterminate` in
  `styles/index.css`, a static third under Reduce motion) and a plain label from
  `captionPhaseLabel`. `runBurnIn` resolves `{ outputPath, captioned }`;
  `captioned` is false exactly when a ranged burn had no cue in range, and the
  panel toasts "No captions in this range — exported without captions." with its
  own warning icon instead of "Captions burned in". "Captioned N segments"
  became "Captions ready (N lines)" through the shared `countOf`;
  "Whisper model installed" became "Caption model downloaded". The References
  note reads "Reference Search goes online; your saved boards stay on your
  computer." (and the tutorial step that said the same false thing). No ffmpeg
  or whisper argv changed: the burn's command line is byte-for-byte what it was.
- **Test.** Unit: `captions.test.ts` — `effectiveCaptionPx`, with expected values
  worked by hand from 1080/288 and the two numbers the T-11 entry measured from
  real renders, `captionSizeReadout`, `captionPhaseLabel`, both toast helpers;
  `sidecars/paths.test.ts` (new) — either name resolves, both prefers
  `whisper-cli.exe`, neither reports it as the missing path;
  `sidecars/captionsProgress.test.ts` (new) — the real `runTranscribe` and
  `runBurnIn` driven through a fake child: no event but `done` carries a
  number across 60 engine lines, and `captioned` is true/false for a whole
  burn, an in-range cue, an empty window and a window ending where the only cue
  starts; `truthInCopy.test.ts` — the panel's setup, English-only, placement,
  Size and toast strings, no `Math.random` in the transcribe path, and "one
  feature that goes online" gone from every source file. E2E
  (`video-pipelines.spec.ts`): the setup card, the Size readout (default, three
  presets, a dragged value), the progress row driven from main on the REAL
  `captions:progress` channel (plain labels, indeterminate bar, six transcribing
  events never put a number on it, burn-in keeps its 40% and its Cancel), and a
  real ranged burn through the panel — a clip with no cue in range writes a ~1 s
  file and toasts the no-captions line, the clip WITH the cue toasts "Captions
  burned in". Layer 5 (`tests/integration/media.spec.ts`): `captioned` is
  asserted beside the luma reads it must agree with. Red-first: the old
  whisperManager fails 6 of the 7 new main cases (`expected [ 'extracting',
  'transcribing', …(5) ] to deeply equal [ 'done' ]`; `expected undefined to be
  false`); the old build fails all five E2E, and the empty-range one reads
  `Received: ["Captions burned in"]`. Mutations (byte-identical on restore): the
  derivation returns the raw size -> 5 named reds (`expected 24 to be 90`,
  `expected 'about 32 px tall on 1080p' to be 'about 120 px tall on 1080p'`);
  `whisper-cli.exe` dropped from the resolver -> 6 reds across `paths.test.ts`
  and `truthInCopy.test.ts`.
- **Lesson.** **A unit is a claim; derive it from the consumer, not from a
  comment.** "Pixel size" was true of the variable and false of the picture, and
  the two numbers differ by 3.75 at every setting — the fix is a derived readout
  (the stored number is untouched, so no saved value is reinterpreted) and a test
  whose expected values are worked from the geometry, not read back from the
  helper. **A progress number is a measurement or it is absent**: an invented
  value that moves is worse than a bar that says "working" — make the field
  optional so "unknown" is representable, and let the renderer's two branches be
  the two honest states. **When a runner already knows a fact, put it in its
  result**: T-81 made `runBurnIn` skip the subtitle stage for an empty window and
  returned nothing to say so, which is how a success toast came to describe a
  file that did not match it. **A claim about "the only" is a claim about every
  other feature**: "the one feature that goes online" was written before the
  model download existed and was copied into a tutorial step; grep every site
  that repeats a superlative when the set it ranges over grows.

---

## 2026-10-09 — T-87 (round 53): a generator that glued letters onto words, and a subject that broke the article

One ticket, found by the content review rather than by a user: the "Suggest 4
titles" starters were the first sentences a streamer read after a clip, and the
review proved each lens's sample title broken before it reached anyone.

### Bug (T-87) — "Suggest 4 titles" wrote sentences a reader stops on

- **Bug.** The generator produced "I clutchedd a boss fight so you don't have
  to", "I beatd a glitch so you don't have to", "Day 41 of reacted toing
  glitch", and "I clutchedd a achievement so you don't have to": a doubled
  suffix, a gerund built on a past form, and an article in front of a word it
  had not chosen. Two patterns named one of five games the streamer might not
  play, and three slots dropped a bare noun into a sentence that needs one
  ("Why boss fight broke me").
- **Root cause.** The generator treated words as strings to glue. The verb bank
  held past forms ('clutched', 'reacted to'), and the patterns appended `d` and
  `ing` to whatever slot they sat in, so 'clutched' + 'd' and 'reacted to' +
  'ing' typed words that do not exist. The article was written into the
  pattern's literal text ("a {subject}"), so a subject that starts with a vowel
  could only ever read "a achievement". Nothing could fail: the strings were
  never checked against any grammar, and the set of titles the generator could
  produce was never enumerated, only sampled at random.
- **Fix.** `modules/video-studio/PostChecklist.tsx`. `VERBS` is a table of
  `{ base, past, gerund }`, and every pattern names the form it needs
  (`{base}`, `{past}`, `{gerund}`). `{a_subject}` is built with `article()`,
  which returns 'an' for a vowel. `fillTitle()` is the only substitution, and
  every slot takes a table value, its article, or the day number. `GAME_BANK`
  and every `{game}` slot are gone; the two patterns that used one now stand
  without it. 'achievement' left the subject list, so "an achievement" cannot be
  generated. The button reads "Title starters"; its toast and the rest of the
  panel are unchanged.
- **Test.** Red first, against the old banks. `PostChecklist.test.ts` reached
  the old constants through a temporary shim (the old banks exported under the
  new names and filled by the old `.replace` chain) and failed on the full
  cross-product: 20 titles with "dd ", 5 with "toing", 6 with "a achievement",
  6 with "a" before a vowel, 30 with "!", and 2 patterns naming a game. The shim
  was removed by restoring the original component (sha256 `411ca38e…`); the real
  change then went in, and the file went green at 20 of 20. Mutation: one
  pattern's `{past}` swapped to `{base}d` (`I {base}d {a_subject} so you
  don't have to`). The named test "no letter is glued onto a verb slot" went red
  (`expected [ Array(1) ] to deeply equal []`) and the file was restored
  byte-identically. The output checks cannot see that mutation (`clutchd` has no
  doubled letter), which is why the pattern-level check exists. The E2E pin moved
  to 'Title starters' (`tests/e2e/video-pipelines.spec.ts`, "title ideas and
  hashtag packs reach the real clipboard"), and it is green in the full run
  (149 passed, 0 failed). Before and after, from the same
  generator: "I clutchedd a boss fight so you don't have to" becomes "I clutched
  a boss fight so you don't have to"; "Day 41 of reacted toing glitch" becomes
  "Day 41 of reacting to a glitch".
- **Lesson.** **A string that will be concatenated with grammar is a grammar
  claim, and it needs a table, not a suffix.** Name the form each slot needs and
  look the form up; a letter appended to a table value is a bug no matter what
  the output looks like. **Enumerate what a generator can produce.** Random
  sampling showed the bug in a few runs at best; the cross-product of patterns,
  verbs and subjects is 192 titles, and every one of them is checked on the
  day a pattern or a word is added. **Put the rule where the word lives:** the
  article is a function of the word that follows it, so it is computed from the
  word and never typed into a pattern.

---

## 2026-10-09 — T-85 + T-86 (round 52): copy that promised what the code does not do, and tours that described a different app

Two tickets with one root: a string in the product is a claim, and nothing
held it to the code. T-85 audited the claims the content review proved false;
T-86 fixed the tutorial system that carried the most of them — and that opened
over empty screens and could not be dismissed.

### Bug (T-85) — six promises no code kept (and two Clip Kit behaviours that fell out of the watermark ruling); each ruled one way or the other

The usability tiebreaker decided each: when promise and code disagree, the user
expects the promise, so the CODE moves unless the promise was never reasonable.

| Promise (where) | Truth | Ruling |
|---|---|---|
| "The watermark field stamps your @handle on every export" (tutorial, README, USER_GUIDE) | Export stamped; Clip Kit passed `watermark: null`; GIF / reframe / compile / PiP take none | **Code to promise** for Clip Kit (it applies the SAVED watermark); copy to truth for the four panels that take none |
| Clip Kit asked the safe-zone question on every run | The kit IS all five platforms; each cut is made on purpose (T-83) | **Code**: the kit no longer raises the modal at all. The manual Export path keeps its pre-flight exactly |
| Clip Kit exported a 20-minute clip for Reels without a word | the grid already calls it "Too long" | **Code**: one confirm, only when a kit platform is over its typical limit, listing those platforms |
| "All thumbnails are screened locally before display" (ReferencePanel, USER_GUIDE) | no screening code anywhere; the only filter is DuckDuckGo's SafeSearch (`p=1`) | **Copy**: names DuckDuckGo as the filter; "Reference Search is the one feature that goes online" |
| "Auto-reframe … follow the action" / "Auto (centered)" (panel, tutorial) | `'smart'` was the centered case of a fixed strip; the "Left third" hint was a 15% offset | **Copy**: "Reframe to 9:16 (center crop)", Left / Center / Right, says plainly it tracks nothing; `'smart'` deleted from the type, validator and crop maths |
| "Capture screen + webcam + mic … your one-stop alternative to OBS" (Home, README, FOR_MIKE) | `audio: false` on the screen stream (no game/desktop sound); webcam-only is not a source | **Copy**: names what is and is not captured. The behaviour fixes are T-88's, deliberately not done here |
| "Everything runs locally" (Welcome, Home, BRANDING_GUIDE) | Reference Search and the one-time caption model download go online | **Copy, guide first**: the clause "except Reference Search and the one-time caption model download, which go online" — in BRANDING_GUIDE itself (the guide was wrong, so the guide changed), then Welcome/Home/USER_GUIDE/PRODUCT_GUIDE/FOR_MIKE |
| HotkeyOverlay "Save full app state" | mood boards are not in a project file | **Copy**: "Save your project (studios and layout; mood boards live outside projects)" |

- **Root cause.** Claims lived in strings, and a string has no test. The same
  false sentence also lived in three or four places (a tutorial step, a panel, a
  guide, the README), so fixing the one the review quoted left the rest. The
  watermark was the sharp case: `ExportPanel` and `ClipKitButton` each built
  their own `WatermarkSpec` (the kit's was a literal `null`), so the feature
  worked in one place and not the one beside it.
- **Fix.** `src/shared/watermark.ts` — `buildWatermark(text, position)` is the
  only constructor of the spec; the panel calls it on what is typed and Clip Kit
  on what an earlier export SAVED (`streamerHandle`, `watermarkPosition`), both
  untrusted (a hand-edited settings file can hold anything: blank, overlong, an
  unknown corner). `modules/video-studio/clipKit.ts` — the pure half of the kit
  (`buildKitQueue`, `platformsOverLimit`, `describeKitLimit`) pulled out of the
  button so the exact jobs it queues can be driven through the real export
  runner. `ClipKitButton` now: no safe-zone modal; resolve the saved watermark;
  one `<Modal>` confirm ("This clip is long for some platforms … Reels — the
  typical 3-minute limit", Cancel / Export anyway) only when a kit platform's
  typical limit is exceeded — the same limits and the same "typical" wording as
  the grid's red "Too long", and never a claim an upload would be refused. All
  the copy rows above. Docs moved in the same change: BRANDING, PRODUCT, USER,
  README, FOR_MIKE (and `HOW_IMAGII_WAS_MADE.md`, a history document, was left
  alone).
- **Test.** Red-first against the shipped code, quoted. `tests/unit/clipKitWatermark.test.ts`
  follows the kit's jobs into main's real `buildVideoFilter`:
  `youtube graph: expected 'scale=1920:1080:flags=lanczos,setsar=1' to match /drawtext=/`;
  `clipKit.test.ts`: `youtube carries the watermark: expected null to deeply equal
  { text: '@imagii', … }`. Layer 5 (`media.spec.ts`, inside the T-51 block, same
  platform rule): a win32 case — a kit file paints the SAVED corner, the other
  three quadrants stay flat, a kit with nothing saved is flat everywhere — and a
  linux pin driven through `buildKitQueue` and the real `runExportJob`: the kit
  job WITH the saved watermark must die naming `drawtext`, the same job without
  it must encode 1920x1080; against the old kit `promise resolved "{ …(3) }"
  instead of rejecting`. E2E (`video-pipelines.spec.ts`): the kit starts with NO
  dialog; a 20-minute clip asks once, names exactly Reels, declining starts
  nothing and never asks for the folder, accepting runs and cancels; with a saved
  handle the linux kit fails in plain words with `No such filter: 'drawtext'` in
  the console (win32: five files) — against the old build, with its safe-zone
  modal clicked through so the watermark was the only variable, `Expected:
  ArrayContaining [StringContaining "Clip Kit failed."]  Received: ["Video
  loaded", "Clip kit ready"]`. `tests/unit/truthInCopy.test.ts` keeps each
  falsehood out of the source and the guides (comments stripped, so a comment
  explaining what a line used to say does not trip it); `watermark.test.ts` pins
  the constructor. The E2E pins that held the old copy moved with it
  (`record.spec` header, `home-chrome` overlay row, `references.spec` SafeSearch
  line, `video-pipelines` reframe buttons) and new ones assert the new copy on
  Welcome, Home and the Reframe panel. Mutations, each restored byte-identically
  (sha256 shown): `buildKitQueue` back to `watermark: null`
  (`fe7192c4727e` -> `99b9af848f49` -> `fe7192c4727e`) -> 3 unit red, the Layer 5
  pin red, the E2E red; the Home card's OBS line restored (`374aeaf5e86e` ->
  `11c7a0a1b36c` -> `374aeaf5e86e`) -> `truthInCopy` red.
- **Lesson.** **A claim without a test is a bug waiting for its first reader.**
  Copy that states what the app does needs the same owner a function has — and
  the cheap owner is a test that reads the source and fails on the sentence.
  **A value that rides to an external program needs ONE builder both callers
  share:** two hand-built `WatermarkSpec`s agreed by luck until one was a
  literal `null`. **When a guide is wrong, fix the guide first** — BRANDING_GUIDE
  said "Everything runs on the user's computer", and every agent that read it
  would have kept writing the absolute.

### Bug (T-86) — tours opened over empty screens, could not be skipped, and described a different app

- **Bug.** `useTutorial` opened a studio's tour on a first visit whatever the
  studio showed. Video, Audio and Stream Graphics render only an importer (or a
  template picker) until something is loaded, so the coachmark floated over
  nothing and told the user to "drag the red handles" that did not exist. Skip
  and Esc called `onClose(false)`, which never wrote the first-visit flag, so a
  user who dismissed the tour got it back on every visit — a tour you cannot
  dismiss, behind a button labelled Skip. And the copy had drifted into another
  product: a "pink line" (the playhead is amber), "Open Auto-Highlights" (no such
  control), captions "into the export" (they make a separate file), "Duck under
  voice" (the checkbox says "Duck under primary"), "Quick fix wizard" (the button
  is "Help me fix this"), "Multi-track import" for a panel that adds ONE second
  track, "Choose file…" on a canvas whose button is "Import image", the Stream
  Graphics studio called "Image Canvas", "Two tabs" where there are three, "New:"
  on features that shipped long ago, a 14-format list summarised as "pretty much
  anything", and "LUFS", "whisper.cpp" and "FFmpeg chain" for a streamer.
- **Root cause.** Three things in one hook and its data. (1) *Nothing asked
  whether a step had anything to point at.* The coachmark already tolerated a
  missing target by centering the card — a deliberate design for the welcome and
  sign-off — which made a broken step and a deliberate one indistinguishable at
  runtime (T-16 said so, and fixed only the two attributes it found). (2) *Closing
  and finishing were two acts*: `stop(didFinish)` persisted only the second. (3)
  *Copy is data*, so nothing could fail when it drifted; T-16's target table
  proved a selector existed and said nothing about the words around it.
- **Fix.** `hooks/useTutorial.ts`: `useTutorial(def, ready)`. `ready` is "the
  studio has content" (a loaded video or audio file, a layer on the canvas;
  References passes nothing — its tab strip is there from the first frame). Until
  it is true the first-visit tour does not open and the flag is NOT consumed, so
  the first import opens it. When it opens, the definition is cut to the steps
  whose target is on the page (an element that is mounted but laid out nowhere is
  not on the page) and THAT is what the coachmark counts, so "3 of 7" is a tour
  the user can walk; an automatic tour with nothing pointed at does not open. The
  '?' button always opens, with whatever is on screen — on an empty studio that
  is the welcome, the importer and the sign-off. `stop()` persists, for Skip, Esc
  and Done alike (`onClose` lost its `didFinish` argument: there is one way out).
  Every step rewritten against the live control names; the "Multi-track import"
  step was dropped rather than reworded (it and "Background music" pointed at the
  same panel, and "load both" was false); "Step N:" and "New:" prefixes are gone
  (a gated tour skips a step, so a baked-in number would skip with it).
  **Deviation, deliberate:** the importer's own target resolves on an empty
  studio, so "no step resolves" alone could not hold the tour off an empty one;
  the studios therefore also pass `ready`, and the resolvable-step rule does the
  rest.
- **Test.** Red-first against the shipped build, quoted. E2E
  (`home-chrome.spec.ts`, "T-86 tours wait for something to point at"): an empty
  video studio gets no tour — `expect(getByRole('dialog')).toHaveCount(0)`
  `Expected: 0  Received: 1` — and its flag survives; the first import opens it,
  and walking it visits exactly the steps whose target is on the page (each with
  its cutout, the importer's step absent, shorter than the definition); Skip and
  Escape each persist — `expect.poll(tutorialSeen.video).toBe(true)`
  `Expected: true  Received: undefined` — and the tour is not back on the next
  visit nor the next launch; Audio Studio and Stream Graphics hold their tours
  until a file or a template; References opens from the first frame. The existing
  coachmark tests (Tab trap and restore, one Escape one dialog, scroll once per
  step, Next/Back/arrows/Enter/scrim to Done, the 1280x800 clamp) are unchanged
  in what they assert — they now start the tour from the '?' button (or after an
  import) because the first-visit tour no longer opens over an empty studio; the
  one that asserted "Skip does NOT persist" was the bug and is gone.
  `useTutorial.test.ts` (12) drives the rule against a fake page.
  `tests/unit/tutorialCopy.test.ts` (141): every control a step names in 'single
  quotes' is a real label on its route (the tutorial files are EXCLUDED from the
  text searched — T-16's lesson, applied at once), a banned-words scan, two
  sentences a step, unique ids and titles, centered first and last steps; against
  the old copy it is `25 failed | 96 passed` including `'Duck under voice'` and
  `'Choose file…'` on /image. Mutation: `resolvableSteps` made pass-through
  (`cae6625d2d0b` -> `8453023cb3ba` -> `cae6625d2d0b`, restored byte-identically)
  -> 8 unit red, and 7 E2E red (every tour then shows all twelve steps: `Video
  Studio · 1 of 3` is never found).
- **Lesson.** **A label is a promise about its effect.** Skip that does not
  remember is not "skip" — the cheapest honest fix was to make it remember, not
  to relabel it. **Do not use up a one-shot flag until the thing it gates has
  been shown:** the first-visit flag is consumed by showing the tour, so a tour
  that cannot show must leave it alone. **A step that cannot find its target
  should not exist, rather than be tolerated** — T-16's centered fallback was
  right for the welcome and wrong for everything else, and runtime cannot tell
  them apart. And **the way to keep copy honest is a test that looks each name up
  in the code and excludes the copy's own file** from the search.

---

## 2026-10-09 — T-84: the failure path spoke ffmpeg, not English

One symptom, four mechanisms. A streamer who pressed Cancel read a red
"FFmpeg exit null: …" for four seconds; one whose recording had been moved
read ffprobe's stderr; one whose autosave was damaged read a validator's field
path; one whose app crashed was asked to "report" a "render error" to a channel
a local-first app does not have. Nothing was wrong with the jobs. The words
were the bug.

### Bug (T-84) — ~22 catch sites toasted `err.message`

- **Bug.** `toast.error(err instanceof Error ? err.message : '<fallback>')`
  across export, Clip Kit, GIF, compile, reframe, PiP, captions (3), the
  highlight scan, Audio and Image export, image import, thumbnail variants,
  the mood-board canvas bridge, Record (2), Home (2), the autosave restore and
  the references store: "Error invoking remote method
  'video:exportBatch': Error: FFmpeg exit 1: …" on screen. Worse classes on top
  of it: **Cancel was a red failure** in every cancellable job (a SIGKILL'd
  child exits non-zero, which is the same catch); the **corrupt-autosave banner**
  and the **project-load toast** printed validator strings ("videoStudio.clips
  not array", "invalid JSON: Unexpected end of JSON input"); a **moved video
  aborted project load half-restored** (canvas in, audio and place never
  applied) behind ffprobe's stderr; **search failures** told the user to "switch
  provider" (no screen offers one) and otherwise printed `net::ERR_…`;
  **`describeImportError`** printed the raw message first and the explanation
  after it, and the audio importer showed video wording ("The video uses a
  codec…") for an mp3; the **crash screen** said "render error" and "report it";
  and a **failed export row** was a red bar that said nothing once the toast
  faded — you could not tell a fault from your own Cancel.
- **Root cause.** Four separate things hiding behind one line. (1) *No single
  place turned an error into words.* STYLE_GUIDE had a rule
  (`ipcErrorMessage`) and three sites followed it; the other 22 each wrote
  their own two lines, so whatever main threw WAS the interface. (2) *Cancel
  and crash are the same event to everyone but the party that asked.* The
  runners rejected with their own exit-code error; two of them guessed from the
  signal (`SIGTERM|SIGKILL` -> "highlight scan cancelled", "extractFrame
  cancelled"), which an out-of-memory kill satisfies equally. T-44 had already
  said where the distinction has to be made — at the point of origin — and
  applied it to converts only. (3) *`applyProject` was one straight line of
  awaits*, so the first missing file was an exception for the whole project.
  (4) *Row state was never stored.* The queue painted a bar red and kept
  nothing that outlived the toast.
- **Fix.** `src/shared/cancel.ts`: one sentinel (`CANCELLED_MESSAGE`,
  `CancelledError`, `isCancelledError`); `ConvertCancelledError` is now its
  subclass, so there is one mechanism, not two. `src/main/ffmpeg/cancelMark.ts`:
  `killAsCancelled(child)` writes the fact down BEFORE the SIGKILL and
  `cancelledOr(child, failure)` is what every runner's close/error handler
  rejects with — export, GIF, concat segment + concat + PiP, reframe, highlight
  scan, hook analysis, frame extract, audio (export, mux, re-attach), caption
  burn-in and transcription; the model download resolves `{ ok: false, reason:
  CANCELLED_MESSAGE }`. A WeakSet on the child rather than a field on each
  registry, because the child IS the job's handle in all of them. The signal
  guess is gone: an outside SIGKILL is a failure. `src/shared/userFacingError.ts`
  is the one helper: envelope stripped, the sentinel -> `cancelled: true`,
  known shapes (encoder exit, missing file, locked file, full disk, network,
  damaged input, refused capture device, model-server HTTP/checksum) -> the
  caller's context sentence + one plain cause, a finished sentence main wrote
  passes through, everything else -> the context sentence alone, and **the raw
  error always goes to the console** (cancel at info level — it is not an
  error). `lib/reportFailure.ts` is the toast half: a cancel is a plain
  `toast(...)` in the feature's own words ("Export canceled. Files already
  finished are in your folder."), a failure is `toast.error` for 8 s. All 22
  sites route through it. ExportPanel stores `error` + `canceled` per row and
  prints **Failed** / **Canceled**, which outlive the toast. `applyProject` now
  loads each studio through one isolation point (`loadReporting`): a media
  file that cannot be opened is reported in the outcome, the studio is left as
  it was, every other studio is applied, and Home and Restore show ONE message
  naming the file ("Couldn't find stream.mp4. It may have been moved or
  deleted. The rest of your project is open — load the video again in Video
  Studio."). Copy: autosave banner, project-open, search (both hops, one
  sentence), `describeImportError` (no raw prefix; `kind` makes audio say audio),
  and the crash screen (what is safe and where it is; the thrown text behind a
  collapsed Details).
- **Test.** Red-first, quoted. `src/main/ffmpeg/cancelSentinel.test.ts` (72):
  a TABLE of 12 runners x every way to ask each to stop x both exit shapes a
  SIGKILL produces (Windows code 1, POSIX null + SIGKILL), plus the control
  (the same exit unasked stays the runner's failure), a cancel aimed at another
  job, the superseded hook analysis, the model download, and the convert
  subclass — 50 failed / 22 passed against the old runners
  (`expected 'FFmpeg exit 1: ' to be 'imagii:cancelled'`, `'highlight scan
  cancelled'`, `{ reason: 'cancelled' }`). `src/shared/userFacingError.test.ts`
  (50) and `cancel.test.ts` (17): every envelope form, every mapped shape, the
  pass-through rule, the fallback, the console contract.
  `src/renderer/src/modules/project/ProjectIO.test.ts`: a moved video still
  opens audio, canvas and place; a moved audio file still opens the rest; both
  gone; none gone; a place that points into the empty studio — red against
  the abort (`Error: ffprobe exit 1: /home/user/Videos/stream.mp4: No such file
  or directory`), plus the one-message builder.
  `tests/unit/failurePathLanguage.test.ts` parses the renderer: no `catch`
  reads its variable's `.message` outside a console call, no `toast.error` is
  handed one, every named site still calls the helper, the crash screen has no
  "render error"/"report", no "switch provider", one spelling of cancel — and
  the scanner proves it discriminates on the shape that shipped; against the
  old tree it found 23 catch reads and 20 `toast.error(…message…)` calls.
  `importDiagnostics.test.ts`, `duckduckgo.test.ts`, `search.test.ts`,
  `referencesStore.test.ts` for the rewritten copy; the T-33 pins in
  `autosaveCorruptInfo.test.ts` and `interactionWiring.test.ts` moved with the
  banner's words. E2E (`video-pipelines.spec.ts`): the scan, batch, Clip Kit
  and PiP cancel tests now assert the neutral toast by words AND by KIND
  (`readToastEntries`: a plain `toast()` draws no status icon, so "Export
  canceled" in a red `toast.error` fails), "a failed export says so in plain
  words…" (source removed after import: the toast, the console, the **Failed**
  row, the row still there after the toaster empties, a clean next export),
  "cancelling a reframe, a GIF and a compilation…", "a vanished source fails
  Reframe, GIF, Compile and PiP in each panel's own plain words" (four catch
  sites, one scenario), and "Open project with a moved file" (one message, rest
  open, a complete project still says "Project loaded"); `audio.spec.ts`
  drives the Export panel for the first time (save dialog stubbed in main): an
  unwritable render fails in plain words, and Cancel on an hour-long two-pass
  render is ONE neutral toast — the old build raised "Audio export cancelled"
  AND the killed ffmpeg's message in red; `home-chrome` (banner copy + reason
  in the console, crash screen, Restore with a moved video), `references` (the
  one search sentence), `record`, and `export` (envelope gone from the import
  refusals). Red-first run against the
  old build, quoted: `Received: ["Video loaded", "Error invoking remote method
  'video:findHighlights': Error: highlight scan cancelled"]`, `"FFmpeg exit
  null: …"` for the batch and kit, `"pip exit null: …"`, `"reframe exit null:
  …"`, `"DuckDuckGo search failed: net::ERR_EMPTY_RESPONSE"`, `ffprobe exit 1:
  …stream-that-moved.mp4: No such file or directory`. Mutations, each reverted
  byte-identically (sha256 checked): `cancelledOr` ignoring the mark -> 43 of
  the sentinel table red; `isCancelledError` returning false -> 9 unit red and,
  in E2E with the project re-aborting and the row label deleted, all 7 named
  tests red (`Received: ["Video loaded", "Scan failed."]`); `reportFailure`
  raising the cancel through `toast.error` -> the kind assertion red on every
  cancel test (`"Scan canceled." is a plain toast, not an error or success
  toast`); ProjectIO rethrowing -> 4 unit red; the GIF site written the old way
  -> 3 structural red; the missing-file cause removed -> 3 helper red.
- **Lesson.** **A cancel is a fact main knows; make it where the kill happens
  and never let the renderer guess** (T-44's second lesson, now applied to
  every runner — and the guess it replaces was wrong in a way nobody had
  hit yet). Second: **when twenty-two sites share one bad line, the fix is the
  one place AND the scanner that fails on the shape** — a helper nobody is
  forced to call is `ipcErrorMessage`, which three sites used; the structural
  test is what makes the next site's author find out at `npm test`, not in front
  of a user. Third: **moving the raw text to the console is what makes friendly
  copy safe** — nothing a bug report needs is lost, it is only where the user
  no longer reads it. Fourth: **assert the KIND of a notification, not just its
  words** — a cancel in a red toast with the right sentence passes every text
  assertion. Fifth: **state that explains a failure must outlive the message
  that announced it**; the toast is for noticing, the row is for knowing.

---

## 2026-10-09 — T-83 + T-94: the export did something the screen never said

Both bugs produced files that opened, played and were the right size. T-83's
were the right size and the wrong SHAPE (a picture squeezed 2-3x on one
axis); T-94's were all correct and one too many (the whole source,
re-encoded beside the excerpts the user asked for). In both, the app had a
word on screen that was not about what the export would do — a green dot
judged on the file instead of the crop, a button that said "Export 6"
without saying six of what — so nothing the user could see told them
anything was wrong.

### Bug (T-83) — a manual crop was applied to every ticked platform and stretched to fit

- **Bug.** Draw a 4:3 crop, tick Reels, export: a 1080x1920 file with the
  picture ~2.4x too tall. Leave YouTube ticked (the default) beside a 9:16
  crop and it stretched ~3x wide. ffprobe saw nothing wrong — a stretched
  file is a valid file. The Export grid could not have warned: it passed
  `cropAspect={null}`, so its indicators judged the uncropped source; its red
  label said "Trim" (which reads as "shorten the clip") when the reason was
  aspect; the reason text lived in a hover-only `title`; and the safe-zone
  modal used "clip" as noun and verb in one sentence and fired on every
  Clip Kit run describing geometry the pipeline no longer had.
- **Root cause.** `buildVideoFilter` took ONE of two branches: apply
  `cropRect` verbatim, OR auto-crop the source to the preset's aspect.
  After a manual crop nothing reconciled the crop's shape with the
  platform's, so `scale` forced the preset's exact WxH on whatever the user
  had drawn. And four consumers each held their own idea of "the frame": the
  filter (the source, or the crop, never both), the grid (the source), the
  safe-zone pre-flight (the source — so with a 9:16 crop it named the TALL
  platform as the one losing picture, backwards), and OutputPreview (the
  crop squeezed onto the platform's canvas, previewing the stretch).
- **Fix.** The crop is the new source frame. Chain: crop (the user's) ->
  `autoCropForAspect` against the CROPPED size -> scale. The no-crop path is
  the same call with the whole source as the frame, so there is one
  implementation of "cut this frame to that shape" and two callers (the T-82
  keep-expression precedent); a crop that already has the platform's shape
  adds no second stage. Every crop dimension and offset stays even
  (yuv420p), and an odd source works. Of the three honest options — pad,
  per-platform centered crop, refuse — the usability tiebreaker picks the
  crop: padding puts bars on screen the user did not draw, and refusing
  blocks the app's default multi-platform workflow; a centered cut keeps the
  user's content and never distorts it, and its cost (edges lost on the
  other shape) is exactly what the grid and the modal now say. On the
  screen: `cropFrameSize` (shared/safeZone.ts) is the renderer's one
  reading of "the frame an export starts from", used by the grid (the real
  crop aspect instead of `null`), by `findSafeZoneIssues` (rows now name the
  platform whose picture is cut down: "TikTok frame -> cut down for YouTube"),
  and by OutputPreview (your crop, then the platform's shape cut from it).
  `SuccessIndicator` labels are reason-specific — "Great", "OK", "Too long",
  "Wrong shape", or both joined — and the reasons print on the card, under
  the label, instead of in a tooltip; durations are words ("the 10-minute
  sweet spot", "the typical 3-minute limit", "2:20" for a non-whole minute,
  hours only for the multi-hour caps where "720-minute" would be absurd) and
  every platform cap is a "typical" limit, because an account's real cap
  depends on the account. The modal reads "Some platforms will crop the
  picture", says why in plain words, lists each line as "X frame -> cut down
  for Y", and its buttons are Cancel / Export anyway.
- **Test.** Layer 5 (`npm run test:media`), "manual crop exported to a
  mismatched preset (real ffmpeg, T-83)": a black frame carrying a white
  160 px SQUARE centered where every crop is centered, five real
  `runExportJob` runs, the output decoded whole and the marker's bounding box
  measured from pixels — square (0.97-1.03), the hand-derived scale
  (e.g. 160 x 1920 / 720 for a 4:3 crop into Reels), and centered, for
  4:3 -> Reels, 9:16 -> YouTube, 1:1 -> X, an odd 1919x1079 source, and the
  matching-shape control (a 16:9 crop into YouTube, green on the old code
  too, there so a fix that over-crops cannot pass). Red-first against the old
  filter, quoted: "marker came out 180x426 (expected a 427px square):
  expected 0.4225 to be greater than 0.97", "568x180", "190x106". Unit:
  `src/main/ffmpeg/filters.test.ts` "a manual crop is the frame each
  platform is cut from (T-83)" (exact crop strings both ways, no second
  stage when the shape already matches, the no-crop path unchanged, a
  last-crop-has-the-preset's-aspect invariant over six rects x five presets,
  every dimension and offset even over three source sizes, a custom preset's
  aspect); `src/shared/safeZone.test.ts` `cropFrameSize`;
  `src/renderer/src/modules/video-studio/presets.test.ts` (new —
  `evaluateSuccess` had no test: labels, both-red, minutes wording, "typical"
  on every platform's cap, no reason names a platform, a 9:16 crop turning
  TikTok/Reels green and the rest red); `ExportPanel.test.ts` (new —
  `findSafeZoneIssues` against the crop's frame: the direction flips, a crop of
  the platforms' own shape silences it, per-clip crops, custom presets).
  E2E (`video-pipelines.spec.ts`): "the grid judges the crop, not the file"
  on a 4K 26 s fixture (no crop: TikTok/Reels "Wrong shape" with the reason
  visible; a 9:16 crop drawn through the real Crop control: TikTok and Reels
  "Great", the other three "Wrong shape"; unchecking Crop gives the source
  back and no "Trim" anywhere), "with a crop in place the safe-zone
  pre-flight reads the crop", and "a cropped clip exports at every ticked
  platform's own size with square pixels". Mutation, quoted: the post-crop
  `autoCropForAspect` stage skipped when `cropRect` is set -> 4 unit cases
  and 4 of the 5 Layer 5 cases red (the matching-shape control stays green,
  as it should); restored byte-identically (sha256 87a825828f42acce before
  and after).
- **Lesson.** **A stretch is invisible to every probe — measure a shape
  whose truth you know.** ffprobe, dimensions, codecs and durations all
  agreed with a picture squeezed 2.4x; only a square that stopped being
  square said so (the third time this layer has been right where the
  container was not: T-65's SAR, T-81/T-82's content at an offset). Second:
  **when several surfaces answer one question, give them one source for the
  answer.** The filter, the grid, the pre-flight and the preview each
  decided what "the frame" was, and the fix is the shared reading
  (`cropFrameSize`), not four patches. Third: **a label that names a
  remedy ("Trim") instead of the problem sends the user to the wrong
  control**; say what is wrong, and put the reason where the eyes already
  are, not behind a hover.

### Bug (T-94) — the whole-video "Clip 1" rode along in every export and compilation

- **Bug.** Loading a source creates Clip 1 spanning the full duration with
  YouTube ticked. Scan a three-hour VOD, add five highlights, press Export:
  six clips run, so the full VOD is re-encoded beside the five excerpts — and
  the button only said "Export 6". Compile likewise stitched the whole video
  in, behind a button that only said "Compile".
- **Root cause.** The editor needs a clip to select the moment a file loads,
  so `loadSource` makes one; nothing ever distinguished that placeholder from
  a clip the user chose to make, and Export / Compile run ALL clips. The two
  buttons printed a number (or nothing) with no noun, so the user had no way
  to read the surprise off the screen before it happened.
- **Fix.** The placeholder steps aside, and only for the people who have said
  they want excerpts. `isPristineWholeVideoClip` (videoStore.ts) defines the
  placeholder exactly — named "Clip 1", `[0, duration]`, no crop, no overlays,
  no grade, no speed / auto-zoom / hype-shake, exactly `['youtube']` and no
  custom presets; a field set back to its default counts as untouched, since
  the export would not change. The highlight scanners (audio and chat-spike)
  add through the new `addScannedClip`, which shares ONE `appendRange`
  with `addClipFromRange` (same guards, same single `snapshot(null)`), so
  retiring the placeholder and adding the highlight are one undo step: Ctrl+Z
  puts the whole-video clip back and takes the highlight away together. The
  scanner answers 'refused' / 'added' / 'added-dropped-whole-video' and the
  panel toasts the last one neutrally — "Removed the whole-video clip — the
  highlights are your clips now. Press Ctrl+Z to keep it." — beside the usual
  "Clip added". The manual "+ Add clip" and `addClipFromRange` never retire
  anything: that is the user making a clip on purpose. Export reads
  "Export {n} file(s)" and Compile "Compile {n} clip(s)" through a new
  `countOf` helper (`src/shared/plural.ts`), which also builds the "Exported
  N file(s)" toast — the plural bug class on file ("Export 1 files") is
  closed at these sites by construction.
- **Test.** `videoStore.test.ts`: the predicate table-driven — every field
  that breaks pristineness flips it, set-back-to-default does not, the
  duration is judged as given, and the clip `loadSource` really creates IS
  pristine (the predicate and the creator cannot drift) — and the scanner
  action: retire + add, ONE undo restores both and the selection, redo
  re-applies, later adds just add, a touched / renamed clip is left alone,
  only the pristine one goes when the user also made another, a refused range
  changes nothing (and costs no undo step), an open coalescing key does not
  swallow the step, and the manual paths never retire.
  `src/shared/plural.test.ts`. `tests/unit/interactionWiring.test.ts`: who
  calls what (both scanners through `addScannedClip`, ClipList through
  `addClip`, the T-59 refusal gate re-pinned on the new shape). E2E
  (`video-pipelines.spec.ts`): the VOD path end to end on the burst fixture —
  button "Export 1 file", scan, + Clip, the whole-video clip gone, the toast
  exactly once, ONE Ctrl+Z restores "Clip 1" (Undo then disabled), Ctrl+Y
  takes it away again, a second platform makes it "Export 2 files", and the
  export writes exactly two files from "Highlight 1", each ~11 s of a 14 s
  source, none from "Clip 1"; the chat scanner retires it too while a
  manual "Clip 2" of the same range survives; a renamed clip is left alone
  with no removal toast. Red-first against the shipped build, quoted:
  `Expected: "Clips (1)"  Received: "Clips (2)"` after the first + Clip (the
  whole-video clip still there), and the chat case's toast poll timing out
  with `["Video loaded", "Found 1 hype moments", "Clip added"]`. Mutations,
  each red: predicate forced false -> 8 unit cases and both retire E2Es red
  (the renamed-clip test stays green, as it must); predicate forced true ->
  25 unit cases and the renamed-clip E2E red (`Clips (2)`, received
  `Clips (1)`); restored byte-identically (sha256 cd1ef8da94a15b27 before and
  after).
- **Lesson.** **A default the app creates for its own convenience must be
  distinguishable from a choice the user made, or the first batch operation
  runs it as one.** "Untouched since creation" is a checkable property —
  define it field by field in one predicate, and test that the creator
  satisfies it. Second: **a button that prints a number owes the noun** — the
  surprise was readable on screen the whole time as "6", and unreadable
  because nothing said six of what. Third: when an action does two things the
  user would want to take back together, make it one history entry in the
  store, not two in the caller (T-40's `snapshot(null)` is the seam).

## 2026-10-09 — the References "+" button was unclickable: flex-1 without min-w-0 in a clamped column

- **Bug.** In the References sidebar (a grid column clamped to 220 px),
  the create-board button sat at x 287-322 while its own card ended at
  x 252 — the whole input+button row overflowed the column and the
  button landed UNDER the neighbouring detail card, which swallowed
  every click. Found when two long-green E2E tests went red in a fresh
  container.
- **Root cause.** A flex item's default `min-width` is `auto`, so
  `flex-1` on the name input could not shrink it below the intrinsic
  width of its placeholder text. Intrinsic text width depends on the
  environment's fonts, which is why the same build was green in one
  container and red in the next — and why the shipped Windows app, with
  different fonts again, can hit it at ordinary window widths. A
  layout that only works under one font stack is the platform-sensitive
  test class (2026-08-15) wearing CSS.
- **Fix.** `min-w-0` on the input (`MoodBoardPanel.tsx`), and the same
  token on every other `flex-1` form control in the renderer — the
  audio preset name input and the image-studio PropertiesPanel fields
  sit in the same clamped-column pattern and differed only in not
  having been pushed over the threshold by this font stack yet.
- **Test.** The two tests that caught it ("mood boards: create by
  button and by Enter…" and "Home global Undo walks the studios…")
  drive the click to its end state and are the regression coverage;
  both red before the one-token fix, green after, nothing else
  changed.
- **Lesson.** **`flex-1` on a form control is a bug until `min-w-0`
  joins it.** Content-intrinsic minimums are font-dependent, so the
  overflow they cause is invisible on the machine that wrote the code
  and real on someone else's.

## 2026-10-09 — T-81 + T-82: two exports that were valid files with the wrong content

Both bugs shipped a file that opened, played, had the right codec, the
right container and a plausible length. Neither failed anything; each
was wrong only in WHAT was in the file at an offset from the start — the
caption words of a clip cut from minute 40, the picture under a sound
three seconds into an edit. Every existing test measured the container
or the origin (startSec 0, "the file is shorter by the cut"), which is
the one place the wrong and the right answer coincide.

### Bug (T-81) — captions burned over a clip range showed the wrong part of the transcript

- **Root cause.** T-74's sibling, same disease: two timebases, one file.
  The SRT Whisper writes is on the SOURCE clock (cue times are seconds
  into the whole video, and the Captions panel lists them that way).
  `runBurnIn` seeks with `-ss`/`-to` BEFORE `-i`, which resets the filter
  graph's clock — the clip's first frame reaches `subtitles=` at t=0 —
  and then handed the filter the whole-source SRT untouched. A clip cut
  from minute 40 was captioned with the stream's first minutes, and once
  `startSec` exceeded the clip's own length no cue could ever show. At
  `startSec` 0 the two clocks read the same number, which is where every
  burn-in test had been written.
- **Fix.** Convert at the one place that sees both clocks (block comment
  at the seam in `runBurnIn`). `shiftSrtToRange(srt, startSec, endSec)`
  — a pure helper in `src/shared/captions.ts` — rewrites the cues onto the
  clip clock: shifted by -startSec, wholly-outside cues dropped,
  edge-straddling cues clamped to the range, renumbered, timestamps
  re-serialised as `hh:mm:ss,mmm` in whole milliseconds (no float
  drift). A ranged burn writes that to a sibling temp SRT, burns from it,
  and unlinks it on success, ffmpeg failure and cancel alike; `-ss`/`-to`
  stay before `-i` (fast, and now correct because the cue clock matches
  the seeked clock). `-copyts` plus an output-side seek was the
  alternative and was rejected: it keeps the source clock but makes
  ffmpeg decode from the top of the file to reach minute 40. The SRT on
  disk — and what Save .srt exports — stays source-absolute; nothing
  stored is reinterpreted (unlike T-74, no saved project is affected).
  `tsToSeconds` moved to `shared/captions.ts` beside the helper that
  needs it (its tests moved with it). One behaviour the fix surfaced: a
  window nobody speaks in shifts to a cue-less SRT, and ffmpeg's
  `subtitles` cannot open one ("Unable to open"), so that case burns with
  no subtitle stage at all — the clip, uncaptioned, which is what a
  `startSec`-0 range with no cue in it always produced and what the
  suite's own control render depends on. Two follow-ons in the same round:
  `captions:burnIn` now validates the range at the IPC boundary
  (`assertOptionalTimeRange`: both absent, or finite numbers with
  0 <= startSec < endSec; a lone startSec, an empty or inverted range, NaN
  or a numeric string is rejected with a plain message before any file is
  read — before this an inverted range silently burned the WHOLE video);
  and a hard kill mid-burn used to strand the shifted copy forever, so its
  naming and its sweep share one helper pair (`shiftedSrtPath` /
  `isShiftedSrtName`, strict UUID tail) and `tempCleanup` sweeps stale
  `*.srt.clip-<uuid>.srt` from `userData/captions` at launch — only those
  names, because that folder also holds the user's real transcripts.
- **Test.** `src/shared/captions.test.ts` — "shiftSrtToRange — the SRT on
  the clip clock (T-81)": inside / before / after / touching an edge /
  straddling each edge / spanning both / zero-length, renumbering, hour
  boundaries, variable-length fractions, float drift, CRLF + BOM +
  multi-line, junk blocks, invalid range. Layer 5 (`npm run test:media`),
  "caption burn-in (real ffmpeg)" on the flat-gray source cut 2 -> 5 s:
  "a ranged burn shows the cues of the burned span, on the clip clock
  (T-81)" (cue A at source 3.2-4.4 s must be painted at output 1.8 s;
  cue B at source 0.2-1.0 s must paint nothing at output 0.6 s, where the
  bug put it; exact luma-spread reads, 0 vs > 100), "cues straddling
  either edge keep their visible half", "a range with no cue inside it
  still yields the clip, uncaptioned", "a burn that fails inside ffmpeg
  still removes its shifted SRT", and "a ranged burn with a missing SRT
  fails on the read, before any ffmpeg" (the old missing-SRT case now
  runs unranged so it keeps pinning the runner's own ffmpeg error).
  `src/shared/validators.test.ts` — `assertOptionalTimeRange`;
  `src/main/ipc/captionsBurnIn.test.ts` — the real handler, driven through a
  captured `ipcMain.handle`, refuses eight bad ranges and never reaches the
  runner (handler call deleted -> 8 red; `endSec > startSec` deleted -> the
  validator case and both handler cases red). `src/main/tempCleanup.test.ts`
  — "the captions temp-copy family": a stale orphan goes, a fresh orphan
  (a burn that may still be running), an old real transcript and an old
  note stay (sweep with no name filter -> red; wrong folder -> red).
  Red-first against the old `runBurnIn`: 3 of the new cases fail — "caption
  spread at output 1.8 s ... 0: expected 0 to be greater than 100".
  Mutation: `shiftSrtToRange` returning its input -> the helper's unit
  cases and 3 Layer 5 cases red; skipping the unlink -> 3 Layer 5 cases red.
- **Lesson.** **T-74 and T-81 are one bug in two filters: a number that
  was right on its own clock and wrong on the consumer's, hidden both
  times by the origin.** Write down which clock each side is on at the
  place they meet — and put the fixture at an offset: a test that starts
  at 0 cannot tell two timebases apart. When a fix lands for one consumer,
  grep for the others that read the same stored field (here: any filter
  that reads source-absolute seconds after an input `-ss`; the grep
  after this fix found none left — `concat.ts` fades are already
  clip-relative).
  Second: a stand-in for "nothing to show" has to be checked against what
  the downstream tool will accept; an empty SRT is a different failure
  from an SRT whose cues are elsewhere, and the difference only showed up
  when a pre-existing test's control render stopped working.

### Bug (T-82) — audio cuts + "Re-attach to video" desynced the sound and cut the video's tail

- **Root cause.** The chain closes cut gaps in the AUDIO (`aselect` +
  `asetpts`, so the audio gets shorter by the total cut length) and
  `runAudioMux` then put it on the ORIGINAL picture with `-c:v copy
  -shortest`. From the first cut on, the sound ran ahead of the picture by
  the cut length, and `-shortest` quietly threw away the video's last N
  seconds — N the total cut — to make the lengths agree. Nothing errored.
  It also made the obvious test useless: the output's video and audio
  durations were EQUAL (both trimmed to the shorter), so "durations match"
  passed on the bug; only the content at an offset told the truth. The
  waveform copy ("Drag on the waveform to select a region to cut") never
  said the picture was untouched, and "Re-attach to video" defaults ON.
  Rider: the intermediate `<name>.cleaned.wav` (~0.7 GB per hour) was named
  and written by the renderer (`ExportDialog`) and never deleted by
  anyone — and the renderer is the one place that cannot delete it on every
  failure path.
- **Fix.** Per the usability tiebreaker, "cut" means cut both: when cut
  regions exist and the mux-back path runs, the picture drops the same
  spans. `chain.ts` has ONE `keepExpression` builder (`not(between(t,..)+..)`)
  and two thin wrappers — `aselectForCuts` and the new `vselectForCuts`
  (`select=..,setpts=N/FRAME_RATE/TB`) — so the two streams can never be
  cut at different instants. `runAudioMux` takes the cut list; with cuts
  the picture is re-encoded (libx264 medium, yuv420p, default CRF, like the
  other whole-file re-encodes); the streams agree by construction, so
  `-shortest` no longer papers over anything — it stays on BOTH paths for
  one remaining job: bounding a music bed longer than the picture (`amix`
  runs to its longest input, so the mix is max(voice, music) minus the cuts
  and overruns a cut picture whenever the music outlasts the source;
  `-shortest` trims that tail, it shifts nothing). With NO cuts the
  `-c:v copy -shortest` path is untouched, byte for byte. Two things the
  re-encode had to re-establish that a stream copy gave for free:
  (1) frame rate — `setpts` leaves the graph's output rate unknown, so
  ffmpeg falls back to a forced 25 fps CFR with duplicated frames (a 24 or
  60 fps recording came out at 25), fixed with `-fps_mode passthrough`;
  (2) progress — the mux pass was measured against a duration of 0 (fine for
  an instant copy), so a minutes-long re-encode sat at 0%; it now measures
  against the cut audio's length. The orchestration moved to main:
  `AudioMuxSpec` is now `{ jobId, videoPath, sourcePath, outputPath, chain }`
  and `runAudioReattach` renders the intermediate WAV, muxes, and deletes
  the WAV in a `finally` — success, failure or cancel, either pass. The
  WAV path is derived in main, so no renderer-supplied path is ever
  deleted, and an assert refuses the one collision (a source or video
  sitting exactly where the intermediate would go). With mux-back OFF the
  exported audio file IS the deliverable and never goes through this
  function. The waveform copy needed no change: with this fix it is true
  of both outputs. One more combination the same promise covers: with a
  SECONDARY track the chain used to cut only the primary input, so the
  music ran uncut beside a cut voice, `amix` (longest input) made the audio
  as long as the music, and the music's own moments sat late. The cut now
  applies once, to the MIX (`aselectForCuts`, the same shared keep-expression,
  ahead of the mix-bus loudnorm so that measures only what is kept); the
  primary's own stages are built without it, and without a secondary track
  the cut stays first in the primary's chain as before. The measure pass
  stays cut-first — loudnorm there is linear, so a gain measured on the
  kept audio is the right constant to apply before or after the cut.
- **Test.** `src/main/audio/chain.test.ts` — "cut regions — one expression
  for sound and picture (T-82)": the audio string is unchanged by the
  refactor, the picture string is its twin, and the two keep-expressions
  are asserted IDENTICAL (the drift guard). Layer 5, "audio cuts
  re-attached to video (real ffmpeg, T-82)", on the ramp fixture (every
  frame's luma is 12 x its source second; audio has one burst at 10.0-11.5
  s) cut 4 -> 7 s through the real `extractAudioFromVideo` ->
  `runAudioReattach`: "a cut removes the same span from the picture and
  the sound, and they end together" (both stream durations 17 s +- 0.25
  and within 0.15 of each other, the frame at output 5 s reads source 8 s,
  the frame at 16 s reads source 19 s, the burst sits at output 7.0-8.5 s
  with source second 10 under it, frame rate 24 not 25, mux progress moves,
  and the directory holds only the output); "with no cuts the picture is
  stream-copied untouched" (video packet md5 equals the source's, and no
  litter); "a mux that fails still removes the intermediate WAV" (video
  path does not exist, so the export pass has finished and a complete WAV
  is on disk when the mux dies); "refuses to clobber a file that sits where
  the intermediate WAV would go" (source survives byte-identical); "a
  secondary track is cut with the voice, so music, voice and picture stay
  in step" (a 3 kHz burst in the SECONDARY track at source 12.0-13.5 s,
  after the cut, must sit at output 9.0-10.5 s under source second 12, be
  silent where the uncut file would have put it, and video / audio /
  container durations all come out source-minus-cut) and "a music bed
  longer than the picture is trimmed to it, not shifted" (the same
  assertions with a 26 s bed under the 20 s source, so the mix would be
  23 s against a 17 s picture without the bound; the burst still lands at
  its shifted time). `media.spec.ts` audio
  chain: "a cut applies to the mix, music included" (8 s music + a 2 s cut =
  6 s out, not 8), "a cut mix still ducks the music under the voice", and
  "the mix cut and the mix-bus loudnorm share one graph".
  Red-first against the old behaviour (same orchestration, no cut, no
  delete): "frame at output 5 s reads luma 61; source 8 s is 96",
  `[ 'ramp-cleaned.cleaned.wav', ... ]` left beside the output, and the
  collision case dying inside ffmpeg. Mutations, each red: drop the video
  select (-> the luma case), skip the unlink (-> three litter cases), swap
  `passthrough` for `cfr` (-> "output frame rate 25/1"), delete the assert
  (-> the collision case), zero the progress duration (-> "expected 1 to
  be greater than or equal to 2"), make `vselectForCuts` drop a region
  (-> three unit cases). The secondary-track cases, red-first against the
  pre-mix cut: "audio duration 20: expected 20 to be less than 17.25" and
  "expected 8 to be less than 6.25"; the pre-mix position restored as a
  mutation -> exactly those two red; `join(';')` instead of `join(',')` in
  the post-mix stages -> "FFmpeg exit 234" on the composition case. (Ducking
  alone could not discriminate: a sidechain ends with its shorter input, so
  the ducked graph was already 6 s.) The long-bed case, red-first against
  the cut path without `-shortest`: "audio duration 22.928: expected 22.928
  to be less than 17.25"; removing the `-shortest` that fixed it turns
  exactly that case red while the equal-length case stays green.
- **Lesson.** **`-shortest` turns a length mismatch into a quiet
  truncation, so a duration check cannot catch the mismatch it hides.**
  Assert on content at an offset (the frame under a known sound), not on
  lengths. Second: **when an edit is applied to one stream, the other has
  to be asked.** The chain was written audio-first and the video that rides
  along was assumed to be "just carried" — the cut list is the only
  description of the edit, so both streams must be built from the same
  builder. Third: **a fast path that becomes a slow path owes everything
  the fast path did implicitly** — frame rate and progress here — and the
  frame-rate half was a second silent defect (24 fps out as 25) that the
  first fix's green tests walked straight past; it surfaced only when the
  output was probed. Fourth: a temp file named in one process
  and needed to be deleted on every exit path belongs in the process that
  can see every exit path.

---

## 2026-08-26 — T-79 + T-80: two fixes that inherited the wrong half of an earlier one

Both bugs here were introduced by the round-47 entry directly below.
Neither is a typo or an oversight in the code that landed — each is a
mechanism that was correct where it was written and wrong one line
further down the chain it was attached to. A pass that runs after
another pass inherits that pass's guarantees, or breaks them.

### Bug (T-79) — the launch-time LRU could only delete pictures boards still used

- **Root cause.** Round 47 gave the 500 MB `pruneThumbCache` an
  automatic caller by chaining it after `sweepOrphanThumbs` at launch —
  "the same moment the sweep already proves safe". It is not the same
  moment, and the sweep's safety was never the moment: the sweep builds
  a `referenced` set from every board file first and unlinks only what
  no board points at. `pruneThumbCache` is a pure mtime LRU with no
  reference check at all, and it ran *after* the sweep, when every
  orphan is already gone. So past the budget it could only ever delete
  files a board still refers to — silently, with the board left pointing
  at a hole. The tile made that permanent: `<img src={cachedThumbPath}>`
  had no error fallback, so a missing cached file was a broken square
  for good, which also meant the now-working "Clear thumbnail cache"
  button broke every tile on the board it emptied.
- **Fix.** Launch runs the sweep and nothing else. With the LRU's only
  other caller being the clear button at budget 0, the budget machinery
  was dead code and went with it: `pruneThumbCache(maxBytes)` is
  `clearThumbCache()`, one operation with no argument, still on the
  `moodboard:clearThumbs` channel. And the tile falls back to
  `item.thumbnail` — the URL the picture came from, which the board
  keeps forever — when the cached file fails to load, one way per item
  id so a failing source cannot loop. A cleared cache now heals instead
  of breaking. Referenced thumbnails are user data; a disk budget is not
  allowed to eat them (owner's usability tiebreaker).
- **Test.** `tests/e2e/references.spec.ts` — the round-47 launch-LRU
  test is now "launching far over any budget deletes no board-owned
  thumbnail (T-79)": 600 MB of sparse board-owned thumbs plus one
  unowned orphan, app launched, nothing clicked; the orphan's
  disappearance is the proof the maintenance chain really ran, and all
  four owned files outlive it, the app's close, and a second launch.
  "a tile whose cached file was cleared falls back to its source image
  (T-79)" drives the Clear button and finds the picture — not a hole —
  on the next launch. `src/main/search/moodboard.test.ts` —
  "clearThumbCache — the button empties it, whatever it holds".
- **Lesson.** **A maintenance pass chained after a correctness pass
  inherits its guarantees or breaks them.** "Right after the safe one"
  is not a safety property; the sweep was safe because of the set it
  builds, and running an LRU behind it left the LRU nothing to eat but
  the files the sweep had just decided to keep. Second: **a cache is
  only disposable if the thing that reads it can survive its absence.**
  The clear button was safe to press only once the tile could re-derive
  its picture — the fallback is what makes the word "cache" true.

### Bug (T-80) — a caret click inside a focused field split one edit into several undo steps

- **Root cause.** T-40 closed the undo-coalescing window with one
  `onPointerUp={endGesture}` per panel rather than a prop on every
  control, deliberately, so a control added later would inherit it.
  pointerup bubbles, though, and a plain click *inside* a text or
  number input the user is already typing in bubbles the identical
  event: repositioning the caret mid-caption, or double-clicking a word
  to replace it, ended the gesture. One rename or one caption edit
  became as many undo steps as the user clicked, and the first Undo
  gave back only the tail — the exact mid-gesture close T-40's own
  design notes promised not to have, since blur is the documented
  gesture end for a text field.
- **Fix.** `endsGestureOnPointerUp(tagName, inputType, isActiveElement)`
  in `videoStore.ts` — a pure predicate, no DOM — answers the one
  question: a release inside the FOCUSED text-entry control (textarea,
  or an input whose type is text-like, with a missing or unrecognized
  type read as text) is part of the edit, everything else ends the
  gesture. Range, checkbox, radio and colour releases still end it, or
  T-40's slider fix regresses. `handleGestureEndPointerUp` is the one
  DOM-facing line, shared by ClipList and TextOverlayEditor; both keep
  `onBlur={endGesture}`, which is what actually ends a text edit.
  ColorGradePanel holds only sliders, checkboxes and a button, so its
  bare `endGesture` is already right and was left alone.
- **Test.** `src/renderer/src/modules/video-studio/store/videoStore.test.ts`
  — "endsGestureOnPointerUp — a caret click is not a gesture end
  (T-80)" covers the text-like types, the missing/unknown type, the
  release types that must still end a gesture, the unfocused field, and
  case. `tests/e2e/video-core.spec.ts` — "clip list: a caret click
  mid-rename keeps the edit one undo step (T-80)" types, clicks inside
  the focused field, types again, and ONE Undo restores "Clip 1" with
  Undo then disabled (unguarded, it restores the half-typed "HOOK").
- **Lesson.** **A handler placed on a container to catch one kind of
  event catches every element that bubbles that event, including the
  ones the feature was meant to protect.** Delegation is the right
  shape here — it is what makes a later control inherit the behavior —
  but it owes each element class an answer, and "text entry ends on
  blur" was already the written rule when the pointerup handler was
  added on top of it.

---

## 2026-08-26 — T-29 + T-40 + T-74: three controls measured against the wrong number

A button that measured a clear against a budget, an undo step that
measured a gesture against a label, and a filter window that measured
one clock against another. Each one worked perfectly on the one input
where the two numbers happen to agree — a cache over 500 MB, a drag
followed by an undo, a clip starting at 0.00 — which is exactly why all
three survived their own tests.

### Bug (T-74) — text overlays never rendered on a clip that does not start at 0

- **Root cause.** Two timebases, one field. `overlay.startSec` /
  `endSec` are SOURCE-absolute seconds: that is what the Text overlays
  panel shows in its Time fields and what it defaults a new overlay to
  (`clip.startSec` -> `clip.endSec`). `drawTextFilter` emitted those
  numbers straight into `enable='between(t,...)'`, but `runExportJob`
  passes `-ss` BEFORE `-i` — input seeking — so the clip's first frame
  reaches the filter graph at t=0 and the window is clip-relative. For a
  clip starting at S with duration D the overlay appeared only during
  t in [S, D]: late by S seconds, and absent entirely once S > D. A
  clip cut at 10 -> 13 with the editor's own default window showed
  nothing at all. `setpts=PTS/speed`, which sits ahead of the overlay in
  the chain, divides the same clock again, so a sped-up clip was wrong
  in a second way.
- **Fix.** `buildVideoFilter` — the one place that can see both the clip
  and the overlay — converts: `t_graph = (t_source - clip.startSec) /
  speed`. Storage stays source-absolute deliberately: it is what the
  editor displays and what every saved project already holds, so
  re-basing it would silently reinterpret existing files. Unclamped, so
  a window that opens before the clip keeps its visible half. The whole
  derivation lives in the block comment above `drawTextFilter`, at the
  seam, not in a ticket.
- **Test.** `src/main/ffmpeg/filters.test.ts` — "text-overlay enable
  window (T-74)" pins the conversion including the speed divisor and the
  negative-start case. Layer 5 (`npm run test:media`) proves real ffmpeg
  agrees: the T-51 pixel block now cuts every clip at CLIP_START = 2
  instead of 0, and two new cases run a REAL `runExportJob` with
  `drawtext` swapped for `drawbox` — the linux binary has no drawtext at
  all — asserting the overlay is painted from the clip's first frame and
  that a 2x clip's window lands at 0.2 -> 0.8.
- **Lesson.** **When a stored number and a consumed number are both
  "seconds", write down which clock each one is on at the place they
  meet.** The bug is invisible at the origin (0 is 0 in every timebase),
  which is where tests get written; it only appears at an offset. And a
  stand-in filter is a legitimate way to test a filter the local binary
  cannot run — as long as you substitute the NAME and keep the argument
  under test byte-identical, so the production string and the production
  command are still the things being proven.

### Bug (T-29) — "Clear thumbnail cache" cleared nothing under 500 MB

- **Root cause.** The button invoked `moodboard:prune`, whose handler
  called `pruneThumbCache()` with its DEFAULT 500 MB budget. That is an
  LRU trim: under the budget it deletes nothing and returns happily,
  and the renderer toasted "Thumbnail cache cleared" regardless. Since
  essentially every cache is under 500 MB, the button did nothing for
  essentially every user. The mirror-image half: the budgeted trim had
  no automatic caller at all — this button was the only thing that ever
  ran it — so a cache under the cap grew forever and one over it was
  trimmed only by a user pressing a button that claimed to do something
  else.
- **Fix.** Two intents, named separately. `moodboard:clearThumbs` calls
  `pruneThumbCache(0)` and empties the directory (0 is treated as "keep
  nothing", not "trim to 0 bytes" — a zero-byte truncated write fits
  under any budget and would have survived a clear expressed as size
  arithmetic). The 500 MB LRU became the automatic path: it runs once
  per launch, chained after `sweepOrphanThumbs` rather than beside it,
  because both unlink from the same directory. No renderer-supplied
  budget crosses the bridge, so there is nothing new to validate at the
  boundary. **REVERSED by T-79 (see the entry above): that second half
  was wrong.** Behind the sweep, the only files an LRU can reach are
  ones a board still refers to, so the budget was deleting user data by
  construction. The budget is gone; `pruneThumbCache` is
  `clearThumbCache()` and launch runs the sweep alone. The clear half of
  this fix stands.
- **Test.** `src/main/search/moodboard.test.ts` — the clear-vs-trim
  block is now "clearThumbCache — the button empties it, whatever it
  holds (T-29, T-79)"; the zero-byte case survives as the clear's own,
  the budget cases died with the budget.
  `tests/e2e/references.spec.ts` — the old two-direction defect pin is
  now "Clear thumbnail cache empties the cache under the budget too",
  and the launch test is the protection test T-79 flipped it into.
- **Lesson.** **A toast is a promise; the call under it has to be the
  thing the promise says.** "Prune" and "clear" are different operations
  and a default argument is not a place to decide which one a user
  asked for. The other half of this entry taught the opposite of what it
  claimed: **a maintenance routine with no automatic caller is a
  question, not a bug** — before wiring one up, ask what it will be
  allowed to delete at the moment it runs. Here the honest answer was
  "only things the user still wants", which is a reason to delete the
  routine rather than to schedule it.

### Bug (T-40) — undo coalescing never closed, so two drags were one step

- **Root cause.** `historyKey` marks a run of high-frequency mutations
  as one undo step ("range:<clipId>", "grade:<clipId>", ...), and it
  only ever reset on a discrete action, on undo/redo, or on selecting
  another clip. A key can say "the same kind of edit as last time"; it
  cannot say "a different gesture of that same kind". So two
  consecutive trim drags, two crop drags, four colour sliders and the
  Reset that followed them all collapsed into a single step, and one
  Undo threw away every one of them. `video-core.spec.ts` had been
  written around it — its trim-end drag comes after an undo/redo, which
  is what re-opened the window.
- **Fix.** `endGesture()` on the store closes the window (a no-op when
  none is open, since every pointerup in the studio reaches one), and
  the surfaces that own a gesture call it when the gesture ENDS:
  Timeline's window `mouseup`, the crop rectangle's `onDragStop` /
  `onResizeStop`, the aspect-preset and Reset buttons that share the
  crop key, the Player's I/O marker presses, and — via one bubbling
  `onPointerUp` + `onBlur` pair on each panel rather than props on every
  control — the speed slider, the four grade sliders, the rename fields
  and the overlay editor's inputs.
- **Test.** `src/renderer/src/modules/video-studio/store/videoStore.test.ts`
  — "two consecutive trim drags are two undo steps, not one", plus the
  cases pinning that one open gesture still collapses and that the
  no-op cannot swallow a step. `tests/e2e/video-core.spec.ts` — "two
  consecutive trim drags are two undo steps (T-40)" drives two real
  drags back to back with nothing in between, and the colour-and-motion
  test now walks Undo/Redo through slider, slider, Reset as three steps.
- **Lesson.** **Coalescing needs an end event, not just a key.** Any
  "batch the next N events into one" scheme has to be told when the
  batch is over by whatever owns the gesture — mouseup, drag stop,
  blur — because the events themselves cannot tell you. If the only
  thing that closes your window is a different KIND of action, then
  doing the same thing twice in a row is silently one thing.

---

## 2026-08-26 — T-28 + T-73 + T-64: the dialogs, and what each of them only half was

Three bugs about dialogs. Two of them are the same shape as bugs this
file already records — a rule written where it was found rather than
where it holds (T-65/T-71/T-72), and a key consumed without being
prevented (T-34) — arriving in a place nobody had looked.

### Bug (T-28) — Rename and first-save were dead: Electron has no window prompt

- **Root cause.** `MoodBoardPanel.onRename` and
  `ReferencePanel.ensureCollection` both asked for a name with the DOM's
  `prompt`. Electron does not implement it: the renderer throws
  "prompt() is and will not be supported.", the click handler dies
  there, and nothing at all happens — no dialog, no toast, no error, the
  board keeps its name. Two controls that looked completely healthy.
  The first-save half was worse: its Save button was ALSO disabled
  whenever there were no boards, which is precisely the state that
  branch exists for, so the flow was unreachable *and* broken and the
  disabled button is why nobody noticed. Its continuation then re-read
  the boards directory and took `list()[0]` as "the one I just made" —
  right only because the list is sorted newest-first and nothing else
  had happened.
- **Fix.** One `<NameDialog>` (a `<Modal>` around the same inline text
  field the create-board row uses) serves both flows: pre-filled and
  pre-selected for a rename, empty for the first save, Enter or the
  button to confirm, a blank name unconfirmable, and Escape / Cancel /
  scrim leaving everything untouched. The rename still goes through
  `renameCollection`, so it stays undoable like every other board edit.
  `createCollection` now RESOLVES with the new board's id, so the
  first-save continuation saves into the board it just made rather than
  into whichever one sorts first. Save is never disabled: having no
  board is a reason to ask for one.
- **Test.** `tests/e2e/references.spec.ts` — the old
  "defect: Rename throws instead of renaming" pin is now
  "the Rename dialog renames on Enter and on the button, and both
  cancels leave disk alone" (every path asserted against the board JSON,
  plus undo/redo), and "saving a result with no board yet names one,
  creates it, and saves into it" drives the first save end to end with
  the thumbnail served over a socket the test owns and the cached file
  compared byte-for-byte. `tests/unit/interactionWiring.test.ts` parses
  every file in `src/` with the TypeScript compiler and fails on any
  call whose callee is `prompt`.
- **Lesson.** **A renderer API that Electron does not implement fails as
  a throw inside a click handler, which is the quietest failure mode
  there is** — no red screen, no toast, no console anyone is reading,
  and a control that looks fine. `alert`, `prompt` and `showModalDialog`
  are the list; the guard is a repo-wide scan, not a fix at the two call
  sites that happened to be found. And the second lesson, free with the
  first: **a disabled control is a place bugs go to hide.** Ask why the
  state it refuses exists — if the answer is "so it can ask the user
  something", the control should be enabled and do the asking.

### Bug (T-28, found by the E2E) — Enter confirmed the dialog, then reopened it

- **Root cause.** T-34's double-advance, exactly, in a new place.
  `NameDialog`'s Enter handler confirmed and closed the dialog; the
  focus trap's cleanup then restored focus to the button that had opened
  it; and Chromium applied the SAME keypress's default action to
  whatever was focused by then — clicking the opener and reopening the
  dialog. The rename had already landed, so the symptom was "it worked
  and the dialog is still up", which reads like the close is broken.
- **Fix.** `e.preventDefault()` on the Enter we consume.
- **Test.** Both new references E2E tests assert the dialog count is 0
  after an Enter; the mechanism was found by the first run of them.
- **Lesson.** Second instance, so it is a rule now: **a key handler that
  consumes a key AND moves focus must preventDefault it.** The default
  action is applied late, against wherever focus ended up, so "I handled
  it" and "the browser will not also handle it" are two separate
  statements and only one of them is free.

### Bug (T-73) — one Escape closed every open dialog

- **Root cause.** Each open dialog registered its own window keydown and
  closed on any Escape it saw. Reachable today by pressing `?` over a
  tutorial coachmark: one Escape dismissed the shortcuts overlay AND the
  tour behind it. The same gap T-72 closed for the `?` key itself, one
  key over.
- **Fix.** A claim stack in `hooks/useFocusTrap.ts`. Each dialog takes a
  numbered claim while it is open and asks `isTopmost()` before acting
  on a key — Escape and Tab both. The claim is an ID released by
  identity, not a depth compared against a count, so an out-of-order
  close leaves the survivor live rather than inert. `<Modal>` also moved
  to `z-[1200]`, above the coachmark's `z-[1000]`: the dialog that owns
  the keyboard has to be the one on top of the screen, or the overlay
  `?` raises is dimmed under a scrim and unclickable.
- **Test.** `tests/e2e/home-chrome.spec.ts` "Escape closes only the
  topmost dialog" (one Escape closes the overlay, the coachmark
  survives, a second closes it, and `elementFromPoint` proves the
  overlay is really on top). `useFocusTrap.test.ts` pins the pure
  predicate at every ordering; `interactionWiring.test.ts` pins that
  both dialogs consult it, because Modal-over-Modal is not reachable in
  today's app and no DOM test can reach that half.
- **Lesson.** **Window-level listeners are broadcast, not delivery.**
  Every handler for a key sees every press of it, so "the newest one
  wins" is a claim that has to be stated somewhere both handlers can
  read. Count-based guards answer "is anyone else here"; only an
  identity claim answers "am I the one who should act".

### Bug (T-64) — the coachmark said aria-modal and trapped nothing

- **Root cause.** `role="dialog" aria-modal="true"` with no Tab trap and
  no focus restore, written before `Modal` existed and never revisited.
  Tab walked straight out into the studio behind the scrim — controls
  the mouse cannot reach (the scrim eats clicks) and the keyboard can,
  which is the worst of both. Rider: the 300 ms target poll built a
  fresh rect object every tick and handed it to setState unconditionally
  (React compares by identity, so an unmoved target re-rendered the card
  ~3x/s) and re-issued `scrollIntoView({behavior:'smooth'})` with it, so
  the page crawled under a coachmark nobody had touched — 7 scrolls in
  two seconds, measured.
- **Fix.** `Modal`'s trap moved into `hooks/useFocusTrap.ts` and the
  coachmark calls it — one implementation, two dialogs, the T-15
  `useUndoRedoHotkeys` precedent. The poll compares before it writes
  (`sameRect`, half-pixel epsilon) and the scroll fires once per step,
  because bringing a target into view belongs to ARRIVING at a step, not
  to watching it.
- **Test.** `tests/e2e/home-chrome.spec.ts` — "the tutorial coachmark
  traps Tab and restores focus to its opener" (red on the unfixed build:
  one Tab landed on `Home`) and "scrolls its target into view once per
  step, not 3x a second" (red: 7). `Tutorial.test.ts` pins `sameRect`
  including a hair over the epsilon; disabling the shared trap fails the
  coachmark test AND both pre-existing Modal-contract tests, which is
  what "shared" means.
- **Lesson.** **`aria-modal="true"` is a promise about the keyboard, not
  a label.** An element that claims it owes a focus trap and a focus
  restore, and the way to keep that promise everywhere is one
  implementation every dialog calls — a second copy is a second thing to
  forget. And for polls: **a timer that recomputes state must compare
  before it writes.** A fresh object is never equal to the old one, so
  an unconditional setState turns "watch for a change" into "re-render
  forever".

---

## 2026-08-17 — the release runner catches platform-sensitive TESTS, again (v1.5.0)

### Bug — two wave-era tests failed only on windows-latest
- **Root cause.** Two test constructs that every linux run waves
  through: (1) protocol.test.ts compared the no-file-access recorder's
  verbatim paths (forward slashes — what the handler passes to fs)
  against `path.join`-built expectations (backslashes on win32);
  (2) autosaveCorruptInfo.test.ts slices AutosaveRestore.tsx between
  multi-line indexOf markers containing bare \n — a CRLF checkout
  (core.autocrlf) makes indexOf return -1 and the slice silently comes
  out EMPTY, so `expect('').toContain(...)` was the failure, not the
  product.
- **Fix.** Separator-insensitive comparison at the assertion (the
  recorder stays verbatim); LF-normalize the source at read time.
- **Test.** The same two, now green on both platforms (linux locally;
  win32 by the re-run release workflow).
- **Lesson.** Third instance of the class (pathToFileURL drive
  letters, filter availability, now separators + line endings): **a
  test that touches paths, file contents, or platform binaries is
  itself platform-sensitive code.** Structural tests that slice source
  by multi-line markers must normalize line endings; path comparisons
  must normalize separators. The release workflow's test steps remain
  the only Windows execution — treat every red there as a gift.

---

## 2026-08-17 — T-65 + T-71 + T-72: a rule that was only ever enforced where it was found

Three bugs, one shape: a rule the app genuinely holds — square pixels,
color comes from tokens, a dialog owns the window — written down at the
one call site where somebody hit it, and nowhere else. Each survived
because the places it was missing looked exactly like the places it was
present.

### Bug (T-65) — auto-cropped exports were anamorphic by ~0.25%

- **Root cause.** `autoCropForAspect` can only snap a crop to even
  pixels, so a 16:9 target off a 1080x1920 source crops 1080x606 —
  1.7822:1, not 1.7778:1. `scale` preserves the SOURCE display aspect
  rather than forcing square pixels, so ffmpeg banked the difference as
  `SAR 405:404` and the file every player stretched back to 1.782:1 was
  the "1920x1080" one the user uploaded. T-12 had fixed exactly this in
  `runReframe` and `concat.ts` already carried it, but the fix was
  written as a fact about those two graphs instead of a rule about
  crop-then-scale, so `filters.ts` — the graph every platform export
  goes through — never got it.
- **Fix.** `setsar=1` on the shared `scaleFilter`, mirroring
  `runReframe`'s `crop,scale,setsar=1`. One line, and it covers every
  preset, every custom preset and every effect stacked after the scale.
- **Test.** `tests/integration/media.spec.ts` — "an auto-crop that
  cannot land on the exact target aspect still ships square pixels"
  exports the portrait fixture to the YouTube preset and probes the
  real encode for `SAR 1:1` / `DAR 16:9`. Red on the unfixed build:
  `expected '405:404' to be '1:1'`. The autoZoom test gained the same
  SAR assertion, because `zoompan` runs AFTER the setsar and a filter
  appended past the scale is exactly how this would come back. The
  T-50 custom-vs-platform identity test now pins the shared value
  absolutely as well as relatively — an equality alone passes happily
  when both paths are wrong together.
- **Lesson.** Square pixels are a property of any crop-then-scale
  graph, not of the graph where the bug was reported. When a fix is a
  one-line invariant, grep for the shape (`scale=` here, all four
  hits) in the same pass and either fix or explicitly exempt every
  one — the ticket that found it names one site, and the other sites
  will not name themselves. And it is Layer 5 that can see this at
  all: SAR is not in the command string, it is in the file ffmpeg
  wrote.

### Bug (T-71) — three meanings lived in raw Tailwind palette classes

- **Root cause.** The palette had no semantic tier, so danger, warn and
  ok were spelled `text-rose-300`, `bg-amber-300`, `bg-emerald-400`,
  `border-amber-400/40` in a dozen files. Tailwind's defaults resolve
  all of them, so nothing fails, nothing looks broken, and a retheme
  walks straight past every one — the same disease as T-56's
  `bg-pink-400` playhead, an order of magnitude wider. One of them
  (`hover:bg-rose-500` on MoodBoardPanel's remove chip, glyph left at
  inherited ink) had been sitting at 2.93:1 the whole time: neither
  color was a token, so no contrast rule ever looked at the pair.
- **Fix.** `danger` / `danger-soft` / `danger-strong`, `warn`, `ok` /
  `ok-strong` in both palette files and the sync test, at the values
  that were already on screen — a rename, not a redesign. Two tiers
  because both were in use and mean different things: the readable
  text tone, and the saturated mark tone under it. No `warn-strong`:
  `amber-400` IS `ember`, so warning surfaces moved onto the token
  that already claimed warnings in the guide, and a test now fails if
  any other token is ever given the ember hex. The chip took
  `hover:text-bg-base` (7.20:1), the same dark-on-fill answer
  `.btn-primary` already uses against accent.
- **Test.** `tests/unit/designTokensInSync.test.ts` — the three tier
  tests, "has no second name for the ember hex", and the AA blocks
  covering each tone on all three surfaces, on a wash of its own strong
  tone, and dark-on-danger-fill. E2E locators that keyed on the old
  class names moved with them (`references.spec.ts`,
  `record.spec.ts` x2, `video-pipelines.spec.ts`, `image.spec.ts`) —
  which is itself the discrimination: a class rename with no test
  pointed at it is a rename nothing can check. Mutations: one wrong
  hex in `tailwind.config.js` reddens the sync test; the notice card's
  `border-ember/40` swapped for `border-danger-strong/40` reddens the
  T-30 references test.
- **Lesson.** "Use tokens" only holds where a test can see a token. A
  className is invisible to typecheck and to unit tests, so the two
  things that make the rule real are the sync test (the name exists in
  both files) and an E2E locator or contrast assertion pointed at the
  site. Corollary found here: the moment a token becomes a `bg-*`
  under text it is a new pairing and needs its own AA check — the
  bright fill tones all need `text-bg-base`, and `ink-base` on them
  looks perfectly fine while failing.

### Bug (T-72) — `?` stacked the shortcut overlay over an open dialog

- **Root cause.** The `?` window listener had only the T-13
  `INPUT`/`TEXTAREA` guard, so it never asked the second question T-68
  had already answered for the studios: who owns the window right now.
  It could not simply call `isModalOpen()` either — HotkeyOverlay
  renders its OWN `Modal`, so once open it is one of the modals the
  guard counts, and the naive version would have made `?` unable to
  close the thing `?` opened, with the panel still promising "Press ?
  again to close." The same shape was live on `/record`: Escape stops
  the take, `?` opens a Modal mid-take, and one Escape reached both
  handlers — checking the shortcut list cost the user their recording.
- **Fix.** `Modal` exposes the count it already kept
  (`openModalCount()`), and the overlay subtracts its own claim:
  `openModals <= (overlayOpen ? 1 : 0)`. RecordStudio's Escape takes
  the plain `isModalOpen()` guard, since it owns no modal.
- **Test.** `tests/e2e/image.spec.ts` (T-68 test, extended) — `?`
  behind the Variants dialog leaves exactly one dialog up and it is
  the Variants one; with nothing open `?` opens AND closes the
  overlay. `tests/e2e/home-chrome.spec.ts` — the third dismissal path.
  `tests/e2e/record.spec.ts` — `?` mid-take, Escape closes the overlay
  only, Stop still on screen, then Escape really does stop. Unit:
  `HotkeyOverlay.test.ts`, the four count/self cases. Red before the
  fix: two dialogs where the test wanted one, and `Stop` gone from the
  recording screen. Mutation: the naive `openModals === 0` guard
  reddens both the unit self-close case and the home-chrome `?`-close.
- **Lesson.** A guard that a component applies to itself needs a
  self-exemption, and the honest way to write one is to subtract your
  own claim from a count rather than to special-case your own name.
  Second: when a global binding is added, check it against every OTHER
  global binding on the routes it covers — `?` and Escape were both
  documented in the same table, on the same route, and nobody had put
  them in a room together.

---

## 2026-08-17 — T-68 + T-69: a control that answers for something that is no longer there

Two bugs, one shape: a claim that stayed true after the thing it
described was gone. A window-level key binding kept answering after a
dialog took the window; a source selection kept naming a window after
the list stopped containing it. Both are silent — the user sees a
control behaving normally and finds out later, from a layer that has
vanished or an error out of `getUserMedia`.

### Bug (T-68) — Delete removed the layer behind the Variants dialog

- **Root cause.** ImageStudio's window `keydown` handler exempted
  `INPUT`/`TEXTAREA` and nothing else, so "is anyone else entitled to
  this keystroke?" was answered by the tag of the focused element
  alone. A Modal is not an element focus happens to be inside — it is a
  claim over the whole window — so with the Variants or Templates
  dialog up, Delete still reached `removeLayer`, R/O/L/P still switched
  the tool on a canvas nobody could see, and the same hole in the
  shared `useUndoRedoHotkeys` let Ctrl+Z rewrite the very document the
  dialog was rendered from. Nothing was visible until the dialog closed.
- **Fix.** `Modal` counts its own open instances and exports
  `isModalOpen()`; ImageStudio's handler and `undoRedoIntent` both
  return early on it. A counter rather than a boolean because dialogs
  stack (a confirm opened inside ExportDialog must not un-guard the
  outer one), and a counter rather than a `[role="dialog"]` query
  because the DOM answer is both wider (any dialog, Modal or not) and
  later (a keydown re-deriving what the component already knows).
- **Test.** `tests/e2e/image.spec.ts` — "T-68: every studio hotkey is
  inert behind an open dialog, and works again after it closes" drives
  Delete, Backspace, R/O/L/P and Ctrl+Z behind the Variants dialog and
  asserts the layer list, the layer names and the tool badge are
  untouched, then closes the dialog and drives the same keys to their
  real end states so the fix cannot be "hotkeys off". Unit half:
  `useUndoRedoHotkeys.test.ts` — "never fires while a Modal is open".
  Red before the fix: `Layers (2)` where the test wanted 3. Mutation:
  with `if (e.modalOpen) return null` deleted, the Ctrl+Z assertion is
  the one that goes red.
- **Lesson.** A window-level key handler needs two guards, not one:
  who owns this KEY (T-63 — a focused button owns Space) and who owns
  the WINDOW right now. The second question has exactly one honest
  source, the component that took the window, which is why the answer
  belongs in `Modal` and not in each studio's idea of what a dialog
  looks like.

### Bug (T-69) — Start recording stayed enabled over "no screens found"

- **Root cause.** `chooseSource` auto-selected the first source only
  when nothing was selected yet (`if (first && !selectedSourceId)`) and
  never looked at the selection again. That is right exactly once — the
  first search. Every refresh after it kept an id the new list might
  not contain, so a user who picked a window, closed it, and hit
  "Refresh sources" had Start recording enabled directly over the T-41
  card telling them there was nothing to record. The refusal arrived
  much later, from `getUserMedia`, in the app's least specific words.
- **Fix.** One reconcile at the point the list is replaced: keep the
  selection if the new list still has it, otherwise take the first
  entry, otherwise null — which turns the old auto-select into a
  special case of the same rule instead of a second one. The failure
  path reconciles against an empty list too: a refresh that was refused
  has no more claim to a stale id than a refresh that came back empty.
- **Test.** `tests/e2e/record.spec.ts` — "T-69: a refresh reconciles
  the selection — dropped when the list empties, moved when it changes"
  walks the real screen, a stubbed-empty refresh (Start disabled, T-41
  card up), a changed list (selection moves to a source that IS listed,
  Start stays enabled), and a refused refresh. Red before the fix:
  Start enabled after the empty refresh. Mutations: dropping instead of
  reselecting kills the auto-select the first refresh depends on;
  keeping any selection while the list is non-empty leaves the
  surviving source unselected.
- **Lesson.** A selection is a reference into a list, and every
  replacement of that list is a chance for the reference to dangle.
  Reconcile it where the list is assigned — the one place that knows
  both the old id and the new list — rather than trusting the control
  that reads it downstream to notice.

---

## 2026-08-17 — T-56 + T-61 + T-63 + T-66: the layer on top must not eat the gesture, the number, or the sentence

Four small UI residues across three studios, and three of them are the
same shape: something drawn or handled ON TOP of a surface quietly took
what belonged to the surface underneath. A decoration took the pointer
(T-61), a container key handler took the key (T-63), a stale message
took the answer (T-66). The fourth is the reason the other three lived
so long unseen: what nothing can measure, nothing corrects (T-56).

### Bug (T-61) — a cut drag that started on an existing cut did nothing

- **Root cause.** wavesurfer 7.12's `Region.initMouseEvents` calls
  `makeDraggable(element)` unconditionally — `drag: false` /
  `resize: false` only make `onMove`/`onResize` no-ops, they do not
  stop the listener being attached. That draggable's document-level
  `pointermove` handler calls `preventDefault()` the moment the
  threshold is crossed, and `enableDragSelection`'s handler — added
  later, on the wrapper, so it runs second — opens with
  `if (t.defaultPrevented) return`. Press on a stored cut and the new
  drag was consumed by a region that had nothing to do with it: no
  selection, no chip, no error. The exact gesture a user makes to widen
  a cut, answered with silence.
- **Fix.** Stored cuts are marks, not controls — they are removed
  through their chips — so the mark is now pointer-transparent:
  `region.element.style.pointerEvents = 'none'` at `addRegion`. No
  pointerdown on the region, no draggable, and the gesture is an
  ordinary drag selection wherever it starts. The behavior chosen is
  "creates its own cut", not "extends the one under the press": that is
  what a drag already does everywhere else on the waveform (a drag that
  ENDS inside a cut has always got its own chip), and the panel copy
  promises one drag, one region.
- **Test.** `tests/e2e/audio.spec.ts` — "waveform drag makes cut
  regions, and cut chips remove them" now drags 70% -> 95% starting
  squarely inside the 60%..80% cut and asserts a fourth chip whose
  start is inside that cut and whose end runs past it, plus
  `pointer-events: none` on the mark itself. The T-36 "starts in the
  gap" workaround note is retired. Red: the drag helper timed out with
  `the drag never reached its extent (last read: NaN)` — the selection
  region never existed.
- **Lesson.** Look for the listener, not the flag. A library that
  offers `drag: false` has told you what its region will DO, not what
  it will LISTEN to; the two are different questions and only the
  source answers the second. And the general rule this repo keeps
  re-learning: anything drawn over an interactive surface has to be
  `pointer-events: none` unless it is itself a control. The Timeline's
  clip range and playhead already carry that comment.

### Bug (T-63) — Space on a focused crop preset went to the transport

- **Root cause.** The Player's key handler sits on the column that
  holds the crop row, the picture and the transport, and exempted only
  `INPUT`/`TEXTAREA`. A `<button>` is neither, so Space on a focused
  crop preset reached `togglePlay()` — and its `e.preventDefault()`
  then suppressed the button's OWN activation on keyup. The ticket
  described this as "activates the button AND toggles playback"; the
  red run showed worse. The preset never applied at all: the class
  stayed `bg-bg-hover`, the video started rolling, and the only thing
  the keypress did was the thing it was not aimed at.
- **Fix.** `if (tag === 'BUTTON' && e.key === ' ') return`. Per-key,
  not per-element: Space is how a keyboard user clicks a button, so the
  button owns it — while `,`, `.`, the arrows and I/O mean nothing to a
  button and stay available from anywhere in the column, which is what
  makes them feel global inside the player. Scoping the whole handler
  to `e.target === e.currentTarget` would have been fewer characters
  and would have cost the user those four bindings after any click.
- **Test.** `tests/e2e/video-core.spec.ts` — "player transport" focuses
  the 1:1 preset, presses Space, and asserts the preset applied, the
  video stayed paused and the playhead did not move, then presses
  ArrowRight from that same focused button and asserts the nudge still
  lands. The pre-existing Space-from-the-column coverage above it is
  untouched.
- **Lesson.** A key handler on a container is a claim over every key of
  every control inside it. Exempt by what the focused control does with
  THAT key, not by what kind of element it is — and remember that
  `preventDefault()` on keydown reaches forward into the activation the
  browser was going to perform on keyup, so a container handler that
  fires on a control does not merely double up, it can replace.

### Bug (T-66) — "No results." printed underneath a failure notice

- **Root cause.** The panel's two conditions were written for two
  states that were once far apart: an amber notice for "the search
  could not run", and "No results." for `results.length === 0`. A
  notice response also carries zero results, so both rendered — and
  since T-30 routed the first-hop failure through the notice too, that
  pair is the COMMON failure view: an outage message with "the search
  ran and found nothing" printed under it.
- **Fix.** One condition — `&& !response.notice`. The delete toast in
  MoodBoardPanel got the other half of this ticket: reversible since
  T-58, so it says so ("Deleted — press Ctrl+Z to undo."). No other
  studio advertises undo in a toast, so this is the pattern to copy,
  not to diverge from.
- **Test.** `tests/e2e/references.spec.ts` — the notice test asserts
  "No results." is absent in both notice phases, and a new phase 4
  stubs `search:images` in MAIN to answer the way DuckDuckGo answers a
  query with no hits (a normal response, zero results, no notice) and
  asserts the copy IS there — without it, deleting the branch outright
  would have passed. The delete-toast pin now carries the exact
  sentence.
- **Lesson.** Two conditions written for two states are one bug the
  moment a third state satisfies both. When a new failure path is
  routed into an existing view (T-30 did exactly that), re-read every
  other condition on that screen — the new route is what makes an
  impossible pair common.

### Bug (T-56) — a raw palette color and a duration that stopped early

- **Root cause, colors.** The Timeline playhead was `bg-pink-400` and
  the waveform's cut regions were `rgba(244, 63, 94, 0.35)` +
  `bg-rose-500/20` — raw Tailwind palette values, two lines under a
  `tokens.ts` import in one case. Round 19 rethemed the app around them
  because nothing could see them: `designTokensInSync` compares the two
  token FILES, and a color that is in neither file is invisible to it.
  They are now `bg-ember` (a token that existed in `tokens.ts` and was
  missing from `tailwind.config.js` because only JS had needed it) and
  `withAlpha(ACCENT, …)`.
- **Root cause, duration.** The Timeline's coordinate space was
  `probe.duration`. ffprobe reports the container's rounded number and
  the decoder has the real one — 2.000 vs 2.020136 on the fixture — so
  the track's right edge sat ~20 ms short of the end of the file and
  the last frames were unreachable by click, by drag and by End. T-52
  fixed exactly this for the Player's own nudge and the Timeline kept
  the old ceiling.
- **Fix.** The Player publishes the element's duration on
  `durationchange`; `playableDuration(source, mediaDuration)` is the
  one function the track, the `aria-valuemax`, the transport readout
  and `requestSeek`'s clamp all read. Non-finite and non-positive
  values (NaN before metadata, Infinity for a live stream) land as
  null, and a new source clears it.
- **Test.** `designTokensInSync.test.ts` gained the ember pair, the
  playhead's contrast on both the track and the clip-range fill, and
  `withAlpha`'s exact output + its refusals. `videoStore.test.ts` pins
  `playableDuration`, what the element is allowed to publish, and that
  a position past the probe but inside the element is NOT clamped (the
  T-47 restore parks the playhead through that same channel). E2E: the
  keyboard-scrubber pin now asserts `aria-valuemax` and End land on the
  element's duration, and the scrub test clicks the far end of the
  track and asserts the playhead lands PAST the probe duration.
- **Lesson.** A checker that compares two files cannot see a value that
  is in neither. That is not an argument against the checker — it is
  the reason a color has to be in the table at all, and why "it is a
  Tailwind class so it must be fine" is the exact shape of the mistake.
  The duration half is the same lesson in numbers: ffprobe describes
  the container, the decoder plays the file, and every surface that
  claims to reach "the end" has to be built on the second one.

## 2026-08-17 — T-49 + T-41 + T-43: a control is a promise, in both directions

One entry for three tickets, because they are one lesson seen from
three sides. Every one of them is a gap between what a control implies
and what the app actually does with it: two preferences the UI let the
user set and then forgot (T-49's watermark corner, T-43's MP4
checkbox), one settings write no user ever asked for (T-43's
mount-write), one state with no words on it (T-41's empty source list),
and one set of words with no state behind it (T-49's dead toast). The
same sentence covers all five: what is on screen is the promise, and
the file on disk and the copy in the panel both have to keep it.

### Bug (T-49) — the watermark remembered half of itself
- **Root cause.** `runExportQueue` persisted `streamerHandle` and
  `filenameTemplate` and nothing else, while the position `<select>` was
  plain component state seeded at `'bottom-right'`. A user who set
  `@handle` + "top left" and came back the next day got their handle in
  the corner they had rejected — and no way to tell, short of exporting
  and looking at the file, because the picker showed the default as
  confidently as it would have shown their choice. Two halves of one
  preference, one of them remembered.
- **Fix.** A `watermarkPosition` settings key, written in the same block
  as the handle (`if (watermark) { … }`, so a blank watermark still
  writes neither) and restored in the same mount effect, guarded against
  a stored value that is no longer one of the four corners. The four
  corners are now one `WATERMARK_POSITIONS` array feeding both the guard
  and the `<option>` list, so a fifth corner cannot be offered by the
  picker and rejected by the restore. Four registries move together, as
  they always do here: the `SettingsKey` union, the IPC allowlist, the
  electron-store schema, and `settingsKnownKeys.test.ts`.
- **Test.** `tests/e2e/video-pipelines.spec.ts` — "the watermark reaches
  the filter graph, and both halves of it survive a relaunch (T-49)"
  keeps the drawtext half and now asserts `watermarkPosition` on disk,
  then relaunches on the SAME userData, re-imports the footage, and
  reads `@imagii_e2e` and `top-left` back off the live panel (the
  two-launch technique record.spec uses for the webcam corner). The
  four-file queue test asserts the pair is absent together when the
  watermark is blank. Red-green: the old pin was
  `expect(JSON.stringify(config)).not.toContain('top-left')`.

### Bug (T-49, second half) — a refusal nobody could ever reach
- **Root cause.** `runExportQueue` opened with a
  `queue.length === 0 → toast.error(…)` branch. The Export button is
  disabled at `totalQueued === 0`, and `totalQueued` is the sum of the
  same `queuedPresets()` the queue loop pushes — so the toast could only
  fire if those two disagreed, which they cannot. Dead copy is worse
  than no copy: it reads as a covered case in review, it survives
  refactors nobody tests, and if the impossible ever happens it is the
  message that has never once been seen by anyone.
- **Fix.** Deleted, with a comment naming the button that does the real
  refusing so the branch is not "restored" by a future reader.
- **Test.** `tests/unit/interactionWiring.test.ts` (+3) — the copy is
  gone from the panel source, the disabling condition is still there
  (delete it and the branch stops being dead), and both watermark keys
  are written in one block. A string nothing renders is invisible to a
  DOM test, which is exactly how it survived long enough to be filed;
  the E2E keeps its toast-log tripwire for the other direction.
  Red-green: re-adding the toast line reds the source pin — as did, on
  the first run, a comment that merely quoted the deleted sentence.

### Bug (T-41) — "no screens found" looked exactly like "not looked yet"
- **Root cause.** `chooseSource` flipped a phase to `'choosing'`, and
  the `'idle'` and `'choosing'` branches rendered identical markup. When
  `desktopCapturer` answered `[]` — a locked workstation, Wayland with
  no portal, macOS with screen recording denied — the placeholder card
  came back verbatim: same button, no message, no spinner, no toast. The
  button looked broken on precisely the systems where the user most
  needs to be told what to do.
- **Fix.** The ambiguous phase is deleted, not patched. `Phase` is now
  `'idle' | 'recording' | 'saving'` and the source list carries its own
  `'never' | 'searching' | 'done'`, which is the question the card was
  actually being asked. Three states, three renders: the invitation; the
  wait ("Looking for screens and windows…", button disabled so it cannot
  be double-fired); and the answer — an amber line in the Audio card's
  own register, "No screens or windows found. Click "Refresh sources"
  after granting screen-recording permission." Adding the wait made an
  error path mandatory rather than optional: a rejected `listSources`
  used to leave a phase nobody could see, and would now leave the wait
  on screen forever, so the catch toasts through `ipcErrorMessage` and
  the `finally` always lands on `'done'`.
- **Test.** `tests/e2e/record.spec.ts` — "zero capture sources says so"
  drives all three states off a main-side `getSources` stub held back
  1.5 s (an instant stub cannot show an in-flight state), asserts the
  exact copy and the amber class, asserts no toast is raised for an
  empty-but-successful search (`[role="status"]`, react-hot-toast's own
  aria wrapper), and then swaps in a THROWING stub to prove the refusal
  path names the fault, strips Electron's invoke envelope, and leaves
  the wait. Red-green: the old pin asserted no "no … found" text existed
  anywhere on the page.

### Bug (T-43) — one preference of three, and a write nobody asked for
- **Root cause.** Two faults with one shape. (a) `convertToMp4` was
  component-local `useState(true)` while the webcam corner was a
  settings key, so the one Record preference a user is most likely to
  change permanently — I want WebM, not a slow convert — reset on every
  visit to the route, including a mid-session trip to Home. (b) The
  corner's persistence was an effect keyed on the value, and an effect
  keyed on a value runs on mount, so merely arriving at /record stamped
  `record.webcamCorner: "bottom-right"` over an absent key. Harmless in
  value and wrong in kind: the settings file recorded a decision the
  user had not made, and "did they choose this or did they walk past it"
  became unanswerable from disk.
- **Fix.** `record.convertToMp4` joins the corner as a settings key
  (same four registries), and BOTH controls now write in their own
  `onChange` instead of through an effect — a write is a user action by
  construction, no `userTouched` ref required. The mount effect is
  reads-only. That is one fewer effect and one fewer piece of state than
  a touched-guard would have cost.
- **Test.** `tests/e2e/record.spec.ts` — "MP4 checkbox persists like the
  corner, and an untouched visit writes nothing (T-43)" snapshots
  config.json's bytes AND mtime once the app has settled on Home, walks
  into /record, waits 2 s (the old mount-write landed inside 200 ms) and
  asserts the file is untouched to the byte; then unchecks, reads
  `false` off disk, proves a Home round trip keeps it, relaunches on the
  same userData and finds the box still unchecked, and re-ticks to prove
  the binding runs both ways. The corner test carries the same
  no-write-on-arrival assertion. Red-green: both old pins
  (`record.webcamCorner === 'bottom-right'` after mere arrival; the MP4
  box checked again after a route round trip) fail on the fixed build.

### Lesson
**A control on screen is a promise about state, and the promise runs in
both directions: remember what the user chose, store only what the user
chose, and say out loud what actually happened.** Three practical rules
came out of this batch. First, a preference is not "persisted" until
the control that shows it is restored from disk on a fresh launch —
half-persistence (the handle without its corner, the corner without the
MP4 box) is the worst state, because the UI looks equally confident
about the value it kept and the value it invented; when a preference
has two fields, write them in one block so a future edit cannot drop
one. Second, persist from the event, not from an effect: an effect
keyed on a value cannot tell a user's choice from a component's
default, so it writes on mount, and every "was this chosen?" question
about the settings file becomes unanswerable. Third — the honesty half
— every state a user can reach needs words, and every set of words
needs a state that reaches it. The two failures look opposite and are
the same review question, asked in each direction: for this state, what
does the panel say, and for this sentence, what does the user do to see
it? An empty result rendered as an untouched panel is a lie by
omission; a toast behind a condition that cannot occur is a lie in the
other direction, and neither one shows up in a test that only drives
the happy path.

---

## 2026-08-17 — T-54 + T-46: the image capture had one more thing the canvas showed and it did not

One batch, one lesson, third round running on the same helper. T-45
took the window's zoom out of the export MATH; T-53 took the editor's
chrome out of the export CONTENT; this pair finishes the list — the
part of the document that was never in the render tree at all, and the
one capture path that had never been routed through the shared helper.

### Bug (T-54) — every export dropped the document's background
- **Root cause.** `doc.background` was applied as a CSS `background` on
  the Konva stage's container element (`Canvas.tsx`'s `<Stage style>`).
  Konva's `Stage._toKonvaCanvas` draws NODES into a fresh off-screen
  canvas; a CSS property on the host element is not a node and is not in
  that canvas. So every export lost it: a PNG of the 1280x720
  `yt-thumb-bold` template came out with a fully transparent
  `rgba(0,0,0,0)` where the canvas showed `#241614`, and the JPG — no
  alpha channel to carry the hole — composited the same pixels onto
  BLACK. The user's thumbnail was a dark design on screen and a
  transparent-or-black design in the file. It survived T-45 and T-53
  because every export assertion to that point read the PNG header
  (size) or compared two exports of the same doc to each other (chrome):
  both are blind to a background that is uniformly missing from every
  byte in every case.
- **Fix.** The background is now the first NODE of the document layer —
  a `<Rect name="background" width={doc.width} height={doc.height}
  fill={doc.background} listening={false} />` — and the CSS property is
  gone. Chosen over the two capture-time alternatives (adding a
  temporary background layer inside `captureDocument`, or compositing
  the captured data URL onto a filled canvas): both leave TWO renderers
  of one property, CSS for the screen and a fill for the file, which is
  precisely the split that caused the bug and would have to be kept in
  step by every future export path. As a node it is one render, so
  screen and every capture — single PNG/JPG, emote pack, variants, and
  anything added later — agree by construction, `captureDocument` needs
  no change at all, and there is no capture-time mutation to flicker or
  to strand on a throw. `listening={false}` keeps the empty-canvas click
  on the Stage, which is what deselects. It is deliberately NOT tagged
  `chrome`: that tag means "hide for the capture", the exact opposite of
  why this node exists. Transparency needs no branch and no per-export
  control — a `transparent` fill draws nothing, so the overlay and emote
  templates (whose whole point is an alpha channel) still export
  transparent, and the same is true of any doc the user sets that way.
- **Test.** `tests/e2e/image.spec.ts` — "the document background lands
  in the bytes, and a transparent doc stays transparent" exports the
  1280x720 template as PNG and as JPG and samples one document pixel out
  of the real bytes with the repo's own bundled ffmpeg
  (`format=rgba,crop=1:1:x:y` — the `format` first because a JPEG
  decodes subsampled and `crop` rounds a 1x1 box down to 0x0), asserting
  exactly `{36,22,20,255}` for the PNG and within a JPEG tolerance for
  the JPG; the probe point is guarded against every layer box derived
  from the template module, so "background" is a claim and not a hope.
  It then applies the emote template through the Templates dialog and
  asserts the corner of the 112px pack member has `a === 0`, with the
  centre pixel asserted to be the circle's own fill as a positive
  control — otherwise "transparent corner" would also pass on an export
  that came out empty. `tests/unit/interactionWiring.test.ts` (+3) pins
  the three facts a later edit could quietly undo: the rect is first in
  the document layer, the CSS property has not come back, and the node
  is not tagged chrome. Red-green: on the unfixed build the PNG probe
  read `{0,0,0,0}` and the JPG probe `r=0` against 36; both flipped with
  the fix. The T-45 window-invariance and T-53 four-way chrome
  byte-identity tests were re-run and stay green — the background is
  constant across window sizes and chrome states, so painting it cannot
  break an equality between two exports of the same document.

### Bug (T-46) — variants showed a dead canvas, and saved at window size
- **Root cause.** Two faults in one dialog, both from it being the one
  capture path nobody had touched. (a) `ThumbnailVariants` kept
  `previews` in component state and only early-returned on `!open`, so
  the instance and its previews survived a close — and every edit. Close
  the dialog, hide a layer, reopen: four renders of a canvas that no
  longer existed, with the Generate button hidden precisely BECAUSE
  `previews` was non-empty, so there was no way back to a fresh render
  except the Regenerate button buried under the stale tiles. (b) It had
  its own local `getStageDataUrl()` calling `stage.toDataURL()` raw —
  the last raw stage capture in the renderer, T-53 having deleted the
  other one — so saving the "Warm" variant of a 1280x720 template wrote
  956x537, exactly the T-45 defect, months after T-45 fixed it in
  `ExportDialog`. The existing test asserted `pngSize(warm).w > 0`,
  which is true of every PNG ever written.
- **Fix.** (a) The previews now carry the document they were rendered
  from: `useState<{ doc, items } | null>`, and the render uses them only
  while `previews.doc === doc`. The store replaces the `doc` object on
  every edit and hands the same object back on undo, so identity IS the
  question being asked. Reopening an untouched canvas keeps the work;
  reopening after any edit shows the Generate button again. Clearing on
  close was the smaller change and the worse one — it throws away a
  render nobody invalidated. (b) The local capture is deleted; the base
  render goes through `captureDocument` like everything else, so a
  variant is the document at 1:1, without the editor's chrome (T-53) and
  with the background (T-54) — a variant of what the user sees.
- **Test.** `tests/e2e/image.spec.ts` — "variants: generate four tiles,
  save one, regenerate, save all" pins the saved bytes at exactly
  `1280x720` (the old assertion was `w > 0`) for the single Save and for
  all four of Save all, having first asserted the on-screen stage is NOT
  1:1 so the number is a claim about the capture; and drives the reopen
  both ways — untouched keeps the four tiles, hidden-layer shows zero
  tiles and the Generate button. `tests/unit/interactionWiring.test.ts`
  (+4) pins the `captureDocument` route, the absence of any raw stage
  capture, the identity check, and that Generate and Regenerate are the
  same handler (which is what makes the E2E's re-read proof cover both).
  Red-green: the unfixed build reported `956x537` where `1280x720` is
  now asserted, and four tiles where zero are; the old stale pin
  (`stale === urls` with Generate absent) is inverted.

### Lesson
**A capture pipeline is only as complete as its least-visited path, and
"what the canvas shows" includes everything the canvas shows.** Four
rounds on one export: the zoom (T-45), the editor's furniture (T-53),
the background (T-54), and a second capture path that had silently kept
its own copy of the original bug (T-46). Two rules fall out. First: when
a property is rendered one way for the screen and another way for the
file, the file will eventually be wrong — the durable fix puts the
property in the render tree BOTH paths already share, rather than
teaching the export path to reproduce it. Second: one shared capture
helper is only a fix for the call sites that actually call it. T-45 and
T-53 both landed in `captureDocument` and both were correct, and a
component fifty lines away kept a private `stage.toDataURL()` and stayed
broken through both. When a helper is introduced to make a mistake
unrepeatable, grep for the mistake, not for the helper. And note again
what hid it: dimension assertions are blind to content (T-53's lesson),
and equality assertions between two exports of the same document are
blind to anything uniformly missing from both. Only sampling an actual
pixel against an expectation derived from the document catches a
background that was never drawn.

---

## 2026-08-17 — T-59 + T-60 + T-57: three ways to lie about a failure

One batch, three failures in main-process error handling. They are
different bugs with one family resemblance: in each, the code knew
something had gone wrong and the user did not.

### Bug — a crashed convert kept the wreckage and reported in ffmpeg
- **Root cause.** T-44 taught `promoteTempWebm` to tell a deliberate
  cancel from a crash, and then fixed only the cancel: the crash branch
  was a bare `throw err`. So a real ffmpeg failure left the half-written
  .mp4 sitting at the name the user picked in the save dialog — killed
  long before the moov atom, openable by nothing — and rejected the IPC
  with ffmpeg's own sentence, which Electron wrapped and the renderer
  toasted whole: `Error invoking remote method 'recording:finalize':
  Error: convert-to-mp4 exit 1: <stderr tail>`. The reaping and the
  cancel were coupled for no reason other than the order the tickets
  were written in; ffmpeg leaves the same unplayable stub either way.
- **Fix.** The unlink moved above the branch, so both outcomes reap.
  `ConvertFailedError` now carries the exit code and signal as fields
  (T-44's argument, applied one level down: a caller that has to explain
  the failure should not be parsing ffmpeg's message back out of a
  string), `recordingConvertFailureMessage` turns those fields into the
  studio's own sentence — naming the failure, the take, and the one
  checkbox that gets the user a file anyway — and `console.error` keeps
  the real detail in main for the bug report. On the renderer side
  `src/shared/ipcError.ts` strips Electron's invoke envelope, so no
  catch that toasts a rejected `window.api.*` call can leak it again.
- **Test.** `src/main/ipc/recordingCancel.test.ts` — the round-32 pin
  ("crash still strands its partial output") flipped from `toBe(true)`
  to `toBe(false)`, plus the crash/discard discrimination in one test
  and four cases on the copy; `src/shared/ipcError.test.ts` (13);
  `tests/e2e/record.spec.ts` "a convert that really crashes says so in
  plain words and leaves nothing behind" — a real ffmpeg failure, the
  friendly copy asserted present and the envelope, the ffmpeg
  vocabulary and the calm discard copy all asserted absent.
- **Lesson.** When a fix splits a path in two, the half you did not come
  for is now a branch someone deliberately wrote. Whatever the old code
  did on that side is not "unchanged", it is endorsed — so it has to be
  read as a decision and defended as one, or it inherits the bug the
  ticket was about.

### Bug — "Discard recording" killed an unrelated import
- **Root cause.** `convert.ts` held one global slot. Whichever child
  spawned last owned it, so `cancelActiveConvert()` — the recorder's
  Discard button, and before-quit — SIGKILLed whatever happened to be in
  there. A user who dropped an flv on the importer and then discarded a
  take killed the import; the take's own convert ran happily on. The
  same slot made the first of two concurrent converts uncancellable: its
  registration was overwritten, so nothing could reach it, before-quit
  included. Both are the same mistake — the registry recorded "a
  convert" where the callers needed "whose convert".
- **Fix.** One entry per in-flight child, each carrying the owner
  (`'recording' | 'import'`) that cancellation keys on;
  `cancelConverts(owner)` for the buttons, `cancelAllConverts()` for
  before-quit, whose contract genuinely is everything. The entry is the
  job's handle, so a child that finishes clears its own registration
  instead of the whole slot. Per-job semantics from T-44 are untouched:
  the cancelled flag is still set before the kill, and each job still
  rejects with its own `ConvertCancelledError`.
- **Test.** `tests/integration/media.spec.ts` "discarding a recording
  leaves a concurrent import transcode running to completion" — two real
  encodes, one cancel, ffprobe on the survivor (Layer 5, because a fake
  child cannot prove which process the SIGKILL reached);
  `src/main/ffmpeg/convertCancel.test.ts` grew 10 -> 18 (scoping both
  directions, two jobs under one owner, cancelAll, and a finished
  convert no longer clearing someone else's entry).
- **Lesson.** A single-slot registry is a bet that two of the thing can
  never be in flight at once. The bet is invisible at the spawn site and
  is lost by a feature added a year later in another file — here, the
  round-20 change that pointed the importer at the recorder's
  converter. If a cancel button exists, the registry has to know whose
  work it is cancelling, not just that some work exists.

### Bug — an autosave that failed to clear said nothing, then said the wrong thing
- **Root cause.** Two halves. `clearAutosave` wrapped every `unlink` in
  `try {} catch { /* ignore */ }`, so a locked or read-only file
  resolved as success: "Autosave discarded.", banner gone, and the same
  autosave back on the next launch with nothing said. And
  `AutosaveRestore.discard()` had no `catch` at all, so on the days the
  call did reject the promise went unhandled — no toast, the banner in
  an ambiguous state, and (since T-33 made the corruption banner
  renderable) a Clear button users can actually reach doing nothing
  visible.
- **Fix.** `clearAutosave` checks whether each file is actually gone and
  throws naming the survivors — the check is `existsSync` rather than
  the errno, because a file that vanished underneath us is the outcome
  the caller wanted. `discard()` catches, toasts
  `Couldn't clear the autosave: <reason>. It's still on disk — close
  anything using it and try again.`, and dismisses nothing: the file is
  still there, so the banner and its button stay. Clear gained
  `disabled={busy}` to match Discard. The dead `lastRoute` settings key
  went out with it (declared in three places, read by none since T-47
  started restoring the route from the snapshot's `place` record).
- **Test.** `src/main/autosave.test.ts` (clearAutosave reports the file
  it could not delete, and names which one — driven by putting a
  directory in the file's place, which unlink refuses on every OS and
  for root too); `tests/e2e/home-chrome.spec.ts` "a clear that fails
  says so and leaves the banner and the file alone" — the refusal and
  then the same button succeeding, in one launch, so the two copies are
  read side by side; `tests/unit/interactionWiring.test.ts` for the
  catch and the busy gate; `settingsKnownKeys.test.ts` pins `lastRoute`
  deleted.
- **Lesson.** `catch { /* ignore */ }` on a delete is a promise that the
  delete does not matter. It did: it is the whole content of the button
  the user pressed. Swallowing at the bottom and no handler at the top
  is the same bug twice — the failure has to be raised where it is
  known and answered where the user is standing.

---

## 2026-08-16 — T-30: one outage, two different stories

### Bug — a first-hop search failure leaked raw IPC text
- **Root cause.** `searchDuckduckgoImages` scrapes in two hops: the search
  page for a `vqd` token, then `i.js` for the results. Only the second was
  inside the try/catch, so an unreachable network produced friendly copy
  ("DuckDuckGo search failed: …") when it killed the second request and
  Electron's raw `Error invoking remote method 'search:images': Error:
  net::ERR_…` when it killed the first — the same outage, and which
  sentence the user got depended on which request happened to die. The
  first hop was also where `encodeURIComponent` runs, so a query holding a
  lone surrogate rejected the channel before any request went out.
- **Fix.** The T-44 shape, reused: hop 1 raises a `SearchUnavailableError`
  sentinel over its whole region (URL build included), and `runImageSearch`
  — the channel body, lifted out of `ipcMain.handle` so it is testable —
  branches on that class and returns `searchFailureNotice(...)`, the single
  place the copy is written and now shared with hop 2. Anything that is not
  the sentinel is a bug rather than a failed search and still rejects.
- **Test.** `src/main/search/duckduckgo.test.ts` (the old "rejects — it does
  not notice" pin flipped to three typed-sentinel cases incl. the lone
  surrogate); `src/main/ipc/search.test.ts` (`runImageSearch`: both hops
  yield the identical notice object, blank query still short-circuits, a
  good search passes through); `tests/e2e/references.spec.ts` "Reference
  Search surfaces the friendly notice when the network is unreachable" —
  amber notice card carrying `DuckDuckGo search failed: net::ERR_…`, rose
  error card absent.
- **Lesson.** A guarded region that covers *some* of the steps a user thinks
  of as one action is not a guard, it is a coin flip. When an operation has
  several hops that fail the same way for the user, the failure has to be
  named once, at the origin, and translated once, at the boundary — and the
  boundary is where the shape of the answer stops being negotiable.

---

## 2026-08-16 — T-50 + T-42: the UI took a choice it had no way to honour

Two tickets, one root lesson, so one entry. Both are the same class — call
it the **promised affordance**. In each, a control accepted the user's
input, stored it, and rendered follow-on UI that only makes sense if the
choice were going to be honoured. Neither ever honoured it. Nothing threw,
nothing was logged, and both defects were invisible from inside the
component that contained them, because each one's evidence lives somewhere
else: in the file on disk, or in the panel next door.

### Bug — a saved custom export preset could never be used for an export (T-50)
- **Root cause.** `CustomPresetManager` was a complete CRUD surface: name,
  base platform, width, height, fps, both bitrates, save, list, delete,
  a confirm, real JSON files under `userData/export-presets`, and a parser
  hardened in round 14 against corrupt ones. Everything except a consumer.
  `ExportPanel`'s per-clip grid mapped `ALL_PLATFORM_IDS` and nothing else,
  so the five built-in checkboxes were the whole set of export targets a
  clip could have. `Clip.customPresetIds` existed in the type and was
  written by nothing. The modal's own footer said so out loud — "Custom
  presets currently scaffold metadata only" — which is the tell: the copy
  had been updated to describe the gap instead of the gap being closed, and
  once it read as documentation nobody treated it as a bug.
- **Fix.** The grid draws targets, not platforms. `queuedPresets(clip,
  customPresets)` returns the clip's platform presets followed by its
  custom ones, each already resolved to the advisory table's own
  `PlatformInfo` shape, and the grid, the `Export N` count, the safe-zone
  pre-flight and the job queue all iterate that one list — so a custom
  preset is not a parallel code path, it is another row. The encode side
  gets the same treatment: `ExportJobSpec` carries the whole `CustomPreset`,
  and `resolveExportPreset(baseId, custom)` is the single place its
  geometry, fps and bitrates replace the base platform's. `aspectRatio` is
  re-derived from the custom dimensions rather than inherited — a 1280x720
  preset built on Reels would otherwise auto-crop to 9:16 and then stretch,
  which is the wrong picture rather than merely the wrong number.
  Deleting a preset re-reads the list and prunes its id off every clip, so
  the checkbox, the count and the queued job disappear together; the prune
  is deliberately NOT pushed onto the undo stack, because an undo step there
  would offer to re-queue a preset whose file is gone. A job already handed
  to main keeps its dimensions, so an in-flight export finishes at the size
  it resolved. Two guards came with it, both at trust boundaries the feature
  newly crosses: bitrates are validated with one shared `isValidBitrate`
  (the manager refuses to SAVE a preset that could not encode; the export
  IPC refuses to RUN one), and `parseCustomPreset` now requires
  `basePlatformId` to be one of the five platforms instead of any non-empty
  string — the old contract let a hand-edited file resolve to `undefined`
  and throw on the next property read.
- **Test.** `tests/integration/media.spec.ts` "custom export presets (real
  ffmpeg)" (6 cases: encodes at the custom size and not the base's, honours
  the custom fps, crops to the custom aspect with geometry identical to the
  equivalent platform preset, survives autoZoom + hypeShake + speed, two
  presets on one base do not overwrite each other, and a job with no custom
  preset is still the platform path). `tests/e2e/video-pipelines.spec.ts`
  "a custom preset exports at its stored dimensions, and deleting it
  mid-batch leaves the running job alone (T-50)" — saves a preset through
  the real manager, queues it beside YouTube, deletes it while the batch is
  in flight, and ffprobes 960x540 out of the file. The CustomPresetManager
  test carries the flipped pins (grid 5 -> 6 checkboxes; the entry that was
  asserted absent is asserted present, tagged and tickable), the queued-then-
  deleted degradation, and the new bitrate refusal. Units:
  `resolveExportPreset` (7 cases), `videoStore` toggle/prune (10),
  `isValidBitrate` (6), `parseCustomPreset`'s base-platform guard (2), and
  `presetTablesInSync` now pins the renderer's `customPresetInfo` against
  main's `resolveExportPreset` on every base. Mutation: making
  `resolveExportPreset` ignore its custom argument turned five Layer 5
  assertions red with the base platform's numbers (`expected 1280 to be
  1080`, `expected '30/1' to be '24/1'`) and took the E2E ffprobe with it.
- **Lesson.** **A feature is finished at its consumer, not at its store.**
  Round-trip-to-disk is the easy half and the one that feels like progress:
  it has a visible surface, a file you can `cat`, and tests that pass. The
  half that makes it a feature is the place the saved thing gets USED, and
  nothing in the storage half fails when that place does not exist. When
  a control writes something, name the code that reads it before calling
  the work done — and if the honest answer is "nothing yet", that is a
  ticket, not a footer.

### Bug — a ticked webcam box with no camera silently recorded screen-only (T-42)
- **Root cause.** `startRecording` guarded the compositor with
  `if (showCam && effectiveCamId)`, and `effectiveCamId` is
  `selectedCamId ?? cams[0]?.deviceId ?? null`. With no camera attached
  that is `null`, so the entire branch — including its `catch`, which owns
  the only "webcam failed" message the studio has — was skipped. The user
  ticked "Include webcam in recording (picture-in-picture)", got a Corner
  picker as confirmation, recorded, and received a screen-only file with no
  warning at any point. The comment directly above that line said the
  fallback existed to kill "the exact UI-doesn't-match-output bug" — it
  killed the case where the dropdown was untouched, and created the case
  where there was no dropdown. Meanwhile the Audio card one panel over had
  handled its own zero-device state since it was written: `includeMic &&
  mics.length === 0` renders "No microphone found." The Webcam card had a
  `cams.length > 0` branch for its select and no `else`.
- **Fix.** Mirror the mic, in both places it differs. The panel renders the
  warning's twin — same sentence bar the noun, same amber, same slot the
  device select would have occupied — and the Corner picker is gated on
  `cams.length > 0` like the select beside it, because a corner is only a
  choice when there is something to put in one. In `startRecording` the
  guard moves INSIDE the `try`: a missing camera throws `No camera found`
  and lands in the existing catch, so the ticked box that cannot be
  honoured raises the same "Webcam failed: … Recording screen only." toast
  a dead camera raises. One failure path for the whole branch, not one path
  plus a silent hole.
- **Test.** `tests/e2e/record.spec.ts` "webcam checkbox with no camera warns
  exactly like the mic, and offers no Corner (T-42)" (asserts both warnings
  on screen together, so "mirrors" is checkable rather than claimed; select
  and Corner both absent; toggled both ways), "with a camera attached the
  webcam select and the Corner picker both appear (T-42)", and "Start with
  the webcam ticked and no camera says so, instead of silently recording
  screen-only (T-42)" — which drives a real take and matches the toast text
  exactly. The with-a-camera half needed a renderer-side `enumerateDevices`
  stub (`stubCameras`); that lifts the Webcam `<select>` out of the ledger's
  headless-limited block and keeps the Corner select — now gated — covered.
  Mutation: dropping the warning's render turned two named tests red.
- **Lesson.** **When two controls promise the same kind of thing, they need
  the same states, and the pair is the test.** The mic's zero-device branch
  was right there, three JSX lines away, and had been for rounds. What made
  the gap survivable was that each card was read on its own: the Webcam card
  is internally consistent, and only looks wrong beside its sibling. Also:
  **a guard that skips a branch skips that branch's error handling.**
  `if (thing && thingIsPossible)` reads as defensive and is the opposite —
  the impossible case is exactly the one the user must hear about, so the
  possibility check belongs inside the `try`, not in front of it.

### The shared lesson
**A control that accepts input has promised something; find the promise and
test it end to end.** Both defects passed every test that existed, because
every test asked "did the click change the state?" and both answers were
yes. The question that catches this class is the user's: *what did I get?* —
a file at the size the panel showed, a recording with the camera in it. That
question can only be answered where the artifact lands, which is why both
fixes are pinned at ffprobe and at a toast raised by a real take, not at a
checkbox's `checked` attribute. And when a promise cannot be met, saying so
is not an error path bolted on afterwards; it is the feature. The copy that
admits a gap ("scaffold metadata only") and the copy that is simply missing
(no zero-camera hint) fail the user the same way — one lies politely, the
other says nothing at all.

---

## 2026-08-16 — T-34: the coachmark that walked off the window, and the key that pressed itself twice

Both halves of the tutorial's chrome were built for the easy case and left
the hard one to chance: a clamp written for two of four placements, and a
keyboard shortcut that shared one keypress with the browser.

### Bug — a 'left'/'right' coachmark rendered past the window edge with its buttons unclickable
- **Root cause.** `computeTooltipPosition` clamped 'top'/'bottom' cards into
  the viewport horizontally and clamped 'left'/'right' cards only on the
  cross axis — never along the axis they are actually placed on. A 'right'
  step was laid out at `target.left + target.width + 16` and left there.
  Video Studio's step 2 points at `[data-tutorial="video-import"]`, the
  importer that spans the whole content column, so at 1280x800 the card
  started ~1038 px in and ran to 1486 px: a 206 px overhang carrying Skip,
  Back and Next. Eight steps across the four tutorials use left/right.
- **Fix.** One clamp for all four placements, and a documented order that
  MOVES the card instead of shrinking it: the requested side, else the
  opposite side, else the cross axis (a left/right request falls back to
  bottom then top), else the requested side clamped hard into the window.
  Every branch ends at the same clamp, so no placement can leave the
  viewport. The geometry takes the card's MEASURED size — a
  `useLayoutEffect` reads the real card and re-runs the placement before
  paint — because a guessed height decides "this does not fit below" for a
  card that plainly does, and the user then gets a coachmark beside the
  thing instead of under it. The measure/position loop settles in one pass
  because the clamp guarantees the card always has more room to its right
  than it occupies, so CSS shrink-to-fit can never squeeze it and its width
  cannot depend on where it was put.
- **Test.** `tests/e2e/home-chrome.spec.ts` "Video tutorial: the left/right
  coachmark stays inside a 1280x800 window and its buttons are clickable
  (T-34)" — drives that exact step in a real 1280x800 window, first proving
  the target really is too wide for its own side, then asserting the card
  and each button lie inside the viewport, that `elementFromPoint` at each
  button's center is that button, and that clicking Next advances the tour.
  `src/renderer/src/components/Tutorial.test.ts` covers the decisions
  underneath at every placement (61 cases: flips in all four directions,
  the cross-axis fallback, targets past each edge, a target that engulfs
  the window, a window smaller than the card). Mutation: restoring the
  pre-fix geometry (no fit test, no clamp on that axis) fails the E2E at a
  right edge of 1486.625 px, the same number the unfixed build produced.
- **Lesson.** **A clamp that covers some of its cases is a bug with a
  comment on it.** The old code looked deliberate — it called `clamp` on
  every return — but the argument it clamped was the cross axis in half the
  branches, so the half of the placements most likely to overflow (beside a
  full-width panel) were the half left unclamped. When geometry has N
  variants, the escape hatch belongs at the one exit they share, not in each
  branch. And the input that decides "does it fit" has to be the real size:
  a reserved box big enough to be safe is big enough to be wrong.

### Bug — Enter advanced the tutorial two steps
- **Root cause.** One keypress, two advances. The window `keydown` handler
  ran `next()`, React flushed the step change, the step-change effect pulled
  focus onto the newly rendered Next button, and Chromium then applied that
  same keypress's default action to whatever was focused by then — clicking
  Next a second time. The handler already knew about the collision and tried
  to dodge it by ignoring Enter while focus sat on a button, which fixed the
  common case and left the "focus is anywhere else" case advancing 1 -> 3. A
  user paging through with Enter read every other step.
- **Fix.** `e.preventDefault()` on the key the handler consumes. The
  deferral stays for the on-a-button case, so the two mechanisms are
  mutually exclusive by construction: either the button activates the key or
  the window does, never both. The decision is now a pure
  `tutorialKeyIntent({ key, onButton })` beside the other coachmark logic.
- **Test.** `tests/e2e/home-chrome.spec.ts` "Video tutorial: Next / Back /
  arrows / Enter / scrim…" pins BOTH focus states — Enter with focus blurred
  moves exactly one step, and Enter right after a mouse click on Next (focus
  on the button) moves exactly one more. The old test asserted only "greater
  than 1", which is what let the defect sit pinned-but-unfixed for a round.
  `Tutorial.test.ts` covers the intent table. Mutation: dropping the
  `preventDefault()` fails the named test, which never sees step 2.
- **Lesson.** **If you handle a key the platform also handles, say so with
  `preventDefault` — dodging the platform's turn only works until focus
  moves.** The old guard reasoned about where focus IS; the default action
  runs against where focus ENDS UP, which our own handler had just changed.
  And a test that pins a defect should pin the number, not the direction:
  "advanced" was true of both the bug and the fix.

---

## 2026-08-16 — T-38 + T-39: the video preview drew nothing, and the overlays drew in the wrong place

Two tickets in the Video Studio player, both from taking a stand-in for
the thing itself: a global read at the wrong moment stood in for "the
player has a video element", `loadeddata` stood in for "there is a frame
to draw", and the player's black box stood in for the picture inside it.

### Bug — a freshly imported video showed a blank preview until the first undoable edit (T-38)
- **Root cause.** Two independent failures, and fixing either alone
  still left a black canvas. First, `PreviewWrapper` read
  `window.__imagiiVideoEl` **during render** — the render that mounts
  the Player, so the `<video>` does not exist yet and the value is
  always null. `VideoStudio` re-renders on source / clips.length /
  canUndo / canRedo and on nothing else, so the next chance to pick up
  the element came with the user's first undoable edit. Second, even
  once `OutputPreview` had the element, it redrew on `timeupdate` /
  `seeked` / `loadeddata` — and `loadeddata` promises DATA, not a
  painted frame. Instrumented in the real app, `drawImage` at the
  moment the React effect ran after `loadeddata` produced an all-black
  canvas about half the time, and nothing else was ever going to redraw
  a paused video, which is why the E2E suite had to PLAY the clip to get
  a frame on screen at all.
- **Fix.** The Player publishes its element through an
  `onVideoElement` prop as the ref attaches, and `VideoStudio` holds it
  in state — the preview has it on the very next render, no global, no
  render-phase read. The ref callback is a `useCallback` so React
  attaches it once instead of detaching and re-attaching (null, then the
  element) on every render. `OutputPreview` drops its `tick` state and
  its three media listeners for one `requestVideoFrameCallback`,
  re-armed inside its own callback: it fires when a frame has been
  PRESENTED, which is the only moment there is something new to mirror,
  and it covers the first frame, seeks, and playback with one
  subscription.
- **Test.** `tests/e2e/video-core.spec.ts` "output preview: a freshly
  imported video draws a real frame with no edit first (T-38)" — asserts
  the canvas is the platform's 135x240 rather than an undrawn canvas's
  300x150, that its pixels differ from a same-size canvas carrying only
  the preview's own black backdrop, and that **Undo is still disabled**
  on both sides, so the test cannot pass by accidentally editing
  something. The two tests that used to play the clip first now wait for
  that first frame instead, and `parkPlayhead` is gone with them.
  Mutation: dropping the `onVideoElement(el)` call leaves the canvas at
  300x150 and the test fails on the size.
- **Lesson.** **A render-phase read of a mutable global is a read of the
  past, and an event named for data is not an event about pixels.** If a
  component needs a DOM node another component owns, the owner has to
  publish it (ref callback -> state), because nothing re-renders the
  reader when a ref quietly changes. And when the question is "can I
  draw this video yet", the platform has a callback that answers exactly
  that; media-readiness events answer a different one.

### Bug — crop and safe-zone overlays drew across the letterbox, and the crop row sat inside the player (T-39)
- **Root cause.** Both overlays were `absolute inset-0` — pinned to the
  player's black box — while being SIZED from the video's client box.
  The box is the full column width and the video is centered `w-auto`,
  so every guide and the whole crop rectangle were drawn ~190 px to the
  left of the picture they describe. Each overlay also watched only the
  video element with a `ResizeObserver`, and a window resize moves a
  centered video WITHOUT changing its size, so the offset was not even
  recomputed. Separately, `CropOverlay` returned its control row and its
  rectangle as one fragment rendered inside the black box, so the row
  rendered as a flex sibling of the `<video>` — beside the picture,
  squeezing it — while the tutorial's crop step says "tick 'Crop' above
  the player".
- **Fix.** One `useVideoContentRect` hook in `Player.tsx` measures where
  the picture actually is: the element's offset inside the box plus the
  `object-fit: contain` fit of the media's intrinsic aspect inside the
  element's box. The fit is `computeCropBox` from `@shared/safeZone` —
  the centered rect of a given aspect inside a frame is the same
  geometry whether the frame is a source image or an on-screen box, so
  there is no second copy of it. The hook observes the CONTAINER as well
  as the video, which is what makes a resize-without-a-size-change
  reach the overlays. Both overlays became dumb: they take that rect and
  position themselves on it, and their duplicated observers are gone.
  `CropOverlay.tsx` now exports `CropControls` (the row, rendered above
  the player, per the usability tiebreaker — move the controls, not the
  copy) and `CropOverlay` (the rectangle, inside the box where the
  black-box `overflow-hidden` still clips its dimming shadow). The
  aspect presets normalize against the SOURCE frame instead of the
  on-screen box, which is what the stored rect has always meant to
  ExportPanel and OutputPreview.
- **Test.** `tests/e2e/video-core.spec.ts` "overlays: the crop rect and
  the safe-zone guides sit on the picture, not the letterbox (T-39)" —
  computes the picture's viewport rect from the element itself
  (independently of the product helper), asserts the guides' `<svg>` and
  the crop rectangle match it to the pixel at **two window sizes**
  driven through `BrowserWindow.setSize`, first checking each time that
  the black box really is 40+ px wider than the picture so the
  assertion cannot pass on a box-anchored overlay. It also asserts the
  crop row's bottom edge clears the top of the black box. Mutation:
  anchoring the rect at the container's own box (x: 0, w: outer.width)
  fails with the guides at 32 px where the picture is at 222.5 px.
- **Lesson.** **An overlay belongs to the picture, not to the element
  that happens to contain it.** A `<video>` is centered inside its box
  and letterboxed inside itself, so two offsets stack up before a single
  guide is drawn; anchor to the box and the app confidently draws a
  promise about framing over a black bar. The same measurement rule
  follows: observe what can MOVE the thing, not only what can resize it.
  And when a tutorial's copy and the layout disagree about where a
  control lives, the copy is the promise the user was given — move the
  control.

---

## 2026-08-16 — T-33 + T-47: a contract nobody could see, and a session that ended at the last debounce tick

Two tickets in the autosave subsystem. The first was a banner that could
not render because the producer and the consumer of one field disagreed
about when it exists. The second was the feature that disagreement was
hiding: closing imagii and reopening it brought back the work but not the
session.

### Bug — a corrupt autosave showed the user nothing at all (T-33)
- **Root cause.** `AutosaveRestore.tsx` gated its corruption branch on
  `result.info.ageMs !== undefined`, and `main/autosave.ts` returned
  `{ exists, filePath, sizeBytes }` — no `ageMs` — for exactly the files
  that fail validation, because the age was computed from the project's
  own `savedAt` and an unparseable file has none. Every corrupt autosave
  therefore rendered the empty branch: no banner, no **Clear** (the only
  in-app way to delete the bad file), and not even the "Last autosave: …"
  status line. Both halves were individually reasonable; nothing in
  either file said what `ageMs` promised, so neither side was wrong on
  its own terms and the pair was dead code.
- **Fix.** Name the field's meaning and make both sides keep it. `ageMs`
  is now "how long ago this autosave was written", sourced from `savedAt`
  when the file validates and from the file's **mtime** when it does not —
  the filesystem knows when the bytes were written even when the bytes are
  garbage. `savedAt` stays absent for a corrupt file, because that one IS
  the in-file value and there is none to trust. The renderer's corruption
  branch now asks only whether the file exists: age is decoration there,
  never a gate, and staleness is not a gate either — an old corrupt
  autosave is not restorable, so hiding it only leaves it on disk with no
  way for the user to hear about it.
- **Test.** `tests/unit/autosaveCorruptInfo.test.ts` — the file that used
  to pin the mismatch now pins the contract from both ends, with the
  corrupt file backdated ten minutes so an mtime-derived age is
  distinguishable from `Date.now()`, and a valid file whose `savedAt` and
  mtime disagree so it is observable which half answers.
  `tests/e2e/home-chrome.spec.ts` "a corrupt autosave says so — Dismiss
  hides it, Clear deletes the file" flips T-21's "offers nothing" defect
  test into the banner path, with Clear driven to a deleted file.
  `src/main/autosave.corruption.test.ts` carries the same shape at the
  reader. Mutation: re-omitting `ageMs` on the corrupt branch fails the
  unit pins and the E2E on `(just now)` -> `(unknown)`; restoring the old
  renderer gate makes the banner disappear again.
- **Lesson.** **An optional field is a contract, and a contract with no
  written meaning is where two correct files meet as a bug.** When one
  module gates on the presence of a value another module omits by
  construction, no test on either side can see it — the mismatch only
  exists in the gap. Write the meaning at the type (`ageMs` says what it
  measures and where it comes from in each case), and make presence a
  property of the data being available rather than of one particular
  source being available.

### Bug — restoring a session armed Undo with the restore itself (T-47)
- **Root cause.** `applyProject` put the canvas back through
  `canvasStore.setDocument`, which is the *edit* path: it pushes the
  previous document onto the undo stack. With Home's global undo now
  tracking every studio (T-32), the app came back from a restore with
  Undo lit and "last: Image Canvas" showing — offering to revert work the
  user had never done, and one click away from throwing the restored
  session out.
- **Fix.** `resetDocument` takes an optional document, and the restore
  goes through it: the document is replaced and the history is cleared,
  which is what "open a file" means everywhere else. The T-32 undo
  tracker needed no change at all — it counts each store's history
  lengths, so a restore that grows no history moves no entry. Contract:
  **right after a restore there is nothing to undo in any studio.**
- **Test.** `ProjectIO.test.ts` "leaves the canvas history EMPTY, so the
  app never opens offering to undo the restore" (with a pre-existing step
  proving the restore clears rather than adds);
  `tests/e2e/continuity.spec.ts` asserts `last: no recent change` with
  both buttons disabled immediately after Restore. The two T-32 E2E tests
  that used to arm Undo *with* a restore now arm it with a real edit made
  on the restored canvas and assert the restored layer survives the Undo.
- **Lesson.** **"Load" and "edit" must not share a setter.** A function
  that records history is a function about user intent; restoring, opening
  and importing are not user edits, and routing them through the edit path
  makes the app's first offer after launch a destructive one.

### Bug — the restored playhead was rewound by the Player's own mount reset (T-47)
- **Root cause.** T-52 gave `Player` an effect that zeroes the transport
  and the store's `currentTime` on mount, because a remounted Player
  attaches a fresh `<video>` at 0 and the stale store value would draw a
  playhead the video was nowhere near. A session restore parks the
  playhead *before* navigating to `/video`, so the Player mounted second
  and its reset threw the parked position away — the seek subscription
  only ever hears changes made after it subscribes.
- **Fix.** Treat `seekRequest` as a one-reader mailbox. The Player empties
  it as each seek lands, so a request still sitting there at mount can
  only have been posted while no Player existed — which is exactly the
  restore case — and the mount effect applies it instead of zeroing.
  Everything else is untouched: with the request consumed on arrival, a
  scrub followed by leaving and returning still resets to 0, which is
  T-52's contract.
- **Test.** `tests/e2e/continuity.spec.ts` lands the restored playhead on
  the media element within half a frame (the suite's `SEEK_TOLERANCE`);
  `video-core.spec.ts` "leaving and returning resets it (T-52)" is
  unchanged and still green, which is what proves the mailbox is empty on
  the ordinary path.
- **Lesson.** **A reset that exists to discard stale state has to be able
  to tell stale from pending.** Both look like "a value from before this
  component existed". The discriminator is not age but whether anything
  has consumed it — so consume explicitly, and the two cases separate
  themselves.

### Bug — quitting lost the last few seconds of work (T-47)
- **Root cause.** Nothing was wrong; nothing existed. Autosave was
  debounced at 5 s in the renderer and that was the only writer, so the
  snapshot offered on the next launch was the last debounce tick, not the
  last state. Editing and immediately closing the window lost the edit.
- **Fix.** On quit, main asks the renderer for one last capture and writes
  it. Both exits are hooked because they are not the same path: the
  window's X fires `close` while the renderer is alive and `before-quit`
  only after it is gone, while `app.quit()` fires `before-quit` with the
  window still up. The whole exchange — round trip plus disk write —
  races a single 1.5 s deadline, so a wedged renderer or a spun-down disk
  costs the user that and no more; the previous snapshot stays intact.
  Nothing crosses back to the renderer: an outcome a quitting UI cannot
  show is not worth the T-44 risk of leaking raw IPC text.
- **Test.** `src/main/quitFlush.test.ts` drives the branch a manual test
  cannot: a write that never settles returns `'timeout'` inside the
  budget, a silent renderer does the same, and neither leaves an IPC
  listener behind for the next quit to resolve on.
  `tests/e2e/continuity.spec.ts` adds a clip and closes the window
  immediately, then reads the third clip back off the file.
- **Lesson.** **A debounce is a promise about the steady state, not about
  the end of one.** Any batching writer needs a flush at the lifecycle
  edge it batches across — and the flush needs a deadline, because the
  one moment the user is guaranteed to be watching is the moment they
  asked the app to go away.

## 2026-08-16 — T-36 + T-55: an event handler's name is not its timing

Two tickets that met in the same 40 lines of wavesurfer. One shipped a
gesture that needed doing twice; the other made every synthetic gesture
in the E2E suite a coin flip. Both came from believing what an event is
called rather than reading when it fires.

### Bug — drag-to-cut needed two gestures, and the panel promised one (T-36)
- **Root cause.** `WaveformView` subscribed to the new region's
  `update-end` from inside the regions plugin's `region-created`
  handler, on the reasonable-sounding theory that a region is created
  when the drag starts and finishes updating when the drag ends. In
  wavesurfer 7.12.6 it is the other way round.
  `enableDragSelection` (`dist/plugins/regions.esm.js`) constructs the
  Region on the drag's first move and appends its element directly,
  but calls `saveRegion(region)` — the only thing that emits
  `region-created` — from the `"end"` branch, i.e. when the button comes
  up. And `update-end` is emitted by the region's OWN draggable, which
  never saw the pointerdown for the gesture that created it, so it never
  fires for that gesture at all. The first drag therefore left a
  selection region and no cut; the cut only appeared once the user
  grabbed that leftover region and nudged it — a second gesture the
  panel copy ("Drag on the waveform to select a region to cut") never
  mentions.
- **Fix.** Commit on `region-created`, which for a user drag IS the end
  of the drag, and remove the selection region there. The trap that made
  the obvious fix wrong: the stored cuts are re-rendered through
  `addRegion`, which emits the same `region-created` **synchronously,
  from inside the call**, so any marker the caller sets on the returned
  region is not set yet — a `__cut` boolean assigned after `addRegion`
  returns is always `undefined` when the handler reads it, and every
  re-render would commit the whole list again, unbounded. The id is the
  only thing that exists that early, so `CUT_ID_PREFIX` is now both what
  stored cuts are named and what the commit handler skips on, and the
  `__cut` marker is deleted rather than kept as a second source of
  truth.
- **Test.** `tests/e2e/audio.spec.ts` "waveform drag makes cut regions,
  and cut chips remove them" — the round-24 tripwire (`toHaveCount(0)`
  after one gesture) is flipped to `toHaveCount(1)`, `dragCut` lost its
  second gesture, and the test now also drives a third drag that runs
  into an existing cut and asserts three chips / three regions / no
  leftovers, which is what runs away if the id guard is dropped.
- **Lesson.** **Read the emitter, not the event name.** `created` and
  `update-end` both sound like they bracket a gesture; in this library
  one fires at the end of it and the other never fires for it. And when
  a library emits an event synchronously from inside a factory call, the
  object it hands you is not yet the object you configured — any guard
  that keys on a property you set afterwards is reading the past. Key on
  something the constructor already knows, like the id you passed in.

### Bug — one E2E test failed per full-suite run, a different one each time (T-55)
- **Root cause.** Not load, not rAF, not the app. Playwright's
  `page.mouse` dispatches synthetic events over CDP and never moves the
  machine's real pointer, so the browser's pointer bookkeeping still
  refers to wherever that pointer is parked — under a headless X server,
  the middle of the virtual screen, which every Electron window in the
  suite is centred over. When a second Playwright worker maps its
  Electron window there, the display server sends a crossing event and
  Chromium delivers a document-level `pointerout` with
  `relatedTarget: null` while our button is still down. wavesurfer's
  `makeDraggable` routes `pointerout`/`pointercancel` to the same
  handler as `pointerup`: a null `relatedTarget` ends the drag, saves
  the region at whatever width it had reached, and removes the
  `pointermove` listener. Konva drops its cached pointer position and
  `Canvas.tsx`'s move handler swallows the event. Everything sent after
  that point is discarded — so a helper that spends `steps: 8` twice
  inside the button-down window has sixteen chances to be cut off, and
  the resulting short drag commits a plausible-looking wrong value
  instead of failing.
- **Fix.** `tests/e2e/drag.ts`, one contract for every synthetic drag:
  press and move in the same wire batch, send the destination rather
  than a staircase of intermediate positions, and — the half that makes
  it honest — poll the app's own drawn state (the selection region's
  right edge, the preview shape's width, the readout the handle drives)
  until the extent has landed BEFORE releasing the button. A crossing
  event after that point is harmless, because the gesture is already
  where it was going. Repeats of the same destination are free at every
  gesture layer involved (they work from absolute position or from a
  delta against the last move they PROCESSED), so the destination is
  sent three times: enough that one dropped event does not kill the
  gesture, short enough that the exposure is ~50 ms instead of ~500.
- **Test.** The helper is used by `tests/e2e/audio.spec.ts` `dragCut`,
  `tests/e2e/image.spec.ts` `dragOnStage`, and `video-core.spec.ts`'s
  trim-handle and timeline-scrub drags. The mechanism itself was pinned
  by experiment, not by assertion: mapping a second Electron window
  while the button was down truncated the waveform drag 5 times out of 5
  with the old `steps: 8` shape and 0 times out of 5 with the new one,
  and the pointer log showed every discarded move being delivered to the
  document and ignored by the app.
- **Lesson.** **A synthetic gesture is not the gesture the app sees.**
  Injected input bypasses the pointer the browser thinks it has, so
  anything the environment does to that pointer — another window
  mapping, a dialog, focus moving — lands in the middle of a drag that
  cannot notice. The defence is not more steps or a retry; it is to
  release only once the app has shown you the state the gesture was
  supposed to produce, so a truncated gesture fails by name instead of
  committing something that merely looks reasonable. Corollary for the
  runner: this needs two windows on one display to happen at all — the
  same suite ran 25/25 green under `--workers=1` on the same loaded box.

---

## 2026-08-15 — T-44 + T-48: the message and the outcome were computed separately

Two tickets, one root lesson, so one entry. Both are the same class: the
feedback the user sees was decided by *which line of code ran*, not by
*what actually happened to their file*. In one the app called a
deliberate discard a crash; in the other it called a refusal a success.
Neither is a rendering bug — in both, the code that knew the truth threw
it away before the toast was chosen.

### Bug — "Discard recording" reported a crash and left a broken file behind (T-44)
- **Root cause.** `cancelActiveConvert` SIGKILLs the ffmpeg child, and
  `convertToMp4`'s `close` handler saw only `(code=null,
  signal='SIGKILL')` — indistinguishable from a crash — so it rejected
  with `convert-to-mp4 exit signal SIGKILL: <stderr tail>`. That
  rejection travelled up through `recording:finalize` as a rejected IPC
  and `finalizeRecording`'s catch toasted `err.message` verbatim, so
  asking to throw a take away produced "Error invoking remote method
  'recording:finalize': …" in error styling. The calm "Recording
  discarded." copy existed the whole time — the cancelled-save-dialog
  branch used it — but the discard button could never reach it. And
  because `promoteTempWebm`'s `finally` reaps only its own temp `.webm`,
  the half-written `.mp4` ffmpeg had already started writing at the
  user's chosen path stayed there: a file with the name they picked
  that no player can open, because the kill lands long before the moov
  atom.
- **Fix.** The cancel is recorded where it is known. `cancelActiveConvert`
  marks its child `cancelled` before killing it, and the close/error
  handlers reject with a `ConvertCancelledError` sentinel instead of an
  exit-code error. `promoteTempWebm` catches that one class, unlinks the
  partial output, and returns `null` — the same "nothing was saved"
  answer a cancelled save dialog gives, which the renderer already
  renders as the calm discard toast. No renderer change, no string
  matching on ffmpeg output, and both save paths (legacy `recording:save`
  and streaming `recording:finalize`) are fixed by the one guard because
  they share that tail. A genuine convert failure still rejects with its
  text intact.
- **Test.** `src/main/ffmpeg/convertCancel.test.ts` (10 cases: clean
  exit, non-zero exit keeps its stderr tail, cancel rejects as
  cancelled and NOT as SIGKILL, cancel-then-error, slot cleared, and a
  later failure is still a failure); `src/main/ipc/recordingCancel.test.ts`
  (finalize returns null and the partial mp4 is gone on cancel, rejects
  with the ffmpeg text on a crash); `tests/e2e/record.spec.ts` "Discard
  recording kills the running convert, says so calmly, and leaves no
  file behind" drives the real ffmpeg kill and asserts the trash-icon
  toast, the absent file, an empty recordings dir and untouched recents.
- **Lesson.** **A process you killed on purpose cannot be identified by
  how it died.** Exit code and signal describe the corpse, not the
  intent; every cancel path must record "this was us" at the moment it
  fires, and callers must branch on that fact rather than pattern-match
  the failure text downstream. The renderer is the wrong place to guess:
  by then the only evidence left is a string.

### Bug — chat highlight "+ clip" claimed a clip it never added (T-48)
- **Root cause.** `ChatHighlightPanel.addPeak` clamped the padded END of
  a peak to the source duration but never the START, so a chat log whose
  timestamps run past the loaded video (a trimmed VOD, a clip of one
  segment, the wrong file) produced a reversed range — start 15 s, end
  2 s. `addClipFromRange` rejects reversed ranges by design (Phase 2.12)
  and returns silently, and the panel called `toast.success('Clip
  added')` on the next line unconditionally. The user got a success
  message and an unchanged Clips list.
- **Fix.** Both ends clamp to the duration, and the panel reports what
  the store did: `addClipFromRange` now returns `true`/`false`, and the
  success toast fires only on `true`. The refusal says what is actually
  wrong in the panel's own voice — "That spike is past the end of this
  video — check the log matches this source." A peak that merely
  overruns the end still clamps and lands, so the refusal is about the
  moment being outside the video, not about padding hitting the edge.
- **Test.** `src/renderer/src/modules/video-studio/store/videoStore.test.ts`
  "return value reports what actually happened" (true only when the clip
  joined the list; false for reversed, zero-length, non-finite, no
  source, and the collapsed range a past-the-end peak clamps to);
  `tests/e2e/video-pipelines.spec.ts` ChatHighlightPanel negatives assert
  the refusal copy with no "Clip added" toast and no new clip, then the
  overrunning peak landing as `0:00 → 0:02`.
- **Lesson.** **A store action that can refuse must say so, and its
  callers must ask.** "Validate as if any caller might be wrong" (the
  2026-05-07 entry on this same function) is only half the contract —
  a silent reject leaves every caller free to invent a success. Make the
  refusal part of the return type, and gate user-facing confirmation on
  it: `toast.success` on the line after a call that can no-op is a bug
  waiting for the input that triggers it.

### The shared lesson
**Feedback is an assertion about the world, so derive it from the world.**
Both bugs read the same way in review — a toast on the line after the
work — and both were invisible until something failed. Wherever an
outcome can vary (a cancel, a refusal, a partial write), the message must
be computed from the outcome value, and the cleanup that outcome implies
must run on the same branch. Also: when a path can end in a partial file
at a path the USER named, deleting it is part of the outcome, not a
nicety — `promoteTempWebm` had a `finally` for its own temp file and
nothing at all for the output it asked ffmpeg to produce.

---

## 2026-08-15 — T-31 + T-32: Home's chrome was mounted per-route while the promise was app-wide

Two tickets, one root lesson, so one entry: both the toast surface and
the global-undo tracker were wired to a component's lifetime when the
thing they promise the user is app-wide.

### Bug — every toast Home raised was silently dropped (T-31)
- **Root cause.** `<AppToaster/>` was mounted by each of the five
  studios and by nobody else. Home is not a studio, so "Project saved",
  "Project loaded", "Restored from autosave", "Autosave discarded." and
  all four of Home's error toasts were dispatched into a page with no
  Toaster to draw them. `toast.error(...)` is not a no-op when the
  surface is missing — react-hot-toast happily writes into its global
  store and every subscriber (there were none) renders it — so the call
  sites looked correct and the failure was invisible from the code. The
  worst case is the silent one: `handleLoad`'s "Couldn't load project:
  …" is the only feedback a rejected project file ever produces, so a
  user who picked a corrupt `.imagii.json` saw absolutely nothing
  happen.
- **Fix.** One `<AppToaster/>` in `App.tsx`, next to `HotkeyOverlay` and
  outside `<Routes>` — the mount that already exists for app-wide
  chrome — and the five per-studio copies deleted. It has to be a move,
  not an addition: react-hot-toast keeps one toast store per `toasterId`
  and every `<Toaster>` without one renders that store in full
  (`node_modules/react-hot-toast/dist/index.js`, the `V`/`T` registry
  and `oe`'s `x.map`), so an app-level mount plus a studio mount draws
  every studio toast twice, in two stacked fixed containers. Dedup is
  by toast id INSIDE the store, never across renderers. The previous
  arrangement had no double-render window only because React Router
  renders one route at a time.
- **Test.** `tests/e2e/home-chrome.spec.ts` — "AutosaveRestore: Restore
  rehydrates the video and image stores" now asserts the Restore toast
  is VISIBLE on Home and lands in the MutationObserver log (it asserted
  the opposite, as T-21 finding A), and counts `[data-rht-toaster]` as
  exactly 1 on Home and again on the Video Studio route — the count is
  what would catch a re-added studio mount. The studio side is a
  positive control in the same file: "RecentFilesMenu…" still reads
  'Video loaded' and the FixWizard test still reads 'Loaded', both
  raised inside studios that no longer mount a Toaster of their own.
  `tests/unit/interactionWiring.test.ts` — "T-31 — the toast surface is
  mounted app-wide" (+3) pins the mount and that no studio has a copy.
  Red-green: deleting the App.tsx mount fails the count assertion, and
  with that line removed too, the visibility assertion times out.

### Bug — global Undo could not see studio work, and Redo never enabled (T-32)
- **Root cause.** Two mistakes in one hook, both from tying app state to
  Home's mount. (1) `useGlobalUndo` kept its "which studio changed last"
  record in Home's own `useState`, and subscribed to the three studio
  stores from Home's `useEffect`. Home is unmounted for the entire time
  the user is editing, so the record started empty on every return from
  a studio: the global Undo could only ever undo something that happened
  while Home was on screen, which in practice meant the autosave restore
  and nothing else. (2) Enablement was read with
  `useCanvasStore.getState().canUndo()` DURING render — a call, not a
  subscription — while the hook set an `undoingRef` flag to suppress the
  store event its own `undo()` raised. Suppressing the event also
  suppressed the only thing that would have re-rendered Home, so after
  a click the buttons stayed painted from the pre-click snapshot: Redo
  dark although `canRedo()` was true underneath, Undo lit over an empty
  past. Redo was unreachable through the UI.
- **Fix.** The order lives at module level in `useGlobalUndo.ts`, next
  to the stores whose lifetime it shares: two arrays (`undoOrder`,
  `redoOrder`) and three subscriptions registered at import and never
  torn down. The subscriptions no longer classify events with a flag —
  they count. `reconcile()` makes the number of entries a store holds in
  each array equal that store's own `history.past`/`history.future`
  length, which covers a new change, an undo, a redo and a history reset
  identically and, crucially, covers them whoever ran them: a Ctrl+Z
  inside Video Studio moves the global order exactly like Home's button
  does. `record()` returns early when the `history` object is reference-
  identical (zustand's partial `set` keeps untouched keys), which is an
  exact "was this a history event" test and also filters video's
  coalesced trim drags. The React half is now `useSyncExternalStore` over
  a version counter bumped by that same code path, so enablement is
  re-derived after the click the hook itself made — no flag, no
  `forceUpdate`. Cross-studio ordering falls out of the arrays: Home's
  Undo takes the newest entry that its store can still act on, so edit
  video then the canvas and the first Undo hits the canvas, the second
  hits video, and Redo mirrors it. The 250 ms "let first-render
  synchronisation settle" window is gone with the flag: only real
  history steps arm the buttons, so there is nothing to settle.
- **Test.** `src/renderer/src/hooks/useGlobalUndo.test.ts` (new, 11
  tests) drives the real three stores with no React at all — which is
  the point, since "records studio work with Home unmounted" is exactly
  what the old design could not do: newest-first undo across video and
  canvas, mirrored redo, a studio undoing on its own, a new change
  retiring that studio's redo, a history reset dropping its entries,
  non-undoable mutations (`setTool`, `selectLayer`, `setCurrentTime`,
  `requestSeek`) not arming anything, and the 50-step cap case where
  `past` stops growing. `tests/e2e/home-chrome.spec.ts` — "Home global
  Undo walks the studios newest-first — a video edit and a canvas edit"
  makes both edits INSIDE the studios (Recent-files load + "+ Add clip",
  then "Start with text"), walks Home each time, and drives both Undos
  and both Redos to their end states in the studios; "Home global Redo
  enables after an Undo and re-applies the change" is T-21's finding-C
  pin inverted; the finding-B pin's tail now asserts the record survives
  the round trip instead of being wiped. Red-green: all three T-21 pins
  passed on the pre-fix build and failed on the fixed one before being
  rewritten. Mutations: re-scoping the tracker to Home's mount (a
  `homeMounted` flag set in an effect, arrays cleared on unmount) turns
  both cross-route positives red at `last: Video Studio` / Redo-enabled;
  making `bump()` a no-op turns the Redo test red at the readout;
  deleting the capped-push branch reds only the 50-step unit test;
  dropping the `redoOrder` reconcile reds five of the eleven.
- **Lesson.** **Chrome that promises something app-wide has to be
  mounted app-wide — and "app-wide" includes the state behind it, not
  just the element.** Both halves of this entry are the same mistake at
  different depths: a toast surface that only exists on five of six
  routes, and a change tracker whose subscriptions only exist while one
  route is rendered. The tell in both cases is a lifetime mismatch — the
  data (zustand stores) outlives the component, so anything derived from
  it that lives in the component starts from zero every time the user
  navigates. Second tell, specific to undo: a suppression flag whose job
  is "ignore the event my own action raised" is almost always hiding a
  classification problem. Deriving the meaning of a change from the
  before/after state (past and future lengths) needs no flag, is correct
  for actions taken through other doors — the studio's own Ctrl+Z — and
  does not have to swallow the event that keeps the UI honest. And per
  the usability tiebreaker: a disabled button that is disabled only
  because nothing re-rendered is worse than a broken feature, because
  the app is telling the user there is nothing to redo when there is.

---

## 2026-08-15 — T-52: the Timeline drew a playhead the video was nowhere near

### Bug — leave Video Studio, come back, and the marker lied
- **Root cause.** Two objects can answer "where is the playhead", and
  only one direction between them was wired. The `<video>` is owned by
  `Player` and is destroyed and recreated every time the studio is
  mounted; `videoStore.currentTime` is module-level and survives route
  changes. The sync was `timeupdate` -> store, which covers playback and
  seeks — but a freshly mounted element sits at 0 and fires NO
  `timeupdate` for it (the media load algorithm only queues one if the
  position actually changed, and a new element's position is already 0).
  So park the playhead at 1.2 s, click Home, click Video Studio: the
  video restarts at 0, the store still says 1.2, and the Timeline draws
  its marker at 60% of a track whose video is at the very start. The
  Player's source-change effect looked like the place that handled this
  — it reset `time` and `playing` — but it only ever touched Player's
  own React state and the media element, never the store, and it was
  keyed on `source.url`, a string DERIVED from the path rather than the
  file's own identity. With click-to-scrub landing in the same ticket,
  the lie got worse: the track now invites a click, and a click lands
  the playhead somewhere the marker disagreed with.
- **Fix.** The effect resets the shared playhead (`setCurrentTime(0)`)
  alongside the local readout, and is keyed on `source.filePath`. It no
  longer writes `video.currentTime = 0`: setting `src` already rewinds
  the element, and that write was the only way this effect could ever
  move a playhead the user placed. The new scrub path goes the other
  way through one channel — `videoStore.requestSeek(seconds)` clamps
  into the source, moves `currentTime` optimistically so the marker
  stays under the cursor on a slow file, and hands the Player a fresh
  `seekRequest` object it applies to the element it owns.
- **Test.** `tests/e2e/video-core.spec.ts` — "timeline: the playhead
  never lies — store churn keeps it, leaving and returning resets it
  (T-52)": parks at 1.2 s, churns the store with an unrelated clip add
  and a grade slider (the playhead must NOT move), then walks Home and
  back and asserts the element is at 0 AND the drawn marker is under 1%.
  Red on the pre-fix build at 60%. Mutation: dropping the effect's
  dependency array (so it re-runs on every render) flips it red at the
  first park instead, proving the assertion reads the real playhead.
- **Lesson.** When a durable store mirrors a DOM object that gets
  recreated — a media element, a canvas, a worker — an event-driven sync
  only covers the directions that fire events. The mount itself is a
  state change nobody emits, so the component that recreates the object
  has to re-seed the store there. And prefer the identity the user
  thinks in (the file path) over a value derived from it (the url) as
  the key for "is this a different thing now".

### Also fixed here — "the duration" is two different numbers
- **Root cause.** `nudge()` clamped to `source.probe.duration`, the
  duration ffprobe reads out of the container. The media element reports
  its own, decoded, duration — 2.000 vs 2.020136 s on the E2E fixture —
  so every tail nudge stopped ~20 ms short of the real end of the file,
  and the last frames were unreachable from the keyboard.
- **Fix.** `nudge()` clamps to `v.duration` when it is finite, falling
  back to the probe's number only before metadata arrives.
- **Test.** `tests/e2e/video-core.spec.ts` — "player: a tail nudge
  reaches the media element own duration, not ffprobe rounded one
  (T-52)" asserts the REQUESTED seek equals `v.duration` to 5 decimals
  and that the playhead lands past `FIXTURE_SECONDS`. The exactness is
  the point: a 20 ms error is smaller than the half-frame landing
  tolerance, so a landing assertion alone cannot see this class of bug.
- **Lesson.** Anything handed back to the media element must be clamped
  by the media element's numbers, not by a probe of the same file. Two
  measurements of "the same" quantity that disagree in the third decimal
  will always eventually meet an assertion that cares — and the test for
  that gap has to be written at a precision that can see it. (Chromium
  also refines `v.duration` from the container's rounded value to the
  decoder's once it has parsed the file, so a test reading it must poll
  for the refined value rather than read it once.)

## 2026-08-15 — T-53: selection handles and the grid were baked into image exports

### Bug — the export contained the editor, not just the artwork
- **Root cause.** Konva's `Stage._toKonvaCanvas` walks the stage's
  children and draws every layer whose `isVisible()` is true. Canvas.tsx
  keeps two layers that are not the document at all: the grid overlay
  (`showGrid`) and the overlay layer that carries the draw preview and
  the `Transformer` — the selection border and its eight anchors. So the
  export path faithfully rendered the app's own furniture into the
  user's PNG. It was reachable from the default flow, not a corner: draw
  a shape (which selects it) or click a layer row, hit Export, and the
  handles ship. Check Grid and the gridlines ship too. `captureDocument`
  had already taken the window's zoom out of the capture (T-45) and this
  survived it untouched, because the two are different mistakes: T-45
  was view state in the output MATH, T-53 was view state in the output
  CONTENT. Nothing caught it because every export test to date asserted
  dimensions — PNG header width and height — and chrome does not change
  the size of the canvas it is drawn on.
- **Fix.** Canvas.tsx tags both editor layers with the Konva name
  `chrome` (`"grid chrome"`, `"overlay chrome"`). `captureDocument`
  reads `stage.getLayers()`, records the prior `visible()` of every
  layer carrying that tag, switches them off, captures, and restores
  each one's PRIOR flag in the `finally` — restore is per-layer, never a
  blanket show-all, so a layer that was already off stays off. The
  exclusion is enumerated rather than inferred from layer order or from
  "does it contain a Transformer": order is an accident of JSX, and a
  future editor-only layer (rulers, guides, a marquee) is chrome the
  moment someone tags it. Putting the hide inside `captureDocument`
  rather than at the call sites means both current callers — single
  PNG/JPG and the emote pack — and every future one inherit it. Nothing
  on screen changes: hide, capture and restore are one synchronous
  block, so the `display:none` Konva writes onto a hidden layer's canvas
  element (`Layer._checkVisibility`) is reverted before the browser can
  paint, and Konva's own redraw is rAF-deferred
  (`Node._requestDraw` -> `batchDraw`), so the frame it eventually draws
  sees the restored flags.
- **Test.** `tests/e2e/image.spec.ts` — "editor chrome stays out of the
  file: selection and grid leave the bytes alone" exports the same
  1280x720 template four ways (deselected/grid-off, grid on, grid on +
  selected, selected) and asserts all four PNGs are byte-identical,
  after first proving two identical clicks already are — otherwise a
  difference would prove nothing about chrome. The chrome is asserted to
  be really on screen at capture time (`layers === 3`, `gridLineCount >
  0`, `transformerNodeCount === 1`) and really back afterwards
  (`hiddenLayerCount === 0`). The four cases are compared as one list so
  a red run names WHICH chrome leaked.
  `src/renderer/src/modules/image-studio/ExportDialog.test.ts` (+4, 13
  total) pins the helper: which layers are still drawing when Konva is
  asked, name matching by whole token (a layer named
  `chromecast-preview` is not chrome), restore-to-prior including
  already-off layers, restore on throw, and chrome staying up between
  the emote pack's three captures. Red-green: on the pre-fix build the
  E2E reported all three cases leaking; with the fix it is green;
  dropping only the grid layer's tag flipped exactly `["grid on", "grid
  on + selected"]` red while `"selected"` stayed green.
- **Riders.** Deleted `Canvas.tsx`'s exported `getStageDataUrl()` —
  zero importers (`ThumbnailVariants.tsx` has its own local function of
  the same name), and it was the last remaining raw `stage.toDataURL()`
  in the renderer, i.e. a ready-made way to reintroduce both this bug
  and T-45. Rewrote `defaultExportScale`'s doc comment, which still
  justified the HiDPI default as making the export "match what the user
  actually SEES on canvas" — the rationale T-45 deleted. The behaviour
  is unchanged and its unit tests pin it; the honest reason is that a
  HiDPI user reviews the deliverable on a screen with two device pixels
  per CSS pixel, so 2x is about the file's crispness on their own
  monitor, not about the canvas.
- **Lesson.** **Editor chrome living in the render tree makes WYSIWYG
  capture a lie by default.** Any canvas app draws two things into the
  same surface: the document, and the affordances for editing it —
  handles, guides, grids, marquees, hover states, in-progress previews.
  A capture API that renders "the visible scene" cannot tell them apart,
  so the default behaviour is always to ship the furniture. The capture
  path must therefore ENUMERATE what it excludes, in one place, with the
  exclusion attached to the chrome itself (a tag) rather than to the
  capture's knowledge of today's layout — order-based or
  content-sniffing discrimination breaks the first time someone adds a
  layer. And note what hid it: dimension assertions are blind to
  content. A test that reads the PNG header can prove the file is
  1280x720 while every pixel in it is wrong; only comparing bytes of the
  same document captured under different EDITOR states can see chrome.
  Per the usability tiebreaker: the file is what the user made, not what
  the editor happened to be showing.

---

## 2026-08-15 — T-45: image exports rendered at screen zoom, not document size

### Bug — "1×" meant "whatever size the window happens to be"
- **Root cause.** `ExportDialog` captured the canvas with
  `stage.toDataURL({ pixelRatio })`. Konva renders a stage at its own
  `width()`/`height()`, and Canvas.tsx sizes the stage to
  `doc.width * stageScale` where `stageScale` is a fit-to-container
  zoom capped at 4×. The document was never in the export arithmetic at
  all — only the viewport was. A 1280×720 template exported at "1×"
  landed as 956×537 in one window and 711×400 in a narrower one, so the
  same click produced a different file depending on how the user had
  dragged the window corner. The emote pack inherited it and multiplied
  it: a 112×112 document sits pinned to the 4× cap, so
  `pixelRatio = size/112` off a 448 px stage wrote 112/224/448 under the
  filenames `imagii-emote-28/56/112` and a toast reading
  "Emote pack saved (3 PNGs: 28, 56, 112)". Twitch rejects those
  uploads. Both shipped green: the unit tests covered
  `defaultExportScale`, which is a different question entirely, and the
  export path had no test that looked at the bytes.
- **Fix.** One helper, `captureDocument` in `ExportDialog.tsx`: read the
  stage's scale, set it to 1, capture with the document box passed
  explicitly (`width: doc.width, height: doc.height`), restore the scale
  in a `finally`. Konva sizes the output canvas `width * pixelRatio`
  (`Stage._toKonvaCanvas`), so the export is exactly
  `doc.width × doc.height` at 1×, and the emote trio is exactly
  28/56/112 — `112 × 0.25` rather than a quotient of two floats that can
  truncate a pixel away. Both export paths (single PNG/JPG and the emote
  pack) go through it. Neutralising the zoom rather than compensating for
  it was the deciding detail: the compensating form,
  `pixelRatio × (doc.width / stage.width())`, is arithmetically right and
  numerically fragile, and "exactly 28" is the whole acceptance
  criterion. Nothing on screen is touched — Konva renders into a fresh
  off-screen canvas, the restore is synchronous, and Konva's own redraw
  is `requestAnimationFrame`-deferred, so it never observes the
  neutralised scale.
- **Test.** `tests/e2e/image.spec.ts` — the two T-25 defect pins flipped
  to positive assertions on PNG header dimensions read off bytes on
  disk: "PNG and JPG export real bytes…" now asserts
  `1280×720 / 2560×1440 / 640×360` for 1×/2×/0.5× (and the JPG path
  matching), "emote pack…" asserts `[28, 56, 112]` on both axes, and
  each first asserts the stage IS zoomed so the claim cannot pass by
  coincidence. New: "the export is the document, not the window: two
  window sizes, same bytes" resizes the real `BrowserWindow` to
  1100×700 and 1560×980, waits for the fit-to-container zoom to move,
  and asserts the two PNGs are byte-identical.
  `src/renderer/src/modules/image-studio/ExportDialog.test.ts` covers
  the helper's contract: the document box is what Konva is asked for,
  the capture happens at scale 1, the on-screen zoom is restored even
  when `toDataURL` throws. Red-green both ways: on the pre-fix build the
  pins passed as pinned and the tripwire read "Expected: not
  [28, 56, 112]" once the fix landed; dropping the explicit box put
  956×537 and 112/224/448 straight back, and dropping only the scale
  neutralisation kept the dimensions right while the two windows'
  payloads diverged — which is what the byte-equality assertion is for.
- **Lesson.** **View state must not appear in output math.** A zoom, a
  scroll offset, a device pixel ratio and a preview size are properties
  of the window the user happens to have open; a file's dimensions are a
  property of the document. When a capture API renders "the thing on
  screen", the export path's job is to take the screen back out of it —
  neutralise the view transform and state the output box explicitly,
  rather than multiplying by a correction factor and hoping the floats
  land. And per the owner's usability tiebreaker: a control labelled
  "1×", a filename reading `-28-`, and a toast promising "28, 56, 112"
  are the product's promise. When the bytes disagree with the label, the
  bytes are the bug — the label does not get quietly redefined to
  whatever the code already did. What made this invisible for so long is
  that string-shape and pure-helper tests cannot see it: only a test
  that reads the PNG header off a downloaded file can tell 1280 from
  956.

---

## 2026-08-15 — T-37: `net.fetch(file://…)` made every video unseekable

### Bug — the playhead could only ever be at 0
- **Root cause.** `registerFileProtocol` answered every `imagii-file://`
  request with `net.fetch(pathToFileURL(path))`. That hands back the
  whole file, 200, no `Accept-Ranges` — the `Range` header the media
  stack sent was dropped on the floor. Chromium treats a resource that
  will not answer a Range request as non-seekable: `video.seekable`
  reads `[0, 0]`, and the HTML spec clamps every assignment to
  `currentTime` into the seekable ranges, i.e. to 0. Playback looked
  perfect because sequential streaming never needs a seek, so the one
  flow everybody exercised hid the break, while the arrow nudges, the
  `,` / `.` frame steps, both frame buttons and any precise positioning
  silently rewound the clip to the start. It shipped that way.
- **Fix.** The handler serves the bytes itself: `stat` for the size,
  `createReadStream(path, { start, end })` through `Readable.toWeb` for
  the body, explicit `Accept-Ranges: bytes` / `Content-Length` /
  `Content-Type` on every response, and `206 Partial Content` with
  `Content-Range` when a `Range` header is present. RFC 9110 semantics
  on the parse, because the header is untrusted input at the same trust
  boundary as the URL: anything invalid or unsupported (garbage,
  reversed spec, multi-range list, unknown unit, non-integer, integer
  too large to be safe) is IGNORED and the full 200 body is served;
  `416` is reserved for a syntactically valid range that misses the file
  (first-byte-pos at or past EOF, zero-length suffix). Dropping
  `net.fetch` also dropped `pathToFileURL` from the handler, and with it
  the entire platform-pinned-URL class the entry below is about.
- **Test.** `src/main/protocol.test.ts` (17 tests to 42, now driving
  real files under `os.tmpdir()` instead of a mocked `net.fetch`):
  exact bytes + `Content-Range` + `Content-Length` for leading,
  mid-file, open-ended, suffix, clamped and `bytes=0-` probe forms, and
  one named refusal case per malformed form. `tests/e2e/
  video-core.spec.ts` — "player seeking: the source is seekable and
  parks mid-file without playing (T-37)" asserts `seekable` spans the
  duration and parks at 1.5 s of a 2 s clip having never pressed Play;
  "player keyboard: nudges and frame steps land the playhead…" now
  asserts where the playhead LANDS (within half a frame at 15 fps) as
  well as what each binding requested. Both were run against the
  pre-fix build first and failed with `seek to 0.4s landed at 0s` and a
  `seekable` end of 0.
- **Lesson.** **A protocol handler is an HTTP server, and a media
  element is an HTTP client with opinions.** `net.fetch(file://…)` is
  not a drop-in way to serve media: the request headers a custom scheme
  receives — `Range` above all — are input the handler has to answer,
  and a handler that ignores them does not fail, it silently loses a
  CAPABILITY. Nothing throws, nothing logs, the feature just quietly
  isn't there. When we hand a browser API a resource, the failure mode
  to go looking for is the reduced capability, not the exception. The
  test corollary is sharper: "the binding requested the right thing" is
  not an end state. Four pins in `video-core.spec.ts` stopped at the
  requested seek and stayed green for the entire life of a 100% broken
  feature — the ledger even recorded the block as a disposition. A
  disposition that says "the end state is unreachable" is a claim about
  the product, and this one was really a bug report nobody had filed.

---

## 2026-08-15 — Round 26 (coverage Wave B): a disposition is a claim, and claims get probed

No product code changed this round, but three findings generalize.

### The ledger wrote off 13 Record elements as "headless-impossible"; 11 of them weren't
- **What happened.** The round-22 sweep dispositioned the entire
  capture pipeline as HL on the assumption that `desktopCapturer`,
  `getUserMedia`, and `MediaRecorder` cannot run in a container. The
  T-27 worker probed before writing: all three work under xvfb. Only
  `enumerateDevices()` is empty (no mic/cam device exists), and
  Chromium's `--use-fake-device-for-media-capture` does not survive
  Electron's command line. Result: real recordings, real WebM/MP4
  bytes, real ffprobe verification — and five shipped defects
  (T-41..T-44) found in a studio the ledger said was untestable.
- **Lesson.** **A disposition is a testable claim about a boundary,
  and the claim gets probed before it gets recorded.** Ten minutes of
  probe script beats a permanent hole in the coverage map. The ledger's
  HL table now records the probe result alongside each boundary.

### `page.on('download')` never fires under `_electron.launch`
- **What happened.** T-25 needed the Image export downloads. The
  Playwright download event — the documented mechanism — simply never
  fires for `a[download]` clicks in an Electron window (probed on both
  page and context). The crossing that works is Electron's own
  `session.will-download` in the main process, which is also a deeper
  end state: real files on disk instead of a download event object.
- **Test.** `tests/e2e/image.spec.ts` export/emote/variants tests.
- **Lesson.** House pattern for every `a[download]` surface. When a
  framework event is silent, drop a level: the main process sees what
  the page wrapper doesn't.

### Watermark/text-overlay pixels are proven on NO platform (drawtext)
- **What happened.** The linux ffmpeg-static build has no `drawtext`
  filter — any export carrying a watermark or text overlay dies at
  graph init on every dev/CI box, so all existing coverage asserts the
  command string at most. The shipped win32 build has the filter, but
  nothing executes it under test. Third instance of the per-platform
  class (mpegts segfault, pathToFileURL drive letters) — ticketed
  T-51 for a win32-gated Layer 5 test that runs where the release
  workflow runs.
- **Closed (T-51).** Layer 5 gained a drawtext block: win32-gated
  positives render a watermark in all four corners and two text
  overlays against a control render of a flat-gray source (region luma
  exact on the untouched quadrants, PSNR bands corroborating, the
  `enable` window proven on and off), and two linux pins fail the day
  ffmpeg-static gains the filter. `release.yml` now runs
  `npm run test:media` after `verify` so the gated half executes.
  Renaming the watermark's filter to `drawtxt` leaves all 1082 unit
  tests green and fails only the linux pin — the string-shape layer
  never covered this graph at all, which is the finding the ticket's
  premise predicted.
- **Lesson.** Per-platform evidence applies to FILTER AVAILABILITY,
  not just binaries and runtimes. When a feature's only executions all
  happen on a platform that can't run it, its coverage is a unit-level
  string assertion wearing an integration test's name.

---

## 2026-08-15 — the release runner is the only Windows execution of the test suite

### Bug — v1.3.0 release run failed: three protocol tests pinned linux-only URLs
- **Root cause.** `pathToFileURL('/home/user/x')` is platform-dependent:
  on win32 a rootless POSIX path resolves against the current drive
  (`file:///D:/home/user/x`). The round-21 protocol positives pinned the
  POSIX form. Every local and CI execution of `npm run verify` happens
  on linux — the Windows release workflow is the only place the suite
  runs on the shipping platform, and it caught them.
- **Fix.** Platform-aware fixtures (win32 uses `C:/Users/...` and
  expects `file:///C:/...`), keeping exact-URL pinning rather than
  building expectations with `pathToFileURL` itself, which would be
  tautological against the handler's own builder.
- **Test.** `src/main/protocol.test.ts` positives, now green on both
  platforms (linux verified locally; win32 verified by the re-run
  release workflow).
- **Lesson.** Extends the round-23 rule: **test evidence is
  per-platform when the RUNTIME is per-platform** — not just the
  binaries. Anything pinning paths, URLs, or path-derived strings must
  either be platform-aware or run on both platforms. The release
  workflow doubles as the de facto Windows CI; treat its verify step as
  load-bearing, not ceremonial.

---

## 2026-08-15 — Round 23b: the eight defects an interaction inventory found (T-13..T-20)

The round-22 sweep walked all ~343 interactive elements instead of testing
the ones we thought mattered. Six controls turned out to be coded, shipped,
and impossible to reach; two more were reachable but wrong. None of it
failed a test, because none of it had one. Every fix below ships with
coverage that fails if the element goes dark again.

### Bug — coded, shipped, unreachable: the shortcut overlay and the preset panel (T-13, T-14)
- **Root cause.** `HotkeyOverlay` was never mounted by any component, and
  `PresetPanel` was never rendered by Audio Studio. Both had complete
  implementations, both were imported by nothing. The overlay's `?` was
  advertised in Player's hint copy and its table was the app's only
  shortcut documentation; the preset panel's `audio:listPresets/savePreset/
  deletePreset` handlers, their validation, and their unit tests all
  existed in main with no UI on the other end. Typecheck is happy with an
  unrendered component; so is every unit test that imports the module
  directly.
- **Fix.** `<HotkeyOverlay />` in `App.tsx` outside `<Routes>` (one
  instance, reads the route via `useLocation`); `<PresetPanel />` in Audio
  Studio's right column under Levels.
- **Test.** `tests/unit/interactionWiring.test.ts` — asserts the mount
  points and that the panel is reachable from `/audio` by walking the
  route's real import graph (`tests/unit/routeSources.ts`). Behavior is
  covered beside each component (`HotkeyOverlay.test.ts`).
- **Lesson.** **An unmounted component is invisible to every layer we
  had.** Unit tests import the module, the typechecker only sees the file,
  and E2E never looks for a control nobody told it about. Reachability is
  its own assertion: for any control that matters, something must prove a
  route can render it.

### Bug — the app's only shortcut documentation had drifted from the app (T-13)
- **Root cause.** `SHORTCUTS_BY_ROUTE` advertised a Space play/pause
  binding for Audio Studio that never existed (the waveform has a play
  *button*), and after T-15 wired Ctrl+Z into Video Studio the table said
  nothing about it. Documentation stored as data still rots — it just rots
  silently, because a wrong row renders exactly as convincingly as a right
  one.
- **Fix.** Table corrected; every row now must be classifiable.
- **Test.** `tests/unit/hotkeyTable.test.ts` — each row is either a
  keyboard claim whose evidence pattern must appear in that route's own
  component tree, or a listed mouse hint. A new unclassifiable row fails
  the suite. Discrimination is proven in the same file: the removed Space
  claim is shown absent from `/audio` and present in `/video`.
- **Lesson.** **In-app documentation is code and needs a test that reads
  the code.** If a doc table can name a binding, a test can go looking for
  it.

### Bug — coachmarks pointing at nothing, in a tour that reported success (T-16)
- **Root cause.** Two tutorial steps targeted `[data-tutorial="video-crop"]`
  and `[data-tutorial="audio-multitrack"]`; no component declared either.
  The Tutorial renders a full-screen step when a target is missing, which
  is also a legitimate design — so a broken step and a deliberate one are
  indistinguishable at runtime.
- **Fix.** `video-crop` on CropOverlay's control row; `audio-multitrack` on
  the SecondaryTrackPanel host wrapper (its root already carried
  `audio-music`).
- **Test.** `tests/unit/tutorialTargets.test.ts` — every step of all four
  tutorials, checked against the components its route can render, plus
  "a step with no target must be a `center` step" so a dropped selector
  can't hide as a design choice. **The first version of this test passed
  with both attributes deleted**: the tutorial definition files are
  reachable from every studio (a studio imports its own tour) and they
  contain the selector strings, so each step proved its own existence. The
  scanner now skips `tutorials/` and ignores `data-tutorial` preceded by
  `[`. Mutation proof: with the attributes removed the suite reports "no
  component reachable from /video declares data-tutorial=video-crop".
- **Lesson.** **A test that reads source text can accidentally read the
  spec instead of the implementation.** Always run a static check against
  the broken state before trusting a green one.

### Bug — controls nested inside other controls (T-17)
- **Root cause.** ClipList put the rename `<input>` inside the row-select
  `<button>` (and needed an `onClick` `stopPropagation` to stop typing from
  selecting); TextOverlayEditor put the remove `<button>` inside the
  `<label>` that wrapped the time fields; PropertiesPanel — which the sweep
  missed — put seven rotation presets inside the Rotation label. Ambiguous
  accessible roles, an unpredictable activation target, and a locator that
  resolves to two overlapping controls.
- **Fix.** Siblings in a flex row in all three; the workaround
  `stopPropagation` deleted with the nesting that needed it; `aria-label`s
  added where the restructure split an accessible name.
- **Test.** `tests/unit/interactiveNesting.test.ts` parses every renderer
  `.tsx` with the TypeScript compiler's own TSX parser and fails on any
  interactive element inside another — repo-wide, so it pins components
  nobody has written yet. Red-green: it failed on exactly three files
  before the fix (including the one the human sweep missed) and passes
  after.
- **Lesson.** **When a sweep finds two instances of a defect, write the
  check that finds the third.** A parser-based structural test costs about
  as much as fixing the two by hand and covers the whole tree forever.

### Bug — a popover only a mouse could close, and a Close button that asked nothing (T-18, T-19)
- **Root cause.** `RecentFilesMenu` dismissed on `onMouseLeave` alone — no
  Escape, no click-outside. Audio Studio's Close called `clearSource()`
  directly, discarding the cleanup chain, every cut region, a loaded second
  track, and the undo history that could have restored them; Video Studio
  had confirmed the same action since round 18.
- **Fix.** Escape + click-outside on the menu (mouse-leave kept), measured
  against the wrapper so the toggle button can still close what it opened.
  `confirmAudioClose` asks first whenever there is anything to lose, and
  stays silent on an untouched chain.
- **Test.** `RecentFilesMenu.test.ts` (dismissal policy, including
  "inside" not dismissing) and `AudioStudio.test.ts` — where the declined
  branch gets its own assertion, because that is the branch that saves the
  work.
- **Lesson.** **Parity between two studios is a testable claim.** When one
  surface guards a destructive action and its twin doesn't, the gap is a
  bug report waiting to be written by a user who lost work.

### Bug — the posting diary lived outside the app's state (T-20)
- **Root cause.** `PostChecklist` persisted to `localStorage` under
  `imagii.postingDiary`, i.e. inside the Chromium profile: wiped by a
  profile reset, absent from project save/load and autosave, invisible to
  every other persistence path in the app. Every other studio's state went
  through the settings store or the project file.
- **Fix.** New `postingDiary` settings key (union + IPC allowlist + store
  schema) with a one-time localStorage migration. A corrupt legacy blob
  yields an empty diary and still retires the key, so a broken value can't
  make every mount re-fail.
- **Test.** `src/shared/postingDiary.test.ts` — parse/normalize, JSON round
  trip, migration precedence (settings always wins, `[]` is a real value),
  and the corrupt-JSON path; `settingsKnownKeys.test.ts` now also pins the
  IPC allowlist and the electron-store schema against each other.
- **Lesson.** **"It persists" is not "it is saved."** Ask which of the
  app's storage layers a value belongs to; a lone `localStorage` call in a
  local-first app is state the user cannot back up, move, or restore.

### Bug — the same keyboard branch copied into three studios (T-15)
- **Root cause.** Audio Studio and Image Canvas each carried their own
  Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z listener; Video Studio — the studio with
  the most undoable actions, and full history in its store since round 18 —
  carried none, so its undo was reachable only from Home's global button.
  Nothing tested any of the three, because a window listener needs a DOM.
- **Fix.** `hooks/useUndoRedoHotkeys.ts`: one hook, one pure
  `undoRedoIntent` decision, used by all three; header Undo/Redo buttons
  added to Video Studio.
- **Test.** `useUndoRedoHotkeys.test.ts` (10 cases including the
  INPUT/TEXTAREA guard and the `key: 'Z'` Chromium reports under Shift);
  `interactionWiring.test.ts` asserts all three studios use the hook and
  that no fourth hand-rolled copy exists.
- **Lesson.** **Extracting the third copy is also how the untested branch
  gets tested.** The pure decision function is the part a node-env unit
  test can drive; the copies that stayed inline never could be.

---

## 2026-08-15 — Round 22: the four bugs round 21's own tests had already found

Round 21 built the Layer 5 and E2E coverage the tickets asked for, and that
coverage immediately turned up four real defects. They were pinned as
`KNOWN BUG` tests (worded to fail once fixed) and filed as T-08..T-12 rather
than fixed in the same round. This round fixes all four and flips every pin
into a positive assertion, so each test named below fails if the bug comes
back. Two of the four had shipped 100% non-functional behind green unit
tests — the same shape as the round-18 autoZoom / ducking / denoise trio.

### Bug — any text file imported as a 640x400 "video", with a full export panel behind it (T-08)
- **Root cause.** ffmpeg's `tty` demuxer registers the `.txt` extension and
  its `ansi` (ASCII/ANSI art) decoder synthesizes a video stream out of
  arbitrary text: ffprobe exits 0 with a 640x400 pal8 stream and a real
  duration. Every check `probeVideo` made — a video stream exists,
  `format.duration` > 0 — was satisfied, so a streamer's notes file loaded
  into Video Studio with a player, a clip, and an Export button. The drop
  zone's extension hint is advisory by design ("may not be a supported
  video — trying anyway"), so nothing upstream stopped it either.
- **Fix.** One codec floor in `src/main/ffmpeg/probe.ts`: a video stream
  whose `codec_name` is `ansi` is refused with "This file is text, not a
  video — pick a video file such as MP4, MOV, or MKV." It sits in
  `probeVideo` because drop, the file picker, and recent-files all funnel
  through it — three entry points, one guard. The wording deliberately
  avoids the trigger words `codec` and `no video stream`, both of which
  `shared/importDiagnostics.describeImportError` rewrites into a different
  message.
- **Test.** Layer 5 `probeVideo refuses a text file that the ansi demuxer
  claims as video` — it asserts ffprobe *still* reports `tty`/`ansi` first,
  so a future pass proves the guard fired rather than that the binary
  changed its mind. `tests/e2e/export.spec.ts` negative upgraded from
  `.log` (where ffprobe itself fails, so the guard was never exercised) to
  `.txt`, asserting the new refusal copy and no loaded state. Mutation
  proof: with the guard's codec name altered, the E2E shows the app
  loading "640×400 · 25.00 fps · ansi · (no audio)", a "Video loaded"
  toast, and the entire export panel.
- **Lesson.** **"ffprobe accepted it" is not "it is a video."** A demuxer's
  job is to find *a* plausible reading of the bytes, not to agree with the
  user's intent, so a format-detection layer needs a plausibility floor of
  its own at the trust boundary. Two corollaries: an advisory warning is
  not a guard; and when a test has to pick its fixture *around* a hole
  (round 21 chose `.log` precisely because `.txt` passed), the hole is the
  finding — write the failing test.

### Bug — highlight discovery and the hook indicator were both 100% non-functional (T-09, T-10)
- **Root cause.** ebur128 prints its per-frame `t: … M: …` lines at the log
  level its `framelog` option selects, and both consumers parse exactly
  those lines out of stderr. `findHighlights` asked for `framelog=quiet`
  and then parsed what it had just silenced; `analyzeClipHook` left
  `framelog` unset while passing `metadata=1`, which demotes the same lines
  below stderr. Neither parser ever saw a sample: `findHighlights` hit its
  `samples.length < 5` early-out and returned zero candidates for every VOD
  ever scanned, and `analyzeClipHook` fell through to its -70 LUFS floor,
  scoring every clip in the app identically.
- **Fix.** An explicit `framelog=info` in both ebur128 commands in
  `src/main/ffmpeg/highlights.ts`, with the reason recorded at both call
  sites so nobody "tidies" it back to quiet.
- **Test.** The two round-21 pins are now
  `findHighlights finds the burst the fixture actually contains` (a
  candidate covering the fixture's 10.0-11.5 s burst, peak above -35 LUFS,
  and not a shrug spanning the whole source) and
  `analyzeClipHook tells a loud window from a quiet one` (both windows off
  the -70 floor, ~34 LU apart). Red-green evidence: on the pre-fix command
  both fail on their first assertion (0 candidates; -70 == -70).
- **Lesson.** **A filter argument that changes only what ffmpeg *prints* is
  as load-bearing as one that changes what it renders, the moment your
  feature parses the printout.** The unit tests here were real and passing
  — they tested `parseEbur128` against canned stderr, which is the one
  input the bug could never produce. Note also how the failure presented:
  "no highlights found" and "every clip scores low" both look exactly like
  an honest answer about a quiet VOD, which is why this survived to a
  second round. A feature whose broken state is indistinguishable from its
  empty state needs a fixture with a known answer.

### Bug — captions positioned "top" or "middle" rendered in the wrong third and lost their centring (T-11)
- **Root cause.** `alignmentForPosition` emitted ASS *numpad* alignments
  (top=8, middle=5, bottom=2), but libass's `force_style` path writes that
  number straight into its INTERNAL representation —
  HALIGN_LEFT/CENTRE/RIGHT = 1/2/3 OR-ed with VALIGN_SUB/TOP/CENTER =
  0/4/8 — skipping the numpad conversion its v4+ style parser applies. So 8
  decoded as left+middle and 5 as left+top: `top` rendered mid-frame,
  `middle` rendered at the top, both flush left. `bottom` (2 = centre+sub)
  was correct by coincidence, which is why the feature looked fine in its
  default configuration.
- **Fix.** `alignmentForPosition` returns libass-internal values: top=6,
  middle=10, bottom=2 unchanged.
- **Test.** The pin becomes `renders every caption position centred in the
  third it names` — each position paints its own third of the frame, leaves
  the other two clean, and is horizontally symmetric. Mutation proof:
  restoring 8/5 puts the top third at 55.6 dB PSNR (untouched) where the
  fixed build measures ~18. The unit test on the constants is kept but
  renamed to say what the numbers are, pointing at the render test for what
  they *do*.
- **Lesson.** **A unit test on a constant proves the constant, not the
  contract.** `expect(alignmentForPosition('top')).toBe(8)` passed for as
  long as the bug existed and would have "protected" it forever. When a
  value's meaning is decided by someone else's parser, only that parser's
  output is evidence. Second, smaller lesson from writing the replacement:
  the assertion geometry had to be *measured*, not assumed — libass scales
  `force_style` FontSize by PlayResY (288 by default), so a nominal 24
  renders ~90 px tall on 1080p, and the first draft of the test failed on
  bands that were the wrong size for the text.

### Bug — every reframed vertical clip carried non-square pixels (T-12)
- **Root cause.** `scale` preserves the *source's* display aspect ratio, so
  cropping 1920x1080 to 9:16 and scaling to 1080x1920 emitted SAR 404:405
  and a DAR of 101:180 instead of 9:16. Players honour SAR, so the clip was
  stretched by ~0.2% wherever it was uploaded. Cosmetic, and invisible to
  every test that asserted width and height.
- **Fix.** `setsar=1` after the crop/scale in `src/main/ffmpeg/reframe.ts`.
- **Test.** The Layer 5 reframe tests now assert
  `sample_aspect_ratio` 1:1 and `display_aspect_ratio` 9:16 on the primary
  case, and square pixels again on the even-snap case (where the scale
  target changes, which is exactly where a source-derived SAR leaks back
  in).
- **Lesson.** **Output geometry is three facts, not two:** width, height,
  and the pixel aspect the container carries alongside them. Any test for a
  pipeline that crops or scales should assert SAR — dimensions alone cannot
  see a stretched frame.

---

## 2026-08-14 — Round 20 format widening: the Layer 5 matrix caught a bundled-ffmpeg segfault before it shipped

Import format support widened (flv/wmv/mpg/mpeg/3gp video via
convert-on-import, aiff/wma audio via extract-to-wav, avif images), with
all five hand-rolled extension lists replaced by `shared/mediaFormats.ts`
— they had already drifted (the audio picker's video filter was missing
m4v). Two findings worth recording:

### Bug — the bundled ffmpeg SIGSEGVs on any muxed output from an mpegts input (linux binary only — resolved same day)
- **Root cause.** ffmpeg-static ships binaries from DIFFERENT upstream
  builders per platform: linux x64 is johnvansickle 7.0.2-static,
  win32 x64 is gyan.dev 6.1.1. The johnvansickle build crashes with
  SIGSEGV whenever an mpegts input (`.ts`, `.m2ts`) is written to ANY
  muxed output — mp4/mov/mkv, remux (`-c copy`), transcode, and pipe
  input alike. Decode to `-f null` is fine, which is why nothing short
  of the real conversion command surfaced it.
- **Fix.** Initially excluded the family outright — wrong call for the
  product, discovered by running the exact repro against the win32
  binary (the one that actually ships in the exe) under wine: every
  shape passes (mpeg2-in-ts and h264-in-ts transcode, m2ts, wav
  extraction). ts/m2ts/mts are ENABLED; the per-platform caveat is
  documented in `shared/mediaFormats.ts`. Linux dev runs still crash on
  ts import — known, pinned, harmless to the product.
- **Test.** Layer 5 matrix entries for ts/m2ts run where the shipping
  builder runs (`skipIf` non-win32); a linux-only test pins the
  segfault itself, worded so that an ffmpeg-static upgrade that fixes
  the linux build FAILS the pin and prompts un-gating the matrix.
- **Lesson.** Two lessons. **(1) "ffmpeg reads it" is a per-binary,
  per-path claim, not a general truth** — the matrix also caught MPEG-1/2
  encoders rejecting non-broadcast frame rates the same hour. **(2) Test
  evidence is per-platform when the binaries are per-platform.** The dev
  environment's binary and the shipped binary were entirely different
  programs from different maintainers; a crash in one said nothing about
  the other. Before cutting a feature over a binary bug, check which
  binary the USER runs — wine made that testable without a Windows
  machine.

### Bug — five duplicated extension lists, one already drifted
- **Root cause.** Picker filters (ipc/video, ipc/audio), two drop zones,
  and the image import panel each carried their own inline list; the
  audio picker's video filter lacked m4v.
- **Fix.** `shared/mediaFormats.ts` is the single source; every filter,
  drop-zone check, and hint string derives from it.
- **Test.** `mediaFormats.test.ts` (m4v pinned, tier-overlap guards,
  hint format).
- **Lesson.** Same as the fileUrl bug one entry down, generalized: **two
  copies that must agree are one module that hasn't been written yet.**

---

## 2026-08-14 — Media never loaded in the shipped app: the imagii-file:// round-trip was lossy

The first real user report ("files don't load, nothing usable") turned
out to be a 100% failure of media loading in the packaged app, on every
platform, present since the Video Studio MVP. Eighteen review rounds
missed it because no automated test ever loaded a file through the real
protocol, and agent rounds run headless on Linux without real media.

### Bug — every imagii-file:// request returned 403, so no video, audio, or thumbnail ever loaded
- **Root cause.** The URL builder (inlined in the preload's `fileUrl`)
  embedded the filesystem path into the URL authority + path, and the
  protocol handler reassembled it from `url.hostname + url.pathname`.
  URL parsing is lossy there in three independent ways: a Windows drive
  colon (`C:`) parses as a port delimiter and vanishes, the POSIX
  leading slash the builder stripped was never restored, and `#` in a
  filename (unescaped by `encodeURI`) truncated the path as a fragment.
  Every corrupted path then failed `isSafeAbsolutePath` and the handler
  403'd. A second copy of the builder in `protocol.ts` — dead code the
  renderer never used — made the preload/handler disagreement invisible.
- **Fix.** `src/shared/fileUrl.ts` — one tested module owning both
  directions. The whole absolute path is percent-encoded as a single
  URL path segment under a fixed dummy host
  (`imagii-file://local/<encodeURIComponent(path)>`), so URL structure
  can never touch path bytes. The preload builder and the protocol
  handler both import it; the duplicate builders are gone.
- **Test.** `src/shared/fileUrl.test.ts` — round-trip identity matrix
  (drive letters, spaces, `#`, `?`, `%`, unicode, UNC, POSIX) plus the
  three corruptions pinned individually; and `tests/e2e/smoke.spec.ts`
  now fetches a real file through the protocol inside real Chromium
  (200 + exact byte count, 403 for traversal) — the test that would
  have caught this on day one.
- **Lesson.** **A filesystem path is not URL material.** Never place
  path bytes where a URL parser assigns meaning (authority, port,
  fragment); encode the whole path as one opaque segment and decode it
  with the mirror of the same module. And when a builder and a parser
  must agree byte-for-byte across a process boundary, they are ONE
  function pair in ONE file with a round-trip test — two inline copies
  agreeing by luck is how this shipped broken for months. Finally:
  string-shape confidence strikes again — unit tests asserted what the
  URL looked like; only fetching through the real protocol stack proves
  the app can read a file. That is the same lesson as the round-18
  ffmpeg layer, one boundary over.

---

## 2026-08-14 — Account-wide GitHub Actions budget exhausted

Not an imagii bug — imagii is public, so its Actions runs are free and
its single workflow has run once, ever. Recorded here because the
account-level consequence lands on this repo too, and because the cause
is a mistake any repo here could repeat.

### Bug — the account's 2,000 included Actions minutes hit 100% mid-cycle
- **Root cause.** In a sibling repo, `ci.yml` listened to `push` on all
  branches **and** `pull_request`. Both events fire for a branch that
  has an open PR, so every PR commit ran two identical jobs — double
  the spend for zero extra signal. Docs-only commits ran the full suite
  as well.
- **Fix.** The house pattern, established in `wubwub` and adopted here
  for any future workflow:
  - `push` restricted to `main`; every other branch is already covered
    by `pull_request`.
  - `paths-ignore: ["docs/**", "**/*.md"]` — skips a run only when
    *every* changed file matches, so mixed code+docs commits still run.
  - `concurrency: { group: <name>-${{ github.ref }}, cancel-in-progress: true }`
    so a newer commit cancels the in-flight run.
  - Anything that publishes (release, deploy) stays `workflow_dispatch`
    plus an explicit tag trigger, never ordinary pushes.
  imagii's `release.yml` already satisfied the last rule and adds
  `timeout-minutes: 30`, which caps the blast radius of a hung run.
- **Test.** None possible — workflow triggers are only exercised by
  GitHub. The compensating control is that `npm run verify` runs
  locally and is the real pre-push gate; CI is confirmation, not the
  first line of defence.
- **Lesson.** **`push` and `pull_request` overlap; listening to both
  bills twice for one commit.** More generally: a CI trigger is a
  standing financial commitment, so read it like one. Cost review
  belongs at the moment a workflow is added, not at the moment the
  budget page turns red — by then the spend is already made, and the
  freeze lands on every repo in the account, including the ones that
  never cost anything.

**Status:** a $0 Actions budget is set account-wide and the cycle resets
**2026-09-01** (resume 09-02). Until then, treat all workflow activity
as frozen. Local verification costs nothing and is unaffected.

---

## 2026-08-09 — Bug round 18: the real-ffmpeg layer — three features that never worked, streaming recording, Video Studio undo

Round 18 added the test layer rounds 1–17 never had: `npm run test:media`
(`tests/integration/media.spec.ts`) drives the REAL production job
runners against real ffmpeg and asserts on the output bytes. Its first
run caught three shipped features that failed 100% of the time despite
green unit tests, because every prior test pinned the *string we meant
to send*, never *whether ffmpeg accepts it*.

### Bug — Auto Zoom failed every export, on every preset
- **Root cause.** Two independent bugs in one filter:
  `zoompan=z='…sin(t*0.6)…'` used a `t` variable that zoompan's
  expression evaluator has never had (the variable is `time`), so the
  graph failed at runtime; and `s=hd1080` hardcoded landscape output, so
  even with a valid expression a TikTok/Reels export would have come out
  1920x1080.
- **Fix.** `autoZoomFilter(preset)` — `time`-based expression,
  `s=${preset.width}x${preset.height}`.
- **Test.** `tests/integration/media.spec.ts` — autoZoom on tiktok
  (portrait) and youtube (landscape) both assert output dimensions.
- **Lesson.** A filter string that "looks like ffmpeg" is a hypothesis,
  not a fact. Only spawning ffmpeg falsifies it. Unit tests pin
  regressions in strings we've already proven; the integration layer is
  what proves them the first time.

### Bug — sidechain ducking failed every export
- **Root cause.** The filter graph consumed the `[primary]` label twice
  (sidechaincompress key input + amix input). A filtergraph label is
  single-consumer; ffmpeg rejects the graph outright.
- **Fix.** `asplit=2[primary][primary_sc]` — one copy keys the
  sidechain, one carries the mix. The primary is also now resampled to
  48 kHz stereo before amix (the round-15 M5 fix only normalized the
  secondary — the round-10 "mirror the fix to the twin" lesson, missed
  again).
- **Test.** Integration test measures the 3 kHz secondary through a
  bandpass in primary-loud vs primary-silent windows and asserts >3 dB
  of actual ducking — not just "the export succeeded".
- **Lesson.** Test the *effect*, not the completion. "Ducking export
  finishes" and "ducking ducks" are different claims.

### Bug — parametric ("Custom") denoise failed every export
- **Root cause.** The filter emitted `ns=…` — afftdn has no `ns` option
  (verified against `ffmpeg -h filter=afftdn`). Also `nf` was clamped to
  [-80,-10] when afftdn's real ceiling is -20, and `nr` to [0,50] when
  the real floor is 0.01 — so even without `ns`, a third of the slider
  range produced rejected values.
- **Fix.** Emit only `nf`/`nr` with true-range clamps; the Sensitivity
  slider is gone (its field survives as an optional no-op so old saved
  presets still parse).
- **Test.** `chain.test.ts` pins the corrected strings + clamps;
  integration test exports at both slider extremes.
- **Lesson.** Filter options and ranges come from `ffmpeg -h
  filter=…` output, not from memory or plausibility. Wrong-but-plausible
  parameters survive string-shape tests indefinitely.

### Bug — Picture-in-Picture never produced output
- **Root cause.** `video:pipComposite`'s validator required
  `overlayWidth` in [0.05, 1] — written as if a fraction — while the
  panel sends pixels (default 360, range 120–960) and concat.ts consumes
  pixels (`scale=${overlayWidth}:-1`). Every real call threw before
  ffmpeg was reached.
- **Fix.** Pixel-range validation [16, 3840].
- **Lesson.** A validator is itself a contract claim that needs a test
  driving it with the *values the real UI sends*. Round 17 added the
  validators; nothing ever called one with production inputs.

### Bug — References search results rendered as broken images
- **Root cause.** The renderer loads DuckDuckGo result thumbnails via
  `<img src="https://…">`, but the CSP's `img-src` allowlist had no
  `https:` — Chromium silently blocks every one. Found independently by
  the privacy and Electron review lenses.
- **Fix.** `https:` added to img-src (kept `referrerPolicy=
  "no-referrer"`); PRODUCT_GUIDE now names live thumbnails as one of the
  four user-triggered network flows.
- **Lesson.** The E2E smoke asserts panels render, not that features
  *work* — a fully CSP-blocked feature still passes a "heading is
  visible" test. Feature-level assertions need the feature's actual
  output (here: a loaded image).

### Bug — match-loudness mixes landed ~3 LU under target
- **Root cause.** amix's default normalization scales each input by 1/N.
  Two tracks individually loudnormed to -16 LUFS mix to ≈ -19 LUFS
  (measured).
- **Fix.** When match-loudness (or a loudnormed chain) feeds the mix, a
  single-pass loudnorm on the mix bus restores the target. Manual-gain
  mixes stay untouched by design.
- **Test.** Integration test measures mix LUFS with ebur128, asserts
  within ±2 LU of target.

### Bug — recorder shipped the whole recording through one IPC call
- **Root cause.** Chunks accumulated in renderer memory; stop built one
  Blob → one ArrayBuffer → one `ipcRenderer.invoke` (structured clone =
  full copy) → main copied again into a Buffer. Three simultaneous
  copies of a potentially-GB recording.
- **Fix.** Streaming protocol (`recording:begin/appendChunk/finalize/
  abandon`) — 1 s MediaRecorder timeslices append to a temp .webm as
  they arrive; peak memory is one chunk. Ordering by renderer-side
  promise queue + single WriteStream; every failure path lands in
  `abandon`; before-quit reaps open sessions.
- **Test.** `src/main/ipc/recordingStream.test.ts` (14 tests: byte-order
  across 25 chunks, every rejection class, abandon idempotency).
- **Lesson.** IPC payload size scales with user behavior, not test
  behavior. Anything user-recorded/user-loaded needs a streaming path
  before it needs anything else.

### Bug — Video Studio had no undo at all
- **Root cause.** The undo system (round 15) wired audio + canvas
  stores; videoStore was skipped with a comment and nobody returned. Its
  most destructive actions (clip ✕, Close) also had no confirm.
- **Fix.** Same past/future history as the other stores (50-cap),
  gesture coalescing so a trim drag is one step, useGlobalUndo
  delegation, confirms on remove-clip and Close.
- **Test.** 8 new videoStore tests.
- **Lesson.** "Undo works" is a per-store claim. A global-undo hook that
  silently skips a store turns a missing feature into an invisible one.

### Smaller fixes (each with test or typecheck pin)
- Burn-in failed on SRT paths with apostrophes → two-level
  `escapeSubtitlesPath`, pinned against the real filtergraph parser
  (integration test sweeps apostrophe/space/comma/bracket names).
- `audio:listPresets` crashed on valid-JSON-wrong-shape preset files →
  `parseChainPreset` choke point (the round-14 customPresets lesson,
  finally mirrored to its twin).
- Concurrent mood-board saves clobbered each other (ipcMain.handle is
  not serialized per channel) → per-collection write lock;
  `moodboard.test.ts` races 8 concurrent adds.
- Export progress divided by speedMultiplier (2× exports stalled at 50%).
- X Premium cap corrected to 4 h per help.x.com; main/renderer platform
  tables were two rounds out of sync → synced +
  `tests/unit/presetTablesInSync.test.ts` pins them together.
- concat.ts's three stderr accumulators capped at 16 KB (round-16
  lesson applied to the sites it missed); whisper transcribe dropped a
  never-read stdout accumulator.
- Startup no longer awaits the ffmpeg smoke test before creating the
  window; `shell.openExternal` gated to http(s); `captions:copySrtTo`
  destPath + `video:reframe` jobId validated like their siblings;
  reframe scale target forced even; dead SD/NudeNet sidecar paths and
  onnxruntime asarUnpack removed.
- VolumeMeter's dB readout double-logged already-dB-scaled frequency
  bytes → real time-domain dBFS peak; static de-ess EQ notch → ffmpeg's
  dynamic `deesser`; FixWizard's dead `voiceQuiet` field removed.
- A11y sweep: focus ring on the Player shortcut surface, aria-labels on
  five selects and four ✕ buttons, CleanupPanel slider aria, Esc now
  actually stops recording (HotkeyOverlay promised it), Tutorial gained
  dialog semantics + focus management, export progress is a live region,
  Clip Kit runs the same safe-zone preflight as ExportPanel, all six
  long-job Cancel buttons share one treatment.
- Record → Video handoff: recordings land in recent files and the
  success toast offers "Edit in Video Studio"; leaving mid-recording
  confirms and saves in place.

### Double-reviewed and REFUTED (documented so it isn't "re-found")
- "Burned-in captions sit 40 real pixels from the edge and collide with
  TikTok UI chrome." Rendered frames prove `force_style` values live in
  libass's 384×288 PlayRes space and scale with the frame: MarginV=40 ≈
  14% above the bottom edge (~270 px on a 1080×1920 export) — clear of
  platform chrome. **Lesson:** a units claim about a rendering stack
  needs a rendered pixel measurement, not coordinate-space reasoning.

### Known-and-accepted (not bugs, recorded deliberately)
- drawtext/watermark hardcode `C:/Windows/Fonts/arial.ttf` — fine while
  the app ships Windows-only (`electron-builder --win portable`); bundle
  a font before any cross-platform build.
- `sandbox: false` in BrowserWindow — flipping it requires a CJS preload
  (electron-vite currently emits ESM) and a real regression pass;
  recommended as its own follow-up experiment, not a drive-by.
- whisper transcribe progress jitters 15–25% (random) because whisper's
  stdout has no parseable percent; the timestamp in the message is the
  real signal.

Round 16 closed the *app-quit* orphan-process gap — every spawn site now
has a `cancelAll*` the before-quit hook calls. Round 17 closes the
*user-time* gap: every long-running panel now has a Cancel button that
SIGKILLs the in-flight ffmpeg/whisper child via a per-job IPC. Three
dead IPC bridges (`autosave:info`, `moodboard:prune`,
`captions:openModelsFolder`) were wired into the UI rather than removed.
A path-traversal-style hole in moodboard IPC was closed with the same
validator surface every other channel already uses. A new Playwright
smoke layer launches the built app and walks every studio.

### Bug — six long-running panels had no in-UI Cancel button
- **Root cause.** Round 16's pass added `cancelAll*` for app-quit but
  none of `ReframePanel`, `GifPanel`, `HighlightPanel`, `CompilationPanel`,
  `PipPanel`, or `CaptionsPanel` (burn-in phase) exposed a way to cancel
  a *single* in-flight job from the UI. A user who hit "Reframe" on a
  90-minute VOD then realized they wanted center instead of left had to
  let it run or quit the app entirely.
- **Fix.** Each module gained either a `cancelXxx(jobId)` or
  single-slot `cancelActiveXxx()` export. New IPC channels
  (`video:cancelReframe/Gif/Concat/Pip/Highlight`,
  `captions:cancelBurnIn`) route panel clicks to those exports. The
  three IPC handlers that previously minted their own internal jobIds
  (concat, pip, gif) now accept an optional renderer-supplied jobId so
  the panel's Cancel button has something to match on. Renderer-supplied
  jobIds are gated by the nanoid alphabet so a hostile string can't
  collide with sub-keys like `${jobId}:seg-N`.
- **Test.** `src/main/ffmpeg/perJobCancel.test.ts` covers every cancel
  helper's no-op-when-empty path; the per-IPC handler signature changes
  are covered by typecheck.
- **Lesson.** "App-quit will clean it up" is not the same as "the user
  can cancel". Every long-running action needs both. If a panel renders
  a progress bar, the panel needs a Cancel button next to it.

### Bug — six moodboard IPC handlers accepted any input
- **Root cause.** `src/main/ipc/search.ts` registered six moodboard
  handlers (`create`, `delete`, `rename`, `addItem`, `removeItem`, list)
  that passed `name: string`, `id: string`, `result: SearchResult`
  straight to the store with zero validators. Every other IPC handler
  in the codebase passes inputs through `assertNonEmptyString` /
  `assertPlainObject` / id-shape gates first. A compromised renderer
  could ship `""` ids, non-string names, or hostile SearchResult fields
  that get persisted to moodboard JSON and re-served as cached thumbs.
- **Fix.** Each handler now validates: ids match the nanoid alphabet
  and a length cap; names are non-empty and ≤200 chars;
  `addItem.result` goes through a new `validateSearchResult` in
  `src/shared/search.ts` that requires `fullUrl`, `thumbnail`, `source`
  to be non-empty strings under a 4KB ceiling; `addItem` strips any
  renderer-supplied `cachedThumbPath` so the store rebuilds it.
- **Test.** `src/shared/searchValidate.test.ts` covers the validator
  positively + every rejection class; `src/main/ipc/round17Coverage.test.ts`
  covers the store CRUD over a tempdir-mocked userData.
- **Lesson.** Every IPC handler is a security boundary. When a new
  module adds handlers, run a checklist against the validator pattern
  before merging — not after a round-17-style audit catches the gap.

### Bug — three IPC bridges were exposed but never called
- **Root cause.** `autosave:info`, `moodboard:prune`,
  `captions:openModelsFolder` shipped in preload + handler with no
  caller in the renderer. Dead code rots — either it gets removed
  silently (losing a useful feature) or the contract drifts.
- **Fix.** Wired each into the UI: `AutosaveRestore` now uses
  `autosave.info()` to render a lightweight "Last autosave: 5 min ago"
  status line even after the user dismisses the restore prompt;
  `MoodBoardPanel` adds a "Clear thumbnail cache" button;
  `CaptionsPanel` adds a "Show models folder" link next to the existing
  "open folder" for binaries.
- **Test.** Behavioral, covered by the E2E smoke walking every studio.
- **Lesson.** Either wire the bridge or remove it. A preload export
  with no caller is a maintenance liability — every refactor pays for
  its presence with extra type updates.

### Bug — settings:set accepted arbitrary keys
- **Root cause.** `src/main/ipc/settings.ts` passed the renderer-supplied
  `key` straight to electron-store. The store happily creates whatever
  top-level field it's handed. A hostile renderer could pollute the
  store with hundreds of junk keys or shadow future legitimate ones.
- **Fix.** Both `settings:get` and `settings:set` now validate the key
  against the `SettingsKey` union via `KNOWN_SETTINGS_KEYS`. Per-key
  value shape stays loose — electron-store's schema validation
  (round-15 INIT-D) catches malformed values.
- **Test.** `src/main/ipc/settingsKnownKeys.test.ts` covers every known
  key plus the rejection classes (unknown string, non-string, `__proto__`,
  traversal).
- **Lesson.** "We control the renderer so it's fine" is not a security
  argument once the codebase is open-sourced or accepting third-party
  plugins. Allowlist every IPC boundary.

### Initiative — dead code removal in sidecars/paths.ts
- **What.** `logsDir()` and `aiOutputDir()` were defined but unreferenced
  anywhere in main or renderer.
- **Fix.** Removed. Replaced with a one-line comment explaining the
  intentional absence so a future reader doesn't recreate them.
- **Lesson.** Audit unreferenced exports periodically. Each one is a
  promise the codebase makes ("there's a logs directory") that the rest
  of the code doesn't honor.

### Initiative — Playwright Electron smoke layer
- **What.** A new `tests/e2e/smoke.spec.ts` driven by
  `@playwright/test`'s Electron driver launches the built app, asserts
  Home renders with all five NavCards, then walks each studio,
  screenshotting each into `tests/e2e/screenshots/`. The test runs in
  ~6 seconds against a hermetic `userDataDir` pre-seeded with
  `welcomeSeen` so it never collides with the developer's real data.
- **Why not bake into `npm run verify`.** E2E requires the `out/` build
  artifact. `verify` is the fast unit + typecheck pass that runs on
  every save; the E2E layer lives behind `npm run test:e2e:build` for
  release smoke.
- **Lesson.** A node-only test suite catches contract bugs but not
  "does the app actually launch and reach Home". One smoke that touches
  every route is cheap insurance against shipping a broken bundle.

### Initiative — IPC handler test coverage round-out
- **What.** Phase-6 of round 17 added ~50 new tests across
  `src/main/audio/presets.test.ts`, `src/main/customPresets.test.ts`,
  `src/main/ipc/recordingCancel.test.ts`, and
  `src/main/ipc/round17Coverage.test.ts`. The pattern: mock
  `electron.app.getPath` to a per-test `mkdtempSync`, exercise the real
  CRUD against real disk, assert the validation rejections.
- **Lesson.** A handler that imports `electron` can still be tested —
  mock the surface, drive the store-backed body. Don't let "needs
  electron" be a reason to leave a handler untested.

---

## 2026-05-20 — Bug round 16: round-15 follow-up (uniform cancel coverage, Modal rollout, banner geometry)

Round 15's 11-lens review surfaced a clean pattern: most of round 15's
fixes were narrow, not project-wide. The `activeJobs` + `before-quit`
contract was added to 3 ffmpeg modules; 4 more spawned children that
never got the same treatment. The `<Modal>` helper was built and
adopted by one dialog (TemplatesDialog); 6 other dialogs that motivated
the helper kept their hand-rolled scrims. The audio IPC missed the
path-safety pass video IPC got. Round 16 closes those gaps.

### Bug — runReframe / runGifExport / extractFrame / ebur128 children survived app quit
- **Root cause.** `src/main/ffmpeg/reframe.ts`, `gif.ts`, `frame.ts`,
  and `highlights.ts` each spawned ffmpeg without a `cancelAll*` export
  the before-quit hook could call. Round 15 added the contract to
  `export.ts`, `concat.ts`, and `audio/process.ts` but stopped there.
  On Windows, Task Manager showed orphaned `ffmpeg.exe` instances
  burning CPU after the app icon was gone.
- **Fix.** Each module now exports a no-arg `cancelAll*Jobs()` that
  SIGKILLs every tracked child. `src/main/index.ts` `before-quit`
  calls all four. `frame.ts` and `highlights.ts` gained single-slot
  trackers (only one extract / scan runs at a time); `reframe.ts` and
  `gif.ts` already had multi-slot maps and just needed the cancelAll
  export.
- **Test.** `src/main/ffmpeg/cancelAll.test.ts` — each cancelAll is
  safe to call with no in-flight children and is idempotent (a stress
  before-quit may call it twice).
- **Lesson.** When you establish a contract like "every spawn site
  registers with a map and exports a cancelAll", finish the pass
  across every spawn site in one PR. A "we'll do the rest next round"
  comment ages into a real orphan-process bug.

### Bug — runBurnIn stderr accumulator was uncapped (memory growth on long burn-ins)
- **Root cause.** `src/main/sidecars/whisperManager.ts:389` did
  `stderr += c` with no size cap. Every other ffmpeg spawn in the
  codebase caps at 16KB but burn-in was missed. An hour-long burn-in
  at verbose ffmpeg log levels could accumulate tens of MB of stderr
  that only the last 500 chars get used from.
- **Fix.** Cap the accumulator at 16KB by slicing the tail inside
  the data handler. Same idiom as every other spawn.
- **Test.** Behavioral / runtime; documented here.
- **Lesson.** Stderr accumulators need an upper bound. Audit them
  alongside any "spawn ffmpeg" pattern — even a one-shot can run for
  hours in the burn-in case.

### Bug — Audio IPC handlers accepted traversal paths
- **Root cause.** Round 15 brought every video IPC handler under
  `assertSafeAbsolutePath`, but audio IPC (six handlers in
  `src/main/ipc/audio.ts`) still used `assertNonEmptyString` on path
  fields that flow into `ffmpeg -i`, `shell.showItemInFolder`, and
  `path.parse`. A `../../etc/secret` filePath in `audio:probe` would
  reach `ffprobe`.
- **Fix.** Replace `assertNonEmptyString` with `assertSafeAbsolutePath`
  on `audio:probe`, `audio:extractFromVideo`, `audio:export`'s
  `sourcePath`/`outputPath`, `audio:mux`'s three paths,
  `audio:revealInFolder`, and `audio:suggestOutputName`. JobId / preset
  name / preset id keep `assertNonEmptyString` since they're not paths.
- **Test.** Existing `src/shared/pathSafety.test.ts` pins the
  validator; the handler-level change is enforced at the type level.
- **Lesson.** Path validation is a project-wide contract. When you
  upgrade one IPC surface, mirror the change across every adjacent
  surface in the same PR. "We'll get to audio next" leaves a hole.

### Bug — Modal aria-labelledby id collided when two modals stacked
- **Root cause.** `src/renderer/src/components/Modal.tsx` used a
  hardcoded `id="imagii-modal-title"`. Two titled modals open at once
  (e.g. a confirm-on-cancel layered inside ExportDialog) both rendered
  the same id, making AT-labels ambiguous.
- **Fix.** React 18 `useId()` so each instance gets a unique id.
- **Test.** No isolated test (would require jsdom for `useId`);
  documented here. The INIT-I cancel-confirm modal exercises the
  stacking case at runtime.
- **Lesson.** A "single instance at a time" assumption breaks the
  moment you nest dialogs. Use `useId()` for any ARIA pointer
  generated inside a reusable component.

### Bug — Twitch / YouTube banner templates used wrong dimensions
- **Root cause.** `templates.ts` shipped `tw-banner-channel` at
  1920×480 (not a real Twitch surface) and `yt-banner-channel` with a
  safe-area marker at 1106×350 (neither YouTube's all-device safe area
  1546×423 nor its TV-safe minimum 1235×338).
- **Fix.** Renamed the Twitch template to `tw-banner-videoplayer`
  at 1200×480 (the video-player / offline-screen banner — the most
  useful target for a wordmark + schedule design). The YouTube banner
  now renders BOTH safe-area frames: outer 1546×423 all-device and
  inner 1235×338 TV-safe.
- **Test.** `src/renderer/src/modules/image-studio/templates.test.ts`
  pins the corrected dimensions and confirms the stale id is gone.
- **Lesson.** Platform geometry is a spec, not a guess. Cite the
  documented values in a code comment and lock them in a test —
  vendor specs change rarely enough that the test is cheap insurance.

### Bug — audio ExportDialog had no Cancel button
- **Root cause.** Round 15 added Cancel to ExportPanel, ClipKit, and
  RecordStudio but the audio dialog was missed. Audio export+mux can
  run for minutes on a long source; the backend `audio:cancel` IPC
  already existed and went unused.
- **Fix.** Add a Cancel button next to the running progress UI in
  `src/renderer/src/modules/audio-studio/ExportDialog.tsx`.
- **Test.** Behavioral; documented here.
- **Lesson.** When you ship a "Cancel" pattern, run the audit across
  every long-running surface in one pass. The audio export surface
  hadn't gotten quieter; we just hadn't checked.

### Bug — RecordStudio cam preview overlay had no positioned ancestor
- **Root cause.** `RecordStudio.tsx` used `absolute bottom-8 right-8`
  for the cam preview thumbnail, but the wrapping `<div>` was
  `flex flex-col` without `relative`. The overlay anchored against
  the page root, so on a tall window the thumbnail drifted far below
  the main preview.
- **Fix.** Add `relative` to the wrapping div so `absolute` is
  contained.
- **Test.** Behavioral; documented here.
- **Lesson.** Every `absolute`/`fixed` child needs an explicit
  positioned ancestor. When you copy a pattern from one component to
  another, copy the `relative` wrapper too.

### Initiative — Modal helper rollout (a11y completeness)
- **Root cause.** Round 15 built `<Modal>` with focus trap, focus
  restore, Escape close, and scrim click — then migrated only
  TemplatesDialog. Six other dialogs kept their hand-rolled scrims
  and were missing one or more of those behaviors. SafeZoneWarningModal
  and FixWizard were the worst — blocking decision dialogs with no
  Escape and no focus restore (WCAG 2.1.2 + 4.1.2).
- **Fix.** Migrated `SafeZoneWarningModal`, `FixWizard`,
  `ThumbnailVariants`, `CustomPresetManager`, and `HotkeyOverlay` to
  the shared `<Modal>`. The image-studio and audio-studio
  ExportDialogs are inline export bars, not modals — verified and
  skipped per spec. DESIGN_GUIDE.md now notes that hand-rolled scrims
  are deprecated project-wide.
- **Test.** Behavioral; documented here.
- **Lesson.** When you build a reusable a11y helper, the migration
  PR has to ship in the same round — or every dialog you didn't
  migrate continues to ship the regression the helper was meant to
  fix. Don't separate the helper from its callers.

### Initiative — Loudness platform presets in LevelsPanel
- **Root cause.** The plumbing for `loudnormTargetLufs` already
  shipped end-to-end, but the UI gave the user only a numeric input
  with the hint "podcast standard −16". A streamer aiming for
  YouTube/TikTok had no idea to type −14, or for Broadcast −23.
- **Fix.** Added a small `<select>` above the LUFS number input in
  `LevelsPanel.tsx`: Podcast (−16), YouTube/Spotify (−14),
  TikTok/Reels (−14), Broadcast EBU R128 (−23), Custom. Picking a
  platform patches `loudnormTargetLufs`; typing into the numeric input
  flips the picker to 'custom'. TP ceiling stays hardcoded at −1.5
  this round with an inline note about the asymmetry.
- **Test.** `src/renderer/src/modules/audio-studio/LevelsPanel.test.ts`
  pins the numeric→preset mapping including 'custom' fallback.
- **Lesson.** When a feature's data path is plumbed but only a power
  user knows the values, that's a UX gap, not a feature win. Wrap the
  common cases in a picker.

### Initiative — Confirm before cancelling a multi-job batch
- **Root cause.** ExportPanel and ClipKit Cancel buttons hit
  `cancelAll` immediately. A misclick during a 20-clip / 5-platform
  ClipKit batch torched the entire batch with no recovery.
- **Fix.** When ≥ 2 jobs are running, the Cancel button opens a
  Modal confirm — "Cancel N running jobs?" with `Keep running` /
  `Cancel jobs`. Single-job cancels still go through immediately.
- **Test.** Behavioral; documented here.
- **Lesson.** Destructive actions whose cost scales with batch size
  deserve a confirm — graduated friction proportional to the cost of
  the mistake.

---

## 2026-05-20 — Bug round 15: autosave wiring, mains-hum filter, faststart cascade

### Bug — autosave hook existed but was never invoked (data loss on crash)
- **Root cause.** Round 3 introduced `useAutosave()` in
  `src/renderer/src/hooks/useAutosave.ts` and added `AutosaveRestore` to
  the launch flow, but no component ever called the writer hook. Only
  `suppressAutosave` was imported anywhere. `AutosaveRestore` always
  read a missing file.
- **Fix.** `src/renderer/src/App.tsx` now calls
  `useAutosave({ enabled: status.phase === 'ready' })` once, gated on
  the post-welcome `ready` state. The main-side `isSafeToAutosave`
  guard still protects against empty-project saves.
- **Test.** Behavioral / timer; documented here instead.
- **Lesson.** A hook is just a function — if no component renders it,
  it doesn't run. Add a smoke check (or a feature flag wired into a
  visible UI affordance) when a feature lives entirely in a hook.

### Bug — `hum60` filter did not touch 60 Hz mains hum
- **Root cause.** `src/main/audio/chain.ts` pushed `highpass=f=70` and
  `lowpass=f=10000` when `hum60` was enabled. Highpass at 70 Hz passes
  60 Hz unchanged; lowpass at 10 kHz dulls voice without affecting
  hum. The label said "Reduce 60 Hz hum"; the code did the opposite.
- **Fix.** Use notches: `bandreject=f=60:width_type=h:w=2` and
  `bandreject=f=120:width_type=h:w=2` (fundamental + first harmonic).
- **Test.** `src/main/audio/chain.test.ts` — buildChain emits both
  bandreject stages and neither legacy filter when hum60 is on.
- **Lesson.** Audio filters are commutative — a chain that "feels
  related" to a problem is not the same as a chain that addresses it.
  When the label promises a specific outcome, pin the filter form in a
  test.

### Bug — Platform duration limits stale (TikTok 10 min, Reels 90 s)
- **Root cause.** TikTok extended uploads to 60 minutes in late 2024
  and Meta extended Reels to 3 minutes the same year.
  `presets.ts` `durationHardLimit` values predated both changes;
  perfectly valid longer-form posts were red-flagged.
- **Fix.** TikTok hard limit → 3600 s; Reels hard limit → 180 s,
  sweet spot max → 90 s.
- **Lesson.** Constants tied to third-party policy decay. Cite the
  source in a comment so the next refresh has somewhere to start.

### Bug — faststart missing on three MP4 emit paths
- **Root cause.** `runPipComposite`, `runBurnIn`, and `runAudioMux`
  all emitted libx264 MP4 outputs without `-movflags +faststart`.
  Round-2 audit fixed `runExportJob`/`runConcat`/`runReframe` but
  these three regressed silently. Web players stall while the moov
  atom is fetched from the tail.
- **Fix.** Add `'-movflags', '+faststart'` to all three ffmpeg arg
  lists. Match the runExportJob shape.
- **Lesson.** A grep for `-movflags` should be part of the
  new-encode PR checklist. The flag is invisible from runtime
  behavior unless you test on a slow / partial network.

### Bug — Export and Clip Kit batches had no Cancel button
- **Root cause.** Main-process `cancelAllExportJobs` existed and
  preload exposed it as `window.api.video.cancelAll`, but no UI
  called it. A long batch couldn't be aborted.
- **Fix.** `ExportPanel.tsx` and `ClipKitButton.tsx` render a
  Cancel button while running that calls `cancelAll()`.
- **Lesson.** A cancellation primitive is only as useful as its
  furthest UI invocation. Wire it end-to-end when you add it.

### Bug — `text-ink-dim` failed WCAG AA contrast (3.04:1)
- **Root cause.** `tailwind.config.js` set `ink.dim` to `#5d5d6e` —
  ~3.04:1 on `#0b0b0f`. Below 4.5:1 AA minimum for body text. Used
  across FixWizard, ThumbnailVariants, AssetLibraryPanel, preset
  copy, importer hints.
- **Fix.** Bumped `ink.dim` to `#8b8b9c` (~6.6:1) and updated the
  DESIGN_GUIDE token table.
- **Lesson.** When the dim/secondary token wraps important hint text
  (not decorative dividers), check contrast on every background it
  lands on, not just `bg.base`.

### Bug — `prefers-reduced-motion` ignored
- **Root cause.** No global rule in
  `src/renderer/src/styles/index.css`. Spinners, opacity transitions,
  smooth scrolling ran regardless of the OS setting.
- **Fix.** Bottom-of-file `@media (prefers-reduced-motion: reduce)`
  block disables animation-duration, transition-duration, and
  scroll-behavior app-wide.
- **Lesson.** This is one CSS block. Add it at project setup.

### Bug — Audio Studio Ctrl+Z / Ctrl+Y documented but not wired
- **Root cause.** HotkeyOverlay advertised undo/redo for `/audio`
  but AudioStudio had no `keydown` listener — only ImageStudio did.
- **Fix.** `useEffect` in `AudioStudio.tsx` mirrors ImageStudio's
  pattern (Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z; skip when typing).
- **Lesson.** Doc fields like HotkeyOverlay are claims about
  behavior — exercise them or remove them.

### Bug — Temp WebM leaked when `dialog.showSaveDialog` threw
- **Root cause.** `src/main/ipc/recording.ts` wrote `tempPath`
  BEFORE showing the dialog. If the dialog threw (window destroyed
  mid-IPC), neither the cancel-branch unlink nor the conversion
  try/finally ran — the WebM leaked.
- **Fix.** Outer try/finally around the entire post-`writeFile`
  block. The conversion try/finally becomes nested.
- **Lesson.** A dialog can throw. Wrap any post-write IO that
  depends on a dialog in try/finally that cleans up the write.

### Bug — `cachedThumbPath` could point at any safe absolute path
- **Root cause.** `parseCollection` accepted the JSON-supplied path
  as-is and the protocol handler served any safe absolute path. A
  crafted board JSON could point cachedThumbPath at a sensitive file.
- **Fix.** Two layers: shared `parseCollection` drops the field if
  it fails `isSafeAbsolutePath`; main-process `readCollection`
  further confines the path to `thumbsCacheDir()` via
  `path.relative`.
- **Test.** `src/shared/moodboardParse.test.ts` — relative and
  non-string both produce undefined cachedThumbPath; safe path
  passes through (main confines further).
- **Lesson.** Persisted strings that reach the filesystem need
  validation AND confinement to a known root.

### Bug — Spawn children leaked through app quit
- **Root cause.** runPipComposite, runBurnIn, runTranscribe,
  runConcat segments, webm→mp4 conversion: none registered in
  cancellable maps. `window-all-closed` was the only quit hook.
  Closing the window left orphan ffmpeg / whisper processes.
- **Fix.** Per-module activeJobs maps + cancelAll exports plus a
  `before-quit` handler in `src/main/index.ts` that fires every
  cancelAll.
- **Lesson.** Every spawn should be registered before any other
  code awaits the child.

### Bug — Odd crop dimensions slipped through to libx264
- **Root cause.** `cropToFilter` / `autoCropForAspect` / reframe.ts
  used `Math.round()` for crop W/H/X/Y. yuv420p needs even values;
  libx264 strict mode refuses odd dimensions.
- **Fix.** New `even()` helper in `src/main/ffmpeg/filters.ts`
  (`n & ~1`) applied to every crop coordinate and to concat.ts
  scale dims.
- **Test.** `src/main/ffmpeg/filters.test.ts` — `even(1081)===1080`,
  `even(0)===0`, `even(-1)===-2`, `even(NaN)===0`.
- **Lesson.** When a codec has a divisibility constraint, snap at
  the source-of-truth (filter graph construction), not at the
  caller.

### Bug — Secondary track at 44.1 kHz silently mismatched amix
- **Root cause.** `runAudioExport` mixed primary (forced 48 kHz)
  with secondary unmodified. amix requires equal SR + channel
  layout; ffmpeg either silently auto-resampled or errored.
- **Fix.** Prepend `aresample=48000,aformat=channel_layouts=stereo`
  to the secondary's filter stage.
- **Lesson.** Filter graphs that join two streams need explicit
  format-alignment before the join.

### Bug — RecordStudio save phase had no progress or abort
- **Root cause.** Conversion can take minutes for a long screencap.
  RecordStudio just showed a static "Finishing up…" card.
- **Fix.** New IPC: `recording:progress` (main → renderer) and
  `recording:cancelSave` (renderer → main). RecordStudio shows a
  progress bar and Discard button during the saving phase; the
  conversion child is registered so before-quit can kill it.
- **Lesson.** A spinner without progress is acceptable for sub-
  second ops. Multi-minute ops need visible progress AND a way out.

### Bug — Range sliders had no accessible names
- **Root cause.** Many `<input type="range">` relied on a sibling
  `<span>` for the visible value — AT reads neither the wrap nor
  the sibling, so a screen reader announced "slider, 0 to 100"
  with no context.
- **Fix.** `aria-label` on every slider plus `aria-valuetext` for
  the formatted value. Applied across ColorGradePanel,
  CompilationPanel, CaptionsPanel, ClipList, PropertiesPanel,
  LevelsPanel, SecondaryTrackPanel (both helpers), image
  ExportDialog, Toolbar grid size, CustomPresetManager name.
- **Lesson.** A `<label>` wrap is the minimum; sliders showing a
  formatted value in a sibling need `aria-valuetext`.

### Bug — Modals had no focus management
- **Root cause.** Every modal was a hand-rolled fixed-inset div
  with no focus trap, no Escape handler beyond ad-hoc, and
  TemplatesDialog lacked scrim-click-to-close.
- **Fix.** New shared `<Modal>` in
  `src/renderer/src/components/Modal.tsx` centralizes role /
  aria-modal, first-focusable-on-mount, Tab trapping, Escape
  close, scrim-click close, focus restore. TemplatesDialog
  refactored as the first consumer.
- **Lesson.** The seventh hand-rolled implementation is the right
  time to write the helper.

### Bug — Eight `!` non-null assertions
- **Root cause.** Quick fixes that papered over narrowing escape
  cases. Most were logically safe under current code but governance
  bans `!` because future refactors drift the guards apart from the
  assertion.
- **Fix.** Each replaced with `assertDefined`. Special case for
  `ReframePanel.tsx:59` — the previous `outDir!` referenced STALE
  React state (setOutDir is async), so the picker value is captured
  in a `resolvedOutDir` local instead. Real correctness fix.
- **Lesson.** `!` is a TS-level lie. And `!` on React state right
  after a setState call is almost always a bug.

### Round 15 also shipped
- audio chain: explicit `nr` values for light/medium/aggressive
  denoise presets; FixWizard echoy surfaces a mic-placement tip
  instead of silently discarding; amix weights `1 1` under ducking
- streamer kit: X copy mentions Premium 3 h cap; emote template
  name + auto-emit-3-PNG pack on 112×112 export; "Smart" reframe →
  "Auto (centered)"; tiktok-bold caption default → bottom; Clip Kit
  routes vertical sources to a 1080×1920 YouTube Short
- IPC defense-in-depth: pinned `WHISPER_MODEL_SHA256` verified after
  download; `assertSafeAbsolutePath` on every video IPC path field;
  `captions:saveSrt` confined to the captions output dir;
  nanoid-alphabet gate on customPresets and moodboard ids
- resource hygiene: tempCleanup also walks
  `userData/recordings`; `store.ts` electron-store schema with
  `clearInvalidConfig`
- UX polish: last-used export and Clip Kit folder persisted;
  ImageStudio tool badge renamed (rect → Rectangle, etc.); spinning
  loading indicator on App boot; longer + diagnostic video import
  errors; version label sourced from `app.getVersion()` instead of
  the hardcoded `v0.1`

---

## 2026-05-18 — Bug round 14: overlay injection, preset-list crash, captions hardening

### Bug — FFmpeg filter-graph injection via unvalidated text-overlay fields
- **Root cause.** `drawTextFilter` in `src/main/ffmpeg/filters.ts` escaped
  `overlay.text` and rounded `x`/`y`, but interpolated `overlay.sizePx`
  and `overlay.colorHex` **raw** into the `drawtext` filter string.
  `validateProject` checked that `videoStudio.clips` was an array but
  never descended into `clips[].textOverlays[]`, and `validateExportJob`
  validated the job's clip range but not its overlays. A malicious
  `.imagii.json` could set `colorHex` to
  `white,movie=C\:/Users/victim/.ssh/id_rsa[k];[k]...`, injecting
  arbitrary FFmpeg filter directives (`movie=` reads arbitrary files into
  the render).
- **Fix.** Defense in depth across three layers: (1) `validateProject`
  now descends into every clip and rejects the project via a new
  `isValidTextOverlay` helper — `colorHex` must match `/^#?[0-9A-Fa-f]{6}$/`,
  `sizePx` finite in 8..512, position/timing fields finite. (2)
  `validateExportJob` in `src/main/ipc/video.ts` reuses `isValidTextOverlay`
  on `clip.textOverlays` so a malformed overlay can't pass the
  `video:exportBatch` IPC. (3) `drawTextFilter` no longer interpolates
  raw — `safeOverlaySize` clamps to a finite 8..512 (fallback 48) and
  `safeOverlayColor` falls back to `white` on any non-hex value.
- **Test.** `src/shared/projectValidation.test.ts` — overlay injection
  payload / bad sizePx rejected, well-formed overlay accepted, no-overlay
  clip still accepted, plus direct `isValidTextOverlay` cases.
  `src/main/ffmpeg/filters.test.ts` — `safeOverlaySize` /
  `safeOverlayColor` coercion cases.
- **Lesson.** "Escape the text field" is not "sanitize the filter
  string." Every value interpolated into a command/filter string is an
  injection sink — validate or coerce *all* of them, and do it at the
  load boundary, the IPC boundary, and the sink.

### Bug — `listCustomPresets` crashed the IPC on a structurally-broken preset
- **Root cause.** `src/main/customPresets.ts` guarded `JSON.parse` in
  try/catch, but the next line `presets.sort((a, b) => a.name.localeCompare(b.name))`
  called `.localeCompare` on `undefined` if a preset `.json` was valid
  JSON yet structurally wrong (`{}`, `null`, `42`, a half-written file
  from a crash). The `TypeError` rejected the whole
  `video:listCustomPresets` IPC and the studio's preset list failed to
  load — the identical class fixed for mood boards in round 13.
- **Fix.** New pure `src/shared/customPresetParse.ts` —
  `parseCustomPreset(raw)` parses *and validates*, returning a
  fully-formed `CustomPreset` or `null`. `listCustomPresets` routes every
  file through it and skips nulls, so `.sort` only ever sees presets with
  a real `name`.
- **Test.** `src/shared/customPresetParse.test.ts` — well-formed parsed,
  invalid JSON → null, non-object root → null, missing/blank name → null,
  missing id → null, non-finite numeric field → null.
- **Lesson.** Same as round 13, now generalized: any "read a directory of
  user JSON files then operate on them" path needs a single
  parse-and-normalize choke point. A try/catch around `JSON.parse` alone
  is half a guard.

### Bug — captions IPC handlers lacked argument validation
- **Root cause.** `captions:transcribe` and `captions:burnIn` in
  `src/main/ipc/captions.ts` passed the raw renderer-supplied request
  straight to `runTranscribe` / `runBurnIn` with no validation — unlike
  every other IPC handler. Not currently exploitable (values come from
  the trusted renderer) but an inconsistent hardening gap.
- **Fix.** Each handler now `assertPlainObject`s the request and
  validates its path fields with `assertSafeAbsolutePath`
  (`sourcePath` for transcribe; `videoPath` / `srtPath` / `outputPath`
  for burn-in), mirroring `validateChainSpec` in `src/main/ipc/audio.ts`.
- **Test.** No direct unit test — the handlers import `electron` and
  cannot load under the node-env vitest config; the asserts are pure
  reuse of already-tested validators.
- **Lesson.** Hardening must be uniform. One handler that trusts its
  input is the one a future refactor wires an untrusted caller into.

---

## 2026-05-18 — Bug round 13: complete the moodboard corrupt-file guard

### Bug — a structurally-wrong board JSON still threw a `TypeError`
- **Root cause.** Round 12 wrapped `JSON.parse` in `renameCollection` /
  `addToCollection` / `removeFromCollection` so a *syntactically* corrupt
  board file returned `null` instead of throwing a `SyntaxError`. But the
  callers then immediately touched `collection.items` —
  `addToCollection` did `collection.items.some(...)`,
  `removeFromCollection` did `.find`/`.filter`. A file that was *valid
  JSON yet structurally wrong* (e.g. `{"id":"x","name":"y"}` with no
  `items`) passed `JSON.parse`, then threw
  `TypeError: Cannot read properties of undefined` one line later. The
  round-12 fix guarded the parse but not the access — an incomplete fix
  for the very scenario it set out to handle.
- **Fix.** New pure `src/shared/moodboardParse.ts` —
  `parseCollection(raw)` parses *and normalizes*: it returns a
  fully-formed `MoodBoardCollection` (with `items` guaranteed to be an
  array, structurally-broken items dropped) or `null`, never a
  half-valid object. `moodboard.ts` gained a single `readCollection`
  choke point that every reader (`listCollections`, `deleteCollection`,
  `renameCollection`, `addToCollection`, `removeFromCollection`) now
  routes through.
- **Test.** `src/shared/moodboardParse.test.ts` — 7 cases: well-formed,
  invalid JSON, missing `items` → `[]`, non-array `items` → `[]`,
  broken-items dropped, non-object root rejected, missing
  id/name/createdAt rejected.
- **Lesson.** A guard that catches a parse error but not the very next
  line that consumes the parsed value is only half a guard. When you
  harden a corrupt-input path, harden the *whole* path: parse AND
  normalize to a known-good shape at one choke point, so no caller can
  ever see a partially-valid object.

---

## 2026-05-18 — Bug round 12: whisper-download stream leak on cancel & unguarded moodboard parses

### Bug — `installWhisperModel` leaked the write stream + `.partial` file when the download was cancelled
- **Root cause.** In `src/main/sidecars/whisperManager.ts`, the write stream
  `const out = createWriteStream(partialPath)` was declared inside the
  `request.on('response')` handler, so it was only in scope for the
  `response.*` handlers. The sibling request-level handlers
  `request.on('error')` and `request.on('abort')` both called
  `cleanupPartial()` — which `unlink`s `partialPath` — without first closing
  `out`. When the user cancelled the 141 MB download, `request.abort()` fired
  `request.on('abort')` and `unlink` ran while `out` still held an open file
  descriptor. On Windows that throws `EBUSY` (swallowed by `cleanupPartial`),
  so the `.partial` file leaked and the fd stayed open until GC. The
  round-10 `out.on('error')` handler only covered the disk-error path.
- **Fix.** Hoisted the stream: declared
  `let out: import('node:fs').WriteStream | null = null` in the Promise
  scope above `request.on('response')`, and assign `out = createWriteStream(...)`
  inside the response handler. Both `request.on('error')` and
  `request.on('abort')` now call `out?.destroy()` before `cleanupPartial()`,
  mirroring how `response.on('error')` already destroys `out` first. The
  `response.*` handlers reference the same `out` via closure.
- **Test.** None — exercising it needs a network mock the suite doesn't have.
  The structural invariant is: every path that unlinks `partialPath` first
  destroys the write stream.
- **Lesson.** A resource cleanup function (`unlink`) and the handle that
  owns the resource (the write stream fd) must be released together, on
  *every* exit path. Declaring the handle in a narrower scope than the
  cleanup callers silently leaves cancellation paths unable to close it —
  and on Windows an unlink over an open fd fails instead of being harmless.

### Bug — moodboard `renameCollection`/`addToCollection`/`removeFromCollection` threw an uncaught `SyntaxError` on a corrupt board JSON
- **Root cause.** In `src/main/search/moodboard.ts`, those three functions
  each did `JSON.parse(raw) as MoodBoardCollection` with no try/catch. A
  corrupt board `.json` (hand-edited, or a partial write from a prior crash)
  threw a `SyntaxError` straight across the IPC boundary. The sibling
  functions `listCollections` and `deleteCollection` already guarded their
  parse.
- **Fix.** Wrapped the `readFile` + `JSON.parse` of each of the three
  functions in try/catch; on failure they `return null`, matching the
  `MoodBoardCollection | null` return shape the not-found branch already uses.
  The happy path is unchanged.
- **Test.** None — `moodboard.ts` imports `electron`'s `net` and resolves
  paths via `app.getPath`, so it is not loadable under `environment: 'node'`
  without an electron mock the suite doesn't have.
- **Lesson.** `JSON.parse` on any file a user (or a crash) can touch must be
  guarded. When some functions in a module already guard their parse and
  others don't, the unguarded ones are the latent crash — consistency across
  sibling functions is the tell.

---

## 2026-05-18 — Bug round 11: enum-validate the export preset, plug a thumb-cache leak & two design-token slips

### Bug — `validateExportJob` accepted any non-empty string as `preset`
- **Root cause.** `validateExportJob` in `src/main/ipc/video.ts` ended with
  `assertNonEmptyString(job.preset, ...)`, but `preset` must be one of the
  five `PlatformId`s. An unknown key (e.g. `"instagram"`) passed the IPC
  guard, then `PLATFORM_PRESETS[job.preset]` in `ffmpeg/export.ts` returned
  `undefined` and `buildVideoFilter` read `preset.aspectRatio` — an uncaught
  `TypeError` thrown across the IPC boundary. Every other enum field in
  `video.ts` (reframe/pip positions) already used `assertEnum`.
- **Fix.** Replaced it with
  `assertEnum(job.preset, ALL_PRESET_IDS, \`jobs[${idx}].preset\`)`;
  imported `ALL_PRESET_IDS` from `ffmpeg/presets.ts`. `assertEnum` was
  already imported in `video.ts`.
- **Test.** `src/main/ffmpeg/presets.test.ts` — `ALL_PRESET_IDS` exactly
  matches `PLATFORM_PRESETS` keys, and `assertEnum` over `ALL_PRESET_IDS`
  rejects `"instagram"`. `validateExportJob` itself is module-private and
  `video.ts` imports `electron` at top level (not loadable under
  `environment: 'node'`), so the guard's invariant is pinned at the
  `ALL_PRESET_IDS` + `assertEnum` layer instead.
- **Lesson.** A field with a closed set of valid values must be validated
  with `assertEnum`, never `assertNonEmptyString`. An IPC validator that
  lets a bad value reach a `Record` lookup just relocates the crash from a
  clean rejection to an uncaught `TypeError`.

### Bug — `deleteCollection` orphaned every cached thumbnail file
- **Root cause.** `deleteCollection(id)` in `src/main/search/moodboard.ts`
  unlinked only the `${id}.json` file. But `addToCollection` caches each
  item's thumbnail to disk and records `cachedThumbPath`; `removeFromCollection`
  cleans those up per-item. `deleteCollection` did not — every cached thumb
  for a deleted board leaked until the 500 MB `pruneThumbCache` cap reaped it.
- **Fix.** `deleteCollection` now reads + parses the collection and unlinks
  each item's existing `cachedThumbPath` (best-effort, per-file errors
  ignored) before unlinking the JSON. The read is wrapped in try/catch so a
  corrupt/missing JSON still lets the JSON unlink proceed.
- **Test.** None — `moodboard.ts` imports `electron`'s `net` and resolves
  paths via `app.getPath`, so it is not loadable under `environment: 'node'`
  without an electron mock the suite doesn't have.
- **Lesson.** When one operation creates side-effect files, every operation
  that destroys the owning record must clean them up. A per-item delete and
  a whole-collection delete are not one path — fixing the leak in one does
  not fix the other.

### Bug — `PostChecklist` sub-headers re-derived `PanelHeader` inline
- **Root cause.** Four sub-section headers in `PostChecklist.tsx` ("Title
  ideas", "Hashtag pack", "Posting log", "Diary (n)") were hand-written
  `<div className="text-xs uppercase tracking-wide text-ink-muted">` — the
  exact `PanelHeader` typography re-derived inline. They were missed in
  earlier passes because they are `<div>`, not `<h3>`.
- **Fix.** Converted all four to `<PanelHeader>` with sensible icons
  (`text` for the title/hashtag headers, `clipboard` for the log/diary).
- **Test.** None — renderer component, needs a DOM.
- **Lesson.** A shared component has one source of truth; grepping for the
  `<h3>` tag misses inline copies that drifted to a `<div>`. Search for the
  class string, not the element.

### Bug — `CropOverlay` painted a raw accent hex on a DOM element
- **Root cause.** `CropOverlay.tsx` set `border: '2px solid #a78bfa'` in the
  inline `style` of a `react-rnd` `<Rnd>` element. `#a78bfa` is the `accent`
  design token; `DESIGN_GUIDE` forbids raw chrome hex.
- **Fix.** Moved the border to the element's `className` as
  `border-2 border-accent`. The `boxShadow` scrim mask stays inline — it has
  no token equivalent.
- **Test.** None — renderer component, needs a DOM.
- **Lesson.** A literal hex that equals a token is a token by another name.
  Tailwind classes flow through `className`; only genuinely token-less
  values (a 9999px scrim shadow) belong in inline `style`.

---

## 2026-05-18 — Bug round 10: unreachable Record studio, unguarded streams & IPC args

### Bug — the Record studio was unreachable (no route registered)
- **Root cause.** `App.tsx` routed Welcome/Home/Video/Audio/Image/References
  but never registered `/record`, even though `routes/Record.tsx` existed
  and `Home.tsx` rendered a `NavCard to="/record"`. The unmatched path
  fell through to the `*` wildcard `<Navigate to="/home">`, so clicking
  "Record" silently bounced back to Home — the entire screen-capture +
  webcam-compositor studio was dead code.
- **Fix.** `App.tsx` now imports `Record` and registers
  `<Route path="/record" element={<Record />} />` before the wildcard.
- **Test.** None — `App.tsx` routing needs a DOM; vitest runs
  `environment: 'node'`.
- **Lesson.** A nav link and a route are two halves of one feature;
  adding a `NavCard` without the matching `<Route>` produces a silent
  redirect, not an error. When adding a screen, grep for its route
  string in `App.tsx` to confirm both halves exist.

### Bug — `installWhisperModel` write stream had no `'error'` handler
- **Root cause.** In `whisperManager.ts`, `createWriteStream(partialPath)`
  received `write()`/`end()`/`on('finish')` but no `on('error')`. A Node
  stream that emits `'error'` with no listener throws an uncaught
  exception — an ENOSPC on a near-full disk during the 141 MB model
  download crashed the whole Electron main process instead of failing
  cleanly.
- **Fix.** Added `out.on('error', ...)` that destroys the stream, runs
  `cleanupPartial()`, reports `phase: 'failed'`, and `settle()`s with
  `{ ok: false }` — matching the existing `response.on('error')` handler.
- **Test.** None — needs a network + fs-failure mock.
- **Lesson.** Every writable stream needs an `'error'` listener;
  an unhandled stream error is a process-level crash, not a local
  rejection.

### Bug — `probeVideo` silently coerced a missing duration to `0`
- **Root cause.** `probeVideo` used `duration: Number(data.format?.duration ?? 0)`.
  A malformed/partial ffprobe response (video stream present, no
  `format.duration`) yielded `duration: 0`, which flowed into
  `videoStore.loadSource` → `makeDefaultClip(0, 1)` → a silent
  `0:00→0:00` clip with no error. Round 7 fixed this exact pattern in
  `probeAudio` but never mirrored it to `probeVideo`.
- **Fix.** `probeVideo` now validates the duration once and
  `reject(...)`s with "ffprobe returned no usable duration for the
  video" when it is non-finite or `<= 0` — mirroring `probeAudio`.
- **Test.** None — needs an ffprobe mock (consistent with how the
  `probeAudio` round-7 fix was handled).
- **Lesson.** When a bug is fixed in one of two parallel code paths,
  immediately mirror the fix to the twin. Audio and video probes share
  a shape; a fix to one is a TODO for the other.

### Bug — `search:images` IPC handler trusted `query` was a string
- **Root cause.** The handler ran `query.trim()` directly on the IPC
  argument. A non-string arg (a renderer bug, or a malformed call)
  threw a TypeError across the IPC boundary instead of returning a
  result. Every other IPC handler guards its args.
- **Fix.** Extracted `normalizeImageQuery(raw: unknown)` — a pure
  helper that coerces non-strings to `''` and returns the clean
  empty-result shape for blank/non-string input — and routed the
  handler through it.
- **Test.** `src/main/ipc/search.test.ts` — covers non-blank, blank,
  empty, and a table of non-string args (`undefined`, `null`, number,
  object, array, boolean) all returning the empty shape without
  throwing.
- **Lesson.** IPC arguments are untrusted input; type-guard them at
  the boundary before any string/object method call.

---

## 2026-05-18 — Bug round 9: secondary-track path traversal, stream leaks, compositor hang

### Bug — `secondaryTrack.filePath` bypassed path-safety validation
- **Root cause.** `projectValidation.validateProject` validated
  `videoStudio.sourcePath`/`srtPath` and `audioStudio.sourcePath` with
  `isSafeAbsolutePath`, but `audioStudio.chain.secondaryTrack.filePath`
  was never checked — the audio branch only asserted `chain` was an
  object. A malicious `.imagii.json` could point `secondaryTrack.filePath`
  at an SSH key; that path reaches `ffmpeg -i` during audio export →
  arbitrary file read mixed into the output.
- **Fix.** `validateProject` now rejects a present-but-unsafe
  `secondaryTrack` (must be a plain object whose `filePath` passes
  `isSafeAbsolutePath`); `null`/absent stay accepted for back-compat.
  Mirrored in `validateChainSpec` (`main/ipc/audio.ts`) via
  `assertSafeAbsolutePath` so the IPC boundary rejects it too.
- **Test.** `src/shared/projectValidation.test.ts` — "rejects
  audioStudio.chain.secondaryTrack.filePath with .. traversal",
  "rejects ... non-object value", "accepts a safe absolute
  secondaryTrack.filePath", plus the null/absent back-compat cases.
- **Lesson.** When a validator walks a nested object, every
  externally-supplied path *inside* it needs the same path-safety check
  as the top-level ones — a single un-walked sub-object is a hole.
  Validate at both the file-load boundary and the IPC boundary.

### Bug — RecordStudio leaked streams when MediaRecorder construction threw
- **Root cause.** In `RecordStudio.startRecording`, by the time
  `new MediaRecorder(...)` / `recorder.start()` runs, `screenStreamRef`,
  `camStreamRef`, `compositorRef`, and `streamRef` may all be assigned.
  The outer `catch` only showed a toast — a `NotSupportedError` from
  MediaRecorder left every stream and the compositor rAF loop running
  until navigation.
- **Fix.** The outer `catch` now calls `stopAllStreams()` before the
  toast, releasing all four refs.
- **Test.** None — the device/recorder pipeline needs a real browser
  env. The structural invariant is "every `startRecording` exit path
  either calls `stopAllStreams` or hands ownership to the recorder."
- **Lesson.** Any function that acquires several resources in sequence
  before the success point must release them on *every* throw, not just
  the ones that happen before the first acquisition.

### Bug — compositor `waitForMetadata` could hang forever
- **Root cause.** `waitForMetadata(v)` resolved only on `loadedmetadata`
  with no timeout and no reject path. A stream that produced a track but
  never emitted `loadedmetadata` left `startCompositor` pending forever
  — the UI stuck, offscreen `<video>`s never torn down (the partial-init
  catch only fires on a throw).
- **Fix.** `waitForMetadata` now races the event against a 10 000 ms
  timeout that rejects with a clear `Error`; the timer is cleared if
  metadata arrives first (no dangling timer). The existing setup-phase
  try/catch in `startCompositor` then runs `teardownOffscreen` and
  propagates.
- **Test.** None added — `waitForMetadata` is module-private and depends
  on a real `HTMLVideoElement` (`addEventListener`/`readyState`), which
  needs a DOM env this vitest config (`environment: 'node'`) does not
  provide. Covered by manual smoke testing.
- **Lesson.** Any Promise that resolves only on a DOM event must also
  have a timeout-reject — an event that never fires is a silent hang,
  not an error.

---

## 2026-05-11 — Design system, guides, and review agents

A standardization pass: built a single icon system, replaced every emoji
in the UI, wrote five governing guides, stood up Design + QA review
agents, and added a deterministic emoji-enforcement hook. Two real bugs
fell out of the review.

### Bug — webcam silently dropped from a recording when the camera dropdown was never opened
- **Root cause.** `RecordStudio.tsx:startRecording` gated the compositor
  on `showCam && selectedCamId`. But `selectedCamId` stays `null` until
  the user actually *opens* the `<select>` and picks — the select
  merely *displays* `cams[0]` as its value via the `value={... ?? cams[0]}`
  fallback. A user who ticked "Include webcam", saw a camera in the
  dropdown, and hit record without touching it got a screen-only
  recording. Exactly the "UI shows X, output is Y" anti-pattern the
  original webcam-preview fix existed to kill — reintroduced one level
  down. The mic path didn't have the bug: its constraint falls back to
  the default device.
- **Fix.** Resolve `effectiveCamId = selectedCamId ?? cams[0]?.deviceId`
  in `startRecording`, mirroring how the `<select>` computes its
  displayed value. The compositor now runs whenever the dropdown shows
  a camera, touched or not.
- **Test.** Smoke-level (the device pipeline needs a real browser env);
  the structural invariant — "the gate matches the select's displayed
  value" — is the lesson of record.
- **Lesson.** **A controlled `<select>` whose `value` uses a `?? fallback`
  has a displayed value that its state variable doesn't reflect until
  `onChange` fires.** Any logic gated on that state must apply the same
  fallback, or the feature silently does nothing for the
  never-touched-the-dropdown case — which is the *common* case.

### Bug — layer "lock" toggle showed the same icon locked or unlocked
- **Root cause.** The emoji→icon migration replaced
  `{layer.locked ? '🔒' : '·'}` with an unconditional
  `<Icon name="lock" />`. The sibling visibility button correctly
  toggled `eye`/`eye-off`; lock did not, so a locked and an unlocked
  layer looked nearly identical (only a color shift).
- **Fix.** Added an `unlock` (open-padlock) icon; the button now toggles
  `lock`/`unlock` like the visibility button toggles `eye`/`eye-off`.
- **Lesson.** **When a migration swaps a two-state glyph
  (`A ? '🔒' : '·'`) for an icon, the icon must stay two-state.**
  Dropping the conditional turns a toggle into a label. Migrations that
  touch dozens of files need a second pass specifically for the
  conditional-render sites.

### Standardization — emoji → one icon system
- Built `components/Icon.tsx`: ~45 inline-SVG icons, 24×24 / 2px /
  `currentColor`, one `IconName` union. Replaced every emoji pictograph
  across ~30 components, plus the geometric/technical glyphs the design
  review caught (`⏸▶⏮⏭⎘◌↺▾▸` — media controls, disclosure carets, a
  duplicate glyph, a spinner) that an emoji-only scan had missed.
- Extracted three shared affordances that had been copy-pasted:
  `HomeLink`, `OutputDirLabel`, `AppToaster`.
- **Lesson.** **Emoji are an OS-fragmentation bug, not a style choice.**
  The same codepoint is a different glyph — sometimes color, sometimes
  monochrome — on every OS and OS version. The fix is one owned icon
  set. And the enforcement scan must cover *technical and geometric*
  Unicode blocks (U+2300–27BF, U+25A0–25FF), not just the emoji planes
  — the first version of `check-emoji.mjs` missed `⏸`/`▶` because they
  live in Misc Technical / Geometric Shapes.

### Process — guides + agents + a deterministic hook
- Wrote `PRODUCT_GUIDE`, `DESIGN_GUIDE`, `STYLE_GUIDE`, `BRANDING_GUIDE`,
  `USER_GUIDE` under `docs/`.
- Added `.claude/agents/qa-reviewer.md` and `design-reviewer.md`, and a
  `/guide-sync` command that re-checks guide↔code drift and runs both
  reviewers.
- Added `scripts/check-emoji.mjs` + a `PostToolUse` hook so the no-emoji
  rule is enforced on every file change, not just at review time.
- **Follow-up done:** the panel-header drift (~7 panels on `text-sm`
  where `STYLE_GUIDE` pins `text-xs`) is resolved — a `<PanelHeader>`
  component now backs all ~25 panel headers, so the markup has one
  source of truth and can't drift again.
- **Lesson.** **A guide only governs if something enforces it.** A prose
  rule decays; a `check-emoji.mjs` hook does not. Pair every guide rule
  that *can* be made deterministic with a script, and leave the
  judgment calls to the review agents.

---

## 2026-05-11 — Resolution / DPI rework (1080p · 2K · 4K)

Concrete fragility surfaced by a targeted audit and fixed across the renderer + main process. Goal: the app should look right and behave right on any of the three common streamer monitor classes — 1920×1080, 2560×1440, 3840×2160.

### Fragility 1 — Fixed 1280×800 window default cramped 4K monitors
- **Root cause.** `src/main/index.ts:createWindow` opened a 1280×800 BrowserWindow regardless of display size. On a 1080p screen that's the prior cramped default users got. On 2K or 4K it was actively bad: the studios were squeezed into a 1080p-sized box on a screen with 2–4× the pixel area.
- **Fix.** New `src/shared/windowSizing.ts` with a pure `computeInitialWindowSize(workW, workH)` helper. Returns 85% of the work-area, clamped into `[MIN 1280×800, MAX 2400×1500]`, and finally clamped to the work-area itself so we never request more pixels than the screen has. Wired into `createWindow` via `screen.getPrimaryDisplay().workAreaSize`.
- **Test.** `windowSizing.test.ts` — 6 cases pinning the behavior at each of the three resolutions plus an ultrawide and a too-small netbook case. Invalid input rejected at the function entry.
- **Lesson.** **A fixed pixel default is a tax on every user whose monitor isn't the developer's monitor.** The right move is "scale to your display." Adding the helper as a pure function with unit tests is cheap and means the next time someone touches the window-size code they have to update tests to break it.

### Fragility 2 — Canvas Stage scale capped at 1.0
- **Root cause.** `Canvas.tsx:157` computed `stageScale = Math.min(containerSize.w / doc.width, containerSize.h / doc.height, 1)`. On a 4K monitor with a 1920×1080 document, the container after panels might be 2500×1800 — and the canvas would render at 1:1 (1920×1080), wasting the rest of the screen. Users with 4K monitors had to either resize the document or accept a tiny editing canvas.
- **Fix.** Lifted the cap to `MAX_STAGE_ZOOM = 4`. A 1080p doc on a 2500-wide container now renders at ~1.3× (fills the area, stays sharp). A 112×112 emote caps at 4× so it doesn't blow up to a pixelated mess. Konva's pixelRatio auto-tracks DPR so the backing pixels stay crisp.
- **Test.** Existing rendering tests cover the scale math indirectly via the Canvas component; the explicit cap value is a code-readability decision documented inline.
- **Lesson.** **A `Math.min(..., 1)` hardcoded "never zoom in past 1×" guard usually means "I didn't have a high-res monitor when I wrote this."** Fit-to-container should fit to container — let the user's display reward them.

### Fragility 3 — Side panels fixed at 280/320/360 px
- **Root cause.** `ImageStudio`, `AudioStudio`, `VideoStudio`, `RecordStudio` all used `lg:grid-cols-[1fr_NNNpx]` with fixed pixel widths. On 1080p (1920 logical) those are ~15-19% of width (reasonable). On 4K (3840 logical) they're ~7-9% — the panels look like a strip of postage stamps next to a massive canvas.
- **Fix.** Switched all four to `clamp(MIN_PX, PERCENTAGE, MAX_PX)` patterns: Image 260/16%/380, Audio+Video 300/18%/460, Record 320/20%/520. On 1080p the percentage equals the prior pixel widths; on 4K the panels scale up but cap at the MAX so they don't dominate the canvas area.
- **Test.** CSS values; no direct unit test. Verified at three target resolutions during the manual review.
- **Lesson.** **`clamp(min, preferred, max)` is the right tool for a control panel that needs to be readable on both 1080p and 4K.** Fixed pixels are wrong; pure percentages are wrong (panels would be huge on ultrawide); clamp expresses the actual UX constraint ("at least readable, at most one-fifth of the screen").

### Fragility 4 — ExportDialog defaulted scale to 1× regardless of DPR
- **Root cause.** `ExportDialog.tsx:scale` defaulted to `1`. On a 4K monitor at 200% Windows scaling, `window.devicePixelRatio` is `2` — the canvas the user SEES is internally rendered at 2× — and yet the default PNG export was half the size of what they saw on screen. They had to remember to bump scale to 2× or 3× every time.
- **Fix.** New pure `defaultExportScale(dpr)` helper returns 1× for DPR<1.75, 2× for 1.75-2.49, 3× for ≥2.5. Wired into `useState` initial value. The picker still lets the user override.
- **Test.** `ExportDialog.test.ts` — 5 cases covering the three DPR bands plus invalid input fallback.
- **Lesson.** **A "scale" picker that defaults to "1×" is asking the user to remember what their monitor is.** The system already knows via `devicePixelRatio`; use it. The picker remains for the cases where the user wants explicit control (e.g., exporting a 2K canvas at 1× to keep the file small).

### Fragility 5 — Compositor webcam margin fixed at 32 px
- **Root cause.** `compositor.ts` defaulted `marginPx` to 32. On a 720p recording that's a sensible inset; on a 4K recording it's pinned-to-the-edge.
- **Fix.** Margin defaults to `Math.max(16, canvasW * 0.01)` — ~13 px at 720p, ~19 px at 1080p, ~26 px at 1440p, ~38 px at 4K. Caller can still override.
- **Test.** Existing `computeCornerRect` tests already cover margin behavior; the new computation lives in the caller path, verified by reading.
- **Lesson.** **Any "looks fine at the resolution I tested it at" margin is suspect.** Express margins as a function of the surface they're inset from, not as a constant. (Twitch's overlay margin recommendations are also expressed as percentages, which validates the choice of constant.)

### Fragility 6 — Templates and asset catalog targeted only 1080p
- **Root cause.** `templates.ts` had 1280×720 thumbnails and 1920×1080 overlays only. `assetCatalog.ts` had 1920×1080 only. Streamers with 1440p or 4K capture pipelines had to manually resize after picking a preset.
- **Fix.** Added 2K + 4K variants of the two most-used templates (Bold thumbnail, Streamer overlay) and the most-used asset (Clean corner frame). 4 new template entries + 2 new asset entries. All layer dimensions scale proportionally to the new canvas size so the look matches across resolutions.
- **Test.** Visual; the templates render through existing code paths covered by `templates.test.ts` style tests.
- **Lesson.** **A preset catalog that targets one resolution forces every user with a different resolution to do the conversion math themselves.** Offering 2K + 4K variants of the most-popular presets is cheap (the layout math is just multiplication) and removes friction for the streamers who'd otherwise tab out to a sizing chart.

### Things deliberately NOT changed
- **Konva default pixelRatio** — Konva already auto-uses `window.devicePixelRatio` for layer rendering. No explicit override needed; the canvas is sharp on 4K out of the box.
- **CSS pixel sizing throughout the renderer** — Chromium handles `1px` = 1 CSS pixel correctly at any DPR. The "fix CSS for HiDPI" instinct is misapplied here.
- **Recording resolution** — `screenStream.videoWidth/Height` is already the screen's natural resolution. Adapts automatically.

---

## 2026-05-11 — Bug sweep round 8 (compositor + assertDefined leaks)

### Bug — Screen MediaStream leaked when recording with webcam composited in
- **Root cause.** `RecordStudio.tsx:startRecording` opened the raw screen capture via `getUserMedia(screenConstraints)` and handed the resulting `MediaStream` to `startCompositor()`. The compositor wrapped it in a hidden `<video>` + `<canvas>` and returned a synthetic `outputStream` (the canvas-captureStream). RecordStudio stored *the synthetic stream* in `streamRef` and only stopped that ref in `stopAllStreams`. The original screen tracks from `desktopCapturer` were never `.stop()`d. After each webcam-composited recording, Windows kept the "screen is being shared" indicator visible and the GPU encode pipeline stayed open. Repeated recordings degraded framerate and eventually failed to start because the source was already in use.
- **Fix.** Added `screenStreamRef` in `RecordStudio.tsx`, assigned at the moment `getUserMedia` resolves (before any path that might hand it to the compositor). `stopAllStreams` now releases tracks from all four refs: `streamRef`, `camStreamRef`, `screenStreamRef`, and `compositorRef`. The pattern is uniform — every track-owning ref is in the cleanup function, no exceptions.
- **Test.** No direct unit test — covering this requires mocking `getUserMedia`/`MediaRecorder`/the whole device pipeline, which is high mock weight for one structural bug. This lesson doc is the test of record. The structural invariant is verifiable by reading `stopAllStreams`: if a new MediaStream-owning ref is added, it must be added to the cleanup block.
- **Lesson.** **A handle that wraps another handle is not a substitute for tracking both.** The compositor abstracts the canvas-captureStream pipeline cleanly, but it does NOT take ownership of the input streams — and it shouldn't, because the caller may want to fall back to a screen-only path with the same screenStream. Caller-owns-the-source is the right boundary; the bug was that the caller forgot to actually hold the source. When wrapping a resource, document explicitly who is responsible for stopping the wrapped thing.

### Bug — `startCompositor` leaked offscreen `<video>` elements on setup failure
- **Root cause.** `compositor.ts:startCompositor` appended two offscreen `<video>` elements to `document.body` BEFORE awaiting `play()`, `waitForMetadata()`, and `getContext('2d')`. If any of those steps threw (e.g., `play()` rejecting on a denied autoplay policy, `waitForMetadata` hanging on a stream that never emits `loadedmetadata`, `getContext` returning null in a low-memory scenario), the function rejected without removing the videos from the DOM. The orphaned elements kept their `srcObject` references to the input MediaStreams, so the screen and webcam tracks stayed open until page unload.
- **Fix.** Extracted `teardownOffscreen(elements)` helper (also reused by the normal `stop()` path). Wrapped the setup phase in try/catch: on failure, call `teardownOffscreen` before re-throwing. Hoisted `canvasW`/`canvasH`/`ctx`/`canvas` declarations outside the try so the post-setup code can use them, with `assert` ensuring `ctx` is non-null.
- **Test.** `compositor.test.ts` — 3 new cases under "teardownOffscreen (partial-init cleanup)": (1) pauses + nulls srcObject + removes from parent for each element, (2) survives a `pause()` throw on a half-detached element and still cleans the second one, (3) handles a detached element (no parentNode).
- **Lesson.** **`appendChild` is a side effect that must be undone on every failure path between it and the function's return.** The pattern "create → append → await → return handle" is dangerous because the awaits can throw. Either move the appendChild AFTER all the can-throw work (when feasible), or wrap the awaits in try/catch with an explicit cleanup. The same pattern bit us in `runConcat` (segment-encode failures leaving temp mp4s) — different resource, same root cause: side effects without paired cleanup.

### Bug — `assertDefined` silently returned `null` as type `T` in production
- **Root cause.** `src/shared/assert.ts:assertDefined` mirrored the `assert()` prod fallback ("warn + continue") but in a way that defeated its own purpose. When `value` was null/undefined in production, the function logged a warning and `return value as T`. The caller, trusting the `T` return type, immediately did `result.foo` or `result.length` and crashed with `TypeError: Cannot read properties of null` — a less informative error than the named `AssertionError` it would otherwise have produced. The whole point of using `assertDefined` over the `!` non-null assertion was Power-of-Ten compliance and clear failure messages; the prod path threw both away.
- **Fix.** `assertDefined` now throws in both dev and prod. Prod path still logs `console.warn` for telemetry, but then falls through to the same `throw new AssertionError(...)`. The post-condition matches the type signature: if you got a value back, it's defined.
- **Test.** `assert.test.ts` — 3 new cases under "assertDefined in production": (1) still throws AssertionError on null with the named message, (2) still throws on undefined, (3) returns defined values unchanged (zero, empty string, false — the falsy-but-defined cases).
- **Lesson.** **A "soft" assertion is only soft if the post-condition is preserved without the asserted invariant.** `assert(cond, ...)` is genuinely soft: it returns void, callers that don't rely on `asserts cond` narrowing keep working. `assertDefined(value, ...)` is NOT soft: callers always rely on the return value being non-null. Throwing later with a worse message is strictly worse than throwing now with a good one. The "never crash a user's session" goal is real, but it applies to invariants that callers can degrade gracefully through — not to invariants the caller is about to dereference.

### False alarms verified clean (3 of 7 agent-flagged "bugs" were misreads)
- `concat.ts` missing `await` on `fs.mkdir` — agent misread; `const fs = await import(...)` is correctly assigned before use.
- `filename.ts sanitizeFilename` allowing trailing dots — regex `[^\w\-]+` matches `.`; the dots ARE stripped. Verified by hand.
- `ImportPanel.tsx` paste handler stale closure — `addLayer` is a Zustand action, stable across renders. Closure does the right thing.
- `ImageStudio.tsx` keyboard handler stale closure — dep array `[undo, redo, selectedLayerId, removeLayer, setTool]` is complete; effect re-binds when selection changes.
- `audioStore patchChain` race — JavaScript is single-threaded; Zustand `set/get` are synchronous; there is no race.
- `whisperManager cleanupPartial().then()` rejection — `cleanupPartial` has internal try/catch around the only awaited operation; it never rejects, so the `.then()` always fires.
- `safeZone.ts` floating-point asymmetric tolerance — symmetric tolerance is by construction (`>= outer - eps` on both sides, `<= outer + size + eps` on both sides). Misread.

**Process lesson.** Three of three sub-agents in this sweep returned at least one false-positive bug. They're useful for locating candidate files and patterns, but EVERY claim needs verification against source. Total agent-flagged bugs: 11. Real after verification: 3. Hit rate: 27%. Plan accordingly.

---

## 2026-05-11 — Webcam preview fix (held item → shipped)

### Bug — "Show webcam preview while recording" was preview-only, didn't composite into the saved file
- **Root cause.** `RecordStudio.tsx:startRecording` built the MediaRecorder's input from `screenStream.getVideoTracks()` + `micStream.getAudioTracks()`. The webcam's stream was attached to a `<video>` element for on-screen preview but never reached the MediaRecorder. Users would tick the box, see themselves in the preview window, and end up with a recording that contained only the screen.
- **Fix.** New `compositor.ts` module: when both screen and webcam are active, mount two hidden offscreen `<video>` elements, draw to a hidden `<canvas>` at the screen's natural resolution per `requestAnimationFrame`, and feed the recorder via `canvas.captureStream(fps)`. Compositor handle exposes a `stop()` that tears down the canvas + offscreen videos + captured stream tracks on recording end. Corner is user-selectable (top-left / top-right / bottom-left / bottom-right) and persisted via electron-store as `record.webcamCorner`.
- **Test.** `compositor.test.ts` — 11 cases covering `computeCornerRect` (all 4 corners, min-size clamp, negative-margin clamp, invalid inputs) and `drawFrame` (correct call order, aspect-preserve letterboxing when cam ratio ≠ box ratio, skipping webcam draw when null, skipping screen draw when not ready).
- **Lesson.** **A "preview" toggle that doesn't match the recorded output is a misleading-feature anti-pattern.** Either the preview IS the output or the toggle label needs to say so explicitly. The held-item docs flagged this — "looks like it'll record, doesn't" — and the fix took the harder path (actually composite) rather than the easy one (just rename to "preview only"). Worth it: webcam-in-recording is a baseline streamer feature; matching user expectations beats matching the original implementation's scope.

---

## 2026-05-11 — Bug audit round 7 (probe duration + tempCleanup input assertion)

### Bug — `probeAudio` silently coerced missing `duration` to 0
- **Root cause.** `src/main/audio/probe.ts` already threw on missing audio stream (line 49), but read `Number(data.format?.duration ?? 0)` for duration. A malformed or partial ffprobe response (audio stream present, format object empty) silently produced `duration: 0`, which propagated to `audioStore.loadSource` → produced `0:00 → 0:00` clip ranges downstream. Not a crash, but confusing UX.
- **Fix.** Compute `duration` once, validate with `Number.isFinite(duration) && duration > 0`, throw `'ffprobe returned no usable duration for the audio stream'` if invalid. Returns the validated value (no second `??`).
- **Test.** Not directly tested — would need to mock ffprobe stdout. Structural check at the function entry.
- **Lesson.** **A `?? 0` default on a numeric field that flows into UI is almost always wrong.** Either the field is essential (refuse on absence) or it's truly optional (in which case 0 is correctly meaningful). "Silently substitute 0" is the third option and it produces the worst UX: the user sees broken behavior with no error to copy-paste. Audit `?? 0` and `?? ''` for similar patterns where a missing value should be an error.

### Bug — `pruneStaleTempFiles` lacked parameter assertion on `now`
- **Root cause.** PoT rule 7 (validate parameters at function entry) wasn't applied. `now: number = Date.now()` was trusted as-is. A caller passing NaN would make `now - mtime < threshold` always-false (NaN comparisons are always false) → cleanup silently no-ops, files accumulate. A negative `now` would over-delete fresh files (the threshold delta goes the wrong way).
- **Fix.** Added `assert(Number.isFinite(now) && now >= 0, ...)` at function entry.
- **Test.** `tempCleanup.test.ts` — new case "throws on non-finite or negative now" covers NaN, Infinity, -1.
- **Lesson.** **PoT rule 7 isn't optional even for functions called only by trusted code.** Today's "called only by app startup with Date.now()" is tomorrow's "called from a test, an extension, or via IPC abuse." Cost of adding the assert: 1 line. Cost of debugging a silent-noop later: hours. The assert also serves as inline documentation of the function's preconditions.

### False alarms verified clean (5 candidates checked, 2 real)
- `scoreHighlights` inverted-range crash — inputs come from `findHighlights` (FFmpeg ebur128 output, always sorted), not from untrusted state. No injection path.
- `pathSafety.ts` permissive type guard — the guard variant intentionally returns false on bad input; the `assertSafe*` variant calls `assert()`. Already correct.
- `audio:extractFromVideo` cleanup lifecycle — leaked WAVs are mitigated by `pruneStaleTempFiles` (the prior round's fix). Acceptable.
- All test-coverage gaps flagged (probe, scoreHighlights, extractAudioFromVideo) require mocking native binaries; cost > value at the current scale.

---

## 2026-05-11 — Bug audit round 6 (transcribe race + drawtext newline escape)

### Bug — `runTranscribe` had no concurrency guard
- **Root cause.** Same shape as the `installWhisperModel` race from round 4, in a different function. The UI gates rapid clicks via `disabled={running}`, but a caller bypassing UI (dev console, multi-window scenario, IPC abuse) could trigger two concurrent transcribes. Each would extract a separate WAV (CPU + disk waste), spawn its own `whisper.exe` (CPU contention), and produce a separate timestamped SRT. The first-to-complete SRT path lands in renderer state; the second overwrites it; the first SRT becomes an orphan in `captionsOutputDir/`.
- **Fix.** Added a `transcribeInProgress` flag claimed synchronously at function entry, mirroring the `installInProgress` pattern. Refactored existing body into `runTranscribeBody`. New `__whisperTranscribeTesting__` export for unit-testable gate logic.
- **Test.** `whisperManager.test.ts` — 2 new cases under "runTranscribe — concurrency guard". 
- **Lesson.** **When you fix a concurrency-claim race in one function, immediately grep for the same pattern elsewhere.** The `installWhisperModel` fix (round 4) and this `runTranscribe` fix are structurally identical: long-running operation with module-level state, no synchronous claim before async work. The lessons doc now lists three "claim-flag must be synchronous" instances. Future code that spawns long-running sidecars should adopt the pattern proactively, not after the bug surfaces.

### Bug — `escapeDrawtext` didn't escape newlines or carriage returns
- **Root cause.** `src/main/ffmpeg/filters.ts:escapeDrawtext` escaped the well-known four offenders (backslash, single quote, colon, percent) but not `\n` / `\r`. A text overlay (multi-line caption) or a watermark with embedded newlines produced a malformed `drawtext=text='line1[NEWLINE]line2'...` arg, which FFmpeg's drawtext filter parser rejects. Result: the entire export fails with a cryptic FFmpeg error.
- **Fix.** Added `.replace(/\r\n/g, '\\n').replace(/\n/g, '\\n').replace(/\r/g, '\\n')` to the escape chain. All three forms (CRLF, LF, CR) collapse to FFmpeg's `\n` escape sequence. Exported the helper via `__testing__` for direct unit testing.
- **Test.** New `src/main/ffmpeg/filters.test.ts` — 5 cases covering the four classics, all three newline forms, combined offenders without double-escape, empty input, safe-passthrough.
- **Lesson.** **"User text" includes whitespace characters, not just printable characters.** Any text-as-arg escape function should explicitly handle `\n` / `\r` / `\t`. The first three are the most common; harder-to-spot ones (RTL marks, zero-width joiners) are rarer but exist. Default to "block everything in a known-broken set" and add to the set as bugs surface — don't try to enumerate "every safe character."

### False alarms verified clean
- `HighlightPanel.tsx` onHighlightProgress cleanup — agent missed that `return off` IS the useEffect cleanup; not missing.
- `ExportPanel.tsx` offProgress/offDone null-check — preload always returns a function from these subscribe APIs; the null check is defensive but not addressing a real bug.
- `Canvas.tsx` ResizeObserver leak — early `if (!containerRef.current) return` means no observer is created in the leak scenario; nothing to leak.
- `exportBatch` cancel mid-loop — agent missed that `await runExportJob(...)` rejects on cancel, propagating up out of the for-of loop and terminating the batch.
- `Player.tsx` pause on source change — playback state IS reset; no audible artifact in practice.
- `aselectForCuts` overlapping cuts — `not(A + B)` in FFmpeg's expression evaluator correctly implements the union-drop; agent misread the semantics.
- `whisperManager.ts` partial SRT detection — existing `if (code === 0)` gate rejects before SRT is read.
- RecordStudio webcam stream toggle — flagged as a held product-decision item; not part of this audit's scope.

---

## 2026-05-11 — Bug audit round 5 (undo race + missing error boundary)

### Bug — `useGlobalUndo` 50ms setTimeout flag-clear created a race window
- **Root cause.** The `undoingRef` flag was set to `true` before calling the store's `undo()`/`redo()`, then cleared inside `setTimeout(() => { undoingRef.current = false }, 50)`. The intent was to suppress the change-tracker from logging the undo itself as a new user action. But Zustand fires its subscribers SYNCHRONOUSLY inside `setState()`, so by the time `undo()` returns, all subscribers have already run. The 50ms timeout created a window where a user-initiated mutation arriving immediately after the undo (e.g., a fast `Ctrl+Z` followed by typing) would be misclassified as "from undo" and dropped from the tracker. The next undo would then skip the user's real edit.
- **Fix.** Replaced `setTimeout(release, 50)` with a synchronous `try { storeUndo() } finally { undoingRef.current = false }`. The flag is true only for the exact span of the store call — zero ticks of stale window.
- **Test.** No unit test added: testing this would require `@testing-library/react` (a new dev dep) to render the hook and simulate the timing race. The fix is structural — there's nothing async between `undo()` returning and the flag clear, so the race can't exist. Lesson logged here is the test of record.
- **Lesson.** **A `setTimeout(..., 50)` placed "to let things settle" is almost always papering over a misunderstanding of the underlying API's timing.** If the API is synchronous (Zustand subscribers, React render passes within `act()`, etc.), the right fix is a `try/finally` that clears state on the same tick. If the API is async, the right fix is to await the actual signal of completion, not a wall-clock guess. Wall-clock guesses introduce races that are nearly impossible to reproduce in tests but show up as "occasionally lost edits" in user reports.

### Bug — No React error boundary; any render error crashes the whole app to a white screen
- **Root cause.** `App.tsx` wrapped its routes directly: `<Routes>...</Routes>`. React doesn't have a built-in error catch for render errors; the default behavior is to unmount the entire tree. A throw inside any studio component crashed the user to a white screen with no recovery UI; they had to force-quit imagii.
- **Fix.** New `src/renderer/src/components/ErrorBoundary.tsx` — class component, dependency-free, inline-styled (doesn't depend on Tailwind layout context in case the error came from layout itself). Catches via `getDerivedStateFromError`, logs to console with component stack, renders a recovery UI with the error message + collapsible component stack + a "Reload to Home" button that resets routing without losing autosave state. Wrapped around `<Routes>` in `App.tsx`.
- **Test.** Same situation — testing error boundaries needs RTL. Structurally guaranteed by React's error boundary contract.
- **Lesson.** **Every renderer app needs at least one error boundary at the top of the route tree.** Without one, every render error is a force-quit. The fix is small (~80 lines) and the failure mode it prevents is "user loses their work because we forgot." Treat it as table stakes alongside autosave.

---

## 2026-05-10 — Bug audit round 4 (paths + recording temp leak)

### Bug — Path traversal in `imagii-file://` protocol handler
- **Root cause.** `src/main/protocol.ts` registered a custom URL scheme to serve user files to the renderer (video/audio/image preview). The handler decoded the URL, called `pathToFileURL(decoded)`, then `net.fetch`. Zero validation. A malicious `.imagii.json` carrying `videoStudio.sourcePath: "../../../Users/victim/secret"` (or an absolute path to a sensitive file) would slip through: the project validator only checked `isOptionalString`, the renderer dutifully built an `imagii-file://` URL via `pathToImagiiFileUrl`, the protocol handler fetched it. Arbitrary file read on import.
- **Surface.** A user opening a shared `.imagii.json` (the user-facing import flow) is the attack vector. Renderer is trusted; the trust line is broken by treating the project file as data not code.
- **Fix.** New `src/shared/pathSafety.ts` with `isSafeAbsolutePath()` + `assertSafeAbsolutePath()`. Rejects: relative paths, unresolved `..` segments, Windows reserved device basenames (CON/PRN/AUX/NUL/COM1-9/LPT1-9). Wired into TWO sites for defense in depth:
  1. `projectValidation.ts` — new `isOptionalSafePath` predicate; rejects malicious paths at *load* time so they never reach the renderer.
  2. `protocol.ts` — `if (!isSafeAbsolutePath(decoded)) return 403` so even a path that somehow bypasses project validation still can't be fetched.
- **Test.** `src/shared/pathSafety.test.ts` (8 cases — accepted paths, rejected paths, the `foo..bar` non-false-positive, reserved-name case-insensitive, non-string input). `src/shared/projectValidation.test.ts` adds 5 integration cases (sourcePath traversal, srtPath traversal, relative audioStudio path, Windows reserved name, null srtPath back-compat).
- **Lesson.** **Anywhere a user-provided path is read, validate it the same way you'd validate untrusted SQL.** "It's just a string field" is how arbitrary-file-read bugs ship. Two-layer defense — project-file validator rejects, protocol handler also rejects — means a regression in one layer doesn't expose the other. The `isOptionalString` check is necessary but insufficient for any field that ultimately gets passed to a file API.

### Bug — `convertWebmToMp4` leaked 100MB+ WebM temp files on conversion failure
- **Root cause.** Recording flow in `src/main/ipc/recording.ts`. The `unlink(tempPath)` call sat AFTER `await convertWebmToMp4(tempPath, outputPath)`. If ffmpeg exited non-zero (any conversion error — bad codec, disk full, permissions, killed process), `convertWebmToMp4` threw and the `unlink` never ran. A typical 5-minute recording is 100–250 MB; multiple failed conversions = significant disk waste accumulating in `%APPDATA%/imagii/recordings/`.
- **Fix.** Same shape as the prior `runTranscribe` / `runConcat` fixes: wrap the post-dialog conversion/copy block in `try/finally`. The `unlink(tempPath)` lives in the finally; runs on every exit path.
- **Test.** Structural guarantee — try/finally enforces the invariant. Integration test would need a way to make ffmpeg fail predictably.
- **Lesson.** **This is the same pattern (success-path-only cleanup) that bit us in `runTranscribe` and `runConcat`.** Once is a coincidence; twice is a pattern; three times is a code-review checklist item. Going forward: ANY function that writes a temp file and then runs a subprocess MUST wrap the subprocess in `try/finally` with cleanup. Grep `await mkdir` + nearby `spawn` / `await writeFile` + nearby `spawn` should be flagged in review.

---

## 2026-05-09 — Regression audit round

### Bug — `installWhisperModel` could clobber its own concurrency-tracking pointer
- **Root cause.** Two callers entering `installWhisperModel()` in rapid succession could both pass the implicit "is null?" expectation: there are 3 `await` points before `activeInstall = me` is reached (`stat`, `mkdir`, `unlink`). Caller A pauses on `await stat`, caller B enters and also pauses on `await stat`, caller A resumes and sets `activeInstall = me1`, caller B resumes and overwrites with `activeInstall = me2`. From that point both callers' downloads write to the same `.partial` path, racing each other; only `me2` is reachable from the cancel button.
- **Surface.** UI gates rapid clicks via `disabled={installing}`, but the IPC handler is reachable from the dev console / multi-window scenarios / state desync. Defense-in-depth.
- **Fix.** Added a synchronous `installInProgress` boolean flag, claimed at function entry BEFORE any `await`. Released in a `finally`. Two rapid calls: the first claims, the second sees `installInProgress === true` and returns `{ok: false, reason: 'install already in progress'}` immediately. Refactored the body into a private `runInstall()` to keep the guard tidy.
- **Test.** `src/main/sidecars/whisperManager.test.ts` `installWhisperModel — concurrency guard` (2 cases). Added `__whisperInstallTesting__` export of `setInstallInProgressForTest` + `isInstallInProgress` so the gate is testable without mocking Electron's `net` module.
- **Lesson.** **A "claim" flag must be set synchronously, before any `await`.** JavaScript's single-threaded event loop guarantees a synchronous block runs atomically — that's the only window where you can safely claim shared state without races. If the claim happens after an `await`, two callers can pass through the same gate. The pattern: read-flag → set-flag → await...; never read-flag → await... → set-flag.

  **Companion check applied.** `analyzeClipHook` uses the same `activeHookProcess` pattern but has NO async pauses between function entry and the synchronous Promise constructor where the kill+spawn happens — so it's race-free without a separate flag. Different semantics anyway (latest wins for hook analysis; first wins for installs).

---

## 2026-05-08 — Tech-debt + bug round 2

### Bug — `runTranscribe` leaked a ~141 MB WAV on Whisper failure
- **Root cause.** `extractAudioFromVideo` returned `{wavPath, cleanup()}`. The success path called `cleanup()`, but if `whisper.exe` exited non-zero, the `await new Promise(...)` rejected and the function returned without ever touching `cleanup`. The WAV stayed in `%TEMP%/imagii-audio/` until the user rebooted.
- **Fix.** Wrapped the spawn-and-parse block in `try/finally`; `cleanup()` runs on every exit path.
- **Test.** `src/main/sidecars/whisperManager.test.ts` doesn't directly exercise this (would need an integration test with whisper sidecar), but the cleanup invariant is enforced by the try/finally structure. Phase 12 / commit `7f4c260`.
- **Lesson.** **`try/finally` is non-negotiable for any function that creates a temp resource and runs a subprocess.** "Success path cleanup" is the bug pattern: write the cleanup once and let `finally` handle every code path.

### Bug — `runConcat` leaked per-segment temp files on segment-encode failure
- **Root cause.** Same shape as above. The cleanup loop ran only after a successful concat; a segment-encode failure left dozens of partial mp4s behind.
- **Fix.** Same `try/finally` pattern. Also pushed segment paths to the cleanup list *before* spawning the encoder (rather than after success), so partially-written files are still tracked for cleanup.
- **Test.** Indirect — covered by the same try/finally structural guarantee.
- **Lesson.** **Track resources for cleanup at allocation time, not at success time.** If a step fails halfway through, the partial output still needs cleaning up.

### Bug — `CaptionsPanel` showed stale captions from the prior video after loading a new source
- **Root cause.** `srtPath` had been promoted to videoStore (good — clears on `loadSource`), but the panel's local `segments` and `progress` state weren't tied to source changes. Loading a new video left the segments list visible from the previous transcription.
- **Fix.** Added `useEffect(() => { setSegments(null); setProgress(null) }, [source?.filePath])`.
- **Test.** Component-level; not directly tested. The pattern is captured by reading the diff in commit `e111001`.
- **Lesson.** **When you promote one piece of state into a shared store but leave related local state, you get an inconsistency bug.** If state X resets on event Y, all state derived from X's lifecycle must reset on Y too. Audit the surrounding component for sibling state when promoting.

### Bug — `installWhisperModel` could `resolve()` twice
- **Root cause.** Three event sources (`response.error`, `request.error`, `request.abort`) could each fire `resolve()`. A network failure mid-stream could trigger both `response.on('error')` and the outer `request.on('error')`, doubling cleanup of the partial file and toast-spam the user.
- **Fix.** Added `let settled = false` and a single `settle()` wrapper. Every code path goes through it; second calls are no-ops.
- **Test.** Functional structure, not directly tested (would need network fault injection).
- **Lesson.** **When wrapping an event-driven API in a Promise, always add a single-resolve guard.** Multiple event sources is the rule, not the exception. The `settled` flag pattern is the canonical fix; don't omit it.

### Bug — Path-traversal in `captions:copySrtTo`
- **Root cause.** The IPC handler accepted any `srcPath` and ran `fs.copyFile(srcPath, destPath)`. Even though the only current caller passes our own `runTranscribe` output, defense-in-depth was missing.
- **Fix.** Restricted `srcPath` via `path.relative(captionsOutputDir(), srcPath)`. If the relative path starts with `..` or is absolute, reject with "outside the captions directory".
- **Test.** `src/main/ipc/captions.ts` has runtime check. Pure-function test would belong in a future `pathSafety.test.ts`.
- **Lesson.** **Every IPC handler that takes a path must constrain that path to the directory it's allowed to operate on.** `path.relative` + `isAbsolute` check is the right shape; string-prefix matching breaks on symlinks and `..\\` sequences.

### Bug — Chat-log keystroke lag in HighlightPanel
- **Root cause.** `useMemo` recomputed `parseChatLog + scoreHighlights` on every keystroke. With a pasted 50KB+ chat log, that's user-perceivable lag on a fast typist.
- **Fix.** Debounced the chat value used by the scoring memo by 300ms. Textarea remains responsive; expensive recomputation lags one tick behind.
- **Test.** Not directly tested (timing-sensitive). The debounce constant is the documented contract.
- **Lesson.** **`useMemo` does not skip work when its inputs change rapidly — it just memoizes.** If the inputs include a fast-changing string from a textarea, debounce the memo input or move the work into a `useEffect` with cleanup.

---

## 2026-05-07 — Phase 2 verified bug fix round

### Bug — Double-loudnorm with secondary track `matchLoudness`
- **Root cause.** When `chain.loudnorm: true` AND `secondary.matchLoudness: true`, `process.ts` was concatenating `loudnorm=I=…:print_format=summary` (already in `finalChain.filterPass2` from the two-pass measurement) with another `loudnorm=I=${target}…`. Two loudnorms in series produced the wrong measurements before the mix.
- **Fix.** Added `chainEndsWithLoudnorm()` helper in `chain.ts`. `process.ts` now skips the appended loudnorm when the chain already ends in one.
- **Test.** `src/main/audio/chain.test.ts` `chainEndsWithLoudnorm` — true/false paths. `buildChain` test confirms exactly one `loudnorm=` per filter graph.
- **Lesson.** **When composing filter chains from multiple sources, write a "string ends with a particular stage" predicate and gate concatenations on it.** Every filter chain has the property "if it already does X, don't do X again."

### Bug — `project:load` parsed JSON without try/catch
- **Root cause.** `JSON.parse(raw) as ImagiiProject` is not safe — a corrupted file crashes the IPC and the renderer sees an unhandled rejection.
- **Fix.** Replaced with `validateProjectJsonString(raw)` (a helper that already existed but was unused on this path). Returns a discriminated union; the renderer walks the cases.
- **Test.** `src/shared/projectValidation.test.ts` — empty file, truncated JSON, garbage all return `{ok: false}`.
- **Lesson.** **Two helpers that solve the same problem in different code paths is a smell.** Audit for unused helpers before writing new ones; the answer is often already there. (`validateProjectJsonString` had been written for autosave but never wired into `project:load`.)

### Bug — `addClipFromRange` accepted reversed ranges
- **Root cause.** The auto-highlight finder and chat-spike panel both call `addClipFromRange(name, startSec, endSec)`. Neither validated `startSec < endSec`, so a sloppy candidate produced a clip with negative duration that broke export math downstream.
- **Fix.** Early-return on `endSec <= startSec` or non-finite values. Clamp valid ranges to `[0, source.duration]`.
- **Test.** `src/renderer/src/modules/video-studio/store/videoStore.test.ts` — 6 cases including reversed, equal, NaN, Infinity, overrun.
- **Lesson.** **State-mutation actions in stores are public APIs.** Validate as if any caller might be wrong, not just as if the current caller is correct. Silent reject + log is fine for "could be wrong but caller will continue" cases.

### Bug — Whisper SRT timestamp parser used variable-length fractional seconds incorrectly
- **Root cause.** `Number(m[4]) / 1000` assumed exactly 3 fractional digits. Whisper occasionally emits 1-, 2-, or 4+ digit fractions; `Number('5') / 1000 = 0.005` instead of `0.5`. Caption timestamps were silently 100× too small for 1-digit fractions.
- **Fix.** Replaced with `parseFloat('0.' + frac)`. Works for any digit count.
- **Test.** `src/main/sidecars/whisperManager.test.ts` `tsToSeconds` — 1, 2, 3, 4+ digit fractional cases.
- **Lesson.** **When parsing a timestamp / size / version field, never assume a fixed digit count.** The trick `parseFloat('0.' + frac)` works for any length and is more honest than the divide-by-power-of-10 form.

### Bug — `AutosaveRestore` held the suppress flag for 1.5s on failed restore
- **Root cause.** Successful restore needed a 1.5s window for stores to flush. The `setTimeout(release, 1500)` ran in `finally`, so a *failed* restore — where there's no flush to wait for — also delayed releasing autosave. Users hitting a corrupted autosave got a 1.5s autosave-locked window for no reason.
- **Fix.** `if (restored) setTimeout(release, 1500); else release()`.
- **Test.** Component-level; not directly tested.
- **Lesson.** **`finally` runs on every path. Sometimes that's exactly wrong.** Use a `succeeded` boolean and branch in `finally` if the cleanup behavior differs by outcome.

---

## How to add an entry to this doc

When you find a bug, add a new entry at the top under today's date. Use the standard 5-field shape: bug / root cause / fix / test / lesson.

The lesson is the most important part. It's the abstract pattern that future code reviewers should be able to recognize. If you can't articulate a generalizable lesson, the entry is incomplete.

Cross-reference each entry with the commit that fixed it. Future bisects will thank you.
