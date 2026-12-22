export const path_key = (path: string) => path.replace(/\//g, '\\').toLowerCase()
export const same_path = (a: string, b: string) => path_key(a) === path_key(b)
export const file_name = (path: string) => path.split(/[\\/]/).pop() || path
export const dir_name = (path: string) => path.replace(/[\\/][^\\/]*$/, '')
