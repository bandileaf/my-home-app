import { write_client_log } from '../bridge'

// 입력이 깨지는 문제를 찾기 위한 진단: 한글 조합(IME)이 끝날 때 조합되지 않은 자모만 남았거나 도중에 끊기면 기록한다.
// 입력한 내용은 남기지 않고 길이만 남긴다
export function watch_ime(text_area: HTMLTextAreaElement) {
  let composing = 0
  let sent = 0
  text_area.addEventListener('compositionstart', () => { composing = performance.now(); sent = 0 })
  text_area.addEventListener('compositionupdate', () => { sent++ })
  text_area.addEventListener('compositionend', e => {
    const took = Math.round(performance.now() - composing)
    const jamo = /^[\u3131-\u318e]+$/.test(e.data ?? '')
    if (jamo || took > 3000) write_client_log(`[입력] 한글 조합 이상: 끝난 글자 ${(e.data ?? '').length}자${jamo ? ' (조합되지 않은 자모)' : ''}, 조합 ${took}ms, 갱신 ${sent}회`)
    composing = 0
  })
  text_area.addEventListener('blur', () => { if (composing) write_client_log(`[입력] 한글 조합 중 포커스를 잃음 (${Math.round(performance.now() - composing)}ms)`); composing = 0 })
}
