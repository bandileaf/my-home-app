import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { WebglAddon } from '@xterm/addon-webgl'
import { CommandPalette } from '../components/CommandPalette'
import { read_history } from '../history'
import { use_request } from '../components/use_request'
import { create_bar, is_near_edge } from '../editor/scroll_bar'
import { create_busy_detector } from './busy_detector'
import { create_command_recorder } from './command_recorder'
import { watch_ime } from './ime_log'
import { kill_pty, open_link, open_path, open_with, read_path_kinds, read_pty_cwd, resize_pty, spawn_pty, write_client_log, write_pty } from '../bridge'
import { build_pattern, default_find_options, FindBox, type FindOptions } from '../components/FindBox'
import type { TerminalOptions } from '../settings'
import { is_app_shortcut, use_shortcuts } from '../shortcuts'
import { resolve_theme } from './appearance'
import type { ResolvedLinks } from '../links/link_rules'
import type { FilePosition } from '../tabs'
import { confirm_box } from '../confirm'
import { create_link_provider } from '../links/terminal_links'

function make_find_decorations(host: HTMLElement) {
  const accent = getComputedStyle(host).getPropertyValue('--accent').trim() || '#ffae78'
  return {
    matchBackground: '#4a4038', matchBorder: '#6b5b4e', matchOverviewRuler: '#8a6f55',
    activeMatchBackground: accent, activeMatchBorder: accent, activeMatchColorOverviewRuler: accent,
  }
}

type Props = {
  profileId: string
  settings: TerminalOptions
  focused: boolean
  searchRequest: number
  paletteRequest: number
  paletteQuick: boolean
  quickMode: string
  on_open_file: (path: string, at?: FilePosition) => void
  links: ResolvedLinks
  on_error: (text: string) => void
  command: { seq: number; id: string; text?: string }
  on_exit: () => void
  on_title: (title: string) => void
  on_busy: (busy: boolean) => void
  start_cwd?: string
  on_cwd_reader?: (read: (() => Promise<string | null>) | null) => void
}

function decode_base64(data: string): Uint8Array {
  return Uint8Array.from(atob(data), c => c.charCodeAt(0))
}

function copy_selection(term: Terminal) {
  void navigator.clipboard.writeText(term.getSelection())
  term.clearSelection()
}

