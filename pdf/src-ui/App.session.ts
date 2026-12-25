import { useEffect } from 'react'
import { invoke } from '@tauri-apps/api/core'
import type { MetaStore } from './components/SettingsDialog'
import type { ActivityBarItem, AnnotationSort, MarkDisplay } from './types'
import type { AppContext } from './App.types'

export function use_session(ctx: AppContext) {
  const { active_path, docs, open_path, set_active_path, set_activity_items, set_ai_executor, set_ai_panel_open, set_ai_source, set_copy_key, set_link_key, set_bookmarks_sort, set_last_open_dir, set_mark_display, set_meta_store, set_notes_sort, set_sidebar_visible } = ctx

  // Pulls the tabs that were open in the last session (session.toml) once on
  // startup, opens them all in order, and restores whichever one was active
  // (open_path makes each file active as it opens, so we need to override
  // that once more at the end).
  useEffect(() => {
    invoke<{
      openFiles: string[]; launchFiles: string[]; activeFile: string | null; markDisplay: MarkDisplay
      notesSort: AnnotationSort; bookmarksSort: AnnotationSort
      lastOpenDir: string | null; activityBar: ActivityBarItem[]; aiExecutor: string; aiSource: string
      sidebarVisible: boolean; aiPanelOpen: boolean; metaStore: MetaStore; linkKey: string; copyKey: string
    }>('take_startup_state').then(async ({
      openFiles, launchFiles, activeFile, markDisplay, notesSort, bookmarksSort, lastOpenDir, activityBar, aiExecutor, aiSource,
      sidebarVisible, aiPanelOpen, metaStore, linkKey, copyKey,
    }) => {
      set_mark_display(markDisplay)
      set_notes_sort(notesSort)
      set_bookmarks_sort(bookmarksSort)
      set_last_open_dir(lastOpenDir)
      if (activityBar.length > 0) set_activity_items(activityBar)
      set_ai_executor(aiExecutor)
      set_ai_source(aiSource)
      set_sidebar_visible(sidebarVisible)
      set_ai_panel_open(aiPanelOpen)
      set_meta_store(metaStore)
      set_link_key(linkKey)
      set_copy_key(copyKey)
      for (const path of openFiles) await open_path(path)
      if (launchFiles.length > 0) {
        for (const path of launchFiles) await open_path(path)
      } else if (activeFile) {
        set_active_path(activeFile)
      }
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Tells the backend whenever tab state (open file order + active tab)
  // changes, so that copy gets written into session.toml on close.
  useEffect(() => {
    void invoke('set_session_tabs', { openFiles: docs.map((d) => d.path), activeFile: active_path })
  }, [docs, active_path])

  return {}
}
