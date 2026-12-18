//! Lance uniquement les deux entrées fixes du serveur sur boucle locale.
use std::{
    ffi::{OsString, c_void},
    io,
    os::windows::ffi::OsStringExt,
    path::PathBuf,
    process::{Command, Stdio},
    ptr::{null, null_mut},
};

#[link(name = "shell32")]
unsafe extern "system" {
    fn SHGetFolderPathW(
        owner: *mut c_void,
        folder: i32,
        token: *mut c_void,
        flags: u32,
        path: *mut u16,
    ) -> i32;
    fn ShellExecuteW(
        owner: *mut c_void,
        operation: *const u16,
        file: *const u16,
        parameters: *const u16,
        directory: *const u16,
        show: i32,
    ) -> *mut c_void;
}

#[link(name = "user32")]
unsafe extern "system" {
    fn MessageBoxW(owner: *mut c_void, text: *const u16, title: *const u16, flags: u32) -> i32;
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

fn valid(url: &str) -> bool {
    let Some(port) = url
        .strip_prefix("http://127.0.0.1:")
        .and_then(|s| s.strip_suffix("/portable/").or_else(|| s.strip_suffix('/')))
    else {
        return false;
    };
    (1..=5).contains(&port.len())
        && !port.starts_with('0')
        && port.bytes().all(|b| b.is_ascii_digit())
        && port.parse::<u16>().is_ok()
}

fn edge(folder: i32) -> Option<PathBuf> {
    // Les dossiers connus de Windows évitent de faire confiance au PATH ou à
    // des variables ProgramFiles redéfinies par le processus parent.
    let mut buffer = [0u16; 260];
    // SAFETY: tampon MAX_PATH et jeton nul pour l'utilisateur courant.
    if unsafe { SHGetFolderPathW(null_mut(), folder, null_mut(), 0, buffer.as_mut_ptr()) } != 0 {
        return None;
    }
    let len = buffer.iter().position(|&u| u == 0)?;
    let root = PathBuf::from(OsString::from_wide(&buffer[..len]));
    if !root.is_absolute() {
        return None;
    }
    let exe = root.join(r"Microsoft\Edge\Application\msedge.exe");
    exe.is_file().then_some(exe)
}

// Named auto-reset event, scoped to this Windows session. It carries no data.
// Only the first live launcher consumes it. If the browser stopped renewing
// its lease, fall back to a fresh window after a bounded wait.
use std::sync::OnceLock;
use windows_sys::Win32::{
    Foundation::{CloseHandle, ERROR_ALREADY_EXISTS, GetLastError, WAIT_OBJECT_0},
    System::Threading::{CreateEventW, SetEvent, WaitForSingleObject},
};
static PASTE_EVENT: OnceLock<usize> = OnceLock::new();

pub fn activate_existing(paste: bool) -> bool {
    let name = wide(r"Local\GUUU.Drive.Paste.v1");
    // SAFETY: valid UTF-16 name, default access, handle owned by this process.
    unsafe {
        let handle = CreateEventW(null(), 0, 0, name.as_ptr());
        if handle.is_null() {
            return false;
        }
        if GetLastError() != ERROR_ALREADY_EXISTS {
            // Held until exit, including while Edge initializes the page.
            let _ = PASTE_EVENT.set(handle as usize);
            return false;
        }
        let mut delivered = false;
        if paste && SetEvent(handle) != 0 {
            // An auto-reset event is consumed by a same-origin lease poll.
            std::thread::sleep(std::time::Duration::from_millis(3300));
            delivered =
                WaitForSingleObject(handle, 0) == windows_sys::Win32::Foundation::WAIT_TIMEOUT;
        }
        CloseHandle(handle);
        delivered
    }
}
pub fn take_paste() -> bool {
    // SAFETY: the owner holds this handle until process exit.
    PASTE_EVENT
        .get()
        .is_some_and(|handle| unsafe { WaitForSingleObject(*handle as _, 0) == WAIT_OBJECT_0 })
}

pub fn open(url: &str, paste: bool) -> io::Result<()> {
    if !valid(url) {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    if activate_existing(paste) {
        return Ok(());
    }
    let suffix = if paste { ".paste" } else { "" };
    let url = format!("{url}#guuu-session={}{suffix}", crate::profiles::start()?);
    let url = url.as_str();
    const PROGRAM_FILES: i32 = 0x26;
    const PROGRAM_FILES_X86: i32 = 0x2a;
    for exe in [PROGRAM_FILES, PROGRAM_FILES_X86]
        .into_iter()
        .filter_map(edge)
    {
        if Command::new(exe)
            .arg(format!("--app={url}"))
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .is_ok()
        {
            return Ok(());
        }
    }
    let verb = wide("open");
    let target = wide(url);
    // SAFETY: chaînes UTF-16 terminées et vivantes pendant l'appel, sans paramètres.
    let code = unsafe {
        ShellExecuteW(
            null_mut(),
            verb.as_ptr(),
            target.as_ptr(),
            null(),
            null(),
            1,
        )
    } as isize;
    if code <= 32 {
        return Err(io::Error::other("Ouverture du navigateur impossible"));
    }
    Ok(())
}

pub fn error() {
    let title = wide("GUUU");
    let text =
        wide("Impossible de démarrer GUUU. Vérifiez votre navigateur par défaut puis réessayez.");
    // SAFETY: message fixe UTF-16 terminé, MB_OK | MB_ICONERROR.
    unsafe {
        MessageBoxW(null_mut(), text.as_ptr(), title.as_ptr(), 0x10);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_canonical_loopback_root() {
        assert!(valid("http://127.0.0.1:49152/"));
        assert!(valid("http://127.0.0.1:49152/portable/"));
        for url in [
            "http://127.0.0.1:49152/portable/#secret",
            "http://localhost:49152/",
            "http://127.0.0.1:0/",
            "http://127.0.0.1:65536/",
            "http://127.0.0.1:+80/",
            "http://127.0.0.1:080/",
            "http://127.0.0.1:80@other/",
            "http://127.0.0.1:80/#secret",
            "http://127.0.0.1:80/?a=1",
            "http://127.0.0.1:80/extra/",
            "http://127.0.0.1:80/\0",
        ] {
            assert!(!valid(url));
        }
    }
}
