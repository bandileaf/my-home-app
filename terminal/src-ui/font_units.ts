// 글꼴 크기 단위: 설정 파일과 화면 안에서는 px, 설정 화면의 표시와 문서·편집기 크기 조절은 pt (1pt = 4/3px)
export const px_to_pt = (px: number) => Math.round(px * 75) / 100
export const pt_to_px = (pt: number) => Math.round(pt / 0.75 * 100) / 100
export const pt_range = { min: 6, max: 30 }
export const terminal_px_range = { min: 8, max: 40 }
export const clamp = (v: number, range: { min: number; max: number }) => Math.min(Math.max(v, range.min), range.max)
