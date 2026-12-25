import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { RangeMarks } from '../App.range'

type Rect = [number, number, number, number]
interface Box { left: number; top: number; width: number; height: number }

interface RangeMarkLayerProps {
  path: string
  pageIndex: number
  marks: RangeMarks
  toBoxes: (rects: Rect[]) => Box[]
}

export function RangeMarkLayer({ path, pageIndex, marks, toBoxes }: RangeMarkLayerProps) {
  const { a, b } = marks
  const [rects, set_rects] = useState<Rect[]>([])
  const inside = !!(a && b && pageIndex >= a.pageIndex && pageIndex <= b.pageIndex)

  useEffect(() => {
    if (!a || !b || !inside) { set_rects([]); return }
    let cancelled = false
    invoke<Rect[]>('select_range_page', {
      path, pageIndex, fromPage: a.pageIndex, fromChar: a.charIndex, toPage: b.pageIndex, toChar: b.charIndex,
    })
      .then((r) => { if (!cancelled) set_rects(r) })
      .catch(() => { if (!cancelled) set_rects([]) })
    return () => { cancelled = true }
  }, [path, pageIndex, a, b, inside])

  const start_box = a && a.pageIndex === pageIndex ? toBoxes([a.rect])[0] : null
  const end_box = b && b.pageIndex === pageIndex ? toBoxes([b.rect])[0] : null

  return (
    <>
      {toBoxes(rects).map((box, i) => (
        <div key={`range-${i}`} className="pdf-range-selection" style={box} />
      ))}
      {start_box && (
        <div className="pdf-range-bracket pdf-range-bracket-a" data-testid="range-mark-a" style={{ left: start_box.left - 3, top: start_box.top - 1, height: start_box.height + 2 }}>
          <span className="pdf-range-label">A</span>
        </div>
      )}
      {end_box && (
        <div className="pdf-range-bracket pdf-range-bracket-b" data-testid="range-mark-b" style={{ left: end_box.left + end_box.width - 3, top: end_box.top - 1, height: end_box.height + 2 }}>
          <span className="pdf-range-label">B</span>
        </div>
      )}
    </>
  )
}
