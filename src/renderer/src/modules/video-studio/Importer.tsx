import { useEffect, useState, type DragEvent } from 'react'
import toast from 'react-hot-toast'
import { nanoid } from 'nanoid'
import { isCancelledError } from '@shared/cancel'
import { ensureVideoJobListeners, useVideoJobs, useVideoStore } from './store/videoStore'
import { RecentFilesMenu } from '../../components/RecentFilesMenu'
import { Icon } from '../../components/Icon'
import { useRecentFiles } from '../../hooks/useRecentFiles'
import { describeImportError } from '@shared/importDiagnostics'
import {
  VIDEO_EXTENSIONS,
  isVideoFilename,
  videoNeedsConversion,
  formatHint
} from '@shared/mediaFormats'

// Round 20: lists + hint come from shared/mediaFormats — see that module
// for the native-vs-convert tiering rationale.

export function Importer(): JSX.Element {
  const loadSource = useVideoStore((s) => s.loadSource)
  const [loading, setBusy] = useState(false)
  // T-112: a conversion can take minutes, so it is a job like any other: a
  // percentage, a Cancel, and it is still here after a visit elsewhere.
  const converting = useVideoJobs((s) => s.import)
  const busy = loading || converting.running
  useEffect(() => {
    ensureVideoJobListeners()
  }, [])
  const [dragOver, setDragOver] = useState(false)
  const { recent, push, clear } = useRecentFiles('video')

  async function handleFile(filePath: string): Promise<void> {
    if (!filePath) return
    if (useVideoJobs.getState().import.running) {
      toast('A video is still converting. Cancel it first, or wait for it to finish.')
      return
    }
    setBusy(true)
    try {
      let sourcePath = filePath
      // Round 20: stream-dump containers (flv/ts/wmv/mpg/3gp) can't play
      // in Chromium's <video> element — transcode to an mp4 working copy
      // first. Proven per-container in the Layer 5 suite.
      if (videoNeedsConversion(filePath)) {
        const jobId = nanoid(10)
        const { patch } = useVideoJobs.getState()
        ensureVideoJobListeners()
        const fileName = filePath.replace(/\\/g, '/').split('/').pop() ?? filePath
        patch('import', { running: true, jobId, fileName, percent: null })
        try {
          sourcePath = await window.api.video.convertForImport(filePath, jobId)
        } finally {
          patch('import', { running: false, jobId: null })
        }
        // Something else was opened meanwhile (a project, say): keep it.
        if (useVideoStore.getState().source) {
          toast(`${fileName} finished converting and was not opened over your current video`, {
            duration: 8000
          })
          return
        }
      }
      await loadSource(sourcePath)
      await push(filePath)
      toast.success('Video loaded')
    } catch (err) {
      // The user's own Cancel: back to the empty importer, not an error.
      if (isCancelledError(err)) {
        toast('Conversion canceled')
        return
      }
      // M8 fix (round 15): default 4 s toast wasn't enough to read on a
      // codec-not-supported error. Mirror AudioImporter — 8 s + the shared
      // describeImportError which surfaces actionable hints (cloud-sync,
      // permission, unknown codec).
      toast.error(describeImportError(err, filePath), { duration: 8000 })
    } finally {
      setBusy(false)
    }
  }

  function onDrop(e: DragEvent<HTMLDivElement>): void {
    e.preventDefault()
    setDragOver(false)
    const file = e.dataTransfer.files[0]
    if (!file) return
    const filePath = (file as File & { path?: string }).path
    if (!filePath) {
      // M8 fix (round 15): longer duration to match the rest of the error path.
      toast.error('Could not read file path — try the file picker instead.', {
        duration: 8000
      })
      return
    }
    if (!isVideoFilename(file.name)) {
      toast(`${file.name} may not be a supported video — trying anyway`, {
        icon: <Icon name="warning" size={18} />
      })
    }
    void handleFile(filePath)
  }

  async function onPickFile(): Promise<void> {
    const filePath = await window.api.video.pickFile()
    if (filePath) await handleFile(filePath)
  }

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault()
        setDragOver(true)
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
      className={`card flex flex-col items-center justify-center text-center px-10 py-16 transition-colors ${
        dragOver ? 'border-accent bg-bg-hover' : ''
      }`}
    >
      <div className="mb-4 text-accent">
        <Icon name="video" size={48} />
      </div>
      <h2 className="text-2xl font-semibold mb-2">Drop a video here</h2>
      <p className="text-ink-muted text-sm mb-6">
        {formatHint(VIDEO_EXTENSIONS)}. {busy ? 'Loading…' : 'Or use the file picker.'}
      </p>
      <div className="flex items-center gap-2">
        <button className="btn-primary" onClick={onPickFile} disabled={busy}>
          Choose file…
        </button>
        <RecentFilesMenu recent={recent} onPick={(p) => void handleFile(p)} onClear={() => void clear()} />
      </div>
      {converting.running ? (
        <div className="flex items-center gap-2 text-xs text-ink-muted mt-5 w-full max-w-md">
          <span>Converting for editing…</span>
          <div
            className="flex-1 h-1.5 bg-bg-hover rounded-full overflow-hidden"
            role="progressbar"
            aria-label={`Converting ${converting.fileName}`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={
              converting.percent === null ? undefined : Math.round(converting.percent)
            }
          >
            {converting.percent === null ? (
              <div className="h-full bg-accent progress-indeterminate" />
            ) : (
              <div className="h-full bg-accent" style={{ width: `${converting.percent}%` }} />
            )}
          </div>
          {converting.percent === null ? null : (
            <span className="font-mono w-10 text-right">{Math.round(converting.percent)}%</span>
          )}
          <button
            className="btn-ghost px-2 py-1.5 text-xs text-danger hover:text-danger-soft"
            onClick={() => {
              if (converting.jobId) void window.api.video.cancelConvert(converting.jobId)
            }}
            title="Cancel conversion"
          >
            Cancel
          </button>
        </div>
      ) : null}
    </div>
  )
}
