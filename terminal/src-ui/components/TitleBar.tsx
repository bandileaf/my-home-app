import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AppWindow, ArrowRightLeft, ChevronDown, Command, Copy, Info, LayoutGrid, Minus, Plus, Settings as Gear, Square, X } from 'lucide-react'
import { close_window, maximize_window, minimize_window, move_to_next_monitor, watch_window, type Profile } from '../bridge'
import type { Mode, ProfileSettings } from '../settings'
import { ProfileIcon } from './ProfileIcon'

export type TabInfo = { id: number; kind: 'terminal' | 'settings'; profileId: string; name: string }

type Props = {
  tabs: TabInfo[]
  activeId: number
  mode: Mode
  canSplit: boolean
  profiles: Profile[]
  profileSettings: Record<string, ProfileSettings>
  on_select: (id: number) => void
  on_close: (id: number) => void
  on_move: (from: number, to: number) => void
  on_new: (profileId?: string) => void
  on_mode: (mode: Mode) => void
  on_settings: () => void
  on_palette: () => void
  on_about: () => void
}

export function TitleBar(p: Props) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [maximized, setMaximized] = useState(false)
  const [monitors, setMonitors] = useState(1)
  useEffect(() => watch_window((m, n) => { setMaximized(m); setMonitors(n) }), [])
  const menuRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const dragged = useRef<number | null>(null)

  // ⌄ 버튼 바로 아래에 열고, 창 밖으로 나가면 안쪽으로 당긴다
  useLayoutEffect(() => {
    if (!menuOpen) return
    const place = () => {
      const anchor = menuRef.current, list = listRef.current
      if (!anchor || !list) return
      const left = Math.min(anchor.getBoundingClientRect().left, window.innerWidth - list.offsetWidth - 4)
      list.style.left = `${Math.max(left, 4)}px`
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [menuOpen, p.tabs.length, p.profiles.length])

  useEffect(() => {
    if (!menuOpen) return
    const on_down = (e: PointerEvent) => {
      const target = e.target as Node
      if (!menuRef.current?.contains(target) && !listRef.current?.contains(target)) setMenuOpen(false)
    }
    const on_key = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false) }
    window.addEventListener('pointerdown', on_down, true)
    window.addEventListener('keydown', on_key, true)
    return () => {
      window.removeEventListener('pointerdown', on_down, true)
      window.removeEventListener('keydown', on_key, true)
    }
  }, [menuOpen])

  const pick = (action: () => void) => () => { setMenuOpen(false); action() }

  return (
    <header className="titlebar" data-tauri-drag-region>
      <div className="tabstrip" data-tauri-drag-region>
        {p.mode === 'tab' && <>
        {p.tabs.map(tab => (
          <div key={tab.id} className={'tab' + (tab.id === p.activeId ? ' active' : '')}
            style={p.profileSettings[tab.profileId]?.tabColor ? { background: p.profileSettings[tab.profileId].tabColor } : undefined}
            draggable
            onDragStart={e => { dragged.current = tab.id; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', '') }}
            onDragOver={e => { if (dragged.current !== null) e.preventDefault() }}
            onDrop={e => { e.preventDefault(); if (dragged.current !== null) p.on_move(dragged.current, tab.id) }}
            onDragEnd={() => { dragged.current = null }}
            onClick={() => p.on_select(tab.id)}
            onAuxClick={e => { if (e.button === 1) p.on_close(tab.id) }}>
            {tab.kind === 'settings' ? <Gear size={15} /> : <ProfileIcon id={tab.profileId} icon={p.profileSettings[tab.profileId]?.icon} />}
            <span className="tab-name">{tab.name}</span>
            <button className="tab-close" title="닫기 (Ctrl+Shift+W)"
              onClick={e => { e.stopPropagation(); p.on_close(tab.id) }}><X size={14} /></button>
          </div>
        ))}
        <button className="strip-button" title="새 탭 (Ctrl+Shift+T)" onClick={() => p.on_new()}><Plus size={17} /></button>
        <div className="menu-anchor" ref={menuRef}>
          <button className="strip-button" title="새 탭 메뉴" onClick={() => setMenuOpen(v => !v)}><ChevronDown size={16} /></button>
        </div>
        </>}
      </div>
      <div className="mode-buttons">
        {p.mode === 'tab' ? (
          <button title="Split 모드" disabled={!p.canSplit}
            onMouseDown={e => e.preventDefault()} onClick={() => p.on_mode('split')}><LayoutGrid size={16} /></button>
        ) : (
          <button title="Tab 모드"
            onMouseDown={e => e.preventDefault()} onClick={() => p.on_mode('tab')}><AppWindow size={16} /></button>
        )}
        <button title={monitors < 2 ? '옆 모니터로 이동 (모니터 1개)' : '옆 모니터로 이동'} data-action="monitor" disabled={monitors < 2}
          onMouseDown={e => e.preventDefault()} onClick={() => void move_to_next_monitor()}><ArrowRightLeft size={16} /></button>
      </div>
      <div className="window-buttons">
        <button title="최소화" onClick={() => void minimize_window()}><Minus size={16} /></button>
        <button title={maximized ? '이전 크기로 복원' : '최대화'} onClick={() => void maximize_window()}>
          {maximized ? <Copy size={13} style={{ transform: 'scaleX(-1)' }} /> : <Square size={13} />}
        </button>
        <button title="닫기" className="close" onClick={() => void close_window()}><X size={17} /></button>
      </div>
      {menuOpen && (
        <div className="menu" ref={listRef}>
          {p.profiles.map((profile, i) => (
            <button key={profile.id} data-profile={profile.id} onClick={pick(() => p.on_new(profile.id))}>
              <ProfileIcon id={profile.id} icon={p.profileSettings[profile.id]?.icon} size={17} /><span>{profile.name}</span>
              {i < 9 && <kbd>Ctrl+Shift+{i + 1}</kbd>}
            </button>
          ))}
          <hr />
          <button onClick={pick(p.on_settings)}><Gear size={17} /><span>설정</span><kbd>Ctrl+,</kbd></button>
          <button onClick={pick(p.on_palette)}><Command size={17} /><span>명령 팔레트</span><kbd>Ctrl+Shift+P</kbd></button>
          <button onClick={pick(p.on_about)}><Info size={17} /><span>정보</span></button>
        </div>
      )}
    </header>
  )
}
