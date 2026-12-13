use std::fs;
use std::path::PathBuf;

use cadence_server::routes::ApiDoc;
use utoipa::OpenApi;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let json = ApiDoc::openapi().to_pretty_json()?;
    if let Some(path) = std::env::args().nth(1) {
        let target = PathBuf::from(path);
        if let Some(parent) = target.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&target, json)?;
        eprintln!("Wrote OpenAPI schema to {}", target.display());
    } else {
        println!("{json}");
    }
    Ok(())
}
