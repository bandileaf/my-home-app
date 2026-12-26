import { useEffect, useState } from 'react'
import { ChevronDown, ChevronUp, Plus, Undo2, X } from 'lucide-react'
import { clean_extensions, exe_pattern_default, is_valid_regex, link_exe_actions, web_pattern_default, type LinkAction, type LinkExeAction, type LinkMode, type LinkRule, type LinkSettings, type LinkTarget, type Settings } from '../settings'
import { is_builtin_rule, read_rule_pattern } from '../links/link_rules'

type Props = {
  settings: Settings
  on_change: (links: LinkSettings) => void
  on_extensions: (id: string, list: string[]) => void
  on_browse: (apply: (path: string) => void) => () => void
}

const action_labels: Record<LinkAction, string> = { system: '시스템 기본', self: '자체 실행', user: '사용자 지정', none: '없음' }
const mode_labels: Record<LinkMode, string> = { name: '파일 이름', regex: '정규식' }
const exe_labels: Record<LinkExeAction, string> = { system: '시스템 기본', confirm: '동작 확인', none: '없음' }
const target_actions: LinkAction[] = ['system', 'user', 'none']
const rule_actions: LinkAction[] = ['system', 'self', 'user', 'none']

function ActionSelect({ value, allowed, on_pick, testid }: { value: LinkAction; allowed: LinkAction[]; on_pick: (v: LinkAction) => void; testid: string }) {
  return (
    <select data-testid={testid} value={value} onChange={e => on_pick(e.target.value as LinkAction)}>
      {allowed.map(a => <option key={a} value={a}>{action_labels[a]}</option>)}
    </select>
  )
}

type PatternProps = { value: string; lazy?: boolean; invalid?: boolean; placeholder?: string; testid: string; on_commit: (text: string) => void }

function PatternInput({ value, lazy, invalid, placeholder, testid, on_commit }: PatternProps) {
  const [text, setText] = useState(value)
  useEffect(() => { setText(value) }, [value])
  return (
    <input type="text" className={'link-pattern' + (invalid ? ' invalid' : '')} data-testid={testid} value={text} spellCheck={false} placeholder={placeholder}
      onChange={e => { setText(e.target.value); if (!lazy) on_commit(e.target.value) }}
      onBlur={() => { if (lazy) on_commit(text) }}
      onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
  )
}

type ProgramProps = { value: string; testid: string; on_change: (program: string) => void; on_browse: (apply: (path: string) => void) => () => void }

function ProgramRow({ value, testid, on_change, on_browse }: ProgramProps) {
  return (
    <div className="link-line link-sub">
      <span className="link-label">프로그램</span>
      <input type="text" className="link-pattern" data-testid={testid} value={value} spellCheck={false}
        placeholder="예: C:\Program Files\App\app.exe  (경로는 맨 뒤에 붙고, 다른 위치는 %1)"
        onChange={e => on_change(e.target.value)} />
      <button className="secondary" onClick={on_browse(path => on_change(path.includes(' ') ? `"${path}"` : path))}>찾아보기</button>
    </div>
  )
}

