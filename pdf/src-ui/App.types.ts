import type { Dispatch, SetStateAction } from 'react'
import type { SidePanelKind } from './components/ActivityBar'
import type { ActivityBarMenuState } from './components/ActivityBarMenu'
import type { MetaStore } from './components/SettingsDialog'
import type { PageContextInfo } from './components/Viewer'
import type { NoteEditorState } from './components/StickyNoteLayer'
import type { TabMenuState } from './components/TabContextMenu'
import type { UnsavedPrompt } from './components/ConfirmUnsavedDialog'
import type { PasswordRequest } from './components/PasswordDialog'
import type { ActivityBarItem, AnnotationInfo, AnnotationSort, DefaultZoomMode, DocumentSearchResult, HighlightColor, MarkDisplay, Metadata, OutlineNode, PageSize, RecentFile, TextBoxInfo, TextEdit, TextStyle } from './types'

export const DEFAULT_DPI = 150
export const ORIGINAL_DPI = 72 // "Original Size" — 1 PDF point = 1 pixel
export const DEFAULT_SIDEPANEL_WIDTH = 240
export const MIN_SIDEPANEL_WIDTH = 170
export const MAX_SIDEPANEL_WIDTH = 480
export const DEFAULT_AI_PANEL_WIDTH = 320
export const MIN_AI_PANEL_WIDTH = 260
export const MAX_AI_PANEL_WIDTH = 560

export const DEFAULT_ACTIVITY_ITEMS: ActivityBarItem[] = [
  { kind: 'pages', visible: true },
  { kind: 'thumbnails', visible: true },
  { kind: 'search', visible: true },
  { kind: 'notes', visible: true },
  { kind: 'bookmarks', visible: true },
  { kind: 'timeline', visible: true },
]

export interface OpenDoc {
  path: string
  meta: Metadata
  pageSize: PageSize | null
  pageIndex: number
  scrollEpoch: number // bump this to force the Viewer to jump to pageIndex
  dpi: number
  rotation: number // 0 | 90 | 180 | 270
  pageView: 'single' | 'two'
  // 'fitWidth'/'fitPage' keep re-fitting dpi whenever viewport/document size
  // changes; 'original' leaves dpi alone (manual zoom only).
  zoomMode: DefaultZoomMode
  initialFitDone: boolean // whether the default zoom has been applied once for this document
  error: string | null
  outline: OutlineNode[] | null
  // Whether `outline` is the AI panel's custom outline (a PDF attachment
  // this app wrote) rather than the document's own real PDF Outline — see
  // Sidebar's isCustom prop, which uses this to change its header text.
  outlineIsCustom: boolean
  modified: boolean // true once a mark/note/delete has changed the in-memory doc since the last Save
  locked: boolean
  keepLock: boolean
  unlockSaved: boolean
}

