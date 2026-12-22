export type Choice = 'ok' | 'no' | 'cancel'
export type ConfirmRequest = {
  message: string
  ok: string
  no?: string
  cancel?: string
  resolve: (choice: Choice) => void
}
export const confirm_event = 'app-confirm'

export function ask_choice(message: string, buttons: { ok: string; no?: string; cancel?: string }): Promise<Choice> {
  return new Promise(resolve => {
    window.dispatchEvent(new CustomEvent<ConfirmRequest>(confirm_event, { detail: { message, ...buttons, resolve } }))
  })
}

export async function confirm_box(message: string, ok = '확인'): Promise<boolean> {
  return await ask_choice(message, { ok, cancel: '취소' }) === 'ok'
}
