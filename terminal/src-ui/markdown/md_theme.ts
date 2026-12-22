import type { CSSProperties } from 'react'
import { type Appearance } from '../settings'
import { find_md_theme } from '../themes'

// 프로필의 모양(글꼴)과 마크다운 색 테마를 문서 스타일로 바꾼다. 전경·배경을 따로 정했으면 그 색을 쓴다
export function md_style(a: Appearance, theme_name?: string): CSSProperties {
  const t = find_md_theme(theme_name)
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
