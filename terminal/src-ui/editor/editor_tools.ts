import { applyEdits, createScanner, format, parse, SyntaxKind, type ParseError } from 'jsonc-parser'
import { Decoration, EditorView, MatchDecorator, ViewPlugin, foldable, foldEffect, foldService, unfoldAll, type DecorationSet, type EditorState, type ViewUpdate } from 'codemirror'

export type Indent = '2' | '4' | 'tab'
const indent_text = (indent: Indent) => indent === 'tab' ? '\t' : ' '.repeat(Number(indent))

// JSON 문법 색칠은 주석을 모른다. JSONC 의 // 와 한 줄짜리 /* */ 주석에 색을 입힌다 (문자열 안의 // 는 건너뛴다)
const comment_mark = Decoration.mark({ class: 'ed-comment' })
const comment_matcher = new MatchDecorator({
  regexp: /"(?:[^"\\\n]|\\.)*"|\/\/.*|\/\*.*?\*\//g,
  decoration: match => match[0].startsWith('"') ? null : comment_mark,
})
export const jsonc_comments = ViewPlugin.fromClass(class {
  decorations: DecorationSet
  constructor(view: EditorView) { this.decorations = comment_matcher.createDeco(view) }
  update(update: ViewUpdate) { this.decorations = comment_matcher.updateDeco(update, this.decorations) }
}, { decorations: plugin => plugin.decorations })

// 들여쓰기가 있는 텍스트(.txt, .log)에서 들여쓴 덩어리를 접는다. JSON 은 문법에 맞춰 접으므로 쓰지 않는다
export const indent_fold = foldService.of((state: EditorState, from: number) => {
  const width = (text: string) => /^[ \t]*/.exec(text)![0].length
  const line = state.doc.lineAt(from)
  if (!line.text.trim()) return null
  const base = width(line.text)
  let end: number | null = null
  for (let n = line.number + 1; n <= state.doc.lines; n++) {
    const next = state.doc.line(n)
    if (!next.text.trim()) continue
    if (width(next.text) <= base) break
    end = next.to
  }
  return end === null ? null : { from: line.to, to: end }
})

// 가장 바깥을 0단계로 보고, level 단계부터 안쪽 덩어리를 모두 접는다 (펼친 채로 두는 것은 level 미만)
export function fold_to_level(view: EditorView, level: number) {
  const { state } = view
  const ends: number[] = []
  const effects: unknown[] = []
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n)
    while (ends.length && ends[ends.length - 1] < line.from) ends.pop()
    const range = foldable(state, line.from, line.to)
    if (!range) continue
    if (ends.length >= level) effects.push(foldEffect.of(range))
    ends.push(range.to)
  }
  unfoldAll(view)
  if (effects.length) view.dispatch({ effects })
}

export function has_comment(text: string): boolean {
  const scanner = createScanner(text, false)
  for (let kind = scanner.scan(); kind !== SyntaxKind.EOF; kind = scanner.scan()) {
    if (kind === SyntaxKind.LineCommentTrivia || kind === SyntaxKind.BlockCommentTrivia) return true
  }
  return false
}

// .jsonl/.ndjson 은 JSON 값이 여러 개 이어진 파일이다. 줄 바꿈으로만 나뉘는 것이 아니라 값 하나가 여러 줄에 걸쳐도 되므로,
// 바깥 괄호가 닫힐 때까지를 한 레코드로 본다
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

// 레코드마다 문법을 확인하고, 틀린 것이 있으면 그 레코드가 시작하는 줄을 알려 준다
function first_error(text: string, lines: boolean): number {
  const check = (src: string, base: number) => {
    const errors: ParseError[] = []
    parse(src, errors, { allowTrailingComma: true })
    return errors.length ? text.slice(0, base + errors[0].offset).split('\n').length : 0
  }
  if (!lines) return check(text, 0)
  for (const r of split_records(text)) {
    const line = check(text.slice(r.from, r.to), r.from)
    if (line) return line
  }
  return 0
}

export function check_json(text: string, lines = false): string {
  if (!text.trim()) return ''
  const line = first_error(text, lines)
  return line ? `JSON error (Ln ${line})` : ''
}

