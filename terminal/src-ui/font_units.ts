export const px_to_pt = (px: number) => Math.round(px * 75) / 100
export const pt_to_px = (pt: number) => Math.round(pt / 0.75 * 100) / 100
export const pt_range = { min: 6, max: 30 }
export const terminal_px_range = { min: 8, max: 40 }
export const clamp = (v: number, range: { min: number; max: number }) => Math.min(Math.max(v, range.min), range.max)
