import { test, expect, _electron as electron, type ElectronApplication } from '@playwright/test'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * T-109 — the shell's guards, driven in the real app: a crashed renderer comes
 * back with a plain sentence and keeps the take, a second launch does not open
 * a twin, and the window cannot be navigated away from the app.
 */

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const MAIN = path.resolve(__dirname, '../../out/main/index.js')

async function launch(userData: string): Promise<ElectronApplication> {
  const app = await electron.launch({
    args: [MAIN, `--user-data-dir=${userData}`],
    env: { ...process.env, ELECTRON_DISABLE_SANDBOX: '1' }
  })
  const page = await app.firstWindow()
  await expect(page.locator('h1', { hasText: 'imagii' })).toBeVisible({ timeout: 30_000 })
  return app
}

function freshUserData(): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'imagii-shell-'))
  writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ welcomeSeen: true }), 'utf8')
  return dir
}

test.describe('T-109 shell guards', () => {
  let userData = ''
  let app: ElectronApplication

  test.beforeEach(async () => {
    userData = freshUserData()
    app = await launch(userData)
  })

  test.afterEach(async () => {
    await app.close()
    rmSync(userData, { recursive: true, force: true })
  })

  test('a crashed renderer reloads, says so, and keeps the recording', async () => {
    const page = await app.firstWindow()
    const take = await page.evaluate(async () => {
      const api = (
        window as unknown as {
          api: {
            recording: {
              begin(): Promise<{ id: string; path: string }>
              appendChunk(id: string, chunk: Uint8Array): Promise<unknown>
            }
          }
        }
      ).api
      const started = await api.recording.begin()
      await api.recording.appendChunk(started.id, new TextEncoder().encode('footage'))
      return started.path
    })

    await app.evaluate(({ BrowserWindow, dialog }) => {
      const seen: unknown[] = []
      ;(globalThis as unknown as { seen: unknown[] }).seen = seen
      ;(dialog as unknown as { showMessageBox: unknown }).showMessageBox = async (
        _win: unknown,
        options: unknown
      ) => {
        seen.push(options)
        return { response: 0 }
      }
      BrowserWindow.getAllWindows()[0]!.webContents.forcefullyCrashRenderer()
    })

    // The dialog is raised once the recovery has run, after the reload began.
    const seenDialogs = (): Promise<{ message: string; detail: string }[]> =>
      app.evaluate(
        () => (globalThis as unknown as { seen: { message: string; detail: string }[] }).seen
      )
    await expect.poll(async () => (await seenDialogs()).length, { timeout: 30_000 }).toBe(1)

    // Asked through main: Playwright's page object does not survive the crash.
    // Time-boxed, because a script sent mid-reload is never answered.
    await expect
      .poll(
        () =>
          app.evaluate(({ BrowserWindow }) => {
            const wc = BrowserWindow.getAllWindows()[0]!.webContents
            return Promise.race([
              wc.executeJavaScript(`document.querySelector('h1')?.textContent ?? ''`),
              new Promise((resolve) => setTimeout(() => resolve(''), 1000))
            ])
          }),
        { timeout: 30_000 }
      )
      .toMatch(/imagii/i)

    const dialogs = await seenDialogs()
    expect(dialogs).toHaveLength(1)
    expect(dialogs[0]!.message).toBe('imagii had a problem and reloaded.')
    expect(dialogs[0]!.detail).toContain('go to Home and choose Restore')
    expect(dialogs[0]!.detail).toContain(take)
    expect(readFileSync(take, 'utf8')).toBe('footage')
    // The take was released, so quitting (afterEach) asks nothing and keeps it.
  })

  test('a second launch quits and leaves one window', async () => {
    await app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows()[0]!
      const counter = globalThis as unknown as { focused: number }
      counter.focused = 0
      win.focus = () => {
        counter.focused += 1
      }
    })
    const electronPath = createRequire(import.meta.url)('electron') as string
    const second = spawn(electronPath, ['--no-sandbox', MAIN, `--user-data-dir=${userData}`])
    const code = await new Promise<number | null>((resolve) => second.on('exit', resolve))
    expect(code).toBe(0)
    await expect
      .poll(() => app.evaluate(() => (globalThis as unknown as { focused: number }).focused))
      .toBe(1)
    expect(app.windows()).toHaveLength(1)
  })

  test('the window cannot be navigated away, and Copy still reaches the clipboard', async () => {
    const page = await app.firstWindow()
    const elsewhere = path.join(userData, 'other.html')
    writeFileSync(elsewhere, '<h1>not imagii</h1>', 'utf8')
    expect(existsSync(elsewhere)).toBe(true)
    // Copy first: Playwright's page stays "navigating" after a refused load.
    await page.evaluate(() => navigator.clipboard.writeText('copied by imagii'))
    expect(await app.evaluate(({ clipboard }) => clipboard.readText())).toBe('copied by imagii')

    await page.evaluate((target) => {
      window.location.href = target
    }, `file://${elsewhere}`)
    await page.waitForTimeout(1000)
    const shown = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()[0]!.webContents.executeJavaScript('location.pathname')
    )
    expect(shown).toContain('out/renderer/index.html')
  })
})
