import type { ITheme } from '@xterm/xterm'
import type { Appearance } from '../settings'
import { schemes } from './theme'

export function resolve_theme(a: Appearance): ITheme {
  const base = schemes[a.scheme]
  return {
    ...base,
    foreground: a.foreground ?? base.foreground,
    background: a.background ?? base.background,
    // 선택 영역 아래 글자가 보이도록 반투명하게 쓴다
    selectionBackground: (a.selectionBackground ?? base.selectionBackground ?? '#ffffff') + '60',
  }
}
