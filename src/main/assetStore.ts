import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, rename, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { MAX_IMAGE_BYTES } from './imageSave'

/**
 * T-115 — large imported pictures are stored as files, so a project holds a
 * short reference instead of megabytes of text. Named by content hash, so the
 * same picture is stored once. Never pruned: any project may point here.
 *
 * The data URL comes from the renderer, so nothing about it is trusted: the
 * extension is decided by the bytes, and the size is capped.
 */
function extensionOf(b: Buffer): string | null {
  const at = (offset: number, text: string): boolean =>
    b.subarray(offset, offset + text.length).toString('latin1') === text
  if (at(0, '\x89PNG\r\n\x1a\n')) return 'png'
  if (at(0, '\xff\xd8\xff')) return 'jpg'
  if (at(0, 'GIF8')) return 'gif'
  if (at(0, 'RIFF') && at(8, 'WEBP')) return 'webp'
  if (at(0, 'BM')) return 'bmp'
  if (at(4, 'ftypavif') || at(4, 'ftypavis')) return 'avif'
  if (/^(?:\uFEFF)?\s*<(?:\?xml|svg|!--|!DOCTYPE svg)/i.test(b.subarray(0, 256).toString('utf8'))) {
    return 'svg'
  }
  return null
}

export async function storeImageAsset(userData: string, dataUrl: unknown): Promise<string> {
  if (typeof dataUrl !== 'string') throw new Error('image data must be a string')
  const comma = dataUrl.indexOf(',')
  if (!dataUrl.startsWith('data:') || !dataUrl.slice(0, comma).endsWith(';base64')) {
    throw new Error('image data is not a base64 data URL')
  }
  if (dataUrl.length - comma > Math.ceil((MAX_IMAGE_BYTES * 4) / 3) + 4) {
    throw new Error('image is too large')
  }
  const bytes = Buffer.from(dataUrl.slice(comma + 1), 'base64')
  const ext = extensionOf(bytes)
  if (ext === null) throw new Error('image data is not a picture imagii knows')

  const dir = path.join(userData, 'projects', 'assets')
  const hash = createHash('sha256').update(bytes).digest('hex').slice(0, 32)
  const file = path.join(dir, `${hash}.${ext}`)
  if (existsSync(file)) return file
  await mkdir(dir, { recursive: true })
  // Temp then rename: a half-written file must never carry the hash's name.
  await writeFile(`${file}.tmp`, bytes)
  await rename(`${file}.tmp`, file)
  return file
}
