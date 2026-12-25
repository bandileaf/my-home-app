export const DEFAULT_LINK_KEY = 'ControlLeft'
export const DEFAULT_COPY_KEY = 'AltLeft'

const RESERVED_KEYS = new Set([
  'Escape', 'Enter', 'NumpadEnter', 'Backspace', 'Delete', 'Space', 'Tab',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Home', 'End', 'PageUp', 'PageDown',
])

const MODIFIER_NAMES: Record<string, string> = { Control: 'Ctrl', Alt: 'Alt', Shift: 'Shift', Meta: 'Win' }

export function format_key(code: string): string {
  const side = /^(Control|Alt|Shift|Meta)(Left|Right)$/.exec(code)
  if (side) return `${side[2]} ${MODIFIER_NAMES[side[1]]}`
  if (code.startsWith('Key')) return code.slice(3)
  if (code.startsWith('Digit')) return code.slice(5)
  return code
}

export function check_key(code: string, other_code: string, other_name: string): string | null {
  if (RESERVED_KEYS.has(code)) return `${format_key(code)} is already used by the app`
  if (code === other_code) return `${format_key(code)} is already used for ${other_name}`
  return null
}

export function is_editable_target(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || !el.tagName) return false
  return el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable
}
