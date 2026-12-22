// 스크롤바를 평소에는 숨기고, 스크롤·휠·오른쪽 가장자리에 마우스가 있을 때만 잠시 보이게 한다 (마크다운·편집기·터미널·설정 화면이 같이 쓴다).
// 보이는 상태는 요소에 'bar-on' 클래스로 나타낸다

/** 오른쪽 가장자리(28px)에 마우스가 있는가 */
export const is_near_edge = (el: Element, clientX: number) => clientX >= el.getBoundingClientRect().right - 28

type Options = {
  scrollable?: () => boolean // 스크롤할 것이 없으면 보이지 않는다 (기본: 항상 가능)
  held?: () => boolean       // 참이면 시간이 지나도 숨기지 않는다 (예: 바를 끄는 중)
}

/** 한 요소의 스크롤바 표시를 맡는다. show(ms): 그 시간 동안 보임, set_near: 가장자리에 마우스가 있는 동안은 계속 보임 */
export function create_bar(el: Element, options: Options = {}) {
  let timer = 0
  let near = false
  const show = (ms: number) => {
    if (options.scrollable && !options.scrollable()) { el.classList.remove('bar-on'); return }
    el.classList.add('bar-on')
    window.clearTimeout(timer)
    timer = window.setTimeout(() => { if (!near && !options.held?.()) el.classList.remove('bar-on') }, ms)
  }
  return {
    show,
    set_near(is_near: boolean) {
      if (is_near === near) return
      near = is_near
      show(near ? 1500 : 500)
    },
    leave() { near = false; show(300) },
    dispose() { window.clearTimeout(timer) },
  }
}

/** 요소 하나(스크롤·휠·가장자리 마우스)에 위 규칙을 붙인다. 되돌리는 함수를 돌려준다 */
export function hide_scroll_bar(body: HTMLElement): () => void {
  const bar = create_bar(body)
  const on_scroll = () => bar.show(1300)
  const on_move = (e: MouseEvent) => bar.set_near(is_near_edge(body, e.clientX))
  body.addEventListener('scroll', on_scroll)
  body.addEventListener('wheel', on_scroll, { passive: true })
  body.addEventListener('mousemove', on_move)
  body.addEventListener('mouseleave', bar.leave)
  return () => {
    body.removeEventListener('scroll', on_scroll)
    body.removeEventListener('wheel', on_scroll)
    body.removeEventListener('mousemove', on_move)
    body.removeEventListener('mouseleave', bar.leave)
    bar.dispose()
  }
}
