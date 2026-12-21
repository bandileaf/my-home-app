/** 스크롤바를 평소에는 숨기고, 스크롤·휠·오른쪽 가장자리에 마우스가 있을 때만 잠시 보인다 (마크다운·터미널·설정 화면과 같은 규칙). 되돌리는 함수를 돌려준다 */
export function hide_scroll_bar(body: HTMLElement): () => void {
  let timer = 0
  let near = false
  const show = (ms: number) => {
    body.classList.add('bar-on')
    window.clearTimeout(timer)
    timer = window.setTimeout(() => { if (!near) body.classList.remove('bar-on') }, ms)
  }
  const on_scroll = () => show(1300)
  const on_move = (e: MouseEvent) => {
    const is_near = e.clientX >= body.getBoundingClientRect().right - 28
    if (is_near === near) return
    near = is_near
    show(near ? 1500 : 500)
  }
  const on_leave = () => { near = false; show(300) }
  body.addEventListener('scroll', on_scroll)
  body.addEventListener('wheel', on_scroll, { passive: true })
  body.addEventListener('mousemove', on_move)
  body.addEventListener('mouseleave', on_leave)
  return () => {
    body.removeEventListener('scroll', on_scroll)
    body.removeEventListener('wheel', on_scroll)
    body.removeEventListener('mousemove', on_move)
    body.removeEventListener('mouseleave', on_leave)
    window.clearTimeout(timer)
  }
}