export interface AppContext {
  recent: RecentFile[]
  set_recent: Dispatch<SetStateAction<RecentFile[]>>
  docs: OpenDoc[]
  set_docs: Dispatch<SetStateAction<OpenDoc[]>>
  active_path: string | null
  set_active_path: Dispatch<SetStateAction<string | null>>
  panel: SidePanelKind
  set_panel: Dispatch<SetStateAction<SidePanelKind>>
  search_results: DocumentSearchResult[] | null
  set_search_results: Dispatch<SetStateAction<DocumentSearchResult[] | null>>
  sidepanel_width: number
  set_sidepanel_width: Dispatch<SetStateAction<number>>
  resizing: boolean
  set_resizing: Dispatch<SetStateAction<boolean>>
  ai_panel_width: number
  set_ai_panel_width: Dispatch<SetStateAction<number>>
  ai_resizing: boolean
  set_ai_resizing: Dispatch<SetStateAction<boolean>>
  viewport_size: { width: number; height: number }
  set_viewport_size: Dispatch<SetStateAction<{ width: number; height: number }>>
  sidebar_visible: boolean
  set_sidebar_visible: Dispatch<SetStateAction<boolean>>
  presentation: boolean
  set_presentation: Dispatch<SetStateAction<boolean>>
  presentation_restore_ref: { current: { dpi: number; pageView: 'single' | 'two' } | null }
  refresh_token: number
  set_refresh_token: Dispatch<SetStateAction<number>>
  context_menu: PageContextInfo | null
  set_context_menu: Dispatch<SetStateAction<PageContextInfo | null>>
  note_editor: NoteEditorState | null
  set_note_editor: Dispatch<SetStateAction<NoteEditorState | null>>
  tab_menu: TabMenuState | null
  set_tab_menu: Dispatch<SetStateAction<TabMenuState | null>>
  activity_menu: ActivityBarMenuState | null
  set_activity_menu: Dispatch<SetStateAction<ActivityBarMenuState | null>>
  toast: string | null
  set_toast: Dispatch<SetStateAction<string | null>>
  annotations: AnnotationInfo[]
  set_annotations: Dispatch<SetStateAction<AnnotationInfo[]>>
  mark_display: MarkDisplay
  set_mark_display: Dispatch<SetStateAction<MarkDisplay>>
  unsaved_prompt: UnsavedPrompt | null
  set_unsaved_prompt: Dispatch<SetStateAction<UnsavedPrompt | null>>
  notes_sort: AnnotationSort
  set_notes_sort: Dispatch<SetStateAction<AnnotationSort>>
  bookmarks_sort: AnnotationSort
  set_bookmarks_sort: Dispatch<SetStateAction<AnnotationSort>>
  last_open_dir: string | null
  set_last_open_dir: Dispatch<SetStateAction<string | null>>
  activity_items: ActivityBarItem[]
  set_activity_items: Dispatch<SetStateAction<ActivityBarItem[]>>
  settings_open: boolean
  set_settings_open: Dispatch<SetStateAction<boolean>>
  merge_open: boolean
  set_merge_open: Dispatch<SetStateAction<boolean>>
  merge_busy: boolean
  set_merge_busy: Dispatch<SetStateAction<boolean>>
  password_request: PasswordRequest | null
  set_password_request: Dispatch<SetStateAction<PasswordRequest | null>>
  password_chain: { current: Promise<unknown> }
  highlight_mode: boolean
  set_highlight_mode: Dispatch<SetStateAction<boolean>>
  highlight_color: HighlightColor
  set_highlight_color: Dispatch<SetStateAction<HighlightColor>>
  text_mode: boolean
  set_text_mode: Dispatch<SetStateAction<boolean>>
  text_boxes: TextBoxInfo[]
  set_text_boxes: Dispatch<SetStateAction<TextBoxInfo[]>>
  text_boxes_token: number
  set_text_boxes_token: Dispatch<SetStateAction<number>>
  text_edit: TextEdit | null
  set_text_edit: Dispatch<SetStateAction<TextEdit | null>>
  text_style: TextStyle
  set_text_style: Dispatch<SetStateAction<TextStyle>>
  edit_mode: boolean
  set_edit_mode: Dispatch<SetStateAction<boolean>>
  erase_mode: boolean
  set_erase_mode: Dispatch<SetStateAction<boolean>>
  draw_mode: boolean
  set_draw_mode: Dispatch<SetStateAction<boolean>>
  pen_color: string
  set_pen_color: Dispatch<SetStateAction<string>>
  pen_width: number
  set_pen_width: Dispatch<SetStateAction<number>>
  ai_panel_open: boolean
  set_ai_panel_open: Dispatch<SetStateAction<boolean>>
  ai_executor: string
  set_ai_executor: Dispatch<SetStateAction<string>>
  meta_store: MetaStore
  set_meta_store: Dispatch<SetStateAction<MetaStore>>
  ai_source: string
  set_ai_source: Dispatch<SetStateAction<string>>
  set_link_key: Dispatch<SetStateAction<string>>
  set_copy_key: Dispatch<SetStateAction<string>>
  docs_ref: { current: OpenDoc[] }
  active: OpenDoc | null
  patch_doc: (path: string, patch: Partial<OpenDoc>) => void
  open_path: (target_path: string) => Promise<void>
  handle_go_to_page: (path: string, index: number) => void
}
