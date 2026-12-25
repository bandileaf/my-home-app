interface StatusBarProps {
  pageIndex: number
  pageCount: number
  dpi: number
  mode: string | null
}

export function StatusBar({ pageIndex, pageCount, dpi, mode }: StatusBarProps) {
  return (
    <div className="pdf-statusbar">
      <span>{pageIndex + 1} / {pageCount} pages</span>
      {mode && <span className="pdf-statusbar-mode" data-testid="status-mode">{mode}</span>}
      <span>{Math.round((dpi / 150) * 100)}%</span>
    </div>
  )
}
