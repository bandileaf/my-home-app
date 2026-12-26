import { useCallback, useRef, useState } from 'react'
import { VenetianMask, TrainFront } from 'lucide-react'
import type { UserSession, UserProfile } from '../types'
import type { useLiarGame } from '../games/liar/useLiarGame'
import { LiarGamePage } from '../games/liar/LiarGamePage'
import { TrainSearchPage } from '../games/train/TrainSearchPage'
import { useTestAction } from '../test_action'

type LiarHook = ReturnType<typeof useLiarGame>

interface GamesPageProps {
  session: UserSession | null
  get_profile: (id: string) => UserProfile | null
  liar_hook: LiarHook
}

type GameKey = 'liar' | 'train'

const LONG_PRESS_MS = 600

export function GamesPage({ session, get_profile, liar_hook }: GamesPageProps) {
  const [selected, set_selected] = useState<GameKey | null>(null)
  const [reset_menu_open, set_reset_menu_open] = useState(false)
  const press_timer = useRef<number | null>(null)
  const long_pressed = useRef(false)

  function start_long_press_timer(): void {
    long_pressed.current = false
    press_timer.current = window.setTimeout(() => {
      long_pressed.current = true
      set_reset_menu_open(true)
    }, LONG_PRESS_MS)
  }

  function cancel_long_press_timer(): void {
    if (press_timer.current !== null) {
      clearTimeout(press_timer.current)
      press_timer.current = null
    }
  }

  function select_game_card(key: GameKey): void {
    if (long_pressed.current) { long_pressed.current = false; return }
    set_selected(key)
  }

  useTestAction('OPEN_GAME_LIAR',  useCallback(() => select_game_card('liar'),  []))
  useTestAction('OPEN_GAME_TRAIN', useCallback(() => select_game_card('train'), []))

  async function reset_liar_game(): Promise<void> {
    await liar_hook.reset()
    set_reset_menu_open(false)
    set_selected('liar')
  }

  if (selected === 'liar') {
    return <LiarGamePage session={session} get_profile={get_profile} hook={liar_hook} on_back={() => set_selected(null)} />
  }
  if (selected === 'train') {
    return <TrainSearchPage on_back={() => set_selected(null)} />
  }

  return (
    <div className="page">
      <div className="page-head">
        <h2>게임</h2>
      </div>
      <div className="games-grid">
        <div
          className="games-card"
          onClick={() => select_game_card('liar')}
          onMouseDown={start_long_press_timer}
          onMouseUp={cancel_long_press_timer}
          onMouseLeave={cancel_long_press_timer}
          onTouchStart={start_long_press_timer}
          onTouchEnd={cancel_long_press_timer}
        >
          <VenetianMask size={32} strokeWidth={1.3} />
          <div className="games-card-title">라이어 게임</div>
          <div className="games-card-desc">제시어를 모르는 라이어를 찾아내는 파티 게임</div>
        </div>
        <div className="games-card" onClick={() => select_game_card('train')}>
          <TrainFront size={32} strokeWidth={1.3} />
          <div className="games-card-title">기차표 검색</div>
          <div className="games-card-desc">목포행 KTX·SRT 조건을 정리하고 공식 사이트로 바로 연결</div>
        </div>
      </div>

      {reset_menu_open && (
        <div className="profile-overlay" onClick={() => set_reset_menu_open(false)}>
          <div className="games-reset-menu" onClick={(e) => e.stopPropagation()}>
            <div className="games-reset-title">새 게임</div>
            <div className="games-reset-desc">라이어 게임 기록을 전부 초기화하고 새로 시작합니다. 진행 중인 라운드가 있다면 모두 사라집니다.</div>
            <div className="games-reset-actions">
              <button data-testid="games-reset-cancel-btn" className="liar-ghost-btn" onClick={() => set_reset_menu_open(false)}>취소</button>
              <button data-testid="games-reset-confirm-btn" className="liar-primary-btn" onClick={reset_liar_game}>초기화하고 시작</button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
