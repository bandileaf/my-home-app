import type { OutlineNode, PageSize } from './types'
import type { OpenDoc } from './App.types'

// Turns the AI panel's Outline editor's raw text ("<level>\t<page>\t<title>"
// per line, 1-based level and page — see OUTLINE_PROMPT in lib.rs, the same
// format the AI is asked to produce and the user hand-edits) into the tree
// shape Sidebar.tsx already knows how to render, so documents with no real
// PDF outline can still get one without Sidebar needing to know this is a
// stand-in. Malformed/blank lines are skipped rather than thrown on, since
// this can come from free-form AI output or hand-editing.
export function parse_custom_outline(raw: string): OutlineNode[] {
  const root: OutlineNode[] = []
  const stack: { level: number; node: OutlineNode }[] = []
  for (const line of raw.split('\n')) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const parts = trimmed.split('\t')
    if (parts.length < 3) continue
    const level = Math.max(1, parseInt(parts[0], 10) || 1)
    const page = parseInt(parts[1], 10)
    const pageIndex = Number.isFinite(page) && page > 0 ? page - 1 : null
    const title = parts.slice(2).join('\t').trim()
    if (!title) continue
    const node: OutlineNode = { title, pageIndex, children: [] }
    while (stack.length > 0 && stack[stack.length - 1].level >= level) stack.pop()
    if (stack.length === 0) root.push(node)
    else stack[stack.length - 1].node.children.push(node)
    stack.push({ level, node })
  }
  return root
}

export function removes_password(doc: OpenDoc | null | undefined): boolean {
  return !!doc && doc.locked && !doc.keepLock
}

// The tab label is always the actual file name — a PDF's embedded
// metadata Title can be stale or simply wrong (e.g. copied from an
// unrelated template) and has nothing to do with which file is actually
// open, which is what the tab needs to communicate unambiguously.
export function doc_title(doc: OpenDoc): string {
  return doc.path.split(/[\\/]/).pop() ?? 'Family PDF'
}

export function dirname(path: string): string {
  const idx = Math.max(path.lastIndexOf('\\'), path.lastIndexOf('/'))
  return idx >= 0 ? path.slice(0, idx) : path
}

// Inverts the dpi so the page fits the usable area left after subtracting
// .pdf-viewer's padding (24 top, 24 left/right, 0 bottom). Fit Width/Fit Page/
// the default zoom on first opening a document all share these two functions.
export function compute_fit_width_dpi(pageSize: PageSize, rotation: number, viewport_width: number): number {
  const swapped = rotation === 90 || rotation === 270
  const width_pt = swapped ? pageSize.height : pageSize.width
  const usable_w = viewport_width - 48
  return Math.max(40, Math.min(400, Math.floor((usable_w / width_pt) * 72)))
}

export function compute_fit_page_dpi(pageSize: PageSize, rotation: number, viewport: { width: number; height: number }): number {
  const swapped = rotation === 90 || rotation === 270
  const width_pt = swapped ? pageSize.height : pageSize.width
  const height_pt = swapped ? pageSize.width : pageSize.height
  const dpi_w = ((viewport.width - 48) / width_pt) * 72
  const dpi_h = ((viewport.height - 24) / height_pt) * 72
  return Math.max(40, Math.min(400, Math.floor(Math.min(dpi_w, dpi_h))))
}
