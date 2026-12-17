import { useEffect, useState } from 'react'
import { SquareChevronRight, SquareTerminal } from 'lucide-react'
import { read_icon } from '../bridge'
import { family_prefix, family_set } from './family_set'
import { icon_set, lucide_prefix } from './icon_set'
import { segoe_prefix, segoe_set } from './segoe_set'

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
  if (icon?.startsWith(segoe_prefix)) {
    const glyph = segoe_set[icon.slice(segoe_prefix.length)]
    if (glyph) return <span className="profile-icon segoe" data-icon={icon} style={{ fontSize: size, width: size, height: size }}>{glyph}</span>
    return <SquareTerminal size={size} />
  }
  if (icon?.startsWith(family_prefix)) {
    const url = family_set[icon.slice(family_prefix.length)]
    if (url) return <img className="profile-icon" data-icon={icon} src={url} width={size} height={size} alt="" draggable={false} />
    return <SquareTerminal size={size} />
  }
  if (src) return <img className="profile-icon" src={src} width={size} height={size} alt="" />
  if (icon && !isImage) return <span className="profile-icon emoji" style={{ fontSize: size - 1 }}>{icon}</span>
  if (id === 'powershell' || id === 'pwsh') return <SquareChevronRight size={size} color="#4f9cf0" />
  return <SquareTerminal size={size} />
}
