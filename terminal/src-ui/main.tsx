import { createRoot } from 'react-dom/client'
import { App } from './App'
import '../vendor/xterm.js/css/xterm.css'
import './styles.css'

createRoot(document.getElementById('root')!).render(<App />)
