import { useEffect, useRef, useState } from 'react'
import { FileCode, FileText, Settings as Gear, X } from 'lucide-react'
import { detach_tab, close_window, move_to_monitor, list_profiles, load_settings, on_close_requested, on_files_dropped, on_markdown_changed, on_settings_file_changed, open_elevated, set_open_extensions, read_markdown, read_text_file, read_window_info, save_settings, set_alt_space_captured, on_alt_space, show_window, unwatch_markdown, watch_markdown, type Profile } from './bridge'
import { BusyIndicator } from './components/BusyIndicator'
import { ProfileIcon } from './components/ProfileIcon'
import { read_find_options, write_find_options, type FindOptions } from './components/FindBox'
import { MarkdownPane } from './markdown/MarkdownPane'
import { EditorPane } from './editor/EditorPane'
import { apply_code_theme } from './markdown/code_theme'
import { SettingsPage } from './components/SettingsPage'
import { TitleBar, type TabInfo } from './components/TitleBar'
import type { TextFile } from './bridge'
import { bom_for, read_encoding, save_text } from './editor/save_flow'
import { ConfirmHost } from './components/ConfirmHost'
import { ask_choice } from './confirm'
import { default_settings, file_kind, json_defaults, json_id, json_tab_width_default, list_all_profiles, markdown_defaults, markdown_id, open_extensions, merge_preview, normalize_settings, resolve_appearance, resolve_options, type Appearance, type Mode, type ProfileSettings, type Settings } from './settings'
import { read_history } from './history'
import { is_app_shortcut, set_released_chords, set_user_chords } from './shortcuts'
import { match_action, resolve_bindings, terminal_actions } from './keybindings'
import { resolve_theme } from './terminal/appearance'
import { TerminalPane } from './terminal/TerminalPane'
import { build_layout, create_weights, is_leading, move_sash, type Rect, type Sash, type Side } from './terminal/layout'
import { measure_zone, sides, use_cell_drag } from './terminal/use_cell_drag'

type State = { tabs: TabInfo[]; activeId: number; nextId: number }

function add_terminal(state: State, profile: Profile, cwd?: string): State {
  const tab: TabInfo = { id: state.nextId, kind: 'terminal', profileId: profile.id, name: profile.name, cwd }
  return { tabs: [...state.tabs, tab], activeId: tab.id, nextId: state.nextId + 1 }
}

function add_settings(state: State): State {
  const existing = state.tabs.find(t => t.kind === 'settings')
  if (existing) return { ...state, activeId: existing.id }
  const tab: TabInfo = { id: state.nextId, kind: 'settings', profileId: '', name: '설정' }
  return { tabs: [...state.tabs, tab], activeId: tab.id, nextId: state.nextId + 1 }
}

function add_markdown(state: State, path: string, text: string): State {
  const name = path.split(/[\\/]/).pop() || path
  const tab: TabInfo = { id: state.nextId, kind: 'markdown', profileId: '', name, text, path }
  return { tabs: [...state.tabs, tab], activeId: tab.id, nextId: state.nextId + 1 }
}


// 이만큼(글자 수)이 넘으면 문법 분석·접기를 끄고 일반 텍스트로 연다 (편집·찾기·저장은 그대로)
const is_large = (text: string) => text.length > 50_000_000

function add_editor(state: State, path: string, file: TextFile): State {
  const name = path.split(/[\\/]/).pop() || path
  const tab: TabInfo = { id: state.nextId, kind: 'editor', profileId: '', name, text: file.text, path, eol: file.eol, bom: file.bom, encoding: file.encoding, large: is_large(file.text), rev: 0 }
  return { tabs: [...state.tabs, tab], activeId: tab.id, nextId: state.nextId + 1 }
}

function patch_tab(state: State, id: number, patch: Partial<TabInfo>): State {
  return { ...state, tabs: state.tabs.map(t => t.id === id ? { ...t, ...patch } : t) }
}

