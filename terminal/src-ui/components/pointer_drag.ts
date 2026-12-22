// 끌어서 순서를 바꾸는 목록(탭 줄, 설정 메뉴)이 같이 쓰는 부분

/** 끌기 동안 창 전체에서 포인터를 따라간다. Esc·포커스 잃음·취소는 cancel 로 알린다. 호출하면 리스너를 모두 떼는 함수를 돌려준다 */
export function track_pointer(on_move: (e: PointerEvent) => void, on_up: () => void, on_cancel: () => void): () => void {
  const cancel = () => on_cancel()
  const on_key = (ev: KeyboardEvent) => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); on_cancel() } }
  window.addEventListener('pointermove', on_move)
  window.addEventListener('pointerup', on_up)
  window.addEventListener('pointercancel', cancel)
  window.addEventListener('blur', cancel)
  window.addEventListener('keydown', on_key, true)
  return () => {
    window.removeEventListener('pointermove', on_move)
    window.removeEventListener('pointerup', on_up)
    window.removeEventListener('pointercancel', cancel)
    window.removeEventListener('blur', cancel)
    window.removeEventListener('keydown', on_key, true)
  }
}

/** 끄는 항목(from)이 delta 만큼 움직였을 때 놓일 자리. 앞쪽 가장자리가 이웃 항목의 절반을 넘으면 자리를 바꾼다 */
export function drop_index(rects: DOMRect[], from: number, axis: 'x' | 'y', delta: number): number {
  const start = (r: DOMRect) => axis === 'x' ? r.left : r.top
  const end = (r: DOMRect) => axis === 'x' ? r.right : r.bottom
  const size = (r: DOMRect) => end(r) - start(r)
  const self = rects[from]
  let to = from
  rects.forEach((r, i) => {
    const middle = start(r) + size(r) / 2
    if (i > from && end(self) + delta > middle) to = Math.max(to, i)
    if (i < from && start(self) + delta < middle) to = Math.min(to, i)
  })
  return to
}
