import type { ITheme } from '@xterm/xterm'
import type { Appearance } from '../settings'
import { schemes } from './theme'

export function resolve_theme(a: Appearance): ITheme {
  const base = schemes[a.scheme]
  return {
    ...base,
    foreground: a.foreground ?? base.foreground,
    background: a.background ?? base.background,
    // 스크롤바 굵기를 정하면 xterm 이 바 왼쪽에 테두리 선을 그린다(기본 흰색). 배경색으로 칠해 보이지 않게 한다
    overviewRulerBorder: a.background ?? base.background,
    // 선택 영역 아래 글자가 보이도록 반투명하게 쓴다
    selectionBackground: (a.selectionBackground ?? base.selectionBackground ?? '#ffffff') + '60',
  }
}
