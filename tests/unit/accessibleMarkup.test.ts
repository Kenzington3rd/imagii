import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { jsxElements, where, type JsxSeen } from './jsxElements'
import { RENDERER_ROOT } from './routeSources'

/**
 * T-116: the markup rules the renderer-wide accessibility pass fixed, pinned so
 * the next panel cannot quietly break them.
 */
const elements = jsxElements()
const read = (rel: string): string => readFileSync(path.join(RENDERER_ROOT, rel), 'utf8')
const classOf = (e: JsxSeen): string => e.attrs.className ?? ''

describe('names', () => {
  const fields = elements.filter((e) => ['input', 'select', 'textarea'].includes(e.tag))
  const htmlFor = new Set(elements.map((e) => e.attrs.htmlFor).filter(Boolean))

  it('no <input>, <select> or <textarea> without a label or aria-label', () => {
    const unnamed = fields.filter(
      (e) =>
        !e.ancestors.includes('label') &&
        !e.attrs['aria-label'] &&
        !e.attrs['aria-labelledby'] &&
        !(e.attrs.id && htmlFor.has(e.attrs.id)) &&
        // DraftNumberInput forwards its caller's attributes (checked below).
        !e.attrs['...']
    )
    expect(unnamed.map(where)).toEqual([])
  })

  it('every DraftNumberInput is named by its caller', () => {
    const unnamed = elements.filter(
      (e) => e.tag === 'DraftNumberInput' && !e.ancestors.includes('label') && !e.attrs['aria-label']
    )
    expect(unnamed.map(where)).toEqual([])
  })

  it('a focusable <div> says what it is', () => {
    const silent = elements.filter(
      (e) => e.tag === 'div' && e.attrs.tabIndex === '{0}' && !(e.attrs.role && e.attrs['aria-label'])
    )
    expect(silent.map(where)).toEqual([])
  })
})

