import { useEffect, useRef } from 'react'

// "카운터 값이 바뀔 때마다 한 번 실행" 요청(찾기·팔레트·키 바인딩 동작)을 받는다.
// 요청은 모든 탭에 전달되지만 포커스된 탭만 실행하고, 포커스가 없을 때 온 요청은 버린다 (나중에 포커스가 와도 실행하지 않는다)
export function use_request(counter: number, focused: boolean, run: () => void) {
  const seen = useRef(counter)
  useEffect(() => {
    if (counter === seen.current) return
    seen.current = counter
    if (!focused) return
    run()
  }, [counter, focused])
}
