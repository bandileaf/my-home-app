
export type KeyInfo = Pick<KeyboardEvent, 'ctrlKey' | 'shiftKey' | 'altKey' | 'code'>

export type ActionDef = { id: string; name: string; fallback: string; os?: boolean }

export const actions: ActionDef[] = [
  { id: 'nextTab', name: '다음 탭으로 이동', fallback: 'ctrl+Tab' },
  { id: 'scrollBottom', name: '맨 아래로 스크롤', fallback: 'End' },
  { id: 'clearBuffer', name: '화면 지우기', fallback: 'alt+Delete' },
  { id: 'fontIncrease', name: '글꼴 크기 늘리기', fallback: 'ctrl+Equal' },
  { id: 'fontDecrease', name: '글꼴 크기 줄이기', fallback: 'ctrl+Minus' },
  { id: 'fontReset', name: '글꼴 크기 초기화', fallback: 'ctrl+Digit0' },
  { id: 'commandPalette', name: '명령 팔레트 열기', fallback: 'alt+Space' },
  { id: 'quickPalette', name: '빠른 팔레트 열기 (자동 완성)', fallback: 'ctrl+Space' },
  { id: 'nextMonitor', name: '다음 모니터로 이동', fallback: 'meta+shift+ArrowRight', os: true },
  { id: 'prevMonitor', name: '이전 모니터로 이동', fallback: 'meta+shift+ArrowLeft', os: true },
]

export const terminal_actions = ['scrollBottom', 'clearBuffer']

export type FixedAction = 'closeTab' | 'openProfile' | 'find' | 'settings'
type FixedShortcut = { chord: string; name: string; action?: FixedAction; index?: number }
const fixed_shortcuts: FixedShortcut[] = [
  { chord: 'ctrl+shift+KeyW', name: '현재 탭 닫기', action: 'closeTab' },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => ({ chord: `ctrl+shift+Digit${n}`, name: `${n}번째 프로필로 새 탭 열기`, action: 'openProfile' as const, index: n - 1 })),
  { chord: 'ctrl+KeyF', name: '찾기', action: 'find' },
  { chord: 'ctrl+Comma', name: '설정 열기', action: 'settings' },
  { chord: 'ctrl+KeyC', name: '복사 / 실행 중단' },
  { chord: 'ctrl+KeyV', name: '붙여넣기' },
]

export function match_fixed(e: KeyInfo): { action: FixedAction; index: number } | null {
  const chord = read_chord(e)
  const hit = chord ? fixed_shortcuts.find(f => f.action && f.chord === chord) : undefined
  return hit?.action ? { action: hit.action, index: hit.index ?? 0 } : null
}

export function fixed_label(action: FixedAction): string {
  const hit = fixed_shortcuts.find(f => f.action === action)
  return hit ? format_chord(hit.chord).replace(/ \+ /g, '+') : ''
}

const modifier_codes = /^(Control|Alt|Shift|Meta|OS)(Left|Right)$/

export function read_chord(e: KeyInfo): string | null {
  if (!e.code || modifier_codes.test(e.code)) return null
  return [e.ctrlKey && 'ctrl', e.altKey && 'alt', e.shiftKey && 'shift', e.code].filter(Boolean).join('+')
}

const bare_keys = /^(End|Home|PageUp|PageDown|F([1-9]|1[0-2]))$/

export function is_valid_chord(chord: string): boolean {
  const parts = chord.split('+')
  const key = parts[parts.length - 1]
  const mods = parts.slice(0, -1)
  if (!/^[A-Za-z0-9]+$/.test(key) || modifier_codes.test(key)) return false
  if (mods.some(m => !['ctrl', 'alt', 'shift'].includes(m)) || new Set(mods).size !== mods.length) return false
  if (mods.length === 0) return bare_keys.test(key)
  return mods.includes('ctrl') || mods.includes('alt')
}

export function is_bare_chord(chord: string): boolean {
  return !!chord && !/(^|\+)(ctrl|alt)\+/.test(chord)
}

const aliases: Record<string, string> = {
  'ctrl+shift+Equal': 'ctrl+Equal', 'ctrl+NumpadAdd': 'ctrl+Equal', 'ctrl+shift+NumpadAdd': 'ctrl+Equal',
  'ctrl+NumpadSubtract': 'ctrl+Minus', 'ctrl+shift+NumpadSubtract': 'ctrl+Minus',
}
export const canonical_chord = (chord: string) => aliases[chord] ?? chord

const key_labels: Record<string, string> = {
  ArrowRight: '→', ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓',
  Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Semicolon: ';', Quote: "'", Backquote: '`',
  BracketLeft: '[', BracketRight: ']', Equal: '+', Minus: '-', Space: 'Space',
  PageUp: 'Page Up', PageDown: 'Page Down',
}

export function format_chord(chord: string): string {
  if (!chord) return ''
  return chord.split('+').map(part => {
    if (part === 'ctrl') return 'Ctrl'
    if (part === 'alt') return 'Alt'
    if (part === 'shift') return 'Shift'
    if (part === 'meta') return 'Win'
    if (key_labels[part]) return key_labels[part]
    if (/^Key[A-Z]$/.test(part)) return part.slice(3)
    if (/^Digit\d$/.test(part)) return part.slice(5)
    if (/^Numpad/.test(part)) return '숫자 ' + part.slice(6)
    return part
  }).join(' + ')
}

export type Bindings = Record<string, string>

export function resolve_bindings(saved: Bindings | undefined, defs: ActionDef[] = actions): Bindings {
  const out: Bindings = {}
  for (const a of defs) {
    const v = saved?.[a.id]
    out[a.id] = v === '' ? '' : typeof v === 'string' && is_valid_chord(v) ? v : a.fallback
  }
  return out
}

export type Conflict = { kind: 'fixed'; name: string } | { kind: 'binding'; id: string; name: string }

function find_conflict(chord: string, bindings: Bindings, except: string, defs: ActionDef[] = actions): Conflict | null {
  const fixed = fixed_shortcuts.find(f => f.chord === chord)
  if (fixed) return { kind: 'fixed', name: fixed.name }
  const other = defs.find(a => a.id !== except && bindings[a.id] === chord)
  return other ? { kind: 'binding', id: other.id, name: other.name } : null
}

type Assignment =
  | { ok: true; bindings: Bindings }
  | { ok: false; conflict: Conflict }

export function assign_chord(bindings: Bindings, id: string, chord: string, steal = false, defs: ActionDef[] = actions): Assignment {
  if (chord === '') return { ok: true, bindings: { ...bindings, [id]: '' } }
  const conflict = find_conflict(chord, bindings, id, defs)
  if (conflict && (conflict.kind === 'fixed' || !steal)) return { ok: false, conflict }
  const next = { ...bindings, [id]: chord }
  if (conflict && conflict.kind === 'binding') next[conflict.id] = ''
  return { ok: true, bindings: next }
}

export function match_action(e: KeyInfo, bindings: Bindings): string | null {
  const chord = read_chord(e)
  if (!chord) return null
  return Object.keys(bindings).find(id => bindings[id] === chord)
    ?? Object.keys(bindings).find(id => bindings[id] === canonical_chord(chord)) ?? null
}
