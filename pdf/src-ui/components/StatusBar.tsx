interface StatusBarProps {
  pageIndex: number
  pageCount: number
  dpi: number
}

export function StatusBar({ pageIndex, pageCount, dpi }: StatusBarProps) {
  return (
    <div className="pdf-statusbar">
      <span>{pageIndex + 1} / {pageCount} pages</span>
      <span>{Math.round((dpi / 150) * 100)}%</span>
    </div>
  )
}
