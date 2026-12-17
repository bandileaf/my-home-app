// Split 모드 배치: 1=[1], 2=[2], 3=[2,1], 4=[2,2], 5=[3,2], 6=[3,3], 7=[3,2,2] ...
export function count_rows(total: number): number[] {
  if (total <= 0) return []
  const rows = total <= 2 ? 1 : Math.ceil(total / Math.ceil(Math.sqrt(total)))
  return Array.from({ length: rows }, (_, i) => Math.floor(total / rows) + (i < total % rows ? 1 : 0))
}

export type Side = 'top' | 'bottom' | 'left' | 'right'
// dock: 한 칸이 한 변을 통째로 차지하고 rows/cols 는 나머지 칸들의 배치. outer 는 [위 또는 왼쪽, 아래 또는 오른쪽] 비중
export type Dock = { side: Side; outer: [number, number] }
export type Weights = { total: number; rows: number[]; cols: number[][]; dock?: Dock }
export type Rect = { left: number; top: number; width: number; height: number }
export type Sash = { axis: 'x' | 'y'; row: number; index: number; rect: Rect; outer?: boolean; scale: number }

export function is_leading(side: Side): boolean {
  return side === 'top' || side === 'left'
}

export function create_weights(total: number, side?: Side): Weights {
  const docked = side !== undefined && total >= 2
  const counts = count_rows(docked ? total - 1 : total)
  const base = { total, rows: counts.map(() => 1), cols: counts.map(n => Array<number>(n).fill(1)) }
  if (!docked) return base
  const rest = side === 'top' || side === 'bottom' ? counts.length : Math.max(...counts)
  return { ...base, dock: { side, outer: is_leading(side) ? [1, rest] : [rest, 1] } }
}

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0)
}

function build_grid(w: Weights, area: Rect): { cells: Rect[]; sashes: Sash[] } {
  const cells: Rect[] = []
  const sashes: Sash[] = []
  let top = area.top
  w.rows.forEach((rowWeight, row) => {
    const height = area.height * rowWeight / sum(w.rows)
    if (row > 0) sashes.push({ axis: 'y', row, index: row, scale: area.height, rect: { left: area.left, top, width: area.width, height: 0 } })
    let left = area.left
    w.cols[row].forEach((colWeight, col) => {
      const width = area.width * colWeight / sum(w.cols[row])
      if (col > 0) sashes.push({ axis: 'x', row, index: col, scale: area.width, rect: { left, top, width: 0, height } })
      cells.push({ left, top, width, height })
      left += width
    })
    top += height
  })
  return { cells, sashes }
}

// 좌표는 모두 0~1 비율. cells 는 탭 순서이고, dock 된 칸은 위/왼쪽이면 맨 앞, 아래/오른쪽이면 맨 뒤다
export function build_layout(w: Weights): { cells: Rect[]; sashes: Sash[] } {
  if (!w.dock) return build_grid(w, { left: 0, top: 0, width: 1, height: 1 })
  const { side, outer } = w.dock
  const split = outer[0] / sum(outer)
  const vertical = side === 'top' || side === 'bottom'
  const first: Rect = vertical ? { left: 0, top: 0, width: 1, height: split } : { left: 0, top: 0, width: split, height: 1 }
  const second: Rect = vertical ? { left: 0, top: split, width: 1, height: 1 - split } : { left: split, top: 0, width: 1 - split, height: 1 }
  const leading = is_leading(side)
  const inner = build_grid(w, leading ? second : first)
  const divider: Sash = {
    axis: vertical ? 'y' : 'x', row: -1, index: 1, outer: true, scale: 1,
    rect: vertical ? { left: 0, top: split, width: 1, height: 0 } : { left: split, top: 0, width: 0, height: 1 },
  }
  return { cells: leading ? [first, ...inner.cells] : [...inner.cells, second], sashes: [divider, ...inner.sashes] }
}

function shift_pair(source: number[], index: number, delta: number): number[] {
  const total = sum(source)
  const pair = source[index - 1] + source[index]
  const min = Math.min(total * 0.08, pair / 2)
  const first = Math.min(Math.max(source[index - 1] + delta * total, min), pair - min)
  const next = [...source]
  next[index - 1] = first
  next[index] = pair - first
  return next
}

export function move_sash(w: Weights, sash: Sash, delta: number): Weights {
  if (sash.outer && w.dock) {
    const [a, b] = shift_pair(w.dock.outer, 1, delta)
    return { ...w, dock: { ...w.dock, outer: [a, b] } }
  }
  const local = delta / sash.scale
  return sash.axis === 'y'
    ? { ...w, rows: shift_pair(w.rows, sash.index, local) }
    : { ...w, cols: w.cols.map((c, i) => i === sash.row ? shift_pair(c, sash.index, local) : c) }
}
