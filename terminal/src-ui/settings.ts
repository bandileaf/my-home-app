import type { Profile } from './bridge'
import { code_theme_default, code_themes, json_theme_default, json_themes, md_theme_default, md_themes } from './themes'
import { actions, is_valid_chord } from './keybindings'
import { resolve_scheme_name } from './terminal/theme'
import { clean_fonts } from './font_list'

export type Mode = 'tab' | 'split'
export type CursorStyle = 'block' | 'bar' | 'underline'
export type CloseOnExit = 'close' | 'keep' | 'auto'

export type TextAppearance = {
  fontFamily: string
  fontSize: number
  fontWeight: number
}

export type Appearance = TextAppearance & {
  scheme: string
  foreground?: string
  background?: string
  selectionBackground?: string
  cursorStyle: CursorStyle
}

export type ProfileOptions = Partial<Appearance> & {
  cwd?: string
  inheritCwd?: boolean
  scrollback?: number
  term?: string
  env?: Record<string, string>
  closeOnExit?: CloseOnExit
  copyOnSelect?: true
  rightClickPaste?: false
  busyStyle?: BusyStyle
  busyTone?: BusyTone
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
  palette?: true
  quickPalette?: QuickPalette
  tabToSpaces?: false
  tabWidth?: number
  trimEnd?: false
  pinToolbar?: false
  jsonTheme?: string
  mdTheme?: string
  codeTheme?: string
  extensions?: string[]
}
export const markdown_id = 'markdown'
export const json_id = 'json'
export const markdown_extensions_default = ['md', 'markdown']
export const json_tab_widths = [2, 4, 8] as const
export const json_tab_width_default = 2
export const json_extensions_default = ['json', 'jsonc', 'jsonl', 'ndjson']
const quick_palettes = ['off', 'completion', 'history', 'open', 'find'] as const
export type QuickPalette = typeof quick_palettes[number]
export const busy_styles = ['off', 'ring', 'wave', 'pulse', 'braille', 'bars', 'orbit', 'prompt', 'breathe', 'grid'] as const
export type BusyStyle = typeof busy_styles[number]
const busy_tones = ['normal', 'soft', 'softer'] as const
export type BusyTone = typeof busy_tones[number]
export const busy_defaults: { style: BusyStyle; tone: BusyTone } = { style: 'braille', tone: 'soft' }

export function resolve_busy(profiles: Record<string, ProfileSettings>, profileId: string | undefined): { style: BusyStyle; tone: BusyTone } {
  const own = profileId ? profiles[profileId] : undefined
  return { style: own?.busyStyle ?? busy_defaults.style, tone: own?.busyTone ?? busy_defaults.tone }
}

export type LinkTrigger = 'click' | 'ctrl' | 'alt'
export type LinkAction = 'system' | 'self' | 'user' | 'none'
export type LinkMode = 'name' | 'regex'
export type LinkTarget = { action: LinkAction; program: string }
export type LinkExeAction = 'system' | 'confirm' | 'none'
export type LinkRule = LinkTarget & { id: string; name: string; pattern: string; mode: LinkMode }
export type LinkSettings = {
  trigger: LinkTrigger
  web: LinkTarget & { pattern: string }
  folder: LinkTarget
  exe: { pattern: string; action: LinkExeAction }
  rules: LinkRule[]
}
export const link_triggers: LinkTrigger[] = ['click', 'ctrl', 'alt']
export const link_exe_actions: LinkExeAction[] = ['system', 'confirm', 'none']
export const exe_pattern_default = '*.exe, *.bat, *.cmd, *.com, *.ps1, *.msi, *.vbs, *.js, *.scr, *.lnk'
export const web_pattern_default = String.raw`https?://[^\s"'<>)]+`
const link_rule = (id: string, name: string, pattern: string, mode: LinkMode, action: LinkAction): LinkRule =>
  ({ id, name, pattern, mode, action, program: '' })
