import { useEffect, useRef } from 'react'
import type { Dispatch, SetStateAction } from 'react'
import { on_close_requested, on_file_changed, on_files_dropped, read_markdown, read_text_file, read_window_info, set_open_extensions, watch_file } from './bridge'
import { read_encoding } from './editor/save_flow'
import { file_kind, open_extensions, type Settings } from './settings'
import { is_document, add_editor, add_markdown, merge_disk, update_file_tab, type EditorTab, type State } from './tabs'
import { file_name, path_key, same_path } from './path_util'

type Args = {
  loaded: boolean
  settings: Settings
  state: State
  stateRef: React.MutableRefObject<State>
  setState: Dispatch<SetStateAction<State>>
  setLoading: (text: string) => void
  setError: (text: string) => void
  settle_unsaved: (tab: EditorTab) => Promise<boolean>
}

// 문서(마크다운·JSON 등) 열기와 감시: 열 수 있는 확장자를 Rust 에 알리고, 실행 인수·끌어다 놓은 파일을 탭으로 열고, 디스크에서 바뀌면 그 탭을 갱신한다.
// 창을 닫기 전에 저장하지 않은 편집 탭이 있으면 묻는다
export function use_documents({ loaded, settings, state, stateRef, setState, setLoading, setError, settle_unsaved }: Args) {
  // 열 수 있는 확장자: 설정(profiles.markdown / profiles.json)의 목록. Rust 에도 알린 뒤에, 실행할 때 넘긴 파일(family_terminal.exe 문서.md)을 연다
  const ext = open_extensions(settings)
  const extRef = useRef(ext)
  extRef.current = ext
  const extSynced = useRef(false)
  const extKey = JSON.stringify(ext)
  useEffect(() => {
    if (!loaded) return
    void set_open_extensions(ext.markdown, ext.json).then(() => {
      if (extSynced.current) return
      extSynced.current = true
      void read_window_info().then(info => info.files.filter(p => file_kind(p, extRef.current)).forEach(p => void openFile.current(p)), () => {})
    })
  }, [loaded, extKey])
  // .md 파일을 창에 끌어다 놓으면 미리보기 탭으로 열고, 파일이 바뀌면 그 탭을 갱신한다 (열람 전용)
  const openFile = useRef<(path: string) => Promise<void>>(async () => {})
  const openedPaths = useRef<string[]>([])
  openedPaths.current = state.tabs.flatMap(t => is_document(t) ? [t.path] : [])
  // 편집기 탭이 지금 쓰는 인코딩(경로 → 인코딩). 파일이 밖에서 바뀌어 다시 읽을 때 같은 인코딩으로 읽는다
  const editorEncodings = useRef<Record<string, string>>({})
  editorEncodings.current = Object.fromEntries(state.tabs.flatMap(t => t.kind === 'editor' ? [[path_key(t.path), t.encoding ?? 'utf-8']] : []))
  useEffect(() => {
    const open_file = openFile.current = async (path: string) => {
      const known = openedPaths.current.find(p => same_path(p, path))
      if (known) {
        setState(s => ({ ...s, activeId: s.tabs.find(t => is_document(t) && same_path(t.path, known))?.id ?? s.activeId }))
        return
      }
      try {
        if (file_kind(path, extRef.current) !== 'markdown') {
          setLoading(`${file_name(path)} 불러오는 중…`)
          try {
            const file = await read_text_file(path)
            await watch_file(path)
            setState(s => s.tabs.some(t => is_document(t) && same_path(t.path, path)) ? s : add_editor(s, path, file))
          } finally {
            setLoading('')
          }
          return
        }
        const text = await read_markdown(path)
        await watch_file(path)
        setState(s => s.tabs.some(t => is_document(t) && same_path(t.path, path)) ? s : add_markdown(s, path, text))
      } catch (e) {
        setError(`${path} 을 열지 못했습니다: ${e}`)
      }
    }
    // 저장하지 않은 편집 탭이 있으면 창을 닫기 전에 묻는다
    const stop_close = on_close_requested(async () => {
      for (const tab of stateRef.current.tabs.filter((t): t is EditorTab => t.kind === 'editor' && !!t.dirty)) {
        if (!await settle_unsaved(tab)) return false
      }
      return true
    })
    const stop_drop = on_files_dropped(paths => paths.filter(p => file_kind(p, extRef.current)).forEach(p => void open_file(p)))
    const stop_change = on_file_changed(path => {
      if (file_kind(path, extRef.current) !== 'markdown') {
        read_text_file(path, read_encoding(editorEncodings.current[path_key(path)] ?? 'utf-8')).then(
          file => setState(s => merge_disk(s, path, file)),
          () => setState(s => update_file_tab(s, path, { missing: '파일을 읽을 수 없습니다. 지워졌거나 이동했을 수 있습니다. 편집 중인 내용은 그대로 있습니다.' })),
        )
        return
      }
      read_markdown(path).then(
        text => setState(s => update_file_tab(s, path, { text, missing: '' })),
        () => setState(s => update_file_tab(s, path, { missing: '파일을 읽을 수 없습니다. 지워졌거나 이동했을 수 있습니다. 마지막으로 읽은 내용을 보여 줍니다.' })),
      )
    })
    return () => { stop_drop(); stop_close(); stop_change() }
  }, [])

  return { openFile }
}
