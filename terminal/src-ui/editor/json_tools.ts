import { createScanner, format, parse, SyntaxKind, type Edit, type ParseError } from 'jsonc-parser'

// 코드미러에 기대지 않는 JSON 계산 모음. 워커(json_worker.ts)에서도 쓰므로 화면 관련 가져오기를 넣지 않는다
export type Indent = string // 'tab' 이거나 공백 수('1'~'8')

// jsonc-parser 의 applyEdits 는 수정마다 문서 전체를 새로 만들어서 수정이 많은 큰 파일(한 줄짜리 등)에서 크기의 제곱으로 느려진다.
// 정렬된 수정을 앞에서부터 한 번에 이어 붙이는 같은 결과의 계산으로 바꾼다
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

// 레코드별로 함수를 적용해 다시 잇는다. 레코드가 여러 줄이면 빈 줄로, 모두 한 줄이면 줄 바꿈으로 구분한다
function map_records(text: string, fn: (src: string) => string): string {
  const parts = split_records(text).map(r => fn(text.slice(r.from, r.to)))
  const multi = parts.some(p => p.includes('\n'))
  return parts.join(multi ? '\n\n' : '\n') + (text.endsWith('\n') && parts.length ? '\n' : '')
}

// 주석과 줄 배치는 그대로 두고 들여쓰기만 맞춘다
// 값이 하나뿐이면 문서 전체를, 여러 개 이어진 파일(.jsonl 등)이면 레코드마다 정리한다 (레코드 사이의 주석은 지워진다)
export function format_json(text: string, indent: Indent): string {
  if (split_records(text).length > 1) return map_records(text, src => format_json(src, indent))
  const edits = format(text, undefined, { tabSize: indent === 'tab' ? 4 : Number(indent), insertSpaces: indent !== 'tab', eol: '\n' })
  const out = apply_edits(text, edits)
  // 정리하면서 파일 끝의 줄바꿈이 사라지지 않게 한다
  return text.endsWith('\n') && !out.endsWith('\n') ? out + '\n' : out
}

// 줄바꿈·공백·주석을 모두 지워 한 줄로 만든다. 값은 원래 글자 그대로 두고(숫자 모양을 바꾸지 않는다), 문법 오류가 있으면 던진다.
// 주석이 있으면 한 줄로 합칠 수 없어 지워지므로 호출한 쪽에서 has_comment 로 먼저 알린다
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

