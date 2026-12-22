import { createScanner, format, parse, SyntaxKind, type Edit, type ParseError } from 'jsonc-parser'

export type Indent = string

function apply_edits(text: string, edits: Edit[]): string {
  const sorted = edits.slice(0).sort((a, b) => a.offset - b.offset || a.length - b.length)
  const parts: string[] = []
  let at = 0
  for (const e of sorted) {
    if (e.offset < at) throw new Error('Overlapping edit')
    parts.push(text.slice(at, e.offset), e.content)
    at = e.offset + e.length
  }
  parts.push(text.slice(at))
  return parts.join('')
}

export function has_comment(text: string): boolean {
  const scanner = createScanner(text, false)
  for (let kind = scanner.scan(); kind !== SyntaxKind.EOF; kind = scanner.scan()) {
    if (kind === SyntaxKind.LineCommentTrivia || kind === SyntaxKind.BlockCommentTrivia) return true
  }
  return false
}

type Span = { from: number; to: number }
export function split_records(text: string): Span[] {
  const scanner = createScanner(text, true)
  const out: Span[] = []
  let depth = 0
  let from = -1
  for (let kind = scanner.scan(); kind !== SyntaxKind.EOF; kind = scanner.scan()) {
    const at = scanner.getTokenOffset()
    const end = at + scanner.getTokenLength()
    if (from < 0) from = at
    if (kind === SyntaxKind.OpenBraceToken || kind === SyntaxKind.OpenBracketToken) depth++
    else if (kind === SyntaxKind.CloseBraceToken || kind === SyntaxKind.CloseBracketToken) depth = Math.max(0, depth - 1)
    if (depth === 0 && kind !== SyntaxKind.CommaToken && kind !== SyntaxKind.ColonToken) { out.push({ from, to: end }); from = -1 }
  }
  if (from >= 0) out.push({ from, to: text.length })
  return out
}

function first_error(text: string): number {
  const check = (src: string, base: number) => {
    const errors: ParseError[] = []
    parse(src, errors, { allowTrailingComma: true })
    return errors.length ? text.slice(0, base + errors[0].offset).split('\n').length : 0
  }
  for (const r of split_records(text)) {
    const line = check(text.slice(r.from, r.to), r.from)
    if (line) return line
  }
  return 0
}

export function check_json(text: string): string {
  if (!text.trim()) return ''
  const line = first_error(text)
  return line ? `JSON error (Ln ${line})` : ''
}

function map_records(text: string, fn: (src: string) => string): string {
  const parts = split_records(text).map(r => fn(text.slice(r.from, r.to)))
  const multi = parts.some(p => p.includes('\n'))
  return parts.join(multi ? '\n\n' : '\n') + (text.endsWith('\n') && parts.length ? '\n' : '')
}

export function format_json(text: string, indent: Indent): string {
  if (split_records(text).length > 1) return map_records(text, src => format_json(src, indent))
  const edits = format(text, undefined, { tabSize: indent === 'tab' ? 4 : Number(indent), insertSpaces: indent !== 'tab', eol: '\n' })
  const out = apply_edits(text, edits)
  return text.endsWith('\n') && !out.endsWith('\n') ? out + '\n' : out
}

export function minify_json(text: string): string {
  const bad = check_json(text)
  if (bad) throw new Error(bad)
  if (split_records(text).length > 1) return map_records(text, src => minify_json(src))
  const scanner = createScanner(text, true)
  let out = ''
  for (let kind = scanner.scan(); kind !== SyntaxKind.EOF; kind = scanner.scan()) {
    out += text.substr(scanner.getTokenOffset(), scanner.getTokenLength())
  }
  return out + (text.endsWith('\n') ? '\n' : '')
}

