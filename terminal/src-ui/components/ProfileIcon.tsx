import { useEffect, useState } from 'react'
import { SquareChevronRight, SquareTerminal } from 'lucide-react'
import { read_icon } from '../bridge'
import { icon_set, lucide_prefix } from './icon_set'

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

  if (icon?.startsWith(lucide_prefix)) {
    const Icon = icon_set[icon.slice(lucide_prefix.length)] ?? SquareTerminal
    return <Icon size={size} data-icon={icon} />
  }
  if (src) return <img className="profile-icon" src={src} width={size} height={size} alt="" />
  if (icon && !isImage) return <span className="profile-icon emoji" style={{ fontSize: size - 1 }}>{icon}</span>
  if (id === 'powershell' || id === 'pwsh') return <SquareChevronRight size={size} color="#4f9cf0" />
  return <SquareTerminal size={size} />
}
