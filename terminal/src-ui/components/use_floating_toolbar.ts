import { useEffect, useRef, useState } from 'react'

// 문서 위쪽 도구 줄의 고정/숨김 동작. 마크다운 탭과 편집기 탭이 같이 쓴다.
// pin_start 는 설정(pinToolbar)의 시작값이고, 핀 버튼으로 바꾼 값은 이 탭 안에서만 쓴다 (설정이 바뀌면 그 값으로 다시 맞춘다).
// 고정하지 않았을 때는 마우스가 맨 위에 오면 나타나고, 벗어나면 잠시 뒤 숨는다.
export function use_floating_toolbar(pin_start: boolean, query: string, search_request: number, focused: boolean) {
  const [pinned, setPinned] = useState(pin_start)
  useEffect(() => { setPinned(pin_start) }, [pin_start])
  const [revealed, setRevealed] = useState(false)
  const [typing, setTyping] = useState(false)
  const hideTimer = useRef(0)
  const paneRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const queryRef = useRef('')
  queryRef.current = query

  const cancel_hide = () => { window.clearTimeout(hideTimer.current); hideTimer.current = 0 }
  const schedule_hide = (ms: number) => {
    if (hideTimer.current) return
    hideTimer.current = window.setTimeout(() => {
      hideTimer.current = 0
      setRevealed(false)
      // 검색어가 없는데 입력칸에 포커스만 남아 있으면 도구 줄이 계속 떠 있으므로, 마우스가 벗어난 뒤에는 포커스를 풀어 숨긴다
      if (queryRef.current === '') inputRef.current?.blur()
    }, ms)
  }
  const on_pane_move = (e: React.MouseEvent) => {
    if (pinned) return
    const top = paneRef.current!.getBoundingClientRect().top
    if (e.clientY - top <= (revealed ? 46 : 24)) { cancel_hide(); setRevealed(true) } else schedule_hide(500)
  }
  const on_pane_leave = () => { if (!pinned) schedule_hide(300) }
  const reveal_toolbar = () => { cancel_hide(); setRevealed(true) }
  const toggle_pin = () => setPinned(p => !p)
  useEffect(() => () => window.clearTimeout(hideTimer.current), [])

  // Ctrl+F: 이 탭이 포커스일 때만 검색칸으로 이동한다
  const seenSearch = useRef(search_request)
  useEffect(() => {
    if (search_request === seenSearch.current) return
    seenSearch.current = search_request
    if (!focused) return
    reveal_toolbar()
    requestAnimationFrame(() => inputRef.current?.select())
  }, [search_request, focused])

  return { pinned, toggle_pin, revealed, typing, setTyping, paneRef, inputRef, cancel_hide, on_pane_move, on_pane_leave, reveal_toolbar }
}
