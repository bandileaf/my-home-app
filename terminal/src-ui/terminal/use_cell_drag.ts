import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react'
import type { Rect, Side } from './layout'

export type CellDrag = { id: number; over: number | null; zone: Side | null; x: number; y: number }

export const sides: Side[] = ['top', 'bottom', 'left', 'right']

// stage 기준 px. 그리는 위치와 판정 위치가 같아야 하므로 둘 다 이 함수를 쓴다
export function measure_zone(side: Side, width: number, height: number): Rect {
  const depth = Math.min(56, width * 0.12, height * 0.12)
  const gap = 8
  const top = 30
  if (side === 'top') return { left: width * 0.25, top, width: width * 0.5, height: depth }
  if (side === 'bottom') return { left: width * 0.25, top: height - gap - depth, width: width * 0.5, height: depth }
  if (side === 'left') return { left: gap, top: height * 0.25, width: depth, height: height * 0.5 }
  return { left: width - gap - depth, top: height * 0.25, width: depth, height: height * 0.5 }
}

function find_zone(stage: HTMLElement, x: number, y: number): Side | null {
  if (stage.querySelectorAll('[data-cell]').length < 2) return null
  const box = stage.getBoundingClientRect()
  return sides.find(side => {
    const r = measure_zone(side, box.width, box.height)
    return x >= box.left + r.left && x <= box.left + r.left + r.width && y >= box.top + r.top && y <= box.top + r.top + r.height
  }) ?? null
}

function find_cell(stage: HTMLElement, id: number): HTMLElement | null {
  return stage.querySelector<HTMLElement>(`[data-cell="${id}"]`)
}

function find_target(stage: HTMLElement, x: number, y: number, self: number): number | null {
  const cell = document.elementFromPoint(x, y)?.closest<HTMLElement>('[data-cell]')
  if (!cell || !stage.contains(cell)) return null
  const id = Number(cell.dataset.cell)
  return id === self ? null : id
}

// Split 모드에서 칸의 제목줄을 끌어 다른 칸과 자리를 맞바꾼다
export function use_cell_drag(stageRef: RefObject<HTMLElement | null>, order: unknown, on_swap: (a: number, b: number) => void, on_dock: (id: number, side: Side) => void) {
  const [drag, setDrag] = useState<CellDrag | null>(null)
  const stop = useRef<(() => void) | null>(null)
  const before = useRef(new Map<number, DOMRect>())
  useEffect(() => () => stop.current?.(), [])

  // 크기를 직접 애니메이션하면 셸에 리사이즈가 반복되므로 transform 으로 옮긴다
  useLayoutEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    for (const [id, old] of before.current) {
      const node = find_cell(stage, id)
      if (!node) continue
      const now = node.getBoundingClientRect()
      if (!now.width || !now.height) continue
      node.animate([
        { transformOrigin: 'top left', zIndex: 6, transform: `translate(${old.left - now.left}px, ${old.top - now.top}px) scale(${old.width / now.width}, ${old.height / now.height})` },
        { transformOrigin: 'top left', zIndex: 6, transform: 'none' },
      ], { duration: 180, easing: 'ease' })
    }
    before.current.clear()
  }, [order, stageRef])

  const start = (e: React.PointerEvent, id: number) => {
    if (e.button !== 0 || (e.target as Element).closest('button') || stop.current) return
    e.preventDefault()
    const stage = stageRef.current
    if (!stage) return
    const origin = { x: e.clientX, y: e.clientY }
    let moved = false

    const on_move = (ev: PointerEvent) => {
      if (!moved && Math.hypot(ev.clientX - origin.x, ev.clientY - origin.y) < 5) return
      moved = true
      const zone = find_zone(stage, ev.clientX, ev.clientY)
      setDrag({ id, zone, over: zone ? null : find_target(stage, ev.clientX, ev.clientY, id), x: ev.clientX, y: ev.clientY })
    }
    const finish = () => {
      window.removeEventListener('pointermove', on_move)
      window.removeEventListener('pointerup', on_up)
      window.removeEventListener('pointercancel', finish)
      window.removeEventListener('blur', finish)
      window.removeEventListener('keydown', on_key, true)
      stop.current = null
      setDrag(null)
    }
    const on_key = (ev: KeyboardEvent) => {
      if (ev.key !== 'Escape') return
      ev.preventDefault()
      ev.stopPropagation()
      finish()
    }
    const on_up = (ev: PointerEvent) => {
      const zone = moved ? find_zone(stage, ev.clientX, ev.clientY) : null
      const target = moved && !zone ? find_target(stage, ev.clientX, ev.clientY, id) : null
      finish()
      if (zone === null && target === null) return
      for (const node of stage.querySelectorAll<HTMLElement>('[data-cell]')) {
        before.current.set(Number(node.dataset.cell), node.getBoundingClientRect())
      }
      if (zone) on_dock(id, zone)
      else if (target !== null) on_swap(id, target)
    }
    window.addEventListener('pointermove', on_move)
    window.addEventListener('pointerup', on_up)
    window.addEventListener('pointercancel', finish)
    window.addEventListener('blur', finish)
    window.addEventListener('keydown', on_key, true)
    stop.current = finish
  }

  return { drag, start }
}
