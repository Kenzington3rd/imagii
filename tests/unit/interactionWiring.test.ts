import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { RENDERER_ROOT, ROUTE_ENTRY, collectRouteSources } from './routeSources'

/**
 * Round 23 (T-13, T-14, T-15, T-17, T-18, T-19, T-20): the unit layer runs in
 * node with no DOM, so a mounted React component cannot be rendered here.
 * What CAN be pinned without a DOM is that each control is reachable at all —
 * which is precisely the class of defect the round-22 sweep found: four
 * PresetPanel controls and two HotkeyOverlay interactions were shipped, coded,
 * and unreachable because nothing rendered them.
 *
 * The behavior of each control is unit-tested next to it (see
 * useUndoRedoHotkeys.test.ts, HotkeyOverlay.test.ts, RecentFilesMenu.test.ts,
 * AudioStudio.test.ts, postingDiary.test.ts); the end-state clicks land with
 * the coverage fleet, noted per element below.
 */
const read = (rel: string): string => readFileSync(path.join(RENDERER_ROOT, rel), 'utf8')

const reachableFrom = (route: string): string[] =>
  collectRouteSources(ROUTE_ENTRY[route] as string).map((f) => path.relative(RENDERER_ROOT, f))

describe('T-13 — the hotkey overlay is mounted app-wide', () => {
  // E2E: T-21 (shared chrome) drives `?` open, Esc and the close button shut.
  const app = read('App.tsx')

  it('App.tsx imports and renders it', () => {
    expect(app).toMatch(/import \{ HotkeyOverlay \} from '\.\/components\/HotkeyOverlay'/)
    expect(app).toMatch(/<HotkeyOverlay \/>/)
  })

  it('renders it outside <Routes> so one instance serves every route', () => {
    const closingRoutes = app.indexOf('</Routes>')
    const mount = app.indexOf('<HotkeyOverlay />')
    expect(closingRoutes).toBeGreaterThan(0)
    expect(mount).toBeGreaterThan(closingRoutes)
  })

  it('keeps a close control besides the Escape key', () => {
    const overlay = read('components/HotkeyOverlay.tsx')
    // T-92: the dismiss control says "Close" (not "Esc"); the Esc hint is the
    // footer line, and a copy of it on the button is the label that varied.
    expect(overlay).toMatch(/>\s*Close\s*<\/button>/)
    expect(overlay).toMatch(/Press Esc or \? to close/)
    expect(overlay).toMatch(/onClick=\{\(\) => setOpen\(false\)\}/)
  })
})

describe('T-31 — the toast surface is mounted app-wide', () => {
  // E2E: T-21 (shared chrome) reads a Home toast and a studio toast, and
  // counts the toast containers on the page.
  const app = read('App.tsx')

  it('App.tsx imports and renders it', () => {
    expect(app).toMatch(/import \{ AppToaster \} from '\.\/components\/AppToaster'/)
    expect(app).toMatch(/<AppToaster \/>/)
  })

  it('renders it outside <Routes> so one instance serves every route', () => {
    const closingRoutes = app.indexOf('</Routes>')
    const mount = app.indexOf('<AppToaster />')
    expect(closingRoutes).toBeGreaterThan(0)
    expect(mount).toBeGreaterThan(closingRoutes)
  })

  it('leaves no per-studio copy — two Toasters draw every toast twice', () => {
    for (const rel of [
      'modules/video-studio/VideoStudio.tsx',
      'modules/audio-studio/AudioStudio.tsx',
      'modules/image-studio/ImageStudio.tsx',
      'modules/record-studio/RecordStudio.tsx',
      'modules/references/ReferencesStudio.tsx'
    ]) {
      expect(read(rel), rel).not.toMatch(/AppToaster/)
    }
  })
})

