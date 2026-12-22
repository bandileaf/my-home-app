import { FileCode, FileText, Settings as Gear } from 'lucide-react'
import { ProfileIcon } from './ProfileIcon'
import type { ProfileSettings } from '../settings'
import type { TabInfo } from '../tabs'

// 탭 종류에 맞는 아이콘 (탭 줄, 끌고 있는 탭 모양이 같이 쓴다)
export function TabIcon({ tab, profiles, size = 15 }: { tab: TabInfo; profiles: Record<string, ProfileSettings>; size?: number }) {
  if (tab.kind === 'settings') return <Gear size={size} />
  if (tab.kind === 'markdown') return <FileText size={size} />
  if (tab.kind === 'editor') return <FileCode size={size} />
  const own = profiles[tab.profileId]
  return <ProfileIcon id={tab.profileId} icon={own?.icon} admin={own?.admin} />
}
