import { describe, it, expect } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { RENDERER_ROOT } from './routeSources'

/**
 * T-104 / T-117 — colours come from tokens.
 *
 * A raw hex, `rgb()`, or `bg-black` resolves and looks fine, so nothing fails
 * and a retheme walks straight past it. This reads every renderer source
 * (tests and tokens.ts excluded) and every stylesheet, comments ignored.
 *
 * The one exception is DOCUMENT CONTENT (DESIGN_GUIDE "Documented raw-color
 * exceptions"): colours that end up as pixels in the user's own artwork or
 * exported video, which a chrome retheme must not silently redesign. Each is
 * listed by file and exact literal; a new one needs a new line here.
 */
const RAW =
  /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![0-9a-zA-Z_])|(?<![a-zA-Z])rgba?\(|\b(?:bg|text|border|ring|shadow|fill|stroke|from|to|via)-(?:black|white)\b/g

/** Whole files that are artwork. */
const ARTWORK_FILES = new Set([
  'modules/image-studio/templates.ts',
  'modules/references/assetCatalog.ts'
])
/** Single literals that are the user's content. */
const CONTENT_LITERALS: ReadonlyArray<readonly [string, string]> = [
  // A blank canvas is white paper, and it is what the PNG exports.
  ['modules/image-studio/state/canvasStore.ts', '#ffffff'],
  ['modules/image-studio/BlankCanvasDialog.tsx', '#ffffff'],
  // A new text overlay is burned into the exported video in this colour.
  ['modules/video-studio/TextOverlayEditor.tsx', '#ffffff']
]

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) sources(full, out)
    else if (/\.(ts|tsx|css|html)$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full)
  }
  return out
}

/** The text a program can render: string and template literals, and JSX text. */
function renderedText(file: string, text: string): string[] {
  if (/\.(css|html)$/.test(file)) return [text.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, '')]
  const ast = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
  const out: string[] = []
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteralLike(node) || ts.isJsxText(node)) out.push(node.text)
    else if (ts.isTemplateExpression(node)) {
      out.push(node.head.text, ...node.templateSpans.map((s) => s.literal.text))
    }
    ts.forEachChild(node, visit)
  }
  visit(ast)
  return out
}

function rawColors(): string[] {
  const hits: string[] = []
  const roots = sources(path.join(RENDERER_ROOT, '..'))
  for (const file of roots) {
    const rel = path.relative(RENDERER_ROOT, file).replace(/\\/g, '/')
    if (rel === 'styles/tokens.ts' || ARTWORK_FILES.has(rel)) continue
    for (const chunk of renderedText(file, readFileSync(file, 'utf8'))) {
      for (const match of chunk.match(RAW) ?? []) {
        if (CONTENT_LITERALS.some(([f, lit]) => f === rel && lit === match)) continue
        hits.push(`${rel}: ${match}`)
      }
    }
  }
  return hits
}

describe('the renderer takes its colours from tokens', () => {
  it('the scanner sees what it is meant to see', () => {
    const seen = ['#fff', 'x #f472b6', 'rgba(0,0,0,0.5)', 'shadow-[0_0_4px_rgba(1,2,3,1)]', 'bg-black/60'].map(
      (s) => s.match(RAW)?.length ?? 0
    )
    expect(seen).toEqual([1, 1, 1, 1, 1])
    expect('#/home bg-bg-base mask="black" #tutorial-mask'.match(RAW)).toBeNull()
  })

  it('has no raw hex, rgb() or black/white class outside tokens and artwork', () => {
    expect(rawColors()).toEqual([])
  })
})
