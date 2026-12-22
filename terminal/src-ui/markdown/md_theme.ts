import type { CSSProperties } from 'react'
import { md_themes, type Appearance } from '../settings'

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

// 프로필의 모양(글꼴)과 마크다운 색 테마를 문서 스타일로 바꾼다. 전경·배경을 따로 정했으면 그 색을 쓴다
export function md_style(a: Appearance, theme_name?: string): CSSProperties {
  const t = md_themes.find(x => x.value === theme_name) ?? md_themes[0]
  const bg = a.background ?? t.bg, fg = a.foreground ?? t.fg
  return {
    background: bg, color: fg,
    fontFamily: a.fontFamily, fontSize: a.fontSize, fontWeight: a.fontWeight,
    ['--md-h' as string]: a.foreground ? fg : t.h ?? fg,
    ['--md-code-fg' as string]: t.codeFg ?? 'inherit',
    ['--md-line' as string]: t.line,
    ['--md-code' as string]: t.code,
    ['--md-pre' as string]: t.pre,
    ['--md-link' as string]: t.link,
    ['--md-dim' as string]: t.dim,
    ['--md-sel' as string]: t.sel,
  }
}
