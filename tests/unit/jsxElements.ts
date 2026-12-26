import { readFileSync, readdirSync, statSync } from 'node:fs'
import path from 'node:path'
import ts from 'typescript'
import { RENDERER_ROOT } from './routeSources'

/**
 * T-116: every JSX element the renderer declares, read from the syntax tree.
 * The unit layer has no DOM, so markup rules ("every input has a name", "no
 * hand-drawn progress bar") are checked against the source.
 */
export interface JsxSeen {
  /** Path relative to src/renderer/src, forward slashes. */
  file: string
  line: number
  tag: string
  /** Attribute name to its source text; a spread is under '...'. */
  attrs: Record<string, string>
  /** Tag names of the enclosing elements, nearest first. */
  ancestors: string[]
}

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name)
    if (statSync(full).isDirectory()) files(full, out)
    else if (name.endsWith('.tsx') && !name.endsWith('.test.tsx')) out.push(full)
  }
  return out
}

function attributes(node: ts.JsxOpeningLikeElement, ast: ts.SourceFile): Record<string, string> {
  const out: Record<string, string> = {}
  for (const a of node.attributes.properties) {
    if (ts.isJsxAttribute(a)) out[a.name.getText(ast)] = a.initializer?.getText(ast) ?? 'true'
    else out['...'] = a.getText(ast)
  }
  return out
}

export function jsxElements(): JsxSeen[] {
  const seen: JsxSeen[] = []
  for (const full of files(RENDERER_ROOT)) {
    const ast = ts.createSourceFile(full, readFileSync(full, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX)
    const visit = (node: ts.Node, ancestors: string[]): void => {
      let next = ancestors
      const opening = ts.isJsxElement(node)
        ? node.openingElement
        : ts.isJsxSelfClosingElement(node)
          ? node
          : null
      if (opening) {
        const tag = opening.tagName.getText(ast)
        seen.push({
          file: path.relative(RENDERER_ROOT, full).replace(/\\/g, '/'),
          line: ast.getLineAndCharacterOfPosition(opening.getStart()).line + 1,
          tag,
          attrs: attributes(opening, ast),
          ancestors
        })
        next = [tag, ...ancestors]
      }
      ts.forEachChild(node, (child) => visit(child, next))
    }
    visit(ast, [])
  }
  return seen
}

export const where = (e: JsxSeen): string => `${e.file}:${e.line} <${e.tag}>`
