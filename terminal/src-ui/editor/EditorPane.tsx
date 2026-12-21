import { useEffect, useMemo, useRef, useState } from 'react'
import { AlignLeft, ArrowDownAZ, ArrowUpZA, ChevronsDownUp, ChevronsUpDown, ListX, Save } from 'lucide-react'
import {
  EditorState, EditorView, bracketMatching, defaultKeymap, drawSelection, foldAll, foldGutter, foldKeymap, highlightActiveLine,
  highlightActiveLineGutter, highlightSelectionMatches, highlightSpecialChars, history, historyKeymap, indentOnInput, indentWithTab,
  json, keymap, lineNumbers, openSearchPanel, search, searchKeymap, unfoldAll,
} from 'codemirror'
import type { Appearance } from '../settings'
import { change_lines, check_json, fold_to_level, format_json, has_comment, indent_fold, jsonc_comments, sort_json_keys, type Indent } from './editor_tools'
import { editor_theme, editor_vars } from './ed_theme'
import { encodings } from './save_flow'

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

const is_json_path = (path: string) => /\.jsonc?$/i.test(path)

export function EditorPane({ path, text, rev, eol, bom, encoding, large, missing, external, focused, searchRequest, appearance, on_dirty, on_save, on_encoding, on_eol, on_reopen, on_reload, on_keep }: Props) {
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const dirtyRef = useRef(false)
  const handlers = useRef({ on_dirty, on_save })
  handlers.current = { on_dirty, on_save }
  const is_json = is_json_path(path)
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
          ...(plain ? [] : [foldGutter(), bracketMatching(), indentOnInput(), highlightSelectionMatches(), ...(is_json ? [json(), jsonc_comments] : [indent_fold])]),
          keymap.of([
            { key: 'Mod-s', preventDefault: true, run: () => { void saveRef.current(); return true } },
            ...searchKeymap, ...(plain ? [] : foldKeymap), ...historyKeymap, ...defaultKeymap, indentWithTab,
          ]),
          EditorView.updateListener.of(u => {
            if (u.docChanged) {
              set_dirty(true)
              if (is_json && !plain) {
                window.clearTimeout(timer)
                timer = window.setTimeout(() => setProblem(check_json(u.state.doc.toString())), 300)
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
    if (is_json && !plain) setProblem(check_json(text))
    return () => { window.clearTimeout(timer); view.destroy(); viewRef.current = null }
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
    if (is_json && !plain) setProblem(check_json(text))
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
    replace_all(format_json(view.state.doc.toString(), indent))
    setNotice('')
  }
  const run_sort_keys = () => {
    const view = viewRef.current
    if (!view || !ok_to_run()) return
    const current = view.state.doc.toString()
    try {
      if (has_comment(current) && !window.confirm('키를 정렬하면 주석이 사라집니다. 계속할까요?')) return
      replace_all(sort_json_keys(current, indent))
      setNotice('')
    } catch (e) {
      setNotice(`정렬하지 못했습니다: ${e instanceof Error ? e.message : e}`)
    }
  }

  return (
    <div className="ed-pane" style={vars}>
      <div className="md-toolbar ed-toolbar">
        <button title="저장 (Ctrl+S)" disabled={!dirty} onClick={() => void save()}><Save size={15} />저장</button>
        <span className="md-sep" />
        <button title="모두 접기" disabled={plain} onClick={with_view(v => { foldAll(v) })}><ChevronsDownUp size={15} />접기</button>
        <button title="모두 펴기" disabled={plain} onClick={with_view(v => { unfoldAll(v) })}><ChevronsUpDown size={15} />펴기</button>
        <select title="이 단계부터 안쪽을 접습니다" disabled={plain} value="" onChange={e => { const v = viewRef.current; if (v && e.target.value) { fold_to_level(v, Number(e.target.value)); v.focus() } }}>
          <option value="">단계 접기…</option>
          {[1, 2, 3, 4].map(n => <option key={n} value={n}>{n}단계부터 접기</option>)}
        </select>
        <span className="md-sep" />
        {is_json ? (
          <>
            <button title="들여쓰기를 맞춥니다 (주석은 그대로)" onClick={run_format}><AlignLeft size={15} />정리</button>
            <button title="모든 객체의 키를 이름순으로 정렬합니다" onClick={run_sort_keys}><ArrowDownAZ size={15} />키 정렬</button>
            <select title="들여쓰기" value={indent} onChange={e => setIndent(e.target.value as Indent)}>
              <option value="2">2칸</option><option value="4">4칸</option><option value="tab">탭</option>
            </select>
          </>
        ) : (
          <>
            <button title="선택한 줄(없으면 전체)을 가나다순으로" onClick={with_view(v => change_lines(v, 'asc'))}><ArrowDownAZ size={15} />줄 정렬</button>
            <button title="선택한 줄(없으면 전체)을 거꾸로" onClick={with_view(v => change_lines(v, 'desc'))}><ArrowUpZA size={15} />역순</button>
            <button title="선택한 줄(없으면 전체)에서 같은 줄을 지웁니다" onClick={with_view(v => change_lines(v, 'unique'))}><ListX size={15} />중복 제거</button>
          </>
        )}
      </div>
      {missing && <div className="md-missing">{missing}</div>}
      {external !== null && (
        <div className="md-missing ed-conflict">
          파일이 밖에서 바뀌었습니다. 저장하지 않은 변경이 있어 그대로 두었습니다.
          <button onClick={on_reload}>디스크 내용으로 다시 읽기</button>
          <button onClick={on_keep}>내 내용 유지</button>
        </div>
      )}
      {notice && <div className="md-missing">{notice}</div>}
      <div className="ed-host" ref={hostRef} />
      <div className="ed-status">
        <span>{is_json ? 'JSON' : '텍스트'}</span>
        <select title="저장할 인코딩" value={encoding} onChange={e => { on_encoding(e.target.value); set_dirty(true) }}>
          {encodings.map(x => <option key={x.value} value={x.value}>{x.label}{x.value === encoding && bom && x.value.startsWith('utf') ? ' BOM' : ''}</option>)}
        </select>
        <select title="선택한 인코딩으로 파일을 다시 읽습니다" value="" onChange={e => {
          if (!e.target.value) return
          if (!dirty || window.confirm('저장하지 않은 변경이 사라집니다. 다시 열까요?')) on_reopen(e.target.value)
        }}>
          <option value="">다시 열기…</option>
          {encodings.filter(x => x.value !== 'ascii').map(x => <option key={x.value} value={x.value}>{x.label}</option>)}
        </select>
        <button title="저장할 줄 끝을 바꿉니다 (Linux 는 LF)" onClick={() => { on_eol(eol === 'crlf' ? 'lf' : 'crlf'); set_dirty(true) }}>{eol.toUpperCase()}</button>
        {plain && <span title="5MB 를 넘는 파일은 문법 분석·접기를 끄고 일반 텍스트로 엽니다">큰 파일: 문법 분석 끔</span>}
        {problem && <span className="ed-problem">{problem}</span>}
        <span className="md-spacer">줄 {cursor.line}, 칸 {cursor.col}</span>
      </div>
    </div>
  )
}
