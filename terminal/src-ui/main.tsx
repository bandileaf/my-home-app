import { createRoot } from 'react-dom/client'
import { App } from './App'
import { create_shortcuts, ShortcutContext } from './shortcuts'
import '../vendor/xterm.js/css/xterm.css'
import './styles.css'

// 탭·제목줄 등 어디서든 브라우저 기본 오른쪽 클릭 메뉴(뒤로/새로 고침/검사 등)가 나오지 않게 한다. 입력칸은 복사·붙여넣기 메뉴를 남긴다
document.addEventListener('contextmenu', e => {
  const t = e.target as HTMLElement | null
  if (!t?.closest('input, textarea')) e.preventDefault()
})

createRoot(document.getElementById('root')!).render(
  <ShortcutContext.Provider value={create_shortcuts()}><App /></ShortcutContext.Provider>
)
