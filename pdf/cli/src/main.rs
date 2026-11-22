use clap::Parser;

/// family_pdf: GUI 없이 동작하는 PDF CLI. 기능은 family_pdf_core를 공유하며 추후 구현한다.
#[derive(Parser)]
#[command(name = "family_pdf", about = "Family PDF reader CLI (구현 예정)")]
struct Cli {
    /// 열 PDF 파일 경로
    file: Option<String>,
}

fn main() {
    let cli = Cli::parse();
    match cli.file {
        Some(path) => {
            println!("CLI 기능은 아직 구현되지 않았습니다. (요청한 파일: {})", path);
            println!("지금은 GUI 앱(family_pdf_gui)을 사용하세요.");
        }
        None => println!("family_pdf CLI는 준비 중입니다. GUI 앱(family_pdf_gui)을 사용하세요."),
    }
}
