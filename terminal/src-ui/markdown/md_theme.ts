import type { CSSProperties } from 'react'
import type { Appearance } from '../settings'
import { resolve_theme } from '../terminal/appearance'

function parse_hex(c: string): [number, number, number] {
  return [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)) as [number, number, number]
}
export function mix(a: string, b: string, t: number): string {
  const x = parse_hex(a), y = parse_hex(b)
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')
}
export function is_dark(c: string): boolean {
  const [r, g, b] = parse_hex(c)
  return (r * 299 + g * 587 + b * 114) / 1000 < 128
}

// 프로필의 모양(테마, 글꼴)을 마크다운 본문 스타일로 바꾼다. 제목·링크·코드·테두리 색은 테마의 글자색과 배경색에서 만든다
export function md_style(a: Appearance): CSSProperties {
  const t = resolve_theme(a)
  const bg = t.background ?? '#1e1e1e', fg = t.foreground ?? '#cccccc'
  const dark = is_dark(bg)
  const pole = dark ? '#ffffff' : '#000000'
  return {
    background: bg, color: fg,
    fontFamily: a.fontFamily, fontSize: a.fontSize, fontWeight: a.fontWeight,
    ['--md-h' as string]: mix(fg, pole, .6),
    ['--md-line' as string]: mix(bg, fg, .22),
    ['--md-code' as string]: mix(bg, fg, .12),
    ['--md-pre' as string]: mix(bg, dark ? '#000000' : fg, dark ? .25 : .06),
    ['--md-link' as string]: (dark ? t.brightBlue : t.blue) ?? '#6cb6ff',
    ['--md-dim' as string]: mix(fg, bg, .4),
  }
}
