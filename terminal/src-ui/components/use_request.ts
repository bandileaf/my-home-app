import { useEffect, useRef } from 'react'

export function use_request(counter: number, focused: boolean, run: () => void) {
  const seen = useRef(counter)
  useEffect(() => {
    if (counter === seen.current) return
    seen.current = counter
    if (!focused) return
    run()
  }, [counter, focused])
}
