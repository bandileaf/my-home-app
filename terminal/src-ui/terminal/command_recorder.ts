import type { Terminal } from '@xterm/xterm'
import { add_history } from '../history'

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
