import { useEffect, useRef, useState } from 'react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { SearchAddon } from '@xterm/addon-search'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { WebglAddon } from '@xterm/addon-webgl'
import { CommandPalette } from '../components/CommandPalette'
import { add_history, read_history } from '../history'
import { kill_pty, open_link, read_pty_cwd, resize_pty, spawn_pty, write_client_log, write_pty } from '../bridge'
import { build_pattern, default_find_options, FindBox, type FindOptions } from '../components/FindBox'
import type { TerminalOptions } from '../settings'
import { is_app_shortcut, use_shortcuts } from '../shortcuts'
import { resolve_theme } from './appearance'

// 찾은 곳 표시색. 포인트 색은 작업 중 아이콘과 같은 CSS 변수(--accent)에서 읽는다 (xterm 은 #RRGGBB 형식만 받는다)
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
  on_open_file: (path: string) => void
  command: { seq: number; id: string; text?: string }
  on_exit: () => void
  on_title: (title: string) => void
  on_busy: (busy: boolean) => void
  start_cwd?: string // 시작할 폴더 (탭을 떼어내 연 창). 없으면 프로필의 폴더
  on_cwd_reader?: (read: (() => Promise<string | null>) | null) => void // 지금 폴더를 읽는 함수를 알려 준다 (탭을 떼어낼 때 쓴다)
}

function decode_base64(data: string): Uint8Array {
  return Uint8Array.from(atob(data), c => c.charCodeAt(0))
}

function copy_selection(term: Terminal) {
  void navigator.clipboard.writeText(term.getSelection())
  term.clearSelection()
}

