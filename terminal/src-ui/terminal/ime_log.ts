import { write_client_log } from '../bridge'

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
