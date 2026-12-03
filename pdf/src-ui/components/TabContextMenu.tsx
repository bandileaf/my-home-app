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
  onCloseMenu: () => void
}

// 탭 헤더 우클릭 메뉴. 이 자리도 평범한 div라 WebView2 기본 메뉴(새로고침/
// 다른 이름으로 저장/인쇄/기타 도구)가 뜨고 있었는데, 그 중 "새로고침"은
// 우리 앱(SPA) 전체를 리로드해 모든 탭을 날려버리는 위험한 동작이라 의도적으로
// 안 넣었고, "다른 이름으로 저장"/"인쇄"는 웹페이지 자체가 아니라 실제 PDF를
// 대상으로 하는 우리 기능(Save As/Print)으로 바꿔 넣었다. 대신 탭 자체를
// 다루는 Close Tab/Close All Tabs를 추가했다.
export function TabContextMenu({ menu, onClose, onCloseAllTabs, onSaveAs, onPrint, onCloseMenu }: TabContextMenuProps) {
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
    </div>
  )
}
