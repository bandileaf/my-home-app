import { useEffect, useRef, useState } from 'react'

export type MenuItem = { value: string; label: string }
export type MenuGroup = { title?: string; items: MenuItem[] }

type Props = {
  title: string
  label: string // 상태 줄에 보이는 현재 값
  groups: MenuGroup[]
  current?: string // 현재 값 (목록에서 주황색으로 표시)
  on_pick: (value: string) => void
}

/** 상태 줄의 드롭다운. 기본 select 목록은 OS 가 그려서 색을 바꿀 수 없으므로 직접 그린다 */
export function StatusMenu({ title, label, groups, current, on_pick }: Props) {
  const [open, setOpen] = useState(false)
  const [at, setAt] = useState(-1)
  const root = useRef<HTMLDivElement>(null)
  const flat = groups.flatMap(g => g.items)

  useEffect(() => {
    if (!open) return
    const away = (e: MouseEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false) }
    window.addEventListener('mousedown', away)
    return () => window.removeEventListener('mousedown', away)
  }, [open])

  const pick = (value: string) => { setOpen(false); on_pick(value) }
  const on_key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { setOpen(false); return }
    if (!open) { if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); setAt(flat.findIndex(x => x.value === current)); setOpen(true) } return }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setAt(a => (a + (e.key === 'ArrowDown' ? 1 : -1) + flat.length) % flat.length)
    } else if (e.key === 'Enter') {
      e.preventDefault()
      if (flat[at]) pick(flat[at].value)
    }
  }

  return (
    <div className="st-menu" ref={root} onKeyDown={on_key}>
      <button title={title} className={open ? 'open' : undefined} onClick={() => { setAt(flat.findIndex(x => x.value === current)); setOpen(o => !o) }}>{label}</button>
      {open && (
        <div className="st-list" ref={el => el?.querySelector('.at')?.scrollIntoView({ block: 'nearest' })}>
          {groups.map((g, gi) => (
            <div key={gi}>
              {g.title && <div className="st-title">{g.title}</div>}
              {g.items.map(item => (
                <div key={item.value} className={'st-item' + (item.value === current ? ' cur' : '') + (flat[at]?.value === item.value ? ' at' : '')}
                  onMouseEnter={() => setAt(flat.findIndex(x => x.value === item.value))} onClick={() => pick(item.value)}>{item.label}</div>
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}
