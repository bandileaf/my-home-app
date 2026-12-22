import { useState, type ReactNode } from 'react'
import { pt_range, pt_to_px, px_to_pt } from '../font_units'
import hljs from 'highlight.js'
import { ChevronDown, ChevronUp, Undo2 } from 'lucide-react'
import type { FontFamily } from '../bridge'
import { type Appearance, type TextAppearance, type CursorStyle } from '../settings'
import { code_themes, find_json_theme, find_md_theme, json_themes, md_themes } from '../themes'
import { resolve_theme } from '../terminal/appearance'
import { scheme_names, schemes } from '../terminal/theme'
import { md_style } from '../markdown/md_theme'
import { editor_vars } from '../editor/ed_theme'
import { FontCombo } from './FontCombo'

type Key = keyof Appearance | 'mdTheme' | 'jsonTheme' | 'codeTheme'

// 세 편집기(터미널·마크다운·JSON)가 같이 쓰는 속성과 줄 만들기
type CommonProps = {
  is_set: (key: Key) => boolean
  on_reset: (keys: Key[]) => void
  fonts: FontFamily[]
}

const swatch_keys = [
  'black', 'red', 'green', 'yellow', 'blue', 'magenta', 'cyan', 'white',
  'brightBlack', 'brightRed', 'brightGreen', 'brightYellow', 'brightBlue', 'brightMagenta', 'brightCyan', 'brightWhite',
] as const

function SchemeChip({ name }: { name: string }) {
  const theme = schemes[name]
  return (
    <span className="scheme-chip" style={{ background: theme.background, color: theme.foreground }}>
      <span className="scheme-grid">{swatch_keys.map(k => <i key={k} style={{ background: theme[k] }} />)}</span>
      <span className="scheme-name">{name}</span>
    </span>
  )
}

