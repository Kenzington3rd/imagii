import { mkdirSync, unlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { nanoid } from 'nanoid'
import type { TextFileFor } from './filters'

/**
 * T-107: the files drawtext reads its text from, for one ffmpeg run.
 * `buildVideoFilter` asks for paths through `textFile`; `write` puts them on
 * disk just before the spawn and `remove` takes them away afterwards. The
 * folder is one the startup sweep already empties.
 */
export function createTextFiles(): {
  textFile: TextFileFor
  write: () => void
  remove: () => void
} {
  const dir = path.join(tmpdir(), 'imagii-export')
  const files = new Map<string, string>()
  return {
    textFile: (text) => {
      const file = path.join(dir, `${nanoid()}.txt`)
      files.set(file, text)
      return file
    },
    write: () => {
      if (files.size > 0) mkdirSync(dir, { recursive: true })
      for (const [file, text] of files) writeFileSync(file, text, 'utf8')
    },
    remove: () => {
      for (const file of files.keys()) {
        try {
          unlinkSync(file)
        } catch {
          /* already gone; the startup sweep covers a locked one */
        }
      }
    }
  }
}
