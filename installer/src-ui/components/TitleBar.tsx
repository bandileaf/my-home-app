import { getCurrentWindow } from '@tauri-apps/api/window'
import { Download, Minus, Square, X } from 'lucide-react'

export default function TitleBar() {
  const win = getCurrentWindow()
  return (
    <div className="titlebar" data-tauri-drag-region>
      <div className="titlebar-name" data-tauri-drag-region>
        <Download size={16} color="var(--accent)" />
        <span>Family Installer</span>
      </div>
      <div className="titlebar-controls">
        <button aria-label="최소화" onClick={() => win.minimize()}><Minus size={14} /></button>
        <button aria-label="최대화" onClick={() => win.toggleMaximize()}><Square size={12} /></button>
        <button aria-label="닫기" className="close" onClick={() => win.close()}><X size={14} /></button>
      </div>
    </div>
  )
}
