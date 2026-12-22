import type { CSSProperties } from 'react'
import { EditorView, HighlightStyle, syntaxHighlighting, tags as t } from 'codemirror'
import { type TextAppearance } from '../settings'
import { find_json_theme } from '../themes'
import { is_dark, mix } from '../color'

// 편집기 색은 모두 CSS 변수로 받는다. 글꼴·색 테마가 바뀌어도 편집기를 다시 만들지 않고 변수만 바꾼다
export function editor_vars(a: TextAppearance, theme_name?: string): CSSProperties {
  const t = find_json_theme(theme_name)
  const { bg, fg } = t
  const dark = is_dark(bg)
  return {
    ['--ed-bg' as string]: bg,
    ['--ed-fg' as string]: fg,
    ['--ed-font' as string]: a.fontFamily,
    ['--ed-size' as string]: `${a.fontSize}px`,
    ['--ed-weight' as string]: String(a.fontWeight),
    ['--ed-cursor' as string]: t.cursor ?? fg,
    ['--ed-sel' as string]: t.sel ?? mix(bg, fg, .25),
    ['--ed-line' as string]: mix(bg, fg, .07),
    ['--ed-panel' as string]: mix(bg, dark ? '#ffffff' : '#000000', .08),
    ['--ed-gutter-fg' as string]: mix(fg, bg, .55),
    ['--ed-str' as string]: t.str,
    ['--ed-num' as string]: t.num,
    ['--ed-bool' as string]: t.bool,
    ['--ed-prop' as string]: t.key,
    ['--ed-com' as string]: t.com,
    ['--ed-punct' as string]: fg,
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
  '.cm-find': { backgroundColor: 'color-mix(in srgb, var(--accent, #ffae78) 30%, transparent)' },
  '.cm-find-active': { backgroundColor: 'var(--accent, #ffae78)', color: '#000' },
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
