import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AppWindow, ArrowRightLeft, ChevronDown, Copy, FileCode, FileText, Info, LayoutGrid, Minus, Plus, Settings as Gear, Square, X } from 'lucide-react'
import { close_window, maximize_window, minimize_window, move_to_monitor, watch_window, type Profile } from '../bridge'
import type { BusyStyle, BusyTone, Mode, ProfileSettings } from '../settings'
import { BusyIndicator } from './BusyIndicator'
import { ProfileIcon } from './ProfileIcon'

export type TabInfo = { id: number; kind: 'terminal' | 'settings' | 'markdown' | 'editor'; profileId: string; name: string; text?: string; path?: string; missing?: string
  cwd?: string // 터미널 탭이 시작할 폴더 (탭을 떼어내 연 창에서만)
  // editor 탭: 디스크에서 읽은 내용(text)과 줄 끝·BOM, 저장하지 않은 변경(dirty), 밖에서 바뀐 새 내용(external), 다시 읽기 번호(rev)
  eol?: 'crlf' | 'lf'; bom?: boolean; encoding?: string; large?: boolean; dirty?: boolean; external?: string; rev?: number }

// out: 탭 줄 밖으로 끌려 나간 상태 (놓으면 새 창으로 분리). dy: 그때 아래로 끌린 거리
type DragState = { id: number; from: number; to: number; dx: number; width: number; settling: boolean; out: boolean; dy: number }

type Props = {
  tabs: TabInfo[]
  activeId: number
  mode: Mode
  canSplit: boolean
  profiles: Profile[]
  profileSettings: Record<string, ProfileSettings>
  busy: Record<number, boolean>
  busyStyle: BusyStyle
  busyTone: BusyTone
  on_select: (id: number) => void
  on_close: (id: number) => void
  on_move: (from: number, to: number) => void
  on_detach: (id: number) => void // 탭을 창 밖으로 끌어다 놓았다 (새 창으로 분리)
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
      // 끄는 탭의 앞쪽 가장자리가 이웃 탭의 절반을 넘으면 자리를 바꾼다
      let to = from
      rects.forEach((r, i) => {
        const middle = r.left + r.width / 2
        if (i > from && self.right + dx > middle) to = Math.max(to, i)
        if (i < from && self.left + dx < middle) to = Math.min(to, i)
      })
      // 탭 줄에서 아래로 충분히 벗어나거나 창 밖으로 나가면 분리할 수 있는 상태가 된다
      const out = detachable && (ev.clientY > strip_bottom + 50 || ev.clientY < -10 || ev.clientX < 0 || ev.clientX > window.innerWidth)
      state = { id, from, to: out ? from : to, dx, width: self.width, settling: false, out, dy: out ? Math.max(0, ev.clientY - strip_bottom) : 0 }
      setDrag(state)
    }
    const remove_listeners = () => {
      window.removeEventListener('pointermove', on_move)
      window.removeEventListener('pointerup', on_up)
      window.removeEventListener('pointercancel', cancel)
      window.removeEventListener('blur', cancel)
      window.removeEventListener('keydown', on_key, true)
    }
    const finish = () => {
      remove_listeners()
      window.clearTimeout(timer)
      stopDrag.current = null
      setDrag(null)
    }
    const cancel = () => finish()
    const on_key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return
      ev.preventDefault()
      ev.stopPropagation()
      finish()
    }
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
      // 자리에 안착하는 애니메이션이 끝난 뒤 순서를 확정한다
      timer = window.setTimeout(() => {
        const target = p.tabs[to]
        finish()
        if (to !== from && target) p.on_move(id, target.id)
      }, 180)
    }
    window.addEventListener('pointermove', on_move)
    window.addEventListener('pointerup', on_up)
    window.addEventListener('pointercancel', cancel)
    window.addEventListener('blur', cancel)
    window.addEventListener('keydown', on_key, true)
    stopDrag.current = finish
  }

  const tab_style = (tab: TabInfo, index: number): React.CSSProperties => {
    const color = p.profileSettings[tab.profileId]?.tabColor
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
      <div className="tabstrip" data-tauri-drag-region ref={stripRef}>
        {p.mode === 'tab' && <>
        {p.tabs.map((tab, index) => (
          <div key={tab.id} className={'tab' + (tab.id === p.activeId ? ' active' : '') + (p.profileSettings[tab.profileId]?.tabColor ? ' colored' : '')}
            style={tab_style(tab, index)}
            onPointerDown={e => start_drag(e, tab.id)}
            onClick={() => { if (!suppressClick.current) p.on_select(tab.id) }}
            onAuxClick={e => { if (e.button === 1) p.on_close(tab.id) }}>
            {tab.kind === 'settings' ? <Gear size={15} /> : tab.kind === 'markdown' ? <FileText size={15} /> : tab.kind === 'editor' ? <FileCode size={15} /> : <ProfileIcon id={tab.profileId} icon={p.profileSettings[tab.profileId]?.icon} admin={p.profileSettings[tab.profileId]?.admin} />}
            {(tab.kind === 'terminal' || tab.kind === 'editor') && <BusyIndicator style={p.busyStyle} tone={p.busyTone} active={!!p.busy[tab.id]} />}
            <span className="tab-name">{tab.name}</span>
            {tab.dirty && <span className="tab-dirty" title="저장하지 않은 변경">●</span>}
            <button className="tab-close" title="닫기 (Ctrl+Shift+W)"
              onClick={e => { e.stopPropagation(); p.on_close(tab.id) }}><X size={14} /></button>
          </div>
        ))}
        <button className="strip-button" title="새 탭" onClick={() => p.on_new()}><Plus size={17} /></button>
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
        <button title={monitors < 2 ? '다음 모니터로 이동 (모니터 1개)' : '다음 모니터로 이동'} data-action="monitor" disabled={monitors < 2}
          onMouseDown={e => e.preventDefault()} onClick={() => void move_to_monitor(1)}><ArrowRightLeft size={16} /></button>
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
              <ProfileIcon id={profile.id} icon={p.profileSettings[profile.id]?.icon} admin={p.profileSettings[profile.id]?.admin} size={17} /><span>{profile.name}</span>
              {i < 9 && <kbd>Ctrl+Shift+{i + 1}</kbd>}
            </button>
          ))}
          <hr />
          <button onClick={pick(p.on_settings)}><Gear size={17} /><span>설정</span><kbd>Ctrl+,</kbd></button>
          <button onClick={pick(p.on_about)}><Info size={17} /><span>정보</span></button>
        </div>
      )}
    </header>
  )
}
