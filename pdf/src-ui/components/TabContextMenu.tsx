import { useEffect, useRef } from 'react'

export interface TabMenuState {
  path: string
  clientX: number
  clientY: number
}

interface TabContextMenuProps {
  menu: TabMenuState | null
  onClose: () => void
  onCloseAllTabs: () => void
  onSaveAs: () => void
  onPrint: () => void
  onCopyPath: () => void
  onCopyFullPath: () => void
  onCloseMenu: () => void
}

// Tab header right-click menu. This is also just a plain div, so WebView2's
// default menu (Reload/Save As/Print/Other Tools) used to show up here too.
// "Reload" was deliberately left out — it reloads our whole SPA and wipes out
// every tab. "Save As"/"Print" were swapped for our own features that target
// the actual PDF instead of the web page itself. In their place we added
// Close Tab/Close All Tabs, which operate on the tab itself.
export function TabContextMenu({ menu, onClose, onCloseAllTabs, onSaveAs, onPrint, onCopyPath, onCopyFullPath, onCloseMenu }: TabContextMenuProps) {
  const menu_ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!menu) return
    function on_pointer_down(e: MouseEvent) {
      if (menu_ref.current && !menu_ref.current.contains(e.target as Node)) onCloseMenu()
    }
    function on_key(e: KeyboardEvent) { if (e.key === 'Escape') onCloseMenu() }
    window.addEventListener('mousedown', on_pointer_down)
    window.addEventListener('keydown', on_key)
    return () => {
      window.removeEventListener('mousedown', on_pointer_down)
      window.removeEventListener('keydown', on_key)
    }
  }, [menu, onCloseMenu])

  if (!menu) return null

  return (
    <div ref={menu_ref} className="pdf-context-menu" style={{ left: menu.clientX, top: menu.clientY }}>
      <button onClick={onClose}>Close Tab</button>
      <button onClick={onCloseAllTabs}>Close All Tabs</button>
      <div className="pdf-context-menu-sep" />
      <button onClick={onSaveAs}>Save As...</button>
      <button onClick={onPrint}>Print</button>
      <div className="pdf-context-menu-sep" />
      <button onClick={onCopyPath}>Copy Path</button>
      <button onClick={onCopyFullPath}>Copy Full Path</button>
    </div>
  )
}
