import { useEffect, useState } from 'react'
import { SquareChevronRight, SquareTerminal } from 'lucide-react'
import { read_icon } from '../bridge'

const image_pattern = /\.(png|jpe?g|gif|ico|svg)$/i

export function ProfileIcon({ id, icon, size = 15 }: { id: string; icon?: string; size?: number }) {
  const isImage = !!icon && image_pattern.test(icon)
  const [src, setSrc] = useState('')
  useEffect(() => {
    setSrc('')
    if (!isImage) return
    let alive = true
    void read_icon(icon!).then(url => { if (alive) setSrc(url) }, () => {})
    return () => { alive = false }
  }, [icon, isImage])

  if (src) return <img className="profile-icon" src={src} width={size} height={size} alt="" />
  if (icon && !isImage) return <span className="profile-icon emoji" style={{ fontSize: size - 1 }}>{icon}</span>
  if (id === 'powershell' || id === 'pwsh') return <SquareChevronRight size={size} color="#4f9cf0" />
  return <SquareTerminal size={size} />
}
