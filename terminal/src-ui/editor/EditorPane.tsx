import { useEffect, useMemo, useRef, useState } from 'react'
import { use_floating_toolbar } from '../components/use_floating_toolbar'
import { AlignLeft, Check, ChevronsDownUp, ChevronsUpDown, Minimize2, PanelTop, PanelTopClose, RefreshCw, Save } from 'lucide-react'
import {
  Compartment, Decoration, EditorState, EditorView, bracketMatching, defaultKeymap, drawSelection, foldAll, foldGutter, foldKeymap, highlightActiveLine,
  highlightActiveLineGutter, highlightSelectionMatches, highlightSpecialChars, history, historyKeymap, indentOnInput, indentUnit, indentWithTab,
  json, keymap, lineNumbers, unfoldAll,
} from 'codemirror'
import type { TextAppearance, BusyStyle, BusyTone } from '../settings'
import { bracket_fold, fold_to_level, jsonc_comments, tidy_text, type Indent } from './editor_tools'
import { run_json_job, type Job } from './json_job'
import type { JobReply } from './json_worker'
import { BusyIndicator } from '../components/BusyIndicator'
import { editor_theme, editor_vars } from './ed_theme'
import { confirm_box } from '../confirm'
import { FindBox, build_pattern, count_label, default_find_options, pattern_key, type FindOptions } from '../components/FindBox'
import { encodings, encoding_label } from './save_flow'
import { StatusMenu } from './StatusMenu'
import { hide_scroll_bar } from './scroll_bar'

type Props = {
  path: string
  text: string
  rev: number
  eol: 'crlf' | 'lf'
  bom: boolean
  encoding: string
  large: boolean
  missing: string
  external: string | null
  goto?: { line: number; column?: number; seq: number }
  focused: boolean
  searchRequest: number
  appearance: TextAppearance
  json_theme?: string
  tab_spaces: number
  trim_end: boolean
  pin_start: boolean
  busy_style: BusyStyle
  busy_tone: BusyTone
  on_busy: (busy: boolean) => void
  on_saver: (save: (() => Promise<boolean>) | null) => void
  on_dirty: (dirty: boolean) => void
  on_save: (text: string) => Promise<boolean>
  on_encoding: (encoding: string) => void
  on_eol: (eol: 'crlf' | 'lf') => void
  on_reopen: (encoding: string) => void
  on_reload: () => void
  on_keep: () => void
}

