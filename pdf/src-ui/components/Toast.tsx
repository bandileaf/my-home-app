import { useEffect } from 'react'
import { X } from 'lucide-react'

interface ToastProps {
  message: string | null
  onDismiss: () => void
}

const AUTO_DISMISS_MS = 5000

// 인쇄/저장/검색처럼 "지금 보던 문서는 멀쩡한데 이 동작만 실패"한 경우를 위한
// 팝업. 전에는 이런 에러도 Viewer의 전체 화면 에러로 띄워서 보던 페이지가
// 통째로 지워졌었는데, 그 대신 화면 한쪽에 잠깐 떴다 사라지는 걸로 바꿨다.
export function Toast({ message, onDismiss }: ToastProps) {
  useEffect(() => {
    if (!message) return
    const id = setTimeout(onDismiss, AUTO_DISMISS_MS)
    return () => clearTimeout(id)
  }, [message, onDismiss])

  if (!message) return null

  return (
    <div className="pdf-toast">
      <span className="pdf-toast-message">{message}</span>
      <button className="pdf-toast-close" onClick={onDismiss} title="Dismiss">
        <X size={14} />
      </button>
    </div>
  )
}
