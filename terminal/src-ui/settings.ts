import type { Profile } from './bridge'
import { actions, is_valid_chord } from './keybindings'
import { resolve_scheme_name } from './terminal/theme'
import { clean_fonts } from './font_list'

export type Mode = 'tab' | 'split'
export type CursorStyle = 'block' | 'bar' | 'underline'
export type CloseOnExit = 'close' | 'keep' | 'auto'

export type Appearance = {
  fontFamily: string
  fontSize: number
  fontWeight: number
  scheme: string
  foreground?: string
  background?: string
  selectionBackground?: string
  cursorStyle: CursorStyle
}

// 프로필에 값이 없는 모양 항목은 전체 설정을 따른다
export type ProfileOptions = Partial<Appearance> & {
  cwd?: string
  inheritCwd?: boolean
  scrollback?: number
  term?: string
  env?: Record<string, string>
  closeOnExit?: CloseOnExit
}
export type ProfileSettings = ProfileOptions & {
  custom?: boolean
  name?: string
  commandline?: string
  arguments?: string
  icon?: string
  followTitle?: boolean
  tabColor?: string
  admin?: boolean
  hidden?: boolean
  palette?: true // true 일 때만 이 프로필에서 명령 팔레트 키를 앱이 쓴다. 아니면 프로그램에 넘긴다 (기본 사용 안 함)
  quickPalette?: QuickPalette // 빠른 팔레트 모드. 기본 off (사용 안 함)
  tabToSpaces?: false // JSON 전용: false 면 탭 글자를 공백으로 바꾸지 않는다 (기본: 열 때·저장할 때 바꾼다)
  tabWidth?: number // JSON 전용: 탭 하나를 바꿀 공백 수 (2, 4, 8 중 하나, 기본 2)
  trimEnd?: false // JSON 전용: false 면 파일 끝의 공백·빈 줄을 지우지 않는다 (기본: 열 때·저장할 때 지운다)
  pinToolbar?: false // 마크다운·JSON 전용: false 면 시작할 때 도구 줄을 숨겨 둔다 (기본 고정)
  jsonTheme?: string // JSON 전용: 편집기의 색 테마(json_themes 의 이름). 기본 vscode-2026-dark
  mdTheme?: string // 마크다운 전용: 문서의 색 테마(md_themes 의 이름). 기본 github-dark
  codeTheme?: string // 마크다운 전용: 코드 블록 색 테마(highlight.js 테마 이름). 기본 github-dark
  extensions?: string[] // 마크다운·JSON 전용: 이 보기로 여는 파일 확장자 (점 없이). 기본은 아래 *_extensions_default
}
// 마크다운·JSON 보기는 목록에 나오지 않는 예약된 프로필이다. 값이 없는 항목은 터미널이 아니라 이 기본값을 쓴다
export const markdown_id = 'markdown'
export const json_id = 'json'
// JSON 보기 프로필이 화면에 바로 반영하는 외형 항목 (Ctrl+= 로 바뀐 크기를 설정 화면의 편집 중인 값에도 반영하는 데 쓴다)
export const json_appearance_keys = ['fontFamily', 'fontSize', 'fontWeight', 'pinToolbar', 'jsonTheme', 'tabToSpaces', 'tabWidth', 'trimEnd'] as const
// 열 수 있는 파일 확장자의 기본값
export const markdown_extensions_default = ['md', 'markdown']
export const json_tab_widths = [2, 4, 8] as const
export const json_tab_width_default = 2
export const json_extensions_default = ['json', 'jsonc', 'jsonl', 'ndjson']
export const markdown_appearance_keys = ['fontFamily', 'fontSize', 'fontWeight', 'foreground', 'background', 'pinToolbar', 'mdTheme', 'codeTheme'] as const
// 마크다운 문서의 색 테마 (github-markdown-css 5.9.0, MIT. vendor/github-markdown-css 참고). 터미널 색 구성표와는 별개다
export type MdTheme = { value: string; label: string; dark: boolean; bg: string; fg: string; link: string; line: string; code: string; pre: string; dim: string; sel: string; h?: string; codeFg?: string } // h: 제목 색(없으면 글자색), codeFg: 본문 속 코드의 글자색(없으면 글자색)
export const md_themes: MdTheme[] = [
  { value: 'github-light', label: 'GitHub Light', dark: false, bg: '#ffffff', fg: '#1f2328', link: '#0969da', line: '#d1d9e0', code: '#818b981f', pre: '#f6f8fa', dim: '#59636e', sel: '#0969da33' },
  { value: 'github-dark', label: 'GitHub Dark', dark: true, bg: '#0d1117', fg: '#f0f6fc', link: '#4493f8', line: '#3d444d', code: '#656c7633', pre: '#151b23', dim: '#9198a1', sel: '#4493f84d' },
  { value: 'github-dark-dimmed', label: 'GitHub Dark Dimmed', dark: true, bg: '#212830', fg: '#f0f6fc', link: '#478be6', line: '#3d444d', code: '#656c7633', pre: '#262c36', dim: '#9198a1', sel: '#478be64d' },
  { value: 'github-dark-high-contrast', label: 'GitHub Dark High Contrast', dark: true, bg: '#010409', fg: '#ffffff', link: '#74b9ff', line: '#b7bdc8', code: '#212830', pre: '#151b23', dim: '#b7bdc8', sel: '#74b9ff4d' },
  { value: 'github-light-high-contrast', label: 'GitHub Light High Contrast', dark: false, bg: '#ffffff', fg: '#0e1116', link: '#0349b4', line: '#454c54', code: '#818b981f', pre: '#f6f8fa', dim: '#4b535d', sel: '#0349b433' },
  // raycon/vscode-markdown-style (MIT). 원본에 배경색이 없어 VS Code 기본 배경을 썼다
  { value: 'vscode-light', label: 'VS Code Light', dark: false, bg: '#ffffff', fg: '#333333', link: '#2980b9', line: '#dddddd', code: '#0000000d', pre: '#f8f8f8', dim: '#777777', sel: '#add6ff', codeFg: '#c0392b' },
  { value: 'material-dark', label: 'Material Dark', dark: true, bg: '#1e1e1e', fg: '#abb2bf', link: '#61afef', line: '#2c323c', code: '#2c323c', pre: '#2c323c', dim: '#5c6370', sel: '#3e4451', h: '#e06c75', codeFg: '#90c378' },
]
export const md_theme_default = 'github-dark'
// 이름에 맞는 문서 테마. 이름이 없거나 모르는 값이면 기본 테마 (목록 순서와 상관없다)
export function find_md_theme(name: string | undefined): MdTheme {
  return md_themes.find(t => t.value === name) ?? md_themes.find(t => t.value === md_theme_default)!
}
// JSON 편집기의 색 테마. 색은 각 테마의 VS Code 테마 파일에서 JSON 토큰(키, 문자열, 숫자, true/false/null, 주석)에 적용되는 값을 그대로 옮겼다
// (VS Code 기본 테마(Dark 는 2026 Dark, 나머지는 Dark+/Light+ 등): microsoft/vscode, GitHub: primer/github-vscode-theme, One Dark Pro: Binaryify/OneDark-Pro. 모두 MIT, vendor/vscode-themes 참고).
// cursor, sel 이 테마에 없으면 글자색과 배경색에서 계산한다
export type JsonTheme = { value: string; label: string; dark: boolean; bg: string; fg: string; key: string; str: string; num: string; bool: string; com: string; cursor?: string; sel?: string }
export const json_themes: JsonTheme[] = [
  { value: 'vscode-2026-dark', label: 'VS Code Dark', dark: true, bg: '#121314', fg: '#bbbebf', key: '#7ee787', str: '#a5d6ff', num: '#b5cea8', bool: '#569cd6', com: '#8b949e', cursor: '#bbbebf', sel: '#276782dd' },
  { value: 'vscode-dark', label: 'VS Code Dark+', dark: true, bg: '#1e1e1e', fg: '#d4d4d4', key: '#9cdcfe', str: '#ce9178', num: '#b5cea8', bool: '#569cd6', com: '#6a9955' },
  { value: 'vscode-light', label: 'VS Code Light+', dark: false, bg: '#ffffff', fg: '#000000', key: '#0451a5', str: '#a31515', num: '#098658', bool: '#0000ff', com: '#008000' },
  { value: 'github-dark', label: 'GitHub Dark', dark: true, bg: '#24292e', fg: '#e1e4e8', key: '#79b8ff', str: '#9ecbff', num: '#79b8ff', bool: '#79b8ff', com: '#6a737d', cursor: '#c8e1ff', sel: '#3392ff44' },
  { value: 'github-light', label: 'GitHub Light', dark: false, bg: '#ffffff', fg: '#24292e', key: '#005cc5', str: '#032f62', num: '#005cc5', bool: '#005cc5', com: '#6a737d', cursor: '#044289', sel: '#0366d625' },
  { value: 'one-dark-pro', label: 'One Dark Pro', dark: true, bg: '#282c34', fg: '#abb2bf', key: '#e06c75', str: '#98c379', num: '#d19a66', bool: '#56b6c2', com: '#7f848e', cursor: '#528bff', sel: '#67769660' },
  { value: 'monokai', label: 'Monokai', dark: true, bg: '#272822', fg: '#f8f8f2', key: '#66d9ef', str: '#cfcfc2', num: '#ae81ff', bool: '#ae81ff', com: '#88846f', cursor: '#f8f8f0', sel: '#878b9180' },
  { value: 'solarized-light', label: 'Solarized Light', dark: false, bg: '#fdf6e3', fg: '#657b83', key: '#859900', str: '#2aa198', num: '#d33682', bool: '#b58900', com: '#93a1a1', cursor: '#657b83', sel: '#eee8d5' },
]
export const json_theme_default = 'vscode-2026-dark'
export function find_json_theme(name: string | undefined): JsonTheme {
  return json_themes.find(t => t.value === name) ?? json_themes.find(t => t.value === json_theme_default)!
}
// 코드 블록 색 테마: highlight.js 가 기본으로 들고 있는 것 중 고른 10개 (vendor/highlight.js/styles/<value>.css). bg, fg 는 그 CSS 의 .hljs 색 (선택기 칩 색칠용)
export const code_themes = [
  { value: 'github-dark', label: 'GitHub Dark', dark: true, bg: '#0d1117', fg: '#c9d1d9' },
  { value: 'atom-one-dark', label: 'Atom One Dark', dark: true, bg: '#282c34', fg: '#abb2bf' },
  { value: 'monokai', label: 'Monokai', dark: true, bg: '#272822', fg: '#dddddd' },
  { value: 'nord', label: 'Nord', dark: true, bg: '#2e3440', fg: '#d8dee9' },
  { value: 'vs2015', label: 'Visual Studio 2015', dark: true, bg: '#1e1e1e', fg: '#dcdcdc' },
  { value: 'tokyo-night-dark', label: 'Tokyo Night', dark: true, bg: '#1a1b26', fg: '#9aa5ce' },
  { value: 'github', label: 'GitHub', dark: false, bg: '#ffffff', fg: '#24292e' },
  { value: 'atom-one-light', label: 'Atom One Light', dark: false, bg: '#fafafa', fg: '#383a42' },
  { value: 'vs', label: 'Visual Studio', dark: false, bg: '#ffffff', fg: '#000000' },
  { value: 'intellij-light', label: 'IntelliJ Light', dark: false, bg: '#ffffff', fg: '#000000' },
] as const
export const code_theme_default = 'github-dark'
export const quick_palettes = ['off', 'completion', 'history', 'open', 'find'] as const
export type QuickPalette = typeof quick_palettes[number]
export const busy_styles = ['off', 'ring', 'wave', 'pulse', 'braille', 'bars', 'orbit', 'prompt', 'breathe', 'grid'] as const
export type BusyStyle = typeof busy_styles[number]
export const busy_tones = ['normal', 'soft', 'softer'] as const
export type BusyTone = typeof busy_tones[number]

