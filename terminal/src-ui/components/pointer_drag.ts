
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
