import { useEffect, useMemo, useRef, useState } from 'react'
import { AlignLeft, ArrowDownAZ, ArrowUpZA, Check, ChevronsDownUp, ChevronsUpDown, Minimize2, RefreshCw, Save } from 'lucide-react'
import {
  EditorState, EditorView, bracketMatching, defaultKeymap, drawSelection, foldAll, foldGutter, foldKeymap, highlightActiveLine,
  highlightActiveLineGutter, highlightSelectionMatches, highlightSpecialChars, history, historyKeymap, indentOnInput, indentWithTab,
  json, keymap, lineNumbers, openSearchPanel, search, searchKeymap, unfoldAll,
} from 'codemirror'
import type { Appearance } from '../settings'
import { change_lines, check_json, fold_to_level, format_json, has_comment, indent_fold, jsonc_comments, minify_json, sort_json_keys, type Indent } from './editor_tools'
import { editor_theme, editor_vars } from './ed_theme'
import { encodings, encoding_label } from './save_flow'
import { StatusMenu } from './StatusMenu'
import { hide_scroll_bar } from './scroll_bar'

type Props = {
  path: string
  text: string          // 디스크에 있는 내용(마지막으로 읽거나 저장한 것)
  rev: number           // 값이 바뀌면 편집 중인 내용을 text 로 바꿔 끼운다 (밖에서 바뀐 파일을 다시 읽을 때)
  eol: 'crlf' | 'lf'
  bom: boolean
  encoding: string        // 저장할 인코딩 (열 때 판별한 값, 상태줄에서 바꿀 수 있다)
  large: boolean         // 큰 파일: 문법 분석·접기를 끄고 일반 텍스트로 연다
  missing: string
  external: string | null // 저장하지 않은 변경이 있는데 파일이 밖에서 바뀌었을 때, 디스크의 새 내용
  focused: boolean
  searchRequest: number
  appearance: Appearance
  on_dirty: (dirty: boolean) => void
  on_save: (text: string) => Promise<boolean>  // 취소(표현할 수 없는 글자 등)하면 false
  on_encoding: (encoding: string) => void
  on_eol: (eol: 'crlf' | 'lf') => void
  on_reopen: (encoding: string) => void
  on_reload: () => void
  on_keep: () => void
}

const is_json_path = (path: string) => /\.(jsonc?|jsonl|ndjson)$/i.test(path)
// .jsonl/.ndjson: JSON 값이 여러 개 이어진 파일. 정리·줄이기·키 정렬·검사를 레코드마다 한다
const is_lines_path = (path: string) => /\.(jsonl|ndjson)$/i.test(path)

