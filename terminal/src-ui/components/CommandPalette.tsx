import { useState } from 'react'

export type PaletteCommand = { name: string; run: () => void }

export function CommandPalette({ commands, on_close }: { commands: PaletteCommand[]; on_close: () => void }) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const shown = commands.filter(c => c.name.toLowerCase().includes(query.trim().toLowerCase()))
  const run = (command: PaletteCommand | undefined) => {
    if (!command) return
    on_close()
    command.run()
  }
  return (
    <div className="overlay" onPointerDown={e => { if (e.target === e.currentTarget) on_close() }}>
      <div className="palette">
        <input autoFocus value={query} placeholder="명령 입력"
          onChange={e => { setQuery(e.target.value); setIndex(0) }}
          onKeyDown={e => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Escape') on_close()
            if (e.key === 'Enter') run(shown[index])
            if (e.key === 'ArrowDown') { e.preventDefault(); setIndex(i => Math.min(i + 1, shown.length - 1)) }
            if (e.key === 'ArrowUp') { e.preventDefault(); setIndex(i => Math.max(i - 1, 0)) }
          }} />
        <ul>
          {shown.map((c, i) => (
            <li key={c.name} className={i === index ? 'selected' : ''} onClick={() => run(c)}>{c.name}</li>
          ))}
        </ul>
      </div>
    </div>
  )
}
