import { useEffect, useState } from 'react'
import type { BusyStyle, BusyTone } from '../settings'

export const busy_labels: Record<BusyStyle, string> = {
  off: '끔', ring: '회전 링', wave: '점 3개 파도', pulse: '맥박 점', braille: '점자 스피너',
  bars: '막대 이퀄라이저', orbit: '궤도 점', prompt: '프롬프트 커서', breathe: '호흡 원', grid: '4칸 점멸',
}

// 점자 ⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏ 의 각 단계에서 켜지는 점 번호. 글꼴 글자 대신 점을 직접 그려 칸 가운데에 정확히 맞춘다
const braille_frames = [[1, 2, 4], [1, 4, 5], [1, 4, 5, 6], [4, 5, 6], [3, 4, 5, 6], [3, 5, 6], [2, 3, 6], [1, 2, 3, 6], [1, 2, 3], [1, 2, 3, 4]]
// 가로 2칸 x 세로 3칸 (모양에 쓰이는 점은 1~6 뿐이라 빈 줄이 없어야 가운데에 맞는다). 왼쪽 열 1 2 3, 오른쪽 열 4 5 6
const braille_cells = [1, 4, 2, 5, 3, 6]

function Braille() {
  const [frame, setFrame] = useState(0)
  useEffect(() => {
    const timer = window.setInterval(() => setFrame(f => (f + 1) % braille_frames.length), 80)
    return () => window.clearInterval(timer)
  }, [])
  const lit = braille_frames[frame]
  return <span className="braille-dots">{braille_cells.map(dot => <i key={dot} className={lit.includes(dot) ? 'on' : ''} />)}</span>
}

// 탭 아이콘 옆에 놓는 작업 중 표시. 쉬는 중에도 칸은 비워 두어 옆의 글자가 밀리지 않게 한다
export function BusyIndicator({ style, tone, active = true }: { style: BusyStyle; tone: BusyTone; active?: boolean }) {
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
  return (
    <span className="busy-slot">
      {active && <span className={`busy busy-${style} busy-tone-${tone}`} data-busy={style} title="작업 중">{parts[style]}</span>}
    </span>
  )
}
