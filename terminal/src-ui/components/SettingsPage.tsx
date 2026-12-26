import { useEffect, useRef, useState, type ReactNode } from 'react'
import { drop_index, track_pointer } from './pointer_drag'
import { cards, EnvEditor, Toggle, type Item } from './settings_controls'
import { JsonPage, MarkdownPage } from './DocumentSettingsPages'
import { create_bar, is_near_edge } from '../editor/scroll_bar'
import { Braces, ChevronRight, Copy, FileJson, FileText, Menu, Plus, Search, Trash2, Undo2 } from 'lucide-react'
import { list_fonts, open_settings_file, pick_path, read_autostart, write_autostart, type FontFamily, type Profile } from '../bridge'
import { default_settings, json_id, link_triggers, list_all_profiles, markdown_id, resolve_appearance, type Appearance, type LinkTrigger, type CloseOnExit, type QuickPalette, type ProfileOptions, type ProfileSettings, type Settings, busy_defaults, busy_styles, type BusyTone } from '../settings'
import { BusyIndicator, busy_labels } from './BusyIndicator'
import { AppearanceEditor } from './AppearanceEditor'
import { IconPicker } from './IconPicker'
import { ProfileIcon } from './ProfileIcon'
import { ChordEditor } from './ChordEditor'
import { LinkSettingsPage } from './LinkSettingsPage'
import { find_link_error } from '../links/link_rules'
import { actions, resolve_bindings } from '../keybindings'

type Props = {
  settings: Settings
  detected: Profile[]
  on_save: (next: Settings) => Promise<void>
  on_preview: (draft: Settings | null) => void
  external_rev: number
}

const action_help: Record<string, string> = {
  nextTab: '바로 오른쪽 탭으로 이동합니다. 마지막 탭에서는 첫 번째 탭으로 돌아갑니다.',
  scrollBottom: '위로 올려 본 화면을 가장 아래로 내립니다. 단독 키는 위로 올렸을 때만 동작하고, 아니면 프로그램에 전달됩니다.',
  clearBuffer: '지금 줄만 남기고 화면과 위로 쌓인 기록을 모두 지웁니다.',
  fontIncrease: '지금 탭의 글꼴만 키웁니다(터미널 1px, 문서·편집기 1pt). 이 탭 안에서만 바뀌며 저장하지 않습니다.',
  fontDecrease: '지금 탭의 글꼴만 줄입니다(터미널 1px, 문서·편집기 1pt). 이 탭 안에서만 바뀌며 저장하지 않습니다.',
  fontReset: '지금 탭의 글꼴 크기를 설정에 있는 값으로 되돌립니다.',
  nextMonitor: '창을 다음 모니터로 옮깁니다. 기본 키는 Windows 기능이라 안내로만 표시합니다.',
  prevMonitor: '창을 이전 모니터로 옮깁니다. 기본 키는 Windows 기능이라 안내로만 표시합니다.',
}

type Sub = '' | '모양' | '상호 작용' | '터미널 에뮬레이션' | '고급'

const glyph = (code: string) => <span className="profile-icon segoe" style={{ fontSize: 18, width: 18, height: 18 }}>{code}</span>
const sections = [
  { name: '시작', icon: glyph('\uE755') },
  { name: '모양', icon: glyph('\uE771') },
  { name: '작업', icon: glyph('\uE765') },
  { name: '링크', icon: glyph('\uE71B') },
]
const link_trigger_labels: Record<LinkTrigger, string> = { click: '클릭', ctrl: 'Ctrl+클릭', alt: 'Alt+클릭' }
const add_page = 'add'
const md_page = 'markdown'
const json_page = 'json'

function number_or_unset(text: string): number | undefined {
  return text === '' ? undefined : Number(text)
}