describe('T-14 — the cleanup preset panel is reachable', () => {
  // E2E: T-24 (Audio Studio full surface) saves, applies, and deletes a preset.
  it('Audio Studio renders PresetPanel', () => {
    const studio = read('modules/audio-studio/AudioStudio.tsx')
    expect(studio).toMatch(/import \{ PresetPanel \} from '\.\/PresetPanel'/)
    expect(studio).toMatch(/<PresetPanel \/>/)
  })

  it('the panel is in the /audio route tree', () => {
    expect(reachableFrom('/audio')).toContain(path.join('modules', 'audio-studio', 'PresetPanel.tsx'))
  })

  it('its four controls still reach the main-process CRUD', () => {
    const panel = read('modules/audio-studio/PresetPanel.tsx')
    expect(panel).toMatch(/window\.api\.audio\.listPresets\(\)/)
    expect(panel).toMatch(/window\.api\.audio\.savePreset\(/)
    expect(panel).toMatch(/window\.api\.audio\.deletePreset\(/)
    // T-90: Apply patches the preset's CLEANUP settings, never the raw chain.
    expect(panel).toMatch(/patchChain\(presetPatch\(p\)\)/)
    expect(panel).not.toMatch(/patchChain\(p\.chain\)/)
    // Delete stays behind a confirm (the ledger's native-dialog inventory).
    expect(panel).toMatch(/confirm\(`Delete preset/)
  })

  it('follows the panel conventions rather than a hand-rolled header', () => {
    const panel = read('modules/audio-studio/PresetPanel.tsx')
    expect(panel).toMatch(/<PanelHeader icon="gear">/)
    expect(panel).not.toMatch(/<h3/)
    expect(panel).toMatch(/className="card /)
  })
})

describe('T-15 — Video Studio can undo', () => {
  // E2E: T-22 (Video core) makes a change, undoes, redoes.
  const studio = read('modules/video-studio/VideoStudio.tsx')

  it('has header Undo and Redo buttons bound to the store', () => {
    expect(studio).toMatch(/const undo = useVideoStore\(\(s\) => s\.undo\)/)
    expect(studio).toMatch(/const redo = useVideoStore\(\(s\) => s\.redo\)/)
    expect(studio).toMatch(/disabled=\{!canUndo\}\s*\n\s*onClick=\{undo\}/)
    expect(studio).toMatch(/disabled=\{!canRedo\}\s*\n\s*onClick=\{redo\}/)
    expect(studio).toMatch(/<Icon name="undo" size=\{15\} \/> Undo/)
    expect(studio).toMatch(/<Icon name="redo" size=\{15\} \/> Redo/)
  })

  it('binds the keyboard through the shared hook', () => {
    expect(studio).toMatch(/useUndoRedoHotkeys\(undo, redo\)/)
  })

  // T-58 made it four: References grew a history, and joined the binding
  // rather than growing a copy of it.
  it('all four studios share one binding — no second copy of the branch', () => {
    for (const rel of [
      'modules/video-studio/VideoStudio.tsx',
      'modules/audio-studio/AudioStudio.tsx',
      'modules/image-studio/ImageStudio.tsx',
      'modules/references/ReferencesStudio.tsx'
    ]) {
      expect(read(rel), rel).toMatch(/useUndoRedoHotkeys\(undo, redo\)/)
      // The old hand-rolled branch must be gone from each of them.
      expect(read(rel), rel).not.toMatch(/e\.key === 'z'/)
    }
  })
})

describe('T-17 — the restructured rows keep their behavior', () => {
  // Structure is pinned repo-wide by interactiveNesting.test.ts; these pin
  // that the restructure did not drop a control. E2E: T-22.
  it('ClipList still selects on the row and renames in place', () => {
    const list = read('modules/video-studio/ClipList.tsx')
    expect(list).toMatch(/onClick=\{\(\) => selectClip\(clip\.id\)\}/)
    expect(list).toMatch(/onChange=\{\(e\) => renameClip\(clip\.id, e\.target\.value\)\}/)
    // Both controls carry their own accessible name now that neither wraps
    // the other.
    expect(list).toMatch(/aria-label=\{`Rename clip \$\{clip\.name\}`\}/)
    expect(list).toMatch(/aria-label=\{`Select clip \$\{clip\.name\}`\}/)
    // The stopPropagation existed only to stop the ancestor button; with the
    // nesting gone it must not linger as cargo.
    expect(list).not.toMatch(/onClick=\{\(e\) => e\.stopPropagation\(\)\}/)
  })

  it('TextOverlayEditor still removes an overlay', () => {
    const editor = read('modules/video-studio/TextOverlayEditor.tsx')
    expect(editor).toMatch(/onClick=\{\(\) => removeTextOverlay\(clip\.id, overlay\.id\)\}/)
    expect(editor).toMatch(/aria-label="Remove overlay"/)
    expect(editor).toMatch(/aria-label="Overlay start second"/)
    expect(editor).toMatch(/aria-label="Overlay end second"/)
  })

  it('PropertiesPanel still applies its rotation presets', () => {
    const panel = read('modules/image-studio/PropertiesPanel.tsx')
    expect(panel).toMatch(/onClick=\{\(\) => setRotation\(layer\.id, r\)\}/)
  })
})

describe('T-18 — the recent-files popover has three dismissal paths', () => {
  // E2E: T-21 (shared chrome) drives Escape and click-outside.
  const menu = read('components/RecentFilesMenu.tsx')

  it('keeps mouse-leave', () => {
    expect(menu).toMatch(/onMouseLeave=\{\(\) => setOpen\(false\)\}/)
  })

  it('adds Escape and click-outside', () => {
    expect(menu).toMatch(/window\.addEventListener\('keydown', onKey\)/)
    expect(menu).toMatch(/document\.addEventListener\('mousedown', onPointerDown\)/)
    expect(menu).toMatch(/window\.removeEventListener\('keydown', onKey\)/)
    expect(menu).toMatch(/document\.removeEventListener\('mousedown', onPointerDown\)/)
  })

  it('measures "outside" against the wrapper, toggle button included', () => {
    // Otherwise mousedown closes the menu and the toggle's click reopens it.
    expect(menu).toMatch(/ref=\{wrapperRef\}/)
    expect(menu).toMatch(/wrapper\.contains\(e\.target as Node\)/)
  })
})

describe('T-19 — Audio Studio Close asks first', () => {
  // E2E: T-24 drives both dialog branches.
  it('the Close button goes through the confirm, not straight to clearSource', () => {
    const studio = read('modules/audio-studio/AudioStudio.tsx')
    expect(studio).toMatch(/onClick=\{handleClose\}/)
    expect(studio).not.toMatch(/onClick=\{clearSource\}/)
    expect(studio).toMatch(/if \(!confirmAudioClose\(chain, \(message\) => confirm\(message\)\)\) return/)
  })
})

describe('T-20 — the posting diary lives in the settings store', () => {
  // E2E: T-23 (Video pipelines/export surface) logs a post and reloads.
  const checklist = read('modules/video-studio/PostChecklist.tsx')

  it('reads and writes through window.api.settings', () => {
    expect(checklist).toMatch(/window\.api\.settings\.get<unknown>\('postingDiary'\)/)
    expect(checklist).toMatch(/window\.api\.settings\.set\('postingDiary', next\)/)
  })

  it('touches localStorage only to retire the legacy key', () => {
    expect(checklist).toMatch(/localStorage\.getItem\(DIARY_LEGACY_KEY\)/)
    expect(checklist).toMatch(/localStorage\.removeItem\(DIARY_LEGACY_KEY\)/)
    expect(checklist).not.toMatch(/localStorage\.setItem/)
  })

  it('routes the migration decision through the tested helper', () => {
    expect(checklist).toMatch(/migrateDiary\(\{ stored, legacyRaw \}\)/)
  })
})

describe('T-59 — a success toast reports what happened, not what was attempted', () => {
  // E2E: tests/e2e/record.spec.ts drives the crashed convert end to end
  // (friendly toast, no partial file); tests/e2e/video-pipelines.spec.ts
  // drives the highlight Add. Both facts below are one line of source each
  // and unreachable from a node test without a DOM, so they are pinned here.

  it('HighlightPanel gates its "Clip added" on the store not refusing (T-94: addScannedClip)', () => {
    const panel = read('modules/video-studio/HighlightPanel.tsx')
    expect(panel).toMatch(
      /const added = addScannedClip\(`Highlight \$\{index \+ 1\}`, h\.startSec, h\.endSec, peakSec\)/
    )
    expect(panel).toMatch(/if \(added === 'refused'\) \{/)
    // The refusal says so rather than passing for a success.
    const gate = panel.slice(panel.indexOf("if (added === 'refused')"), panel.indexOf('Clip added'))
    expect(gate).toMatch(/toast\.error\(/)
    expect(gate).toMatch(/return/)
  })

  it('ChatHighlightPanel still has the same gate (T-48, the shape this copies)', () => {
    const panel = read('modules/video-studio/ChatHighlightPanel.tsx')
    expect(panel).toMatch(/const added = addScannedClip\(/)
    expect(panel).toMatch(/if \(added === 'refused'\) \{/)
  })

  it('RecordStudio unwraps the IPC envelope instead of toasting err.message', () => {
    const studio = read('modules/record-studio/RecordStudio.tsx')
    expect(studio).toMatch(/import \{ ipcErrorMessage \} from '@shared\/ipcError'/)
    expect(studio).toMatch(/const error = ipcErrorMessage\(err, 'Save failed'\)/)
    expect(studio).toMatch(/toast\.error\(error, /)
    // The old line: Electron's "Error invoking remote method
    // 'recording:finalize': …" reached the toast in full.
    expect(studio).not.toMatch(/toast\.error\(err instanceof Error \? err\.message : 'Save failed'\)/)
  })
})

describe('T-94 — only the highlight scanners retire the whole-video clip', () => {
  // The store's unit tests prove WHAT addScannedClip does; this pins WHO calls
  // it. The distinction is the whole feature: a manual "+ Add clip" is the
  // user making a clip on purpose and must never delete one, and a scanner's
  // "+ Clip" that quietly went back to addClipFromRange would put the
  // three-hour VOD back into every export. E2E: video-pipelines.spec.ts.
  const scanners = [
    'modules/video-studio/HighlightPanel.tsx',
    'modules/video-studio/ChatHighlightPanel.tsx'
  ]

  it.each(scanners)('%s adds through addScannedClip, and says so when it retired a clip', (file) => {
    const panel = read(file)
    expect(panel).toMatch(/useVideoStore\(\(s\) => s\.addScannedClip\)/)
    expect(panel).not.toMatch(/addClipFromRange/)
    expect(panel).toMatch(/added === 'added-dropped-whole-video'/)
    expect(panel).toMatch(/toast\(WHOLE_VIDEO_DROPPED_MESSAGE/)
  })

  it('the manual paths do not: ClipList adds through addClip', () => {
    const list = read('modules/video-studio/ClipList.tsx')
    expect(list).toMatch(/useVideoStore\(\(s\) => s\.addClip\)/)
    expect(list).not.toMatch(/addScannedClip/)
  })

  it('the Export and Compile buttons say how many files and clips they will make', () => {
    expect(read('modules/video-studio/ExportPanel.tsx')).toMatch(
      /`Export \$\{countOf\(totalQueued, 'file'\)\}`/
    )
    expect(read('modules/video-studio/CompilationPanel.tsx')).toMatch(
      /`Compile \$\{countOf\(clips\.length, 'clip'\)\}`/
    )
  })
})

describe('T-57 — clearing an autosave has an error path', () => {
  // E2E: tests/e2e/home-chrome.spec.ts drives a failing autosave:clear and
  // reads the toast plus the banner that stays.
  const banner = read('components/AutosaveRestore.tsx')

  it('clearAutosave() catches a failed clear', () => {
    // T-92: renamed from discard() when both banners' buttons became "Clear".
    const discard = banner.slice(
      banner.indexOf('async function clearAutosave'),
      banner.indexOf('const ageText')
    )
    expect(discard).toMatch(/await window\.api\.autosave\.clear\(\)/)
    expect(discard).toMatch(/\} catch \(err\) \{/)
    expect(discard).toMatch(/toast\.error\(/)
    // Truthful state: the banner is only dismissed on the branch where the
    // file is actually gone.
    const dismissIndex = discard.indexOf('answered()')
    const catchIndex = discard.indexOf('} catch (err) {')
    expect(dismissIndex).toBeGreaterThan(-1)
    expect(dismissIndex).toBeLessThan(catchIndex)
  })

  it('both banner buttons that start the clear are disabled while it runs', () => {
    const corruptionBanner = banner.slice(
      banner.indexOf('imagii found an autosave from'),
      banner.indexOf('imagii autosaved your work')
    )
    expect(corruptionBanner).toMatch(/>\s*Clear\s*</)
    expect(corruptionBanner).toMatch(/disabled=\{busy\}/)
    // T-92: the healthy banner's button is "Clear" too (it was "Discard"), and
    // starts the same call, so it is held to the same disabled-while-busy rule.
    const healthyBanner = banner.slice(banner.indexOf('imagii autosaved your work'))
    expect(healthyBanner).toMatch(/onClick=\{\(\) => void clearAutosave\(\)\}\s*disabled=\{busy\}/)
    expect(healthyBanner).toMatch(/>\s*Clear\s*</)
    expect(healthyBanner).not.toMatch(/Discard/)
  })
})

describe('T-54 — the document background is a node the export can see', () => {
  // E2E: tests/e2e/image.spec.ts "the document background lands in the bytes…"
  // samples a background pixel out of a real exported PNG and JPG, and the
  // transparent corner of a real emote pack. The three facts below are the
  // ones a future edit could quietly undo, and none is reachable without a DOM.
  const canvas = read('modules/image-studio/Canvas.tsx')
  /** The document layer's opening tag through the first element inside it. */
  const documentLayer = canvas.slice(
    canvas.indexOf('<KonvaLayer>'),
    canvas.indexOf('{doc.layers.map(renderLayer)}')
  )
  const backgroundRect = documentLayer.slice(
    documentLayer.indexOf('<Rect'),
    documentLayer.indexOf('/>', documentLayer.indexOf('<Rect'))
  )

  it('draws doc.background as the first node of the document layer', () => {
    // `documentLayer` ends where the user's layers begin, so a background
    // found in it is drawn BEFORE them — one painted over the artwork is not
    // a background.
    expect(backgroundRect).toMatch(/name="background"/)
    expect(backgroundRect).toMatch(/fill=\{doc\.background\}/)
    expect(backgroundRect).toMatch(/width=\{doc\.width\}/)
    expect(backgroundRect).toMatch(/height=\{doc\.height\}/)
    // Not a click target: the empty-canvas click is what deselects, and it
    // only reaches the Stage while nothing is listening in front of it.
    expect(backgroundRect).toMatch(/listening=\{false\}/)
  })

  it('no longer leaves the background as a CSS style Konva cannot see', () => {
    expect(canvas).not.toMatch(/background: doc\.background/)
  })

  it('does not tag it chrome — that tag means "hide for the capture"', () => {
    expect(backgroundRect).not.toMatch(/chrome/)
    // The two layers that ARE chrome still carry the tag (T-53).
    expect(canvas).toMatch(/name="grid chrome"/)
    expect(canvas).toMatch(/name="overlay chrome"/)
  })
})

describe('T-46 — the variants dialog captures the document, not the screen', () => {
  // E2E: tests/e2e/image.spec.ts "variants: generate four tiles…" saves a
  // variant and reads 1280x720 off the bytes, and drives the reopen both ways.
  const variants = read('modules/image-studio/ThumbnailVariants.tsx')

  it('renders its base through the shared captureDocument', () => {
    expect(variants).toMatch(/import \{ captureDocument, type ExportStage \} from '\.\/ExportDialog'/)
    expect(variants).toMatch(/captureDocument\(stage, doc\.width, doc\.height, \{/)
  })

  it('keeps no raw stage.toDataURL of its own', () => {
    // The renderer's last raw stage capture was deleted in T-53; this one was
    // the other half of it, and either is a ready-made way back to T-45/T-53.
    expect(variants).not.toMatch(/stage\.toDataURL/)
  })

  it('ties the previews to the document they were rendered from', () => {
    expect(variants).toMatch(/previews !== null && previews\.doc === doc \? previews\.items : \[\]/)
    expect(variants).toMatch(/setPreviews\(\{ doc, items: out \}\)/)
  })

  it('offers Generate and Regenerate through the same handler', () => {
    // Which is why the E2E's "generating re-reads the canvas" proof covers
    // both buttons: Regenerate is Generate with a different label.
    expect(variants.match(/onClick=\{generate\}/g)).toHaveLength(2)
  })
})

describe('T-49 — the export panel carries no copy a user can never reach', () => {
  // E2E: tests/e2e/video-pipelines.spec.ts "refuses to start without an output
  // folder…" drives the refusal that IS reachable — the disabled button — and
  // watches the toast log stay clean. The deleted branch can only be pinned
  // here: a string no code path reaches is invisible to a DOM test, which is
  // exactly how it survived long enough to be documented as a defect.
  const panel = read('modules/video-studio/ExportPanel.tsx')

  it('has no "No presets selected on any clip" toast behind the disabled button', () => {
    expect(panel).not.toMatch(/No presets selected/)
  })

  it('still refuses at zero queued targets, by disabling Export', () => {
    // The reachable half of the same guard. If this line ever goes, the
    // deleted branch stops being dead and its removal becomes a bug.
    expect(panel).toMatch(/disabled=\{running \|\| totalQueued === 0\}/)
  })

  it('remembers the watermark corner with the handle, not instead of it', () => {
    // Each control writes its own half as it changes, so an export can never
    // leave one remembered and the other forgotten.
    expect(panel).toMatch(/settings\.set\('streamerHandle', e\.target\.value\.trim\(\)\)/)
    expect(panel).toMatch(/settings\.set\('watermarkPosition', position\)/)
  })

  it('T-113: a cleared handle is saved as blank, not skipped', () => {
    // The old write sat behind `if (watermark)`, which a blank field never
    // reached, so Clip Kit went on stamping the old handle.
    expect(panel).not.toMatch(/settings\.set\('streamerHandle', watermark/)
  })
})

describe('T-73 — one Escape closes one dialog, and it is the topmost', () => {
  // E2E: tests/e2e/home-chrome.spec.ts "Escape closes only the topmost dialog"
  // drives the ONE stack a user can build today — the `?` shortcuts overlay
  // raised over a tutorial coachmark — and its mutation proof is the
  // coachmark's own guard. Modal-over-Modal is not reachable in this app: no
  // dialog opens another, and every opener sits behind a scrim. That half of
  // the claim can only be pinned here, which is exactly how the T-49 dead
  // branch survived long enough to be documented.
  const modal = read('components/Modal.tsx')
  const tutorial = read('components/Tutorial.tsx')
  const trap = read('hooks/useFocusTrap.ts')

  it('Modal answers Escape only while it holds the topmost claim', () => {
    const handler = modal.slice(modal.indexOf("if (e.key !== 'Escape')"), modal.indexOf('onClose()'))
    expect(handler).toMatch(/if \(!isTopmost\(\)\) return/)
  })

  it('the coachmark consults the same claim before acting on any key', () => {
    const handler = tutorial.slice(
      tutorial.indexOf('function onKey'),
      tutorial.indexOf('const intent =')
    )
    expect(handler).toMatch(/if \(!isTopmost\(\)\) return/)
  })

  it('both take that claim from the one shared trap', () => {
    for (const [label, source] of [
      ['Modal.tsx', modal],
      ['Tutorial.tsx', tutorial]
    ] as const) {
      expect(source, label).toMatch(/import \{ useFocusTrap \} from '\.\.\/hooks\/useFocusTrap'/)
      expect(source, label).toMatch(/useFocusTrap\(/)
    }
  })

  it('leaves no second copy of the trap behind (T-64, the T-15 precedent)', () => {
    // One binding, one implementation. A component that re-grows its own
    // focusable query has stopped sharing the claim with it.
    for (const [label, source] of [
      ['Modal.tsx', modal],
      ['Tutorial.tsx', tutorial]
    ] as const) {
      expect(source, label).not.toMatch(/FOCUSABLE|querySelectorAll/)
    }
    expect(trap).toMatch(/FOCUSABLE_SELECTOR/)
  })

  it('keeps the topmost dialog topmost on screen', () => {
    // The claim decides who answers Escape; the z-order has to agree, or the
    // dialog that owns the keyboard is the one buried under the other's scrim.
    const modalZ = /z-\[(\d+)\]/.exec(modal)
    const tutorialZ = /z-\[(\d+)\]/.exec(tutorial)
    expect(modalZ?.[1]).toBeDefined()
    expect(tutorialZ?.[1]).toBeDefined()
    expect(Number(modalZ?.[1])).toBeGreaterThan(Number(tutorialZ?.[1]))
  })
})

/**
 * T-28 — `prompt` is not a thing in Electron, and never becomes one.
 *
 * MoodBoardPanel.onRename and ReferencePanel.ensureCollection both asked for
 * a name with `window.prompt`. Electron does not implement it: the renderer
 * throws "prompt() is and will not be supported.", no dialog appears, and the
 * control is dead while looking perfectly healthy. That is invisible to a
 * types check, invisible to a review that reads the line as ordinary DOM, and
 * — because the failure is a throw inside a click handler — invisible to
 * anything but a test that watches for it.
 *
 * So the rule is enforced on the whole tree rather than on the two files that
 * happened to break: the app asks for a name with `<NameDialog>`.
 * E2E: tests/e2e/references.spec.ts drives both flows to disk.
 */
describe('T-28 — nothing in src/ calls the DOM prompt', () => {
  const SRC_ROOT = path.resolve(__dirname, '../../src')

  /**
   * Every call in `code` whose callee is `prompt` or `<something>.prompt`.
   *
   * Parsed rather than grepped, for the reason interactiveNesting gives: a
   * regex over source text answers a question about characters, not about
   * code. The first draft of this check flagged its own doc comment, and
   * would have flagged a string in an error message just as happily — a
   * scanner nobody can write prose around gets weakened until it passes.
   */
  function promptCalls(code: string, file = 'x.tsx'): string[] {
    const source = ts.createSourceFile(file, code, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX)
    const found: string[] = []
    function walk(node: ts.Node): void {
      if (ts.isCallExpression(node)) {
        const callee = node.expression
        const name = ts.isPropertyAccessExpression(callee)
          ? callee.name.text
          : ts.isIdentifier(callee)
            ? callee.text
            : null
        if (name === 'prompt') found.push(callee.getText(source))
      }
      ts.forEachChild(node, walk)
    }
    walk(source)
    return found
  }

  function sources(dir: string, out: string[] = []): string[] {
    for (const entry of readdirSync(dir)) {
      const full = path.join(dir, entry)
      if (statSync(full).isDirectory()) sources(full, out)
      else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) out.push(full)
    }
    return out
  }

  const files = sources(SRC_ROOT)

  it('finds sources to check', () => {
    // Floor: a scanner that silently matched nothing would look identical to
    // a clean tree (the interactiveNesting lesson).
    expect(files.length).toBeGreaterThan(100)
  })

  it('has no call left anywhere', () => {
    const offenders = files
      .filter((f) => promptCalls(readFileSync(f, 'utf8'), f).length > 0)
      .map((f) => path.relative(SRC_ROOT, f))
    expect(offenders).toEqual([])
  })

  it('discriminates: it catches both spellings of the call it removed', () => {
    // The exact two lines that were in the tree, plus the bare form.
    expect(promptCalls("const next = prompt('Rename mood board', collection.name)")).toEqual([
      'prompt'
    ])
    expect(promptCalls("const name = window.prompt('Name your first mood board:')")).toEqual([
      'window.prompt'
    ])
    expect(promptCalls('function f() { return globalThis.prompt() }')).toEqual([
      'globalThis.prompt'
    ])
  })

  it('does not fire on names that merely end in "prompt", or on prose', () => {
    // A future AI-art panel with a `setPrompt(value)` call must not fail the
    // build; the rule is about the DOM function, not about the word.
    expect(promptCalls('setPrompt(value)')).toEqual([])
    expect(promptCalls('const userPrompt = promptText')).toEqual([])
    expect(promptCalls("throw new Error('prompt() is not supported') // prompt(x)")).toEqual([])
  })

  it('names NameDialog as the replacement, and both flows use it', () => {
    expect(read('components/NameDialog.tsx')).toMatch(/<Modal/)
    for (const rel of [
      'modules/references/MoodBoardPanel.tsx',
      'modules/references/ReferencePanel.tsx'
    ]) {
      expect(read(rel), rel).toMatch(/<NameDialog/)
    }
  })
})

describe('T-88 — Record: Refresh sources re-checks what its hints send people to it for', () => {
  // E2E: tests/e2e/record.spec.ts — "Refresh sources re-scans the microphone and
  // camera" counts the scan's calls through the click; "a microphone and NO
  // camera" and "with a camera attached" prove the lists are independent; the
  // saving-card and sentinel tests drive the post-Stop copy. These pins are the
  // shape underneath them: the button is wired to the function that does both
  // jobs, and the combined probe that blanked a list is not coming back.
  const studio = read('modules/record-studio/RecordStudio.tsx')
  const code = studio.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')

  it('the button runs refreshAll, and refreshAll runs BOTH the source list and the device scan', () => {
    expect(code).toMatch(/onClick=\{refreshAll\}/)
    const body = /function refreshAll\(\): void \{([\s\S]*?)\n  \}/.exec(code)?.[1] ?? ''
    expect(body).toMatch(/chooseSource\(\)/)
    expect(body).toMatch(/refreshDevices\(\)/)
  })

  it('scans through scanDevices (one probe per kind) and never asks for audio and video in one call', () => {
    expect(code).toMatch(/scanDevices\(navigator\.mediaDevices\)/)
    expect(code).not.toMatch(/audio:\s*true,\s*video:\s*true/)
  })

  it('both hints come from noDeviceHint, and the old "after granting permission" hint is gone', () => {
    expect(code).toMatch(/noDeviceHint\('microphone'\)/)
    expect(code).toMatch(/noDeviceHint\('camera'\)/)
    expect(code).not.toMatch(/after granting permission/)
  })

  it('the save card is the saveCard() copy, and Discard is gated on it', () => {
    expect(code).toMatch(/const save = saveCard\(convertToMp4, discarding\)/)
    expect(code).toMatch(/disabled=\{!save\.canDiscard\}/)
    expect(code).not.toMatch(/converting and writing to disk/)
  })

  it('a rejected discard goes through the one failure helper, and a sentinel rejection is a discard', () => {
    expect(code).toMatch(/\.cancelSave\(\)[\s\S]*?\.catch\(\(err\) => \{[\s\S]*?reportFailure\(err/)
    expect(code).toMatch(/if \(isCancelledError\(err\)\) \{/)
  })
})

describe('T-90 — the Fix Wizard shows what it applies, and Start over starts over', () => {
  // E2E: audio.spec.ts "Fix Wizard reconfigures Cleanup and Levels…". Unit:
  // fixWizard.test.ts runs all 54 answer combinations through the pure halves.
  const wizard = read('modules/audio-studio/FixWizard.tsx')

  it('builds the patch ONCE and renders the list from it', () => {
    expect(wizard.match(/fixPatch\(/g)).toHaveLength(1)
    expect(wizard).toMatch(/fixSummary\(patch\)/)
  })

  it('applies that same object — no second derivation from the answers', () => {
    expect(wizard).toMatch(/patchChain\(patch\)/)
    // The component never reads an answer to decide what a setting is: that is
    // what let the list and the apply step disagree.
    expect(wizard).not.toMatch(/answers\.(backgroundNoise|primaryUse)/)
  })

  it('Start over restarts the wizard; Close is what closes it', () => {
    expect(wizard).toMatch(/onClick=\{restart\}\s*>\s*Start over/)
    expect(wizard.match(/onClick=\{close\}/g)?.length).toBeGreaterThanOrEqual(1)
    // restart() must not close: onClose is called from close() only.
    const restartFn = wizard.slice(wizard.indexOf('function restart'), wizard.indexOf('function close'))
    expect(restartFn).not.toMatch(/onClose/)
  })

  it('speaks as imagii, not as "I"', () => {
    expect(wizard).not.toMatch(/\bI'll\b/)
    expect(wizard).toMatch(/imagii will set/)
  })
})

describe('T-90 — preset save and delete report failures', () => {
  const panel = read('modules/audio-studio/PresetPanel.tsx')

  it('both IPC calls sit inside a try with a reportFailure catch', () => {
    expect(panel).toMatch(/try \{\s*await window\.api\.audio\.savePreset\([^)]*\)\s*\} catch \(err\) \{\s*reportFailure\(err/)
    expect(panel).toMatch(/try \{\s*await window\.api\.audio\.deletePreset\([^)]*\)\s*\} catch \(err\) \{\s*reportFailure\(err/)
  })

  it('says exactly what a preset keeps', () => {
    expect(panel).toMatch(
      /Saves your cleanup settings — noise, levels, and voice treatments — so you can reuse\s+them\. Cuts and the second track stay with the session\./
    )
  })
})

describe('T-91 — Stream Graphics saves through main and toasts after the save', () => {
  // E2E: tests/e2e/image.spec.ts "export: …" and "variants: …" drive the real
  // dialogs both ways (saved / canceled). These pin the shape that makes the
  // lie impossible: no hidden <a download>, and no success toast above the await.
  const exportDialog = read('modules/image-studio/ExportDialog.tsx')
  const variants = read('modules/image-studio/ThumbnailVariants.tsx')

  it('neither dialog clicks a hidden download link any more', () => {
    for (const [rel, src] of [['ExportDialog', exportDialog], ['ThumbnailVariants', variants]]) {
      expect(src, rel).not.toMatch(/\.download\s*=/)
      expect(src, rel).not.toMatch(/createElement\('a'\)/)
      expect(src, rel).not.toMatch(/downloadDataUrl/)
    }
  })

  it('the Export button saves one file through image.save and the emote pack through ONE saveMany', () => {
    expect(exportDialog).toMatch(/window\.api\.image\.save\(/)
    expect(exportDialog.match(/window\.api\.image\.saveMany\(/g)).toHaveLength(1)
    // Three files, one dialog: the pack is built as a list, never saved in a loop.
    expect(exportDialog).not.toMatch(/for \(const size of EMOTE_PACK_SIZES\)[^}]*image\.save/)
  })

  it('a success toast only ever comes after a null (canceled) check on the save result', () => {
    for (const [rel, src] of [['ExportDialog', exportDialog], ['ThumbnailVariants', variants]]) {
      const successes = [...src.matchAll(/toast\.success\(/g)].map((m) => m.index ?? 0)
      for (const at of successes) {
        const before = src.slice(Math.max(0, at - 220), at)
        expect(before, `${rel}: toast.success at ${at}`).toMatch(/if \(saved === null\) return\s*(toast\.success\([^\n]*\)\s*return\s*if \(saved === null\) return\s*)?$|if \(saved === null\) return\s*$/)
      }
    }
  })

  it('Save all says what it saves: the three variants plus the original', () => {
    expect(variants).toMatch(/Save all \(\{items\.length - 1\} \+ original\)/)
    expect(variants).not.toMatch(/Saving \$\{items\.length\} variants/)
    expect(variants).toMatch(/Saved \$\{countOf\(saved\.count, 'thumbnail'\)\}/)
  })

  it('the capture hides hint nodes through the same switch as the editor chrome', () => {
    expect(exportDialog).toMatch(/stage\.find\(`\.\$\{HINT_NODE_NAME\}`\)/)
    const canvas = read('modules/image-studio/Canvas.tsx')
    expect(canvas.match(/name: layer\.hint \? HINT_NODE_NAME : undefined/g)).toHaveLength(1)
    expect(canvas).toMatch(/name=\{layer\.hint \? HINT_NODE_NAME : undefined\}/)
  })

  it('the Layers panel tags what will not export, from the shared rule', () => {
    const panel = read('modules/image-studio/LayerPanel.tsx')
    expect(panel).toMatch(/hintTag\(layer\)/)
  })
})

describe('T-115 — a load over work asks first', () => {
  // E2E: tests/e2e/continuity.spec.ts drives the question from Open project and
  // Clean audio. Restore and the recording hand-off are pinned here.
  it.each([
    ['routes/Home.tsx', "confirmReplaceWork(['video', 'audio', 'image'])"],
    ['components/AutosaveRestore.tsx', "confirmReplaceWork(['video', 'audio', 'image'])"],
    ['modules/record-studio/RecordStudio.tsx', "confirmReplaceWork(['video'])"],
    ['modules/video-studio/VideoStudio.tsx', "confirmReplaceWork(['audio'])"]
  ])('%s asks before loading', (file, call) => {
    expect(read(file)).toContain(`if (!(await ${call})) return`)
  })
})
