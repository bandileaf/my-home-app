import { useState, type ReactNode } from 'react'
import { ChevronDown, ChevronUp, Undo2 } from 'lucide-react'
import type { FontFamily } from '../bridge'
import type { Appearance, CursorStyle } from '../settings'
import { resolve_theme } from '../terminal/appearance'
import { scheme_names, schemes } from '../terminal/theme'
import { md_style } from '../markdown/md_theme'

type Props = {
  value: Appearance
  is_set: (key: keyof Appearance) => boolean
  on_change: (change: Partial<Appearance>) => void
  on_reset: (keys: (keyof Appearance)[]) => void
  fonts: FontFamily[]
  markdown?: boolean // 마크다운 프로필: 미리보기를 문서 모양으로, 커서 항목은 숨긴다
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

// 색 구성표 고르기 (설정 화면과 마크다운 도구 줄이 같이 쓴다)
export function SchemePicker({ value, on_pick, on_open }: { value: string; on_pick: (name: string) => void; on_open?: (open: boolean) => void }) {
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

function MarkdownPreview({ value }: { value: Appearance }) {
  return (
    <div className="md-preview" style={md_style(value)}>
      <h3 style={{ color: 'var(--md-h)' }}>제목 예시</h3>
      본문 글자입니다. <a style={{ color: 'var(--md-link)' }}>링크</a>와 <code style={{ background: 'var(--md-code)' }}>code</code> 예시입니다.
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

export function AppearanceEditor({ value, is_set, on_change, on_reset, fonts, markdown }: Props) {
  const [colorsOpen, setColorsOpen] = useState(false)
  const [fontsOpen, setFontsOpen] = useState(false)
  const [allFonts, setAllFonts] = useState(false)
  const theme = resolve_theme(value)
  const colors = {
    foreground: { label: '전경', color: theme.foreground },
    background: { label: '배경', color: theme.background },
    selectionBackground: { label: '선택 배경', color: value.selectionBackground ?? schemes[value.scheme].selectionBackground },
  }

  const reset = (...keys: (keyof Appearance)[]) => keys.some(is_set) && (
    <button className="reset" title="기본값으로 되돌리기" data-reset={keys[0]}
      onClick={e => { e.stopPropagation(); on_reset(keys) }}><Undo2 size={14} /></button>
  )
  const row = (key: keyof Appearance, title: string, description: string, control: ReactNode) => (
    <div className="card">
      <div className="card-text"><b>{title}{reset(key)}</b><small>{description}</small></div>
      {control}
    </div>
  )
  const listed = fonts.filter(f => allFonts || f.monospaced)

  return (
    <div className="appearance">
      {markdown ? <MarkdownPreview value={value} /> : <Preview value={value} />}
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
      {row('fontFamily', '글꼴 스타일', '여러 글꼴을 ASCII 쉼표로 구분하여 사용할 수 있습니다.',
        <div className="field">
          <div className="combo">
            <input type="text" data-field="fontFamily" value={value.fontFamily}
              onFocus={() => setFontsOpen(true)} onBlur={() => setFontsOpen(false)} onClick={() => setFontsOpen(true)}
              onKeyDown={e => { if (e.key === 'Escape' || e.key === 'Enter') setFontsOpen(false) }}
              onChange={e => on_change({ fontFamily: e.target.value })} />
            {fontsOpen && listed.length > 0 && (
              <ul className="combo-list">
                {listed.map(f => (
                  <li key={f.name} data-font={f.name} style={{ fontFamily: `'${f.name}'` }}
                    onMouseDown={e => e.preventDefault()}
                    onClick={() => { on_change({ fontFamily: f.name }); setFontsOpen(false) }}>{f.name}</li>
                ))}
              </ul>
            )}
          </div>
          <label className="check">
            <input type="checkbox" data-field="allFonts" checked={allFonts} onChange={e => setAllFonts(e.target.checked)} />
            모든 글꼴 표시
          </label>
        </div>)}
      {row('fontSize', '글꼴 크기', '글꼴의 크기(포인트 단위)입니다.',
        <NumberInput field="fontSize" step={0.5} value={Math.round(value.fontSize * 75) / 100}
          on_commit={pt => { if (pt !== undefined && pt >= 6 && pt <= 30) on_change({ fontSize: Math.round(pt / 0.75 * 100) / 100 }) }} />)}
      {row('fontWeight', '글꼴 두께', '지정된 글꼴의 두께(스트로크 얇게 또는 굵게)를 설정합니다.',
        <select data-field="fontWeight" value={value.fontWeight} onChange={e => on_change({ fontWeight: Number(e.target.value) })}>
          <option value={300}>얇게</option><option value={400}>보통</option><option value={500}>중간</option><option value={700}>굵게</option>
        </select>)}
      {!markdown && <>
      <h2>커서</h2>
      {row('cursorStyle', '커서 모양', '입력 위치에 표시되는 커서입니다.',
        <select value={value.cursorStyle} onChange={e => on_change({ cursorStyle: e.target.value as CursorStyle })}>
          <option value="bar">막대</option><option value="block">상자</option><option value="underline">밑줄</option>
        </select>)}
      </>}
    </div>
  )
}