export function SettingsPage({ settings, detected, on_save, on_preview, external_rev }: Props) {
  const [draft, setDraft] = useState(settings)
  useEffect(() => { on_preview(draft) }, [draft, on_preview])
  useEffect(() => () => on_preview(null), [on_preview])
  const [revision, setRevision] = useState(0)
  const [autostart, setAutostart] = useState(false)
  const [savedAutostart, setSavedAutostart] = useState(false)
  const [page, setPage] = useState(sections[0].name)
  const [sub, setSub] = useState<Sub>('')
  const [query, setQuery] = useState('')
  const [compact, setCompact] = useState(false)
  const [message, setMessage] = useState('')
  type NavDrag = { id: string; from: number; to: number; dy: number; shift: number; settling: boolean }
  const [navDrag, setNavDrag] = useState<NavDrag | null>(null)
  const stopNavDrag = useRef<(() => void) | null>(null)
  const suppressClick = useRef(false)
  useEffect(() => () => stopNavDrag.current?.(), [])

  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = rootRef.current!
    const bars = new Map<Element, ReturnType<typeof create_bar>>()
    const bar_of = (el: Element) => { let b = bars.get(el); if (!b) { b = create_bar(el); bars.set(el, b) } return b }
    let current: Element | null = null
    const scroller = (t: EventTarget | null) => (t as Element | null)?.closest?.('.settings section, .settings nav') ?? null
    const on_scroll = (e: Event) => { const el = scroller(e.target); if (el) bar_of(el).show(1300) }
    const on_wheel = (e: WheelEvent) => { const el = scroller(e.target); if (el) bar_of(el).show(1300) }
    const on_move = (e: MouseEvent) => {
      const el = scroller(e.target)
      if (current && current !== el) { bar_of(current).leave(); current = null }
      if (!el) return
      const is_near = is_near_edge(el, e.clientX)
      bar_of(el).set_near(is_near)
      current = is_near ? el : null
    }
    root.addEventListener('scroll', on_scroll, true)
    root.addEventListener('wheel', on_wheel, { passive: true, capture: true })
    root.addEventListener('mousemove', on_move)
    return () => {
      root.removeEventListener('scroll', on_scroll, true)
      root.removeEventListener('wheel', on_wheel, true)
      root.removeEventListener('mousemove', on_move)
      bars.forEach(b => b.dispose())
    }
  }, [])
  const [fonts, setFonts] = useState<FontFamily[]>([])
  useEffect(() => { void list_fonts().then(setFonts, () => {}) }, [])
  const profiles = list_all_profiles(detected, draft)
  const [source, setSource] = useState(profiles[0]?.id ?? '')

  useEffect(() => {
    void read_autostart().then(v => { setAutostart(v); setSavedAutostart(v) }, e => setMessage(String(e)))
  }, [])

  const patch = (change: Partial<Settings>) => { setMessage(''); setDraft(d => ({ ...d, ...change })) }
  const patch_profile = (id: string, change: ProfileSettings) => {
    setMessage('')
    setDraft(d => ({ ...d, profiles: { ...d.profiles, [id]: { ...d.profiles[id], ...change } } }))
  }
  const go = (next: string) => { setPage(next); setSub(''); setQuery('') }

  const add_profile = (copyFrom?: Profile) => {
    const id = crypto.randomUUID()
    let n = profiles.length + 1
    while (profiles.some(p => p.name === `Profile ${n}`)) n++
    let created: ProfileSettings = { custom: true, name: `Profile ${n}`, commandline: '%SystemRoot%\\System32\\cmd.exe' }
    if (copyFrom) {
      const own = draft.profiles[copyFrom.id] ?? {}
      const builtin: Record<string, string> = { powershell: 'powershell.exe', pwsh: 'pwsh.exe', cmd: '%SystemRoot%\\System32\\cmd.exe' }
      created = { ...structuredClone(own), custom: true, hidden: undefined, name: `${copyFrom.name} 복사본`,
        commandline: own.custom ? own.commandline : builtin[copyFrom.id] }
    }
    patch({ profiles: { ...draft.profiles, [id]: created } })
    go(`profile:${id}`)
  }

  const delete_profile = (id: string) => {
    const rest = { ...draft.profiles }
    delete rest[id]
    patch({ profiles: rest, defaultProfile: draft.defaultProfile === id ? (detected[0]?.id ?? '') : draft.defaultProfile })
    go(sections[0].name)
  }

  const save = async () => {
    const broken = Object.entries(draft.profiles).find(([, p]) => p.custom && (!p.name?.trim() || !p.commandline?.trim()))
    if (broken) {
      go(`profile:${broken[0]}`)
      setMessage('이름과 명령줄을 입력해 주세요.')
      return
    }
    const link_error = find_link_error(draft.links)
    if (link_error) {
      go('링크')
      setMessage(link_error)
      return
    }
    try {
      if (autostart !== savedAutostart) {
        await write_autostart(autostart)
        setSavedAutostart(autostart)
      }
      await on_save(draft)
      setMessage('저장했습니다.')
    } catch (e) {
      setMessage(`저장하지 못했습니다: ${e}`)
    }
  }

  const cancel = () => {
    setDraft(settings)
    setAutostart(savedAutostart)
    setRevision(n => n + 1)
    if (page.startsWith('profile:') && !list_all_profiles(detected, settings).some(p => `profile:${p.id}` === page)) go(sections[0].name)
    setMessage('')
  }

  const seenRev = useRef(external_rev)
  useEffect(() => {
    if (seenRev.current === external_rev) return
    seenRev.current = external_rev
    cancel()
    setMessage('다른 창에서 설정이 바뀌어, 편집 중이던 값을 버리고 새 설정을 불러왔습니다.')
  }, [external_rev])

  const browse = (kind: 'folder' | 'program' | 'image', apply: (path: string) => void) => () => {
    void pick_path(kind).then(path => { if (path) apply(path) }, e => setMessage(String(e)))
  }

  const section_items: Record<string, Item[]> = {
    '시작': [
      { title: '기본 프로필', description: "'+' 를 누르면 열리는 프로필입니다.",
        control: (
          <select value={draft.defaultProfile} onChange={e => patch({ defaultProfile: e.target.value })}>
            {profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>) },
      { title: '터미널이 시작되는 경우', description: '프로그램을 켰을 때 표시할 항목입니다.',
        control: (
          <select value={draft.startup} onChange={e => patch({ startup: e.target.value as Settings['startup'] })}>
            <option value="default">기본 프로필이 있는 탭 열기</option>
            <option value="none">빈 화면</option>
          </select>) },
      { title: '컴퓨터 시작 시 실행', description: 'Windows 로그인할 때 터미널을 자동으로 시작합니다.',
        control: <Toggle value={autostart} on_change={v => { setMessage(''); setAutostart(v) }} /> },
    ],
    '링크': [
      { title: '링크 열기 방법', description: '웹 주소와 파일 경로 링크에 모두 적용됩니다. Ctrl+클릭이면 글자를 드래그하다 실수로 열리는 일이 없습니다.',
        control: (
          <select data-testid="pick-link-trigger" value={draft.links.trigger} onChange={e => patch({ links: { ...draft.links, trigger: e.target.value as LinkTrigger } })}>
            {link_triggers.map(t => <option key={t} value={t}>{link_trigger_labels[t]}</option>)}
          </select>) },
    ],
    '작업': actions.map(a => ({
      title: a.name,
      description: action_help[a.id] ?? '',
      control: <ChordEditor key={`${a.id}-${revision}`} action={a} bindings={resolve_bindings(draft.keybindings)} on_change={next => patch({ keybindings: next })} />,
    })),
  }

  const editing = page.startsWith('profile:') ? page.slice(8) : null
  const target = profiles.find(p => p.id === editing)
  const own: ProfileSettings = editing ? draft.profiles[editing] ?? {} : {}
  const set_option = (change: ProfileOptions) => {
    if (editing) patch_profile(editing, change)
  }

  const cwd_item: Item = { title: '시작 디렉터리', description: '비워 두면 사용자 폴더에서 시작합니다.',
    control: (
      <div className="field">
        <div className="field-row">
          <input type="text" data-field="cwd" disabled={own.inheritCwd} value={own.cwd ?? ''} placeholder="예: D:\Workspace"
            onChange={e => set_option({ cwd: e.target.value || undefined })} />
          <button className="secondary" disabled={own.inheritCwd} onClick={browse('folder', path => set_option({ cwd: path }))}>찾아보기</button>
        </div>
        <label className="check">
          <input type="checkbox" checked={!!own.inheritCwd} onChange={e => set_option({ inheritCwd: e.target.checked || undefined })} />
          상위 프로세스 디렉터리 사용
        </label>
      </div>) }

  const sub_items: Record<Exclude<Sub, '' | '모양'>, Item[]> = {
    '상호 작용': [
      { title: '선택 시 자동 복사', description: '마우스로 선택한 내용을 바로 클립보드에 복사합니다.',
        control: <Toggle value={own.copyOnSelect === true} on_change={v => set_option({ copyOnSelect: v || undefined })} /> },
      { title: '우클릭 붙여넣기', description: '선택한 내용이 없을 때 우클릭하면 붙여넣습니다. Claude 처럼 마우스 입력을 직접 받는 프로그램은 스스로 붙여넣기도 하므로 끄세요.',
        control: <Toggle value={own.rightClickPaste !== false} on_change={v => set_option({ rightClickPaste: v ? undefined : false })} /> },
      { title: '작업 중 표시', description: '프로그램이 작업 중일 때 탭 아이콘 옆에 보여 줄 애니메이션입니다.',
        control: (
          <div className="busy-picker">
            {busy_styles.map(name => (
              <button key={name} data-busy-style={name} title={busy_labels[name]} className={(own.busyStyle ?? busy_defaults.style) === name ? 'selected' : ''}
                onClick={() => set_option({ busyStyle: name === busy_defaults.style ? undefined : name })}>
                {name === 'off' ? '끔' : <BusyIndicator style={name} tone={own.busyTone ?? busy_defaults.tone} />}
              </button>
            ))}
          </div>) },
      { title: '작업 중 표시 색 강도', description: '애니메이션 색의 진하기입니다. 이 프로필 탭이 선택되어 있을 때 창의 강조색도 이 값을 따릅니다.',
        control: (
          <select data-field="busyTone" value={own.busyTone ?? busy_defaults.tone} onChange={e => set_option({ busyTone: e.target.value === busy_defaults.tone ? undefined : e.target.value as BusyTone })}>
            <option value="normal">기존</option><option value="soft">엷게</option><option value="softer">더 엷게</option>
          </select>) },
    ],
    '터미널 에뮬레이션': [
      { title: '스크롤 기록', description: '위로 올려 볼 수 있는 줄 수입니다. 비워 두면 10000',
        control: <input type="number" value={own.scrollback ?? ''} placeholder="10000" onChange={e => set_option({ scrollback: number_or_unset(e.target.value) })} /> },
      { title: 'TERM', description: '프로그램에 전달되는 터미널 종류입니다.',
        control: <input type="text" value={own.term ?? ''} placeholder="xterm-256color" onChange={e => set_option({ term: e.target.value || undefined })} /> },
    ],
    '고급': [
      { title: '환경변수', description: '이 프로필로 여는 셸에 추가됩니다. 새로 여는 탭부터 적용됩니다.',
        control: <EnvEditor key={`${editing}-${revision}`} value={own.env} on_change={env => set_option({ env })} /> },
      { title: '프로세스가 종료될 때', description: '명령이 끝났을 때 탭을 어떻게 할지 정합니다.',
        control: (
          <select data-field="closeOnExit" value={own.closeOnExit ?? ''} onChange={e => set_option({ closeOnExit: (e.target.value || undefined) as CloseOnExit | undefined })}>
            <option value="">기본값 사용 (정상 종료일 때만 닫기)</option><option value="auto">정상 종료일 때만 닫기</option><option value="close">항상 탭 닫기</option><option value="keep">항상 화면 유지</option>
          </select>) },
    ],
  }

  const custom = !!own.custom
  const profile_items: Item[] = !editing || !target ? [] : [
    { title: '이름', description: '드롭다운에 표시되는 프로필의 이름입니다.',
      control: <input type="text" data-field="name" disabled={!custom} value={custom ? own.name ?? '' : target.name} onChange={e => patch_profile(editing, { name: e.target.value })} /> },
    ...(custom ? [{ title: '명령줄', description: '실행할 프로그램과 옵션',
      control: (
        <div className="field-row" style={{ width: 420, maxWidth: '100%' }}>
          <input type="text" data-field="commandline" style={{ flex: 1 }} value={own.commandline ?? ''} onChange={e => patch_profile(editing, { commandline: e.target.value })} />
          <button className="secondary" onClick={browse('program', path => patch_profile(editing, { commandline: `"${path}"` }))}>찾아보기</button>
        </div>),
      below: <input type="text" data-field="arguments" style={{ width: '100%', maxWidth: '100%' }} value={own.arguments ?? ''} onChange={e => patch_profile(editing, { arguments: e.target.value || undefined })} /> }] : []),
    cwd_item,
    { title: '프로그램이 보낸 제목 따르기', description: '켜면 실행 중인 프로그램(예: Claude)이 정한 제목이 탭에 표시됩니다.',
      control: <Toggle field="followTitle" value={!!own.followTitle} on_change={v => patch_profile(editing, { followTitle: v || undefined })} /> },
    { title: '탭 색', description: '이 프로필 탭의 배경색입니다.',
      control: (
        <div className="field-row">
          <input type="color" data-field="tabColor" value={own.tabColor ?? '#0c0c0c'} onChange={e => patch_profile(editing, { tabColor: e.target.value })} />
          <button className="secondary" disabled={!own.tabColor} onClick={() => patch_profile(editing, { tabColor: undefined })}>없음</button>
        </div>) },
    { title: '이 프로필을 관리자 권한으로 실행', description: '열 때 Windows 확인 창이 뜨고, 관리자 권한의 새 터미널 창에서 열립니다. 이미 관리자 창이면 그 창에서 열립니다.',
      control: <Toggle field="admin" value={!!own.admin} on_change={v => patch_profile(editing, { admin: v || undefined })} /> },
    { title: '명령 팔레트 사용 (Alt+Space)', description: '기본은 꺼짐입니다. 꺼 두면 이 프로필에서는 앱이 이 키를 쓰지 않고, 실행 중인 프로그램에 그대로 전달합니다. (키 설정에서 바꾼 키도 같습니다)',
      control: <Toggle field="palette" value={own.palette === true} on_change={v => patch_profile(editing, { palette: v ? true : undefined })} /> },
    { title: '빠른 팔레트 (Ctrl+Space)', description: '이 키로 바로 열 모드를 고릅니다. 기본은 사용 안 함이며, 이때 앱이 이 키를 쓰지 않고 프로그램에 그대로 전달합니다.',
      control: (
        <select data-field="quickPalette" value={own.quickPalette ?? 'off'} onChange={e => patch_profile(editing, { quickPalette: e.target.value === 'off' ? undefined : e.target.value as QuickPalette })}>
          <option value="off">사용 안 함</option><option value="completion">자동완성 (Completion)</option><option value="history">History</option><option value="open">Open</option><option value="find">Find</option>
        </select>) },
    { title: '드롭다운에서 프로필 숨기기', description: '새 탭 메뉴에 나타나지 않습니다.',
      control: <Toggle value={!!own.hidden} on_change={v => patch_profile(editing, { hidden: v || undefined })} /> },
  ]

  const global_appearance = (
    <AppearanceEditor fonts={fonts} value={draft}
      is_set={key => key in default_settings && draft[key as keyof Appearance] !== default_settings[key as keyof Appearance]}
      on_change={change => patch(change)}
      on_reset={keys => patch(Object.fromEntries(keys.filter(k => k in default_settings).map(k => [k, default_settings[k as keyof Appearance]])))} />
  )
  const scoped_appearance = () => (
    <AppearanceEditor key={`${editing}-${revision}`} fonts={fonts}
      value={resolve_appearance(draft, own)}
      is_set={key => own[key as keyof Appearance] !== undefined}
      on_change={change => set_option(change)}
      on_reset={keys => set_option(Object.fromEntries(keys.map(k => [k, undefined])) as Partial<Appearance>)} />
  )

  const needle = query.trim().toLowerCase()
  const found = Object.values(section_items).flat().filter(i => (i.title + i.description).toLowerCase().includes(needle))
  const links = (names: Exclude<Sub, ''>[]) => names.map(name => (
    <button className="card link" key={name} onClick={() => setSub(name)}><span>{name}</span><ChevronRight size={17} /></button>
  ))

  let body: ReactNode
  if (needle) {
    body = <><h1>검색 결과</h1>{cards(found)}{found.length === 0 && <p className="muted">일치하는 설정이 없습니다.</p>}</>
  } else if (page === add_page) {
    body = (
      <>
        <h1>새 프로필 추가</h1>
        <button className="primary action" onClick={() => add_profile()}><Plus size={17} />새 빈 프로필</button>
        <div className="card spaced">
          <div className="card-text"><b>프로필 복제</b></div>
          <select value={source} onChange={e => setSource(e.target.value)}>
            {profiles.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </div>
        <button className="primary action" onClick={() => { const p = profiles.find(p => p.id === source) ?? profiles[0]; if (p) add_profile(p) }}><Copy size={16} />중복</button>
      </>)
  } else if (page === md_page) {
    body = <MarkdownPage own={draft.profiles[markdown_id] ?? {}} patch={change => patch_profile(markdown_id, change)} fonts={fonts} revision={revision} />
  } else if (page === json_page) {
    body = <JsonPage own={draft.profiles[json_id] ?? {}} patch={change => patch_profile(json_id, change)} fonts={fonts} revision={revision} />
  } else if (editing !== null) {
    const heading = custom ? own.name || '이름 없음' : target?.name
    body = sub ? (
      <>
        <h1><button className="crumb" onClick={() => setSub('')}>{heading}</button> <ChevronRight size={18} /> {sub}</h1>
        {sub === '모양' ? scoped_appearance() : cards(sub_items[sub])}
      </>
    ) : (
      <>
        <h1>{heading}</h1>
        {editing && target && <>
          {cards(profile_items.slice(0, custom ? 3 : 2))}
          <IconPicker key={`${editing}-${revision}`} profileId={editing} value={own.icon}
            on_change={icon => patch_profile(editing, { icon })}
            on_browse={browse('image', path => patch_profile(editing, { icon: path }))} />
          {cards(profile_items.slice(custom ? 3 : 2))}
        </>}
        <h2>추가 설정</h2>
        {links(['모양', '상호 작용', '터미널 에뮬레이션', '고급'])}
        {custom && <button className="danger action" onClick={() => delete_profile(editing)}><Trash2 size={16} />프로필 삭제</button>}
      </>)
  } else {
    const bound = resolve_bindings(draft.keybindings)
    const keys_changed = actions.some(a => bound[a.id] !== a.fallback)
    const reset_all = page === '작업' && (
      <button className="secondary action" data-field="keys-reset-all" disabled={!keys_changed}
        title="모든 동작의 키를 기본값으로 되돌립니다 (저장 전까지는 취소할 수 있습니다)"
        onClick={() => { patch({ keybindings: {} }); setRevision(r => r + 1) }}><Undo2 size={16} />모두 기본값으로 되돌리기</button>
    )
    const link_page = (
      <LinkSettingsPage settings={draft} on_change={links => patch({ links })}
        on_extensions={(id, list) => patch_profile(id, { extensions: list })}
        on_browse={apply => browse('program', apply)} />
    )
    body = <><h1>{page}</h1>{page === '모양' ? global_appearance : cards(section_items[page] ?? [])}{page === '링크' && link_page}{reset_all}</>
  }

  const start_nav_drag = (e: React.PointerEvent, id: string) => {
    suppressClick.current = false
    if (e.button !== 0 || stopNavDrag.current) return
    const rects = [...(e.currentTarget.parentElement?.querySelectorAll('.nav-item[data-profile]') ?? [])].map(n => n.getBoundingClientRect())
    const from = profiles.findIndex(p => p.id === id)
    const self = rects[from]
    if (!self || rects.length < 2) return
    const gap = rects[1].top - rects[0].bottom
    const shift = self.height + gap
    const startY = e.clientY
    let state: NavDrag | null = null
    let timer = 0
    const on_move = (ev: PointerEvent) => {
      const raw = ev.clientY - startY
      if (!state && Math.abs(raw) < 5) return
      suppressClick.current = true
      const dy = Math.min(Math.max(raw, rects[0].top - self.top), rects[rects.length - 1].bottom - self.bottom)
      const to = drop_index(rects, from, 'y', dy)
      state = { id, from, to, dy, shift, settling: false }
      setNavDrag(state)
    }
    const finish = () => { detach(); window.clearTimeout(timer); stopNavDrag.current = null; setNavDrag(null) }
    const detach = track_pointer(on_move, () => on_up(), () => finish())
    const on_up = () => {
      detach()
      if (!state) { finish(); return }
      const { to } = state
      const settle = to > from ? rects[to].bottom - self.bottom : to < from ? rects[to].top - self.top : 0
      setNavDrag({ ...state, dy: settle, settling: true })
      timer = window.setTimeout(() => {
        finish()
        if (to !== from) {
          const ids = profiles.map(p => p.id)
          ids.splice(to, 0, ids.splice(from, 1)[0])
          patch({ profileOrder: ids })
        }
      }, 180)
    }
    stopNavDrag.current = finish
  }

  const nav_item = (key: string, label: string, icon: ReactNode, profileIndex = -1) => {
    let style: React.CSSProperties | undefined
    if (navDrag && profileIndex >= 0) {
      if (profiles[profileIndex].id === navDrag.id) {
        style = { transform: `translateY(${navDrag.dy}px)`, zIndex: 2, position: 'relative', background: '#3a3a3a',
          transition: navDrag.settling ? 'transform 180ms ease' : 'none' }
      } else {
        let move = 0
        if (profileIndex > navDrag.from && profileIndex <= navDrag.to) move = -navDrag.shift
        if (profileIndex < navDrag.from && profileIndex >= navDrag.to) move = navDrag.shift
        style = { transform: `translateY(${move}px)`, transition: 'transform 180ms ease' }
      }
    }
    return (
    <button key={key} title={label} data-page={key} style={style}
      data-profile={profileIndex >= 0 ? profiles[profileIndex].id : undefined}
      onPointerDown={profileIndex >= 0 ? e => start_nav_drag(e, profiles[profileIndex].id) : undefined}
      className={'nav-item' + (!needle && key === page ? ' on' : '')}
      onClick={() => { if (suppressClick.current) { suppressClick.current = false; return } go(key) }}>
      {icon}{!compact && <span>{label}</span>}
    </button>
    )
  }

  return (
    <div ref={rootRef} className={'settings' + (compact ? ' compact' : '')}>
      <div className="settings-main">
        <nav>
          <button className="nav-toggle" title="메뉴" onClick={() => setCompact(v => !v)}><Menu size={20} /></button>
          {!compact && (
            <div className="settings-search">
              <input type="text" value={query} placeholder="설정 검색" onChange={e => setQuery(e.target.value)} />
              <Search size={15} />
            </div>
          )}
          {sections.map(s => nav_item(s.name, s.name, s.icon))}
          {!compact && <div className="nav-group">프로필</div>}
          {profiles.map((p, i) => nav_item(`profile:${p.id}`, p.name, <ProfileIcon id={p.id} icon={draft.profiles[p.id]?.icon} admin={draft.profiles[p.id]?.admin} size={18} />, i))}
          {nav_item(md_page, '마크다운', <FileText size={18} />)}
          {nav_item(json_page, 'JSON', <Braces size={18} />)}
          {nav_item(add_page, '새 프로필 추가', <Plus size={18} />)}
        </nav>
        <section>{body}</section>
      </div>
      <footer>
        <button className="json-link" onClick={() => void open_settings_file().catch(e => setMessage(String(e)))}>
          <FileJson size={18} /><span>Json 파일 열기</span>
        </button>
        <span className="message">{message}</span>
        <button className="primary" onClick={() => void save()}>저장</button>
        <button className="secondary" onClick={cancel}>변경 내용 취소</button>
      </footer>
    </div>
  )
}
