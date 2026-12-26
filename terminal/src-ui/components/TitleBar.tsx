import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { drop_index, track_pointer } from './pointer_drag'
import { AppWindow, ArrowRightLeft, ChevronDown, Copy, Info, LayoutGrid, Minus, Plus, Settings as Gear, Square, X } from 'lucide-react'
import { close_window, maximize_window, minimize_window, move_to_monitor, watch_window, type Profile } from '../bridge'
import { resolve_busy, type Mode, type ProfileSettings } from '../settings'
import { BusyIndicator } from './BusyIndicator'
import { ProfileIcon } from './ProfileIcon'
import { fixed_label } from '../keybindings'
import { TabIcon } from './TabIcon'

import type { TabInfo } from '../tabs'

type DragState = { id: number; from: number; to: number; dx: number; width: number; settling: boolean; out: boolean; dy: number }

type Props = {
  tabs: TabInfo[]
  activeId: number
  mode: Mode
  canSplit: boolean
  profiles: Profile[]
  profileSettings: Record<string, ProfileSettings>
  busy: Record<number, boolean>
  on_select: (id: number) => void
  on_close: (id: number) => void
  on_move: (from: number, to: number) => void
  on_detach: (id: number) => void
  on_new: (profileId?: string) => void
  on_mode: (mode: Mode) => void
  on_settings: () => void
  on_about: () => void
}

