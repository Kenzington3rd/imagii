/**
 * T-132: "that was good" markers dropped while recording. The times are saved
 * beside the recording, and Video Studio turns them into clips.
 */

export const DEFAULT_HOTKEYS = { stop: 'Ctrl+Shift+F9', marker: 'Ctrl+Shift+F8' } as const

/** A marker is pressed after the good part, so most of the clip comes before. */
const LEAD_SEC = 15
const TAIL_SEC = 5

export interface MarkerRange {
  startSec: number
  endSec: number
}

/** One clip per marker, clamped to the file; overlapping clips become one. */
export function markerRanges(markers: readonly number[], duration: number): MarkerRange[] {
  const ranges: MarkerRange[] = []
  for (const m of [...markers].sort((a, b) => a - b)) {
    const startSec = Math.max(0, m - LEAD_SEC)
    const endSec = Math.min(duration, m + TAIL_SEC)
    if (!(m >= 0 && endSec > startSec)) continue
    const last = ranges[ranges.length - 1]
    if (last && startSec <= last.endSec) last.endSec = endSec
    else ranges.push({ startSec, endSec })
  }
  return ranges
}

/**
 * The markers no clip holds yet. The whole-video clip that loading a file
 * creates holds everything and so counts for nothing.
 */
export function uncoveredMarkers(
  markers: readonly number[],
  clips: ReadonlyArray<MarkerRange & { name: string }>,
  duration: number
): number[] {
  const real = clips.filter(
    (c) => c.startSec > 0 || c.endSec < duration || c.name.startsWith('Marker ')
  )
  return markers.filter((m) => !real.some((c) => m >= c.startSec && m <= c.endSec))
}

export function markersPath(videoPath: string): string {
  return `${videoPath}.markers.json`
}

export function serializeMarkers(markers: readonly number[]): string {
  return JSON.stringify({ version: 1, markers })
}

/** Anything that is not our file reads as no markers. */
export function parseMarkers(text: string): number[] {
  try {
    const data = JSON.parse(text) as { version?: unknown; markers?: unknown } | null
    if (data?.version !== 1 || !Array.isArray(data.markers)) return []
    return data.markers.filter(
      (m): m is number => typeof m === 'number' && Number.isFinite(m) && m >= 0
    )
  } catch {
    return []
  }
}
