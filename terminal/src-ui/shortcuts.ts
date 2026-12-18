import { read_chord, type KeyInfo } from './keybindings'

// 사용자가 지정한 키 조합. App 이 설정이 바뀔 때마다 알려 준다 (터미널 입력으로 새지 않게 하려고 필요하다)
let user_chords: string[] = []
// 설정 화면에서 키를 입력받는 동안에는 단축키를 모두 꺼서, 누른 키가 그대로 입력되게 한다
let capturing = false

export function set_user_chords(chords: string[]) { user_chords = chords }
export function set_capturing(value: boolean) { capturing = value }

export function is_app_shortcut(e: KeyInfo): boolean {
  if (capturing) return false
  const chord = read_chord(e)
  if (chord && user_chords.includes(chord)) return true
  if (!e.ctrlKey || e.altKey) return false
  if (e.shiftKey) return /^(KeyT|KeyW|KeyP|Digit[1-9])$/.test(e.code)
  return ['KeyF', 'Comma'].includes(e.code)
}
