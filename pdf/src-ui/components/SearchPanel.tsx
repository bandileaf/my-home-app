import { useState } from 'react'
import { ChevronDown, ChevronRight, CaseSensitive, WholeWord, Regex, FileText } from 'lucide-react'
import type { SearchMatch, SearchOptions } from '../types'

interface SearchPanelProps {
  hasDoc: boolean
  onSearch: (query: string, opts: SearchOptions) => void
  results: SearchMatch[] | null
  onJump: (pageIndex: number) => void
}

// VS Code SEARCH 패널과 동일한 아이콘(Aa/ab/.*)의 대소문자·단어·정규식 토글 —
// 토글을 누르면 그 자리에서 바로 다시 검색한다. "파일 포함/제외"나 "바꾸기"는
// PDF 한 문서만 열려 있는 뷰어에는 대응되는 개념이 없어 넣지 않았다.
export function SearchPanel({ hasDoc, onSearch, results, onJump }: SearchPanelProps) {
  const [query, set_query] = useState('')
  const [match_case, set_match_case] = useState(false)
  const [whole_word, set_whole_word] = useState(false)
  const [use_regex, set_use_regex] = useState(false)
  const [collapsed, set_collapsed] = useState<Set<number>>(new Set())

  function run_search(opts: SearchOptions) {
    onSearch(query, opts)
  }

  function toggle_option(which: keyof SearchOptions) {
    const next = {
      matchCase: which === 'matchCase' ? !match_case : match_case,
      wholeWord: which === 'wholeWord' ? !whole_word : whole_word,
      useRegex: which === 'useRegex' ? !use_regex : use_regex,
    }
    set_match_case(next.matchCase)
    set_whole_word(next.wholeWord)
    set_use_regex(next.useRegex)
    if (query.trim()) run_search(next)
  }

  function toggle_collapsed(page_index: number) {
    set_collapsed((prev) => {
      const next = new Set(prev)
      if (next.has(page_index)) next.delete(page_index)
      else next.add(page_index)
      return next
    })
  }

  const total_matches = results?.reduce((sum, r) => sum + r.matches.length, 0) ?? 0

  return (
    <div className="pdf-panel">
      <div className="pdf-panel-header">Search</div>
      <div className="pdf-searchpanel-input">
        <input
          placeholder={hasDoc ? 'Search in document...' : 'Open a document first'}
          value={query}
          disabled={!hasDoc}
          onChange={(e) => set_query(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') run_search({ matchCase: match_case, wholeWord: whole_word, useRegex: use_regex }) }}
        />
        <div className="pdf-searchpanel-toggles">
          <button
            className={`pdf-searchpanel-toggle ${match_case ? 'active' : ''}`}
            title="Match Case" disabled={!hasDoc} onClick={() => toggle_option('matchCase')}
          >
            <CaseSensitive size={16} />
          </button>
          <button
            className={`pdf-searchpanel-toggle ${whole_word ? 'active' : ''}`}
            title="Match Whole Word" disabled={!hasDoc} onClick={() => toggle_option('wholeWord')}
          >
            <WholeWord size={16} />
          </button>
          <button
            className={`pdf-searchpanel-toggle ${use_regex ? 'active' : ''}`}
            title="Use Regular Expression" disabled={!hasDoc} onClick={() => toggle_option('useRegex')}
          >
            <Regex size={16} />
          </button>
        </div>
      </div>

      <div
        className="pdf-searchpanel-results"
        onMouseEnter={(e) => e.currentTarget.classList.add('scroll-hover')}
        onMouseLeave={(e) => e.currentTarget.classList.remove('scroll-hover')}
      >
        {hasDoc && results === null && <div className="pdf-searchpanel-hint">Press Enter to search</div>}
        {hasDoc && results?.length === 0 && <div className="pdf-searchpanel-hint">No results found</div>}
        {results && results.length > 0 && (
          <div className="pdf-searchpanel-summary">
            {total_matches} result{total_matches === 1 ? '' : 's'} in {results.length} page{results.length === 1 ? '' : 's'}
          </div>
        )}
        {results?.map((r) => {
          const is_collapsed = collapsed.has(r.pageIndex)
          return (
            <div key={r.pageIndex} className="pdf-searchpanel-group">
              <div className="pdf-searchpanel-group-header" onClick={() => toggle_collapsed(r.pageIndex)}>
                {is_collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                <FileText size={14} />
                <span className="pdf-searchpanel-group-title">Page {r.pageIndex + 1}</span>
                <span className="pdf-searchpanel-count">{r.matches.length}</span>
              </div>
              {!is_collapsed && r.matches.map((m, i) => (
                <div key={i} className="pdf-searchpanel-item" onClick={() => onJump(r.pageIndex)}>
                  {m.snippet.slice(0, m.highlightStart)}
                  <mark>{m.snippet.slice(m.highlightStart, m.highlightEnd)}</mark>
                  {m.snippet.slice(m.highlightEnd)}
                </div>
              ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}
