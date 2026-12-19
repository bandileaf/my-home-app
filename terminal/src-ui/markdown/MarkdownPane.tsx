import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { ChevronDown, ChevronUp, Pin, PinOff, Search, X } from 'lucide-react'
import { Marked } from 'marked'
import DOMPurify from 'dompurify'
import hljs from 'highlight.js'
import { open_link, read_markdown_image } from '../bridge'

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

function find_ranges(root: HTMLElement, query: string): Range[] {
  const needle = query.toLowerCase()
  const ranges: Range[] = []
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  for (let node = walker.nextNode(); node && ranges.length < MAX_MATCHES; node = walker.nextNode()) {
    const text = (node.nodeValue ?? '').toLowerCase()
    for (let at = text.indexOf(needle); at >= 0 && ranges.length < MAX_MATCHES; at = text.indexOf(needle, at + needle.length)) {
      const range = document.createRange()
      range.setStart(node, at)
      range.setEnd(node, at + needle.length)
      ranges.push(range)
    }
  }
  return ranges
}

function paint_matches(ranges: Range[], current: number) {
  const registry = highlights()
  const Highlight = HighlightCtor()
  if (!registry || !Highlight) return
  registry.set('md-find', new Highlight(...ranges))
  registry.set('md-find-active', new Highlight(...(ranges[current] ? [ranges[current]] : [])))
}

function clear_matches() {
  highlights()?.delete('md-find')
  highlights()?.delete('md-find-active')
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
  pinned: boolean
  on_pin: () => void
}

export function MarkdownPane({ text, path, missing, focused, searchRequest, pinned, on_pin }: Props) {
  const html = useMemo(() => render_markdown(text), [text])
  const paneRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const scrollTop = useRef(0)
  const holding = useRef(false) // 갱신 직후 사용자가 스크롤하기 전까지 원래 위치를 유지한다

  const [revealed, setRevealed] = useState(false)
  const hideTimer = useRef(0)
  const [finding, setFinding] = useState(false)
  const [query, setQuery] = useState('')
  const [ranges, setRanges] = useState<Range[]>([])
  const [current, setCurrent] = useState(0)
  const lastQuery = useRef('')
  const seenRequest = useRef(searchRequest)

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
    hideTimer.current = window.setTimeout(() => { hideTimer.current = 0; setRevealed(false) }, ms)
  }
  const on_pane_move = (e: React.MouseEvent) => {
    if (pinned) return
    const top = paneRef.current!.getBoundingClientRect().top
    if (e.clientY - top <= (revealed ? 40 : 22)) { cancel_hide(); setRevealed(true) } else schedule_hide(500)
  }
  useEffect(() => () => window.clearTimeout(hideTimer.current), [])

  // Ctrl+F: 이 탭이 포커스일 때만 찾기를 연다
  useEffect(() => {
    if (searchRequest === seenRequest.current) return
    seenRequest.current = searchRequest
    if (!focused) return
    setFinding(true)
    requestAnimationFrame(() => inputRef.current?.select())
  }, [searchRequest, focused])
  useEffect(() => { if (finding) requestAnimationFrame(() => inputRef.current?.focus()) }, [finding])

  // 일치하는 곳 찾기. 문서가 갱신되면 다시 찾고, 검색어가 바뀌면 첫 일치로 이동한다
  useEffect(() => {
    const body = bodyRef.current
    if (!finding || !query || !body) { setRanges([]); setCurrent(0); lastQuery.current = ''; return }
    const found = find_ranges(body, query)
    const changed = lastQuery.current !== query
    lastQuery.current = query
    setRanges(found)
    setCurrent(c => changed ? 0 : Math.min(c, Math.max(found.length - 1, 0)))
    if (changed && found[0]) scroll_to_range(body, found[0])
  }, [html, query, finding])
  useEffect(() => {
    if (!finding) { clear_matches(); return }
    paint_matches(ranges, current)
    return clear_matches
  }, [ranges, current, finding])

  const go = (step: number) => {
    if (ranges.length === 0) return
    const next = (current + step + ranges.length) % ranges.length
    setCurrent(next)
    if (bodyRef.current) scroll_to_range(bodyRef.current, ranges[next])
  }
  const close_find = () => { setFinding(false); setRanges([]) }

  const on_click = (e: React.MouseEvent) => {
    const link = (e.target as HTMLElement).closest('a')
    if (!link) return
    e.preventDefault()
    const href = link.getAttribute('href') ?? ''
    if (/^https?:\/\//i.test(href)) void open_link(href)
  }
  const floating = !pinned
  const shown = revealed || finding
  return (
    <div className="md-pane" ref={paneRef} onMouseMove={on_pane_move} onMouseLeave={() => { if (!pinned) schedule_hide(300) }}>
      {missing && <div className="md-missing">{missing}</div>}
      <div className={'md-toolbar' + (floating ? ' floating' : '') + (floating && shown ? ' shown' : '')}
        onMouseEnter={cancel_hide}>
        <button className={'md-pin' + (pinned ? ' on' : '')} title={pinned ? '고정 해제 (마우스를 위로 올릴 때만 표시)' : '고정 (항상 표시)'}
          aria-pressed={pinned} onClick={on_pin}>
          {pinned ? <Pin size={14} /> : <PinOff size={14} />}<span>고정</span>
        </button>
        <span className="md-spacer" />
        {finding ? (
          <>
            <input ref={inputRef} className="md-find-input" value={query} placeholder="문서에서 찾기" spellCheck={false}
              onChange={e => setQuery(e.target.value)}
              onKeyDown={e => {
                if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? -1 : 1) }
                else if (e.key === 'Escape') { e.preventDefault(); close_find() }
              }} />
            <span className="md-find-count">{query ? `${ranges.length ? current + 1 : 0}/${ranges.length}` : ''}</span>
            <button title="이전 (Shift+Enter)" disabled={ranges.length === 0} onClick={() => go(-1)}><ChevronUp size={14} /></button>
            <button title="다음 (Enter)" disabled={ranges.length === 0} onClick={() => go(1)}><ChevronDown size={14} /></button>
            <button title="닫기 (Esc)" onClick={close_find}><X size={14} /></button>
          </>
        ) : (
          <button title="찾기 (Ctrl+F)" onClick={() => setFinding(true)}><Search size={14} /><span>찾기</span></button>
        )}
      </div>
      <div className="markdown-body" ref={bodyRef} onClick={on_click}
        onScroll={e => { if (!holding.current) scrollTop.current = e.currentTarget.scrollTop }}
        dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  )
}
