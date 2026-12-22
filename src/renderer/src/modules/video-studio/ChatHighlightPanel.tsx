import toast from 'react-hot-toast'
import { parseChatLog, type ChatMessage } from '@shared/chatLog'
import { countOf } from '@shared/plural'
import {
  WHOLE_VIDEO_DROPPED_MESSAGE,
  useVideoJobs,
  useVideoStore,
  type ChatPeak
} from './store/videoStore'
import { Icon } from '../../components/Icon'
import { PanelHeader } from '../../components/PanelHeader'

function findPeaks(msgs: ChatMessage[], bucketSec: number, padSec: number): ChatPeak[] {
  if (msgs.length === 0) return []
  const buckets = new Map<number, ChatMessage[]>()
  for (const m of msgs) {
    const key = Math.floor(m.tSec / bucketSec) * bucketSec
    const arr = buckets.get(key) ?? []
    arr.push(m)
    buckets.set(key, arr)
  }
  const counts = [...buckets.entries()].map(([k, arr]) => ({ k, n: arr.length }))
  if (counts.length < 3) return []
  counts.sort((a, b) => a.n - b.n)
  const medianEntry = counts[Math.floor(counts.length / 2)]
  const median = medianEntry?.n ?? 0
  const threshold = Math.max(median * 2, 5)

  const peakBuckets = [...buckets.entries()]
    .filter(([, arr]) => arr.length >= threshold)
    .sort((a, b) => a[0] - b[0])

  const merged: ChatPeak[] = []
  for (const [k, arr] of peakBuckets) {
    const last = merged[merged.length - 1]
    if (last && k - last.bucketStart < bucketSec * 2) {
      last.count += arr.length
      last.topMessages.push(...arr.slice(0, 2).map((m) => m.text))
    } else {
      merged.push({
        bucketStart: Math.max(0, k - padSec),
        count: arr.length,
        topMessages: arr.slice(0, 3).map((m) => m.text)
      })
    }
  }
  return merged.sort((a, b) => b.count - a.count).slice(0, 12).sort((a, b) => a.bucketStart - b.bucketStart)
}

function formatTime(seconds: number): string {
  const m = Math.floor(seconds / 60)
  const s = Math.floor(seconds % 60)
  return `${m}:${String(s).padStart(2, '0')}`
}

export function ChatHighlightPanel(): JSX.Element | null {
  const source = useVideoStore((s) => s.source)
  const addScannedClip = useVideoStore((s) => s.addScannedClip)
  // T-112: the pasted log and the spikes found in it outlive this panel.
  const { chatText, bucketSec, padSec, peaks } = useVideoJobs((s) => s.chatSpikes)
  const patch = useVideoJobs((s) => s.patch)
  const setChatText = (next: string): void => patch('chatSpikes', { chatText: next })
  const setBucketSec = (next: number): void => patch('chatSpikes', { bucketSec: next })
  const setPadSec = (next: number): void => patch('chatSpikes', { padSec: next })
  const setPeaks = (next: ChatPeak[]): void => patch('chatSpikes', { peaks: next })

  if (!source) return null

  function analyze(): void {
    const msgs = parseChatLog(chatText)
    if (msgs.length === 0) {
      toast.error(
        'No timestamped messages found. Each line should start like [12:34] username: message'
      )
      return
    }
    const found = findPeaks(msgs, bucketSec, padSec)
    setPeaks(found)
    if (found.length === 0) {
      toast('No chat spikes detected', { icon: <Icon name="search" size={18} /> })
    } else {
      toast.success(`Found ${countOf(found.length, 'chat spike')}`)
    }
  }

  function addPeak(p: ChatPeak, i: number): void {
    if (!source) return
    const duration = source.probe.duration
    // T-48: BOTH ends are clamped to the source. A chat log routinely runs
    // past the video it is pasted against (a trimmed VOD, a clip of one
    // segment, the wrong file), and clamping only the end turned those
    // peaks into a reversed range — which the store refuses in silence
    // while the toast below claimed a clip that never existed.
    const start = Math.min(Math.max(0, p.bucketStart), duration)
    const end = Math.min(duration, p.bucketStart + bucketSec + padSec * 2)
    // Success is reported from what the store actually did, never assumed.
    // T-94: the scanner's add also retires the untouched whole-video clip
    // (one undo step with the add), and the user is told.
    const added = addScannedClip(`Chat spike ${i + 1}`, start, end)
    if (added === 'refused') {
      toast.error(
        'That spike is past the end of this video — check the log matches this source.'
      )
      return
    }
    toast.success('Clip added')
    if (added === 'added-dropped-whole-video') {
      toast(WHOLE_VIDEO_DROPPED_MESSAGE, { icon: <Icon name="undo" size={18} />, duration: 8000 })
    }
  }

  return (
    <div className="card p-3 flex flex-col gap-3 text-sm">
      <PanelHeader icon="chat">Chat spike finder</PanelHeader>
      <p className="text-xs text-ink-dim">
        Paste a Twitch chat log (format: <code>[mm:ss] user: message</code>) — finds bursts in
        message density.
      </p>
      <textarea
        value={chatText}
        onChange={(e) => setChatText(e.target.value)}
        rows={4}
        placeholder="[0:42] viewer1: POG&#10;[0:42] viewer2: NO WAY&#10;[0:43] viewer3: WHAT"
        className="bg-bg-base rounded px-2 py-1 text-xs font-mono resize-y"
      />
      <div className="grid grid-cols-2 gap-2 text-xs">
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">Spike window (s)</span>
          <input
            type="number"
            min={3}
            max={60}
            value={bucketSec}
            onChange={(e) => setBucketSec(Number(e.target.value) || 10)}
            className="bg-bg-base rounded px-2 py-1"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-ink-muted">Extra seconds around each clip</span>
          <input
            type="number"
            min={0}
            max={60}
            value={padSec}
            onChange={(e) => setPadSec(Number(e.target.value) || 0)}
            className="bg-bg-base rounded px-2 py-1"
          />
        </label>
      </div>
      <button className="btn-primary px-3 py-1.5 text-xs self-start" onClick={analyze}>
        Find chat spikes
      </button>
      {peaks && peaks.length > 0 ? (
        <ul className="flex flex-col gap-1.5 max-h-60 overflow-y-auto">
          {peaks.map((p, i) => (
            <li
              key={i}
              className="flex items-start gap-2 px-2 py-1.5 bg-bg-hover rounded text-xs"
            >
              <span className="font-mono">{formatTime(p.bucketStart)}</span>
              <span className="text-ink-dim">{countOf(p.count, 'message')}</span>
              <span className="flex-1 truncate text-ink-muted">{p.topMessages.join(' · ')}</span>
              <button
                className="text-accent hover:underline"
                onClick={() => addPeak(p, i)}
              >
                + Clip
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
}