export function TerminalPane({ profileId, settings, focused, searchRequest, paletteRequest, paletteQuick, quickMode, on_open_file, links, on_error, command, on_exit, on_title, on_busy, start_cwd, on_cwd_reader }: Props) {
  const shortcuts = use_shortcuts()
  const [findOptions, setFindOptions] = useState<FindOptions>(default_find_options)
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const searchRef = useRef<SearchAddon | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const latest = useRef({ settings, on_exit, on_title, on_busy, links, on_open_file, on_error })
  latest.current = { settings, on_exit, on_title, on_busy, links, on_open_file, on_error }
  const ptyRef = useRef<number | null>(null)
  const typedFrom = useRef<{ y: number; x: number } | null>(null)
  const [palette, setPalette] = useState<{ left: number; top: number; width: number; drop: 'down' | 'up'; typed?: string } | null>(null)
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<{ current: number; total: number } | null>(null)
  const [invalid, setInvalid] = useState(false)

  useEffect(() => {
    const host = hostRef.current!
    const initial = latest.current.settings
    const term = new Terminal({
      fontSize: initial.fontSize,
      fontFamily: initial.fontFamily,
      fontWeight: initial.fontWeight,
      cursorStyle: initial.cursorStyle,
      theme: resolve_theme(initial),
      cursorBlink: true,
      scrollback: initial.scrollback,
      allowProposedApi: true,
      windowsPty: { backend: 'conpty' },
      overviewRuler: { width: 9 },
    })
    const fit = new FitAddon()
    const search = new SearchAddon()
    term.loadAddon(fit)
    term.loadAddon(search)
    term.open(host)
    const link_provider = term.registerLinkProvider(create_link_provider(term, () => latest.current.links, {
      read_kinds: read_path_kinds,
      open_url: open_link,
      open_path,
      open_with,
      open_self: (path, at) => latest.current.on_open_file(path, at),
      confirm_open: path => confirm_box(`${path}\n\n실행할까요?`, '실행'),
      on_error: text => latest.current.on_error(text),
    }))
    try {
      const webgl = new WebglAddon()
      webgl.onContextLoss(() => { webgl.dispose(); write_client_log('WebGL 컨텍스트를 잃어 DOM 방식으로 돌아감') })
      term.loadAddon(webgl)
      write_client_log(`렌더러: WebGL 사용 (화면 배율 ${window.devicePixelRatio}, 글꼴 ${initial.fontFamily} ${initial.fontSize}pt)`)
    } catch (e) {
      write_client_log(`렌더러: WebGL 실패, DOM 방식 사용 (${e instanceof Error ? e.message : String(e)})`)
    }
    fit.fit()
    termRef.current = term
    fitRef.current = fit
    searchRef.current = search
    search.onDidChangeResults(e => setResult({ current: e.resultIndex, total: e.resultCount }))

    term.attachCustomKeyEventHandler(e => {
      if (e.type !== 'keydown') return true
      if (is_app_shortcut(shortcuts, e)) return false
      if (!e.ctrlKey || e.altKey) return true
      if (e.code === 'KeyC' && term.hasSelection()) {
        e.preventDefault()
        copy_selection(term)
        return false
      }
      return e.code !== 'KeyV'
    })

    const on_mouse_up = () => {
      if (latest.current.settings.copyOnSelect && term.hasSelection()) {
        void navigator.clipboard.writeText(term.getSelection())
      }
    }
    host.addEventListener('mouseup', on_mouse_up)

    const pane = host.parentElement!
    let dragging = false
    const bar = create_bar(pane, { scrollable: () => term.buffer.active.baseY > 0, held: () => dragging })
    const on_pane_move = (e: MouseEvent) => bar.set_near(is_near_edge(pane, e.clientX))
    const on_pane_wheel = () => bar.show(1300)
    const on_bar_down = (e: PointerEvent) => {
      if (!(e.target as Element).closest('.scrollbar')) return
      dragging = true
      bar.show(1500)
    }
    const on_bar_up = () => { if (dragging) { dragging = false; bar.show(800) } }
    pane.addEventListener('mousemove', on_pane_move)
    pane.addEventListener('mouseleave', bar.leave)
    pane.addEventListener('wheel', on_pane_wheel, { passive: true, capture: true })
    pane.addEventListener('pointerdown', on_bar_down, true)
    window.addEventListener('pointerup', on_bar_up)
    term.onScroll(() => bar.show(1300))

    const busy = create_busy_detector(next => latest.current.on_busy(next))

    let id: number | null = null
    let disposed = false
    let queue = Promise.resolve()
    const ready = spawn_pty(profileId, term.cols, term.rows, event => {
      if (disposed) return
      if (event.kind === 'data') { busy.note_output(); term.write(decode_base64(event.data)) }
      else {
        const mode = latest.current.settings.closeOnExit
        if (mode === 'keep' || (mode === 'auto' && event.code !== 0)) term.write(`\r\n[프로세스가 종료되었습니다 (코드 ${event.code})]\r\n`)
        else latest.current.on_exit()
      }
    }, start_cwd)
    ready.then(value => {
      id = value
      ptyRef.current = value
      if (disposed) void kill_pty(value)
      else void resize_pty(value, term.cols, term.rows).catch(() => {})
    }, err => term.write(`\r\n셸을 시작하지 못했습니다: ${err}\r\n`))

    const recorder = create_command_recorder(term, typedFrom, profileId)

    term.onTitleChange(title => { latest.current.on_title(title); busy.note_title(title) })
    term.onData(data => {
      if (data === '\r') recorder.record_command()
      else recorder.note_typing(data)
      busy.ignore_for(400)
      queue = queue.then(() => ready).then(value => write_pty(value, data)).catch(error => {
        write_client_log(`[입력] 터미널로 보내지 못함 (${data.length}자): ${error}`)
      })
    })
    if (term.textarea) watch_ime(term.textarea)
    term.onResize(({ cols, rows }) => {
      busy.ignore_for(600)
      if (id !== null) void resize_pty(id, cols, rows).catch(() => {})
    })

    const observer = new ResizeObserver(() => {
      if (host.clientWidth > 0 && host.clientHeight > 0) fit.fit()
    })
    observer.observe(host)

    return () => {
      disposed = true
      busy.dispose()
      observer.disconnect()
      host.removeEventListener('mouseup', on_mouse_up)
      bar.dispose()
      pane.removeEventListener('mousemove', on_pane_move)
      pane.removeEventListener('mouseleave', bar.leave)
      pane.removeEventListener('wheel', on_pane_wheel, true)
      pane.removeEventListener('pointerdown', on_bar_down, true)
      window.removeEventListener('pointerup', on_bar_up)
      if (id !== null) void kill_pty(id)
      link_provider.dispose()
      term.dispose()
    }
  }, [profileId])

  useEffect(() => {
    const term = termRef.current
    if (!term) return
    term.options.fontSize = settings.fontSize
    term.options.fontFamily = settings.fontFamily
    term.options.fontWeight = settings.fontWeight
    term.options.cursorStyle = settings.cursorStyle
    term.options.theme = resolve_theme(settings)
    term.options.scrollback = settings.scrollback
    fitRef.current?.fit()
  }, [settings.fontSize, settings.fontFamily, settings.fontWeight, settings.cursorStyle,
      settings.scheme, settings.foreground, settings.background, settings.selectionBackground, settings.scrollback])

  useEffect(() => {
    if (focused && !searching && !palette) termRef.current?.focus()
  }, [focused, searching, palette])

  useEffect(() => {
    if (!focused) return
    const probe = () => { const b = termRef.current?.buffer.active; return !!b && b.viewportY < b.baseY }
    shortcuts.scrolled_up = probe
    return () => { shortcuts.scrolled_up = () => false }
  }, [focused])

  use_request(searchRequest, focused, () => {
    setSearching(true)
    requestAnimationFrame(() => inputRef.current?.select())
  })

  const find_cwd = async (): Promise<string | null> => {
    const term = termRef.current
    if (term) {
      const buf = term.buffer.active
      const line = buf.getLine(buf.baseY + buf.cursorY)?.translateToString(true) ?? ''
      const hit = /^(?:PS )?([A-Za-z]:\\[^>]*?)>/.exec(line)
      if (hit) return hit[1]
    }
    return ptyRef.current === null ? null : read_pty_cwd(ptyRef.current)
  }

  useEffect(() => {
    on_cwd_reader?.(find_cwd)
    return () => on_cwd_reader?.(null)
  }, [])

  const read_words = (): string[] => {
    const term = termRef.current
    if (!term) return []
    const buf = term.buffer.active
    const seen = new Set<string>()
    const words: string[] = []
    let y = buf.length - 1
    while (y >= 0 && words.length < 5000) {
      let top = y
      while (top > 0 && buf.getLine(top)?.isWrapped) top--
      let text = ''
      for (let r = top; r <= y; r++) text += buf.getLine(r)?.translateToString(r === y) ?? ''
      for (const raw of text.split(/\s+/).reverse()) {
        const word = raw.replace(/^[\s"'`([{<,;:.!?]+/, '').replace(/[\s"'`)\]}>,;:.!?]+$/, '')
        if (word.length < 2 || seen.has(word)) continue
        seen.add(word)
        words.push(word)
      }
      y = top - 1
    }
    return words
  }

  const read_typed = (): string => {
    const term = termRef.current, from = typedFrom.current
    if (!term) return ''
    const buf = term.buffer.active
    if (buf.type !== 'normal') return ''
    const end = buf.baseY + buf.cursorY
    let intact = !!from && end >= from.y
    for (let y = (from?.y ?? 0) + 1; intact && y <= end; y++) if (!buf.getLine(y)?.isWrapped) intact = false
    if (intact && from) {
      let text = ''
      for (let y = from.y; y <= end; y++) {
        text += buf.getLine(y)?.translateToString(false, y === from.y ? from.x : 0, y === end ? buf.cursorX : undefined) ?? ''
      }
      return text.trimEnd()
    }
    const line = buf.getLine(end)?.translateToString(false, 0, buf.cursorX) ?? ''
    const prompt = [...line.matchAll(/[$#%>]\s/g)].pop()
    return prompt ? line.slice(prompt.index! + 2).trimEnd() : ''
  }

  use_request(paletteRequest, focused, () => {
    if (palette) { setPalette(null); return }
    const host = hostRef.current, term = termRef.current
    const screen = host?.querySelector('.xterm-screen') as HTMLElement | null
    const body = host?.parentElement
    if (!host || !term || !screen || !body) return
    const area = screen.getBoundingClientRect(), whole = body.getBoundingClientRect()
    const cell = { w: area.width / term.cols, h: area.height / term.rows }
    const width = Math.min(560, whole.width - 12)
    const left = Math.min(Math.max(6, area.left - whole.left + term.buffer.active.cursorX * cell.w), whole.width - width - 6)
    const top = Math.max(4, area.top - whole.top + term.buffer.active.cursorY * cell.h + cell.h / 2 - 16)
    setPalette({ left, top, width, drop: top > whole.height / 2 ? 'up' : 'down', typed: paletteQuick ? read_typed() : undefined })
  })

  use_request(command.seq, focused, () => {
    const term = termRef.current
    if (!term) return
    if (command.id === 'scrollBottom') term.scrollToBottom()
    else if (command.id === 'clearBuffer') term.clear()
    else if (command.id === 'insert' && command.text) term.input(command.text, true)
  })

  const close_search = () => {
    setSearching(false)
    setResult(null)
    setInvalid(false)
    searchRef.current?.clearDecorations()
    termRef.current?.clearSelection()
  }

  const find = (text: string, step: 'incremental' | 'next' | 'prev', options: FindOptions) => {
    const addon = searchRef.current
    if (!addon) return
    if (!text || !build_pattern(text, options)) {
      addon.clearDecorations()
      setResult(null)
      setInvalid(text !== '')
      return
    }
    setInvalid(false)
    const given = { ...options, decorations: make_find_decorations(hostRef.current ?? document.body) }
    if (step === 'prev') addon.findPrevious(text, given)
    else addon.findNext(text, { ...given, incremental: step === 'incremental' })
  }
  useEffect(() => { if (searching && query) find(query, 'incremental', findOptions) }, [findOptions])
  const count_text = !query ? '' : invalid ? '?/?' : !result || result.total === 0 ? '0/0'
    : `${result.current < 0 ? '?' : result.current + 1}/${result.total}`

  const on_context_menu = (e: React.MouseEvent) => {
    e.preventDefault()
    const term = termRef.current
    if (!term) return
    if (term.hasSelection()) copy_selection(term)
    else if (settings.rightClickPaste) void navigator.clipboard.readText().then(text => term.paste(text))
  }

  return (
    <div className="pane-body" onContextMenu={on_context_menu}
      style={{ background: resolve_theme(settings).background }}>
      <div className="xterm-host" ref={hostRef} />
      {palette && (
        <div className="palette-float" style={{ left: palette.left, top: palette.top, width: palette.width }}>
          <CommandPalette drop={palette.drop} get_cwd={find_cwd} get_history={() => read_history(profileId)} get_words={read_words} quick={palette.typed} quick_mode={quickMode}
            on_open={path => { setPalette(null); on_open_file(path) }} on_close={() => setPalette(null)}
            on_pick={text => { termRef.current?.input('\x7f'.repeat([...(palette.typed ?? '')].length) + text, true); setPalette(null) }} />
        </div>
      )}
      {searching && (
        <div className="search-box" onContextMenu={e => e.stopPropagation()}>
          <FindBox value={query} options={findOptions} count_text={count_text} invalid={invalid} input_ref={inputRef}
            on_change={value => { setQuery(value); find(value, 'incremental', findOptions) }}
            on_options={setFindOptions}
            on_next={() => find(query, 'next', findOptions)} on_prev={() => find(query, 'prev', findOptions)}
            on_escape={close_search} on_close={close_search} />
        </div>
      )}
    </div>
  )
}
