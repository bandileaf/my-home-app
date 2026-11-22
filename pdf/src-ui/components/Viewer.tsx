interface ViewerProps {
  image: string | null
  loading: boolean
  error: string | null
}

// VS Code 에디터는 스크롤이 경계에 닿아도 탭/파일을 바꾸지 않고, 마지막 줄 너머로
// 화면 하나 정도 더 스크롤되도록만 한다(scrollBeyondLastLine, 기본값 true).
// 페이지 전환은 항상 명시적 동작(이전/다음 버튼, 페이지 번호 입력)으로만 한다.
export function Viewer({ image, loading, error }: ViewerProps) {
  return (
    <div className="pdf-viewer">
      {error && <div className="pdf-error">{error}</div>}
      {!error && image && (
        <div className="pdf-page-wrap">
          <img
            className={`pdf-page-image ${loading ? 'pdf-page-image-loading' : ''}`}
            src={image}
            alt=""
          />
          <div className="pdf-scroll-beyond" />
        </div>
      )}
      {!error && loading && !image && <div className="pdf-loading">페이지 불러오는 중...</div>}
      {!error && !loading && !image && <div className="pdf-empty-hint">PDF 파일을 열어주세요</div>}
    </div>
  )
}
