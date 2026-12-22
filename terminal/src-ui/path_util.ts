// Windows 경로 비교·분해. 슬래시 방향과 대소문자는 구분하지 않는다
export const path_key = (path: string) => path.replace(/\//g, '\\').toLowerCase()
export const same_path = (a: string, b: string) => path_key(a) === path_key(b)
export const file_name = (path: string) => path.split(/[\\/]/).pop() || path
export const dir_name = (path: string) => path.replace(/[\\/][^\\/]*$/, '')
