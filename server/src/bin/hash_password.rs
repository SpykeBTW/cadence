use std::io::{self, BufRead};

use cadence_server::auth::hash_password;

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let password = match std::env::args().nth(1) {
        Some(arg) => arg,
        None => {
            let stdin = io::stdin();
            let mut line = String::new();
            stdin.lock().read_line(&mut line)?;
            line.trim_end_matches(&['\r', '\n'][..]).to_string()
        }
    };

    if password.is_empty() {
        eprintln!("Usage: hash-password <password> (or pipe password on stdin)");
        std::process::exit(1);
    }

    let phc = hash_password(&password)?;
    println!("{phc}");
    Ok(())
}
