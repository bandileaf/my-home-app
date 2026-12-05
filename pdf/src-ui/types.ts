export interface Metadata {
  title: string | null
  author: string | null
  pageCount: number
}

export interface PageSize {
  width: number
  height: number
}

export interface SearchOptions {
  matchCase: boolean
  wholeWord: boolean
  useRegex: boolean
}

export type SearchScope = 'current' | 'all'

export interface LineMatch {
  snippet: string
  highlightStart: number
  highlightEnd: number
}

export interface SearchMatch {
  pageIndex: number
  matches: LineMatch[]
}

export interface DocumentSearchResult {
  path: string
  matches: SearchMatch[]
}

export interface OutlineNode {
  title: string
  pageIndex: number | null
  children: OutlineNode[]
}

export interface RecentFile {
  path: string
  name: string
  openedAt: number
}

export interface AnnotationInfo {
  pageIndex: number
  annotationIndex: number
  kind: 'bookmark' | 'note'
  text: string
  // The icon's own square bounds (left/bottom corner), in that page's own
  // (rotation-independent) PDF point coordinates.
  xPt: number
  yPt: number
  // Unix seconds the annotation was created at — null for one some other tool
  // made without a /CreationDate.
  createdAt: number | null
}

// How mark/note markers show up on the page: 'expanded' draws the icon plus
// its text right there, 'icon' draws just the icon (hover for the text), and
// 'hidden' draws neither.
export type MarkDisplay = 'expanded' | 'icon' | 'hidden'

// The zoom a newly opened document starts at.
export type DefaultZoomMode = 'fitWidth' | 'fitPage' | 'original'

// The Sticky Notes/Bookmarks panels' own sort order.
export type AnnotationSort = 'page' | 'time'

export interface ActivityBarItem {
  kind: string
  visible: boolean
}
