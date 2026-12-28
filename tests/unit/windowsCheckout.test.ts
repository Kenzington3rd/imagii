import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'

/**
 * T-147 — the release is built on Windows and written on Linux.
 *
 * `FixWizard.tsx` beside `fixWizard.ts` is two files here and one import there,
 * so the 1.6.0 release build stopped at the typecheck.
 */

const ROOT = path.resolve(__dirname, '../..')

/** Groups of files an import cannot tell apart when case is ignored. */
function clashes(files: string[]): string[][] {
  const byName = new Map<string, string[]>()
  for (const file of files) {
    const name = file.replace(/\.(tsx?|jsx?|mjs|cjs)$/, '').toLowerCase()
    byName.set(name, [...(byName.get(name) ?? []), file])
  }
  return [...byName.values()].filter((group) => group.length > 1)
}

describe('the source survives a Windows checkout', () => {
  const files = ['src', 'tests'].flatMap((dir) =>
    readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' }).map((f) =>
      path.join(dir, f)
    )
  )

  it('no two modules differ only by capital letters or extension', () => {
    expect(files.length).toBeGreaterThan(300)
    expect(clashes(files)).toEqual([])
  })

  it('discriminates: it catches the pair that stopped the 1.6.0 build', () => {
    expect(clashes(['a/FixWizard.tsx', 'a/fixWizard.ts', 'a/fixWizard.test.ts'])).toEqual([
      ['a/FixWizard.tsx', 'a/fixWizard.ts']
    ])
  })

  it('files are checked out with LF, so source-reading tests see the same text', () => {
    expect(readFileSync(path.join(ROOT, '.gitattributes'), 'utf8')).toMatch(/^\* text=auto eol=lf$/m)
  })
})