export function TerminalPane({ profileId, settings, focused, searchRequest, paletteRequest, paletteQuick, quickMode, on_open_file, command, on_exit, on_title, on_busy, start_cwd, on_cwd_reader }: Props) {
  const shortcuts = use_shortcuts()
  // 찾기 옵션(대소문자·단어·정규식)은 이 탭 안의 상태다. 다른 탭·다른 창과 공유하거나 저장하지 않는다
  const [findOptions, setFindOptions] = useState<FindOptions>(default_find_options)
  const hostRef = useRef<HTMLDivElement>(null)
  const termRef = useRef<Terminal | null>(null)
  const fitRef = useRef<FitAddon | null>(null)
  const searchRef = useRef<SearchAddon | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const latest = useRef({ settings, on_exit, on_title, on_busy })
  latest.current = { settings, on_exit, on_title, on_busy }
  const seenRequest = useRef(searchRequest)
  const seenCommand = useRef(command.seq)
  const ptyRef = useRef<number | null>(null)
  const seenPalette = useRef(paletteRequest)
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
      // 스크롤바 굵기: 기본 14px 의 2/3. 글자 영역이 차지하는 폭도 이 값을 따른다
      overviewRuler: { width: 9 },
    })
    const fit = new FitAddon()
    const search = new SearchAddon()
    term.loadAddon(fit)
    term.loadAddon(search)
    term.loadAddon(new WebLinksAddon((_e, url) => void open_link(url)))
    term.open(host)
    // WebGL 로 그린다: █ ░ 같은 블록 문자와 선 문자를 글꼴이 아닌 픽셀에 맞춰 직접 그려서 또렷하다.
    // 그래픽 가속을 쓸 수 없거나 도중에 잃으면 기본(DOM) 방식으로 돌아간다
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

    // 스크롤바는 평소에 숨기고(xterm 은 마우스가 터미널 위에 있는 동안 계속 보여 준다), 다음 경우에만 잠시 보인다.
    // 오른쪽 가장자리에 마우스가 있을 때, 휠을 굴릴 때, 글자가 넘쳐 화면이 스크롤될 때, 바를 끌 때
    const pane = host.parentElement!
    let barTimer = 0
    let nearEdge = false
    let dragging = false
    const show_bar = (ms: number) => {
      // 위로 쌓인 줄이 없으면(화면이 다 차지 않았으면) 스크롤할 것이 없으므로 보이지 않는다
      if (term.buffer.active.baseY === 0) { pane.classList.remove('bar-on'); return }
      pane.classList.add('bar-on')
      window.clearTimeout(barTimer)
      barTimer = window.setTimeout(() => { if (!nearEdge && !dragging) pane.classList.remove('bar-on') }, ms)
    }
    const on_pane_move = (e: MouseEvent) => {
      const near = e.clientX >= pane.getBoundingClientRect().right - 28
      if (near === nearEdge) return
      nearEdge = near
      show_bar(near ? 1500 : 500)
    }
    const on_pane_leave = () => { nearEdge = false; show_bar(300) }
    const on_pane_wheel = () => show_bar(1300)
    const on_bar_down = (e: PointerEvent) => {
      if (!(e.target as Element).closest('.scrollbar')) return
      dragging = true
      show_bar(1500)
    }
    const on_bar_up = () => { if (dragging) { dragging = false; show_bar(800) } }
    pane.addEventListener('mousemove', on_pane_move)
    pane.addEventListener('mouseleave', on_pane_leave)
    pane.addEventListener('wheel', on_pane_wheel, { passive: true, capture: true })
    pane.addEventListener('pointerdown', on_bar_down, true)
    window.addEventListener('pointerup', on_bar_up)
    term.onScroll(() => show_bar(1300))

    // 작업 중 판단: 입력/크기 변경 직후의 출력(에코, 다시 그리기)은 무시하고, 그 밖의 출력이 이어지면 작업 중으로 본다.
    // 프로그램이 보낸 제목이 점자 문자로 시작하면 작업 중, ✳ 로 시작하면 쉬는 중이다 (Claude)
    let ignoreUntil = performance.now() + 2000
    let activity = false
    let titleMode: 'busy' | 'idle' | null = null
    let shown = false
    let activityTimer = 0
    let titleTimer = 0
    const refresh_busy = () => {
      const next = titleMode === 'busy' || (titleMode !== 'idle' && activity)
      if (next === shown) return
      shown = next
      latest.current.on_busy(next)
    }
    const note_output = () => {
      if (performance.now() < ignoreUntil) return
      activity = true
      window.clearTimeout(activityTimer)
      activityTimer = window.setTimeout(() => { activity = false; refresh_busy() }, 1500)
      refresh_busy()
    }
    const note_title = (title: string) => {
      const first = title.codePointAt(0) ?? 0
      window.clearTimeout(titleTimer)
      if (first >= 0x2800 && first <= 0x28ff) {
        titleMode = 'busy'
        titleTimer = window.setTimeout(() => { titleMode = null; refresh_busy() }, 4000)
      } else titleMode = first === 0x2733 ? 'idle' : null
      refresh_busy()
    }

    let id: number | null = null
    let disposed = false
    let queue = Promise.resolve()
    const ready = spawn_pty(profileId, term.cols, term.rows, event => {
      if (disposed) return
      if (event.kind === 'data') { note_output(); term.write(decode_base64(event.data)) }
      else {
        // 정상 종료(코드 0)가 아니면 탭을 남겨서, 실행에 실패한 이유를 읽을 수 있게 한다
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

    // 명령 기록: 줄을 칠 때 처음 키를 누른 순간의 커서 위치(= 프롬프트가 끝나는 곳)를 기억해 두고,
    // Enter 를 누르면 거기서부터 줄 끝까지를 명령으로 저장한다. 프롬프트 모양과 상관없어서 ssh 안에서도 된다.
    // 화살표로 불러온 명령이나 Tab 완성도 화면에 보이는 최종 글자가 저장된다
    const anchor = typedFrom // 빠른 팔레트가 이미 친 글자를 읽을 수 있게 밖에 둔다
    const note_typing = (data: string) => {
      if (anchor.current) return
      const user_key = data === '\t' || data === '\x7f' || data === '\x1b[A' || data === '\x1b[B' || data === '\x1bOA' || data === '\x1bOB'
        || (data.codePointAt(0)! >= 0x20 && data[0] !== '\x1b')
      if (!user_key) return
      const buf = term.buffer.active
      if (buf.type === 'normal') anchor.current = { y: buf.baseY + buf.cursorY, x: buf.cursorX }
    }
    const record_command = () => {
      const from = anchor.current
      anchor.current = null
      const buf = term.buffer.active
      if (!from || buf.type !== 'normal') return
      let text = ''
      for (let y = from.y; y < buf.length; y++) {
        const row = buf.getLine(y)
        if (!row || (y > from.y && !row.isWrapped)) break
        text += row.translateToString(!buf.getLine(y + 1)?.isWrapped, y === from.y ? from.x : 0)
      }
      add_history(profileId, text)
    }

    // 입력 순서가 바뀌지 않도록 하나씩 보낸다
    term.onTitleChange(title => { latest.current.on_title(title); note_title(title) })
    term.onData(data => {
      if (data === '\r') record_command()
      else note_typing(data)
      ignoreUntil = performance.now() + 400
      queue = queue.then(() => ready).then(value => write_pty(value, data)).catch(error => {
        write_client_log(`[입력] 터미널로 보내지 못함 (${data.length}자): ${error}`)
      })
    })
    // 입력이 깨지는 문제를 찾기 위한 진단: 한글 조합(IME)이 끝날 때 조합되지 않은 자모만 남았거나 도중에 끊기면 기록한다.
    // 입력한 내용은 남기지 않고 길이만 남긴다
    const text_area = term.textarea
    if (text_area) {
      let composing = 0
      let sent = 0
      text_area.addEventListener('compositionstart', () => { composing = performance.now(); sent = 0 })
      text_area.addEventListener('compositionupdate', () => { sent++ })
      text_area.addEventListener('compositionend', e => {
        const took = Math.round(performance.now() - composing)
        const jamo = /^[\u3131-\u318e]+$/.test(e.data ?? '')
        if (jamo || took > 3000) write_client_log(`[입력] 한글 조합 이상: 끝난 글자 ${(e.data ?? '').length}자${jamo ? ' (조합되지 않은 자모)' : ''}, 조합 ${took}ms, 갱신 ${sent}회`)
        composing = 0
      })
      text_area.addEventListener('blur', () => { if (composing) write_client_log(`[입력] 한글 조합 중 포커스를 잃음 (${Math.round(performance.now() - composing)}ms)`); composing = 0 })
    }
    term.onResize(({ cols, rows }) => {
      ignoreUntil = performance.now() + 600
      if (id !== null) void resize_pty(id, cols, rows).catch(() => {})
    })

    const observer = new ResizeObserver(() => {
      if (host.clientWidth > 0 && host.clientHeight > 0) fit.fit()
    })
    observer.observe(host)

    return () => {
      disposed = true
      window.clearTimeout(activityTimer)
      window.clearTimeout(titleTimer)
      observer.disconnect()
      host.removeEventListener('mouseup', on_mouse_up)
      window.clearTimeout(barTimer)
      pane.removeEventListener('mousemove', on_pane_move)
      pane.removeEventListener('mouseleave', on_pane_leave)
      pane.removeEventListener('wheel', on_pane_wheel, true)
      pane.removeEventListener('pointerdown', on_bar_down, true)
      window.removeEventListener('pointerup', on_bar_up)
      if (id !== null) void kill_pty(id)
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

  // 단독 키(End 등)를 가로챌지 정하는 데 쓴다: 이 터미널이 위로 스크롤되어 있는가
  useEffect(() => {
    if (!focused) return
    const probe = () => { const b = termRef.current?.buffer.active; return !!b && b.viewportY < b.baseY }
    shortcuts.scrolled_up = probe
    return () => { shortcuts.scrolled_up = () => false }
  }, [focused])

  useEffect(() => {
    if (searchRequest === seenRequest.current) return
    seenRequest.current = searchRequest
    if (!focused) return
    setSearching(true)
    requestAnimationFrame(() => inputRef.current?.select())
  }, [searchRequest, focused])

  // 지금 터미널이 있는 폴더. PowerShell 은 폴더를 옮겨도 프로세스의 현재 폴더가 바뀌지 않으므로 프롬프트 글자("PS D:\\a>", "D:\\a>")를 먼저 읽고,
  // 못 읽으면 셸 프로세스의 현재 폴더를 쓴다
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

  // 탭을 떼어낼 때 App 이 지금 폴더를 물어볼 수 있게 읽는 함수를 맡겨 둔다
  useEffect(() => {
    on_cwd_reader?.(find_cwd)
    return () => on_cwd_reader?.(null)
  }, [])

  // 터미널 화면 전체(스크롤백 포함)의 단어. 아래쪽(최근 출력)이 앞이고 같은 단어는 한 번만 담는다 (명령 팔레트 Find 용)
  const read_words = (): string[] => {
    const term = termRef.current
    if (!term) return []
    const buf = term.buffer.active
    const seen = new Set<string>()
    const words: string[] = []
    let y = buf.length - 1
    while (y >= 0 && words.length < 5000) {
      // 줄바꿈으로 끊어진 긴 줄은 이어 붙여서 읽는다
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

  // 지금 줄에 이미 쳐 둔 글자 (빠른 팔레트가 이어서 완성하려고 읽는다).
  // 입력을 시작한 자리에서 커서까지가 줄바꿈으로 이어진 한 줄일 때만 그 자리를 믿는다.
  // bash 의 Tab 후보 목록처럼 프롬프트가 다시 그려졌으면 자리가 낡았으므로, 커서 줄에서 마지막 프롬프트 기호 뒤의 글자만 쓴다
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

  // Alt+Space : 입력 커서 자리에 명령 팔레트를 띄운다. 한 번 더 누르면 닫는다
  useEffect(() => {
    if (paletteRequest === seenPalette.current) return
    seenPalette.current = paletteRequest
    if (!focused) return
    if (palette) { setPalette(null); return }
    const host = hostRef.current, term = termRef.current
    const screen = host?.querySelector('.xterm-screen') as HTMLElement | null
    const body = host?.parentElement
    if (!host || !term || !screen || !body) return
    const area = screen.getBoundingClientRect(), whole = body.getBoundingClientRect()
    // 입력 커서가 있는 칸에 상자의 왼쪽 끝을 맞추고, 커서 줄과 세로 가운데를 맞춘다
    const cell = { w: area.width / term.cols, h: area.height / term.rows }
    const width = Math.min(560, whole.width - 12)
    const left = Math.min(Math.max(6, area.left - whole.left + term.buffer.active.cursorX * cell.w), whole.width - width - 6)
    const top = Math.max(4, area.top - whole.top + term.buffer.active.cursorY * cell.h + cell.h / 2 - 16)
    setPalette({ left, top, width, drop: top > whole.height / 2 ? 'up' : 'down', typed: paletteQuick ? read_typed() : undefined })
  }, [paletteRequest, focused])

  // 키 바인딩으로 온 동작은 포커스가 있는 터미널만 실행한다
  useEffect(() => {
    if (command.seq === seenCommand.current) return
    seenCommand.current = command.seq
    const term = termRef.current
    if (!focused || !term) return
    if (command.id === 'scrollBottom') term.scrollToBottom()
    else if (command.id === 'clearBuffer') term.clear()
    else if (command.id === 'insert' && command.text) term.input(command.text, true)
  }, [command, focused])

  const close_search = () => {
    setSearching(false)
    setResult(null)
    setInvalid(false)
    searchRef.current?.clearDecorations()
    termRef.current?.clearSelection()
  }

  // step: 'incremental' 은 입력하는 동안 현재 위치에서 이어 찾고, 'next' / 'prev' 는 다음·이전 일치로 간다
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
  // 옵션(Aa, ab, .*)을 바꾸면 바로 다시 찾는다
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
