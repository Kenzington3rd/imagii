import { describe, it, expect } from 'vitest'
import {
  HISTORY_LIMIT,
  NON_TEXT_INPUT_TYPES,
  endGestureFor,
  recordStep,
  type UndoHistory
} from './undoHistory'

const empty: UndoHistory<number> = { past: [], future: [] }

describe('recordStep', () => {
  it('records a discrete action, drops redo, and closes the gesture', () => {
    const state = { history: { past: [1], future: [9] }, historyKey: 'gain' }
    expect(recordStep(state, null, 2)).toEqual({
      history: { past: [1, 2], future: [] },
      historyKey: null
    })
  })

  it('records the first change of a gesture and nothing for the rest of it', () => {
    const first = recordStep({ history: empty, historyKey: null }, 'gain', 0)
    expect(first).toEqual({ history: { past: [0], future: [] }, historyKey: 'gain' })
    expect(recordStep({ history: first.history!, historyKey: 'gain' }, 'gain', 1)).toEqual({})
  })

  it('records again for a different key', () => {
    const state = { history: { past: [0], future: [] }, historyKey: 'gain' }
    expect(recordStep(state, 'opacity', 1).history?.past).toEqual([0, 1])
  })

  it('keeps at most HISTORY_LIMIT steps, dropping the oldest', () => {
    const past = Array.from({ length: HISTORY_LIMIT }, (_, i) => i)
    const next = recordStep({ history: { past, future: [] }, historyKey: null }, null, 99)
    expect(next.history!.past).toHaveLength(HISTORY_LIMIT)
    expect(next.history!.past[0]).toBe(1)
    expect(next.history!.past.at(-1)).toBe(99)
  })
})

describe('NON_TEXT_INPUT_TYPES', () => {
  it('holds sliders and tick boxes, not typed fields', () => {
    expect(NON_TEXT_INPUT_TYPES.has('range')).toBe(true)
    expect(NON_TEXT_INPUT_TYPES.has('checkbox')).toBe(true)
    expect(NON_TEXT_INPUT_TYPES.has('text')).toBe(false)
    expect(NON_TEXT_INPUT_TYPES.has('number')).toBe(false)
  })
})

describe('endGestureFor (T-128)', () => {
  /** Patch under `A`, end `endKey`, patch under `A` again: how many steps? */
  function steps(endKey?: string): number {
    let state = { history: empty, historyKey: null as string | null }
    state = { ...state, ...recordStep(state, 'A', 0) }
    state = { ...state, ...endGestureFor(state, endKey) }
    state = { ...state, ...recordStep(state, 'A', 1) }
    return state.history.past.length
  }

  it("ignores a stale end carrying another control's key", () => {
    expect(steps('B')).toBe(1)
  })

  it('ends the gesture for its own key, or for no key at all', () => {
    expect(steps('A')).toBe(2)
    expect(steps()).toBe(2)
  })

  it('writes nothing when there is nothing to end', () => {
    expect(endGestureFor({ historyKey: null })).toBeNull()
    expect(endGestureFor({ historyKey: 'A' }, 'B')).toBeNull()
  })
})
