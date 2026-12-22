import { createContext, useContext } from 'react'
import { canonical_chord, is_bare_chord, read_chord, type KeyInfo } from './keybindings'

// 앱이 가로챌 단축키를 판단하는 데 필요한 상태. 이 프로세스(창)에서 하나를 만들어 context 로 내려 준다 (모듈 전역 변수를 쓰지 않는다)
export interface ShortcutState {
  user_chords: string[]   // 사용자가 지정한 키 조합. App 이 설정이 바뀔 때마다 알려 준다 (터미널 입력으로 새지 않게 하려고 필요하다)
  released_chords: string[] // 지금 포커스된 프로필이 쓰지 않기로 한 키. 앱이 가로채지 않고 프로그램에 그대로 넘긴다
  capturing: boolean      // 설정 화면에서 키를 입력받는 동안에는 단축키를 모두 꺼서, 누른 키가 그대로 입력되게 한다
  // 단독 키(End 등)는 터미널이 위로 스크롤된 상태일 때만 가로채고, 아니면 프로그램(셸, vim 등)에 그대로 보낸다. 지금 포커스된 터미널이 알려 준다
  scrolled_up: () => boolean
}

export function create_shortcuts(): ShortcutState {
  return { user_chords: [], released_chords: [], capturing: false, scrolled_up: () => false }
}

export const ShortcutContext = createContext<ShortcutState>(create_shortcuts())
export const use_shortcuts = () => useContext(ShortcutContext)

export function is_app_shortcut(state: ShortcutState, e: KeyInfo): boolean {
  if (state.capturing) return false
  const chord = read_chord(e)
  if (chord) {
    const { user_chords, released_chords } = state
    const hit = user_chords.includes(chord) ? chord : user_chords.includes(canonical_chord(chord)) ? canonical_chord(chord) : ''
    if (hit && !released_chords.includes(hit)) return is_bare_chord(hit) ? state.scrolled_up() : true
  }
  if (!e.ctrlKey || e.altKey) return false
  if (e.shiftKey) return /^(KeyW|Digit[1-9])$/.test(e.code)
  return ['KeyF', 'Comma'].includes(e.code)
}
