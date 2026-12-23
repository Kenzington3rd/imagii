import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { markerRanges, uncoveredMarkers } from '@shared/markers'
import { countOf } from '@shared/plural'
import { useVideoStore } from './store/videoStore'

/**
 * T-132: the recording's markers, offered as clips. It counts only the markers
 * no clip holds yet, so it goes away once used and comes back with an undo.
 */
export function MarkerOffer(): JSX.Element | null {
  const source = useVideoStore((s) => s.source)
  const clips = useVideoStore((s) => s.clips)
  const addMarkerClips = useVideoStore((s) => s.addMarkerClips)
  const filePath = source?.filePath
  const [read, setRead] = useState<{ filePath: string; markers: number[] } | null>(null)

  useEffect(() => {
    if (!filePath) return
    let cancelled = false
    void window.api.recording
      .markers(filePath)
      .catch(() => [])
      .then((markers) => {
        if (!cancelled) setRead({ filePath, markers })
      })
    return () => {
      cancelled = true
    }
  }, [filePath])

  if (!source || read?.filePath !== filePath) return null
  const duration = source.probe.duration
  const waiting = uncoveredMarkers(read?.markers ?? [], clips, duration)
  const ranges = markerRanges(waiting, duration)
  if (ranges.length === 0) return null

  function makeClips(): void {
    const result = addMarkerClips(ranges)
    if (result === 'refused') return
    const made =
      ranges.length < waiting.length
        ? `Made ${countOf(ranges.length, 'clip')}. Markers close together share one.`
        : `Made ${countOf(ranges.length, 'clip')}.`
    toast.success(
      result === 'added-dropped-whole-video'
        ? `${made} The whole-video clip was removed; press Ctrl+Z to get it back.`
        : made
    )
  }

  return (
    <button className="btn-ghost px-3 py-1.5 text-xs" onClick={makeClips}>
      Make clips from {countOf(waiting.length, 'marker')}
    </button>
  )
}