export type Settings = Appearance & {
  defaultProfile: string
  startup: 'default' | 'none'
  copyOnSelect: boolean
  rightClickPaste: boolean
  busyStyle: BusyStyle
  busyTone: BusyTone
  profileOrder: string[]
  keybindings: Record<string, string>
  profiles: Record<string, ProfileSettings>
}

export const default_settings: Settings = {
  defaultProfile: 'powershell',
  startup: 'default',
  copyOnSelect: false,
  rightClickPaste: true,
  busyStyle: 'braille',
  busyTone: 'soft',
  profileOrder: [],
  keybindings: {},
  fontFamily: 'Consolas, D2Coding, Malgun Gothic, monospace',
  fontSize: 14,
  fontWeight: 400,
  cursorStyle: 'bar',
  scheme: 'VS Code',
  profiles: {},
}

function as_record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function clamp_number(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback
}

function normalize_appearance(r: Record<string, unknown>): Partial<Appearance> {
  const out: Partial<Appearance> = {}
  if (typeof r.fontFamily === 'string' && r.fontFamily) { const f = clean_fonts(r.fontFamily); if (f) out.fontFamily = f }
  if (typeof r.fontSize === 'number') out.fontSize = clamp_number(r.fontSize, 8, 40, 14)
  if (typeof r.fontWeight === 'number') out.fontWeight = clamp_number(r.fontWeight, 100, 900, 400)
  const scheme = resolve_scheme_name(r.scheme)
  if (scheme) out.scheme = scheme
  for (const key of ['foreground', 'background', 'selectionBackground'] as const) {
    const v = r[key]
    if (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v)) out[key] = v
  }
  if (r.cursorStyle === 'block' || r.cursorStyle === 'bar' || r.cursorStyle === 'underline') out.cursorStyle = r.cursorStyle
  return out
}

