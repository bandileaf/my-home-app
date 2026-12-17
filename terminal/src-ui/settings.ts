import type { Profile } from './bridge'
import { scheme_names } from './terminal/theme'

export type Mode = 'tab' | 'split'
export type CursorStyle = 'block' | 'bar' | 'underline'
export type CloseOnExit = 'close' | 'keep'

// 값이 없는 항목은 기본값(프로필 → defaults → 전체 설정)을 따른다
export type ProfileOptions = {
  cwd?: string
  inheritCwd?: boolean
  fontFamily?: string
  fontSize?: number
  scheme?: string
  cursorStyle?: CursorStyle
  padding?: number
  scrollback?: number
  term?: string
  env?: Record<string, string>
  closeOnExit?: CloseOnExit
}
export type ProfileSettings = ProfileOptions & {
  custom?: boolean
  name?: string
  commandline?: string
  icon?: string
  tabTitle?: string
  tabColor?: string
  admin?: boolean
  hidden?: boolean
}
export type Settings = {
  defaultProfile: string
  startup: 'default' | 'none'
  copyOnSelect: boolean
  rightClickPaste: boolean
  fontFamily: string
  fontSize: number
  cursorStyle: CursorStyle
  padding: number
  scheme: string
  defaults: ProfileOptions
  profiles: Record<string, ProfileSettings>
}

export const default_settings: Settings = {
  defaultProfile: 'powershell',
  startup: 'default',
  copyOnSelect: false,
  rightClickPaste: true,
  fontFamily: "Consolas, 'D2Coding', 'Malgun Gothic', monospace",
  fontSize: 14,
  cursorStyle: 'bar',
  padding: 8,
  scheme: 'Campbell',
  defaults: {},
  profiles: {},
}

function as_record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {}
}

function clamp_number(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(Math.max(value, min), max) : fallback
}

function normalize_options(raw: unknown): ProfileOptions {
  const r = as_record(raw)
  const out: ProfileOptions = {}
  for (const key of ['cwd', 'fontFamily', 'term'] as const) {
    const v = r[key]
    if (typeof v === 'string' && v) out[key] = v
  }
  if (typeof r.inheritCwd === 'boolean') out.inheritCwd = r.inheritCwd
  if (typeof r.fontSize === 'number') out.fontSize = clamp_number(r.fontSize, 8, 40, 14)
  if (typeof r.padding === 'number') out.padding = clamp_number(r.padding, 0, 40, 8)
  if (typeof r.scrollback === 'number') out.scrollback = Math.round(clamp_number(r.scrollback, 0, 200000, 10000))
  if (scheme_names.includes(r.scheme as string)) out.scheme = r.scheme as string
  if (r.cursorStyle === 'block' || r.cursorStyle === 'bar' || r.cursorStyle === 'underline') out.cursorStyle = r.cursorStyle
  if (r.closeOnExit === 'close' || r.closeOnExit === 'keep') out.closeOnExit = r.closeOnExit
  const env = Object.entries(as_record(r.env)).filter((e): e is [string, string] => !!e[0] && typeof e[1] === 'string')
  if (env.length) out.env = Object.fromEntries(env)
  return out
}

function normalize_profile(raw: unknown): ProfileSettings {
  const r = as_record(raw)
  const out: ProfileSettings = normalize_options(raw)
  for (const key of ['name', 'commandline', 'icon', 'tabTitle'] as const) {
    const v = r[key]
    if (typeof v === 'string' && v) out[key] = v
  }
  if (typeof r.tabColor === 'string' && /^#[0-9a-fA-F]{6}$/.test(r.tabColor)) out.tabColor = r.tabColor
  for (const key of ['custom', 'admin', 'hidden'] as const) {
    if (r[key] === true) out[key] = true
  }
  return out
}

// 사용자가 손으로 고친 json 이 들어올 수 있으므로 항목별로 검사한다
export function normalize_settings(raw: unknown): Settings {
  const r = as_record(raw)
  const d = default_settings
  const text = (v: unknown, fallback: string) => typeof v === 'string' && v ? v : fallback
  const flag = (v: unknown, fallback: boolean) => typeof v === 'boolean' ? v : fallback
  return {
    defaultProfile: text(r.defaultProfile, d.defaultProfile),
    startup: r.startup === 'none' ? 'none' : 'default',
    copyOnSelect: flag(r.copyOnSelect, d.copyOnSelect),
    rightClickPaste: flag(r.rightClickPaste, d.rightClickPaste),
    fontFamily: text(r.fontFamily, d.fontFamily),
    fontSize: clamp_number(r.fontSize, 8, 40, d.fontSize),
    cursorStyle: r.cursorStyle === 'block' || r.cursorStyle === 'underline' ? r.cursorStyle : d.cursorStyle,
    padding: clamp_number(r.padding, 0, 40, d.padding),
    scheme: scheme_names.includes(r.scheme as string) ? r.scheme as string : d.scheme,
    defaults: normalize_options(r.defaults),
    profiles: Object.fromEntries(Object.entries(as_record(r.profiles)).map(([id, v]) => [id, normalize_profile(v)])),
  }
}

export function list_all_profiles(detected: Profile[], settings: Settings): Profile[] {
  const custom = Object.entries(settings.profiles)
    .filter(([id, p]) => p.custom && !detected.some(d => d.id === id))
    .map(([id, p]) => ({ id, name: p.name || id }))
  return [...detected, ...custom]
}

export type TerminalOptions = {
  fontFamily: string; fontSize: number; scheme: string; cursorStyle: CursorStyle; padding: number
  scrollback: number; closeOnExit: CloseOnExit; copyOnSelect: boolean; rightClickPaste: boolean
}

export function resolve_options(settings: Settings, profileId: string): TerminalOptions {
  const merged = { ...settings.defaults, ...settings.profiles[profileId] }
  return {
    fontFamily: merged.fontFamily ?? settings.fontFamily,
    fontSize: merged.fontSize ?? settings.fontSize,
    scheme: merged.scheme ?? settings.scheme,
    cursorStyle: merged.cursorStyle ?? settings.cursorStyle,
    padding: merged.padding ?? settings.padding,
    scrollback: merged.scrollback ?? 10000,
    closeOnExit: merged.closeOnExit ?? 'close',
    copyOnSelect: settings.copyOnSelect,
    rightClickPaste: settings.rightClickPaste,
  }
}
