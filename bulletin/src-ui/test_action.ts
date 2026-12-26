import { useEffect } from 'react'
import { listen } from '@tauri-apps/api/event'

export function useTestAction(id: string, handler: () => void) {
  useEffect(() => {
    const unlisten = listen<string>('test-action', (event) => {
      if (event.payload === id) handler()
    })
    return () => { unlisten.then((f) => f()) }
  }, [id, handler])
}
