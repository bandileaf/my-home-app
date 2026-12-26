import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Send, VenetianMask } from 'lucide-react'
import type { UserSession, UserProfile } from '../../types'
import type { useLiarGame } from './useLiarGame'

type LiarHook = ReturnType<typeof useLiarGame>

interface LiarGamePageProps {
  session: UserSession | null
  get_profile: (id: string) => UserProfile | null
  hook: LiarHook
  on_back: () => void
}

function get_profile_name(get_profile: (id: string) => UserProfile | null, id: string): string {
  const p = get_profile(id)
  return p?.alias || p?.hostname || `?(${id.slice(0, 6)})`
}

export function LiarGamePage({ session, get_profile, hook, on_back }: LiarGamePageProps) {
  const { room, error, messages } = hook
  const [text, set_text] = useState('')
  const bottom_ref = useRef<HTMLDivElement>(null)
  const my_id = session?.userId

  useEffect(() => {
    hook.enter()
    return () => { hook.leave() }
  }, [])

  useEffect(() => {
    bottom_ref.current?.scrollIntoView({ behavior: 'instant' })
  }, [messages, room?.phase])

  function send_text(): void {
    const trimmed = text.trim()
    if (!trimmed || !room) return
    set_text('')
    hook.send_message(trimmed)
  }

  function get_banner_text(): string {
    if (!room) return ''
    if (room.phase === 'waiting') {
      return room.participants.length < room.minPlayers
        ? `${room.minPlayers}명 이상 모이면 시작할 수 있습니다 (${room.participants.length}/${room.minPlayers})`
        : `${room.participants.length}명이 모였습니다. 게임시작을 눌러주세요`
    }
    if (room.phase === 'playing') {
      if (!room.isPlayer) return '게임이 진행 중입니다. 끝나면 게임시작을 누를 수 있습니다'
      return room.yourRole === 'liar' ? '당신은 라이어 입니다' : `제시어는 "${room.word}" 입니다`
    }
    return `제시어: ${room.word}`
  }

  const my_vote = room?.votes.find(v => v.userId === my_id)
  const is_playing = room?.phase === 'playing'
  const can_vote = !!room && is_playing && room.isPlayer && !my_vote?.confirmed
  const vote_count = (id: string) => room?.votes.filter(v => v.targetUserId === id).length ?? 0
  const show_chat = !!room && room.phase !== 'waiting' && (room.isPlayer || room.phase === 'ended')
  const found = room?.result === 'citizens_win'
  const liar_name = room?.liarUserId ? get_profile_name(get_profile, room.liarUserId) : '?'

  return (
    <div className="page">
      <div className="page-head">
        <button data-testid="back-liar-btn" className="liar-back-btn" onClick={on_back}><ArrowLeft size={18} /> 게임 목록</button>
        <h2><VenetianMask size={22} style={{ verticalAlign: 'middle', marginRight: 8 }} />라이어 게임</h2>
      </div>

      {error && <div data-testid="liar-error" className="chat-error-banner">{error}</div>}
      {!room && !error && <div className="menu-empty">참가 중...</div>}

      {room && (
        <div className="liar-panel">
          <div className={`liar-reveal-card ${room.yourRole === 'liar' && is_playing ? 'is-liar' : ''}`}>
            <div data-testid="liar-banner" className="liar-reveal-text">{get_banner_text()}</div>
          </div>

          <div className="liar-room-row-layout">
            <div className="liar-chat-col">
              <div className="chat-messages">
                {!show_chat && <div className="liar-chat-empty">게임이 시작되면 참가자끼리 대화할 수 있어요.</div>}
                {show_chat && messages.length === 0 && (
                  <div className="liar-chat-empty">대화를 나누며 라이어를 찾아보세요.</div>
                )}
                {show_chat && messages.map(m => {
                  const is_mine = m.userId === my_id
                  return (
                    <div key={m.id} className={`chat-row ${is_mine ? 'chat-row-mine' : 'chat-row-other'}`}>
                      <div className="liar-chat-msg-col">
                        {!is_mine && <span className="liar-chat-sender">{get_profile_name(get_profile, m.userId)}</span>}
                        <div className={`chat-bubble ${is_mine ? 'chat-bubble-mine' : 'chat-bubble-other'}`}>{m.text}</div>
                      </div>
                    </div>
                  )
                })}
                {room.phase === 'ended' && (
                  <div data-testid="liar-result" className={`liar-chat-empty ${found ? 'liar-result-win' : 'liar-result-lose'}`}>
                    {found ? '라이어를 찾았습니다.' : `라이어를 찾지 못했습니다. 라이어: ${liar_name}`}
                  </div>
                )}
                <div ref={bottom_ref} />
              </div>
              <div className="chat-input-row">
                <input
                  data-testid="input-liar-chat"
                  className="chat-input"
                  placeholder={room.isPlayer && is_playing ? '참가자끼리만 보이는 대화...' : '게임 중인 참가자만 대화할 수 있어요'}
                  disabled={!room.isPlayer || !is_playing}
                  value={text}
                  onChange={(e) => set_text(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') send_text() }}
                />
                <button data-testid="send-liar-chat-btn" className="chat-send-btn" disabled={!room.isPlayer || !is_playing} onClick={send_text}><Send size={20} /></button>
              </div>
            </div>

            <div className="liar-participant-col">
              <div className="liar-room-list-title">참가자 ({room.participants.length})</div>
              {room.participants.map(p => {
                const selectable = can_vote && p.userId !== my_id && p.inRound
                const selected = is_playing && my_vote?.targetUserId === p.userId
                const done = is_playing && room.votes.find(v => v.userId === p.userId)?.confirmed
                return (
                  <div
                    key={p.userId}
                    data-testid={`select-liar-vote-${p.userId}`}
                    className={`liar-room-row ${selectable ? 'selectable' : ''} ${selected ? 'selected' : ''}`}
                    onClick={() => { if (selectable) hook.select_vote(p.userId) }}
                  >
                    <span>{get_profile_name(get_profile, p.userId)}{p.userId === my_id ? ' (나)' : ''}</span>
                    {is_playing && p.inRound && (
                      <span className="liar-vote-counter">{vote_count(p.userId)}표{done ? ' · 완료' : ''}</span>
                    )}
                    {is_playing && !p.inRound && <span className="liar-vote-counter">관전</span>}
                    {room.phase === 'ended' && <span className="liar-vote-counter">{vote_count(p.userId)}표</span>}
                  </div>
                )
              })}

              {is_playing && room.isPlayer && (
                <button
                  data-testid="confirm-liar-vote-btn"
                  className="liar-primary-btn liar-vote-submit-btn"
                  disabled={!my_vote || my_vote.confirmed}
                  onClick={() => hook.confirm_vote()}
                >{my_vote?.confirmed ? '투표 완료됨 (다른 사람 대기 중)' : '투표 완료'}</button>
              )}
              {!is_playing && (
                <button
                  data-testid="start-liar-game-btn"
                  className="liar-primary-btn liar-vote-submit-btn"
                  disabled={!room.canStart}
                  onClick={() => hook.start()}
                >게임시작</button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