// 편집기 탭의 파일이 디스크에서 바뀌었을 때: 내용이 같으면(내가 저장한 것) 그대로 두고, 저장하지 않은 변경이 없으면 새로 읽고, 있으면 묻는다
function merge_disk(state: State, path: string, file: TextFile): State {
  const tab = state.tabs.find(t => t.kind === 'editor' && t.path && same_path(t.path, path))
  if (!tab) return state
  if (tab.text === file.text) return tab.missing || tab.external !== undefined ? patch_tab(state, tab.id, { missing: '', external: undefined }) : state
  if (!tab.dirty) return patch_tab(state, tab.id, { text: file.text, eol: file.eol, bom: file.bom, large: is_large(file.text), rev: (tab.rev ?? 0) + 1, missing: '', external: undefined })
  return patch_tab(state, tab.id, { external: file.text, missing: '' })
}
const same_path = (a: string, b: string) => a.replace(/\//g, '\\').toLowerCase() === b.replace(/\//g, '\\').toLowerCase()

// 파일 내용이 바뀌었거나(text) 읽지 못했을 때(missing) 그 경로의 탭에 반영한다. 못 읽으면 마지막 내용은 남긴다
function update_markdown(state: State, path: string, patch: { text?: string; missing: string }): State {
  if (!state.tabs.some(t => t.path && same_path(t.path, path))) return state
  return { ...state, tabs: state.tabs.map(t => t.path && same_path(t.path, path) ? { ...t, ...patch } : t) }
}

function remove_tab(state: State, id: number): State {
  const at = state.tabs.findIndex(t => t.id === id)
  if (at < 0) return state
  const tabs = state.tabs.filter(t => t.id !== id)
  const activeId = state.activeId === id ? (tabs[Math.min(at, tabs.length - 1)]?.id ?? 0) : state.activeId
  return { ...state, tabs, activeId }
}

function move_tab(state: State, from: number, to: number): State {
  const a = state.tabs.findIndex(t => t.id === from)
  const b = state.tabs.findIndex(t => t.id === to)
  if (a < 0 || b < 0 || a === b) return state
  const tabs = [...state.tabs]
  tabs.splice(b, 0, ...tabs.splice(a, 1))
  return { ...state, tabs }
}

function swap_tabs(state: State, first: number, second: number): State {
  const a = state.tabs.findIndex(t => t.id === first)
  const b = state.tabs.findIndex(t => t.id === second)
  if (a < 0 || b < 0 || a === b) return state
  const tabs = [...state.tabs]
  ;[tabs[a], tabs[b]] = [tabs[b], tabs[a]]
  return { ...state, tabs, activeId: first }
}

function place_tab(state: State, id: number, side: Side): State {
  const tab = state.tabs.find(t => t.id === id)
  if (!tab) return state
  const rest = state.tabs.filter(t => t.id !== id)
  return { ...state, tabs: is_leading(side) ? [tab, ...rest] : [...rest, tab], activeId: id }
}

function to_style(rect: Rect): React.CSSProperties {
  const pct = (v: number) => `${v * 100}%`
  return { left: pct(rect.left), top: pct(rect.top), width: pct(rect.width), height: pct(rect.height) }
}

export function App() {
  const [detected, setDetected] = useState<Profile[]>([])
  const [elevated, setElevated] = useState(false)
  const [settings, setSettings] = useState<Settings>(default_settings)
  const [loaded, setLoaded] = useState(false)
  const [state, setState] = useState<State>({ tabs: [], activeId: 0, nextId: 1 })
  const [searchRequest, setSearchRequest] = useState(0)
  const [paletteRequest, setPaletteRequest] = useState(0)
  const [paletteQuick, setPaletteQuick] = useState(false) // 이번 요청이 빠른 팔레트(자동 완성으로 바로 열기)인지
  // 마크다운 문서 위쪽 도구 줄을 항상 보일지 (끄면 마우스를 위로 올릴 때만 나타난다). 모든 문서 탭이 같이 쓴다
  // 터미널·문서 찾기가 같이 쓰는 검색 옵션 (대소문자, 단어, 정규식)
  const [findOptions, setFindOptions] = useState<FindOptions>(read_find_options)
  const update_find_options = (next: FindOptions) => { write_find_options(next); setFindOptions(next) }
  // 현재 터미널에 보내는 동작(맨 아래로 스크롤, 화면 지우기). seq 가 바뀔 때마다 한 번 실행된다
  const [termCommand, setTermCommand] = useState<{ seq: number; id: string; text?: string }>({ seq: 0, id: '' })
  const [about, setAbout] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState('')
  const [mode, setMode] = useState<Mode>('tab')
  const [preview, setPreview] = useState<Settings | null>(null)
  const [titles, setTitles] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState<Record<number, boolean>>({})
  const shown = merge_preview(settings, preview)
  const [weights, setWeights] = useState(() => create_weights(0))
  const stageRef = useRef<HTMLElement>(null)
  const stateRef = useRef(state)
  stateRef.current = state
  const cellDrag = use_cell_drag(stageRef, state.tabs,
    (a, b) => setState(s => swap_tabs(s, a, b)),
    (id, side) => {
      setState(s => place_tab(s, id, side))
      setWeights(create_weights(state.tabs.length, side))
    })
  const started = useRef(false)

  const profiles = list_all_profiles(detected, settings)
  const visibleProfiles = profiles.filter(p => !settings.profiles[p.id]?.hidden)
  const open_terminal = (profileId?: string) => {
    if (mode === 'split') return
    const profile = profiles.find(p => p.id === (profileId ?? settings.defaultProfile)) ?? visibleProfiles[0] ?? profiles[0]
    if (!profile) return
    if (settings.profiles[profile.id]?.admin && !elevated) {
      // UAC 에서 '아니요' 하면 일반 권한 탭으로 연다
      void open_elevated(profile.id).catch(() => setState(s => add_terminal(s, profile)))
      return
    }
    setState(s => add_terminal(s, profile))
  }
  const open_settings = () => setState(add_settings)
  // 편집기가 자기 저장 함수를 등록해 둔다 (편집 중인 내용은 편집기 안에만 있다)
  const editorSavers = useRef<Record<number, () => Promise<boolean>>>({})
  // 저장하지 않은 편집 탭을 닫기 전에 묻는다. 닫아도 되면 true, 취소하거나 저장하지 못했으면 false
  const settle_unsaved = async (tab: TabInfo) => {
    const choice = await ask_choice(`변경 내용을 ${tab.name} 에 저장하시겠습니까?`, { ok: '저장', no: '저장 안 함' })
    if (choice === 'cancel') return false
    if (choice === 'no') return true
    return await editorSavers.current[tab.id]?.() ?? false
  }
  const close_tab = async (id: number) => {
    const tab = state.tabs.find(t => t.id === id)
    if (tab?.dirty && !await settle_unsaved(tab)) return
    const path = tab?.path
    if (path) void unwatch_markdown(path)
    setState(s => remove_tab(s, id))
  }
  // 탭을 창 밖으로 끌어다 놓으면 새 독립 창으로 연다. 탭은 그 창으로 옮기고(여기서는 닫음), 터미널 탭은 실행 중인 세션을 옮길 수 없어 같은 프로필을 같은 폴더에서 새로 시작한다(원래 세션은 끝난다)
  const cwdReaders = useRef<Record<number, () => Promise<string | null>>>({})
  const detach_current = async (id: number) => {
    const tab = state.tabs.find(t => t.id === id)
    if (!tab || tab.kind === 'settings') return
    if (tab.dirty) { setError(`${tab.name} 에 저장하지 않은 변경이 있어 분리하지 않았습니다. 먼저 저장하세요.`); return }
    const cwd = tab.kind === 'terminal' ? await cwdReaders.current[id]?.().catch(() => null) ?? '' : ''
    try {
      await detach_tab(tab.kind, tab.profileId, tab.path ?? '', cwd)
    } catch (e) {
      setError(`${tab.name} 을 새 창으로 열지 못했습니다: ${e}`)
      return
    }
    // 모든 탭이 같은 방식이다: 새 창에서 열고 원래 탭은 닫는다. 터미널은 실행 중이던 세션이 끝나고 새 창에서 새로 시작한다
    if (tab.path) void unwatch_markdown(tab.path)
    setState(s => remove_tab(s, id))
  }
  const persist = async (next: Settings) => {
    const clean = normalize_settings(next)
    await save_settings(clean)
    setSettings(clean)
    setError('')
  }
  const apply = (next: Settings) => {
    setSettings(next)
    void save_settings(next).catch(e => setError(`설정을 저장하지 못했습니다: ${e}`))
  }
  const set_mode = (next: Mode) => setMode(next)

  // 다른 창(프로세스)이 설정 파일을 바꾸면 다시 읽어 이 창에 맞게 적용한다. 내가 저장해서 생긴 변경은 내용이 같아 건너뛴다.
  // 설정 탭이 열려 있으면 편집 중인 초안을 덮어쓰지 않도록 그 탭을 닫을 때까지 미룬다
  const settingsRef = useRef(settings)
  settingsRef.current = settings
  const settingsTabOpen = state.tabs.some(t => t.kind === 'settings')
  const settingsTabRef = useRef(settingsTabOpen)
  settingsTabRef.current = settingsTabOpen
  const settingsPending = useRef(false)
  const reload_settings = async () => {
    const next = await load_settings().then(normalize_settings, () => null)
    if (next && JSON.stringify(next) !== JSON.stringify(settingsRef.current)) setSettings(next)
  }
  useEffect(() => on_settings_file_changed(() => {
    if (!started.current) return
    if (settingsTabRef.current) settingsPending.current = true
    else void reload_settings()
  }), [])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!settingsTabOpen && settingsPending.current) { settingsPending.current = false; void reload_settings() }
  }, [settingsTabOpen])  // eslint-disable-line react-hooks/exhaustive-deps
  const zoom = (size: number) => apply({ ...settings, fontSize: Math.min(Math.max(size, 8), 40) })

  useEffect(() => {
    void Promise.all([
      list_profiles(),
      read_window_info(),
      load_settings().then(normalize_settings, e => {
        setError(`terminal-settings.json 을 읽지 못해 기본값으로 시작했습니다: ${e}`)
        return default_settings
      }),
    ]).then(([found, info, saved]) => {
      if (started.current) return
      started.current = true
      setDetected(found)
      setElevated(info.elevated)
      setSettings(saved)
      setLoaded(true)
      const all = list_all_profiles(found, saved)
      const asked = all.find(p => p.id === info.profile)
      const profile = asked ?? all.find(p => p.id === saved.defaultProfile) ?? found[0]
      // 탭을 떼어내 연 창(--detached)은 넘긴 탭만 열고 기본 프로필 탭을 따로 만들지 않는다
      if (!profile || (!asked && (saved.startup !== 'default' || info.detached))) { void show_window(); return }
      if (saved.profiles[profile.id]?.admin && !info.elevated) {
        // 창은 숨겨 둔 채로 관리자 창을 먼저 연다. 열리면 이 창은 한 번도 보이지 않고 닫힌다.
        // UAC 에서 '아니요' 하면 일반 권한 탭으로 열고 그때 창을 보인다
        void open_elevated(profile.id).then(() => close_window(), () => {
          setState(s => add_terminal(s, profile))
          void show_window()
        })
      } else {
        setState(s => add_terminal(s, profile, info.cwd ?? undefined))
        void show_window()
      }
    }, e => { setError(String(e)); void show_window() })
  }, [])

  // 명령 팔레트에서 고른 글자를 터미널 입력으로 넣는다. 문서 탭에서 골랐으면 마지막으로 쓰던 터미널로 옮겨 간다
  const lastTerminal = useRef(0)
  const activeTab = state.tabs.find(t => t.id === state.activeId)
  if (activeTab?.kind === 'terminal') lastTerminal.current = activeTab.id
  // 문서 탭에서 연 팔레트의 History 는 마지막으로 쓰던 터미널 탭의 프로파일 기록을 쓴다
  const read_last_history = () => {
    const tab = state.tabs.find(t => t.id === lastTerminal.current) ?? state.tabs.find(t => t.kind === 'terminal')
    return tab ? read_history(tab.profileId) : []
  }
  const insert_into_terminal = (text: string) => {
    const target = state.tabs.find(t => t.id === lastTerminal.current) ?? state.tabs.find(t => t.kind === 'terminal')
    if (!target) { setError('열린 터미널이 없습니다'); return }
    setState(s => ({ ...s, activeId: target.id }))
    setTermCommand(c => ({ seq: c.seq + 1, id: 'insert', text }))
  }

  // 사용자가 지정한 키 조합 (저장된 설정 기준)
  const bindings = resolve_bindings(settings.keybindings)
  // 앱이 Alt+Space 를 쓰는 동안에는 Windows 창 시스템 메뉴가 열리지 않게 한다
  const altSpaceUsed = Object.values(bindings).includes('alt+Space')
  useEffect(() => { void set_alt_space_captured(altSpaceUsed).catch(() => {}) }, [altSpaceUsed])
  // 포커스된 터미널의 프로필이 끈 팔레트 키는 앱이 쓰지 않고 프로그램에 돌려준다
  const mdOwn = shown.profiles[markdown_id] ?? {}
  const mdAppearance = resolve_appearance(markdown_defaults, mdOwn)
  // 도구 줄 고정도 설정(마크다운 프로필의 pinToolbar)과 같은 값이다. 모든 문서 탭이 같이 쓴다
  const mdPinned = mdOwn.pinToolbar !== false
  // 코드 블록 색 테마(설정에서 고르는 중인 값도 바로 반영된다)
  useEffect(() => { void apply_code_theme(mdOwn.codeTheme) }, [mdOwn.codeTheme])
  // 글꼴 크기 키: 문서 탭이 활성이면 마크다운 글꼴(설정의 마크다운 프로필)을 1pt씩, 아니면 터미널 글꼴을 바꾼다
  // 마크다운·JSON 보기는 각자의 예약 프로필(profiles.markdown / profiles.json)에 크기를 따로 둔다. 터미널 글꼴은 바뀌지 않는다
  const zoom_view = (id: string, current: Appearance, dpt: number | null) => {
    if (dpt === null) { update_reserved(id, { fontSize: undefined }); return }
    const pt = Math.round(current.fontSize * 75) / 100
    const next = Math.min(Math.max(pt + dpt, 6), 30)
    update_reserved(id, { fontSize: Math.round(next / 0.75 * 100) / 100 })
  }
  const md_active = activeTab?.kind === 'markdown'
  const json_active = activeTab?.kind === 'editor'
  const jsonOwn = shown.profiles[json_id] ?? {}
  const jsonPinned = jsonOwn.pinToolbar !== false
  const toggle_json_pin = () => update_reserved(json_id, { pinToolbar: jsonPinned ? false : undefined })
  const toggle_md_pin = () => update_reserved(markdown_id, { pinToolbar: mdPinned ? false : undefined })
  function update_reserved(id: string, change: ProfileSettings) {
    apply({ ...settings, profiles: { ...settings.profiles, [id]: { ...settings.profiles[id], ...change } } })
  }
  const activeOptions = activeTab?.kind === 'terminal' ? shown.profiles[activeTab.profileId] ?? {} : undefined
  const releasedActions = !activeOptions ? [] : [...(activeOptions.palette !== true ? ['commandPalette'] : []), ...((activeOptions.quickPalette ?? 'off') === 'off' ? ['quickPalette'] : [])]
  const releasedChords = releasedActions.map(id => bindings[id]).filter(Boolean)
  set_released_chords(releasedChords)
  const run_action = (id: string) => {
    if (id === 'nextTab') {
      setState(s => {
        if (s.tabs.length < 2) return s
        const at = s.tabs.findIndex(t => t.id === s.activeId)
        return { ...s, activeId: s.tabs[(at + 1) % s.tabs.length].id }
      })
    } else if (terminal_actions.includes(id)) setTermCommand(c => ({ seq: c.seq + 1, id }))
    else if (id === 'fontIncrease') md_active ? zoom_view(markdown_id, mdAppearance, 1) : json_active ? zoom_view(json_id, edAppearance, 1) : zoom(settings.fontSize + 1)
    else if (id === 'fontDecrease') md_active ? zoom_view(markdown_id, mdAppearance, -1) : json_active ? zoom_view(json_id, edAppearance, -1) : zoom(settings.fontSize - 1)
    else if (id === 'fontReset') md_active ? zoom_view(markdown_id, mdAppearance, null) : json_active ? zoom_view(json_id, edAppearance, null) : zoom(default_settings.fontSize)
    else if (id === 'commandPalette' || id === 'quickPalette') { setPaletteQuick(id === 'quickPalette'); setPaletteRequest(n => n + 1) }
    else if (id === 'nextMonitor') void move_to_monitor(1)
    else if (id === 'prevMonitor') void move_to_monitor(-1)
  }
  // Alt+Space 는 화면이 키 입력으로 받지 못하고 Rust 가 이벤트로 알려 준다. 그 키에 묶인 동작을 실행한다
  const altSpaceRun = useRef<() => void>(() => {})
  altSpaceRun.current = () => {
    const bound = Object.entries(bindings).find(([, chord]) => chord === 'alt+Space')
    if (!bound) return
    // 프로필이 이 키를 쓰지 않기로 했으면 Alt+Space 가 터미널에서 원래 가는 형태(ESC + Space)로 프로그램에 넘긴다
    if (releasedActions.includes(bound[0])) setTermCommand(c => ({ seq: c.seq + 1, id: 'insert', text: '\x1b ' }))
    else run_action(bound[0])
  }
  useEffect(() => on_alt_space(() => altSpaceRun.current()), [])

  useEffect(() => {
    set_user_chords(Object.values(bindings).filter(Boolean))
    const on_key = (e: KeyboardEvent) => {
      if (!is_app_shortcut(e)) return
      e.preventDefault()
      if (e.repeat) return
      const action = match_action(e, bindings)
      if (action) { run_action(action); return }
      if (e.shiftKey) {
        if (e.code === 'KeyW') close_tab(state.activeId)
        else {
          const profile = visibleProfiles[Number(e.code.slice(5)) - 1]
          if (profile) open_terminal(profile.id)
        }
      } else if (e.code === 'KeyF') setSearchRequest(n => n + 1)
      else if (e.code === 'Comma') open_settings()
    }
    window.addEventListener('keydown', on_key, true)
    return () => window.removeEventListener('keydown', on_key, true)
  })

  // 열 수 있는 확장자: 설정(profiles.markdown / profiles.json)의 목록. Rust 에도 알린 뒤에, 실행할 때 넘긴 파일(family_terminal.exe 문서.md)을 연다
  const ext = open_extensions(settings)
  const extRef = useRef(ext)
  extRef.current = ext
  const extSynced = useRef(false)
  const extKey = JSON.stringify(ext)
  useEffect(() => {
    if (!loaded) return
    void set_open_extensions(ext.markdown, ext.json).then(() => {
      if (extSynced.current) return
      extSynced.current = true
      void read_window_info().then(info => info.files.filter(p => file_kind(p, extRef.current)).forEach(p => void openMarkdown.current(p)), () => {})
    })
  }, [loaded, extKey])  // eslint-disable-line react-hooks/exhaustive-deps
  // .md 파일을 창에 끌어다 놓으면 미리보기 탭으로 열고, 파일이 바뀌면 그 탭을 갱신한다 (열람 전용)
  const openMarkdown = useRef<(path: string) => Promise<void>>(async () => {})
  const openedPaths = useRef<string[]>([])
  openedPaths.current = state.tabs.flatMap(t => t.path ? [t.path] : [])
  // 편집기 탭이 지금 쓰는 인코딩(경로 → 인코딩). 파일이 밖에서 바뀌어 다시 읽을 때 같은 인코딩으로 읽는다
  const editorEncodings = useRef<Record<string, string>>({})
  editorEncodings.current = Object.fromEntries(state.tabs.flatMap(t => t.kind === 'editor' && t.path ? [[t.path.replace(/\//g, '\\').toLowerCase(), t.encoding ?? 'utf-8']] : []))
  useEffect(() => {
    const open_markdown = openMarkdown.current = async (path: string) => {
      const known = openedPaths.current.find(p => same_path(p, path))
      if (known) {
        setState(s => ({ ...s, activeId: s.tabs.find(t => t.path && same_path(t.path, known))?.id ?? s.activeId }))
        return
      }
      try {
        if (file_kind(path, extRef.current) !== 'markdown') {
          setLoading(`${path.split(/[\\/]/).pop()} 불러오는 중…`)
          try {
            const file = await read_text_file(path)
            await watch_markdown(path)
            setState(s => s.tabs.some(t => t.path && same_path(t.path, path)) ? s : add_editor(s, path, file))
          } finally {
            setLoading('')
          }
          return
        }
        const text = await read_markdown(path)
        await watch_markdown(path)
        setState(s => s.tabs.some(t => t.path && same_path(t.path, path)) ? s : add_markdown(s, path, text))
      } catch (e) {
        setError(`${path} 을 열지 못했습니다: ${e}`)
      }
    }
    // 저장하지 않은 편집 탭이 있으면 창을 닫기 전에 묻는다
    const stop_close = on_close_requested(async () => {
      for (const tab of stateRef.current.tabs.filter(t => t.kind === 'editor' && t.dirty)) {
        if (!await settle_unsaved(tab)) return false
      }
      return true
    })
    const stop_drop = on_files_dropped(paths => paths.filter(p => file_kind(p, extRef.current)).forEach(p => void open_markdown(p)))
    const stop_change = on_markdown_changed(path => {
      if (file_kind(path, extRef.current) !== 'markdown') {
        read_text_file(path, read_encoding(editorEncodings.current[path.replace(/\//g, '\\').toLowerCase()] ?? 'utf-8')).then(
          file => setState(s => merge_disk(s, path, file)),
          () => setState(s => update_markdown(s, path, { missing: '파일을 읽을 수 없습니다. 지워졌거나 이동했을 수 있습니다. 편집 중인 내용은 그대로 있습니다.' })),
        )
        return
      }
      read_markdown(path).then(
        text => setState(s => update_markdown(s, path, { text, missing: '' })),
        () => setState(s => update_markdown(s, path, { missing: '파일을 읽을 수 없습니다. 지워졌거나 이동했을 수 있습니다. 마지막으로 읽은 내용을 보여 줍니다.' })),
      )
    })
    return () => { stop_drop(); stop_close(); stop_change() }
  }, [])

  const tabCount = state.tabs.length
  useEffect(() => {
    if (tabCount === 0) setMode('tab')
    // 칸이 생기거나 닫히면 기본 자동 배치로 돌아간다
    setWeights(w => w.total === tabCount ? w : create_weights(tabCount))
  }, [tabCount])

  const terminals = state.tabs.filter(t => t.kind === 'terminal')
  const titled = state.tabs.map(t => t.kind === 'terminal'
    ? { ...t, name: (shown.profiles[t.profileId]?.followTitle && titles[t.id]) || profiles.find(p => p.id === t.profileId)?.name || t.name }
    : t)
  const active = state.tabs.find(t => t.id === state.activeId)
  // 편집기(JSON)는 설정의 JSON 프로필(profiles.json)의 글꼴·색 구성표를 따른다 (글꼴 크기 키도 이 값만 바꾼다)
  const edAppearance = resolve_appearance(json_defaults, shown.profiles[json_id] ?? {})
  const split = mode === 'split' && state.tabs.length >= 1
  // 활성 탭 아래가 화면과 이어 보이도록 활성 화면의 배경색을 넘긴다
  const activeBackground = active?.kind === 'terminal' ? resolve_theme(resolve_options(shown, active.profileId)).background ?? '#0c0c0c' : '#272727'
  const showSettings = !split && (active?.kind === 'settings' || active?.kind === 'markdown' || active?.kind === 'editor')
  const current = weights.total === state.tabs.length ? weights : create_weights(state.tabs.length)
  const layout = build_layout(current)
  // DOM 순서는 생성 순서로 고정한다. 탭 순서가 바뀌어도 xterm 노드가 움직이지 않는다
  const mounted = [...terminals].sort((a, b) => a.id - b.id)

  const start_drag = (e: React.PointerEvent<HTMLDivElement>, sash: Sash) => {
    e.preventDefault()
    const stage = stageRef.current!.getBoundingClientRect()
    const target = e.currentTarget
    const origin = sash.axis === 'x' ? e.clientX : e.clientY
    const size = sash.axis === 'x' ? stage.width : stage.height
    target.setPointerCapture(e.pointerId)
    const on_move = (ev: PointerEvent) => {
      const delta = ((sash.axis === 'x' ? ev.clientX : ev.clientY) - origin) / size
      setWeights(move_sash(current, sash, delta))
    }
    const on_end = () => {
      target.removeEventListener('pointermove', on_move)
      target.removeEventListener('lostpointercapture', on_end)
    }
    target.addEventListener('pointermove', on_move)
    target.addEventListener('lostpointercapture', on_end)
  }

  return (
    <div className={'app accent-' + shown.busyTone} style={{ '--active-bg': activeBackground } as React.CSSProperties}>
      <ConfirmHost />
      <TitleBar tabs={titled} profileSettings={shown.profiles} busy={busy} busyStyle={shown.busyStyle} busyTone={shown.busyTone} activeId={state.activeId} mode={split ? 'split' : 'tab'} canSplit={state.tabs.length >= 1} profiles={visibleProfiles}
        on_select={id => setState(s => ({ ...s, activeId: id }))}
        on_close={close_tab}
        on_move={(from, to) => setState(s => move_tab(s, from, to))}
        on_detach={id => void detach_current(id)}
        on_new={open_terminal} on_mode={set_mode}
        on_settings={open_settings} on_about={() => setAbout(true)} />
      {error && <div className="error-bar" onClick={() => setError('')}>{error}</div>}
      {loading && <div className="info-bar">{loading}</div>}
      <main className="stage" ref={stageRef}>
        {loaded && state.tabs.length === 0 && <div className="empty">열린 탭이 없습니다. + 를 누르세요.</div>}
        {mounted.map(tab => {
          const cell = state.tabs.findIndex(t => t.id === tab.id)
          const isActive = tab.id === state.activeId
          const visible = !showSettings && (split || isActive)
          const rect = split ? layout.cells[cell] : { left: 0, top: 0, width: 1, height: 1 }
          return (
            <div key={tab.id} data-tab={tab.id} data-cell={split ? tab.id : undefined}
              className={'pane' + (split ? ' split' : '') + (isActive ? ' active' : '') + (visible ? '' : ' hidden') + (cellDrag.drag?.id === tab.id ? ' dragging' : '')}
              style={to_style(rect)}
              onPointerDownCapture={() => setState(s => s.activeId === tab.id ? s : { ...s, activeId: tab.id })}>
              {split && (
                <div className="pane-title" onPointerDown={e => cellDrag.start(e, tab.id)}>
                  <ProfileIcon id={tab.profileId} icon={shown.profiles[tab.profileId]?.icon} admin={shown.profiles[tab.profileId]?.admin} size={13} /><BusyIndicator style={shown.busyStyle} tone={shown.busyTone} active={!!busy[tab.id]} /><span>{titled.find(t => t.id === tab.id)?.name}</span>
                  <button className="pane-close" title="닫기" onClick={() => close_tab(tab.id)}><X size={13} /></button>
                </div>
              )}
              <TerminalPane profileId={tab.profileId} settings={resolve_options(shown, tab.profileId)} start_cwd={tab.cwd}
                on_cwd_reader={read => { if (read) cwdReaders.current[tab.id] = read; else delete cwdReaders.current[tab.id] }}
                focused={visible && isActive && !about}
                searchRequest={searchRequest} paletteRequest={paletteRequest} paletteQuick={paletteQuick} quickMode={shown.profiles[tab.profileId]?.quickPalette ?? 'completion'} on_open_file={path => void openMarkdown.current(path)} findOptions={findOptions} on_find_options={update_find_options}
                command={termCommand}
                on_exit={() => close_tab(tab.id)}
                on_busy={value => setBusy(s => s[tab.id] === value ? s : { ...s, [tab.id]: value })}
                on_title={title => setTitles(s => s[tab.id] === title ? s : { ...s, [tab.id]: title.trim() })} />
            </div>
          )
        })}
        {split && !showSettings && layout.sashes.map(sash => (
          <div key={`${sash.outer ? 'outer-' : ''}${sash.axis}-${sash.row}-${sash.index}`} className={'sash ' + sash.axis}
            style={to_style(sash.rect)} onPointerDown={e => start_drag(e, sash)} />
        ))}
        {loaded && state.tabs.map((tab, cell) => tab.kind !== 'settings' ? null : (
          <div key={tab.id} data-cell={split ? tab.id : undefined}
            className={'settings-view' + (split ? ' split' : '') + (tab.id === state.activeId ? ' active' : '') + (split || tab.id === state.activeId ? '' : ' hidden') + (cellDrag.drag?.id === tab.id ? ' dragging' : '')}
            style={to_style(split ? layout.cells[cell] : { left: 0, top: 0, width: 1, height: 1 })}
            onPointerDownCapture={() => setState(s => s.activeId === tab.id || !s.tabs.some(t => t.id === tab.id) ? s : { ...s, activeId: tab.id })}>
            {split && (
              <div className="pane-title" onPointerDown={e => cellDrag.start(e, tab.id)}>
                <Gear size={13} /><span>설정</span>
                <button className="pane-close" title="설정 닫기" onClick={() => close_tab(tab.id)}><X size={13} /></button>
              </div>
            )}
            <SettingsPage settings={settings} detected={detected} on_save={persist} on_preview={setPreview} />
          </div>
        ))}
        {loaded && state.tabs.map((tab, cell) => tab.kind !== 'markdown' ? null : (
          <div key={tab.id} data-cell={split ? tab.id : undefined}
            className={'settings-view markdown-view' + (split ? ' split' : '') + (tab.id === state.activeId ? ' active' : '') + (split || tab.id === state.activeId ? '' : ' hidden') + (cellDrag.drag?.id === tab.id ? ' dragging' : '')}
            style={to_style(split ? layout.cells[cell] : { left: 0, top: 0, width: 1, height: 1 })}
            onPointerDownCapture={() => setState(s => s.activeId === tab.id || !s.tabs.some(t => t.id === tab.id) ? s : { ...s, activeId: tab.id })}>
            {split && (
              <div className="pane-title" onPointerDown={e => cellDrag.start(e, tab.id)}>
                <FileText size={13} /><span>{tab.name}</span>
                <button className="pane-close" title="닫기" onClick={() => close_tab(tab.id)}><X size={13} /></button>
              </div>
            )}
            <MarkdownPane text={tab.text ?? ''} path={tab.path ?? ''} missing={tab.missing ?? ''}
              focused={tab.id === state.activeId && !about} searchRequest={searchRequest} paletteRequest={paletteRequest} paletteQuick={paletteQuick} on_palette_pick={insert_into_terminal} get_history={read_last_history} on_open_file={path => void openMarkdown.current(path)} pinned={mdPinned} on_pin={toggle_md_pin}
              findOptions={findOptions} on_find_options={update_find_options}
              appearance={mdAppearance} md_theme={mdOwn.mdTheme} />
          </div>
        ))}
        {loaded && state.tabs.map((tab, cell) => tab.kind !== 'editor' ? null : (
          <div key={tab.id} data-cell={split ? tab.id : undefined}
            className={'settings-view markdown-view' + (split ? ' split' : '') + (tab.id === state.activeId ? ' active' : '') + (split || tab.id === state.activeId ? '' : ' hidden') + (cellDrag.drag?.id === tab.id ? ' dragging' : '')}
            style={to_style(split ? layout.cells[cell] : { left: 0, top: 0, width: 1, height: 1 })}
            onPointerDownCapture={() => setState(s => s.activeId === tab.id || !s.tabs.some(t => t.id === tab.id) ? s : { ...s, activeId: tab.id })}>
            {split && (
              <div className="pane-title" onPointerDown={e => cellDrag.start(e, tab.id)}>
                <FileCode size={13} /><span>{tab.name}</span>{tab.dirty && <span className="tab-dirty">●</span>}
                <button className="pane-close" title="닫기" onClick={() => close_tab(tab.id)}><X size={13} /></button>
              </div>
            )}
            <EditorPane path={tab.path ?? ''} text={tab.text ?? ''} rev={tab.rev ?? 0} eol={tab.eol ?? 'lf'} bom={!!tab.bom} encoding={tab.encoding ?? 'utf-8'} large={!!tab.large}
              missing={tab.missing ?? ''} external={tab.external ?? null}
              focused={tab.id === state.activeId && !about} searchRequest={searchRequest} appearance={edAppearance} json_theme={shown.profiles[json_id]?.jsonTheme}
              busy_style={shown.busyStyle} busy_tone={shown.busyTone}
              on_busy={value => setBusy(s => s[tab.id] === value ? s : { ...s, [tab.id]: value })}
              on_saver={save => { if (save) editorSavers.current[tab.id] = save; else delete editorSavers.current[tab.id] }}
              tab_spaces={jsonOwn.tabToSpaces === false ? 0 : jsonOwn.tabWidth ?? json_tab_width_default} trim_end={jsonOwn.trimEnd !== false}
              pinned={jsonPinned} on_pin={toggle_json_pin} findOptions={findOptions} on_find_options={update_find_options}
              on_dirty={dirty => setState(s => patch_tab(s, tab.id, { dirty }))}
              on_save={async text => {
                const saved = await save_text(text, { path: tab.path ?? '', encoding: tab.encoding ?? 'utf-8', eol: tab.eol ?? 'lf', bom: !!tab.bom, json: true })
                if (!saved) return false
                setState(s => patch_tab(s, tab.id, { text: saved.text, encoding: saved.encoding, bom: saved.bom, dirty: false, external: undefined, missing: '', rev: saved.text === text ? tab.rev : (tab.rev ?? 0) + 1 }))
                return true
              }}
              on_encoding={encoding => setState(s => { const t = s.tabs.find(x => x.id === tab.id); return t ? patch_tab(s, tab.id, { encoding, bom: bom_for(encoding, !!t.bom), dirty: true }) : s })}
              on_eol={eol => setState(s => patch_tab(s, tab.id, { eol, dirty: true }))}
              on_reopen={encoding => {
                setLoading(`${tab.name} 불러오는 중…`)
                read_text_file(tab.path ?? '', read_encoding(encoding)).then(
                  file => setState(s => patch_tab(s, tab.id, { text: file.text, eol: file.eol, bom: file.bom, encoding: encoding === 'ascii' ? 'ascii' : file.encoding, large: is_large(file.text), rev: (tab.rev ?? 0) + 1, dirty: false, external: undefined, missing: '' })),
                  e => setError(`${tab.name} 을 ${encoding} 로 다시 열지 못했습니다: ${e}`),
                ).finally(() => setLoading(''))
              }}
              on_reload={() => setState(s => { const t = s.tabs.find(x => x.id === tab.id); return t?.external === undefined ? s : patch_tab(s, tab.id, { text: t.external, rev: (t.rev ?? 0) + 1, dirty: false, external: undefined }) })}
              on_keep={() => setState(s => { const t = s.tabs.find(x => x.id === tab.id); return t?.external === undefined ? s : patch_tab(s, tab.id, { text: t.external, external: undefined }) })} />
          </div>
        ))}
        {split && cellDrag.drag && state.tabs.length >= 2 && sides.map(side => {
          const stage = stageRef.current!
          return (
            <div key={side} data-zone={side} className={'drop-zone' + (cellDrag.drag!.zone === side ? ' over' : '')}
              style={measure_zone(side, stage.clientWidth, stage.clientHeight)} />
          )
        })}
        {split && cellDrag.drag && cellDrag.drag.over !== null && (() => {
          const rect = layout.cells[state.tabs.findIndex(t => t.id === cellDrag.drag!.over)]
          return rect && <div className="drop-target" style={to_style(rect)}><span>여기와 바꾸기</span></div>
        })()}
      </main>
      {split && cellDrag.drag && (() => {
        const tab = titled.find(t => t.id === cellDrag.drag!.id)
        return tab && (
          <div className="drag-ghost" style={{ left: cellDrag.drag!.x + 12, top: cellDrag.drag!.y + 10 }}>
            {tab.kind === 'settings' ? <Gear size={15} /> : tab.kind === 'markdown' ? <FileText size={15} /> : tab.kind === 'editor' ? <FileCode size={15} /> : <ProfileIcon id={tab.profileId} icon={shown.profiles[tab.profileId]?.icon} admin={shown.profiles[tab.profileId]?.admin} />}
            <span>{tab.name}</span>
          </div>
        )
      })()}
      {about && (
        <div className="overlay" onPointerDown={e => { if (e.target === e.currentTarget) setAbout(false) }}>
          <div className="about">
            <h2>Family Terminal</h2>
            <p>버전 0.1.0</p>
            <p>터미널 엔진: xterm.js 6.0.0 (MIT)</p>
            <button onClick={() => setAbout(false)}>확인</button>
          </div>
        </div>
      )}
    </div>
  )
}
