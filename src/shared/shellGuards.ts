/** Pure rules behind the window's guards in `src/main/index.ts` (T-109). */

/**
 * Is `url` the page already on screen? Query and hash are ignored: the app
 * reloads itself on whatever studio is open. Compared against the URL Chromium
 * reports, so both sides are encoded the same way whatever the install path.
 */
export function isSamePage(url: string, current: string): boolean {
  try {
    const a = new URL(url)
    const b = new URL(current)
    return a.protocol === b.protocol && a.host === b.host && a.pathname === b.pathname
  } catch {
    return false
  }
}

export interface ZoomKeyInput {
  type: string
  key: string
  control: boolean
  meta: boolean
  alt: boolean
}

/**
 * The zoom level a key press asks for, or null if it is not a zoom key. These
 * keys came from Electron's default menu, which the packaged app removes;
 * someone who needs bigger text must not lose them with it.
 */
export function zoomLevelForKey(input: ZoomKeyInput, level: number): number | null {
  if (input.type !== 'keyDown' || input.alt || !(input.control || input.meta)) return null
  if (input.key === '0') return 0
  if (input.key === '=' || input.key === '+') return Math.min(level + 0.5, 3)
  if (input.key === '-') return Math.max(level - 0.5, -2)
  return null
}
