import type { TextFile } from './bridge'
import type { Profile } from './bridge'
import { file_name, same_path } from './path_util'
import { is_leading, type Side } from './terminal/layout'

type TabBase = { id: number; name: string }
export type TerminalTab = TabBase & { kind: 'terminal'; profileId: string; cwd?: string }
export type SettingsTab = TabBase & { kind: 'settings' }
export type MarkdownTab = TabBase & { kind: 'markdown'; path: string; text: string; missing?: string }
export type FilePosition = { line: number; column?: number }
export type EditorTab = TabBase & { kind: 'editor'; goto?: FilePosition & { seq: number }; path: string; text: string; missing?: string; eol: 'crlf' | 'lf'; bom: boolean; encoding: string; large: boolean; dirty?: boolean; external?: string; rev: number }
export type DocumentTab = MarkdownTab | EditorTab
export type TabInfo = TerminalTab | SettingsTab | DocumentTab

export const is_document = (tab: TabInfo): tab is DocumentTab => tab.kind === 'markdown' || tab.kind === 'editor'

export type State = { tabs: TabInfo[]; activeId: number; nextId: number }

export function add_terminal(state: State, profile: Profile, cwd?: string): State {
  const tab: TerminalTab = { id: state.nextId, kind: 'terminal', profileId: profile.id, name: profile.name, cwd }
  return { tabs: [...state.tabs, tab], activeId: tab.id, nextId: state.nextId + 1 }
}

export function add_settings(state: State): State {
  const existing = state.tabs.find(t => t.kind === 'settings')
  if (existing) return { ...state, activeId: existing.id }
  const tab: SettingsTab = { id: state.nextId, kind: 'settings', name: '설정' }
  return { tabs: [...state.tabs, tab], activeId: tab.id, nextId: state.nextId + 1 }
}

export function add_markdown(state: State, path: string, text: string): State {
  const name = file_name(path)
  const tab: MarkdownTab = { id: state.nextId, kind: 'markdown', name, text, path }
  return { tabs: [...state.tabs, tab], activeId: tab.id, nextId: state.nextId + 1 }
}

export const is_large = (text: string) => text.length > 50_000_000

export function add_editor(state: State, path: string, file: TextFile, at?: FilePosition): State {
  const name = file_name(path)
  const tab: EditorTab = { id: state.nextId, kind: 'editor', goto: at && { ...at, seq: 1 }, name, text: file.text, path, eol: file.eol, bom: file.bom, encoding: file.encoding, large: is_large(file.text), rev: 0 }
  return { tabs: [...state.tabs, tab], activeId: tab.id, nextId: state.nextId + 1 }
}

export function patch_tab(state: State, id: number, patch: Partial<Omit<EditorTab, 'kind'>>): State {
  return { ...state, tabs: state.tabs.map(t => t.id === id && is_document(t) ? { ...t, ...patch } as DocumentTab : t) }
}

export function goto_position(state: State, path: string, at: FilePosition): State {
  const tab = state.tabs.find((t): t is EditorTab => t.kind === 'editor' && same_path(t.path, path))
  if (!tab) return state
  return patch_tab({ ...state, activeId: tab.id }, tab.id, { goto: { ...at, seq: (tab.goto?.seq ?? 0) + 1 } })
}

export function merge_disk(state: State, path: string, file: TextFile): State {
  const tab = state.tabs.find((t): t is EditorTab => t.kind === 'editor' && same_path(t.path, path))
  if (!tab) return state
  if (tab.text === file.text) return tab.missing || tab.external !== undefined ? patch_tab(state, tab.id, { missing: '', external: undefined }) : state
  if (!tab.dirty) return patch_tab(state, tab.id, { text: file.text, eol: file.eol, bom: file.bom, large: is_large(file.text), rev: tab.rev + 1, missing: '', external: undefined })
  return patch_tab(state, tab.id, { external: file.text, missing: '' })
}

export function update_file_tab(state: State, path: string, patch: { text?: string; missing: string }): State {
  if (!state.tabs.some(t => is_document(t) && same_path(t.path, path))) return state
  return { ...state, tabs: state.tabs.map(t => is_document(t) && same_path(t.path, path) ? { ...t, ...patch } : t) }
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