export function TitleBar(p: Props) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [maximized, setMaximized] = useState(false)
  const [monitors, setMonitors] = useState(1)
  useEffect(() => watch_window((m, n) => { setMaximized(m); setMonitors(n) }), [])
  const menuRef = useRef<HTMLDivElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const stripRef = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<DragState | null>(null)
  const stopDrag = useRef<(() => void) | null>(null)
  const suppressClick = useRef(false)
  useEffect(() => () => stopDrag.current?.(), [])

  const start_drag = (e: React.PointerEvent, id: number) => {
    suppressClick.current = false
    if (e.button !== 0 || (e.target as Element).closest('.tab-close') || stopDrag.current) return
    const rects = [...stripRef.current!.querySelectorAll('.tab')].map(n => n.getBoundingClientRect())
    const from = p.tabs.findIndex(t => t.id === id)
    const self = rects[from]
    const startX = e.clientX, startY = e.clientY
    const detachable = p.tabs[from]?.kind !== 'settings' && p.tabs.length > 1
    const strip_bottom = stripRef.current!.getBoundingClientRect().bottom
    let state: DragState | null = null
    let timer = 0

    const on_move = (ev: PointerEvent) => {
      const raw = ev.clientX - startX
      if (!state && Math.hypot(raw, ev.clientY - startY) < 5) return
      if (!state) p.on_select(id)
      suppressClick.current = true
      const dx = Math.min(Math.max(raw, rects[0].left - self.left), rects[rects.length - 1].right - self.right)
      const to = drop_index(rects, from, 'x', dx)
      const out = detachable && (ev.clientY > strip_bottom + 50 || ev.clientY < -10 || ev.clientX < 0 || ev.clientX > window.innerWidth)
      state = { id, from, to: out ? from : to, dx, width: self.width, settling: false, out, dy: out ? Math.max(0, ev.clientY - strip_bottom) : 0 }
      setDrag(state)
    }
    const finish = () => {
      remove_listeners()
      window.clearTimeout(timer)
      stopDrag.current = null
      setDrag(null)
    }
    const remove_listeners = track_pointer(on_move, () => on_up(), () => finish())
    const on_up = () => {
      remove_listeners()
      if (!state) { finish(); return }
      if (state.out) {
        finish()
        p.on_detach(id)
        return
      }
      const { to } = state
      const passed = to > from ? rects.slice(from + 1, to + 1) : rects.slice(to, from)
      const offset = passed.reduce((sum, r) => sum + r.width, 0) * Math.sign(to - from)
      setDrag({ ...state, dx: offset, settling: true })
      timer = window.setTimeout(() => {
        const target = p.tabs[to]
        finish()
        if (to !== from && target) p.on_move(id, target.id)
      }, 180)
    }
    stopDrag.current = finish
  }

  const tab_style = (tab: TabInfo, index: number): React.CSSProperties => {
    const color = (tab.kind === 'terminal' ? p.profileSettings[tab.profileId]?.tabColor : undefined)
    const style: React.CSSProperties = color ? { background: color } : {}
    if (!drag) return style
    if (tab.id === drag.id) {
      return { ...style, transform: `translate(${drag.dx}px, ${drag.dy}px)`, zIndex: 2, position: 'relative', opacity: drag.out ? .6 : 1,
        background: color ?? 'var(--active-bg, #0c0c0c)', transition: drag.settling ? 'transform 180ms ease' : 'none' }
    }
    let shift = 0
    if (index > drag.from && index <= drag.to) shift = -drag.width
    if (index < drag.from && index >= drag.to) shift = drag.width
    return { ...style, transform: `translateX(${shift}px)`, transition: 'transform 180ms ease' }
  }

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
      <div className="tabstrip" data-tauri-drag-region ref={stripRef}>
        {p.mode === 'tab' && <>
        {p.tabs.map((tab, index) => (
          <div key={tab.id} className={'tab' + (tab.id === p.activeId ? ' active' : '') + ((tab.kind === 'terminal' ? p.profileSettings[tab.profileId]?.tabColor : undefined) ? ' colored' : '')}
            style={tab_style(tab, index)}
            onPointerDown={e => start_drag(e, tab.id)}
            onClick={() => { if (!suppressClick.current) p.on_select(tab.id) }}
            onAuxClick={e => { if (e.button === 1) p.on_close(tab.id) }}>
            <TabIcon tab={tab} profiles={p.profileSettings} />
            {(tab.kind === 'terminal' || tab.kind === 'editor') && <BusyIndicator style={resolve_busy(p.profileSettings, tab.kind === 'terminal' ? tab.profileId : undefined).style} tone={resolve_busy(p.profileSettings, tab.kind === 'terminal' ? tab.profileId : undefined).tone} active={!!p.busy[tab.id]} />}
            <span className="tab-name">{tab.name}</span>
            {tab.kind === 'editor' && tab.dirty && <span className="tab-dirty" title="저장하지 않은 변경">●</span>}
            <button data-testid={`tab-close-${tab.id}`} className="tab-close" title={`닫기 (${fixed_label('closeTab')})`}
              onClick={e => { e.stopPropagation(); p.on_close(tab.id) }}><X size={14} /></button>
          </div>
        ))}
        <button data-testid="new-tab-btn" className="strip-button" title="새 탭" onClick={() => p.on_new()}><Plus size={17} /></button>
        <div className="menu-anchor" ref={menuRef}>
          <button data-testid="new-tab-menu-btn" className="strip-button" title="새 탭 메뉴" onClick={() => setMenuOpen(v => !v)}><ChevronDown size={16} /></button>
        </div>
        </>}
      </div>
      <div className="mode-buttons">
        {p.mode === 'tab' ? (
          <button data-testid="split-mode-btn" title="Split 모드" disabled={!p.canSplit}
            onMouseDown={e => e.preventDefault()} onClick={() => p.on_mode('split')}><LayoutGrid size={16} /></button>
        ) : (
          <button data-testid="tab-mode-btn" title="Tab 모드"
            onMouseDown={e => e.preventDefault()} onClick={() => p.on_mode('tab')}><AppWindow size={16} /></button>
        )}
        <button title={monitors < 2 ? '다음 모니터로 이동 (모니터 1개)' : '다음 모니터로 이동'} data-testid="monitor-btn" disabled={monitors < 2}
          onMouseDown={e => e.preventDefault()} onClick={() => void move_to_monitor(1)}><ArrowRightLeft size={16} /></button>
      </div>
      <div className="window-buttons">
        <button data-testid="minimize-btn" title="최소화" onClick={() => void minimize_window()}><Minus size={16} /></button>
        <button data-testid="maximize-btn" title={maximized ? '이전 크기로 복원' : '최대화'} onClick={() => void maximize_window()}>
          {maximized ? <Copy size={13} style={{ transform: 'scaleX(-1)' }} /> : <Square size={13} />}
        </button>
        <button data-testid="close-btn" title="닫기" className="close" onClick={() => void close_window()}><X size={17} /></button>
      </div>
      {menuOpen && (
        <div className="menu" ref={listRef}>
          {p.profiles.map((profile, i) => (
            <button key={profile.id} data-profile={profile.id} data-testid={`new-tab-profile-${profile.id}`} onClick={pick(() => p.on_new(profile.id))}>
              <ProfileIcon id={profile.id} icon={p.profileSettings[profile.id]?.icon} admin={p.profileSettings[profile.id]?.admin} size={17} /><span>{profile.name}</span>
              {i < 9 && <kbd>Ctrl+Shift+{i + 1}</kbd>}
            </button>
          ))}
          <hr />
          <button data-testid="open-settings-btn" onClick={pick(p.on_settings)}><Gear size={17} /><span>설정</span><kbd>{fixed_label('settings')}</kbd></button>
          <button data-testid="open-about-btn" onClick={pick(p.on_about)}><Info size={17} /><span>정보</span></button>
        </div>
      )}
    </header>
  )
}
