import { useEffect, useState } from 'react'
import { scoreHookQuality, type HookScore } from '@shared/highlights'
import { countOf } from '@shared/plural'
import { Icon } from '../../components/Icon'

/**
 * Phase 4C: badge that displays the "first 3 seconds" hook quality for a
 * given clip range. Lazy-loads via window.api.video.analyzeClipHook when
 * the props change; cached at the call-site by stable (sourcePath,
 * startSec, durationSec) tuple via React's effect dep array.
 *
 * Shows three states:
 *   - Loading (spinner-y dot)
 *   - Loaded with tier (green/yellow/red badge with tooltip explanation)
 *   - Failed (silent — analysis is advisory, not gating)
 */

interface HookIndicatorProps {
  sourcePath: string
  startSec: number
  endSec: number
  peakSec?: number
  durationSec?: number
}

/**
 * T-119 — where the hook is measured from. A scanned clip opens with a few
 * seconds of lead-in before the loud moment (`peakSec`); grade the moment, not
 * the lead-in. A peak the user has trimmed out of the clip is ignored.
 */
export function hookStartSec(clip: {
  startSec: number
  endSec: number
  peakSec?: number
}): number {
  const { startSec, endSec, peakSec } = clip
  return typeof peakSec === 'number' && peakSec > startSec && peakSec < endSec ? peakSec : startSec
}

const TIER_COLOR: Record<HookScore['tier'], string> = {
  high: 'bg-ok-strong/20 text-ok border-ok-strong/40',
  medium: 'bg-ember/20 text-warn border-ember/40',
  low: 'bg-danger-strong/20 text-danger border-danger-strong/40'
}

const TIER_LABEL: Record<HookScore['tier'], string> = {
  high: 'Strong hook',
  medium: 'OK hook',
  low: 'Weak hook'
}

export function HookIndicator(props: HookIndicatorProps): JSX.Element | null {
  const { sourcePath, durationSec = 3 } = props
  const startSec = hookStartSec(props)
  const fromPeak = startSec !== props.startSec
  const [score, setScore] = useState<HookScore | null>(null)
  const [loading, setLoading] = useState(false)

  useEffect(() => {
    let cancelled = false
    setScore(null)
    setLoading(true)
    void window.api.video
      .analyzeClipHook({ sourcePath, startSec, durationSec })
      .then((result) => {
        if (cancelled) return
        setScore(scoreHookQuality(result.audioEnergyDb))
        setLoading(false)
      })
      .catch(() => {
        if (cancelled) return
        // Hook analysis is advisory; failure should not block anything
        setScore(null)
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [sourcePath, startSec, durationSec])

  if (loading) {
    return (
      <span
        className="text-xs text-ink-dim font-mono inline-flex items-center gap-1.5"
        title={fromPeak ? 'Analyzing the loud moment…' : 'Analyzing first 3 seconds…'}
      >
        <Icon name="spinner" size={12} className="animate-spin" /> Hook…
      </span>
    )
  }
  if (!score) return null
  return (
    <span
      className={`text-xs font-mono px-1.5 py-0.5 rounded border ${TIER_COLOR[score.tier]}`}
      title={`${score.reasons.join('; ')}. Based on how loud ${
        fromPeak
          ? `${countOf(durationSec, 'second')} from the loud moment are, after the lead-in`
          : `the first ${countOf(durationSec, 'second')} are`
      }, not what's on screen`}
    >
      {TIER_LABEL[score.tier]}
    </span>
  )
}
