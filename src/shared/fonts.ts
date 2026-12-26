/**
 * T-113 — the fonts a text overlay can use. One table for the two places that
 * must agree: the preview draws the CSS family (`id`), and drawtext loads the
 * Windows font file behind it (`file`).
 */
export const OVERLAY_FONTS = [
  { id: 'Arial', file: 'arial.ttf' },
  { id: 'Arial Black', file: 'ariblk.ttf' },
  { id: 'Impact', file: 'impact.ttf' },
  { id: 'Verdana', file: 'verdana.ttf' },
  { id: 'Georgia', file: 'georgia.ttf' },
  { id: 'Trebuchet MS', file: 'trebuc.ttf' },
  { id: 'Comic Sans MS', file: 'comic.ttf' }
] as const

export type OverlayFont = (typeof OVERLAY_FONTS)[number]

/** The table row for a saved font name; anything unknown is Arial. */
export function overlayFontFor(id: string): OverlayFont {
  return OVERLAY_FONTS.find((f) => f.id === id) ?? OVERLAY_FONTS[0]
}

/** The font file as a drawtext `fontfile=` value (the drive colon escaped).
 *  Only table entries come out, so a saved name never enters the graph. */
export function fontFileFor(id: string): string {
  return `C\\:/Windows/Fonts/${overlayFontFor(id).file}`
}
