import { useEffect, useState, type ReactNode } from 'react'
import { Brush, ChevronRight, Copy, FileJson, Layers, Menu, MousePointer2, Palette, Play, Plus, Search, Trash2 } from 'lucide-react'
import { open_settings_file, pick_path, read_autostart, write_autostart, type Profile } from '../bridge'
import { list_all_profiles, type CloseOnExit, type CursorStyle, type ProfileOptions, type ProfileSettings, type Settings } from '../settings'
import { scheme_names, schemes } from '../terminal/theme'
import { ProfileIcon } from './ProfileIcon'

type Props = {
  settings: Settings
  detected: Profile[]
  on_save: (next: Settings) => Promise<void>
}

type Item = { title: string; description: string; control: ReactNode }
type Sub = '' | '모양' | '터미널 에뮬레이션' | '고급'

const sections = [
  { name: '시작', icon: Play },
  { name: '상호 작용', icon: MousePointer2 },
  { name: '모양', icon: Brush },
  { name: '색 구성표', icon: Palette },
]
const defaults_page = 'profile:'
const add_page = 'add'

function Toggle({ value, on_change }: { value: boolean; on_change: (v: boolean) => void }) {
  return (
    <label className="toggle">
      <span>{value ? '켬' : '끔'}</span>
      <input type="checkbox" checked={value} onChange={e => on_change(e.target.checked)} />
      <i />
    </label>
  )
}

function format_env(env: Record<string, string> | undefined): string {
  return Object.entries(env ?? {}).map(([k, v]) => `${k}=${v}`).join('\n')
}

function parse_env(text: string): Record<string, string> | undefined {
  const pairs = text.split('\n')
    .filter(line => line.indexOf('=') > 0)
    .map(line => [line.slice(0, line.indexOf('=')).trim(), line.slice(line.indexOf('=') + 1)] as const)
    .filter(([key]) => key)
  return pairs.length ? Object.fromEntries(pairs) : undefined
}

function EnvEditor({ value, on_change }: { value: Record<string, string> | undefined; on_change: (v: Record<string, string> | undefined) => void }) {
  const [text, setText] = useState(() => format_env(value))
  return <textarea rows={4} value={text} placeholder={'이름=값 (한 줄에 하나)'}
    onChange={e => { setText(e.target.value); on_change(parse_env(e.target.value)) }} />
}

function number_or_unset(text: string): number | undefined {
  return text === '' ? undefined : Number(text)
}

