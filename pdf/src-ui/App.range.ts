import { useEffect, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { is_editable_target } from './keys'

export interface RangeMark {
  pageIndex: number
  charIndex: number
  rect: [number, number, number, number]
}

export interface RangeMarks {
  a: RangeMark | null
  b: RangeMark | null
}

export type RangeMode = 'a' | 'b' | null
export type RangeState = 'idle' | 'pick-a' | 'a-set' | 'pick-b' | 'done'

interface RangeArgs {
  active_path: string | null
  go_to_page: (path: string, index: number) => void
  copy_text: (text: string) => Promise<void>
  show_toast: (message: string) => void
}

const EMPTY_MARKS: RangeMarks = { a: null, b: null }

function compare_marks(x: RangeMark, y: RangeMark): number {
  return x.pageIndex - y.pageIndex || x.charIndex - y.charIndex
}

export function use_range_marks({ active_path, go_to_page, copy_text, show_toast }: RangeArgs) {
  const [marks_by_path, set_marks_by_path] = useState<Record<string, RangeMarks>>({})
  const [mode, set_mode] = useState<RangeMode>(null)
  const marks = (active_path && marks_by_path[active_path]) || EMPTY_MARKS
  const complete = !!(marks.a && marks.b)

  useEffect(() => { set_mode(null) }, [active_path])

  function store_marks(next: RangeMarks) {
    if (active_path) set_marks_by_path((prev) => ({ ...prev, [active_path]: next }))
  }

  function clear_marks() {
    store_marks(EMPTY_MARKS)
    set_mode(null)
  }

  function handle_range_button() {
    if (!active_path) return
    if (complete) { clear_marks(); return }
    if (mode) { set_mode(null); return }
    set_mode(marks.a ? 'b' : 'a')
  }

  async function handle_range_click(pageIndex: number, x: number, y: number) {
    if (!active_path) return
    try {
      const found = await invoke<RangeMark | null>('locate_text_mark', { path: active_path, pageIndex, x, y })
      if (!found) { show_toast('No text here.'); return }
      if (!marks.a) {
        store_marks({ a: found, b: null })
      } else {
        const first_is_new = compare_marks(found, marks.a) < 0
        store_marks(first_is_new ? { a: found, b: marks.a } : { a: marks.a, b: found })
      }
      set_mode(null)
    } catch (e) {
      show_toast(String(e))
    }
  }

  async function handle_range_copy() {
    if (!active_path || !marks.a || !marks.b) return
    try {
      const text = await invoke<string>('copy_range_text', {
        path: active_path, fromPage: marks.a.pageIndex, fromChar: marks.a.charIndex, toPage: marks.b.pageIndex, toChar: marks.b.charIndex,
      })
      await copy_text(text)
    } catch (e) {
      show_toast(String(e))
    }
  }

  function handle_range_jump(mark: RangeMark) {
    if (active_path) go_to_page(active_path, mark.pageIndex)
  }

  useEffect(() => {
    function on_key(e: KeyboardEvent) {
      if (is_editable_target(e.target)) return
      if (e.key === 'Escape' && (mode || marks.a)) {
        store_marks(EMPTY_MARKS)
        set_mode(null)
        return
      }
      if (e.ctrlKey && e.code === 'KeyC' && marks.a && marks.b && !window.getSelection()?.toString()) {
        e.preventDefault()
        void handle_range_copy()
      }
    }
    window.addEventListener('keydown', on_key)
    return () => window.removeEventListener('keydown', on_key)
  }, [mode, marks, active_path])

  const range_state: RangeState = complete ? 'done' : mode === 'a' ? 'pick-a' : mode === 'b' ? 'pick-b' : marks.a ? 'a-set' : 'idle'
  const range_status =
    range_state === 'pick-a' ? 'Mark A: click where the range starts'
    : range_state === 'pick-b' ? 'Mark B: click where the range ends'
    : range_state === 'a-set' && marks.a ? `Mark A set on p.${marks.a.pageIndex + 1} · click the button for Mark B`
    : range_state === 'done' && marks.a && marks.b ? `Range p.${marks.a.pageIndex + 1} → p.${marks.b.pageIndex + 1} selected · Ctrl+C to copy`
    : null

  return { range_marks: marks, range_mode: mode, range_state, range_status, handle_range_button, handle_range_click, handle_range_jump }
}
