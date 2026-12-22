import { createRoot } from 'react-dom/client'
import { App } from './App'
import { create_shortcuts, ShortcutContext } from './shortcuts'
import '../vendor/xterm.js/css/xterm.css'
import './styles.css'

document.addEventListener('contextmenu', e => {
  const t = e.target as HTMLElement | null
  if (!t?.closest('input, textarea')) e.preventDefault()
})

createRoot(document.getElementById('root')!).render(
  <ShortcutContext.Provider value={create_shortcuts()}><App /></ShortcutContext.Provider>
)