export function SettingsPage({ settings, detected, on_save }: Props) {
  const [draft, setDraft] = useState(settings)
  const [revision, setRevision] = useState(0)
  const [autostart, setAutostart] = useState(false)
  const [savedAutostart, setSavedAutostart] = useState(false)
  const [page, setPage] = useState(sections[0].name)
  const [sub, setSub] = useState<Sub>('')
  const [query, setQuery] = useState('')
  const [compact, setCompact] = useState(false)
  const [message, setMessage] = useState('')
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
    if (page.startsWith('profile:') && page !== defaults_page && !list_all_profiles(detected, settings).some(p => `profile:${p.id}` === page)) go(sections[0].name)
    setMessage('')
  }

  const browse = (kind: 'folder' | 'program' | 'image', apply: (path: string) => void) => () => {
    void pick_path(kind).then(path => { if (path) apply(path) }, e => setMessage(String(e)))
  }

  const select_scheme = (value: string | undefined, apply: (v: string | undefined) => void, optional: boolean) => (
    <select value={value ?? ''} onChange={e => apply(e.target.value || undefined)}>
      {optional && <option value="">기본값 사용</option>}
      {scheme_names.map(n => <option key={n}>{n}</option>)}
    </select>
  )

  const section_items: Record<string, Item[]> = {
    '시작': [
      { title: '기본 프로필', description: "'+' 를 누르거나 Ctrl+Shift+T 로 열리는 프로필입니다.",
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
    '상호 작용': [
      { title: '선택 시 자동 복사', description: '마우스로 선택한 내용을 바로 클립보드에 복사합니다.',
        control: <Toggle value={draft.copyOnSelect} on_change={v => patch({ copyOnSelect: v })} /> },
      { title: '우클릭 붙여넣기', description: '선택한 내용이 없을 때 우클릭하면 붙여넣습니다.',
        control: <Toggle value={draft.rightClickPaste} on_change={v => patch({ rightClickPaste: v })} /> },
    ],
    '모양': [
      { title: '글꼴', description: '앞에서부터 설치된 글꼴을 사용합니다.',
        control: <input type="text" value={draft.fontFamily} onChange={e => patch({ fontFamily: e.target.value })} /> },
      { title: '글자 크기', description: '8 ~ 40',
        control: <input type="number" min={8} max={40} value={draft.fontSize} onChange={e => patch({ fontSize: Number(e.target.value) })} /> },
      { title: '커서 모양', description: '입력 위치에 표시되는 커서입니다.',
        control: (
          <select value={draft.cursorStyle} onChange={e => patch({ cursorStyle: e.target.value as CursorStyle })}>
            <option value="bar">막대</option><option value="block">상자</option><option value="underline">밑줄</option>
          </select>) },
      { title: '여백', description: '터미널 안쪽 여백 (0 ~ 40px)',
        control: <input type="number" min={0} max={40} value={draft.padding} onChange={e => patch({ padding: Number(e.target.value) })} /> },
    ],
    '색 구성표': [
      { title: '색 구성표', description: '프로필에서 따로 정하지 않으면 이 색을 씁니다.',
        control: (
          <div className="scheme-picker">
            {select_scheme(draft.scheme, v => patch({ scheme: v! }), false)}
            <div className="swatches" style={{ background: schemes[draft.scheme].background }}>
              {(['red', 'green', 'yellow', 'blue', 'magenta', 'cyan'] as const).map(c =>
                <i key={c} style={{ background: schemes[draft.scheme][c] }} />)}
            </div>
          </div>) },
    ],
  }

  const editing = page.startsWith('profile:') ? page.slice(8) : null
  const isDefaults = editing === ''
  const target = profiles.find(p => p.id === editing)
  const own: ProfileSettings = editing ? draft.profiles[editing] ?? {} : draft.defaults
  const set_option = (change: ProfileOptions) => {
    if (editing) patch_profile(editing, change)
    else patch({ defaults: { ...draft.defaults, ...change } })
  }

  const cwd_item: Item = { title: '시작 디렉터리', description: '비워 두면 기본값(없으면 사용자 폴더)에서 시작합니다.',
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

  const sub_items: Record<Exclude<Sub, ''>, Item[]> = {
    '모양': [
      { title: '글꼴', description: '비워 두면 기본값을 씁니다.',
        control: <input type="text" value={own.fontFamily ?? ''} placeholder="기본값 사용" onChange={e => set_option({ fontFamily: e.target.value || undefined })} /> },
      { title: '글자 크기', description: '비워 두면 기본값을 씁니다. (8 ~ 40)',
        control: <input type="number" data-field="fontSize" value={own.fontSize ?? ''} placeholder="기본값 사용" onChange={e => set_option({ fontSize: number_or_unset(e.target.value) })} /> },
      { title: '색 구성표', description: '이 프로필에만 적용됩니다.',
        control: select_scheme(own.scheme, v => set_option({ scheme: v }), true) },
      { title: '커서 모양', description: '이 프로필에만 적용됩니다.',
        control: (
          <select value={own.cursorStyle ?? ''} onChange={e => set_option({ cursorStyle: (e.target.value || undefined) as CursorStyle | undefined })}>
            <option value="">기본값 사용</option><option value="bar">막대</option><option value="block">상자</option><option value="underline">밑줄</option>
          </select>) },
      { title: '여백', description: '비워 두면 기본값을 씁니다. (0 ~ 40px)',
        control: <input type="number" value={own.padding ?? ''} placeholder="기본값 사용" onChange={e => set_option({ padding: number_or_unset(e.target.value) })} /> },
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
            <option value="">기본값 사용</option><option value="close">탭 닫기</option><option value="keep">화면 유지</option>
          </select>) },
    ],
  }

  const custom = !!own.custom
  const profile_items: Item[] = !editing || !target ? [] : [
    { title: '이름', description: '드롭다운에 표시되는 프로필의 이름입니다.',
      control: <input type="text" data-field="name" disabled={!custom} value={custom ? own.name ?? '' : target.name} onChange={e => patch_profile(editing, { name: e.target.value })} /> },
    ...(custom ? [{ title: '명령줄', description: '프로필에서 실행할 프로그램과 인자입니다. 예: cmd /k C:\\DEV\\run.bat',
      control: (
        <div className="field-row">
          <input type="text" data-field="commandline" value={own.commandline ?? ''} onChange={e => patch_profile(editing, { commandline: e.target.value })} />
          <button className="secondary" onClick={browse('program', path => patch_profile(editing, { commandline: `"${path}"` }))}>찾아보기</button>
        </div>) }] : []),
    cwd_item,
    { title: '아이콘', description: '이모지 또는 이미지 파일 위치입니다.',
      control: (
        <div className="field-row">
          <ProfileIcon id={editing} icon={own.icon} size={20} />
          <input type="text" data-field="icon" value={own.icon ?? ''} placeholder="예: 🚀" onChange={e => patch_profile(editing, { icon: e.target.value || undefined })} />
          <button className="secondary" onClick={browse('image', path => patch_profile(editing, { icon: path }))}>찾아보기</button>
        </div>) },
    { title: '탭 제목', description: '비워 두면 프로필 이름이 탭에 표시됩니다.',
      control: <input type="text" data-field="tabTitle" value={own.tabTitle ?? ''} placeholder="없음" onChange={e => patch_profile(editing, { tabTitle: e.target.value || undefined })} /> },
    { title: '탭 색', description: '이 프로필 탭의 배경색입니다.',
      control: (
        <div className="field-row">
          <input type="color" data-field="tabColor" value={own.tabColor ?? '#0c0c0c'} onChange={e => patch_profile(editing, { tabColor: e.target.value })} />
          <button className="secondary" disabled={!own.tabColor} onClick={() => patch_profile(editing, { tabColor: undefined })}>없음</button>
        </div>) },
    { title: '이 프로필을 관리자 권한으로 실행', description: '열 때 Windows 확인 창이 뜨고, 관리자 권한의 새 터미널 창에서 열립니다. 이미 관리자 창이면 그 창에서 열립니다.',
      control: <Toggle value={!!own.admin} on_change={v => patch_profile(editing, { admin: v || undefined })} /> },
    { title: '드롭다운에서 프로필 숨기기', description: '새 탭 메뉴에 나타나지 않습니다.',
      control: <Toggle value={!!own.hidden} on_change={v => patch_profile(editing, { hidden: v || undefined })} /> },
  ]

  const needle = query.trim().toLowerCase()
  const found = Object.values(section_items).flat().filter(i => (i.title + i.description).toLowerCase().includes(needle))
  const cards = (items: Item[]) => items.map(i => (
    <div className="card" key={i.title}>
      <div className="card-text"><b>{i.title}</b><small>{i.description}</small></div>
      {i.control}
    </div>
  ))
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
  } else if (editing !== null) {
    const heading = isDefaults ? '기본값' : (custom ? own.name || '이름 없음' : target?.name)
    body = sub ? (
      <>
        <h1><button className="crumb" onClick={() => setSub('')}>{heading}</button> <ChevronRight size={18} /> {sub}</h1>
        {cards(sub_items[sub])}
      </>
    ) : (
      <>
        <h1>{heading}</h1>
        {isDefaults && <p className="muted">모든 프로필에 적용됩니다. 프로필에서 따로 정한 값이 우선합니다.</p>}
        {cards(isDefaults ? [cwd_item] : profile_items)}
        <h2>추가 설정</h2>
        {links(['모양', '터미널 에뮬레이션', '고급'])}
        {custom && <button className="danger action" onClick={() => delete_profile(editing)}><Trash2 size={16} />프로필 삭제</button>}
      </>)
  } else {
    body = <><h1>{page}</h1>{cards(section_items[page] ?? [])}</>
  }

  const nav_item = (key: string, label: string, icon: ReactNode) => (
    <button key={key} title={label} data-page={key}
      className={'nav-item' + (!needle && key === page ? ' on' : '')}
      onClick={() => go(key)}>
      {icon}{!compact && <span>{label}</span>}
    </button>
  )

  return (
    <div className={'settings' + (compact ? ' compact' : '')}>
      <div className="settings-main">
        <nav>
          <button className="nav-toggle" title="메뉴" onClick={() => setCompact(v => !v)}><Menu size={20} /></button>
          {!compact && (
            <div className="settings-search">
              <input type="text" value={query} placeholder="설정 검색" onChange={e => setQuery(e.target.value)} />
              <Search size={15} />
            </div>
          )}
          {sections.map(s => nav_item(s.name, s.name, <s.icon size={18} />))}
          {!compact && <div className="nav-group">프로필</div>}
          {nav_item(defaults_page, '기본값', <Layers size={18} />)}
          {profiles.map(p => nav_item(`profile:${p.id}`, p.name, <ProfileIcon id={p.id} icon={draft.profiles[p.id]?.icon} size={18} />))}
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
