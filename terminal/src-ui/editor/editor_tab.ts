import type { Dispatch, SetStateAction } from 'react'
import { read_text_file } from '../bridge'
import { bom_for, read_encoding, save_text } from './save_flow'
import { is_large, patch_tab, type EditorTab, type State } from '../tabs'

export function editor_handlers(tab: EditorTab, set_state: Dispatch<SetStateAction<State>>, set_loading: (text: string) => void, set_error: (text: string) => void) {
  const find_tab = (s: State) => s.tabs.find((x): x is EditorTab => x.id === tab.id && x.kind === 'editor')
  return {
    on_dirty: (dirty: boolean) => set_state(s => patch_tab(s, tab.id, { dirty })),
    on_save: async (text: string) => {
      const saved = await save_text(text, { path: tab.path, encoding: tab.encoding, eol: tab.eol, bom: tab.bom, json: true })
      if (!saved) return false
      set_state(s => patch_tab(s, tab.id, { text: saved.text, encoding: saved.encoding, bom: saved.bom, dirty: false, external: undefined, missing: '', rev: saved.text === text ? tab.rev : (tab.rev ?? 0) + 1 }))
      return true
    },
    on_encoding: (encoding: string) => set_state(s => { const t = find_tab(s); return t ? patch_tab(s, tab.id, { encoding, bom: bom_for(encoding, !!t.bom), dirty: true }) : s }),
    on_eol: (eol: 'crlf' | 'lf') => set_state(s => patch_tab(s, tab.id, { eol, dirty: true })),
    on_reopen: (encoding: string) => {
      set_loading(`${tab.name} 불러오는 중…`)
      read_text_file(tab.path, read_encoding(encoding)).then(
        file => set_state(s => patch_tab(s, tab.id, { text: file.text, eol: file.eol, bom: file.bom, encoding: encoding === 'ascii' ? 'ascii' : file.encoding, large: is_large(file.text), rev: (tab.rev ?? 0) + 1, dirty: false, external: undefined, missing: '' })),
        e => set_error(`${tab.name} 을 ${encoding} 로 다시 열지 못했습니다: ${e}`),
      ).finally(() => set_loading(''))
    },
    on_reload: () => set_state(s => { const t = find_tab(s); return t?.external === undefined ? s : patch_tab(s, tab.id, { text: t.external, rev: (t.rev ?? 0) + 1, dirty: false, external: undefined }) }),
    on_keep: () => set_state(s => { const t = find_tab(s); return t?.external === undefined ? s : patch_tab(s, tab.id, { text: t.external, external: undefined }) }),
  }
}
