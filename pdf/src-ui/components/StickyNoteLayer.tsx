import { useEffect, useRef } from 'react'
import type { PageContextInfo } from './Viewer'

export interface NoteEditorState extends PageContextInfo {
  text: string
}

interface StickyNoteLayerProps {
  contextMenu: PageContextInfo | null
  onAddNote: () => void
  onAddBookmark: () => void
  onSaveImageAs: () => void
  onCopyImage: () => void
  onCopyImageLink: () => void
  onCloseMenu: () => void
  noteEditor: NoteEditorState | null
  onTextChange: (text: string) => void
  onSave: () => void
  onCancel: () => void
}

// Page right-click menu. WebView2's default menu for an <img> ("Save Image
// As/Copy Image/Copy Image Link") used to get hidden by our own menu's
// preventDefault — we rebuilt those items and merged them with "Add Sticky
// Note". The input form shows up outside the page on the right (in the margin), as requested.
export function StickyNoteLayer({
  contextMenu, onAddNote, onAddBookmark, onSaveImageAs, onCopyImage, onCopyImageLink, onCloseMenu,
  noteEditor, onTextChange, onSave, onCancel,
}: StickyNoteLayerProps) {
  const menu_ref = useRef<HTMLDivElement>(null)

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
          {contextMenu.imageDataUrl && (
            <>
              <div className="pdf-context-menu-sep" />
              <button onClick={onSaveImageAs}>Save Image As...</button>
              <button onClick={onCopyImage}>Copy Image</button>
              <button onClick={onCopyImageLink}>Copy Image Link</button>
            </>
          )}
        </div>
      )}
      {noteEditor && (
        <div className="pdf-note-editor" style={{ left: noteEditor.pageRight + 12, top: noteEditor.clientY }}>
          <textarea
            autoFocus
            value={noteEditor.text}
            onChange={(e) => onTextChange(e.target.value)}
            placeholder="Add a note..."
          />
          <div className="pdf-note-editor-actions">
            <button className="pdf-note-editor-cancel" onClick={onCancel}>Cancel</button>
            <button className="pdf-note-editor-save" onClick={onSave}>Save</button>
          </div>
        </div>
      )}
    </>
  )
}