export const default_links: LinkSettings = {
  trigger: 'ctrl',
  web: { pattern: web_pattern_default, action: 'system', program: '' },
  folder: { action: 'none', program: '' },
  exe: { pattern: exe_pattern_default, action: 'none' },
  rules: [
    link_rule(markdown_id, '마크다운', '', 'name', 'self'),
    link_rule(json_id, 'JSON', '', 'name', 'self'),
    link_rule('image', '이미지', '*.png, *.jpg, *.gif, *.svg, *.webp', 'name', 'system'),
    link_rule('log', '로그', String.raw`\.log(:\d+){0,2}$`, 'regex', 'system'),
  ],
}

export type Settings = Appearance & {
  defaultProfile: string
  startup: 'default' | 'none'
  profileOrder: string[]
  keybindings: Record<string, string>
  links: LinkSettings
  profiles: Record<string, ProfileSettings>
}

const mono_font_family = 'Consolas, D2Coding, Malgun Gothic, monospace'

export const default_settings: Settings = {
  defaultProfile: 'powershell',
  startup: 'default',
  profileOrder: [],
  keybindings: {},
  links: default_links,
  fontFamily: mono_font_family,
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
  if (r.copyOnSelect === true) out.copyOnSelect = true
  const style = busy_styles.find(v => v === r.busyStyle)
  if (style && style !== busy_defaults.style) out.busyStyle = style
  const tone = busy_tones.find(v => v === r.busyTone)
  if (tone && tone !== busy_defaults.tone) out.busyTone = tone
  if (r.rightClickPaste === false) out.rightClickPaste = false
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
  if (id === markdown_id) { delete out.scheme; delete out.selectionBackground }
  if (id === json_id) { delete out.scheme; delete out.foreground; delete out.background; delete out.selectionBackground }
  if (code_themes.some(t => t.value === r.codeTheme) && r.codeTheme !== code_theme_default) out.codeTheme = r.codeTheme as string
  if (quick_palettes.includes(r.quickPalette as QuickPalette) && r.quickPalette !== 'off') out.quickPalette = r.quickPalette as QuickPalette
  return out
}

function normalize_keybindings(value: unknown): Record<string, string> {
  const out: Record<string, string> = {}
  for (const a of actions) {
    const v = as_record(value)[a.id]
    if (v === '' || (typeof v === 'string' && is_valid_chord(v))) out[a.id] = v
  }
  return out
}

const link_rule_actions: LinkAction[] = ['system', 'self', 'user', 'none']
const link_target_actions: LinkAction[] = ['system', 'user', 'none']

export function is_valid_regex(source: string): boolean {
  try { new RegExp(source); return true } catch { return false }
}

function normalize_link_target(raw: unknown, fallback: LinkTarget, allowed: LinkAction[]): LinkTarget {
  const r = as_record(raw)
  return {
    action: allowed.find(a => a === r.action) ?? fallback.action,
    program: typeof r.program === 'string' ? r.program : '',
  }
}

function normalize_link_rules(value: unknown): LinkRule[] {
  if (!Array.isArray(value)) return default_links.rules
  const seen = new Set<string>()
  return value.map((item, index) => {
    const r = as_record(item)
    let id = typeof r.id === 'string' && r.id ? r.id : `rule-${index}`
    while (seen.has(id)) id += '-'
    seen.add(id)
    const builtin = id === markdown_id || id === json_id
    return {
      id,
      name: typeof r.name === 'string' ? r.name : '',
      pattern: builtin || typeof r.pattern !== 'string' ? '' : r.pattern,
      mode: builtin || r.mode !== 'regex' ? 'name' : 'regex',
      ...normalize_link_target(r, { action: 'system', program: '' }, link_rule_actions),
    }
  })
}

export function normalize_links(raw: unknown): LinkSettings {
  const r = as_record(raw)
  const d = default_links
  const web = as_record(r.web)
  const exe = as_record(r.exe)
  const pattern = typeof web.pattern === 'string' && web.pattern && is_valid_regex(web.pattern) ? web.pattern : d.web.pattern
  return {
    trigger: link_triggers.find(t => t === r.trigger) ?? d.trigger,
    web: { pattern, ...normalize_link_target(web, d.web, link_target_actions) },
    folder: normalize_link_target(r.folder, d.folder, link_target_actions),
    exe: {
      pattern: typeof exe.pattern === 'string' && exe.pattern.trim() ? exe.pattern : d.exe.pattern,
      action: link_exe_actions.find(a => a === exe.action) ?? d.exe.action,
    },
    rules: normalize_link_rules(r.rules),
  }
}