export function EditorPane({ path, text, rev, eol, bom, encoding, large, missing, external, focused, searchRequest, appearance, on_dirty, on_save, on_encoding, on_eol, on_reopen, on_reload, on_keep }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const dirtyRef = useRef(false)
  const handlers = useRef({ on_dirty, on_save })
  handlers.current = { on_dirty, on_save }
  const is_json = is_json_path(path)
  const lines = is_lines_path(path)
  const plain = large // 큰 파일은 문법 분석을 쓰지 않는다
  const [dirty, setDirty] = useState(false)
  const [indent, setIndent] = useState<Indent>('2')
  const [cursor, setCursor] = useState({ line: 1, col: 1 })
  const [problem, setProblem] = useState('')
  const [notice, setNotice] = useState('')
  const vars = useMemo(() => editor_vars(appearance), [appearance])

  const set_dirty = (value: boolean) => {
    if (dirtyRef.current === value) return
    dirtyRef.current = value
    setDirty(value)
    handlers.current.on_dirty(value)
  }
  const save = async () => {
    const view = viewRef.current
    if (!view) return
    try {
      if (await handlers.current.on_save(view.state.doc.toString())) {
        set_dirty(false)
        setNotice('')
      }
    } catch (e) {
      setNotice(`저장하지 못했습니다: ${e}`)
    }
  }
  const saveRef = useRef(save)
  saveRef.current = save

  useEffect(() => {
    let timer = 0
    const view = new EditorView({
      parent: hostRef.current!,
      state: EditorState.create({
        doc: text,
        extensions: [
          editor_theme,
          lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(), highlightSpecialChars(), drawSelection(),
          history(), search({ top: false }),
          ...(plain ? [] : [foldGutter(), bracketMatching(), indentOnInput(), highlightSelectionMatches(), ...(lines ? [json(), jsonc_comments, indent_fold] : is_json ? [json(), jsonc_comments] : [indent_fold])]),
          keymap.of([
            { key: 'Mod-s', preventDefault: true, run: () => { void saveRef.current(); return true } },
            ...searchKeymap, ...(plain ? [] : foldKeymap), ...historyKeymap, ...defaultKeymap, indentWithTab,
          ]),
          EditorView.updateListener.of(u => {
            if (u.docChanged) {
              set_dirty(true)
              if (is_json && !plain) {
                window.clearTimeout(timer)
                timer = window.setTimeout(() => setProblem(check_json(u.state.doc.toString(), lines)), 300)
              }
            }
            if (u.selectionSet || u.docChanged) {
              const head = u.state.selection.main.head
              const line = u.state.doc.lineAt(head)
              setCursor({ line: line.number, col: head - line.from + 1 })
            }
          }),
        ],
      }),
    })
    viewRef.current = view
    const show_bar = hide_scroll_bar(view.scrollDOM)
    if (is_json && !plain) setProblem(check_json(text, lines))
    return () => { window.clearTimeout(timer); show_bar(); view.destroy(); viewRef.current = null }
  }, [])  // eslint-disable-line react-hooks/exhaustive-deps

  // 밖에서 바뀐 파일을 다시 읽었을 때: 편집 내용을 디스크 내용으로 바꾼다
  const lastRev = useRef(rev)
  useEffect(() => {
    if (lastRev.current === rev) return
    lastRev.current = rev
    const view = viewRef.current
    if (!view) return
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text } })
    set_dirty(false)
    if (is_json && !plain) setProblem(check_json(text, lines))
  }, [rev])  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { if (focused) viewRef.current?.focus() }, [focused])
  const lastSearch = useRef(searchRequest)
  useEffect(() => {
    if (lastSearch.current === searchRequest) return
    lastSearch.current = searchRequest
    if (focused && viewRef.current) openSearchPanel(viewRef.current)
  }, [searchRequest])  // eslint-disable-line react-hooks/exhaustive-deps

  const replace_all = (next: string) => {
    const view = viewRef.current
    if (view) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } })
  }
  const with_view = (fn: (view: EditorView) => void) => () => { const v = viewRef.current; if (v) { fn(v); v.focus() } }
  const ok_to_run = () => !plain || window.confirm('큰 파일이라 시간이 걸리고 그동안 화면이 멈춥니다. 계속할까요?')
  const run_format = () => {
    const view = viewRef.current
    if (!view || !ok_to_run()) return
    replace_all(format_json(view.state.doc.toString(), indent, lines))
    setNotice('')
  }
  const run_minify = () => {
    const view = viewRef.current
    if (!view || !ok_to_run()) return
    const current = view.state.doc.toString()
    try {
      if (has_comment(current) && !window.confirm('한 줄로 줄이면 주석이 사라집니다. 계속할까요?')) return
      replace_all(minify_json(current, lines))
      setNotice('')
    } catch (e) {
      setNotice(`줄이지 못했습니다: ${e instanceof Error ? e.message : e}`)
    }
  }
  const run_sort_keys = () => {
    const view = viewRef.current
    if (!view || !ok_to_run()) return
    const current = view.state.doc.toString()
    try {
      if (has_comment(current) && !window.confirm('키를 정렬하면 주석이 사라집니다. 계속할까요?')) return
      replace_all(sort_json_keys(current, indent, lines))
      setNotice('')
    } catch (e) {
      setNotice(`정렬하지 못했습니다: ${e instanceof Error ? e.message : e}`)
    }
  }

  return (
    <div className="ed-pane" style={vars}>
      <div className="md-toolbar ed-toolbar">
        <button className={dirty ? 'on' : ''} title="Save (Ctrl+S)" disabled={!dirty} onClick={() => void save()}><Save size={18} /></button>
        <span className="md-sep" />
        <button title="Fold all" disabled={plain} onClick={with_view(v => { foldAll(v) })}><ChevronsDownUp size={18} /></button>
        <button title="Unfold all" disabled={plain} onClick={with_view(v => { unfoldAll(v) })}><ChevronsUpDown size={18} /></button>
        {[1, 2, 3].map(n => (
          <button key={n} className="ed-level" title={`Fold from level ${n}`} disabled={plain} onClick={with_view(v => fold_to_level(v, n))}>{n}</button>
        ))}
        <span className="md-sep" />
        {is_json ? (
          <>
            <button title="Beautify (keeps comments)" onClick={run_format}><AlignLeft size={18} /></button>
            <button title="Minify (removes comments)" onClick={run_minify}><Minimize2 size={18} /></button>
            <button title="Sort keys" onClick={run_sort_keys}><ArrowDownAZ size={18} /></button>
          </>
        ) : (
          <>
            <button title="Sort lines (selection or all)" onClick={with_view(v => change_lines(v, 'asc'))}><ArrowDownAZ size={18} /></button>
            <button title="Sort lines descending" onClick={with_view(v => change_lines(v, 'desc'))}><ArrowUpZA size={18} /></button>
          </>
        )}
      </div>
      {missing && <div className="md-missing">{missing}</div>}
      {external !== null && (
        <div className="md-missing ed-conflict">
          File changed on disk. Your unsaved edits are kept.
          <button title="Reload from disk" onClick={on_reload}><RefreshCw size={14} /></button>
          <button title="Keep my version" onClick={on_keep}><Check size={14} /></button>
        </div>
      )}
      {notice && <div className="md-missing">{notice}</div>}
      <div className="ed-host" ref={hostRef} />
      {/* VS Code 상태줄처럼: 왼쪽에 문제·알림, 오른쪽에 줄/칸 · 들여쓰기 · 인코딩 · 줄 끝 · 언어 */}
      <div className="ed-status">
        {problem && <span className="ed-problem">{problem}</span>}
        {plain && <span title="Over 50 MB: syntax and folding are off">Large file</span>}
        <span className="md-spacer" />
        <span title="Cursor">Ln {cursor.line}, Col {cursor.col}</span>
        {is_json && (
          <StatusMenu title="Indentation used by Beautify and Sort keys" label={indent === 'tab' ? 'Tab' : `Spaces: ${indent}`} current={indent}
            groups={[{ items: [{ value: '2', label: 'Spaces: 2' }, { value: '4', label: 'Spaces: 4' }, { value: 'tab', label: 'Tab' }] }]}
            on_pick={v => setIndent(v as Indent)} />
        )}
        <StatusMenu title="Encoding" label={encoding_label(encoding) + (bom && encoding.startsWith('utf') ? ' with BOM' : '')} current={`save:${encoding}`}
          groups={[
            { title: 'Save with Encoding', items: encodings.map(x => ({ value: `save:${x.value}`, label: x.label })) },
            { title: 'Reopen with Encoding', items: encodings.filter(x => x.value !== 'ascii').map(x => ({ value: `reopen:${x.value}`, label: x.label })) },
          ]}
          on_pick={v => {
            const [kind, value] = v.split(':')
            if (kind === 'save') { on_encoding(value); set_dirty(true) }
            else if (!dirty || window.confirm('저장하지 않은 변경이 사라집니다. 다시 열까요?')) on_reopen(value)
          }} />
        <button title="End of line sequence" onClick={() => { on_eol(eol === 'crlf' ? 'lf' : 'crlf'); set_dirty(true) }}>{eol.toUpperCase()}</button>
        <span title="Language">{lines ? 'JSON Lines' : is_json ? (/\.jsonc$/i.test(path) ? 'JSON with Comments' : 'JSON') : 'Plain Text'}</span>
      </div>
    </div>
  )
}
