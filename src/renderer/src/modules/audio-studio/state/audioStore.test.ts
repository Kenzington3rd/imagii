import { describe, it, expect, beforeEach } from 'vitest'
import { DEFAULT_CHAIN_SPEC, type SecondaryTrack } from '@shared/audio'
import { useAudioStore } from './audioStore'

/** T-78 — one slider drag is one undo step, and two drags are two. */

const store = (): ReturnType<typeof useAudioStore.getState> => useAudioStore.getState()
const steps = (): number => store().history.past.length

beforeEach(() => {
  useAudioStore.setState({
    chain: DEFAULT_CHAIN_SPEC,
    history: { past: [], future: [] },
    historyKey: null
  })
})

/** A drag as the panel sends it: a patch per input event, then the release. */
function dragGain(values: number[]): void {
  for (const gainDb of values) store().patchChain({ gainDb }, 'gain')
  store().endGesture()
}

describe('slider drags on the chain', () => {
  it('one drag is one step, and one undo returns the value from before it', () => {
    dragGain([1, 2, 3, 4])
    expect(steps()).toBe(1)
    store().undo()
    expect(store().chain.gainDb).toBe(0)
  })

  it('two consecutive drags of the same slider are two steps', () => {
    dragGain([1, 2])
    dragGain([3, 4])
    expect(steps()).toBe(2)
    store().undo()
    expect(store().chain.gainDb).toBe(2)
  })

  it('a click on another control mid-window is its own step, and closes the window', () => {
    store().patchChain({ gainDb: 1 }, 'gain')
    store().patchChain({ deEss: true })
    store().patchChain({ gainDb: 2 }, 'gain')
    expect(steps()).toBe(3)
  })

  it('a drag after undo records a fresh step', () => {
    store().patchChain({ gainDb: 1 }, 'gain')
    store().undo()
    store().patchChain({ gainDb: 2 }, 'gain')
    expect(steps()).toBe(1)
    store().undo()
    store().redo()
    store().patchChain({ gainDb: 3 }, 'gain')
    expect(steps()).toBe(2)
  })

  it('a second-track slider drag is one step too', () => {
    const track: SecondaryTrack = {
      filePath: '/a.wav',
      fileName: 'a.wav',
      role: 'music',
      gainDb: -10,
      duckUnderPrimary: true
    }
    store().setSecondaryTrack(track)
    for (const gainDb of [-9, -8, -7]) {
      store().setSecondaryTrack({ ...track, gainDb }, 'secondary:gain')
    }
    store().endGesture()
    expect(steps()).toBe(2)
    store().undo()
    expect(store().chain.secondaryTrack?.gainDb).toBe(-10)
  })
})
