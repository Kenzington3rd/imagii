import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'

/**
 * T-109 — the shell's guards, pinned by reading the source. Each one is a
 * line that a refactor could drop without any other test noticing: nothing
 * in the unit layer launches Electron, and a spellchecker quietly fetching a
 * dictionary looks exactly like a working app.
 */

const root = path.resolve(__dirname, '../..')
const read = (file: string): string => readFileSync(path.join(root, file), 'utf8')

const main = read('src/main/index.ts')
const html = read('src/renderer/index.html')
const builder = read('electron-builder.yml')
const csp = /Content-Security-Policy" content="([^"]*)"/.exec(html)?.[1] ?? ''

describe('main process (src/main/index.ts)', () => {
  it('turns the spellchecker off, so no dictionary is ever downloaded', () => {
    expect(main).toContain('spellcheck: false')
    expect(main).toContain('session.defaultSession.setSpellCheckerEnabled(false)')
    // The one that works: with the two above and a language still set, Electron
    // fetched en-us-10-1.bdic from redirector.gvt1.com on every launch.
    expect(main).toContain('session.defaultSession.setSpellCheckerLanguages([])')
  })

  it('runs one instance and brings the existing window forward', () => {
    expect(main).toContain('app.requestSingleInstanceLock()')
    expect(main).toMatch(/on\('second-instance'[\s\S]{0,300}restore\(\)[\s\S]{0,100}focus\(\)/)
  })

  it('reloads a crashed renderer, logs why, and says so', () => {
    expect(main).toMatch(/on\('render-process-gone'/)
    expect(main).toContain('details.reason')
    expect(main).toMatch(/webContents\.reload\(\)/)
    expect(main).toContain('releaseRecordingStreams()')
    expect(main).toMatch(/showMessageBox/)
    expect(main).toMatch(/on\('unresponsive'/)
  })

  it('ignores ELECTRON_RENDERER_URL in the packaged app', () => {
    expect(main).toMatch(/!app\.isPackaged\s*\?\s*process\.env\.ELECTRON_RENDERER_URL/)
    expect(main.match(/process\.env\.ELECTRON_RENDERER_URL/g)).toHaveLength(1)
  })

  it('denies navigation away from the app', () => {
    expect(main).toMatch(/on\('will-navigate'[\s\S]{0,300}preventDefault\(\)/)
  })

  it('grants only capture and clipboard-write permissions', () => {
    expect(main).toContain('setPermissionRequestHandler')
    const list = /ALLOWED_PERMISSIONS[^=]*=\s*\[([^\]]*)\]/.exec(main)?.[1] ?? ''
    expect(list.match(/'[^']+'/g)).toEqual([
      "'media'",
      "'display-capture'",
      // Without it the Copy buttons fail while still saying "Copied".
      "'clipboard-sanitized-write'"
    ])
  })

  it('removes the default menu when packaged and keeps the zoom keys', () => {
    expect(main).toMatch(/app\.isPackaged[\s\S]{0,80}Menu\.setApplicationMenu\(null\)/)
    expect(main).toContain('zoomLevelForKey')
  })

  it('sends a generic Chromium user agent', () => {
    expect(main).toContain('app.userAgentFallback =')
    expect(main).toContain('process.versions.chrome')
  })
})

describe('renderer document', () => {
  it('has a production CSP with no websocket and no plugin, base or form targets', () => {
    expect(csp).toContain("connect-src 'self' imagii-file:;")
    expect(csp).not.toContain('ws:')
    for (const directive of ["object-src 'none'", "base-uri 'none'", "form-action 'none'"]) {
      expect(csp).toContain(directive)
    }
  })

  it('sends no referrer', () => {
    expect(html).toContain('<meta name="referrer" content="no-referrer"')
  })

  it('adds ws: back for the dev server only', () => {
    const config = read('electron.vite.config.ts')
    expect(config).toContain("apply: 'serve'")
    expect(config).toContain("\"connect-src 'self' ws:\"")
  })
})

describe('what ships', () => {
  it('leaves every non-win32-x64 ffmpeg/ffprobe binary out of the build', () => {
    for (const glob of [
      '!node_modules/ffprobe-static/bin/{darwin,linux}/**',
      '!node_modules/ffprobe-static/bin/win32/ia32/**',
      // ffmpeg-static holds the one binary of the machine that installed it;
      // the extensionless name is the macOS/Linux one.
      '!node_modules/ffmpeg-static/ffmpeg'
    ]) {
      expect(builder).toContain(`- "${glob}"`)
    }
  })

  it('carries no dependency that nothing imports', () => {
    const pkg = JSON.parse(read('package.json')) as {
      dependencies: Record<string, string>
      devDependencies: Record<string, string>
    }
    const names = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    for (const name of [
      'fluent-ffmpeg',
      '@types/fluent-ffmpeg',
      'music-metadata',
      'file-type',
      'pdf-lib'
    ]) {
      expect(names).not.toContain(name)
    }
  })
})
