#![cfg_attr(windows, windows_subsystem = "windows")]

#[cfg(windows)]
mod launch;
#[cfg(any(windows, test))]
mod profiles;
mod server;

use std::io::{self, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::process::ExitCode;
use std::time::Duration;

fn check(addr: SocketAddr) -> io::Result<()> {
    let timeout = Duration::from_secs(5);
    let mut socket = TcpStream::connect_timeout(&addr, timeout)?;
    socket.set_read_timeout(Some(timeout))?;
    socket.set_write_timeout(Some(timeout))?;
    write!(
        socket,
        "GET / HTTP/1.1\r\nHost: {addr}\r\nConnection: close\r\n\r\n"
    )?;
    let mut bytes = Vec::new();
    socket.take(128 * 1024).read_to_end(&mut bytes)?;
    if !bytes.starts_with(b"HTTP/1.1 200 ") || !bytes.ends_with(include_bytes!("../ui/index.html"))
    {
        return Err(io::Error::other("Accueil indisponible"));
    }
    Ok(())
}

fn run() -> io::Result<()> {
    let listener = server::listen()?;
    let addr = listener.local_addr()?;
    let mut args = std::env::args_os().skip(1);
    // Aucun paramètre utilisateur ne transite vers le navigateur.
    let first = args.next();
    let second = args.next();
    if args.next().is_some() {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    match (first, second) {
        #[cfg(windows)]
        (Some(flag), Some(uri)) if flag == "--open-link" && uri == "guuu://open" => {
            launch::open(&format!("http://{addr}/portable/"), true)?;
        }
        (Some(flag), None) if flag == "--self-test" => {
            std::thread::spawn(move || server::serve(listener));
            return check(addr);
        }
        (Some(flag), None) if flag == "--preview" => {
            println!("http://{addr}/");
            io::stdout().flush()?;
        }
        #[cfg(windows)]
        (None, None) => launch::open(&format!("http://{addr}/portable/"), false)?,
        _ => return Err(io::ErrorKind::InvalidInput.into()),
    }
    server::serve(listener)
}

fn main() -> ExitCode {
    if run().is_ok() {
        return ExitCode::SUCCESS;
    }
    #[cfg(windows)]
    if std::env::args_os().len() == 1 {
        launch::error();
    }
    ExitCode::FAILURE
}
