// 작업 중 판단: 입력/크기 변경 직후의 출력(에코, 다시 그리기)은 무시하고, 그 밖의 출력이 이어지면 작업 중으로 본다.
// 프로그램이 보낸 제목이 점자 문자로 시작하면 작업 중, ✳ 로 시작하면 쉬는 중이다 (Claude)
export function create_busy_detector(on_busy: (busy: boolean) => void) {
  let ignoreUntil = performance.now() + 2000
  let activity = false
  let titleMode: 'busy' | 'idle' | null = null
  let shown = false
  let activityTimer = 0
  let titleTimer = 0
  const refresh = () => {
    const next = titleMode === 'busy' || (titleMode !== 'idle' && activity)
    if (next === shown) return
    shown = next
    on_busy(next)
  }
  return {
    /** 이만큼(ms) 동안 들어오는 출력은 입력 에코·다시 그리기로 보고 무시한다 */
    ignore_for(ms: number) { ignoreUntil = performance.now() + ms },
    note_output() {
      if (performance.now() < ignoreUntil) return
      activity = true
      window.clearTimeout(activityTimer)
      activityTimer = window.setTimeout(() => { activity = false; refresh() }, 1500)
      refresh()
    },
    note_title(title: string) {
      const first = title.codePointAt(0) ?? 0
      window.clearTimeout(titleTimer)
      if (first >= 0x2800 && first <= 0x28ff) {
        titleMode = 'busy'
        titleTimer = window.setTimeout(() => { titleMode = null; refresh() }, 4000)
      } else titleMode = first === 0x2733 ? 'idle' : null
      refresh()
    },
    dispose() { window.clearTimeout(activityTimer); window.clearTimeout(titleTimer) },
  }
}
