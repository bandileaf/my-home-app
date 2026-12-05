import { useEffect, useRef } from 'react'
import { Check } from 'lucide-react'
import { PANEL_TITLES, type SidePanelKind } from './ActivityBar'
import type { ActivityBarItem } from '../types'

export interface ActivityBarMenuState {
  clientX: number
  clientY: number
  // Which icon was right-clicked, if any — null for a right-click on empty
  // bar space, which still opens the menu (otherwise hiding every icon would
  // leave no way back in).
  targetKind: SidePanelKind | null
}

interface ActivityBarMenuProps {
  menu: ActivityBarMenuState | null
  items: ActivityBarItem[]
  onMoveUp: (kind: SidePanelKind) => void
  onMoveDown: (kind: SidePanelKind) => void
  onToggleVisible: (kind: SidePanelKind) => void
  onClose: () => void
}

// Activity Bar right-click menu — reorder the clicked icon, or check/uncheck
// any panel to show or hide it (mirrors VS Code's own Activity Bar menu).
export function ActivityBarMenu({ menu, items, onMoveUp, onMoveDown, onToggleVisible, onClose }: ActivityBarMenuProps) {
  const menu_ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menu) return
    function on_pointer_down(e: MouseEvent) {
      if (menu_ref.current && !menu_ref.current.contains(e.target as Node)) onClose()
    }
    function on_key(e: KeyboardEvent) { if (e.key === 'Escape') onClose() }
    window.addEventListener('mousedown', on_pointer_down)
    window.addEventListener('keydown', on_key)
    return () => {
      window.removeEventListener('mousedown', on_pointer_down)
      window.removeEventListener('keydown', on_key)
    }
  }, [menu, onClose])

  if (!menu) return null

  const target = menu.targetKind
  const target_index = target ? items.findIndex((it) => it.kind === target) : -1

  return (
    <div ref={menu_ref} className="pdf-context-menu" style={{ left: menu.clientX, top: menu.clientY }}>
      {target && (
        <>
          <button disabled={target_index <= 0} onClick={() => { onMoveUp(target); onClose() }}>Move Up</button>
          <button disabled={target_index < 0 || target_index >= items.length - 1} onClick={() => { onMoveDown(target); onClose() }}>Move Down</button>
          <div className="pdf-context-menu-sep" />
        </>
      )}
      {items.map((it) => (
        <button key={it.kind} onClick={() => onToggleVisible(it.kind as SidePanelKind)}>
          <span className="pdf-context-menu-check">{it.visible ? <Check size={13} /> : null}</span>
          {PANEL_TITLES[it.kind as SidePanelKind] ?? it.kind}
        </button>
      ))}
    </div>
  )
}
