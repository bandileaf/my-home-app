import type { ILink, ILinkProvider, Terminal } from '@xterm/xterm'
import { file_name } from '../path_util'
import type { LinkAction, LinkTrigger } from '../settings'
import type { FilePosition } from '../tabs'
import { find_link_rule, type ResolvedLinks } from './link_rules'

export type LinkActions = {
  read_kinds: (paths: string[]) => Promise<number[]>
  open_url: (url: string) => Promise<void>
  open_path: (path: string) => Promise<void>
  open_with: (program: string, target: string) => Promise<void>
  open_self: (path: string, at?: FilePosition) => void
  confirm_open: (path: string) => Promise<boolean>
  on_error: (text: string) => void
}

type Cell = { x: number; y: number; width: number }
type Line = { text: string; cells: Cell[] }
type Candidate = { start: number; end: number; text: string; path: string; at?: FilePosition }
type HitAction = LinkAction | 'confirm'
type Hit = { start: number; end: number; text: string; path: string | null; at?: FilePosition; action: HitAction; program: string }

const kind_file = 1
const kind_dir = 2
const max_tokens = 12
const max_region = 400
const line_suffix = /:(\d+)(?::(\d+))?$/
const quoted_path = /(["'])((?:[A-Za-z]:[\\/]|\\\\)[^"'\r\n]*?)\1/g
const plain_path_start = /(?<![A-Za-z0-9])(?:[A-Za-z]:[\\/]|\\\\[^\s\\/"'<>|*?]+[\\/])/g
const stop_chars = /["'`<>|*?]/
const closers: Record<string, string> = { ')': '(', ']': '[', '}': '{', '>': '<' }

function read_line(term: Terminal, row: number): Line | null {
  const buffer = term.buffer.active
  let first = row - 1
  while (first > 0 && buffer.getLine(first)?.isWrapped) first--
  let text = ''
  const cells: Cell[] = []
  for (let r = first; ; r++) {
    const line = buffer.getLine(r)
    if (!line || (r > first && !line.isWrapped)) break
    for (let x = 0; x < line.length; x++) {
      const cell = line.getCell(x)
      if (!cell) break
      const width = cell.getWidth()
      if (width === 0) continue
      const chars = cell.getChars() || ' '
      for (let i = 0; i < chars.length; i++) {
        text += chars[i]
        cells.push({ x, y: r + 1, width })
      }
    }
  }
  return { text, cells }
}

function count_char(text: string, char: string): number {
  return text.split(char).length - 1
}

function strip_trailing_marks(text: string): string {
  let out = text
  while (out) {
    const last = out[out.length - 1]
    const opener = closers[last]
    if ('.,;:!?\'"`'.includes(last) || (opener && count_char(out, last) > count_char(out, opener))) out = out.slice(0, -1)
    else break
  }
  return out
}

function make_candidate(start: number, text: string): Candidate {
  const suffix = line_suffix.exec(text)
  const at = suffix ? { line: Number(suffix[1]), column: suffix[2] ? Number(suffix[2]) : undefined } : undefined
  return { start, end: start + text.length, text, path: suffix ? text.slice(0, suffix.index) : text, at }
}

function list_plain_candidates(text: string, start: number): Candidate[] {
  const rest = text.slice(start, start + max_region)
  const stop = rest.search(stop_chars)
  const region = stop >= 0 ? rest.slice(0, stop) : rest
  const seen = new Set<string>()
  const out: Candidate[] = []
  let tokens = 0
  for (const token of region.matchAll(/\S+/g)) {
    if (tokens++ >= max_tokens) break
    const clean = strip_trailing_marks(region.slice(0, token.index + token[0].length))
    if (clean.length < 3 || seen.has(clean)) continue
    seen.add(clean)
    out.push(make_candidate(start, clean))
  }
  return out.reverse()
}

function overlaps(taken: [number, number][], start: number): boolean {
  return taken.some(([a, b]) => start >= a && start < b)
}

function classify_hit(candidate: Candidate, kind: number, links: ResolvedLinks): Hit | null {
  const base = { start: candidate.start, end: candidate.end, text: candidate.text, path: candidate.path, at: candidate.at }
  if (kind === kind_dir) {
    const target = links.folder
    return target.action === 'none' ? null : { ...base, action: target.action, program: target.program }
  }
  const file = file_name(candidate.path)
  if (links.exe.test(file)) return links.exe.action === 'none' ? null : { ...base, action: links.exe.action, program: '' }
  const rule = find_link_rule(links.rules, candidate.text, file)
  return rule ? { ...base, action: rule.action, program: rule.program } : null
}

async function find_links(text: string, links: ResolvedLinks, read_kinds: LinkActions['read_kinds']): Promise<Hit[]> {
  const hits: Hit[] = []
  const taken: [number, number][] = []
  if (links.web.action !== 'none') {
    for (const match of text.matchAll(links.web.regex)) {
      const clean = strip_trailing_marks(match[0])
      if (!clean) continue
      hits.push({ start: match.index, end: match.index + clean.length, text: clean, path: null, action: links.web.action, program: links.web.program })
      taken.push([match.index, match.index + match[0].length])
    }
  }
  const groups: Candidate[][] = []
  for (const match of text.matchAll(quoted_path)) {
    const start = match.index + 1
    groups.push([make_candidate(start, match[2])])
    taken.push([match.index, match.index + match[0].length])
  }
  let cursor = 0
  for (const match of text.matchAll(plain_path_start)) {
    if (match.index < cursor || overlaps(taken, match.index)) continue
    const candidates = list_plain_candidates(text, match.index)
    if (!candidates.length) continue
    groups.push(candidates)
    cursor = match.index + 1
  }
  const paths = [...new Set(groups.flat().map(c => c.path))]
  if (!paths.length) return hits
  const kinds = await read_kinds(paths)
  const kind_of = new Map(paths.map((p, i) => [p, kinds[i] ?? 0]))
  for (const group of groups) {
    const found = group.find(c => (kind_of.get(c.path) ?? 0) >= kind_file)
    if (!found) continue
    const hit = classify_hit(found, kind_of.get(found.path) ?? 0, links)
    if (hit) hits.push(hit)
  }
  return hits
}

async function run_link(hit: Hit, actions: LinkActions): Promise<void> {
  try {
    if (hit.action === 'self' && hit.path) actions.open_self(hit.path, hit.at)
    else if (hit.action === 'confirm' && hit.path) { if (await actions.confirm_open(hit.path)) await actions.open_path(hit.path) }
    else if (hit.action === 'user') await actions.open_with(hit.program, hit.path ?? hit.text)
    else if (hit.path === null) await actions.open_url(hit.text)
    else await actions.open_path(hit.path)
  } catch (e) {
    actions.on_error(`${hit.text} 을 열지 못했습니다: ${e}`)
  }
}

function is_trigger_pressed(event: MouseEvent, trigger: LinkTrigger): boolean {
  return trigger === 'click' || (trigger === 'ctrl' ? event.ctrlKey : event.altKey)
}

function build_link(hit: Hit, line: Line, read_links: () => ResolvedLinks, actions: LinkActions): ILink {
  const first = line.cells[hit.start]
  const last = line.cells[hit.end - 1]
  return {
    range: { start: { x: first.x + 1, y: first.y }, end: { x: last.x + last.width, y: last.y } },
    text: hit.text,
    activate: event => { if (is_trigger_pressed(event, read_links().trigger)) void run_link(hit, actions) },
  }
}

export function create_link_provider(term: Terminal, read_links: () => ResolvedLinks, actions: LinkActions): ILinkProvider {
  return {
    provideLinks(row, callback) {
      const line = read_line(term, row)
      if (!line || !line.text.trim()) { callback(undefined); return }
      find_links(line.text, read_links(), actions.read_kinds).then(
        hits => callback(hits.length ? hits.map(h => build_link(h, line, read_links, actions)) : undefined),
        () => callback(undefined),
      )
    },
  }
}