function normalize_options(raw: unknown): ProfileOptions {
  const r = as_record(raw)
  const out: ProfileOptions = normalize_appearance(r)
  for (const key of ['cwd', 'term'] as const) {
    const v = r[key]
    if (typeof v === 'string' && v) out[key] = v
  }
  if (typeof r.inheritCwd === 'boolean') out.inheritCwd = r.inheritCwd
  if (typeof r.scrollback === 'number') out.scrollback = Math.round(clamp_number(r.scrollback, 0, 200000, 10000))
  if (r.closeOnExit === 'close' || r.closeOnExit === 'keep' || r.closeOnExit === 'auto') out.closeOnExit = r.closeOnExit
  const env = Object.entries(as_record(r.env)).filter((e): e is [string, string] => !!e[0] && typeof e[1] === 'string')
  if (env.length) out.env = Object.fromEntries(env)
  return out
}

function normalize_profile(raw: unknown, id: string): ProfileSettings {
  const r = as_record(raw)
  const out: ProfileSettings = normalize_options(raw)
  for (const key of ['name', 'commandline', 'arguments', 'icon'] as const) {
    const v = r[key]
    if (typeof v === 'string' && v) out[key] = v
  }
  if (typeof r.tabColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.tabColor)) out.tabColor = r.tabColor
  for (const key of ['custom', 'admin', 'hidden', 'followTitle'] as const) {
    if (r[key] === true) out[key] = true
  }
  if (r.palette === true) out.palette = true
  if (r.pinToolbar === false) out.pinToolbar = false
  if (id === json_id) {
    if (r.tabToSpaces === false) out.tabToSpaces = false
    if (r.trimEnd === false) out.trimEnd = false
    if (json_tab_widths.some(w => w === r.tabWidth) && r.tabWidth !== json_tab_width_default) out.tabWidth = r.tabWidth as number
  }
  if (id === markdown_id || id === json_id) {
    const list = clean_extensions(r.extensions)
    const fallback = id === markdown_id ? markdown_extensions_default : json_extensions_default
    if (list && (list.length !== fallback.length || list.some((e, i) => e !== fallback[i]))) out.extensions = list
  }
  if (md_themes.some(t => t.value === r.mdTheme) && r.mdTheme !== md_theme_default) out.mdTheme = r.mdTheme as string
  if (json_themes.some(t => t.value === r.jsonTheme) && r.jsonTheme !== json_theme_default) out.jsonTheme = r.jsonTheme as string
  if (id === markdown_id) { delete out.scheme; delete out.selectionBackground } // 마크다운은 터미널 색 구성표를 쓰지 않는다
  if (id === json_id) { delete out.scheme; delete out.foreground; delete out.background; delete out.selectionBackground } // JSON 은 색 테마(jsonTheme)로 정한다
  if (code_themes.some(t => t.value === r.codeTheme) && r.codeTheme !== code_theme_default) out.codeTheme = r.codeTheme as string
  if (quick_palettes.includes(r.quickPalette as QuickPalette) && r.quickPalette !== 'off') out.quickPalette = r.quickPalette as QuickPalette
  return out
}

