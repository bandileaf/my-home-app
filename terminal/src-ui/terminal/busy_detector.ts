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
