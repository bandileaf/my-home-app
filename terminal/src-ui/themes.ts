
type MdTheme = { value: string; label: string; dark: boolean; bg: string; fg: string; link: string; line: string; code: string; pre: string; dim: string; sel: string; h?: string; codeFg?: string }
export const md_themes: MdTheme[] = [
  { value: 'github-light', label: 'GitHub Light', dark: false, bg: '#ffffff', fg: '#1f2328', link: '#0969da', line: '#d1d9e0', code: '#818b981f', pre: '#f6f8fa', dim: '#59636e', sel: '#0969da33' },
  { value: 'github-dark', label: 'GitHub Dark', dark: true, bg: '#0d1117', fg: '#f0f6fc', link: '#4493f8', line: '#3d444d', code: '#656c7633', pre: '#151b23', dim: '#9198a1', sel: '#4493f84d' },
  { value: 'github-dark-dimmed', label: 'GitHub Dark Dimmed', dark: true, bg: '#212830', fg: '#f0f6fc', link: '#478be6', line: '#3d444d', code: '#656c7633', pre: '#262c36', dim: '#9198a1', sel: '#478be64d' },
  { value: 'github-dark-high-contrast', label: 'GitHub Dark High Contrast', dark: true, bg: '#010409', fg: '#ffffff', link: '#74b9ff', line: '#b7bdc8', code: '#212830', pre: '#151b23', dim: '#b7bdc8', sel: '#74b9ff4d' },
  { value: 'github-light-high-contrast', label: 'GitHub Light High Contrast', dark: false, bg: '#ffffff', fg: '#0e1116', link: '#0349b4', line: '#454c54', code: '#818b981f', pre: '#f6f8fa', dim: '#4b535d', sel: '#0349b433' },
  { value: 'vscode-light', label: 'VS Code Light', dark: false, bg: '#ffffff', fg: '#333333', link: '#2980b9', line: '#dddddd', code: '#0000000d', pre: '#f8f8f8', dim: '#777777', sel: '#add6ff', codeFg: '#c0392b' },
  { value: 'material-dark', label: 'Material Dark', dark: true, bg: '#1e1e1e', fg: '#abb2bf', link: '#61afef', line: '#2c323c', code: '#2c323c', pre: '#2c323c', dim: '#5c6370', sel: '#3e4451', h: '#e06c75', codeFg: '#90c378' },
]
export const md_theme_default = 'github-dark'
export function find_md_theme(name: string | undefined): MdTheme {
  return md_themes.find(t => t.value === name) ?? md_themes.find(t => t.value === md_theme_default)!
}
type JsonTheme = { value: string; label: string; dark: boolean; bg: string; fg: string; key: string; str: string; num: string; bool: string; com: string; cursor?: string; sel?: string }
export const json_themes: JsonTheme[] = [
  { value: 'vscode-2026-dark', label: 'VS Code Dark', dark: true, bg: '#121314', fg: '#bbbebf', key: '#7ee787', str: '#a5d6ff', num: '#b5cea8', bool: '#569cd6', com: '#8b949e', cursor: '#bbbebf', sel: '#276782dd' },
  { value: 'vscode-dark', label: 'VS Code Dark+', dark: true, bg: '#1e1e1e', fg: '#d4d4d4', key: '#9cdcfe', str: '#ce9178', num: '#b5cea8', bool: '#569cd6', com: '#6a9955' },
  { value: 'vscode-light', label: 'VS Code Light+', dark: false, bg: '#ffffff', fg: '#000000', key: '#0451a5', str: '#a31515', num: '#098658', bool: '#0000ff', com: '#008000' },
  { value: 'github-dark', label: 'GitHub Dark', dark: true, bg: '#24292e', fg: '#e1e4e8', key: '#79b8ff', str: '#9ecbff', num: '#79b8ff', bool: '#79b8ff', com: '#6a737d', cursor: '#c8e1ff', sel: '#3392ff44' },
  { value: 'github-light', label: 'GitHub Light', dark: false, bg: '#ffffff', fg: '#24292e', key: '#005cc5', str: '#032f62', num: '#005cc5', bool: '#005cc5', com: '#6a737d', cursor: '#044289', sel: '#0366d625' },
  { value: 'one-dark-pro', label: 'One Dark Pro', dark: true, bg: '#282c34', fg: '#abb2bf', key: '#e06c75', str: '#98c379', num: '#d19a66', bool: '#56b6c2', com: '#7f848e', cursor: '#528bff', sel: '#67769660' },
  { value: 'monokai', label: 'Monokai', dark: true, bg: '#272822', fg: '#f8f8f2', key: '#66d9ef', str: '#cfcfc2', num: '#ae81ff', bool: '#ae81ff', com: '#88846f', cursor: '#f8f8f0', sel: '#878b9180' },
  { value: 'solarized-light', label: 'Solarized Light', dark: false, bg: '#fdf6e3', fg: '#657b83', key: '#859900', str: '#2aa198', num: '#d33682', bool: '#b58900', com: '#93a1a1', cursor: '#657b83', sel: '#eee8d5' },
]
export const json_theme_default = 'vscode-2026-dark'
export function find_json_theme(name: string | undefined): JsonTheme {
  return json_themes.find(t => t.value === name) ?? json_themes.find(t => t.value === json_theme_default)!
}
export const code_themes = [
  { value: 'github-dark', label: 'GitHub Dark', dark: true, bg: '#0d1117', fg: '#c9d1d9' },
  { value: 'atom-one-dark', label: 'Atom One Dark', dark: true, bg: '#282c34', fg: '#abb2bf' },
  { value: 'monokai', label: 'Monokai', dark: true, bg: '#272822', fg: '#dddddd' },
  { value: 'nord', label: 'Nord', dark: true, bg: '#2e3440', fg: '#d8dee9' },
  { value: 'vs2015', label: 'Visual Studio 2015', dark: true, bg: '#1e1e1e', fg: '#dcdcdc' },
  { value: 'tokyo-night-dark', label: 'Tokyo Night', dark: true, bg: '#1a1b26', fg: '#9aa5ce' },
  { value: 'github', label: 'GitHub', dark: false, bg: '#ffffff', fg: '#24292e' },
  { value: 'atom-one-light', label: 'Atom One Light', dark: false, bg: '#fafafa', fg: '#383a42' },
  { value: 'vs', label: 'Visual Studio', dark: false, bg: '#ffffff', fg: '#000000' },
  { value: 'intellij-light', label: 'IntelliJ Light', dark: false, bg: '#ffffff', fg: '#000000' },
] as const
export const code_theme_default = 'github-dark'
