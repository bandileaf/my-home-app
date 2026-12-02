import { useEffect, useRef } from 'react'
import type { PageContextInfo } from './Viewer'

export interface NoteEditorState extends PageContextInfo {
  text: string
}

interface StickyNoteLayerProps {
  contextMenu: PageContextInfo | null
  onAddNote: () => void
  onCloseMenu: () => void
  noteEditor: NoteEditorState | null
  onTextChange: (text: string) => void
  onSave: () => void
  onCancel: () => void
}

// 페이지 우클릭 메뉴("포스트잇 추가")와, 선택하면 뜨는 입력 폼을 함께 다룬다.
// 메뉴는 우클릭한 자리에, 입력 폼은 요청대로 그 페이지 오른쪽 바깥(여백)에 뜬다.
export function StickyNoteLayer({ contextMenu, onAddNote, onCloseMenu, noteEditor, onTextChange, onSave, onCancel }: StickyNoteLayerProps) {
  const menu_ref = useRef<HTMLDivElement>(null)

  // 메뉴 바깥을 클릭하거나 Esc를 누르면 닫는다.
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
          <button onClick={onAddNote}>포스트잇 추가</button>
        </div>
      )}
      {noteEditor && (
        <div className="pdf-note-editor" style={{ left: noteEditor.pageRight + 12, top: noteEditor.clientY }}>
          <textarea
            autoFocus
            value={noteEditor.text}
            onChange={(e) => onTextChange(e.target.value)}
            placeholder="메모 입력..."
          />
          <div className="pdf-note-editor-actions">
            <button className="pdf-note-editor-cancel" onClick={onCancel}>취소</button>
            <button className="pdf-note-editor-save" onClick={onSave}>저장</button>
          </div>
        </div>
      )}
    </>
  )
}
