import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { PanelTop, PanelTopClose } from 'lucide-react'
import { Marked } from 'marked'
import DOMPurify from 'dompurify'
import hljs from 'highlight.js'
import { open_link, read_markdown_image } from '../bridge'
import { CommandPalette } from '../components/CommandPalette'
import { build_pattern, default_find_options, FindBox, type FindOptions } from '../components/FindBox'
import type { Appearance } from '../settings'
import { md_style } from './md_theme'

function escape_html(text: string) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

const parser = new Marked({
  gfm: true,
  renderer: {
    code({ text, lang }) {
      const name = (lang ?? '').split(/\s+/)[0]
      const body = name && hljs.getLanguage(name)
        ? hljs.highlight(text, { language: name, ignoreIllegals: true }).value
        : escape_html(text)
      return `<pre><code class="hljs${name ? ` language-${escape_html(name)}` : ''}">${body}</code></pre>\n`
    },
  },
})

// http(s)·data·// 로 시작하지 않는 이미지는 문서 옆 파일이다. 화면이 알아서 불러오지 않게 src 를 떼어 두고, 뒤에서 Rust 로 읽어 채운다
const is_remote = (src: string) => /^([a-z][a-z0-9+.-]+:|\/\/|#)/i.test(src)
DOMPurify.addHook('afterSanitizeAttributes', node => {
  if (node.tagName !== 'IMG') return
  const src = node.getAttribute('src') ?? ''
  if (src && !is_remote(src)) {
    node.setAttribute('data-md-src', src)
    node.removeAttribute('src')
  }
})

export function render_markdown(text: string): string {
  // 열람 전용이다. 문서에 섞인 스크립트·이벤트 속성은 정화 단계에서 제거한다
  return DOMPurify.sanitize(parser.parse(text, { async: false }))
}

function decode_path(src: string) {
  const clean = src.split(/[?#]/)[0]
  try { return decodeURIComponent(clean) } catch { return clean }
}

// 문서 찾기: DOM 을 바꾸지 않고 CSS Custom Highlight API 로 칠한다. 문서가 갱신돼도 충돌하지 않는다
const MAX_MATCHES = 2000
type HighlightRegistry = { set(name: string, value: unknown): void; delete(name: string): void }
const highlights = () => (CSS as unknown as { highlights?: HighlightRegistry }).highlights
const HighlightCtor = () => (globalThis as unknown as { Highlight?: new (...ranges: Range[]) => unknown }).Highlight

function find_ranges(root: HTMLElement, pattern: RegExp): Range[] {
  const ranges: Range[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node && ranges.length < MAX_MATCHES; node = walker.nextNode()) {
    for (const hit of (node.nodeValue ?? '').matchAll(pattern)) {
      if (hit[0].length === 0) continue
      const range = document.createRange()
      range.setStart(node, hit.index)
      range.setEnd(node, hit.index + hit[0].length)
      ranges.push(range)
      if (ranges.length >= MAX_MATCHES) break
    }
  }
  return ranges
}

// 칸(탭)마다 강조 이름이 달라야 split 에서 서로의 칠을 지우지 않는다
type HighlightNames = { all: string; active: string }

function paint_matches(names: HighlightNames, ranges: Range[], current: number) {
  const registry = highlights()
  const Highlight = HighlightCtor()
  if (!registry || !Highlight) return
  registry.set(names.all, new Highlight(...ranges))
  registry.set(names.active, new Highlight(...(ranges[current] ? [ranges[current]] : [])))
}

function clear_matches(names: HighlightNames) {
  highlights()?.delete(names.all)
  highlights()?.delete(names.active)
}

// 강조 색 규칙. 포인트 색은 작업 중 아이콘과 같은 --accent 를 쓴다
function make_highlight_css(names: HighlightNames): string {
  return `::highlight(${names.all}) { background-color: color-mix(in srgb, var(--accent, #ffae78) 30%, transparent); color: #fff; }\n`
    + `::highlight(${names.active}) { background-color: var(--accent, #ffae78); color: #000; }`
}

function scroll_to_range(body: HTMLElement, range: Range) {
  const at = range.getBoundingClientRect()
  const box = body.getBoundingClientRect()
  body.scrollTop += at.top - box.top - box.height / 2
}

type Props = {
  text: string
  path: string
  missing: string
  focused: boolean
  searchRequest: number
  paletteRequest: number
  paletteQuick: boolean
  on_palette_pick: (text: string) => void
  get_history: () => string[]
  on_open_file: (path: string) => void
  pin_start: boolean // 도구 줄 고정의 시작값 (설정). 핀 버튼으로 바꾼 값은 이 탭 안에서만 쓴다
  appearance: Appearance
  md_theme?: string // 문서 색 테마 이름 (settings.ts 의 md_themes)
}

export function MarkdownPane({ text, path, missing, focused, searchRequest, paletteRequest, paletteQuick, on_palette_pick, get_history, on_open_file, pin_start, appearance, md_theme }: Props) {
  // 찾기 옵션(대소문자·단어·정규식)은 이 탭 안의 상태다. 다른 탭·다른 창과 공유하거나 저장하지 않는다
  const [findOptions, setFindOptions] = useState<FindOptions>(default_find_options)
  // 도구 줄 고정은 이 탭 안의 상태다. 설정(pinToolbar)은 시작값이고, 설정이 바뀌면 그 값으로 다시 맞춘다 (핀 버튼은 설정을 건드리지 않는다)
  const [pinned, setPinned] = useState(pin_start)
  useEffect(() => { setPinned(pin_start) }, [pin_start])
  const html = useMemo(() => render_markdown(text), [text])
  const uid = useId().replace(/[^a-zA-Z0-9]/g, '')
  const names = useMemo<HighlightNames>(() => ({ all: `md-find-${uid}`, active: `md-find-active-${uid}` }), [uid])
  const paneRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const scrollTop = useRef(0)
  const holding = useRef(false) // 갱신 직후 사용자가 스크롤하기 전까지 원래 위치를 유지한다

  const [revealed, setRevealed] = useState(false)
  const [typing, setTyping] = useState(false)
  const hideTimer = useRef(0)
  const [query, setQuery] = useState('')
  const queryRef = useRef('')
  queryRef.current = query
  const [ranges, setRanges] = useState<Range[]>([])
  const [current, setCurrent] = useState(0)
  const lastSearch = useRef('')
  const seenRequest = useRef(searchRequest)
  const seenPalette = useRef(paletteRequest)
  const [palette, setPalette] = useState(false)
  const [quick, setQuick] = useState(false)

  // 내용이 바뀌어도 읽던 위치를 유지한다
  useLayoutEffect(() => {
    const body = bodyRef.current
    if (!body) return
    holding.current = true
    body.scrollTop = scrollTop.current
  }, [html])

  useEffect(() => {
    const body = bodyRef.current
    if (!body) return
    let dead = false
    const release = () => { holding.current = false }
    body.addEventListener('wheel', release, { passive: true })
    body.addEventListener('pointerdown', release)
    body.addEventListener('keydown', release)
    body.querySelectorAll<HTMLImageElement>('img[data-md-src]').forEach(img => {
      const rel = decode_path(img.dataset.mdSrc ?? '')
      img.addEventListener('load', () => { if (!dead && holding.current) body.scrollTop = scrollTop.current })
      read_markdown_image(path, rel).then(url => { if (!dead) img.src = url }, () => {
        if (dead) return
        img.title = `이미지를 읽지 못했습니다: ${rel}`
        img.classList.add('md-img-missing')
      })
    })
    return () => {
      dead = true
      body.removeEventListener('wheel', release)
      body.removeEventListener('pointerdown', release)
      body.removeEventListener('keydown', release)
    }
  }, [html, path])

  // 스크롤바는 평소에 숨기고, 스크롤·휠·오른쪽 가장자리에 마우스가 있을 때만 잠시 보인다 (터미널·설정 화면과 같은 방식)
  useEffect(() => {
    const body = bodyRef.current!
    let timer = 0
    let near = false
    const show = (ms: number) => {
      body.classList.add('bar-on')
      window.clearTimeout(timer)
      timer = window.setTimeout(() => { if (!near) body.classList.remove('bar-on') }, ms)
    }
    const on_scroll = () => show(1300)
    const on_move = (e: MouseEvent) => {
      const is_near = e.clientX >= body.getBoundingClientRect().right - 28
      if (is_near === near) return
      near = is_near
      show(near ? 1500 : 500)
    }
    const on_leave = () => { near = false; show(300) }
    body.addEventListener('scroll', on_scroll)
    body.addEventListener('wheel', on_scroll, { passive: true })
    body.addEventListener('mousemove', on_move)
    body.addEventListener('mouseleave', on_leave)
    return () => {
      body.removeEventListener('scroll', on_scroll)
      body.removeEventListener('wheel', on_scroll)
      body.removeEventListener('mousemove', on_move)
      body.removeEventListener('mouseleave', on_leave)
      window.clearTimeout(timer)
    }
  }, [])

  // 고정하지 않았을 때: 마우스가 문서 맨 위에 오면 도구 줄이 나타나고, 벗어나면 잠시 뒤 숨는다
  const cancel_hide = () => { window.clearTimeout(hideTimer.current); hideTimer.current = 0 }
  const schedule_hide = (ms: number) => {
    if (hideTimer.current) return
    hideTimer.current = window.setTimeout(() => {
      hideTimer.current = 0
      setRevealed(false)
      // 검색어가 없는데 입력칸에 포커스만 남아 있으면 도구 줄이 계속 떠 있으므로, 마우스가 벗어난 뒤에는 포커스를 풀어 숨긴다
      if (queryRef.current === '') inputRef.current?.blur()
    }, ms)
  }
  const on_pane_move = (e: React.MouseEvent) => {
    if (pinned) return
    const top = paneRef.current!.getBoundingClientRect().top
    if (e.clientY - top <= (revealed ? 46 : 24)) { cancel_hide(); setRevealed(true) } else schedule_hide(500)
  }
  useEffect(() => () => window.clearTimeout(hideTimer.current), [])

  // Ctrl+F: 이 탭이 포커스일 때만 검색칸으로 이동한다
  useEffect(() => {
    if (searchRequest === seenRequest.current) return
    seenRequest.current = searchRequest
    if (!focused) return
    cancel_hide()
    setRevealed(true)
    requestAnimationFrame(() => inputRef.current?.select())
  }, [searchRequest, focused])

  // Alt+Space : 검색칸 옆에 명령 팔레트를 띄운다. 한 번 더 누르면 닫는다
  useEffect(() => {
    if (paletteRequest === seenPalette.current) return
    seenPalette.current = paletteRequest
    if (!focused) return
    cancel_hide()
    setRevealed(true)
    setQuick(paletteQuick)
    setPalette(open => !open)
  }, [paletteRequest, focused])

  // 일치하는 곳 찾기. 문서가 갱신되면 다시 찾고, 검색어나 옵션이 바뀌면 첫 일치로 이동한다
  const pattern = useMemo(() => build_pattern(query, findOptions), [query, findOptions])
  const invalid = query !== '' && pattern === null
  useEffect(() => {
    const body = bodyRef.current
    if (!pattern || !body) { setRanges([]); setCurrent(0); lastSearch.current = ''; return }
    const found = find_ranges(body, pattern)
    const key = pattern.flags + '/' + pattern.source
    const changed = lastSearch.current !== key
    lastSearch.current = key
    setRanges(found)
    setCurrent(c => changed ? 0 : Math.min(c, Math.max(found.length - 1, 0)))
    if (changed && found[0]) scroll_to_range(body, found[0])
  }, [html, pattern])
  // 이 칸의 강조 색 규칙을 넣고, 칸이 닫히면 규칙과 칠을 함께 지운다
  useEffect(() => {
    const style = document.createElement('style')
    style.textContent = make_highlight_css(names)
    document.head.appendChild(style)
    return () => { style.remove(); clear_matches(names) }
  }, [names])
  useEffect(() => {
    if (ranges.length === 0) { clear_matches(names); return }
    paint_matches(names, ranges, current)
    return () => clear_matches(names)
  }, [names, ranges, current])

  const go = (step: number) => {
    if (ranges.length === 0) return
    const next = (current + step + ranges.length) % ranges.length
    setCurrent(next)
    if (bodyRef.current) scroll_to_range(bodyRef.current, ranges[next])
  }
  const count_text = !query ? '' : invalid ? '?/?' : ranges.length === 0 ? '0/0' : `${current + 1}/${ranges.length}`

  const on_click = (e: React.MouseEvent) => {
    const link = (e.target as HTMLElement).closest('a')
    if (!link) return
    e.preventDefault()
    const href = link.getAttribute('href') ?? ''
    if (/^https?:\/\//i.test(href)) void open_link(href)
  }
  const floating = !pinned
  const shown = revealed || typing || palette
  return (
    <div className="md-pane" ref={paneRef} onMouseMove={on_pane_move} onMouseLeave={() => { if (!pinned) schedule_hide(300) }}>
      {missing && <div className="md-missing">{missing}</div>}
      <div className={'md-toolbar' + (floating ? ' floating' : '') + (floating && shown ? ' shown' : '')}
        onMouseEnter={cancel_hide}>
        <button className={'md-pin' + (pinned ? ' on' : '')} title={pinned ? 'Unpin toolbar' : 'Pin toolbar'}
          aria-pressed={pinned} onClick={() => setPinned(p => !p)}>
          {pinned ? <PanelTop size={18} /> : <PanelTopClose size={18} />}
        </button>
        <span className="md-spacer" />
        {palette && (
          <div className="palette-slot">
            <CommandPalette drop="down" get_history={get_history} quick={quick ? '' : undefined}
              get_cwd={() => Promise.resolve(path.replace(/[\\/][^\\/]*$/, '') || null)}
              on_open={file => { setPalette(false); on_open_file(file) }} on_close={() => setPalette(false)}
              on_pick={text => { setPalette(false); on_palette_pick(text) }} />
          </div>
        )}
        <FindBox value={query} options={findOptions} count_text={count_text} invalid={invalid} input_ref={inputRef}
          on_change={setQuery} on_options={setFindOptions}
          on_next={() => go(1)} on_prev={() => go(-1)}
          on_escape={() => { setQuery(''); inputRef.current?.blur() }}
          on_focus={() => setTyping(true)} on_blur={() => setTyping(false)} />
      </div>
      <div className="markdown-body" ref={bodyRef} onClick={on_click} style={md_style(appearance, md_theme)}
        onScroll={e => { if (!holding.current) scrollTop.current = e.currentTarget.scrollTop }}
        dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  )
}
