import type { TextFile } from './bridge'
import type { Profile } from './bridge'
import { file_name, same_path } from './path_util'
import { is_leading, type Side } from './terminal/layout'

export type TabInfo = { id: number; kind: 'terminal' | 'settings' | 'markdown' | 'editor'; profileId: string; name: string; text?: string; path?: string; missing?: string
  cwd?: string // 터미널 탭이 시작할 폴더 (탭을 떼어내 연 창에서만)
  // editor 탭: 디스크에서 읽은 내용(text)과 줄 끝·BOM, 저장하지 않은 변경(dirty), 밖에서 바뀐 새 내용(external), 다시 읽기 번호(rev)
  eol?: 'crlf' | 'lf'; bom?: boolean; encoding?: string; large?: boolean; dirty?: boolean; external?: string; rev?: number }

export type State = { tabs: TabInfo[]; activeId: number; nextId: number }

export function add_terminal(state: State, profile: Profile, cwd?: string): State {
  const tab: TabInfo = { id: state.nextId, kind: 'terminal', profileId: profile.id, name: profile.name, cwd }
  return { tabs: [...state.tabs, tab], activeId: tab.id, nextId: state.nextId + 1 }
}

export function add_settings(state: State): State {
  const existing = state.tabs.find(t => t.kind === 'settings')
  if (existing) return { ...state, activeId: existing.id }
  const tab: TabInfo = { id: state.nextId, kind: 'settings', profileId: '', name: '설정' }
  return { tabs: [...state.tabs, tab], activeId: tab.id, nextId: state.nextId + 1 }
}

export function add_markdown(state: State, path: string, text: string): State {
  const name = file_name(path)
  const tab: TabInfo = { id: state.nextId, kind: 'markdown', profileId: '', name, text, path }
  return { tabs: [...state.tabs, tab], activeId: tab.id, nextId: state.nextId + 1 }
}


// 이만큼(글자 수)이 넘으면 문법 분석·접기를 끄고 일반 텍스트로 연다 (편집·찾기·저장은 그대로)
export const is_large = (text: string) => text.length > 50_000_000

export function add_editor(state: State, path: string, file: TextFile): State {
  const name = file_name(path)
  const tab: TabInfo = { id: state.nextId, kind: 'editor', profileId: '', name, text: file.text, path, eol: file.eol, bom: file.bom, encoding: file.encoding, large: is_large(file.text), rev: 0 }
  return { tabs: [...state.tabs, tab], activeId: tab.id, nextId: state.nextId + 1 }
}

export function patch_tab(state: State, id: number, patch: Partial<TabInfo>): State {
  return { ...state, tabs: state.tabs.map(t => t.id === id ? { ...t, ...patch } : t) }
}

// 편집기 탭의 파일이 디스크에서 바뀌었을 때: 내용이 같으면(내가 저장한 것) 그대로 두고, 저장하지 않은 변경이 없으면 새로 읽고, 있으면 묻는다
export function merge_disk(state: State, path: string, file: TextFile): State {
  const tab = state.tabs.find(t => t.kind === 'editor' && t.path && same_path(t.path, path))
  if (!tab) return state
  if (tab.text === file.text) return tab.missing || tab.external !== undefined ? patch_tab(state, tab.id, { missing: '', external: undefined }) : state
  if (!tab.dirty) return patch_tab(state, tab.id, { text: file.text, eol: file.eol, bom: file.bom, large: is_large(file.text), rev: (tab.rev ?? 0) + 1, missing: '', external: undefined })
  return patch_tab(state, tab.id, { external: file.text, missing: '' })
}

// 파일 내용이 바뀌었거나(text) 읽지 못했을 때(missing) 그 경로의 탭에 반영한다. 못 읽으면 마지막 내용은 남긴다
export function update_file_tab(state: State, path: string, patch: { text?: string; missing: string }): State {
  if (!state.tabs.some(t => t.path && same_path(t.path, path))) return state
  return { ...state, tabs: state.tabs.map(t => t.path && same_path(t.path, path) ? { ...t, ...patch } : t) }
}

export function remove_tab(state: State, id: number): State {
  const at = state.tabs.findIndex(t => t.id === id)
  if (at < 0) return state
  const tabs = state.tabs.filter(t => t.id !== id)
  const activeId = state.activeId === id ? (tabs[Math.min(at, tabs.length - 1)]?.id ?? 0) : state.activeId
  return { ...state, tabs, activeId }
}

export function move_tab(state: State, from: number, to: number): State {
  const a = state.tabs.findIndex(t => t.id === from)
  const b = state.tabs.findIndex(t => t.id === to)
  if (a < 0 || b < 0 || a === b) return state
  const tabs = [...state.tabs]
  tabs.splice(b, 0, ...tabs.splice(a, 1))
  return { ...state, tabs }
}

export function swap_tabs(state: State, first: number, second: number): State {
  const a = state.tabs.findIndex(t => t.id === first)
  const b = state.tabs.findIndex(t => t.id === second)
  if (a < 0 || b < 0 || a === b) return state
  const tabs = [...state.tabs]
  ;[tabs[a], tabs[b]] = [tabs[b], tabs[a]]
  return { ...state, tabs, activeId: first }
}

export function place_tab(state: State, id: number, side: Side): State {
  const tab = state.tabs.find(t => t.id === id)
  if (!tab) return state
  const rest = state.tabs.filter(t => t.id !== id)
  return { ...state, tabs: is_leading(side) ? [tab, ...rest] : [...rest, tab], activeId: id }
}

