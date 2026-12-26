import type { UserProfile } from './types'

export function display_name_of(profile: UserProfile | null | undefined): string {
  if (!profile) return '?'
  return profile.alias?.trim() || profile.hostname || '?'
}

export function initials_of(profile: UserProfile | null | undefined): string {
  return display_name_of(profile).slice(0, 2).toUpperCase()
}

export function pad2(n: number): string { return String(n).padStart(2, '0') }

export function to_ymd(y: number, m: number, d: number): string { return `${y}-${pad2(m + 1)}-${pad2(d)}` }

export function today_str(): string { const d = new Date(); return to_ymd(d.getFullYear(), d.getMonth(), d.getDate()) }
