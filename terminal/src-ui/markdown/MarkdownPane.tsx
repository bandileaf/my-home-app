import { useEffect, useLayoutEffect, useMemo, useRef } from 'react'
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

type Props = { text: string; path: string; missing: string }

export function MarkdownPane({ text, path, missing }: Props) {
  const html = useMemo(() => render_markdown(text), [text])
  const bodyRef = useRef<HTMLDivElement>(null)
  const scrollTop = useRef(0)
  const holding = useRef(false) // 갱신 직후 사용자가 스크롤하기 전까지 원래 위치를 유지한다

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

  const on_click = (e: React.MouseEvent) => {
    const link = (e.target as HTMLElement).closest('a')
    if (!link) return
    e.preventDefault()
    const href = link.getAttribute('href') ?? ''
    if (/^https?:\/\//i.test(href)) void open_link(href)
  }
  return (
    <>
      {missing && <div className="md-missing">{missing}</div>}
      <div className="markdown-body" ref={bodyRef} onClick={on_click}
        onScroll={e => { if (!holding.current) scrollTop.current = e.currentTarget.scrollTop }}
        dangerouslySetInnerHTML={{ __html: html }} />
    </>
  )
}
