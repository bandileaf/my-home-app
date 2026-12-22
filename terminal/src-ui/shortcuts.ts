import { createContext, useContext } from 'react'
import { canonical_chord, is_bare_chord, match_fixed, read_chord, type KeyInfo } from './keybindings'

export interface ShortcutState {
  user_chords: string[]
  released_chords: string[]
  capturing: boolean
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
  return match_fixed(e) !== null
}
