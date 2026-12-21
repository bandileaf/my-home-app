import type { CSSProperties } from 'react'
import { EditorView, HighlightStyle, syntaxHighlighting, tags as t } from 'codemirror'
import type { Appearance } from '../settings'
import { is_dark, mix } from '../markdown/md_theme'
import { resolve_theme } from '../terminal/appearance'

// 편집기 색은 모두 CSS 변수로 받는다. 글꼴·색 구성표가 바뀌어도 편집기를 다시 만들지 않고 변수만 바꾼다
export function editor_vars(a: Appearance): CSSProperties {
  const th = resolve_theme(a)
  const bg = th.background ?? '#1e1e1e', fg = th.foreground ?? '#cccccc'
  const dark = is_dark(bg)
  const pick = (bright: string | undefined, normal: string | undefined, fallback: string) => (dark ? bright : normal) ?? fallback
  return {
    ['--ed-bg' as string]: bg,
    ['--ed-fg' as string]: fg,
    ['--ed-font' as string]: a.fontFamily,
    ['--ed-size' as string]: `${a.fontSize}px`,
    ['--ed-weight' as string]: String(a.fontWeight),
    ['--ed-cursor' as string]: th.cursor ?? fg,
    ['--ed-sel' as string]: th.selectionBackground ?? '#ffffff60',
    ['--ed-line' as string]: mix(bg, fg, .07),
    ['--ed-panel' as string]: mix(bg, dark ? '#ffffff' : '#000000', .08),
    ['--ed-gutter-fg' as string]: mix(fg, bg, .55),
    ['--ed-str' as string]: pick(th.brightGreen, th.green, '#6a9955'),
    ['--ed-num' as string]: pick(th.brightYellow, th.yellow, '#b5cea8'),
    ['--ed-bool' as string]: pick(th.brightBlue, th.blue, '#569cd6'),
    ['--ed-prop' as string]: pick(th.brightCyan, th.cyan, '#9cdcfe'),
    ['--ed-com' as string]: mix(fg, bg, .5),
    ['--ed-punct' as string]: mix(fg, bg, .3),
  }
}

const base_theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'var(--ed-bg)', color: 'var(--ed-fg)', fontSize: 'var(--ed-size)' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { fontFamily: 'var(--ed-font)', fontWeight: 'var(--ed-weight)', lineHeight: '1.5' },
  '.cm-cursor, .cm-dropCursor': { borderLeftColor: 'var(--ed-cursor)' },
  '.cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': { backgroundColor: 'var(--ed-sel)' },
  '.cm-activeLine': { backgroundColor: 'var(--ed-line)' },
  '.cm-gutters': { backgroundColor: 'var(--ed-bg)', color: 'var(--ed-gutter-fg)', border: 'none' },
  '.cm-activeLineGutter': { backgroundColor: 'var(--ed-line)' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--ed-panel)', color: 'var(--ed-gutter-fg)', border: '1px solid var(--ed-line)' },
  '.cm-panels': { backgroundColor: 'var(--ed-panel)', color: 'var(--ed-fg)', fontSize: '13px', fontFamily: "'Segoe UI', 'Malgun Gothic', sans-serif" },
  '.cm-panels.cm-panels-bottom': { borderTop: '1px solid var(--ed-line)' },
  '.cm-panels input, .cm-panels button': { backgroundColor: 'var(--ed-bg)', color: 'var(--ed-fg)', border: '1px solid var(--ed-line)', borderRadius: '4px' },
  '.cm-panels button': { backgroundImage: 'none', padding: '2px 8px' },
  '.cm-searchMatch': { backgroundColor: '#ffae7840' },
  '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: '#ffae78a0' },
  '.ed-comment': { color: 'var(--ed-com)', fontStyle: 'italic' },
  '.cm-matchingBracket': { backgroundColor: 'var(--ed-line)', outline: '1px solid var(--ed-gutter-fg)' },
}, { dark: true })

const highlight = HighlightStyle.define([
  { tag: [t.propertyName], color: 'var(--ed-prop)' },
  { tag: [t.string], color: 'var(--ed-str)' },
  { tag: [t.number], color: 'var(--ed-num)' },
  { tag: [t.bool, t.null, t.keyword], color: 'var(--ed-bool)' },
  { tag: [t.lineComment, t.blockComment], color: 'var(--ed-com)', fontStyle: 'italic' },
  { tag: [t.punctuation, t.separator, t.brace, t.squareBracket, t.bracket], color: 'var(--ed-punct)' },
])

export const editor_theme = [base_theme, syntaxHighlighting(highlight)]
