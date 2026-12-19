import { useMemo } from 'react'
import { Marked } from 'marked'
import DOMPurify from 'dompurify'
import hljs from 'highlight.js'
import { open_link } from '../bridge'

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

export function render_markdown(text: string): string {
  // 열람 전용이다. 문서에 섞인 스크립트·이벤트 속성은 정화 단계에서 제거한다
  return DOMPurify.sanitize(parser.parse(text, { async: false }))
}

export function MarkdownPane({ text }: { text: string }) {
  const html = useMemo(() => render_markdown(text), [text])
  const on_click = (e: React.MouseEvent) => {
    const link = (e.target as HTMLElement).closest('a')
    if (!link) return
    e.preventDefault()
    const href = link.getAttribute('href') ?? ''
    if (/^https?:\/\//i.test(href)) void open_link(href)
  }
  return <div className="markdown-body" onClick={on_click} dangerouslySetInnerHTML={{ __html: html }} />
}
