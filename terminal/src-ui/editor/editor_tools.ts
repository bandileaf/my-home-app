import { Decoration, EditorView, MatchDecorator, ViewPlugin, foldable, foldEffect, foldService, unfoldAll, type DecorationSet, type EditorState, type ViewUpdate } from 'codemirror'

export type { Indent } from './json_tools'

const comment_mark = Decoration.mark({ class: 'ed-comment' })
const comment_matcher = new MatchDecorator({
  regexp: /"(?:[^"\\\n]|\\.)*"|\/\/.*|\/\*.*?\*\//g,
  decoration: match => match[0].startsWith('"') ? null : comment_mark,
})
export const jsonc_comments = ViewPlugin.fromClass(class {
  decorations: DecorationSet
  constructor(view: EditorView) { this.decorations = comment_matcher.createDeco(view) }
  update(update: ViewUpdate) { this.decorations = comment_matcher.updateDeco(update, this.decorations) }
}, { decorations: plugin => plugin.decorations })

export const bracket_fold = foldService.of((state: EditorState, from: number) => {
  const line = state.doc.lineAt(from)
  const open = line.text.trimEnd()
  if (!open.endsWith('{') && !open.endsWith('[')) return null
  const start = line.from + open.length
  let depth = 0
  for (let n = line.number; n <= state.doc.lines; n++) {
    const text = state.doc.line(n).text
    let quoted = false
    for (let i = n === line.number ? open.length - 1 : 0; i < text.length; i++) {
      const c = text[i]
      if (quoted) { if (c === '\\') i++; else if (c === '"') quoted = false }
      else if (c === '"') quoted = true
      else if (c === '{' || c === '[') depth++
      else if (c === '}' || c === ']') { depth--; if (depth === 0) return n === line.number ? null : { from: start, to: state.doc.line(n).from + i } }
    }
  }
  return null
})

export function fold_to_level(view: EditorView, level: number) {
  const { state } = view
  const ends: number[] = []
  const effects: unknown[] = []
  for (let n = 1; n <= state.doc.lines; n++) {
    const line = state.doc.line(n)
    while (ends.length && ends[ends.length - 1] < line.from) ends.pop()
    const range = foldable(state, line.from, line.to)
    if (!range) continue
    if (ends.length >= level) effects.push(foldEffect.of(range))
    ends.push(range.to)
  }
  unfoldAll(view)
  if (effects.length) view.dispatch({ effects })
}

export function tidy_text(text: string, tab_spaces: number, trim_end: boolean): string {
  let out = tab_spaces > 0 && text.includes('\t') ? text.split('\t').join(' '.repeat(tab_spaces)) : text
  if (trim_end) {
    let end = out.length
    while (end > 0 && /\s/.test(out[end - 1])) end--
    if (end !== out.length) out = out.slice(0, end)
  }
  return out
}
