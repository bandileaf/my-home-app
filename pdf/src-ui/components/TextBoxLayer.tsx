import { useEffect, useRef, useState } from 'react'
import { AArrowDown, AArrowUp, Check, ChevronDown, GripVertical, Palette, Trash2 } from 'lucide-react'
import { track_pointer } from './pointer_drag'
import { TEXT_COLORS, TEXT_LINE_HEIGHT, TEXT_SIZE_MAX, TEXT_SIZE_MIN, fraction_to_page_point, rotate_fraction, type PageSize, type TextBoxInfo, type TextEdit } from '../types'

interface TextBoxLayerProps {
  pageIndex: number
  pageSize: PageSize
  rotation: number
  dpi: number
  pageWidth: number
  pageHeight: number
  boxes: TextBoxInfo[]
  edit: TextEdit | null
  textMode: boolean
  onBoxClick: (id: number) => void
  onEditChange: (patch: Partial<TextEdit>) => void
  onEditDelete: () => void
}

const FONT_FAMILY = "'Malgun Gothic', 'Segoe UI', sans-serif"

function rgb(color: [number, number, number]) {
  return `rgb(${color[0]}, ${color[1]}, ${color[2]})`
}

export function TextBoxLayer({ pageIndex, pageSize, rotation, dpi, pageWidth, pageHeight, boxes, edit, textMode, onBoxClick, onEditChange, onEditDelete }: TextBoxLayerProps) {
  const editor_ref = useRef<HTMLDivElement | null>(null)
  const custom_color_ref = useRef<HTMLInputElement | null>(null)
  const [palette_open, set_palette_open] = useState(false)
  const editing_here = edit !== null && edit.pageIndex === pageIndex
  const edit_key = editing_here ? `${edit.id ?? 'new'}` : ''

  useEffect(() => {
    const el = editor_ref.current
    if (!el || !edit) return
    el.innerText = edit.text
    el.focus()
    const range = document.createRange()
    range.selectNodeContents(el)
    range.collapse(false)
    const selection = window.getSelection()
    selection?.removeAllRanges()
    selection?.addRange(range)
  }, [edit_key])

  useEffect(() => { set_palette_open(false) }, [edit_key])

  useEffect(() => {
    if (!palette_open) return
    function on_key(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      e.stopImmediatePropagation()
      set_palette_open(false)
    }
    function on_mouse_down(e: MouseEvent) {
      if (!(e.target as HTMLElement).closest('[data-text-palette]')) set_palette_open(false)
    }
    window.addEventListener('keydown', on_key, true)
    window.addEventListener('mousedown', on_mouse_down, true)
    return () => {
      window.removeEventListener('keydown', on_key, true)
      window.removeEventListener('mousedown', on_mouse_down, true)
    }
  }, [palette_open])

  function pick_color(color: [number, number, number]) {
    onEditChange({ color })
    set_palette_open(false)
  }

  function pick_custom_color(hex: string) {
    const value = parseInt(hex.slice(1), 16)
    pick_color([(value >> 16) & 255, (value >> 8) & 255, value & 255])
  }

  function anchor_of(leftPt: number, topPt: number) {
    const { u, v } = rotate_fraction(leftPt / pageSize.width, 1 - topPt / pageSize.height, rotation)
    return { left: u * pageWidth, top: v * pageHeight }
  }

  function text_style(sizePt: number, color: [number, number, number]) {
    return {
      fontSize: (sizePt * dpi) / 72,
      lineHeight: TEXT_LINE_HEIGHT,
      color: rgb(color),
      fontFamily: FONT_FAMILY,
      whiteSpace: 'pre' as const,
    }
  }

  function start_move(e: React.PointerEvent) {
    if (!edit || e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    const origin = anchor_of(edit.leftPt, edit.topPt)
    const start = { x: e.clientX, y: e.clientY }
    const stop = track_pointer(
      (ev) => {
        const u = (origin.left + ev.clientX - start.x) / pageWidth
        const v = (origin.top + ev.clientY - start.y) / pageHeight
        const point = fraction_to_page_point(u, v, rotation, pageSize)
        onEditChange({ leftPt: point.x, topPt: point.y })
      },
      () => stop(),
      () => stop(),
    )
  }

  function change_size(delta: number) {
    if (!edit) return
    onEditChange({ sizePt: Math.min(TEXT_SIZE_MAX, Math.max(TEXT_SIZE_MIN, edit.sizePt + delta)) })
  }

  const edit_anchor = editing_here ? anchor_of(edit.leftPt, edit.topPt) : null

  return (
    <>
      {boxes
        .filter((b) => b.pageIndex === pageIndex && !(editing_here && edit.id === b.id))
        .map((b) => {
          const a = anchor_of(b.leftPt, b.topPt)
          return (
            <div
              key={b.id}
              className={`pdf-textbox ${textMode ? 'interactive' : ''}`}
              data-testid={`text-box-${b.id}`}
              style={{ left: a.left, top: a.top, transform: `rotate(${rotation}deg)`, ...text_style(b.sizePt, b.color) }}
              onMouseDown={(e) => { if (textMode && e.button === 0) { e.preventDefault(); e.stopPropagation(); onBoxClick(b.id) } }}
            >
              {b.text}
            </div>
          )
        })}
      {editing_here && edit_anchor && (
        <>
          <div
            className="pdf-textbox-toolbar"
            data-textbox-editor
            data-testid="toolbar-text-edit"
            style={{ left: edit_anchor.left, top: edit_anchor.top }}
            onMouseDown={(e) => e.preventDefault()}
          >
            <span className="pdf-textbox-color-group" data-text-palette>
              <button className="pdf-textbox-color-a" data-testid="apply-text-color" title="Text color" onClick={() => set_palette_open((v) => !v)}>
                <span className="pdf-textbox-color-letter">A</span>
                <span className="pdf-textbox-color-bar" style={{ background: rgb(edit.color) }} />
              </button>
              <button className="pdf-textbox-color-chevron" data-testid="open-text-colors" title="Choose text color" onClick={() => set_palette_open((v) => !v)}>
                <ChevronDown size={12} />
              </button>
              {palette_open && (
                <div className="pdf-textbox-palette" data-testid="palette-text-colors">
                  <div className="pdf-textbox-palette-grid">
                    {TEXT_COLORS.map((c) => (
                      <button
                        key={c.join('-')}
                        className={`pdf-textbox-swatch ${edit.color.join() === c.join() ? 'selected' : ''}`}
                        data-testid={`pick-text-color-${c.join('-')}`}
                        style={{ background: rgb(c) }}
                        title={rgb(c)}
                        onClick={() => pick_color(c)}
                      >
                        {edit.color.join() === c.join() && <Check size={12} strokeWidth={3} color={c[0] + c[1] + c[2] > 600 ? '#000' : '#fff'} />}
                      </button>
                    ))}
                  </div>
                  <button className="pdf-textbox-custom" data-testid="pick-text-color-custom" onClick={() => custom_color_ref.current?.click()}>
                    <Palette size={14} />More colors...
                  </button>
                  <input
                    ref={custom_color_ref}
                    type="color"
                    className="pdf-textbox-custom-input"
                    data-testid="input-text-color-custom"
                    value={`#${edit.color.map((n) => n.toString(16).padStart(2, '0')).join('')}`}
                    onChange={(e) => pick_custom_color(e.target.value)}
                  />
                </div>
              )}
            </span>
            <span className="pdf-textbox-sep" />
            <button className="pdf-btn" data-testid="grow-text-size" title="Larger" disabled={edit.sizePt >= TEXT_SIZE_MAX} onClick={() => change_size(2)}><AArrowUp size={16} /></button>
            <button className="pdf-btn" data-testid="shrink-text-size" title="Smaller" disabled={edit.sizePt <= TEXT_SIZE_MIN} onClick={() => change_size(-2)}><AArrowDown size={16} /></button>
            <span className="pdf-textbox-size" data-testid="text-size-value">{edit.sizePt}</span>
            <span className="pdf-textbox-sep" />
            <button className="pdf-btn" data-testid="delete-text-box" title="Delete" onClick={onEditDelete}><Trash2 size={16} /></button>
          </div>
          <div
            className="pdf-textbox-editor"
            data-textbox-editor
            style={{ left: edit_anchor.left, top: edit_anchor.top, transform: `rotate(${rotation}deg)` }}
          >
            <span className="pdf-textbox-handle" data-testid="drag-text-box" onPointerDown={start_move}><GripVertical size={12} /></span>
            <div
              key={edit_key}
              ref={editor_ref}
              className="pdf-textbox-input"
              data-testid="input-text-box"
              contentEditable="plaintext-only"
              suppressContentEditableWarning
              spellCheck={false}
              style={text_style(edit.sizePt, edit.color)}
              onInput={(e) => onEditChange({ text: (e.currentTarget as HTMLDivElement).innerText })}
            />
          </div>
        </>
      )}
    </>
  )
}
