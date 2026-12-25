import type { RangeMark, RangeMarks } from '../App.range'

interface RangeChipsProps {
  marks: RangeMarks
  currentPage: number
  onJump: (mark: RangeMark) => void
}

export function RangeChips({ marks, currentPage, onJump }: RangeChipsProps) {
  const items: { letter: 'A' | 'B'; mark: RangeMark }[] = []
  if (marks.a && marks.a.pageIndex !== currentPage) items.push({ letter: 'A', mark: marks.a })
  if (marks.b && marks.b.pageIndex !== currentPage) items.push({ letter: 'B', mark: marks.b })
  if (items.length === 0) return null
  return (
    <div className="pdf-range-chips">
      {items.map(({ letter, mark }) => (
        <button key={letter} className="pdf-range-chip" data-testid={`jump-range-${letter.toLowerCase()}`} onClick={() => onJump(mark)}>
          <span className={`pdf-range-chip-letter pdf-range-chip-${letter.toLowerCase()}`}>{letter}</span>
          p.{mark.pageIndex + 1} {mark.pageIndex < currentPage ? '↑' : '↓'}
        </button>
      ))}
    </div>
  )
}
