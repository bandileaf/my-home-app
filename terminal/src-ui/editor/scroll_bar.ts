
export const is_near_edge = (el: Element, clientX: number) => clientX >= el.getBoundingClientRect().right - 28

type Options = {
  scrollable?: () => boolean
  held?: () => boolean
}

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
