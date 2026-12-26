import { describe, it, expect, vi } from 'vitest'

// Round 17 phase-4 regression: the renderer-supplied `key` for settings:get
// and settings:set must come from the SettingsKey union. A regression that
// loosens this gate would let a hostile renderer pollute electron-store
// with arbitrary keys (or shadow future legitimate ones).
//
// The settings IPC module imports `electron` at module load, so mock it
// before the dynamic import below.
vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn(), on: vi.fn() },
  app: { getVersion: () => 'test', quit: vi.fn() }
}))

const { __settingsTesting__ } = await import('./settings')
const { KNOWN_SETTINGS_KEYS, assertKnownKey } = __settingsTesting__

describe('settings known-keys validator', () => {
  it('contains every shipped SettingsKey', () => {
    // Sanity floor — if the union grows, the list above must follow. A
    // single missing key would silently lose validation for that field.
    expect(KNOWN_SETTINGS_KEYS).toContain('theme')
    expect(KNOWN_SETTINGS_KEYS).toContain('welcomeSeen')
    expect(KNOWN_SETTINGS_KEYS).toContain('export.lastOutputDir')
    expect(KNOWN_SETTINGS_KEYS).toContain('clipKit.lastOutputDir')
    // T-20: the posting diary moved out of localStorage into settings. A
    // missing entry here would make every diary read and write throw at the
    // IPC boundary instead of persisting.
    expect(KNOWN_SETTINGS_KEYS).toContain('postingDiary')
    // T-49 / T-43: two preferences that used to be forgotten between
    // launches — the watermark's corner and the Record MP4 choice. A key
    // missing here throws at the IPC boundary on both the read and the
    // write, which reads to the user as "it just doesn't remember".
    expect(KNOWN_SETTINGS_KEYS).toContain('watermarkPosition')
    expect(KNOWN_SETTINGS_KEYS).toContain('record.convertToMp4')
    // T-130: the recordings folder.
    expect(KNOWN_SETTINGS_KEYS).toContain('recordings.outputDir')
    expect(KNOWN_SETTINGS_KEYS.length).toBeGreaterThanOrEqual(18)
  })

  it('carries no key nothing reads (T-57)', () => {
    // `lastRoute` was declared in three places — the union, this allowlist,
    // and the store schema — and written or read by none. T-47 restores the
    // route from the autosave snapshot's `place` record instead, so the key
    // was a settings field the app could only ever accumulate. Deleted; this
    // pins it deleted, because a dead allowlist entry is a door left open on
    // a room nobody uses.
    expect(KNOWN_SETTINGS_KEYS).not.toContain('lastRoute')
  })

  it('has no duplicate keys', () => {
    expect(new Set(KNOWN_SETTINGS_KEYS).size).toBe(KNOWN_SETTINGS_KEYS.length)
  })

  it('validates the store schema and the allowlist against each other', async () => {
    // The gate and the on-disk schema are two lists that must not drift: a
    // key the gate accepts but the schema omits would round-trip unvalidated.
    const { __storeTesting__ } = await import('../store')
    expect(Object.keys(__storeTesting__.schema).sort()).toEqual([...KNOWN_SETTINGS_KEYS].sort())
  })

  it('accepts every known key', () => {
    for (const k of KNOWN_SETTINGS_KEYS) {
      expect(() => assertKnownKey(k)).not.toThrow()
    }
  })

  it.each(['hacker.injected', 'theme.dark', '', '__proto__', '../etc/passwd'])(
    'rejects unknown key %p',
    (k) => {
      expect(() => assertKnownKey(k)).toThrow(/not recognized/)
    }
  )

  it.each([null, undefined, 42, {}, [], true])(
    'rejects non-string key %p',
    (k) => {
      expect(() => assertKnownKey(k)).toThrow(/not recognized/)
    }
  )
})
