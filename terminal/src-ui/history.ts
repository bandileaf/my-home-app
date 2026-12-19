// 프로파일별 명령 기록 (최근 것이 앞, 최대 max_history 개). 이 앱의 localStorage 에 저장한다
export const max_history = 100

const storage_key = (profile_id: string) => `terminal.history.${profile_id}`

export function read_history(profile_id: string): string[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(storage_key(profile_id)) ?? '[]')
    return Array.isArray(list) ? list.filter((c): c is string => typeof c === 'string') : []
  } catch { return [] }
}

/** 명령을 맨 앞에 기록한다. 같은 명령이 이미 있으면 하나로 합친다 */
export function add_history(profile_id: string, command: string) {
  const text = command.trim()
  if (!text) return
  const list = [text, ...read_history(profile_id).filter(c => c !== text)].slice(0, max_history)
  try { localStorage.setItem(storage_key(profile_id), JSON.stringify(list)) } catch { /* 저장 공간이 없으면 기록하지 않는다 */ }
}
