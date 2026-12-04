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
