use family_pdf_core::Document;
use std::path::Path;

fn main() {
    let path = std::env::args().nth(1).expect("usage: open_test <path>");
    match Document::open(Path::new(&path)) {
        Ok(doc) => {
            let meta = doc.metadata();
            println!("OK: pages={} title={:?} author={:?}", meta.page_count, meta.title, meta.author);
            match doc.render_page_png(0, 150.0, 0) {
                Ok(bytes) => println!("render page0 OK: {} bytes", bytes.len()),
                Err(e) => println!("render page0 ERROR: {}", e),
            }
            let outline = doc.outline();
            println!("outline top-level nodes: {}", outline.len());
            fn print_node(n: &family_pdf_core::OutlineNode, depth: usize) {
                println!("{}- {:?} (page={:?})", "  ".repeat(depth), n.title, n.page_index);
                for c in n.children.iter().take(3) {
                    print_node(c, depth + 1);
                }
            }
            for n in outline.iter().take(5) {
                print_node(&n, 0);
            }
        }
        Err(e) => println!("ERROR: {}", e),
    }
}
