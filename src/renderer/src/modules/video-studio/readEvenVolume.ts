import type { Clip } from '@shared/clip'
import { resolveEvenVolume } from './presets'

/** What the Export panel's Even volume box shows, for Clip Kit, Compile and Reframe. */
export async function readEvenVolume(clips: readonly Clip[]): Promise<boolean> {
  const saved = await window.api.settings.get<boolean>('export.evenVolume')
  return resolveEvenVolume(saved, clips, await window.api.video.listCustomPresets())
}