describe('state is not colour alone', () => {
  it('a button that changes colour when chosen says so to a screen reader', () => {
    const chosenByColour = elements.filter(
      (e) =>
        e.tag === 'button' &&
        /\?[\s\S]*(bg-accent|border-accent|ring-accent)/.test(classOf(e)) &&
        !e.attrs['aria-pressed'] &&
        !e.attrs['aria-current']
    )
    expect(chosenByColour.map(where)).toEqual([])
  })

  it('accent text is never drawn on an accent wash (it fails AA)', () => {
    const washed = elements.filter(
      (e) => /(^|[\s"'`])text-accent\b/.test(classOf(e)) && /(^|[\s"'`])bg-accent\/\d/.test(classOf(e))
    )
    expect(washed.map(where)).toEqual([])
  })
})

describe('progress bars', () => {
  it('no hand-drawn percent fill outside ProgressBar', () => {
    // Timeline draws the trim range (a position), SignalBar a score: neither is progress.
    const allowed = new Set(['components/ProgressBar.tsx', 'modules/video-studio/Timeline.tsx'])
    const hand = elements.filter(
      (e) =>
        /width:\s*`\$\{[^`]*%`/.test(e.attrs.style ?? '') &&
        !allowed.has(e.file) &&
        !e.ancestors.some((a) => a === 'Meter') &&
        !(e.file === 'modules/video-studio/HighlightPanel.tsx' && /backgroundColor: color/.test(e.attrs.style ?? ''))
    )
    expect(hand.map(where)).toEqual([])
  })

  it('role="progressbar" is declared in one place', () => {
    const declared = elements.filter((e) => e.attrs.role === '"progressbar"').map((e) => e.file)
    expect([...new Set(declared)]).toEqual(['components/ProgressBar.tsx'])
  })
})

describe('reachable by keyboard', () => {
  it('whatever appears on hover also appears on focus', () => {
    const hoverOnly = elements.filter(
      (e) =>
        /\bgroup-hover:opacity-100\b/.test(classOf(e)) &&
        !/\bgroup-focus-within:opacity-100\b/.test(classOf(e))
    )
    expect(hoverOnly.map(where)).toEqual([])
  })
})

describe('headings and landmarks', () => {
  it('a dialog has one heading: Modal draws it, the content does not repeat it', () => {
    const second = elements.filter((e) => /^h[12]$/.test(e.tag) && e.ancestors.includes('Modal'))
    expect(second.map(where)).toEqual([])
  })

  const PAGES = [
    'routes/Home.tsx',
    'routes/Welcome.tsx',
    'modules/audio-studio/AudioStudio.tsx',
    'modules/image-studio/ImageStudio.tsx',
    'modules/record-studio/RecordStudio.tsx',
    'modules/references/ReferencesStudio.tsx',
    'modules/video-studio/VideoStudio.tsx'
  ]

  it.each(PAGES)('%s has one <main> and an h1 that can take focus', (rel) => {
    const own = elements.filter((e) => e.file === rel)
    expect(own.filter((e) => e.tag === 'main')).toHaveLength(1)
    expect(own.find((e) => e.tag === 'h1')?.attrs.tabIndex).toBe('{-1}')
  })
})

describe('one filled button per view', () => {
  it('only the main action of a view (or of a dialog, or an empty state) is .btn-primary', () => {
    const counts: Record<string, number> = {}
    for (const e of elements) {
      if (/\bbtn-primary\b/.test(classOf(e))) counts[e.file] = (counts[e.file] ?? 0) + 1
    }
    expect(counts).toEqual({
      // Dialogs: the dialog's own answer.
      'components/NameDialog.tsx': 1,
      'components/ReplaceWorkDialog.tsx': 1,
      'components/Tutorial.tsx': 1,
      'modules/audio-studio/FixWizard.tsx': 1,
      'modules/image-studio/BlankCanvasDialog.tsx': 1,
      'modules/image-studio/ThumbnailVariants.tsx': 2,
      'modules/video-studio/ClipKitButton.tsx': 2,
      'modules/video-studio/CustomPresetManager.tsx': 1,
      'modules/video-studio/SafeZoneWarningModal.tsx': 1,
      // Home's restore banner and the first-run screen.
      'components/AutosaveRestore.tsx': 1,
      'routes/Welcome.tsx': 1,
      // Empty states: the way in.
      'modules/audio-studio/AudioImporter.tsx': 1,
      'modules/image-studio/ImportPanel.tsx': 1,
      'modules/video-studio/Importer.tsx': 1,
      // The studios: Export, Search, Start recording (Stop, Save once recording).
      'modules/audio-studio/ExportDialog.tsx': 1,
      'modules/image-studio/ExportDialog.tsx': 1,
      'modules/record-studio/RecordStudio.tsx': 3,
      'modules/references/ReferencePanel.tsx': 1,
      // Export, and the confirm dialog's "Cancel jobs".
      'modules/video-studio/ExportPanel.tsx': 2
    })
  })
})

describe('the toaster and the stylesheet', () => {
  it('toast icons take their colours from tokens, not the library defaults', () => {
    const src = read('components/AppToaster.tsx')
    expect(src).toMatch(/success:\s*\{\s*iconTheme:\s*\{\s*primary:\s*OK_STRONG/)
    expect(src).toMatch(/error:\s*\{\s*iconTheme:\s*\{\s*primary:\s*DANGER_STRONG/)
  })

  it('native controls are dark and accent-coloured, focus is ringed, disabled is visible', () => {
    const css = read('styles/index.css')
    expect(css).toMatch(/color-scheme:\s*dark/)
    expect(css).toMatch(/accent-color:\s*theme\('colors\.accent\.DEFAULT'\)/)
    expect(css).toMatch(/:focus-visible\s*\{[^}]*ring-offset-2[^}]*ring-offset-bg-base/)
    for (const button of ['btn-primary', 'btn-ghost']) {
      const rule = new RegExp(`\\.${button}\\s*\\{[^}]*`).exec(css)?.[0] ?? ''
      expect(rule, button).toMatch(/disabled:opacity-50 disabled:pointer-events-none disabled:shadow-none/)
      expect(rule, button).not.toMatch(/focus:ring/)
    }
  })

  it('the tutorial announces each step and honours reduced motion', () => {
    const src = read('components/Tutorial.tsx')
    expect(src).toMatch(/aria-live="polite"/)
    expect(src).toMatch(/prefers-reduced-motion: reduce/)
  })
})
