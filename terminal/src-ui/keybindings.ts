// 키 바인딩: 바꿀 수 있는 동작(actions)과 바꿀 수 없는 고정 단축키(fixed_shortcuts)를 한 곳에서 다룬다.
// 키 조합은 'ctrl+alt+shift+<KeyboardEvent.code>' 문자열이다. 예: 'alt+ArrowRight'

export type KeyInfo = Pick<KeyboardEvent, 'ctrlKey' | 'shiftKey' | 'altKey' | 'code'>

// os: true 는 기본 키를 Windows 가 직접 처리하는 동작이다. 기본값은 안내용으로만 보여 주고, 사용자가 다른 키를 지정하면 그 키로 앱이 직접 실행한다
export type ActionDef = { id: string; name: string; fallback: string; os?: boolean }

// 바꿀 수 있는 동작. 새 동작을 넣으려면 여기에 한 줄을 더하고 App.tsx 의 run_action 에 처리를 추가한다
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

// 현재 터미널에 보내는 동작 (나머지는 App 이 직접 처리한다)
export const terminal_actions = ['scrollBottom', 'clearBuffer']

// 바꿀 수 없는 앱/터미널 단축키. 여기에 있는 조합은 바인딩으로 지정할 수 없다.
// action 이 있는 것은 앱이 가로채서 직접 처리하는 키다 (없으면 터미널·프로그램이 처리하고 충돌 검사에만 쓴다). 키를 바꾸거나 더할 때 여기 한 곳만 고치면 된다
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

/** 이 키 입력이 앱이 직접 처리하는 고정 단축키인지. 맞으면 동작과(프로필 열기는) 몇 번째인지를 돌려준다 */
export function match_fixed(e: KeyInfo): { action: FixedAction; index: number } | null {
  const chord = read_chord(e)
  const hit = chord ? fixed_shortcuts.find(f => f.action && f.chord === chord) : undefined
  return hit?.action ? { action: hit.action, index: hit.index ?? 0 } : null
}

/** 고정 단축키를 툴팁·메뉴에 보이는 글자로 (예: 'Ctrl+Shift+W') */
export function fixed_label(action: FixedAction): string {
  const hit = fixed_shortcuts.find(f => f.action === action)
  return hit ? format_chord(hit.chord).replace(/ \+ /g, '+') : '' // 툴팁·메뉴는 공백 없이 (Ctrl+Shift+W)
}

const modifier_codes = /^(Control|Alt|Shift|Meta|OS)(Left|Right)$/

/** 키 이벤트를 조합 문자열로 바꾼다. 수식키만 눌렀으면 null */
export function read_chord(e: KeyInfo): string | null {
  if (!e.code || modifier_codes.test(e.code)) return null
  return [e.ctrlKey && 'ctrl', e.altKey && 'alt', e.shiftKey && 'shift', e.code].filter(Boolean).join('+')
}

// 단독으로 지정할 수 있는 키 (글자 키는 터미널 입력을 가로채므로 제외)
const bare_keys = /^(End|Home|PageUp|PageDown|F([1-9]|1[0-2]))$/

/** 바인딩으로 쓸 수 있는 조합인지: Ctrl 또는 Alt 가 있어야 한다. 단, End·Home·Page Up/Down·F1~F12 는 단독으로도 된다 */
export function is_valid_chord(chord: string): boolean {
  const parts = chord.split('+')
  const key = parts[parts.length - 1]
  const mods = parts.slice(0, -1)
  if (!/^[A-Za-z0-9]+$/.test(key) || modifier_codes.test(key)) return false
  if (mods.some(m => !['ctrl', 'alt', 'shift'].includes(m)) || new Set(mods).size !== mods.length) return false
  if (mods.length === 0) return bare_keys.test(key)
  return mods.includes('ctrl') || mods.includes('alt')
}

/** 단독 키(Ctrl/Alt 없음)인지. 이런 키는 터미널 입력과 겹치므로 필요할 때만 가로챈다 */
export function is_bare_chord(chord: string): boolean {
  return !!chord && !/(^|\+)(ctrl|alt)\+/.test(chord)
}

// 같은 키로 보는 조합: Ctrl + + (Shift 를 누른 =, 숫자패드 +)와 Ctrl + - (숫자패드 -)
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

/** 저장된 값(빈 문자열은 '지정 안 함')에 기본값을 채운 동작별 조합. 정의에 없거나 잘못된 값은 기본값을 쓴다 */
export function resolve_bindings(saved: Bindings | undefined, defs: ActionDef[] = actions): Bindings {
  const out: Bindings = {}
  for (const a of defs) {
    const v = saved?.[a.id]
    out[a.id] = v === '' ? '' : typeof v === 'string' && is_valid_chord(v) ? v : a.fallback
  }
  return out
}

export type Conflict = { kind: 'fixed'; name: string } | { kind: 'binding'; id: string; name: string }

/** chord 가 다른 곳에서 이미 쓰이는지. except 는 지금 바꾸는 동작 자신이다 */
function find_conflict(chord: string, bindings: Bindings, except: string, defs: ActionDef[] = actions): Conflict | null {
  const fixed = fixed_shortcuts.find(f => f.chord === chord)
  if (fixed) return { kind: 'fixed', name: fixed.name }
  const other = defs.find(a => a.id !== except && bindings[a.id] === chord)
  return other ? { kind: 'binding', id: other.id, name: other.name } : null
}

type Assignment =
  | { ok: true; bindings: Bindings }
  | { ok: false; conflict: Conflict }

/** chord 를 id 에 지정한다. 충돌이 있으면 바꾸지 않고 알려 준다. steal 이 true 면 다른 바인딩의 조합을 해제하고 가져온다 */
export function assign_chord(bindings: Bindings, id: string, chord: string, steal = false, defs: ActionDef[] = actions): Assignment {
  if (chord === '') return { ok: true, bindings: { ...bindings, [id]: '' } }
  const conflict = find_conflict(chord, bindings, id, defs)
  if (conflict && (conflict.kind === 'fixed' || !steal)) return { ok: false, conflict }
  const next = { ...bindings, [id]: chord }
  if (conflict && conflict.kind === 'binding') next[conflict.id] = ''
  return { ok: true, bindings: next }
}

/** 키 이벤트가 어느 동작의 조합과 같은지 */
export function match_action(e: KeyInfo, bindings: Bindings): string | null {
  const chord = read_chord(e)
  if (!chord) return null
  return Object.keys(bindings).find(id => bindings[id] === chord)
    ?? Object.keys(bindings).find(id => bindings[id] === canonical_chord(chord)) ?? null
}