export function normalize_settings(raw: unknown): Settings {
  const r = as_record(raw)
  const d = default_settings
  const text = (v: unknown, fallback: string) => typeof v === 'string' && v ? v : fallback
  const { fontFamily, fontSize, fontWeight, scheme, cursorStyle } = d
  return {
    fontFamily, fontSize, fontWeight, scheme, cursorStyle,
    ...normalize_appearance(r),
    defaultProfile: text(r.defaultProfile, d.defaultProfile),
    startup: r.startup === 'none' ? 'none' : 'default',
    profileOrder: Array.isArray(r.profileOrder) ? [...new Set(r.profileOrder.filter((v): v is string => typeof v === 'string' && !!v))] : [],
    keybindings: normalize_keybindings(r.keybindings),
    links: normalize_links(r.links),
    profiles: Object.fromEntries(Object.entries(as_record(r.profiles)).map(([id, v]) => [id, normalize_profile(v, id)])),
  }
}

export function list_all_profiles(detected: Profile[], settings: Settings): Profile[] {
  const custom = Object.entries(settings.profiles)
    .filter(([id, p]) => p.custom && !detected.some(d => d.id === id))
    .map(([id, p]) => ({ id, name: p.name || id }))
  const all = [...detected, ...custom]
  const rank = (id: string) => { const i = settings.profileOrder.indexOf(id); return i < 0 ? Infinity : i }
  return all.map((p, i) => ({ p, i })).sort((a, b) => (rank(a.p.id) - rank(b.p.id)) || (a.i - b.i)).map(x => x.p)
}

export const markdown_defaults: TextAppearance = {
  fontFamily: 'Segoe UI, Malgun Gothic, sans-serif',
  fontSize: 14,
  fontWeight: 400,
}

export const json_defaults: TextAppearance = {
  fontFamily: mono_font_family,
  fontSize: 14,
  fontWeight: 400,
}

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

type OpenExtensions = { markdown: string[]; json: string[] }
export function open_extensions(settings: Settings): OpenExtensions {
  const md = settings.profiles[markdown_id]?.extensions ?? markdown_extensions_default
  const js = settings.profiles[json_id]?.extensions ?? json_extensions_default
  return { markdown: md, json: js.filter(e => !md.includes(e)) }
}

type FileKind = 'markdown' | 'json'
export function file_kind(path: string, ext: OpenExtensions): FileKind | null {
  const m = /\.([^.\\/]+)$/.exec(path)
  const e = m?.[1].toLowerCase()
  if (!e) return null
  return ext.markdown.includes(e) ? 'markdown' : ext.json.includes(e) ? 'json' : null
}

export type TerminalOptions = Appearance & {
  scrollback: number; closeOnExit: CloseOnExit; copyOnSelect: boolean; rightClickPaste: boolean
}

export function resolve_text_appearance(base: TextAppearance, ...layers: Partial<TextAppearance>[]): TextAppearance {
  const merged: Partial<TextAppearance> = Object.assign({}, ...layers)
  return {
    fontFamily: merged.fontFamily ?? base.fontFamily,
    fontSize: merged.fontSize ?? base.fontSize,
    fontWeight: merged.fontWeight ?? base.fontWeight,
  }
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
    copyOnSelect: own.copyOnSelect === true,
    rightClickPaste: own.rightClickPaste !== false,
  }
}

const live_profile_keys = [
  'fontFamily', 'fontSize', 'fontWeight', 'scheme', 'foreground', 'background', 'selectionBackground', 'cursorStyle',
  'icon', 'followTitle', 'tabColor', 'admin', 'palette', 'quickPalette', 'mdTheme', 'jsonTheme', 'codeTheme', 'tabToSpaces', 'tabWidth', 'trimEnd', 'pinToolbar', 'busyStyle', 'busyTone',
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
    profileOrder: clean.profileOrder,
    foreground: clean.foreground, background: clean.background, selectionBackground: clean.selectionBackground,
    profiles,
  }
}
