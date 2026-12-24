import { useEffect, useRef, useState } from 'react'
import { Check, X } from 'lucide-react'
import type { PageContextInfo } from './Viewer'

export interface NoteEditorState {
  clientX: number
  clientY: number
  text: string
  // Set when creating a brand new sticky note (save needs its page position).
  create: { pageIndex: number; u: number; v: number } | null
  // Set when editing an existing mark/note instead (save just updates its text).
  existing: { pageIndex: number; annotationIndex: number; kind: 'bookmark' | 'note' } | null
}

interface StickyNoteLayerProps {
  contextMenu: PageContextInfo | null
  onAddNote: () => void
  onAddBookmark: () => void
  onSaveImageAs: () => void
  onCopyImage: () => void
  onSavePagePdf: () => void
  onCloseMenu: () => void
  noteEditor: NoteEditorState | null
  onTextChange: (text: string) => void
  onSave: () => void
  onCancel: () => void
}

// Page right-click menu. WebView2's default menu for an <img> ("Save Image
// As/Copy Image") used to get hidden by our own menu's
// preventDefault — we rebuilt those items and merged them with "Add Sticky
// Note". The input form appears right where it was opened from (either the
// right-click, or a double-clicked mark/note icon).
export function StickyNoteLayer({
  contextMenu, onAddNote, onAddBookmark, onSaveImageAs, onCopyImage, onSavePagePdf, onCloseMenu,
  noteEditor, onTextChange, onSave, onCancel,
}: StickyNoteLayerProps) {
  const menu_ref = useRef<HTMLDivElement>(null)
  // The popup can be dragged away from the point it was opened at — tracked
  // purely locally since it never affects the annotation's own page position.
  const [drag_pos, set_drag_pos] = useState<{ x: number; y: number } | null>(null)
  const drag_state_ref = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null)
  const was_open_ref = useRef(false)

  useEffect(() => {
    const is_open = Boolean(noteEditor)
    if (is_open && !was_open_ref.current) set_drag_pos(null)
    was_open_ref.current = is_open
  }, [noteEditor])

  function on_handle_mouse_down(e: React.MouseEvent) {
    if (!noteEditor) return
    const base = drag_pos ?? { x: noteEditor.clientX, y: noteEditor.clientY }
    drag_state_ref.current = { startX: e.clientX, startY: e.clientY, origX: base.x, origY: base.y }
    function on_move(ev: MouseEvent) {
      const d = drag_state_ref.current
      if (!d) return
      set_drag_pos({ x: d.origX + (ev.clientX - d.startX), y: d.origY + (ev.clientY - d.startY) })
    }
    function on_up() {
      drag_state_ref.current = null
      window.removeEventListener('mousemove', on_move)
      window.removeEventListener('mouseup', on_up)
    }
    window.addEventListener('mousemove', on_move)
    window.addEventListener('mouseup', on_up)
  }

  const editor_pos = noteEditor ? (drag_pos ?? { x: noteEditor.clientX, y: noteEditor.clientY }) : null

  // Closes on a click outside the menu or on Escape.
  useEffect(() => {
    if (!contextMenu) return
    function on_pointer_down(e: MouseEvent) {
      if (menu_ref.current && !menu_ref.current.contains(e.target as Node)) onCloseMenu()
    }
    function on_key(e: KeyboardEvent) { if (e.key === 'Escape') onCloseMenu() }
    window.addEventListener('mousedown', on_pointer_down)
    window.addEventListener('keydown', on_key)
    return () => {
      window.removeEventListener('mousedown', on_pointer_down)
      window.removeEventListener('keydown', on_key)
    }
  }, [contextMenu, onCloseMenu])

  useEffect(() => {
    if (!noteEditor) return
    function on_key(e: KeyboardEvent) { if (e.key === 'Escape') onCancel() }
    window.addEventListener('keydown', on_key)
    return () => window.removeEventListener('keydown', on_key)
  }, [noteEditor, onCancel])

  return (
    <>
      {contextMenu && (
        <div ref={menu_ref} className="pdf-context-menu" style={{ left: contextMenu.clientX, top: contextMenu.clientY }}>
          <button onClick={onAddNote}>Add Sticky Note</button>
          <button onClick={onAddBookmark}>Add Bookmark</button>
          <div className="pdf-context-menu-sep" />
          <button data-testid="save-page-pdf" onClick={onSavePagePdf}>Save PDF As...</button>
          {contextMenu.imageDataUrl && (
            <>
              <div className="pdf-context-menu-sep" />
              <button onClick={onSaveImageAs}>Save Image As...</button>
              <button onClick={onCopyImage}>Copy Image</button>
            </>
          )}
        </div>
      )}
      {noteEditor && editor_pos && (
        <div className="pdf-note-editor" style={{ left: editor_pos.x, top: editor_pos.y }}>
          <div className="pdf-note-editor-handle" onMouseDown={on_handle_mouse_down} />
          <textarea
            autoFocus
            value={noteEditor.text}
            onChange={(e) => onTextChange(e.target.value)}
            placeholder="Add a note..."
          />
          <div className="pdf-note-editor-actions">
            <button className="pdf-note-editor-cancel" onClick={onCancel} title="Cancel">
              <X size={14} />
            </button>
            <button className="pdf-note-editor-save" onClick={onSave} title="Save">
              <Check size={14} />
            </button>
          </div>
        </div>
      )}
    </>
  )
}