// 레코드(lines)별로 함수를 적용해 다시 잇는다. 레코드가 여러 줄이면 빈 줄로, 모두 한 줄이면 줄 바꿈으로 구분한다
function map_records(text: string, fn: (src: string) => string): string {
  const parts = split_records(text).map(r => fn(text.slice(r.from, r.to)))
  const multi = parts.some(p => p.includes('\n'))
  return parts.join(multi ? '\n\n' : '\n') + (text.endsWith('\n') && parts.length ? '\n' : '')
}

// 주석과 줄 배치는 그대로 두고 들여쓰기만 맞춘다
export function format_json(text: string, indent: Indent, lines = false): string {
  if (lines) return map_records(text, src => format_json(src, indent))
  const edits = format(text, undefined, { tabSize: indent === 'tab' ? 4 : Number(indent), insertSpaces: indent !== 'tab', eol: '\n' })
  const out = applyEdits(text, edits)
  // 정리하면서 파일 끝의 줄바꿈이 사라지지 않게 한다
  return text.endsWith('\n') && !out.endsWith('\n') ? out + '\n' : out
}

// 줄바꿈·공백·주석을 모두 지워 한 줄로 만든다. 값은 원래 글자 그대로 두고(숫자 모양을 바꾸지 않는다), 문법 오류가 있으면 던진다.
// 주석이 있으면 한 줄로 합칠 수 없어 지워지므로 호출한 쪽에서 has_comment 로 먼저 알린다
export function minify_json(text: string, lines = false): string {
  if (lines) {
    const bad = check_json(text, true)
    if (bad) throw new Error(bad)
    return map_records(text, src => minify_json(src))
  }
  const errors: ParseError[] = []
  parse(text, errors, { allowTrailingComma: true })
  if (errors.length) throw new Error(check_json(text))
  const scanner = createScanner(text, true)
  let out = ''
  for (let kind = scanner.scan(); kind !== SyntaxKind.EOF; kind = scanner.scan()) {
    out += text.substr(scanner.getTokenOffset(), scanner.getTokenLength())
  }
  return out + (text.endsWith('\n') ? '\n' : '')
}

function sort_keys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sort_keys)
  if (value && typeof value === 'object') {
    const source = value as Record<string, unknown>
    return Object.fromEntries(Object.keys(source).sort((a, b) => a < b ? -1 : a > b ? 1 : 0).map(k => [k, sort_keys(source[k])]))
  }
  return value
}

// 모든 객체의 키를 이름순으로 정렬한다. 주석은 다시 쓰면서 사라지므로 호출한 쪽에서 has_comment 로 먼저 알린다
export function sort_json_keys(text: string, indent: Indent, lines = false): string {
  if (lines) {
    const bad = check_json(text, true)
    if (bad) throw new Error(bad)
    // 한 줄이던 레코드는 한 줄로, 여러 줄이던 레코드는 여러 줄로 둔다
    return map_records(text, src => {
      const value = sort_keys(parse(src, [], { allowTrailingComma: true }))
      return src.includes('\n') ? JSON.stringify(value, null, indent_text(indent)) : JSON.stringify(value)
    })
  }
  const errors: ParseError[] = []
  const value = parse(text, errors, { allowTrailingComma: true })
  if (errors.length) throw new Error(check_json(text))
  return JSON.stringify(sort_keys(value), null, indent_text(indent)) + (text.endsWith('\n') ? '\n' : '')
}

const by_name = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

export type LineOp = 'asc' | 'desc'
// 선택한 줄들(선택이 없으면 문서 전체)을 정렬한다
export function change_lines(view: EditorView, op: LineOp) {
  const { doc, selection } = view.state
  const sel = selection.main
  const from = sel.empty ? 0 : doc.lineAt(sel.from).from
  const to = sel.empty ? doc.length : doc.lineAt(sel.to).to
  const lines = doc.sliceString(from, to).split('\n')
  // 문서 끝의 줄바꿈은 정렬에 끼지 않고 그대로 끝에 남긴다
  const tail = to === doc.length && lines.length > 1 && lines[lines.length - 1] === '' ? lines.pop() : undefined
  const out = [...lines].sort((a, b) => op === 'asc' ? by_name(a, b) : by_name(b, a))
  if (tail !== undefined) out.push(tail)
  view.dispatch({ changes: { from, to, insert: out.join('\n') } })
}
