import { FileCode, FileText, Settings as Gear } from 'lucide-react'
import { ProfileIcon } from './ProfileIcon'
import type { ProfileSettings } from '../settings'
import type { TabInfo } from '../tabs'

export function TabIcon({ tab, profiles, size = 15 }: { tab: TabInfo; profiles: Record<string, ProfileSettings>; size?: number }) {
  if (tab.kind === 'settings') return <Gear size={size} />
  if (tab.kind === 'markdown') return <FileText size={size} />
  if (tab.kind === 'editor') return <FileCode size={size} />
  const own = profiles[tab.profileId]
  return <ProfileIcon id={tab.profileId} icon={own?.icon} admin={own?.admin} />
}
