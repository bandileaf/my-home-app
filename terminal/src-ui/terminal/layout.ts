// Split 모드 배치: 1=[1], 2=[2], 3=[2,1], 4=[2,2], 5=[3,2], 6=[3,3], 7=[3,2,2] ...
export function count_rows(total: number): number[] {
  if (total <= 0) return []
  const rows = total <= 2 ? 1 : Math.ceil(total / Math.ceil(Math.sqrt(total)))
  return Array.from({ length: rows }, (_, i) => Math.floor(total / rows) + (i < total % rows ? 1 : 0))
}

export type Weights = { total: number; rows: number[]; cols: number[][] }
export type Rect = { left: number; top: number; width: number; height: number }
export type Sash = { axis: 'x' | 'y'; row: number; index: number; rect: Rect }

export function create_weights(total: number): Weights {
  const counts = count_rows(total)
  return { total, rows: counts.map(() => 1), cols: counts.map(n => Array<number>(n).fill(1)) }
}

function sum(values: number[]): number {
  return values.reduce((a, b) => a + b, 0)
}

// 좌표는 모두 0~1 비율
export function build_layout(w: Weights): { cells: Rect[]; sashes: Sash[] } {
  const cells: Rect[] = []
  const sashes: Sash[] = []
  let top = 0
  w.rows.forEach((rowWeight, row) => {
    const height = rowWeight / sum(w.rows)
    if (row > 0) sashes.push({ axis: 'y', row, index: row, rect: { left: 0, top, width: 1, height: 0 } })
    let left = 0
    w.cols[row].forEach((colWeight, col) => {
      const width = colWeight / sum(w.cols[row])
      if (col > 0) sashes.push({ axis: 'x', row, index: col, rect: { left, top, width: 0, height } })
      cells.push({ left, top, width, height })
      left += width
    })
    top += height
  })
  return { cells, sashes }
}

export function move_sash(w: Weights, sash: Sash, delta: number): Weights {
  const source = sash.axis === 'y' ? w.rows : w.cols[sash.row]
  const total = sum(source)
  const pair = source[sash.index - 1] + source[sash.index]
  const min = Math.min(total * 0.08, pair / 2)
  const first = Math.min(Math.max(source[sash.index - 1] + delta * total, min), pair - min)
  const next = [...source]
  next[sash.index - 1] = first
  next[sash.index] = pair - first
  return sash.axis === 'y'
    ? { ...w, rows: next }
    : { ...w, cols: w.cols.map((c, i) => i === sash.row ? next : c) }
}