// 알려진 동작만, 빈 문자열(지정 안 함)이거나 쓸 수 있는 조합일 때만 남긴다
function normalize_keybindings(value: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  for (const a of actions) {
    const v = as_record(value)[a.id]
    if (v === '' || (typeof v === 'string' && is_valid_chord(v))) out[a.id] = v
  }
  return out
}

// 사용자가 손으로 고친 json 이 들어올 수 있으므로 항목별로 검사한다
export function normalize_settings(raw: unknown): Settings {
  const r = as_record(raw)
  const d = default_settings
  const text = (v: unknown, fallback: string) => typeof v === 'string' && v ? v : fallback
  const flag = (v: unknown, fallback: boolean) => typeof v === 'boolean' ? v : fallback
  const { fontFamily, fontSize, fontWeight, scheme, cursorStyle } = d
  return {
    fontFamily, fontSize, fontWeight, scheme, cursorStyle,
    ...normalize_appearance(r),
    defaultProfile: text(r.defaultProfile, d.defaultProfile),
    startup: r.startup === 'none' ? 'none' : 'default',
    copyOnSelect: flag(r.copyOnSelect, d.copyOnSelect),
    rightClickPaste: flag(r.rightClickPaste, d.rightClickPaste),
    busyStyle: busy_styles.find(v => v === r.busyStyle) ?? d.busyStyle,
    busyTone: busy_tones.find(v => v === r.busyTone) ?? d.busyTone,
    profileOrder: Array.isArray(r.profileOrder) ? [...new Set(r.profileOrder.filter((v): v is string => typeof v === 'string' && !!v))] : [],
    keybindings: normalize_keybindings(r.keybindings),
    profiles: Object.fromEntries(Object.entries(as_record(r.profiles)).map(([id, v]) => [id, normalize_profile(v, id)])),
  }
}

