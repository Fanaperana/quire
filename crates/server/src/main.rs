//! `quire-server --data <folder> [--listen 127.0.0.1:8787]`, token in `QUIRE_TOKEN`.
//! Put it behind a TLS proxy (Caddy, nginx) to reach it from other machines.

use std::path::PathBuf;

fn arg(name: &str) -> Option<String> {
    let args: Vec<String> = std::env::args().collect();
    args.iter().position(|a| a == name).and_then(|i| args.get(i + 1)).cloned()
}

#[tokio::main]
async fn main() {
    if std::env::args().any(|a| a == "--help" || a == "-h") {
        println!("quire-server --data <folder> [--listen 127.0.0.1:8787]\nThe access token is read from QUIRE_TOKEN (24+ characters).");
        return;
    }
    let data = PathBuf::from(arg("--data").unwrap_or_else(|| "quire-data".into()));
    let listen = arg("--listen").unwrap_or_else(|| "127.0.0.1:8787".into());
    let token = std::env::var("QUIRE_TOKEN").unwrap_or_default();
    let server = match quire_server::Server::new(data.clone(), &token) {
        Ok(s) => s,
        Err(e) => {
            eprintln!("quire-server: {e} (set QUIRE_TOKEN)");
            std::process::exit(2);
        }
    };
    let listener = match tokio::net::TcpListener::bind(&listen).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("quire-server: cannot listen on {listen}: {e}");
            std::process::exit(2);
        }
    };
    println!("quire-server: serving {} on http://{listen}", data.display());
    let shutdown = async {
        let _ = tokio::signal::ctrl_c().await;
    };
    if let Err(e) = axum::serve(listener, quire_server::router(server)).with_graceful_shutdown(shutdown).await {
        eprintln!("quire-server: {e}");
        std::process::exit(1);
    }
}
