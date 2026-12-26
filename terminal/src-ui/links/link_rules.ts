import {
  is_valid_regex, json_extensions_default, json_id, markdown_extensions_default, markdown_id, web_pattern_default,
  type LinkExeAction, type LinkRule, type LinkSettings, type LinkTarget, type LinkTrigger, type Settings,
} from '../settings'

export type CompiledRule = { rule: LinkRule; test: (text: string, file: string) => boolean }

export type ResolvedLinks = {
  trigger: LinkTrigger
  web: LinkTarget & { regex: RegExp }
  folder: LinkTarget
  exe: { action: LinkExeAction; test: (file: string) => boolean }
  rules: CompiledRule[]
}

export const is_builtin_rule = (id: string) => id === markdown_id || id === json_id

export function list_rule_extensions(settings: Settings, id: string): string[] {
  const own = settings.profiles[id]?.extensions
  if (own) return own
  return id === markdown_id ? markdown_extensions_default : json_extensions_default
}

export const format_name_pattern = (extensions: string[]) => extensions.map(e => `*.${e}`).join(', ')

export function read_rule_pattern(rule: LinkRule, settings: Settings): string {
  return is_builtin_rule(rule.id) ? format_name_pattern(list_rule_extensions(settings, rule.id)) : rule.pattern
}

function build_name_matchers(pattern: string): RegExp[] {
  return pattern.split(/[,;]/).map(part => part.trim()).filter(Boolean).map(part => {
    const source = part.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')
    return new RegExp(`^${source}$`, 'i')
  })
}

export function compile_name_test(pattern: string): (file: string) => boolean {
  const matchers = build_name_matchers(pattern)
  return file => matchers.some(m => m.test(file))
}

function compile_rule(rule: LinkRule, pattern: string): CompiledRule | null {
  if (!pattern.trim() || rule.action === 'none') return null
  if (rule.mode === 'regex') {
    if (!is_valid_regex(pattern)) return null
    const regex = new RegExp(pattern, 'i')
    return { rule, test: text => regex.test(text) }
  }
  const test_name = compile_name_test(pattern)
  return { rule, test: (_text, file) => test_name(file) }
}

export function resolve_links(settings: Settings): ResolvedLinks {
  const links = settings.links
  const web_source = is_valid_regex(links.web.pattern) ? links.web.pattern : web_pattern_default
  return {
    trigger: links.trigger,
    web: { action: links.web.action, program: links.web.program, regex: new RegExp(web_source, 'gi') },
    folder: links.folder,
    exe: { action: links.exe.action, test: compile_name_test(links.exe.pattern) },
    rules: links.rules.flatMap(rule => compile_rule(rule, read_rule_pattern(rule, settings)) ?? []),
  }
}

export const find_link_rule = (rules: CompiledRule[], text: string, file: string) =>
  rules.find(r => r.test(text, file))?.rule ?? null

export function find_link_error(links: LinkSettings): string {
  if (!is_valid_regex(links.web.pattern)) return '웹 주소 패턴이 올바른 정규식이 아닙니다.'
  if (links.web.action === 'user' && !links.web.program.trim()) return '웹 주소에 실행할 프로그램을 입력해 주세요.'
  if (links.folder.action === 'user' && !links.folder.program.trim()) return '폴더에 실행할 프로그램을 입력해 주세요.'
  for (const rule of links.rules) {
    const label = rule.name || '이름 없는 규칙'
    if (rule.mode === 'regex' && !is_valid_regex(rule.pattern)) return `'${label}' 규칙의 패턴이 올바른 정규식이 아닙니다.`
    if (rule.action === 'user' && !rule.program.trim()) return `'${label}' 규칙에 실행할 프로그램을 입력해 주세요.`
  }
  return ''
}