export function list_all_profiles(detected: Profile[], settings: Settings): Profile[] {
  const custom = Object.entries(settings.profiles)
    .filter(([id, p]) => p.custom && !detected.some(d => d.id === id))
    .map(([id, p]) => ({ id, name: p.name || id }))
  const all = [...detected, ...custom]
  // 저장된 순서가 먼저, 순서에 없는 프로필(새로 생긴 것)은 원래 순서대로 뒤에 붙는다
  const rank = (id: string) => { const i = settings.profileOrder.indexOf(id); return i < 0 ? Infinity : i }
  return all.map((p, i) => ({ p, i })).sort((a, b) => (rank(a.p.id) - rank(b.p.id)) || (a.i - b.i)).map(x => x.p)
}

export const markdown_defaults: Appearance = {
  fontFamily: 'Segoe UI, Malgun Gothic, sans-serif',
  fontSize: 14,
  fontWeight: 400,
  scheme: 'Dark+',
  cursorStyle: 'bar',
}

export const json_defaults: Appearance = {
  fontFamily: 'Consolas, D2Coding, Malgun Gothic, monospace',
  fontSize: 14,
  fontWeight: 400,
  scheme: 'VS Code',
  cursorStyle: 'bar',
}

// 확장자 목록을 다듬는다: 쉼표·공백으로 나누고, 앞의 *. 와 점을 떼고, 소문자로 바꾸고, 쓸 수 없는 글자가 든 것과 중복을 버린다
export function clean_extensions(value: unknown): string[] | undefined {
  const parts = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\s,;]+/) : null
  if (!parts) return undefined
  const out: string[] = []
  for (const part of parts) {
    if (typeof part !== 'string') continue
    const ext = part.trim().replace(/^\*?\./, '').toLowerCase()
    if (/^[a-z0-9_+-]+$/.test(ext) && !out.includes(ext)) out.push(ext)
  }
  return out
}