// 테마 고르기: 구성표 선택기와 같은 모양에서 색 칸 대신 테마의 배경·글자색으로 칠한 이름만 보인다 (문서 색 테마, 코드 색 테마가 같이 쓴다)
type ColorItem = { value: string; label: string; bg: string; fg: string }
function ColorPicker({ items, value, on_pick, field, title }: { items: readonly ColorItem[]; value: string; on_pick: (name: string) => void; field: string; title: string }) {
  const [open, setOpen] = useState(false)
  const chip = (t: ColorItem) => (
    <span className="scheme-chip color-chip" style={{ background: t.bg, color: t.fg }}>
      <span className="scheme-name">{t.label}</span>
    </span>
  )
  const current = items.find(t => t.value === value) ?? items[0]
  return (
    <div className="scheme-select" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOpen(false) }}>
      <button className="scheme-current" data-field={field} title={title} onClick={() => setOpen(!open)}>
        {chip(current)}<ChevronDown size={15} />
      </button>
      {open && (
        <div className="scheme-list">
          {items.map(t => (
            <button key={t.value} data-theme={t.value} className={t.value === current.value ? 'on' : ''}
              onMouseDown={e => e.preventDefault()}
              onClick={() => { on_pick(t.value); setOpen(false) }}>
              {chip(t)}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

// 색 구성표 고르기 (설정 화면과 마크다운 도구 줄이 같이 쓴다)
function SchemePicker({ value, on_pick, on_open }: { value: string; on_pick: (name: string) => void; on_open?: (open: boolean) => void }) {
  const [open, setOpen] = useState(false)
  const set_open = (v: boolean) => { setOpen(v); on_open?.(v) }
  return (
    <div className="scheme-select"
      onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget as Node)) set_open(false) }}>
      <button className="scheme-current" data-field="scheme" onClick={() => set_open(!open)}>
        <SchemeChip name={value} /><ChevronDown size={15} />
      </button>
      {open && (
        <div className="scheme-list">
          {scheme_names.map(name => (
            <button key={name} data-scheme={name} className={name === value ? 'on' : ''}
              onMouseDown={e => e.preventDefault()}
              onClick={() => { on_pick(name); set_open(false) }}>
              <SchemeChip name={name} />
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const code_samples = [
  { title: '코드 예시', lang: 'typescript', text: 'function add(a: number, b: number) {\n  return a + b // 합계\n}' },
  { title: '실행 예시', lang: 'bash', text: 'npm install\nnpm run build --silent\nclaude --resume "작업"' },
]

// JSON 편집기와 같은 색(편집기가 쓰는 변수)으로 그린 예시
function JsonPreview({ value, json_theme }: { value: TextAppearance; json_theme?: string }) {
  const c = (name: string, text: string) => <span style={{ color: `var(--ed-${name})` }}>{text}</span>
  return (
    <div className="json-preview" style={editor_vars(value, json_theme)}>
      {c('punct', '{')}{'\n  '}{c('com', '// 주석 예시')}{'\n  '}{c('prop', '"name"')}{c('punct', ': ')}{c('str', '"family"')}{c('punct', ',')}{'\n  '}
      {c('prop', '"size"')}{c('punct', ': ')}{c('num', '14')}{c('punct', ',')}{'\n  '}{c('prop', '"active"')}{c('punct', ': ')}{c('bool', 'true')}{c('punct', ',')}{'\n  '}
      {c('prop', '"tags"')}{c('punct', ': [')}{c('str', '"가나다"')}{c('punct', ', ')}{c('str', '"abc"')}{c('punct', ']')}{'\n'}{c('punct', '}')}
    </div>
  )
}

function MarkdownPreview({ value, md_theme }: { value: TextAppearance; md_theme?: string }) {
  return (
    <div className="md-preview" style={md_style(value, md_theme)}>
      <h3 style={{ color: 'var(--md-h)' }}>제목 예시</h3>
      본문 글자입니다. <a style={{ color: 'var(--md-link)' }}>링크</a>와 <code style={{ background: 'var(--md-code)' }}>code</code> 예시입니다.
      {code_samples.map(s => (
        <div key={s.title}>
          <p style={{ margin: '10px 0 4px' }}>{s.title}</p>
          <pre style={{ borderColor: 'var(--md-line)' }}><code className="hljs" dangerouslySetInnerHTML={{ __html: hljs.highlight(s.text, { language: s.lang }).value }} /></pre>
        </div>
      ))}
    </div>
  )
}

function Preview({ value }: { value: Appearance }) {
  const t = resolve_theme(value)
  const style = {
    background: t.background, color: t.foreground,
    fontFamily: value.fontFamily, fontSize: value.fontSize, fontWeight: value.fontWeight,
  }
  return (
    <pre className="preview" style={style}>
      {'Family Terminal\nC:\\> '}<span style={{ color: t.brightYellow }}>git diff</span><span style={{ color: t.brightBlack }}>{' -w'}</span>
      {'\n'}<span style={{ color: t.brightWhite }}>diff --git a/win b/win</span>
      {'\n'}<span style={{ color: t.cyan }}>@@ -1 +1 @@</span>
      {'\n'}<span style={{ color: t.red }}>{'-    Windows Console'}</span>
      {'\n'}<span style={{ color: t.green }}>{'+    Family Terminal!'}</span>
      {'\nC:\\> '}<span style={{ color: t.brightYellow }}>Write-Host</span><span style={{ color: t.blue }}>{' "한글!"'}</span>
      <span className={'preview-cursor ' + value.cursorStyle} style={{ ['--cursor' as string]: t.cursor }} />
    </pre>
  )
}

function number_or_unset(text: string): number | undefined {
  const n = Number(text)
  return text === '' || !Number.isFinite(n) ? undefined : n
}

// 입력 중인 글자는 그대로 두고, 포커스를 벗어나면 저장된 값으로 맞춘다
function NumberInput({ field, value, step, placeholder, on_commit }:
  { field: string; value: number | undefined; step: number; placeholder?: string; on_commit: (v: number | undefined) => void }) {
  const [text, setText] = useState<string | null>(null)
  return (
    <input type="number" data-field={field} step={step} placeholder={placeholder}
      value={text ?? (value === undefined ? '' : String(value))}
      onChange={e => { setText(e.target.value); on_commit(number_or_unset(e.target.value)) }}
      onBlur={() => setText(null)} />
  )
}

// "기본값으로 되돌리기" 단추와 설정 줄
function use_rows(is_set: (key: Key) => boolean, on_reset: (keys: Key[]) => void) {
  const reset = (...keys: Key[]) => keys.some(is_set) && (
    <button className="reset" title="기본값으로 되돌리기" data-reset={keys[0]}
      onClick={e => { e.stopPropagation(); on_reset(keys) }}><Undo2 size={14} /></button>
  )
  const row = (key: Key, title: string, description: string, control: ReactNode) => (
    <div className="card">
      <div className="card-text"><b>{title}{reset(key)}</b><small>{description}</small></div>
      {control}
    </div>
  )
  return { reset, row }
}

// 글꼴 스타일·크기·두께: 세 편집기가 같이 쓴다
function TextRows({ value, fonts, on_change, row, all_fonts_default, heading = true }: { heading?: boolean; value: TextAppearance; fonts: FontFamily[]; on_change: (change: Partial<TextAppearance>) => void; row: ReturnType<typeof use_rows>['row']; all_fonts_default?: boolean }) {
  return (<>
    {heading && <h2>텍스트</h2>}
    {row('fontFamily', '글꼴 스타일', '쉼표(,)로 이어 적으면 왼쪽부터 찾아 설치된 첫 글꼴을 쓰고, 그 글꼴에 없는 글자(예: 한글)만 다음 글꼴로 넘어갑니다.',
      <FontCombo value={value.fontFamily} fonts={fonts} on_change={v => on_change({ fontFamily: v })} all_fonts_default={all_fonts_default} />)}
    {row('fontSize', '글꼴 크기', '글꼴의 크기(포인트 단위)입니다.',
      <NumberInput field="fontSize" step={0.5} value={px_to_pt(value.fontSize)}
        on_commit={pt => { if (pt !== undefined && pt >= pt_range.min && pt <= pt_range.max) on_change({ fontSize: pt_to_px(pt) }) }} />)}
    {row('fontWeight', '글꼴 두께', '지정된 글꼴의 두께(스트로크 얇게 또는 굵게)를 설정합니다.',
      <select data-field="fontWeight" value={value.fontWeight} onChange={e => on_change({ fontWeight: Number(e.target.value) })}>
        <option value={300}>얇게</option><option value={400}>보통</option><option value={500}>중간</option><option value={700}>굵게</option>
      </select>)}
  </>)
}

// 터미널 프로필(그리고 전체 설정)의 모양: 색 구성표, 색 재정의, 글꼴, 커서
export function AppearanceEditor({ value, is_set, on_change, on_reset, fonts }: CommonProps & { value: Appearance; on_change: (change: Partial<Appearance>) => void }) {
  const [colorsOpen, setColorsOpen] = useState(false)
  const { reset, row } = use_rows(is_set, on_reset)
  const theme = resolve_theme(value)
  const colors: Record<'foreground' | 'background' | 'selectionBackground', { label: string; color: string | undefined }> = {
    foreground: { label: '전경', color: theme.foreground },
    background: { label: '배경', color: theme.background },
    selectionBackground: { label: '선택 배경', color: value.selectionBackground ?? schemes[value.scheme].selectionBackground },
  }
  return (
    <div className="appearance">
      <Preview value={value} />
      <h2>텍스트</h2>
      <div className="card expander">
        <div className="expander-head static">
          <div className="card-text">
            <b>색 구성표{reset('scheme', 'foreground', 'background', 'selectionBackground')}</b>
            <small>확장하여 전경, 배경 및 선택 배경을 재정의합니다.</small>
          </div>
          <SchemePicker value={value.scheme} on_pick={name => on_change({ scheme: name })} />
          <button data-field="colors" title="색 재정의" onClick={() => setColorsOpen(v => !v)}>
            {colorsOpen ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
          </button>
        </div>
        {colorsOpen && (
          <div className="expander-body colors">
            {(Object.keys(colors) as (keyof typeof colors)[]).map(key => (
              <label key={key}>
                <span>{colors[key].label}</span>
                <input type="color" data-field={key} value={colors[key].color}
                  onChange={e => on_change({ [key]: e.target.value })} />
                <code>{colors[key].color?.toUpperCase()}</code>
                {reset(key)}
              </label>
            ))}
          </div>
        )}
      </div>
      <TextRows value={value} fonts={fonts} on_change={on_change} row={row} heading={false} />
      <h2>커서</h2>
      {row('cursorStyle', '커서 모양', '입력 위치에 표시되는 커서입니다.',
        <select value={value.cursorStyle} onChange={e => on_change({ cursorStyle: e.target.value as CursorStyle })}>
          <option value="bar">막대</option><option value="block">상자</option><option value="underline">밑줄</option>
        </select>)}
    </div>
  )
}

// 마크다운 프로필의 모양: 문서·코드 블록 색 테마와 글꼴
export function MarkdownAppearanceEditor({ value, is_set, on_change, on_reset, fonts, md_theme, on_md_theme, code_theme, on_code_theme }: CommonProps & {
  value: TextAppearance; on_change: (change: Partial<TextAppearance>) => void
  md_theme: string; on_md_theme: (name: string) => void; code_theme: string; on_code_theme: (name: string) => void
}) {
  const { reset, row } = use_rows(is_set, on_reset)
  return (
    <div className="appearance">
      <div className="card expander">
        <div className="expander-head static">
          <div className="card-text">
            <b>테마{reset('mdTheme')}</b>
            <small>문서의 색 테마(왼쪽)와 코드 블록의 색 테마(오른쪽)입니다.</small>
          </div>
          <ColorPicker items={md_themes} value={find_md_theme(md_theme).value} on_pick={on_md_theme} field="mdTheme" title="문서 색 테마" />
          <ColorPicker items={code_themes} value={code_theme} on_pick={on_code_theme} field="codeTheme" title="코드 색 테마" />
        </div>
      </div>
      <MarkdownPreview value={value} md_theme={md_theme} />
      <TextRows value={value} fonts={fonts} on_change={on_change} row={row} all_fonts_default />
    </div>
  )
}

// JSON 프로필의 모양: 편집기 색 테마와 글꼴
export function JsonAppearanceEditor({ value, is_set, on_change, on_reset, fonts, json_theme, on_json_theme }: CommonProps & {
  value: TextAppearance; on_change: (change: Partial<TextAppearance>) => void
  json_theme: string; on_json_theme: (name: string) => void
}) {
  const { reset, row } = use_rows(is_set, on_reset)
  return (
    <div className="appearance">
      <JsonPreview value={value} json_theme={json_theme} />
      <h2>텍스트</h2>
      <div className="card expander">
        <div className="expander-head static">
          <div className="card-text">
            <b>테마{reset('jsonTheme')}</b>
            <small>JSON 편집기의 색 테마입니다.</small>
          </div>
          <ColorPicker items={json_themes} value={find_json_theme(json_theme).value} on_pick={on_json_theme} field="jsonTheme" title="JSON 색 테마" />
        </div>
      </div>
      <TextRows value={value} fonts={fonts} on_change={on_change} row={row} heading={false} />
    </div>
  )
}
