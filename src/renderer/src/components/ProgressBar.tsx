/**
 * T-116: the one progress bar. Six panels drew their own, most without a role,
 * so a screen reader heard nothing.
 *
 * `percent` null means nobody knows how long the work is (T-89): the bar slides
 * and carries no `aria-valuenow`. A number is never invented to fill it.
 * A canceled bar is neutral and only a failed one is red (T-100).
 */
export type ProgressTone = 'active' | 'canceled' | 'failed'

const FILL: Record<ProgressTone, string> = {
  active: 'bg-accent',
  canceled: 'bg-ink-dim',
  failed: 'bg-danger-strong'
}

interface ProgressBarProps {
  percent: number | null
  /** What is progressing, for a screen reader. */
  label: string
  tone?: ProgressTone
  /** Sizes the track in its row. */
  className?: string
}

export function ProgressBar({
  percent,
  label,
  tone = 'active',
  className = 'flex-1'
}: ProgressBarProps): JSX.Element {
  const now = percent === null ? undefined : Math.round(Math.min(100, Math.max(0, percent)))
  return (
    <div
      className={`h-1.5 bg-bg-hover rounded-full overflow-hidden ${className}`}
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={now}
    >
      {now === undefined ? (
        <div className={`h-full ${FILL[tone]} progress-indeterminate`} />
      ) : (
        <div className={`h-full ${FILL[tone]}`} style={{ width: `${now}%` }} />
      )}
    </div>
  )
}