export function LinkSettingsPage({ settings, on_change, on_extensions, on_browse }: Props) {
  const links = settings.links
  const set_web = (change: Partial<LinkSettings['web']>) => on_change({ ...links, web: { ...links.web, ...change } })
  const set_folder = (change: Partial<LinkTarget>) => on_change({ ...links, folder: { ...links.folder, ...change } })
  const set_exe = (change: Partial<LinkSettings['exe']>) => on_change({ ...links, exe: { ...links.exe, ...change } })
  const set_rule = (id: string, change: Partial<LinkRule>) =>
    on_change({ ...links, rules: links.rules.map(r => r.id === id ? { ...r, ...change } : r) })
  const move_rule = (index: number, delta: number) => {
    const rules = [...links.rules]
    const [item] = rules.splice(index, 1)
    rules.splice(index + delta, 0, item)
    on_change({ ...links, rules })
  }
  const add_rule = () => on_change({
    ...links,
    rules: [...links.rules, { id: crypto.randomUUID(), name: '새 규칙', pattern: '', mode: 'name', action: 'system', program: '' }],
  })
  const delete_rule = (id: string) => on_change({ ...links, rules: links.rules.filter(r => r.id !== id) })

  return (
    <>
      <h2>웹·폴더·실행 파일</h2>
      <p className="muted link-hint">웹 주소는 정규식으로, 실행 파일은 확장자 목록으로 찾습니다. 이 줄들은 아래 파일 규칙보다 먼저 적용됩니다.</p>
      <div className="card link-card">
        <div className="link-line">
          <span className="link-label">웹 주소</span>
          <PatternInput testid="edit-link-web-pattern" value={links.web.pattern} invalid={!is_valid_regex(links.web.pattern)} on_commit={pattern => set_web({ pattern })} />
          <select disabled><option>정규식</option></select>
          <ActionSelect testid="pick-link-web-action" value={links.web.action} allowed={target_actions} on_pick={action => set_web({ action })} />
          <button className="secondary link-icon" data-testid="reset-link-web-pattern" title="기본 패턴으로 되돌리기"
            disabled={links.web.pattern === web_pattern_default} onClick={() => set_web({ pattern: web_pattern_default })}><Undo2 size={15} /></button>
        </div>
        {links.web.action === 'user' && <ProgramRow testid="edit-link-web-program" value={links.web.program} on_change={program => set_web({ program })} on_browse={on_browse} />}
      </div>
      <div className="card link-card">
        <div className="link-line">
          <span className="link-label">폴더</span>
          <input type="text" className="link-pattern" value="(경로가 폴더일 때)" disabled />
          <select disabled><option>자동</option></select>
          <ActionSelect testid="pick-link-folder-action" value={links.folder.action} allowed={target_actions} on_pick={action => set_folder({ action })} />
          <span className="link-icon" />
        </div>
        {links.folder.action === 'user' && <ProgramRow testid="edit-link-folder-program" value={links.folder.program} on_change={program => set_folder({ program })} on_browse={on_browse} />}
      </div>
      <div className="card link-card">
        <div className="link-line">
          <span className="link-label">실행 파일</span>
          <PatternInput testid="edit-link-exe-pattern" value={links.exe.pattern} placeholder="예: *.exe, *.bat" on_commit={pattern => set_exe({ pattern })} />
          <select disabled><option>파일 이름</option></select>
          <select data-testid="pick-link-exe-action" value={links.exe.action} onChange={e => set_exe({ action: e.target.value as LinkExeAction })}>
            {link_exe_actions.map(a => <option key={a} value={a}>{exe_labels[a]}</option>)}
          </select>
          <button className="secondary link-icon" data-testid="reset-link-exe-pattern" title="기본 확장자로 되돌리기"
            disabled={links.exe.pattern === exe_pattern_default} onClick={() => set_exe({ pattern: exe_pattern_default })}><Undo2 size={15} /></button>
        </div>
      </div>

      <h2>파일 경로</h2>
      <p className="muted link-hint">
        규칙에 맞는 파일만 링크가 됩니다. 규칙이 없는 파일은 링크로 만들지 않습니다. 파일 이름 모드는 쉼표로 여러 개를 적고(예: *.md, *.ts),
        정규식 모드는 줄번호가 붙은 글자(a.log:12)까지 포함한 전체 경로에 적용됩니다. 위쪽 규칙이 먼저 적용되며,
        자체 실행은 클릭한 이 터미널 창에 새 탭으로 엽니다.
      </p>
      {links.rules.map((rule, index) => {
        const builtin = is_builtin_rule(rule.id)
        const invalid = rule.mode === 'regex' && !is_valid_regex(rule.pattern)
        return (
          <div className="card link-card" key={rule.id}>
            <div className="link-line">
              <span className="link-move">
                <button disabled={index === 0} data-testid={`move-link-rule-up-${rule.id}`} title="위로" onClick={() => move_rule(index, -1)}><ChevronUp size={14} /></button>
                <button disabled={index === links.rules.length - 1} data-testid={`move-link-rule-down-${rule.id}`} title="아래로" onClick={() => move_rule(index, 1)}><ChevronDown size={14} /></button>
              </span>
              <input type="text" className="link-name" data-testid={`edit-link-name-${rule.id}`} value={rule.name} placeholder="이름" onChange={e => set_rule(rule.id, { name: e.target.value })} />
              <PatternInput testid={`edit-link-pattern-${rule.id}`} value={read_rule_pattern(rule, settings)} lazy={builtin} invalid={invalid}
                placeholder={rule.mode === 'regex' ? String.raw`예: \.log$` : '예: *.md, *.ts'}
                on_commit={text => builtin ? on_extensions(rule.id, clean_extensions(text) ?? []) : set_rule(rule.id, { pattern: text })} />
              <select data-testid={`pick-link-mode-${rule.id}`} disabled={builtin} value={rule.mode} onChange={e => set_rule(rule.id, { mode: e.target.value as LinkMode })}>
                {(Object.keys(mode_labels) as LinkMode[]).map(m => <option key={m} value={m}>{mode_labels[m]}</option>)}
              </select>
              <ActionSelect testid={`pick-link-action-${rule.id}`} value={rule.action} allowed={rule_actions} on_pick={action => set_rule(rule.id, { action })} />
              <button className="secondary link-icon" data-testid={`delete-link-rule-${rule.id}`} title="규칙 삭제" onClick={() => delete_rule(rule.id)}><X size={15} /></button>
            </div>
            {rule.action === 'user' && <ProgramRow testid={`edit-link-program-${rule.id}`} value={rule.program} on_change={program => set_rule(rule.id, { program })} on_browse={on_browse} />}
          </div>
        )
      })}
      <button className="secondary action" data-testid="add-link-rule" onClick={add_rule}><Plus size={16} />규칙 추가</button>
      <p className="muted link-hint">마크다운·JSON 규칙의 패턴은 설정의 "마크다운", "JSON" 확장자 목록과 같은 값입니다. 여기서 고치면 그쪽도 함께 바뀝니다.</p>
    </>
  )
}
