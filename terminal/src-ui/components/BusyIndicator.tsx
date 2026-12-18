import { useEffect, useState } from 'react'
import type { BusyStyle, BusyTone } from '../settings'

export const busy_labels: Record<BusyStyle, string> = {
  off: '끔', ring: '회전 링', wave: '점 3개 파도', pulse: '맥박 점', braille: '점자 스피너',
  bars: '막대 이퀄라이저', orbit: '궤도 점', prompt: '프롬프트 커서', breathe: '호흡 원', grid: '4칸 점멸',
}

const braille_frames = ['⠋', '⠙', '⠹', '⠸', '⠼', '⠴', '⠦', '⠧', '⠇', '⠏']

function Braille() {
  const [frame, setFrame] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setFrame(f => (f + 1) % braille_frames.length), 80)
    return () => window.clearInterval(timer)
  }, [])
  return <b>{braille_frames[frame]}</b>
}

// 탭 아이콘 옆에 놓는 16px 작업 중 표시
export function BusyIndicator({ style, tone }: { style: BusyStyle; tone: BusyTone }) {
  if (style === 'off') return null
  const parts: Record<Exclude<BusyStyle, 'off'>, React.ReactNode> = {
    ring: <i />,
    wave: <><i /><i /><i /></>,
    pulse: <i />,
    braille: <Braille />,
    bars: <><i /><i /><i /></>,
    orbit: <><i /><u /></>,
    prompt: <i>&gt;</i>,
    breathe: <i />,
    grid: <><i /><i /><i /><i /></>,
  }
  return <span className={`busy busy-${style} busy-tone-${tone}`} data-busy={style} title="작업 중">{parts[style]}</span>
}
