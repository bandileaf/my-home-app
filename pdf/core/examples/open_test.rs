use family_pdf_core::Document;
use std::path::Path;

fn main() {
    let path = std::env::args().nth(1).expect("usage: open_test <path>");
    match Document::open(Path::new(&path)) {
        Ok(doc) => {
            let meta = doc.metadata();
            println!("OK: pages={} title={:?} author={:?}", meta.page_count, meta.title, meta.author);
            match doc.render_page_png(0, 150.0) {
                Ok(bytes) => println!("render page0 OK: {} bytes", bytes.len()),
                Err(e) => println!("render page0 ERROR: {}", e),
            }
        }
        Err(e) => println!("ERROR: {}", e),
    }
}
