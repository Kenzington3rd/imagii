import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import type { RecordingFile } from '@shared/workspace'
import { ipcErrorMessage } from '@shared/ipcError'
import { ERROR_TOAST_MS } from '@shared/userFacingError'
import { NameDialog } from '../../components/NameDialog'
import { PanelHeader } from '../../components/PanelHeader'
import { reportFailure } from '../../lib/reportFailure'
import { SHOW_IN_FOLDER } from '../../lib/savedToast'
import { followRecording, inUseByJob } from './followRecording'

const GONE = "That recording isn't there any more. It was moved, renamed or deleted outside imagii."

export function formatElapsed(ms: number): string {
  const total = Math.floor(ms / 1000)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

interface RecordingCardProps {
  /** The recordings folder; a change re-reads it. */
  folder: string
  /** The file saved, renamed or moved on this visit, or null. */
  savedPath: string | null
  onSavedPath: (path: string) => void
  onOpenInVideoStudio: (path: string) => void
}

/**
 * T-130: the recording just saved, or else the newest one in the folder, with
 * the ways on from it. Renders nothing when there is no file.
 */
export function RecordingCard({
  folder,
  savedPath,
  onSavedPath,
  onOpenInVideoStudio
}: RecordingCardProps): JSX.Element | null {
  const [file, setFile] = useState<RecordingFile | null>(null)
  const [renaming, setRenaming] = useState(false)
  const readRef = useRef(0)

  /** Re-read the disk; only the newest read may write. */
  async function read(): Promise<RecordingFile | null> {
    const mine = ++readRef.current
    const next = await window.api.recording.latest(savedPath ?? undefined).catch(() => null)
    if (mine === readRef.current) setFile(next)
    return next
  }

  useEffect(() => {
    void read()
    // Coming back from the file manager is when a deleted file shows up.
    const onFocus = (): void => void read()
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [folder, savedPath])

  if (!file) return null
  const justSaved = file.path === savedPath
  const extensionAt = file.name.lastIndexOf('.')

  /** Run `act` only if the file on the card is still on disk. */
  async function withFile(act: (path: string) => void | Promise<void>): Promise<void> {
    const path = file?.path
    if (!path) return
    const now = await window.api.recording.latest(path)
    if (now?.path !== path) {
      toast.error(GONE, { duration: ERROR_TOAST_MS })
      await read()
      return
    }
    await act(path)
  }

  /** Rename or "Save as…": the file gets a new path, and everything follows it. */
  async function relocate(move: (path: string) => Promise<string | null>): Promise<void> {
    await withFile(async (from) => {
      if (inUseByJob(from)) {
        toast.error('Video Studio is still working on this recording. Try again when it finishes.', {
          duration: ERROR_TOAST_MS
        })
        return
      }
      try {
        const to = await move(from)
        if (!to || to === from) return
        await followRecording(from, to)
        // Renaming the "Last recording" does not make it news again.
        if (justSaved) onSavedPath(to)
        else await read()
      } catch (err) {
        toast.error(ipcErrorMessage(err, "Couldn't do that with the recording."), {
          duration: ERROR_TOAST_MS
        })
      }
    })
  }

  return (
    <div className="card p-4 flex flex-col gap-2 text-sm">
      <PanelHeader icon="video">{justSaved ? 'Recording saved' : 'Last recording'}</PanelHeader>
      <p className="font-medium break-all">
        <span>{file.name}</span>
        {file.durationMs !== null ? (
          <span className="text-ink-muted font-mono ml-2">{formatElapsed(file.durationMs)}</span>
        ) : null}
      </p>
      <p className="text-xs text-ink-dim break-all">{file.path}</p>
      <div className="flex flex-wrap gap-2">
        <button
          className="btn-ghost px-3 py-1.5 text-sm"
          onClick={() => void withFile(onOpenInVideoStudio)}
        >
          Open in Video Studio
        </button>
        <button
          className="btn-ghost px-3 py-1.5 text-sm"
          onClick={() =>
            void withFile(async (path) => {
              try {
                await window.api.video.revealInFolder(path)
              } catch (err) {
                reportFailure(err, { failed: "Couldn't open that folder." })
              }
            })
          }
        >
          {SHOW_IN_FOLDER}
        </button>
        <button className="btn-ghost px-3 py-1.5 text-sm" onClick={() => setRenaming(true)}>
          Rename…
        </button>
        {justSaved ? (
          <button
            className="btn-ghost px-3 py-1.5 text-sm"
            onClick={() => void relocate((path) => window.api.recording.saveAs(path))}
          >
            Save as…
          </button>
        ) : null}
      </div>
      <NameDialog
        open={renaming}
        title="Rename recording"
        label="New name"
        initialValue={file.name.slice(0, extensionAt)}
        confirmLabel="Rename"
        onCancel={() => setRenaming(false)}
        onConfirm={(name) => {
          setRenaming(false)
          void relocate((path) => window.api.recording.rename(path, name))
        }}
      />
    </div>
  )
}
