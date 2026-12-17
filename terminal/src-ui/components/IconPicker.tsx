import { useState } from 'react'
import { ChevronDown, ChevronUp, Undo2 } from 'lucide-react'
import { family_prefix, family_set } from './family_set'
import { format_icon_name, icon_set, lucide_prefix } from './icon_set'
import { segoe_prefix, segoe_set } from './segoe_set'
import { ProfileIcon } from './ProfileIcon'

type SetKind = 'lucide' | 'segoe' | 'family'
type Kind = 'none' | SetKind | 'emoji' | 'file'

const icon_sets: Record<SetKind, { prefix: string; names: string[] }> = {
  lucide: { prefix: lucide_prefix, names: Object.keys(icon_set) },
  segoe: { prefix: segoe_prefix, names: Object.keys(segoe_set) },
  family: { prefix: family_prefix, names: Object.keys(family_set) },
}

function detect_kind(icon: string | undefined): Kind {
  if (!icon) return 'none'
  for (const [kind, set] of Object.entries(icon_sets)) {
    if (icon.startsWith(set.prefix)) return kind as SetKind
  }
  return /\.(png|jpe?g|gif|ico|svg)$/i.test(icon) || /[\\/]/.test(icon) ? 'file' : 'emoji'
}

type Props = {
  profileId: string
  value: string | undefined
  on_change: (value: string | undefined) => void
  on_browse: () => void
}

export function IconPicker({ profileId, value, on_change, on_browse }: Props) {
  const [open, setOpen] = useState(false)
  const [kind, setKind] = useState(() => detect_kind(value))
  const [query, setQuery] = useState('')
  const [listOpen, setListOpen] = useState(false)
  const [index, setIndex] = useState(0)

  // 찾아보기로 밖에서 값이 들어오면 종류를 맞춘다
  const shown = value && detect_kind(value) !== kind ? detect_kind(value) : kind
  const set = shown in icon_sets ? icon_sets[shown as SetKind] : null
  const needle = query.replace(/[\s-]/g, '').toLowerCase()
  const names = (set?.names ?? []).filter(n => n.replace(/-/g, '').toLowerCase().includes(needle))
  const pick = (name: string | undefined) => {
    if (!name || !set) return
    on_change(set.prefix + name)
    setListOpen(false)
    setQuery('')
  }
  const change_kind = (next: Kind) => {
    setKind(next)
    if (next === 'none' || detect_kind(value) !== next) on_change(undefined)
  }
  return (
    <div className="card expander" data-card="icon">
      <div className="expander-head" onClick={() => setOpen(v => !v)}>
        <div className="card-text">
          <b>아이콘
            {value && <button className="reset" title="기본값으로 되돌리기"
              onClick={e => { e.stopPropagation(); setKind('none'); on_change(undefined) }}><Undo2 size={14} /></button>}
          </b>
          <small>프로필에 사용된 아이콘의 이모지 또는 이미지 파일 위치입니다.</small>
        </div>
        <ProfileIcon id={profileId} icon={value} size={19} />
        {open ? <ChevronUp size={17} /> : <ChevronDown size={17} />}
      </div>
      {open && (
        <div className="expander-body icon-row">
          <select data-field="iconKind" value={shown} onChange={e => change_kind(e.target.value as Kind)}>
            <option value="none">없음</option>
            <option value="lucide">Lucide icon</option>
            <option value="segoe">Segoe Fluent Icon</option>
            <option value="family">Family icon</option>
            <option value="emoji">이모지</option>
            <option value="file">파일</option>
          </select>
          {set && (
            <div className="combo">
              <input type="text" data-field="iconFilter" value={query}
                placeholder={value ? format_icon_name(value.slice(set.prefix.length)) : '입력하여 아이콘 필터링'}
                onFocus={() => setListOpen(true)} onBlur={() => setListOpen(false)}
                onClick={() => setListOpen(true)}
                onChange={e => { setQuery(e.target.value); setIndex(0); setListOpen(true) }}
                onKeyDown={e => {
                  if (e.nativeEvent.isComposing) return
                  if (e.key === 'Escape') setListOpen(false)
                  if (e.key === 'Enter') pick(names[index])
                  const step = { ArrowDown: 6, ArrowUp: -6, ArrowRight: query ? 0 : 1, ArrowLeft: query ? 0 : -1 }[e.key]
                  if (!step) return
                  e.preventDefault()
                  setListOpen(true)
                  setIndex(i => Math.min(Math.max(i + step, 0), Math.max(names.length - 1, 0)))
                }} />
              {listOpen && (
                <ul className="combo-list icon-grid">
                  {names.map((name, i) => {
                    return (
                      <li key={name} data-icon-name={name} title={format_icon_name(name)} className={i === index ? 'selected' : ''}
                        ref={i === index ? node => node?.scrollIntoView({ block: 'nearest' }) : undefined}
                        onMouseDown={e => e.preventDefault()} onClick={() => pick(name)}>
                        <ProfileIcon id={profileId} icon={set.prefix + name} size={32} />
                      </li>)
                  })}
                  {names.length === 0 && <li className="muted">일치하는 아이콘이 없습니다.</li>}
                </ul>
              )}
            </div>
          )}
          {shown === 'emoji' && (
            <input type="text" data-field="icon" value={value ?? ''} placeholder="예: 🚀"
              onChange={e => on_change(e.target.value || undefined)} />
          )}
          {shown === 'file' && (
            <div className="field-row grow">
              <input type="text" data-field="icon" value={value ?? ''} placeholder="이미지 파일 경로"
                onChange={e => on_change(e.target.value || undefined)} />
              <button className="secondary" onClick={on_browse}>찾아보기</button>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
