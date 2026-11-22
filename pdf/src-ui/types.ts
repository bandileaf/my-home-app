export interface Metadata {
  title: string | null
  author: string | null
  pageCount: number
}

export interface SearchMatch {
  pageIndex: number
  snippet: string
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
