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

// 페이지 우클릭 메뉴. WebView2가 원래 <img> 위에서 보여주던 기본 메뉴(다른
// 이름으로 사진 저장/이미지 복사/이미지 링크 복사)를 우리 메뉴로 preventDefault
// 하면서 가려버렸던 걸, 그 항목들을 그대로 다시 만들어 "포스트잇 추가"와
// 합쳤다. 입력 폼은 요청대로 그 페이지 오른쪽 바깥(여백)에 뜬다.
export function StickyNoteLayer({
  contextMenu, onAddNote, onAddBookmark, onSaveImageAs, onCopyImage, onCopyImageLink, onCloseMenu,
  noteEditor, onTextChange, onSave, onCancel,
}: StickyNoteLayerProps) {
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
