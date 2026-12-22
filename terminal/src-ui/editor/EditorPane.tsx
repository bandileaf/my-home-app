import { useEffect, useMemo, useRef, useState } from 'react'
import { AlignLeft, Check, ChevronsDownUp, ChevronsUpDown, Minimize2, PanelTop, PanelTopClose, RefreshCw, Save } from 'lucide-react'
import {
  Compartment, Decoration, EditorState, EditorView, bracketMatching, defaultKeymap, drawSelection, foldAll, foldGutter, foldKeymap, highlightActiveLine,
  highlightActiveLineGutter, highlightSelectionMatches, highlightSpecialChars, history, historyKeymap, indentOnInput, indentUnit, indentWithTab,
  json, keymap, lineNumbers, unfoldAll,
} from 'codemirror'
import type { Appearance, BusyStyle, BusyTone } from '../settings'
import { bracket_fold, fold_to_level, jsonc_comments, tidy_text, type Indent } from './editor_tools'
import { run_json_job, type Job } from './json_job'
import type { JobReply } from './json_worker'
import { BusyIndicator } from '../components/BusyIndicator'
import { editor_theme, editor_vars } from './ed_theme'
import { confirm_box } from '../confirm'
import { FindBox, build_pattern, default_find_options, type FindOptions } from '../components/FindBox'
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
  json_theme?: string // 색 테마 이름 (settings.ts 의 json_themes)
  tab_spaces: number    // 탭 글자를 바꿀 공백 수. 0 이면 바꾸지 않는다 (열 때·저장할 때 문서를 다듬는다)
  trim_end: boolean     // 파일 끝의 공백·빈 줄을 지운다
  pin_start: boolean    // 도구 줄 고정의 시작값 (설정). 핀 버튼으로 바꾼 값은 이 탭 안에서만 쓴다 (고정하지 않으면 위쪽에 마우스를 올릴 때만 나타난다)
  busy_style: BusyStyle // 작업 중 아이콘 (설정의 busyStyle, busyTone)
  busy_tone: BusyTone
  on_busy: (busy: boolean) => void
  on_saver: (save: (() => Promise<boolean>) | null) => void // 닫을 때 앱이 부르는 저장 함수를 등록한다
  on_dirty: (dirty: boolean) => void
  on_save: (text: string) => Promise<boolean>  // 취소(표현할 수 없는 글자 등)하면 false
  on_encoding: (encoding: string) => void
  on_eol: (eol: 'crlf' | 'lf') => void
  on_reopen: (encoding: string) => void
  on_reload: () => void
  on_keep: () => void
}


