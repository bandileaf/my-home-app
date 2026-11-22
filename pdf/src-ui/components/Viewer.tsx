interface ViewerProps {
  image: string | null
  loading: boolean
  error: string | null
}

export function Viewer({ image, loading, error }: ViewerProps) {
  return (
    <div className="pdf-viewer">
      {error && <div className="pdf-error">{error}</div>}
      {!error && loading && <div className="pdf-loading">페이지 불러오는 중...</div>}
      {!error && !loading && image && <img className="pdf-page-image" src={image} alt="" />}
      {!error && !loading && !image && <div className="pdf-empty-hint">PDF 파일을 열어주세요</div>}
    </div>
  )
}
