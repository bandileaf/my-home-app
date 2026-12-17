type KeyInfo = Pick<KeyboardEvent, 'ctrlKey' | 'shiftKey' | 'altKey' | 'code'>

export function is_app_shortcut(e: KeyInfo): boolean {
  if (!e.ctrlKey || e.altKey) return false
  if (e.shiftKey) return /^(KeyT|KeyW|KeyP|Digit[1-9])$/.test(e.code)
  return ['KeyF', 'Comma', 'Equal', 'Minus', 'Digit0'].includes(e.code)
}
