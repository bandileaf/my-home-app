import { useState } from 'react'
import { ChevronDown, ChevronRight, CaseSensitive, WholeWord, Regex, FileText, Files, X, RefreshCw, Trash2, FoldVertical } from 'lucide-react'
import type { DocumentSearchResult, SearchOptions, SearchScope } from '../types'

interface SearchPanelProps {
  hasDoc: boolean
  onSearch: (query: string, opts: SearchOptions, scope: SearchScope) => void
  results: DocumentSearchResult[] | null
  onJump: (path: string, pageIndex: number) => void
  getTitle: (path: string) => string
}

// VS Code SEARCH 패널과 동일한 아이콘(Aa/ab/.*)의 대소문자·단어·정규식 토글에
// 더해, 여러 PDF 탭을 동시에 열 수 있다는 점 때문에 "현재 문서만" / "열려 있는
// 전체 문서" 범위 토글을 추가로 둔다. "바꾸기"나 "파일 포함/제외"는 PDF 뷰어에는
// 대응되는 개념이 없어 넣지 않았다.
export function SearchPanel({ hasDoc, onSearch, results, onJump, getTitle }: SearchPanelProps) {
  const [query, set_query] = useState('')
  const [match_case, set_match_case] = useState(false)
  const [whole_word, set_whole_word] = useState(false)
  const [use_regex, set_use_regex] = useState(false)
  const [scope, set_scope] = useState<SearchScope>('current')
  const [collapsed_pages, set_collapsed_pages] = useState<Set<string>>(new Set())
  const [collapsed_docs, set_collapsed_docs] = useState<Set<string>>(new Set())

  function run_search(opts: SearchOptions, next_scope: SearchScope) {
    onSearch(query, opts, next_scope)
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
    if (query.trim()) run_search(next, scope)
  }

  function change_scope(next_scope: SearchScope) {
    set_scope(next_scope)
    if (query.trim()) run_search({ matchCase: match_case, wholeWord: whole_word, useRegex: use_regex }, next_scope)
  }

  function toggle_page(key: string) {
    set_collapsed_pages((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      return next
    })
  }

  function toggle_doc(path: string) {
    set_collapsed_docs((prev) => {
      const next = new Set(prev)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })
  }

  function refresh_search() {
    if (query.trim()) run_search({ matchCase: match_case, wholeWord: whole_word, useRegex: use_regex }, scope)
  }

  function clear_search() {
    set_query('')
    onSearch('', { matchCase: match_case, wholeWord: whole_word, useRegex: use_regex }, scope)
  }

  function collapse_all() {
    if (!results) return
    const pages = new Set<string>()
    const docs = new Set<string>()
    for (const d of results) {
      docs.add(d.path)
      for (const pg of d.matches) pages.add(`${d.path}#${pg.pageIndex}`)
    }
    set_collapsed_pages(pages)
    set_collapsed_docs(docs)
  }

  const total_matches = results?.reduce((sum, d) => sum + d.matches.reduce((s, m) => s + m.matches.length, 0), 0) ?? 0
  const total_pages = results?.reduce((sum, d) => sum + d.matches.length, 0) ?? 0

  return (
    <div className="pdf-panel">
      <div className="pdf-panel-header">
        <span>Search</span>
        <div className="pdf-searchpanel-header-actions">
          <button className="pdf-searchpanel-toggle" title="Refresh" disabled={!hasDoc || !query.trim()} onClick={refresh_search}>
            <RefreshCw size={13} />
          </button>
          <button className="pdf-searchpanel-toggle" title="Clear Search Results" disabled={!query && !results} onClick={clear_search}>
            <Trash2 size={13} />
          </button>
          <button className="pdf-searchpanel-toggle" title="Collapse All" disabled={!results || results.length === 0} onClick={collapse_all}>
            <FoldVertical size={13} />
          </button>
        </div>
      </div>

      <div className="pdf-searchpanel-scope">
        <button
          className={`pdf-searchpanel-toggle ${scope === 'current' ? 'active' : ''}`}
          title="Current Document" disabled={!hasDoc} onClick={() => change_scope('current')}
        >
          <FileText size={14} />
        </button>
        <button
          className={`pdf-searchpanel-toggle ${scope === 'all' ? 'active' : ''}`}
          title="All Open Documents" disabled={!hasDoc} onClick={() => change_scope('all')}
        >
          <Files size={14} />
        </button>
      </div>

      <div className="pdf-searchpanel-input">
        <input
          placeholder={hasDoc ? 'Search in document...' : 'Open a document first'}
          value={query}
          disabled={!hasDoc}
          onChange={(e) => set_query(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') run_search({ matchCase: match_case, wholeWord: whole_word, useRegex: use_regex }, scope) }}
        />
        {query && (
          <button className="pdf-searchpanel-toggle" title="Clear" onClick={clear_search}>
            <X size={14} />
          </button>
        )}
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
            {total_matches} result{total_matches === 1 ? '' : 's'} in {total_pages} page{total_pages === 1 ? '' : 's'}
            {scope === 'all' ? ` across ${results.length} file${results.length === 1 ? '' : 's'}` : ''}
          </div>
        )}
        {results?.map((doc_result) => {
          const doc_collapsed = scope === 'all' && collapsed_docs.has(doc_result.path)

          const page_groups = !doc_collapsed && doc_result.matches.map((pg) => {
            const key = `${doc_result.path}#${pg.pageIndex}`
            const is_collapsed = collapsed_pages.has(key)
            return (
              <div key={key} className="pdf-searchpanel-group">
                <div
                  className={`pdf-searchpanel-group-header ${scope === 'all' ? 'pdf-searchpanel-nested' : ''}`}
                  onClick={() => toggle_page(key)}
                >
                  {is_collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                  <FileText size={14} />
                  <span className="pdf-searchpanel-group-title">Page {pg.pageIndex + 1}</span>
                  <span className="pdf-searchpanel-count">{pg.matches.length}</span>
                </div>
                {!is_collapsed && pg.matches.map((m, i) => (
                  <div
                    key={i}
                    className={`pdf-searchpanel-item ${scope === 'all' ? 'pdf-searchpanel-nested-item' : ''}`}
                    onClick={() => onJump(doc_result.path, pg.pageIndex)}
                  >
                    {m.snippet.slice(0, m.highlightStart)}
                    <mark>{m.snippet.slice(m.highlightStart, m.highlightEnd)}</mark>
                    {m.snippet.slice(m.highlightEnd)}
                  </div>
                ))}
              </div>
            )
          })

          if (scope !== 'all') return <div key={doc_result.path}>{page_groups}</div>

          const doc_total = doc_result.matches.reduce((s, pg) => s + pg.matches.length, 0)
          return (
            <div key={doc_result.path}>
              <div className="pdf-searchpanel-group-header pdf-searchpanel-doc-header" onClick={() => toggle_doc(doc_result.path)}>
                {doc_collapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
                <Files size={14} />
                <span className="pdf-searchpanel-group-title">{getTitle(doc_result.path)}</span>
                <span className="pdf-searchpanel-count">{doc_total}</span>
              </div>
              {page_groups}
            </div>
          )
        })}
      </div>
    </div>
  )
}
