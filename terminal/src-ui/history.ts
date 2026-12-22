const max_history = 100

const storage_key = (profile_id: string) => `terminal.history.${profile_id}`

export function read_history(profile_id: string): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(storage_key(profile_id)) ?? '[]')
    return Array.isArray(list) ? list.filter((c): c is string => typeof c === 'string') : []
  } catch { return [] }
}

export function add_history(profile_id: string, command: string) {
  const text = command.trim()
  if (!text) return
  const list = [text, ...read_history(profile_id).filter(c => c !== text)].slice(0, max_history)
  try { localStorage.setItem(storage_key(profile_id), JSON.stringify(list)) } catch { }
}
