import toast from 'react-hot-toast'
import { NavCard } from '../components/NavCard'
import { Icon } from '../components/Icon'
import {
  applyProject,
  captureProject,
  describeUnavailableSources
} from '../modules/project/ProjectIO'
import { AutosaveRestore } from '../components/AutosaveRestore'
import { suppressAutosave } from '../hooks/useAutosave'
import { useGlobalUndo } from '../hooks/useGlobalUndo'
import { reportFailure } from '../lib/reportFailure'
import { confirmReplaceWork } from '../lib/replaceWork'
import { ERROR_TOAST_MS } from '@shared/userFacingError'
import { ACCENT, ACCENT_MUTED, DANGER_STRONG, INK_MUTED, withAlpha } from '../styles/tokens'

/** The one line for a project file imagii could not read (T-84). The validator's
 *  own reason ("videoStudio.clips not array") goes to the console. */
const PROJECT_OPEN_FAILED =
  "Couldn't open that project. The file may be damaged, or it was saved by a newer version of imagii."

async function handleSave(): Promise<void> {
  try {
    const project = captureProject()
    const saved = await window.api.project.save(project)
    if (saved) toast.success('Project saved')
  } catch (err) {
    reportFailure(err, { failed: "Couldn't save the project." })
  }
}

async function handleLoad(): Promise<void> {
  // Autosave is only suppressed once the project is actually being applied, so
  // a question left open (and a quit while it is) still saves the current work.
  let release: (() => void) | null = null
  try {
    const result = await window.api.project.load()
    if (!result) return // user canceled the dialog
    if (!result.ok) {
      // A reason written as a sentence (too big, a web-address picture) is
      // shown as it is; the validator's own shorthand is not.
      reportFailure(result.reason, { failed: PROJECT_OPEN_FAILED })
      return
    }
    // T-115: a project replaces all three studios; ask if any holds work.
    if (!(await confirmReplaceWork(['video', 'audio', 'image']))) return
    release = suppressAutosave()
    // T-84: a project whose video was moved still opens everything else, and
    // the ONE message says which file is gone (instead of "Project loaded"
    // over a half-empty studio, or a probe error over a half-restored one).
    const outcome = await applyProject(result.project)
    const missing = describeUnavailableSources(outcome.unavailable)
    if (missing) {
      toast(missing, { icon: <Icon name="warning" size={18} />, duration: ERROR_TOAST_MS })
    } else {
      toast.success('Project loaded')
    }
  } catch (err) {
    // Not a validation failure — something threw while opening (the dialog
    // bridge, a store). The "damaged or newer" line above would be a guess.
    reportFailure(err, { failed: "Couldn't open that project." })
  } finally {
    // Hold suppression while the stores settle.
    if (release) setTimeout(release, 1500)
  }
}

export function Home(): JSX.Element {
  const undo = useGlobalUndo()
  return (
    <main className="h-full overflow-auto px-10 py-12">
      {/* T-116: centred, so a 4K window does not strand Home in its corner. */}
      <div className="max-w-5xl mx-auto">
        <header className="mb-10 flex items-start justify-between">
          <div>
            <h1 tabIndex={-1} className="text-4xl font-semibold tracking-tight">imagii</h1>
            <p className="text-ink-muted mt-2">
              Hi Mike — pick a studio to get started.
            </p>
          </div>
          <div className="flex items-center gap-2 text-sm">
            <button
              className="btn-ghost px-3 py-1.5 disabled:opacity-50 inline-flex items-center gap-1.5"
              onClick={undo.undo}
              disabled={!undo.canUndo}
              title={`Undo last action (${undo.lastLabel})`}
            >
              <Icon name="undo" size={15} /> Undo
            </button>
            <button
              className="btn-ghost px-3 py-1.5 disabled:opacity-50 inline-flex items-center gap-1.5"
              onClick={undo.redo}
              disabled={!undo.canRedo}
              title="Redo"
            >
              <Icon name="redo" size={15} /> Redo
            </button>
            <span className="text-xs text-ink-dim mx-2">
              last: {undo.lastLabel}
            </span>
            <button
              className="btn-ghost px-3 py-1.5 inline-flex items-center gap-1.5"
              onClick={handleLoad}
            >
              <Icon name="folder-open" size={15} /> Open project
            </button>
            <button
              className="btn-ghost px-3 py-1.5 inline-flex items-center gap-1.5"
              onClick={handleSave}
            >
              <Icon name="save" size={15} /> Save project
            </button>
          </div>
        </header>

        <AutosaveRestore />

        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          <NavCard
            to="/record"
            title="Record"
            description="Record your screen or a window, with your webcam and mic, to one video file. Game and desktop sound are not captured."
            icon={<Icon name="record" size={26} />}
            accent={withAlpha(DANGER_STRONG, 0.18)}
          />
          <NavCard
            to="/video"
            title="Video Studio"
            description="Trim and clip video, then export for TikTok, Reels, YouTube, X, or Facebook."
            icon={<Icon name="video" size={26} />}
            accent={withAlpha(ACCENT, 0.18)}
          />
          <NavCard
            to="/audio"
            title="Audio Studio"
            description="Clean noise, level volume, and polish audio to podcast quality."
            icon={<Icon name="audio" size={26} />}
            accent={withAlpha(INK_MUTED, 0.18)}
          />
          <NavCard
            to="/image"
            title="Stream Graphics"
            description="Templates for thumbnails, Twitch overlays, banners, and emotes — start from a preset or import your own image."
            icon={<Icon name="image" size={26} />}
            accent={withAlpha(ACCENT_MUTED, 0.18)}
          />
          <NavCard
            to="/references"
            title="References"
            description="Search inspiration, save mood boards, and drop them onto the canvas as reference layers."
            icon={<Icon name="sparkle" size={26} />}
            accent={withAlpha(INK_MUTED, 0.18)}
          />
        </div>

        <footer className="mt-12 text-xs text-ink-dim">
          imagii runs locally on your computer, except Reference Search and the one-time
          caption model download, which go online. No accounts. No subscriptions.
        </footer>
      </div>
    </main>
  )
}
