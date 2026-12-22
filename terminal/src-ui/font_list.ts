const is_ident = (word: string) => /^-?[A-Za-z_\u0080-\uFFFF][\w\u0080-\uFFFF-]*$/.test(word)

export const unquote_font = (name: string) => name.trim().replace(/^['"]|['"]$/g, '')
export const quote_font = (name: string) => (name.split(/\s+/).every(is_ident) ? name : `'${name}'`)

export function split_fonts(list: string): string[] {
  return list.split(',').map(unquote_font).filter(Boolean)
}

export function clean_fonts(list: string): string {
  return split_fonts(list).map(quote_font).join(', ')
}
