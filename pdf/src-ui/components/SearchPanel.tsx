import { useEffect, useState } from 'react'
import { ChevronDown, ChevronRight, CaseSensitive, WholeWord, Regex, FileText, Files, X, RefreshCw, Trash2, FoldVertical } from 'lucide-react'
import type { DocumentSearchResult, SearchOptions, SearchScope } from '../types'

interface SearchPanelProps {
  hasDoc: boolean
  onSearch: (query: string, opts: SearchOptions, scope: SearchScope) => void
  results: DocumentSearchResult[] | null
  onJump: (path: string, pageIndex: number) => void
  getTitle: (path: string) => string
}

// Same case-sensitivity/whole-word/regex toggle icons (Aa/ab/.*) as VS Code's
// SEARCH panel, plus a "current document only" / "all open documents" scope
// toggle since several PDF tabs can be open at once. "Replace" and
// "include/exclude files" have no equivalent concept in a PDF viewer, so they're left out.
export function SearchPanel({ hasDoc, onSearch, results, onJump, getTitle }: SearchPanelProps) {
  const [query, set_query] = useState('')
  const [match_case, set_match_case] = useState(false)
  const [whole_word, set_whole_word] = useState(false)
  const [use_regex, set_use_regex] = useState(false)
  const [scope, set_scope] = useState<SearchScope>('current')
  const [collapsed_pages, set_collapsed_pages] = useState<Set<string>>(new Set())
  const [collapsed_docs, set_collapsed_docs] = useState<Set<string>>(new Set())
  const [active_key, set_active_key] = useState<string | null>(null)

  // A fresh search makes App auto-jump to the first result (via onSearch), so
  // mark that first result active ahead of time. After that, whichever item
  // the user clicks becomes active.
  useEffect(() => {
    const first_doc = results?.[0]
    const first_match = first_doc?.matches[0]
    set_active_key(first_doc && first_match ? `${first_doc.path}#${first_match.pageIndex}#0` : null)
  }, [results])

  // Live search — typing just "a" shows that result right away, and typing on
  // to "ab" narrows it down. Searches 200ms after typing stops; an empty
  // query clears immediately with no wait. Option toggles/scope changes also
  // go through this same effect, so they don't call onSearch directly. onSearch
  // is a new function App creates on every render, so it's deliberately left
  // out of the deps — otherwise an unrelated re-render would re-trigger a search.
  useEffect(() => {
    if (!hasDoc) return
    const opts: SearchOptions = { matchCase: match_case, wholeWord: whole_word, useRegex: use_regex }
    if (!query.trim()) { onSearch('', opts, scope); return }
    const id = setTimeout(() => onSearch(query, opts, scope), 200)
    return () => clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, match_case, whole_word, use_regex, scope, hasDoc])

  function toggle_option(which: keyof SearchOptions) {
    if (which === 'matchCase') set_match_case((v) => !v)
    if (which === 'wholeWord') set_whole_word((v) => !v)
    if (which === 'useRegex') set_use_regex((v) => !v)
  }

  function change_scope(next_scope: SearchScope) {
    set_scope(next_scope)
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
    if (query.trim()) onSearch(query, { matchCase: match_case, wholeWord: whole_word, useRegex: use_regex }, scope)
  }

  function clear_search() {
    set_query('')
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
        {hasDoc && results === null && <div className="pdf-searchpanel-hint">Type to search</div>}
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
                {!is_collapsed && pg.matches.map((m, i) => {
                  const match_key = `${doc_result.path}#${pg.pageIndex}#${i}`
                  return (
                    <div
                      key={i}
                      className={`pdf-searchpanel-item ${scope === 'all' ? 'pdf-searchpanel-nested-item' : ''} ${match_key === active_key ? 'pdf-searchpanel-item-active' : ''}`}
                      onClick={() => { onJump(doc_result.path, pg.pageIndex); set_active_key(match_key) }}
                    >
                      {m.snippet.slice(0, m.highlightStart)}
                      <mark>{m.snippet.slice(m.highlightStart, m.highlightEnd)}</mark>
                      {m.snippet.slice(m.highlightEnd)}
                    </div>
                  )
                })}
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
