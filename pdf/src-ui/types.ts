export interface Metadata {
  title: string | null
  author: string | null
  pageCount: number
}

export interface SearchOptions {
  matchCase: boolean
  wholeWord: boolean
  useRegex: boolean
}

export interface LineMatch {
  snippet: string
  highlightStart: number
  highlightEnd: number
}

export interface SearchMatch {
  pageIndex: number
  matches: LineMatch[]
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
