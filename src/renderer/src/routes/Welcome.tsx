import { useEffect, useState } from 'react'
import { Icon } from '../components/Icon'

interface WelcomeProps {
  onContinue: () => void
}

export function Welcome({ onContinue }: WelcomeProps): JSX.Element {
  // M9 fix (round 15): the previous v0.1 was a hardcoded lie — package.json
  // is at 1.0.0 already. Read the actual app version from the main process
  // so this label is always in sync with the build.
  const [version, setVersion] = useState<string>('')
  useEffect(() => {
    let cancelled = false
    void window.api.app.getVersion().then((v) => {
      if (!cancelled) setVersion(v)
    })
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <main className="h-full flex items-center justify-center px-6">
      <div className="card max-w-xl w-full p-10 shadow-2xl text-center">
        <div className="flex justify-center mb-4 text-accent">
          <span className="w-16 h-16 rounded-2xl bg-accent/15 flex items-center justify-center">
            <Icon name="sparkle" size={34} />
          </span>
        </div>
        <h1 tabIndex={-1} className="text-4xl font-semibold mb-3">Hi Mike!</h1>
        <p className="text-ink-base mb-2">
          Welcome to <span className="font-semibold">imagii</span> — your free,
          local-first creative studio for streaming.
        </p>
        <p className="text-ink-muted text-sm mb-8 leading-relaxed">
          Inside you'll find a screen recorder, a video clipper for the social platforms
          you post to, an audio studio that polishes raw recordings to podcast quality, a
          Stream Graphics editor for thumbnails and overlays, and a References tab for
          mood boards and ready-made stream assets. Everything runs locally on your
          computer — no accounts, no subscriptions, no cloud — except Reference Search
          and the one-time caption model download, which go online.
        </p>
        <button
          className="btn-primary text-lg px-8 py-3 inline-flex items-center gap-2"
          onClick={onContinue}
        >
          Let&apos;s go <Icon name="arrow-right" size={18} />
        </button>
        <p className="text-xs text-ink-dim mt-6">imagii v{version || '…'}</p>
      </div>
    </main>
  )
}
