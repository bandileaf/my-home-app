import { invoke } from '@tauri-apps/api/core'
import type { SidePanelKind } from './components/ActivityBar'
import type { ActivityBarItem } from './types'
import type { AppContext } from './App.types'

export function make_activity(ctx: AppContext) {
  const { activity_items, panel, set_activity_items, set_panel } = ctx

  function persist_activity_items(items: ActivityBarItem[]) {
    set_activity_items(items)
    void invoke('set_activity_bar', { items })
    // If that just hid the currently open panel, fall back to the first one
    // still visible rather than leaving the sidebar on a panel with no icon.
    const still_visible = items.some((it) => it.visible && it.kind === panel)
    if (!still_visible) {
      const fallback = items.find((it) => it.visible)
      if (fallback) set_panel(fallback.kind as SidePanelKind)
    }
  }

  function handle_activity_move(kind: SidePanelKind, dir: -1 | 1) {
    const index = activity_items.findIndex((it) => it.kind === kind)
    const swap_with = index + dir
    if (index < 0 || swap_with < 0 || swap_with >= activity_items.length) return
    const next = [...activity_items]
    ;[next[index], next[swap_with]] = [next[swap_with], next[index]]
    persist_activity_items(next)
  }

  function handle_activity_reorder(dragged_kind: SidePanelKind, target_kind: SidePanelKind) {
    const dragged_index = activity_items.findIndex((it) => it.kind === dragged_kind)
    const target_index = activity_items.findIndex((it) => it.kind === target_kind)
    if (dragged_index < 0 || target_index < 0) return
    const next = [...activity_items]
    const [moved] = next.splice(dragged_index, 1)
    next.splice(next.findIndex((it) => it.kind === target_kind), 0, moved)
    persist_activity_items(next)
  }

  function handle_activity_toggle_visible(kind: SidePanelKind) {
    persist_activity_items(activity_items.map((it) => (it.kind === kind ? { ...it, visible: !it.visible } : it)))
  }

  return { handle_activity_move, handle_activity_reorder, handle_activity_toggle_visible }
}
