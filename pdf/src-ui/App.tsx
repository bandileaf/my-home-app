import { useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { ActivityBar, type SidePanelKind } from './components/ActivityBar'
import { ActivityBarMenu, type ActivityBarMenuState } from './components/ActivityBarMenu'
import { type MetaStore, SettingsDialog } from './components/SettingsDialog'
import { DEFAULT_COPY_KEY, DEFAULT_LINK_KEY } from './keys'
import { use_range_marks } from './App.range'
import { RangeChips } from './components/RangeChips'
import { MergeDialog } from './components/MergeDialog'
import { use_textbox } from './App.textbox'
import { make_merge } from './App.merge'
import { AiPanel } from './components/AiPanel'
import { Toolbar } from './components/Toolbar'
import { Sidebar } from './components/Sidebar'
import { ThumbnailPanel } from './components/ThumbnailPanel'
import { SearchPanel } from './components/SearchPanel'
import { TimelinePanel } from './components/TimelinePanel'
import { AnnotationPanel } from './components/AnnotationPanel'
import { TabBar } from './components/TabBar'
import { StatusBar } from './components/StatusBar'
import { PresentationHud } from './components/PresentationHud'
import { type PageContextInfo, Viewer } from './components/Viewer'
import { type NoteEditorState, StickyNoteLayer } from './components/StickyNoteLayer'
import { TabContextMenu, type TabMenuState } from './components/TabContextMenu'
import { HomeScreen } from './components/HomeScreen'
import { Toast } from './components/Toast'
import { ConfirmUnsavedDialog, type UnsavedPrompt } from './components/ConfirmUnsavedDialog'
import { PasswordDialog, type PasswordRequest } from './components/PasswordDialog'
import { load_recent, remove_recent } from './recent'
import { type ActivityBarItem, type AnnotationInfo, type AnnotationSort, type DocumentSearchResult, type HighlightColor, type MarkDisplay, PEN_WIDTHS, type RecentFile, type SearchOptions, type SearchScope, type TextBoxInfo, type TextEdit, type TextStyle } from './types'
import { type AppContext, DEFAULT_ACTIVITY_ITEMS, DEFAULT_AI_PANEL_WIDTH, DEFAULT_DPI, DEFAULT_SIDEPANEL_WIDTH, type OpenDoc } from './App.types'
import { dirname, doc_title, parse_custom_outline, removes_password } from './App.utils'
import { make_activity } from './App.activity'
import { use_annotations } from './App.annotations'
import { make_save } from './App.save'
import { use_presentation } from './App.presentation'
import { use_view } from './App.view'
import { use_documents } from './App.documents'
import { use_session } from './App.session'
import { use_tabs } from './App.tabs'
import './pdf.css'

export function App() {
  const [recent, set_recent] = useState<RecentFile[]>([])
  const [docs, set_docs] = useState<OpenDoc[]>([])
  const [active_path, set_active_path] = useState<string | null>(null)
  const [panel, set_panel] = useState<SidePanelKind>('pages')
  const [search_results, set_search_results] = useState<DocumentSearchResult[] | null>(null)
  const [sidepanel_width, set_sidepanel_width] = useState(DEFAULT_SIDEPANEL_WIDTH)
  const [resizing, set_resizing] = useState(false)
  const [ai_panel_width, set_ai_panel_width] = useState(DEFAULT_AI_PANEL_WIDTH)
  const [ai_resizing, set_ai_resizing] = useState(false)
  const [viewport_size, set_viewport_size] = useState({ width: 0, height: 0 })
  const [sidebar_visible, set_sidebar_visible] = useState(true)
  const [presentation, set_presentation] = useState(false)
  const presentation_restore_ref = useRef<{ dpi: number; pageView: 'single' | 'two' } | null>(null)
  const [refresh_token, set_refresh_token] = useState(0)
  const [context_menu, set_context_menu] = useState<PageContextInfo | null>(null)
  const [note_editor, set_note_editor] = useState<NoteEditorState | null>(null)
  const [tab_menu, set_tab_menu] = useState<TabMenuState | null>(null)
  const [activity_menu, set_activity_menu] = useState<ActivityBarMenuState | null>(null)
  // Popup for cases like print/save/search where "the document on screen is
  // fine, only this action failed" — different from Viewer's full-screen error
  // (used when the document itself can't be opened).
  const [toast, set_toast] = useState<string | null>(null)
  const [copy_mode, set_copy_mode] = useState(false)
  const [annotations, set_annotations] = useState<AnnotationInfo[]>([])
  const [mark_display, set_mark_display] = useState<MarkDisplay>('icon')
  const [unsaved_prompt, set_unsaved_prompt] = useState<UnsavedPrompt | null>(null)
  const [notes_sort, set_notes_sort] = useState<AnnotationSort>('page')
  const [bookmarks_sort, set_bookmarks_sort] = useState<AnnotationSort>('page')
  const [last_open_dir, set_last_open_dir] = useState<string | null>(null)
  const [activity_items, set_activity_items] = useState<ActivityBarItem[]>(DEFAULT_ACTIVITY_ITEMS)
  const [settings_open, set_settings_open] = useState(false)
  const [merge_open, set_merge_open] = useState(false)
  const [merge_busy, set_merge_busy] = useState(false)
  const [password_request, set_password_request] = useState<PasswordRequest | null>(null)
  const password_chain = useRef<Promise<unknown>>(Promise.resolve())
  const [highlight_mode, set_highlight_mode] = useState(false)
  const [highlight_color, set_highlight_color] = useState<HighlightColor>('yellow')
  // Edit mode (was "텍스트만 강조 표시" — that toggle was repurposed): off by
  // default; when on, existing highlights on the page get a dashed outline,
  // clicking one selects it (bold dashed outline), and Delete removes it.
  // Not persisted — always starts off, unlike Sidebar/AI panel visibility.
  const [edit_mode, set_edit_mode] = useState(false)
  const [text_mode, set_text_mode] = useState(false)
  const [text_boxes, set_text_boxes] = useState<TextBoxInfo[]>([])
  const [text_boxes_token, set_text_boxes_token] = useState(0)
  const [text_edit, set_text_edit] = useState<TextEdit | null>(null)
  const [text_style, set_text_style] = useState<TextStyle>({ sizePt: 14, color: [0, 0, 0] })
  // Erase mode: off by default; shares edit mode's dashed-outline overlay
  // (so there's something to click), but clicking one deletes it directly —
  // no select-then-Delete-key step.
  const [erase_mode, set_erase_mode] = useState(false)
  const [draw_mode, set_draw_mode] = useState(false)
  const [pen_color, set_pen_color] = useState('#000000')
  const [pen_width, set_pen_width] = useState<number>(PEN_WIDTHS[0])
  const [ai_panel_open, set_ai_panel_open] = useState(false)
  const [ai_executor, set_ai_executor] = useState('')
  const [meta_store, set_meta_store] = useState<MetaStore>('embedded')
  const [ai_source, set_ai_source] = useState('')
  const [link_key, set_link_key] = useState(DEFAULT_LINK_KEY)
  const [copy_key, set_copy_key] = useState(DEFAULT_COPY_KEY)
  // The window's close-requested listener fires outside React's render cycle,
  // so it needs a way to read the latest tab state rather than whatever was
  // captured when the listener was first attached.
  const docs_ref = useRef(docs)
  docs_ref.current = docs

  const active = docs.find((d) => d.path === active_path) ?? null

  useEffect(() => { set_recent(load_recent()) }, [])

  function patch_doc(path: string, patch: Partial<OpenDoc>) {
    set_docs((prev) => prev.map((d) => (d.path === path ? { ...d, ...patch } : d)))
  }

  const ctx = {
    recent,
    set_recent,
    docs,
    set_docs,
    active_path,
    set_active_path,
    panel,
    set_panel,
    search_results,
    set_search_results,
    sidepanel_width,
    set_sidepanel_width,
    resizing,
    set_resizing,
    ai_panel_width,
    set_ai_panel_width,
    ai_resizing,
    set_ai_resizing,
    viewport_size,
    set_viewport_size,
    sidebar_visible,
    set_sidebar_visible,
    presentation,
    set_presentation,
    presentation_restore_ref,
    refresh_token,
    set_refresh_token,
    context_menu,
    set_context_menu,
    note_editor,
    set_note_editor,
    tab_menu,
    set_tab_menu,
    activity_menu,
    set_activity_menu,
    toast,
    set_toast,
    annotations,
    set_annotations,
    mark_display,
    set_mark_display,
    unsaved_prompt,
    set_unsaved_prompt,
    notes_sort,
    set_notes_sort,
    bookmarks_sort,
    set_bookmarks_sort,
    last_open_dir,
    set_last_open_dir,
    activity_items,
    set_activity_items,
    settings_open,
    set_settings_open,
    merge_open,
    set_merge_open,
    merge_busy,
    set_merge_busy,
    password_request,
    set_password_request,
    password_chain,
    highlight_mode,
    set_highlight_mode,
    highlight_color,
    set_highlight_color,
    edit_mode,
    set_edit_mode,
    text_mode,
    set_text_mode,
    text_boxes,
    set_text_boxes,
    text_boxes_token,
    set_text_boxes_token,
    text_edit,
    set_text_edit,
    text_style,
    set_text_style,
    erase_mode,
    set_erase_mode,
    draw_mode,
    set_draw_mode,
    pen_color,
    set_pen_color,
    pen_width,
    set_pen_width,
    ai_panel_open,
    set_ai_panel_open,
    ai_executor,
    set_ai_executor,
    meta_store,
    set_meta_store,
    ai_source,
    set_ai_source,
    set_link_key,
    set_copy_key,
    docs_ref,
    active,
    patch_doc,
  } as AppContext

  const activity_actions = make_activity(ctx)
  Object.assign(ctx, activity_actions)
  const { handle_activity_move, handle_activity_reorder, handle_activity_toggle_visible } = activity_actions
  const save_actions = make_save(ctx)
  Object.assign(ctx, save_actions)
  const { handle_copy_image, handle_save_page_pdf, handle_print, handle_save, handle_save_as, handle_save_image_as } = save_actions
  const annotations_actions = use_annotations(ctx)
  Object.assign(ctx, annotations_actions)
  const { handle_add_bookmark, handle_delete_annotation, handle_delete_highlight, handle_draw_selection, handle_erase_click_at, handle_highlight_selection, handle_mark_double_click, open_note_editor, save_note } = annotations_actions
  const view_actions = use_view(ctx)
  Object.assign(ctx, view_actions)
  const { handle_cycle_mark_display, handle_go_to_page, handle_link_click, handle_page_change, handle_rotate, handle_toggle_fit_page, handle_toggle_fit_width, handle_toggle_page_view, handle_zoom } = view_actions
  const presentation_actions = use_presentation(ctx)
  Object.assign(ctx, presentation_actions)
  const { handle_toggle_presentation, update_ai_panel_open, update_sidebar_visible } = presentation_actions
  const documents_actions = use_documents(ctx)
  Object.assign(ctx, documents_actions)
  const { open_path } = documents_actions
  const range = use_range_marks({ active_path, go_to_page: handle_go_to_page, copy_text: handle_copy_text, show_toast: set_toast })
  const merge_actions = make_merge(ctx)
  const { browse_merge_output, run_merge } = merge_actions
  const textbox_actions = use_textbox(ctx)
  Object.assign(ctx, textbox_actions)
  const { handle_text_box_click, handle_text_edit_change, handle_text_edit_delete, handle_text_page_click } = textbox_actions
  const tabs_actions = use_tabs(ctx)
  Object.assign(ctx, tabs_actions)
  const { handle_close_all_tabs, handle_close_doc, handle_detach_doc, handle_move_doc, handle_open } = tabs_actions
  const session_actions = use_session(ctx)
  Object.assign(ctx, session_actions)

  async function handle_copy_text(text: string) {
    if (!text.trim()) { set_toast('No text selected.'); return }
    try {
      await navigator.clipboard.writeText(text)
      set_toast('Copied to clipboard.')
    } catch (e) {
      set_toast(String(e))
    }
  }

  async function handle_search(query: string, opts: SearchOptions, scope: SearchScope) {
    if (!query.trim()) { set_search_results(null); return }
    try {
      const results = await invoke<DocumentSearchResult[]>('search_pdf', {
        scope, path: scope === 'current' ? active_path : undefined,
        query, matchCase: opts.matchCase, wholeWord: opts.wholeWord, useRegex: opts.useRegex,
      })
      set_search_results(results)
      const first = results[0]?.matches[0]
      if (first) handle_go_to_page(results[0].path, first.pageIndex)
    } catch (e) {
      set_toast(String(e))
    }
  }

  return (
    <div className="pdf-app">
      {!presentation && (
      <Toolbar
        pageIndex={active?.pageIndex ?? 0}
        pageCount={active?.meta.pageCount ?? 0}
        dpi={active?.dpi ?? DEFAULT_DPI}
        onGoToPage={(index) => { if (active) handle_go_to_page(active.path, index) }}
        onZoom={handle_zoom}
        fitWidthOn={active?.zoomMode === 'fitWidth'}
        onToggleFitWidth={handle_toggle_fit_width}
        fitPageOn={active?.zoomMode === 'fitPage'}
        onToggleFitPage={handle_toggle_fit_page}
        onRotate={handle_rotate}
        pageView={active?.pageView ?? 'single'}
        onTogglePageView={handle_toggle_page_view}
        onPrint={handle_print}
        onSave={handle_save}
        saveDisabled={!((active?.modified ?? false) || (removes_password(active) && !active?.unlockSaved))}
        onSaveAs={() => void handle_save_as()}
        lockedDoc={active?.locked ?? false}
        keepLock={active?.keepLock ?? true}
        onToggleKeepLock={() => { if (active) patch_doc(active.path, { keepLock: !active.keepLock, unlockSaved: false }) }}
        presentation={presentation}
        onTogglePresentation={handle_toggle_presentation}
        sidebarVisible={sidebar_visible}
        onToggleSidebar={() => update_sidebar_visible(!sidebar_visible)}
        markDisplay={mark_display}
        onCycleMarkDisplay={handle_cycle_mark_display}
        highlightModeOn={highlight_mode}
        onToggleHighlightMode={() => { set_highlight_mode((v) => !v); set_draw_mode(false); set_text_mode(false) }}
        highlightColor={highlight_color}
        onChangeHighlightColor={set_highlight_color}
        editMode={edit_mode}
        onToggleEditMode={() => set_edit_mode((v) => !v)}
        eraseModeOn={erase_mode}
        onToggleEraseMode={() => { set_erase_mode((v) => !v); set_text_mode(false) }}
        drawModeOn={draw_mode}
        onToggleDrawMode={() => { set_draw_mode((v) => !v); set_highlight_mode(false); set_text_mode(false) }}
        textModeOn={text_mode}
        onToggleTextMode={() => { set_text_mode((v) => !v); set_highlight_mode(false); set_draw_mode(false); set_erase_mode(false); set_edit_mode(false) }}
        penColor={pen_color}
        onChangePenColor={set_pen_color}
        penWidth={pen_width}
        onChangePenWidth={set_pen_width}
        aiPanelOpen={ai_panel_open}
        onToggleAiPanel={() => update_ai_panel_open(!ai_panel_open)}
        onOpenSettings={() => set_settings_open(true)}
        mergeDisabled={docs.length < 2}
        onOpenMerge={() => set_merge_open(true)}
        rangeState={range.range_state}
        onToggleRange={range.handle_range_button}
      />
      )}
      <div className="pdf-main-row">
        {!presentation && (
          <ActivityBar
            items={activity_items}
            active={panel}
            onChange={(k) => { set_panel(k); update_sidebar_visible(true) }}
            onOpen={handle_open}
            onContextMenu={(clientX, clientY, targetKind) => set_activity_menu({ clientX, clientY, targetKind })}
            onReorder={handle_activity_reorder}
          />
        )}

        <div className="pdf-sidepanel" style={{ width: sidepanel_width, display: !presentation && sidebar_visible ? undefined : 'none' }} onContextMenu={(e) => e.preventDefault()}>
          <div style={{ display: panel === 'pages' ? 'contents' : 'none' }}>
            <Sidebar outline={active?.outline ?? null} isCustom={active?.outlineIsCustom ?? false} activePage={active?.pageIndex ?? 0}
              onJump={(index) => active && handle_go_to_page(active.path, index)} />
          </div>
          <div style={{ display: panel === 'thumbnails' ? 'contents' : 'none' }}>
            <ThumbnailPanel path={active?.path ?? null} pageCount={active?.meta.pageCount ?? 0}
              pageSize={active?.pageSize ?? null} rotation={active?.rotation ?? 0} activePage={active?.pageIndex ?? 0}
              onJump={(index) => active && handle_go_to_page(active.path, index)} />
          </div>
          <div style={{ display: panel === 'search' ? 'contents' : 'none' }}>
            <SearchPanel hasDoc={docs.length > 0} onSearch={handle_search} results={search_results}
              onJump={handle_go_to_page} getTitle={(path) => {
                const d = docs.find((x) => x.path === path)
                return d ? doc_title(d) : path
              }} />
          </div>
          <div style={{ display: panel === 'notes' ? 'contents' : 'none' }}>
            <AnnotationPanel title="Sticky Notes" kind="note" hasDoc={!!active} annotations={annotations}
              sort={notes_sort}
              onChangeSort={(s) => { set_notes_sort(s); void invoke('set_annotation_sort', { kind: 'note', sort: s }) }}
              onJump={(index) => active && handle_go_to_page(active.path, index)} onDelete={handle_delete_annotation} />
          </div>
          <div style={{ display: panel === 'bookmarks' ? 'contents' : 'none' }}>
            <AnnotationPanel title="Bookmarks" kind="bookmark" hasDoc={!!active} annotations={annotations}
              sort={bookmarks_sort}
              onChangeSort={(s) => { set_bookmarks_sort(s); void invoke('set_annotation_sort', { kind: 'bookmark', sort: s }) }}
              onJump={(index) => active && handle_go_to_page(active.path, index)} onDelete={handle_delete_annotation} />
          </div>
          <div style={{ display: panel === 'timeline' ? 'contents' : 'none' }}>
            <TimelinePanel
              recent={recent}
              openPaths={docs.map((d) => d.path)}
              onOpen={open_path}
              onRemove={(path) => set_recent(remove_recent(path))}
            />
          </div>
          <div
            className={`pdf-sidepanel-resize ${resizing ? 'pdf-sidepanel-resize-active' : ''}`}
            onMouseDown={() => set_resizing(true)}
          />
        </div>

        <div
          className={`pdf-editor-area ${presentation ? 'pdf-editor-area-presentation' : ''}`}
          // In presentation mode, clicking the page goes to the next page —
          // the same convention as a PowerPoint slideshow. (While zoomed in
          // and panning, the Viewer's own drag handling takes it first, so it
          // never reaches here.)
          onClick={presentation && active ? () => handle_go_to_page(active.path, Math.min(active.pageIndex + 1, active.meta.pageCount - 1)) : undefined}
        >
          {!presentation && docs.length > 0 && (
            <TabBar
              tabs={docs.map((d) => ({ path: d.path, title: doc_title(d), modified: d.modified }))}
              activePath={active_path}
              onSelect={set_active_path}
              onClose={handle_close_doc}
              onContextMenu={(path, clientX, clientY) => set_tab_menu({ path, clientX, clientY })}
              onMove={handle_move_doc}
              onDetach={handle_detach_doc}
            />
          )}
          {active ? (
            <Viewer
              key={active.path}
              path={active.path}
              presentation={presentation}
              pageCount={active.meta.pageCount}
              pageSize={active.pageSize}
              dpi={active.dpi}
              onZoom={handle_zoom}
              linkKey={link_key}
              copyKey={copy_key}
              onLinkClick={(link) => void handle_link_click(link)}
              onCopyText={(text) => void handle_copy_text(text)}
              onCopyMode={set_copy_mode}
              rangeMarks={range.range_marks}
              rangeMode={range.range_mode}
              onRangeClick={(page_index, x, y) => void range.handle_range_click(page_index, x, y)}
              rotation={active.rotation}
              pageView={active.pageView}
              pageIndex={active.pageIndex}
              scrollEpoch={active.scrollEpoch}
              refreshToken={refresh_token}
              annotations={annotations}
              markDisplay={mark_display}
              highlightMode={highlight_mode}
              highlightColor={highlight_color}
              editMode={edit_mode}
              eraseMode={erase_mode}
              drawMode={draw_mode}
              textMode={text_mode}
              textBoxes={text_boxes}
              textEdit={text_edit}
              onTextPageClick={handle_text_page_click}
              onTextBoxClick={handle_text_box_click}
              onTextEditChange={handle_text_edit_change}
              onTextEditDelete={handle_text_edit_delete}
              penColor={pen_color}
              penWidth={pen_width}
              onPageChange={(index) => handle_page_change(active.path, index)}
              onViewportSize={set_viewport_size}
              onPageContextMenu={(info) => { set_context_menu(info); set_note_editor(null) }}
              onMarkDoubleClick={handle_mark_double_click}
              onHighlight={(s) => void handle_highlight_selection(s)}
              onDraw={(s) => void handle_draw_selection(s)}
              onDeleteHighlight={(pageIndex, highlightIndex) => void handle_delete_highlight(pageIndex, highlightIndex)}
              onEraseClick={(pageIndex, x, y) => void handle_erase_click_at(pageIndex, x, y)}
              error={active.error}
            />
          ) : null}
          {active && !presentation && <RangeChips marks={range.range_marks} currentPage={active.pageIndex} onJump={range.handle_range_jump} />}
          {!active && (
            <HomeScreen recent={recent} onOpen={handle_open} onOpenRecent={open_path} />
          )}
        </div>

        {!presentation && ai_panel_open && (
          <AiPanel
            path={active?.path ?? null}
            onClose={() => update_ai_panel_open(false)}
            width={ai_panel_width}
            resizing={ai_resizing}
            onResizeStart={() => set_ai_resizing(true)}
            onChanged={() => { if (active) patch_doc(active.path, { modified: true }) }}
            onOutlineSaved={(raw) => {
              if (!active) return
              patch_doc(active.path, { outline: parse_custom_outline(raw), outlineIsCustom: true })
              set_panel('pages')
              update_sidebar_visible(true)
            }}
            onOutlineDeleted={() => {
              if (!active) return
              patch_doc(active.path, { outline: [], outlineIsCustom: false })
              if (panel === 'pages') set_panel('thumbnails')
            }}
          />
        )}
      </div>

      {presentation && active && <PresentationHud pageIndex={active.pageIndex} pageCount={active.meta.pageCount} />}
      {!presentation && active && <StatusBar pageIndex={active.pageIndex} pageCount={active.meta.pageCount} dpi={active.dpi} mode={copy_mode ? 'Text copy mode' : range.range_status} />}

      <StickyNoteLayer
        contextMenu={context_menu}
        onAddNote={open_note_editor}
        onAddBookmark={handle_add_bookmark}
        onSaveImageAs={() => void handle_save_image_as()}
        onSavePagePdf={() => void handle_save_page_pdf()}
        onCopyImage={() => void handle_copy_image()}
        onCloseMenu={() => set_context_menu(null)}
        noteEditor={note_editor}
        onTextChange={(text) => set_note_editor((prev) => (prev ? { ...prev, text } : prev))}
        onSave={() => void save_note()}
        onCancel={() => set_note_editor(null)}
      />

      <Toast message={toast} onDismiss={() => set_toast(null)} />

      <ConfirmUnsavedDialog prompt={unsaved_prompt} onCancel={() => set_unsaved_prompt(null)} />

      <ActivityBarMenu
        menu={activity_menu}
        items={activity_items}
        onMoveUp={(k) => handle_activity_move(k, -1)}
        onMoveDown={(k) => handle_activity_move(k, 1)}
        onToggleVisible={handle_activity_toggle_visible}
        onClose={() => set_activity_menu(null)}
      />

      <PasswordDialog request={password_request} />

      <MergeDialog
        open={merge_open}
        sources={docs.map((d) => ({ path: d.path, pageCount: d.meta.pageCount, modified: d.modified, locked: d.locked }))}
        busy={merge_busy}
        onBrowse={browse_merge_output}
        onMerge={run_merge}
        onClose={() => set_merge_open(false)}
      />

      <SettingsDialog
        open={settings_open}
        aiExecutor={ai_executor}
        aiSource={ai_source}
        onSaveAi={(executor, source) => {
          set_ai_executor(executor)
          set_ai_source(source)
          void invoke('set_ai_executor', { executor })
          void invoke('set_ai_source', { source })
        }}
        linkKey={link_key}
        copyKey={copy_key}
        onChangeKeys={(next_link, next_copy) => {
          set_link_key(next_link)
          set_copy_key(next_copy)
          void invoke('set_action_keys', { linkKey: next_link, copyKey: next_copy })
        }}
        metaStore={meta_store}
        onChangeMetaStore={(store) => {
          set_meta_store(store)
          void invoke('set_meta_store', { store }).then(() => set_refresh_token((t) => t + 1))
        }}
        onClose={() => set_settings_open(false)}
      />

      <TabContextMenu
        menu={tab_menu}
        onClose={() => { if (tab_menu) handle_close_doc(tab_menu.path); set_tab_menu(null) }}
        onCloseAllTabs={() => { handle_close_all_tabs(); set_tab_menu(null) }}
        onSave={() => {
          if (tab_menu) {
            const path = tab_menu.path
            invoke('save_pdf', { path, dest: null, removePassword: removes_password(docs.find((d) => d.path === path)) }).then(() => patch_doc(path, { modified: false, unlockSaved: removes_password(docs.find((d) => d.path === path)) })).catch((e) => set_toast(String(e)))
          }
          set_tab_menu(null)
        }}
        onCopyPath={() => { if (tab_menu) void navigator.clipboard.writeText(dirname(tab_menu.path)); set_tab_menu(null) }}
        onCopyFullPath={() => { if (tab_menu) void navigator.clipboard.writeText(tab_menu.path); set_tab_menu(null) }}
        onCloseMenu={() => set_tab_menu(null)}
      />
    </div>
  )
}
