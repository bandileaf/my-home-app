import type { Terminal } from '@xterm/xterm'
import { add_history } from '../history'

// 명령 기록: 줄을 칠 때 처음 키를 누른 순간의 커서 위치(= 프롬프트가 끝나는 곳)를 기억해 두고,
// Enter 를 누르면 거기서부터 줄 끝까지를 명령으로 저장한다. 프롬프트 모양과 상관없어서 ssh 안에서도 된다.
// 화살표로 불러온 명령이나 Tab 완성도 화면에 보이는 최종 글자가 저장된다.
// anchor 는 빠른 팔레트가 이미 친 글자를 읽을 수 있게 밖에서 받는다
export function create_command_recorder(term: Terminal, anchor: { current: { y: number; x: number } | null }, profile_id: string) {
  return {
    note_typing(data: string) {
      if (anchor.current) return
      const user_key = data === '\t' || data === '\x7f' || data === '\x1b[A' || data === '\x1b[B' || data === '\x1bOA' || data === '\x1bOB'
        || (data.codePointAt(0)! >= 0x20 && data[0] !== '\x1b')
      if (!user_key) return
      const buf = term.buffer.active
      if (buf.type === 'normal') anchor.current = { y: buf.baseY + buf.cursorY, x: buf.cursorX }
    },
    record_command() {
      const from = anchor.current
      anchor.current = null
      const buf = term.buffer.active
      if (!from || buf.type !== 'normal') return
      let text = ''
      for (let y = from.y; y < buf.length; y++) {
        const row = buf.getLine(y)
        if (!row || (y > from.y && !row.isWrapped)) break
        text += row.translateToString(!buf.getLine(y + 1)?.isWrapped, y === from.y ? from.x : 0)
      }
      add_history(profile_id, text)
    },
  }
}