export function EditorPane({ path, text, rev, eol, bom, encoding, large, missing, external, focused, searchRequest, appearance, json_theme, pin_start, tab_spaces, trim_end, busy_style, busy_tone, on_busy, on_saver, on_dirty, on_save, on_encoding, on_eol, on_reopen, on_reload, on_keep }: Props) {
  // 찾기 옵션(대소문자·단어·정규식)은 이 탭 안의 상태다. 다른 탭·다른 창과 공유하거나 저장하지 않는다
  const [findOptions, setFindOptions] = useState<FindOptions>(default_find_options)
  // 도구 줄 고정은 이 탭 안의 상태다. 설정(pinToolbar)은 시작값이고, 설정이 바뀌면 그 값으로 다시 맞춘다 (핀 버튼은 설정을 건드리지 않는다)
  const [pinned, setPinned] = useState(pin_start)
  useEffect(() => { setPinned(pin_start) }, [pin_start])
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const dirtyRef = useRef(false)
  // 들여쓰기: 설정(tabToSpaces·tabWidth)이 시작값이고, 상태줄에서 바꾸면 이 탭의 Beautify·Tab 키·저장할 때의 탭 변환이 모두 따른다
  const [indent, setIndent] = useState<Indent>(tab_spaces > 0 ? String(tab_spaces) : 'tab')
  // 설정에서 칸 수(또는 탭 변환 여부)가 바뀌면 상태줄 값도 그에 맞춘다
  const settingIndent = tab_spaces > 0 ? String(tab_spaces) : 'tab'
  useEffect(() => { setIndent(settingIndent) }, [settingIndent])
  const tidyOpts = useRef({ tab_spaces, trim_end })
  tidyOpts.current = { tab_spaces: indent === 'tab' ? 0 : Number(indent), trim_end }
  const indentComp = useMemo(() => new Compartment(), [])
  const tidy = (src: string) => tidy_text(src, tidyOpts.current.tab_spaces, tidyOpts.current.trim_end)
  const handlers = useRef({ on_dirty, on_save })
  handlers.current = { on_dirty, on_save }
  const plain = large // 큰 파일은 문법 분석을 쓰지 않는다
  const [dirty, setDirty] = useState(false)
  const [cursor, setCursor] = useState({ line: 1, col: 1 })
  const [problem, setProblem] = useState('')
  const [notice, setNotice] = useState('')
  const checkJob = useRef<Job<JobReply> | null>(null)
  // 문법 검사는 워커에서 한다. 새 검사가 시작되면 이전 검사는 멈춘다
  const check_later = (doc_text: string) => {
    checkJob.current?.cancel()
    const job = run_json_job({ op: 'check', text: doc_text })
    checkJob.current = job
    job.done.then(r => { if (checkJob.current === job && r.ok) setProblem(r.text ?? '') }, () => {})
  }
  const [working, setWorking] = useState(false) // Beautify·Minify 계산 중: 덮개를 띄우고 회전 아이콘을 보인다
  const [shape, setShape] = useState<'beautify' | 'minify' | null>(null) // 마지막으로 적용한 모양. 처음(또는 파일을 다시 읽은 뒤)에는 선택 없음
  const [docVersion, setDocVersion] = useState(0)
  const [revealed, setRevealed] = useState(false)
  const [typing, setTyping] = useState(false)
  const hideTimer = useRef(0)
  const paneRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [query, setQuery] = useState('')
  const queryRef = useRef('')
  queryRef.current = query
  const [found, setFound] = useState<{ from: number; to: number }[]>([])
  const [current, setCurrent] = useState(0)
  const lastFind = useRef('')
  const findComp = useMemo(() => new Compartment(), [])
  const vars = useMemo(() => editor_vars(appearance, json_theme), [appearance, json_theme])

  const set_dirty = (value: boolean) => {
    if (dirtyRef.current === value) return
    dirtyRef.current = value
    setDirty(value)
    handlers.current.on_dirty(value)
  }
  const save = async (): Promise<boolean> => {
    const view = viewRef.current
    if (!view) return false
    try {
      const current = view.state.doc.toString()
      const tidied = tidy(current)
      if (tidied !== current) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: tidied } })
      if (await handlers.current.on_save(tidied)) {
        set_dirty(false)
        setNotice('')
        return true
      }
    } catch (e) {
      setNotice(`저장하지 못했습니다: ${e}`)
    }
    return false
  }
  const saveRef = useRef(save)
  saveRef.current = save
  useEffect(() => { on_saver(() => saveRef.current()); return () => on_saver(null) }, [])  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let timer = 0
    const view = new EditorView({
      parent: hostRef.current!,
      state: EditorState.create({
        doc: tidy(text),
        extensions: [
          editor_theme,
          lineNumbers(), highlightActiveLine(), highlightActiveLineGutter(), highlightSpecialChars(), drawSelection(),
          history(), findComp.of([]), indentComp.of(indentUnit.of(indent === 'tab' ? '\t' : ' '.repeat(Number(indent)))),
          ...(plain ? [] : [foldGutter(), bracketMatching(), indentOnInput(), highlightSelectionMatches(), json(), jsonc_comments, bracket_fold]),
          keymap.of([
            { key: 'Mod-s', preventDefault: true, run: () => { void saveRef.current(); return true } },
            ...(plain ? [] : foldKeymap), ...historyKeymap, ...defaultKeymap, indentWithTab,
          ]),
          EditorView.updateListener.of(u => {
            if (u.docChanged) {
              set_dirty(true)
              setDocVersion(v => v + 1)
              if (!plain) {
                window.clearTimeout(timer)
                timer = window.setTimeout(() => check_later(u.state.doc.toString()), 300)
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
    if (tidy(text) !== text) set_dirty(true) // 열면서 바뀐 내용은 저장하지 않은 변경으로 표시한다
    const show_bar = hide_scroll_bar(view.scrollDOM)
    if (!plain) check_later(text)
    return () => { checkJob.current?.cancel(); window.clearTimeout(timer); show_bar(); view.destroy(); viewRef.current = null }
  }, [])  // eslint-disable-line react-hooks/exhaustive-deps

  // 밖에서 바뀐 파일을 다시 읽었을 때: 편집 내용을 디스크 내용으로 바꾼다
  const lastRev = useRef(rev)
  useEffect(() => {
    if (lastRev.current === rev) return
    lastRev.current = rev
    const view = viewRef.current
    if (!view) return
    const next = tidy(text)
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } })
    set_dirty(next !== text)
    setShape(null)
    if (!plain) check_later(text)
  }, [rev])  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { viewRef.current?.dispatch({ effects: indentComp.reconfigure(indentUnit.of(indent === 'tab' ? '\t' : ' '.repeat(Number(indent)))) }) }, [indent])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (focused) viewRef.current?.focus() }, [focused])
  // 고정하지 않았을 때: 마우스가 편집기 맨 위에 오면 도구 줄이 나타나고, 벗어나면 잠시 뒤 숨는다 (마크다운과 같은 방식)
  const cancel_hide = () => { window.clearTimeout(hideTimer.current); hideTimer.current = 0 }
  const schedule_hide = (ms: number) => {
    if (hideTimer.current) return
    hideTimer.current = window.setTimeout(() => {
      hideTimer.current = 0
      setRevealed(false)
      if (queryRef.current === '') inputRef.current?.blur()
    }, ms)
  }
  const on_pane_move = (e: React.MouseEvent) => {
    if (pinned) return
    const top = paneRef.current!.getBoundingClientRect().top
    if (e.clientY - top <= (revealed ? 46 : 24)) { cancel_hide(); setRevealed(true) } else schedule_hide(500)
  }
  useEffect(() => () => window.clearTimeout(hideTimer.current), [])

  // Ctrl+F: 이 탭이 포커스일 때만 찾기 칸으로 이동한다
  const lastSearch = useRef(searchRequest)
  useEffect(() => {
    if (lastSearch.current === searchRequest) return
    lastSearch.current = searchRequest
    if (!focused) return
    cancel_hide()
    setRevealed(true)
    requestAnimationFrame(() => inputRef.current?.select())
  }, [searchRequest])  // eslint-disable-line react-hooks/exhaustive-deps

  // 일치하는 곳 찾기. 문서가 바뀌면 다시 찾고, 검색어나 옵션이 바뀌면 첫 일치로 이동한다
  const pattern = useMemo(() => build_pattern(query, findOptions), [query, findOptions])
  const invalid = query !== '' && pattern === null
  const scroll_to = (at: number) => viewRef.current?.dispatch({ effects: EditorView.scrollIntoView(at, { y: 'center' }) })
  useEffect(() => {
    const view = viewRef.current
    if (!pattern || !view) { setFound([]); setCurrent(0); lastFind.current = ''; return }
    const list: { from: number; to: number }[] = []
    const re = new RegExp(pattern.source, pattern.flags)
    const doc = view.state.doc.toString()
    for (let m = re.exec(doc); m && list.length < 20000; m = re.exec(doc)) {
      if (m[0] === '') { re.lastIndex++; continue }
      list.push({ from: m.index, to: m.index + m[0].length })
    }
    const key = pattern.flags + '/' + pattern.source
    const changed = lastFind.current !== key
    lastFind.current = key
    setFound(list)
    setCurrent(c => changed ? 0 : Math.min(c, Math.max(list.length - 1, 0)))
    if (changed && list[0]) scroll_to(list[0].from)
  }, [pattern, docVersion])  // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const marks = found.map((r, i) => Decoration.mark({ class: i === current ? 'cm-find cm-find-active' : 'cm-find' }).range(r.from, r.to))
    view.dispatch({ effects: findComp.reconfigure(EditorView.decorations.of(Decoration.set(marks))) })
  }, [found, current])  // eslint-disable-line react-hooks/exhaustive-deps
  const go = (step: number) => {
    if (found.length === 0) return
    const next = (current + step + found.length) % found.length
    setCurrent(next)
    scroll_to(found[next].from)
  }
  const count_text = !query ? '' : invalid ? '?/?' : found.length === 0 ? '0/0' : `${current + 1}/${found.length}`

  const replace_all = (next: string) => {
    const view = viewRef.current
    if (view) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } })
  }
  // 파일을 끌어다 놓았을 때 CodeMirror 가 그 내용을 글자로 끼워 넣지 못하게 한다 (창이 받아서 새 탭으로 연다)
  const stop_file_drop = (e: React.DragEvent) => { if (e.dataTransfer.types.includes('Files')) e.stopPropagation() }
  const with_view = (fn: (view: EditorView) => void) => () => { const v = viewRef.current; if (v) { fn(v); v.focus() } }
  // Beautify·Minify 는 워커에서 계산한다. 그동안 화면은 멈추지 않고(창 이동, 탭 전환 가능) 작업 중 아이콘이 돈다.
  // 계산하는 동안 편집기는 덮개로 막고, 그래도 문서가 바뀌었으면 결과를 적용하지 않는다
  const run_working = async (job: (view: EditorView) => Promise<void>) => {
    const view = viewRef.current
    if (!view || working) return
    setWorking(true)
    on_busy(true)
    ;(document.activeElement as HTMLElement | null)?.blur?.()
    try { await job(view) } catch (e) {
      setNotice(`처리하지 못했습니다: ${e instanceof Error ? e.message : e}`)
    } finally { setWorking(false); on_busy(false) }
  }
  const apply_result = (view: EditorView, before: unknown, reply: JobReply, next: 'beautify' | 'minify') => {
    if (!reply.ok) { setNotice(reply.error); return }
    if (view.state.doc !== before) { setNotice('작업하는 동안 내용이 바뀌어 적용하지 않았습니다'); return }
    replace_all(reply.text ?? '')
    setShape(next)
    setNotice('')
  }
  const run_format = () => void run_working(async view => {
    const before = view.state.doc
    apply_result(view, before, await run_json_job({ op: 'format', text: before.toString(), indent }).done, 'beautify')
  })
  const run_minify = () => void run_working(async view => {
    const before = view.state.doc
    const text = before.toString()
    const check = await run_json_job({ op: 'comment', text }).done
    if (check.ok && check.flag && !await confirm_box('한 줄로 줄이면 주석이 사라집니다.')) return
    apply_result(view, before, await run_json_job({ op: 'minify', text }).done, 'minify')
  })

  return (
    <div className="ed-pane" style={vars} ref={paneRef} onMouseMove={on_pane_move} onMouseLeave={() => { if (!pinned) schedule_hide(300) }}>
      <div className={'md-toolbar ed-toolbar' + (!pinned ? ' floating' : '') + (!pinned && (revealed || typing) ? ' shown' : '')} onMouseEnter={cancel_hide}>
        <button className={'md-pin' + (pinned ? ' on' : '')} title={pinned ? 'Unpin toolbar' : 'Pin toolbar'} aria-pressed={pinned} onClick={() => setPinned(p => !p)}>
          {pinned ? <PanelTop size={18} /> : <PanelTopClose size={18} />}
        </button>
        <button className={dirty ? 'on' : ''} title="Save (Ctrl+S)" disabled={!dirty} onClick={() => void save()}><Save size={18} /></button>
        <span className="md-spacer" />
        <button title="Fold all" disabled={plain} onClick={with_view(v => { foldAll(v) })}><ChevronsDownUp size={18} /></button>
        <button title="Unfold all" disabled={plain} onClick={with_view(v => { unfoldAll(v) })}><ChevronsUpDown size={18} /></button>
        {[1, 2, 3].map(n => (
          <button key={n} className="ed-level" title={`Fold from level ${n}`} disabled={plain} onClick={with_view(v => fold_to_level(v, n))}>{n}</button>
        ))}
        <span className="md-sep" />
        {/* 토글 하나: 아이콘은 지금 모양을 보이고(처음엔 꺼진 Beautify), 누르면 다른 모양으로 바꾼다 */}
        <button className={shape ? 'on' : ''} aria-pressed={shape !== null}
          title={shape === 'beautify' ? 'Beautified — click to Minify (removes comments)' : shape === 'minify' ? 'Minified — click to Beautify' : 'Beautify (keeps comments)'}
          onClick={shape === 'beautify' ? run_minify : run_format}>
          {shape === 'minify' ? <Minimize2 size={18} /> : <AlignLeft size={18} />}
        </button>
        <span className="md-sep" />
        <FindBox value={query} options={findOptions} count_text={count_text} invalid={invalid} input_ref={inputRef}
          on_change={setQuery} on_options={setFindOptions}
          on_next={() => go(1)} on_prev={() => go(-1)}
          on_escape={() => { setQuery(''); inputRef.current?.blur(); viewRef.current?.focus() }}
          on_focus={() => setTyping(true)} on_blur={() => setTyping(false)} />
      </div>
      {working && <div className="ed-working"><BusyIndicator style={busy_style} tone={busy_tone} /><span>작업 중…</span></div>}
      {missing && <div className="md-missing">{missing}</div>}
      {external !== null && (
        <div className="md-missing ed-conflict">
          File changed on disk. Your unsaved edits are kept.
          <button title="Reload from disk" onClick={on_reload}><RefreshCw size={14} /></button>
          <button title="Keep my version" onClick={on_keep}><Check size={14} /></button>
        </div>
      )}
      {notice && <div className="md-missing">{notice}</div>}
      <div className="ed-host" ref={hostRef} onDropCapture={stop_file_drop} onDragOverCapture={stop_file_drop} />
      {/* VS Code 상태줄처럼: 왼쪽에 문제·알림, 오른쪽에 줄/칸 · 들여쓰기 · 인코딩 · 줄 끝 · 언어 */}
      <div className="ed-status">
        {problem && <span className="ed-problem">{problem}</span>}
        {plain && <span title="Over 50 MB: syntax and folding are off">Large file</span>}
        <span className="md-spacer" />
        <span title="Cursor">Ln {cursor.line}, Col {cursor.col}</span>
        {(
          <StatusMenu title="Indentation (Beautify, Tab key, tabs on save)" label={indent === 'tab' ? 'Tab' : `Spaces: ${indent}`} current={indent}
            groups={[{ items: ['2', '4', '8'].map(n => ({ value: n, label: `Spaces: ${n}` })).concat([{ value: 'tab', label: 'Tab' }]) }]}
            on_pick={v => setIndent(v as Indent)} />
        )}
        <StatusMenu title="Encoding" label={encoding_label(encoding) + (bom && encoding.startsWith('utf') ? ' with BOM' : '')} current={`save:${encoding}`}
          groups={[
            { title: 'Save with Encoding', items: encodings.map(x => ({ value: `save:${x.value}`, label: x.label })) },
            { title: 'Reopen with Encoding', items: encodings.filter(x => x.value !== 'ascii').map(x => ({ value: `reopen:${x.value}`, label: x.label })) },
          ]}
          on_pick={async v => {
            const [kind, value] = v.split(':')
            if (kind === 'save') { on_encoding(value); set_dirty(true) }
            else if (!dirty || await confirm_box('저장하지 않은 변경이 사라집니다. 다시 열까요?', '다시 열기')) on_reopen(value)
          }} />
        <button title="End of line sequence" onClick={() => { on_eol(eol === 'crlf' ? 'lf' : 'crlf'); set_dirty(true) }}>{eol.toUpperCase()}</button>
        <span title="Language">{/\.(jsonl|ndjson)$/i.test(path) ? 'JSON Lines' : /\.jsonc$/i.test(path) ? 'JSON with Comments' : 'JSON'}</span>
      </div>
    </div>
  )
}
