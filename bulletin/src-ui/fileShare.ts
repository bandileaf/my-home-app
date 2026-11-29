// 채팅/알림장이 공통으로 쓰는 P2P 파일공유 마커 — 실제 파일은 DB에 저장되지 않고,
// 전송자 기기의 컨트롤 서버(:61799)에서 다운로드 시점에 직접 스트리밍된다.
export const FILE_PREFIX = '[[FILE]]'

export interface FileMeta {
  id: string
  name: string
  size: number
}

export function decode_file_message(text: string): FileMeta | null {
  if (!text.startsWith(FILE_PREFIX)) return null
  try { return JSON.parse(text.slice(FILE_PREFIX.length)) } catch { return null }
}

export function format_file_size(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`
}

// 알림장 파일공유 공지: 제목 + 파일 목록. 게시 후에도 같은 공지에 파일을 이어서 추가할 수 있다.
export const FILES_PREFIX = '[[FILES]]'

export interface DownloadRecord {
  fileId: string
  userId: string
  downloadedAt: number
}

export interface FileShareMeta {
  title: string
  files: FileMeta[]
  downloads?: DownloadRecord[]
}

export function decode_file_share(text: string): FileShareMeta | null {
  if (!text.startsWith(FILES_PREFIX)) return null
  try { return JSON.parse(text.slice(FILES_PREFIX.length)) } catch { return null }
}
