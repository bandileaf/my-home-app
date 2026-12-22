// 앱 안에서 그리는 확인창. 운영체제 기본 창 대신 앱 테마에 맞는 창을 쓴다 (그리는 곳은 components/ConfirmHost.tsx)
export type Choice = 'ok' | 'no' | 'cancel'
export type ConfirmRequest = {
  message: string
  ok: string              // 진행 버튼 (Enter)
  no?: string             // 둘째 선택(예: 저장 안 함). 없으면 버튼을 두지 않는다
  cancel?: string         // 취소 버튼. Esc·바깥 클릭도 취소다
  resolve: (choice: Choice) => void
}
export const confirm_event = 'app-confirm'

export function ask_choice(message: string, buttons: { ok: string; no?: string; cancel?: string }): Promise<Choice> {
  return new Promise(resolve => {
    window.dispatchEvent(new CustomEvent<ConfirmRequest>(confirm_event, { detail: { message, ...buttons, resolve } }))
  })
}

/** 진행할지 묻는다. 취소·Esc 면 false */
export async function confirm_box(message: string, ok = '확인'): Promise<boolean> {
  return await ask_choice(message, { ok, cancel: '취소' }) === 'ok'
}
