import { useEffect, useState } from 'react'
import { SquareChevronRight, SquareTerminal } from 'lucide-react'
import { read_icon } from '../bridge'
import admin_powershell from '../assets/admin/powershell.svg?url'
import admin_terminal from '../assets/admin/terminal.svg?url'
import { family_prefix, family_set } from './family_set'
import { icon_set, lucide_prefix } from './icon_set'
import { segoe_prefix, segoe_set } from './segoe_set'

const admin_red = '#e5484d'
// 관리자 프로필은 PowerShell 과 터미널 아이콘만 빨간색으로 바꾼다
const admin_family: Record<string, string> = { powershell: admin_powershell, terminal: admin_terminal }

const image_pattern = /\.(png|jpe?g|gif|ico|svg)$/i

export function ProfileIcon({ id, icon, size = 15, admin = false }: { id: string; icon?: string; size?: number; admin?: boolean }) {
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
    const name = icon.slice(family_prefix.length)
    const url = (admin && admin_family[name]) || family_set[name]
    if (url) return <img className="profile-icon" data-icon={icon} src={url} width={size} height={size} alt="" draggable={false} />
    return <SquareTerminal size={size} />
  }
  if (src) return <img className="profile-icon" src={src} width={size} height={size} alt="" />
  if (icon && !isImage) return <span className="profile-icon emoji" style={{ fontSize: size - 1, width: size, height: size }}>{icon}</span>
  if (id === 'powershell' || id === 'pwsh') return <SquareChevronRight size={size} color={admin ? admin_red : '#4f9cf0'} data-admin={admin || undefined} />
  return <SquareTerminal size={size} color={admin ? admin_red : undefined} data-admin={admin || undefined} />
}
