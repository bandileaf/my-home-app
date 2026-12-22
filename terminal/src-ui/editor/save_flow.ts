import { SyntaxKind, createScanner } from 'jsonc-parser'
import { write_text_file } from '../bridge'
import { confirm_box } from '../confirm'

export const encodings = [
  { value: 'utf-8', label: 'UTF-8' },
  { value: 'utf-16le', label: 'UTF-16 LE' },
  { value: 'utf-16be', label: 'UTF-16 BE' },
  { value: 'cp949', label: 'CP949 (한국어)' },
  { value: 'ascii', label: 'ASCII' },
  { value: 'shift_jis', label: 'Shift_JIS (일본어)' },
  { value: 'gbk', label: 'GBK (중국어 간체)' },
  { value: 'big5', label: 'Big5 (중국어 번체)' },
  { value: 'windows-1252', label: 'Latin-1 (Windows-1252)' },
] as const

export const encoding_label = (value: string) => encodings.find(e => e.value === value)?.label ?? value
// 이 인코딩으로 읽을 때 쓰는 이름. ASCII 파일은 UTF-8 로 읽으면 그대로 읽힌다
export const read_encoding = (value: string) => value === 'ascii' ? 'utf-8' : value
// UTF-16 은 항상 BOM 을 붙이고, 다른 인코딩으로 바꾸면 BOM 을 없앤다 (UTF-8 BOM 은 열 때 있었던 대로)
export const bom_for = (encoding: string, current: boolean) => encoding.startsWith('utf-16') ? true : encoding === 'utf-8' ? current : false

const non_ascii = /[^\x00-\x7f]/g
export const count_non_ascii = (text: string) => (text.match(/[^\x00-\x7f]/gu) ?? []).length

// JSON: 문자열 안의 글자는 \uXXXX 로(뜻은 그대로), 주석 같은 그 밖의 글자는 ? 로 바꾼다
export function to_ascii_json(text: string): string {
  const scanner = createScanner(text, false)
  let out = ''
  let at = 0
  for (let kind = scanner.scan(); kind !== SyntaxKind.EOF; kind = scanner.scan()) {
    const start = scanner.getTokenOffset()
    const piece = text.slice(start, start + scanner.getTokenLength())
    out += text.slice(at, start)
    out += kind === SyntaxKind.StringLiteral
      ? piece.replace(non_ascii, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
      : piece.replace(/[^\x00-\x7f]/gu, '?')
    at = start + piece.length
  }
  return out + text.slice(at)
}
export const to_ascii_text = (text: string) => text.replace(/[^\x00-\x7f]/gu, '?')

export type SaveMeta = { path: string; encoding: string; eol: 'crlf' | 'lf'; bom: boolean; json: boolean }
export type Saved = { text: string; encoding: string; bom: boolean }

// 저장한다. 표현할 수 없는 글자가 있으면 사용자에게 묻고, 취소하면 null. 실제로 쓴 글(ASCII 로 바꾼 경우 달라질 수 있음)을 돌려준다
export async function save_text(text: string, m: SaveMeta): Promise<Saved | null> {
  let out = text
  let encoding = m.encoding
  let bom = m.bom
  if (encoding === 'ascii') {
    const n = count_non_ascii(text)
    if (n > 0) {
      const how = m.json ? '문자열 안의 글자는 \\uXXXX 로, 그 밖의 글자는 ? 로' : '?로'
      if (!await confirm_box(`ASCII 로 표현할 수 없는 글자가 ${n}개 있습니다. ${how} 바꿔 저장할까요? (화면의 글도 같이 바뀝니다)`, '저장')) return null
      out = m.json ? to_ascii_json(text) : to_ascii_text(text)
    }
  }
  try {
    await write_text_file(m.path, out, encoding, m.eol, bom)
  } catch (e) {
    if (!String(e).startsWith('UNMAPPABLE') || encoding === 'utf-8') throw e
    if (!await confirm_box(`${encoding_label(encoding)} 로 표현할 수 없는 글자가 있습니다. UTF-8 로 저장할까요?`, '저장')) return null
    encoding = 'utf-8'
    bom = false
    await write_text_file(m.path, out, encoding, m.eol, bom)
  }
  return { text: out, encoding, bom }
}
