import { code_theme_default, code_themes } from '../themes'

const sheets = import.meta.glob('../../vendor/highlight.js/styles/*.css', { query: '?inline', import: 'default' }) as Record<string, () => Promise<string>>
const style_id = 'md-code-theme'

export async function apply_code_theme(name: string | undefined): Promise<void> {
  const wanted = code_themes.some(t => t.value === name) ? name! : code_theme_default
  const load = sheets[`../../vendor/highlight.js/styles/${wanted}.css`]
  if (!load) return
  const css = await load()
  let el = document.getElementById(style_id)
  if (!el) {
    el = document.createElement('style')
    el.id = style_id
    document.head.appendChild(el)
  }
  if (el.dataset.theme !== wanted) { el.textContent = css; el.dataset.theme = wanted }
}
