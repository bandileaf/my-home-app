import type { RecentFile } from './types'

const KEY = 'family_pdf_recent'
const MAX = 10

export function load_recent(): RecentFile[] {
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? JSON.parse(raw) : []
  } catch {
    return []
  }
}

export function push_recent(path: string): RecentFile[] {
  const name = path.split(/[\\/]/).pop() ?? path
  const existing = load_recent().filter((f) => f.path !== path)
  const next = [{ path, name, openedAt: Date.now() }, ...existing].slice(0, MAX)
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    /* a save failure doesn't affect in-session behavior */
  }
  return next
}

// Drops an entry from the recent-files list only — never touches the file itself.
export function remove_recent(path: string): RecentFile[] {
  const next = load_recent().filter((f) => f.path !== path)
  try {
    localStorage.setItem(KEY, JSON.stringify(next))
  } catch {
    /* a save failure doesn't affect in-session behavior */
  }
  return next
}
