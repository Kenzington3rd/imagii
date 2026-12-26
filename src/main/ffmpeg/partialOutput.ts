import { stat, unlink } from 'node:fs/promises'

/**
 * T-100 — a job that was cancelled or failed takes its own half-written file
 * with it. Call BEFORE spawning; call the returned function when the job did
 * not succeed.
 *
 * The one deliberate exception: a file that was already at `outputPath` and
 * was never touched (ffmpeg died at filter-graph setup, or was stopped before
 * it opened the output) is an earlier, finished export under the same name,
 * and deleting it would throw away the user's work. It stays.
 */
export async function guardOutput(outputPath: string): Promise<() => Promise<void>> {
  const before = await stat(outputPath).catch(() => null)
  return async () => {
    const after = await stat(outputPath).catch(() => null)
    if (!after) return
    if (before && before.mtimeMs === after.mtimeMs && before.size === after.size) return
    await unlink(outputPath).catch(() => {})
  }
}
