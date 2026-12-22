/**
 * T-113 — turn what was typed in a number field into a value, once, when the
 * field is left. Clamping on every keystroke rewrote "64" into "84" (the "6"
 * became the floor of 8 before the "4" arrived). An empty or unreadable draft
 * keeps `fallback`.
 */
export function clampDraft(text: string, min: number, max: number, fallback: number): number {
  const n = Number(text)
  if (text.trim() === '' || !Number.isFinite(n)) return fallback
  return Math.min(max, Math.max(min, n))
}
