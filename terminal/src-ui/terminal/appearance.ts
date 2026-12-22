import type { ITheme } from '@xterm/xterm'
import type { Appearance } from '../settings'
import { schemes } from './theme'

export function resolve_theme(a: Appearance): ITheme {
  const base = schemes[a.scheme]
  return {
    ...base,
    foreground: a.foreground ?? base.foreground,
    background: a.background ?? base.background,
    overviewRulerBorder: a.background ?? base.background,
    selectionBackground: (a.selectionBackground ?? base.selectionBackground ?? '#ffffff') + '60',
  }
}
