import { Modal } from './Modal'
import { useReplaceQuestion } from '../lib/replaceWork'

/**
 * T-115 — asks before a load replaces a studio's work. "Keep my work" comes
 * first so it holds focus: Enter, Escape and a click outside all keep.
 */
export function ReplaceWorkDialog(): JSX.Element | null {
  const question = useReplaceQuestion((s) => s.question)
  if (!question) return null
  const keep = (): void => question.answer(false)
  return (
    <Modal open onClose={keep} title="Replace your current work?" className="w-full max-w-sm p-5">
      <p className="text-sm mb-4">{question.message}</p>
      <div className="flex justify-end gap-2">
        <button className="btn-primary px-4 py-1.5 text-sm" onClick={keep}>
          Keep my work
        </button>
        <button className="btn-ghost px-3 py-1.5 text-sm" onClick={() => question.answer(true)}>
          Replace
        </button>
      </div>
    </Modal>
  )
}
