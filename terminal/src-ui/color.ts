// 색 계산 (#rrggbb)
function parse_hex(c: string): [number, number, number] {
  return [1, 3, 5].map(i => parseInt(c.slice(i, i + 2), 16)) as [number, number, number]
}
export function mix(a: string, b: string, t: number): string {
  const x = parse_hex(a), y = parse_hex(b)
  return '#' + x.map((v, i) => Math.round(v + (y[i] - v) * t).toString(16).padStart(2, '0')).join('')
}
export function is_dark(c: string): boolean {
  const [r, g, b] = parse_hex(c)
  return (r * 299 + g * 587 + b * 114) / 1000 < 128
}
