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

// 화면의 입력 줄에서 명령 부분만 꺼낸다. 프롬프트를 알아볼 수 있을 때만 명령으로 본다
// (PowerShell "PS D:\a> 명령", cmd "D:\a> 명령", Git Bash "user@host ... $ 명령")
const prompts = [/^PS [^>]*> (.*)$/s, /^[A-Za-z]:\\[^>]*> ?(.*)$/s, /^\S+@\S+ .*[$#] (.*)$/s]

export function parse_command_line(line: string): string | null {
  for (const re of prompts) {
    const hit = re.exec(line)
    if (hit) return hit[1].trim() || null
  }
  return null
}
