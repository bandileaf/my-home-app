// 글꼴 목록("A, 'B C', monospace") 의 따옴표를 한 곳에서 정리한다.
// 저장된 값에 따옴표가 있든 없든 같은 모양으로 읽히고, 필요한 이름에만 붙인다.
// CSS 에서 여러 단어 이름(Malgun Gothic)도 따옴표 없이 쓸 수 있고, 숫자로 시작하는 단어나 특수문자가 있을 때만 따옴표가 필요하다.
const is_ident = (word: string) => /^-?[A-Za-z_\u0080-\uFFFF][\w\u0080-\uFFFF-]*$/.test(word)

export const unquote_font = (name: string) => name.trim().replace(/^['"]|['"]$/g, '')
export const quote_font = (name: string) => (name.split(/\s+/).every(is_ident) ? name : `'${name}'`)

export function split_fonts(list: string): string[] {
  return list.split(',').map(unquote_font).filter(Boolean)
}

export function clean_fonts(list: string): string {
  return split_fonts(list).map(quote_font).join(', ')
}
