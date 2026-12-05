import { useEffect } from 'react'
import { listen } from '@tauri-apps/api/event'

// Lets the test-only control server (lib.rs's run_test_control, POST
// 127.0.0.1:61810/test-action) trigger a named frontend action through the
// exact same handler a real click would use. The pdf-test agent's toolset
// has no UI-automation (click/drag) capability, so this is how it exercises
// interactive UI — curl the action id, then take its own screenshot to
// verify the result actually changed on screen — instead of only reading
// logs or rendering PDFs directly. Each component registers for the id(s)
// it owns right next to the state that id affects; nothing is simulated
// separately from the real onClick path.
export function useTestAction(id: string, handler: () => void) {
  useEffect(() => {
    const unlisten = listen<string>('test-action', (event) => {
      if (event.payload === id) handler()
    })
    return () => { unlisten.then((f) => f()) }
  }, [id, handler])
}
