import { useState } from 'react'
import { Search } from 'lucide-react'
import type { SearchMatch } from '../types'

interface SearchPanelProps {
  onSearch: (query: string) => void
  results: SearchMatch[] | null
  onJump: (pageIndex: number) => void
}

export function SearchPanel({ onSearch, results, onJump }: SearchPanelProps) {
  const [query, set_query] = useState('')

  return (
    <div className="pdf-searchpanel">
      <div className="pdf-searchpanel-input">
        <Search size={14} />
        <input
          placeholder="문서 내 검색..."
          value={query}
          onChange={(e) => set_query(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') onSearch(query) }}
          autoFocus
        />
      </div>
      <div className="pdf-searchpanel-results">
        {results === null && <div className="pdf-searchpanel-hint">Enter로 검색</div>}
        {results?.length === 0 && <div className="pdf-searchpanel-hint">검색 결과 없음</div>}
        {results?.map((m) => (
          <div key={m.pageIndex} className="pdf-searchpanel-item" onClick={() => onJump(m.pageIndex)}>
            {m.pageIndex + 1}페이지
          </div>
        ))}
      </div>
    </div>
  )
}