export type OpenExtensions = { markdown: string[]; json: string[] }
// 설정에서 정한 확장자 목록 (정하지 않았으면 기본값). 같은 확장자가 두 곳에 있으면 마크다운이 이긴다
export function open_extensions(settings: Settings): OpenExtensions {
  const md = settings.profiles[markdown_id]?.extensions ?? markdown_extensions_default
  const js = settings.profiles[json_id]?.extensions ?? json_extensions_default
  return { markdown: md, json: js.filter(e => !md.includes(e)) }
}

export type FileKind = 'markdown' | 'json'
// 경로가 어느 보기로 열리는지. 열 수 없으면 null
export function file_kind(path: string, ext: OpenExtensions): FileKind | null {
  const m = /\.([^.\\/]+)$/.exec(path)
  const e = m?.[1].toLowerCase()
  if (!e) return null
  return ext.markdown.includes(e) ? 'markdown' : ext.json.includes(e) ? 'json' : null
}

export type TerminalOptions = Appearance & {
  scrollback: number; closeOnExit: CloseOnExit; copyOnSelect: boolean; rightClickPaste: boolean
}

export function resolve_appearance(base: Appearance, ...layers: Partial<Appearance>[]): Appearance {
  const merged: Partial<Appearance> = Object.assign({}, ...layers)
  return {
    fontFamily: merged.fontFamily ?? base.fontFamily,
    fontSize: merged.fontSize ?? base.fontSize,
    fontWeight: merged.fontWeight ?? base.fontWeight,
    scheme: merged.scheme ?? base.scheme,
    foreground: merged.foreground ?? base.foreground,
    background: merged.background ?? base.background,
    selectionBackground: merged.selectionBackground ?? base.selectionBackground,
    cursorStyle: merged.cursorStyle ?? base.cursorStyle,
  }
}

export function resolve_options(settings: Settings, profileId: string): TerminalOptions {
  const own = settings.profiles[profileId] ?? {}
  return {
    ...resolve_appearance(settings, own),
    scrollback: own.scrollback ?? 10000,
    closeOnExit: own.closeOnExit ?? 'auto',
    copyOnSelect: settings.copyOnSelect,
    rightClickPaste: settings.rightClickPaste,
  }
}

// 저장 전에도 화면에 바로 반영하는 항목. 명령줄, 시작 디렉터리, 환경변수 등은 저장 후에 적용된다
const live_profile_keys = [
  'fontFamily', 'fontSize', 'fontWeight', 'scheme', 'foreground', 'background', 'selectionBackground', 'cursorStyle',
  'icon', 'followTitle', 'tabColor', 'admin', 'palette', 'quickPalette', 'mdTheme', 'jsonTheme', 'codeTheme', 'tabToSpaces', 'tabWidth', 'trimEnd', 'pinToolbar',
] as const

export function merge_preview(saved: Settings, draft: Settings | null): Settings {
  if (!draft) return saved
  const clean = normalize_settings(draft)
  const profiles: Record<string, ProfileSettings> = { ...saved.profiles }
  for (const [id, edited] of Object.entries(clean.profiles)) {
    if (edited.custom && !(id in saved.profiles)) continue
    profiles[id] = {
      ...saved.profiles[id],
      ...Object.fromEntries(live_profile_keys.map(key => [key, edited[key]])),
    }
  }
  return {
    ...saved,
    fontFamily: clean.fontFamily, fontSize: clean.fontSize, fontWeight: clean.fontWeight,
    scheme: clean.scheme, cursorStyle: clean.cursorStyle,
    busyStyle: clean.busyStyle, busyTone: clean.busyTone, profileOrder: clean.profileOrder,
    foreground: clean.foreground, background: clean.background, selectionBackground: clean.selectionBackground,
    profiles,
  }
}