export function EditorPane({ path, text, rev, eol, bom, encoding, large, missing, external, goto, focused, searchRequest, appearance, json_theme, pin_start, tab_spaces, trim_end, busy_style, busy_tone, on_busy, on_saver, on_dirty, on_save, on_encoding, on_eol, on_reopen, on_reload, on_keep }: Props) {
  const [findOptions, setFindOptions] = useState<FindOptions>(default_find_options)
  const hostRef = useRef<HTMLDivElement>(null)
  const viewRef = useRef<EditorView | null>(null)
  const dirtyRef = useRef(false)
  const [indent, setIndent] = useState<Indent>(tab_spaces > 0 ? String(tab_spaces) : 'tab')
  const settingIndent = tab_spaces > 0 ? String(tab_spaces) : 'tab'
  useEffect(() => { setIndent(settingIndent) }, [settingIndent])
  const tidyOpts = useRef({ tab_spaces, trim_end })
  tidyOpts.current = { tab_spaces: indent === 'tab' ? 0 : Number(indent), trim_end }
  const indentComp = useMemo(() => new Compartment(), [])
  const tidy = (src: string) => tidy_text(src, tidyOpts.current.tab_spaces, tidyOpts.current.trim_end)
  const handlers = useRef({ on_dirty, on_save })
  handlers.current = { on_dirty, on_save }
  const plain = large
  const [dirty, setDirty] = useState(false)
  const [cursor, setCursor] = useState({ line: 1, col: 1 })
  const [problem, setProblem] = useState('')
  const [notice, setNotice] = useState('')
  const checkJob = useRef<Job<JobReply> | null>(null)
  const check_later = (doc_text: string) => {
    checkJob.current?.cancel()
    const job = run_json_job({ op: 'check', text: doc_text })
    checkJob.current = job
    job.done.then(r => { if (checkJob.current === job && r.ok) setProblem(r.text ?? '') }, () => {})
  }
  const [working, setWorking] = useState(false)
  const [shape, setShape] = useState<'beautify' | 'minify' | null>(null)
  const [docVersion, setDocVersion] = useState(0)
  const [query, setQuery] = useState('')
  const { pinned, toggle_pin, revealed, typing, setTyping, paneRef, inputRef, cancel_hide, on_pane_move, on_pane_leave } = use_floating_toolbar(pin_start, query, searchRequest, focused)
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
  useEffect(() => { on_saver(() => saveRef.current()); return () => on_saver(null) }, [])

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
    if (tidy(text) !== text) set_dirty(true)
    const show_bar = hide_scroll_bar(view.scrollDOM)
    if (!plain) check_later(text)
    return () => { checkJob.current?.cancel(); window.clearTimeout(timer); show_bar(); view.destroy(); viewRef.current = null }
  }, [])

  useEffect(() => {
    const view = viewRef.current
    if (!view || !goto) return
    const doc = view.state.doc
    const line = doc.line(Math.min(Math.max(goto.line, 1), doc.lines))
    const head = line.from + Math.min(Math.max((goto.column ?? 1) - 1, 0), line.to - line.from)
    view.dispatch({ selection: { anchor: head } })
    requestAnimationFrame(() => { if (viewRef.current === view) view.dispatch({ effects: EditorView.scrollIntoView(head, { y: 'center' }) }) })
  }, [goto?.seq])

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
  }, [rev])

  useEffect(() => { viewRef.current?.dispatch({ effects: indentComp.reconfigure(indentUnit.of(indent === 'tab' ? '\t' : ' '.repeat(Number(indent)))) }) }, [indent])
  useEffect(() => { if (focused) viewRef.current?.focus() }, [focused])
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
    const key = pattern_key(pattern)
    const changed = lastFind.current !== key
    lastFind.current = key
    setFound(list)
    setCurrent(c => changed ? 0 : Math.min(c, Math.max(list.length - 1, 0)))
    if (changed && list[0]) scroll_to(list[0].from)
  }, [pattern, docVersion])
  useEffect(() => {
    const view = viewRef.current
    if (!view) return
    const marks = found.map((r, i) => Decoration.mark({ class: i === current ? 'cm-find cm-find-active' : 'cm-find' }).range(r.from, r.to))
    view.dispatch({ effects: findComp.reconfigure(EditorView.decorations.of(Decoration.set(marks))) })
  }, [found, current])
  const go = (step: number) => {
    if (found.length === 0) return
    const next = (current + step + found.length) % found.length
    setCurrent(next)
    scroll_to(found[next].from)
  }
  const count_text = count_label(query, invalid, found.length, current)

  const replace_all = (next: string) => {
    const view = viewRef.current
    if (view) view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: next } })
  }
  const stop_file_drop = (e: React.DragEvent) => { if (e.dataTransfer.types.includes('Files')) e.stopPropagation() }
  const with_view = (fn: (view: EditorView) => void) => () => { const v = viewRef.current; if (v) { fn(v); v.focus() } }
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
    <div className="ed-pane" style={vars} ref={paneRef} onMouseMove={on_pane_move} onMouseLeave={on_pane_leave}>
      <div className={'md-toolbar ed-toolbar' + (!pinned ? ' floating' : '') + (!pinned && (revealed || typing) ? ' shown' : '')} onMouseEnter={cancel_hide}>
        <button className={'md-pin' + (pinned ? ' on' : '')} title={pinned ? 'Unpin toolbar' : 'Pin toolbar'} aria-pressed={pinned} onClick={toggle_pin}>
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
        {}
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
      {}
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
