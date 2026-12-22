/**
 * T-108: MediaRecorder's default is 2.5 Mbps whatever the capture size, which
 * turns gameplay to mush before anything re-encodes it. 12 Mbps at 1080p30,
 * 20 Mbps at 1080p60, proportional to pixel count, clamped to 4-40 Mbps.
 */
export function recordingBitrate(width?: number, height?: number, fps?: number): number {
  const or = (v: number | undefined, fallback: number): number =>
    v !== undefined && v > 0 ? v : fallback
  const area = (or(width, 1920) * or(height, 1080)) / (1920 * 1080)
  // Straight line through 30 fps -> 12 Mbps and 60 fps -> 20 Mbps.
  const at1080 = 4_000_000 + (8_000_000 * or(fps, 30)) / 30
  return Math.min(40_000_000, Math.max(4_000_000, Math.round(at1080 * area)))
}
