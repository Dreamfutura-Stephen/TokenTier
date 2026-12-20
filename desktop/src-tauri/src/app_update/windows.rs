//! Keep Windows' internet-zone and installer prompts for the downloaded NSIS file.
use std::ffi::c_void;
use std::fs::{self, OpenOptions};
use std::os::windows::{ffi::OsStrExt, fs::OpenOptionsExt, process::CommandExt};
use std::path::{Path, PathBuf};
use std::process::Command;
use std::ptr::null;

#[link(name = "shell32")]
extern "system" {
    fn ShellExecuteW(
        hwnd: *mut c_void,
        operation: *const u16,
        file: *const u16,
        params: *const u16,
        directory: *const u16,
        show: i32,
    ) -> isize;
}

pub(super) fn launch(path: &Path, expected: &str) -> Result<(), &'static str> {
    let mut zone = path.as_os_str().to_owned();
    zone.push(":Zone.Identifier");
    fs::write(zone, b"[ZoneTransfer]\r\nZoneId=3\r\n").map_err(|_| "install")?;
    // Keep a read handle that disallows writes and deletion until ShellExecute returns.
    let _file = OpenOptions::new()
        .read(true)
        .share_mode(1)
        .open(path)
        .map_err(|_| "install")?;
    let system = PathBuf::from(std::env::var_os("SystemRoot").ok_or("verify")?).join("System32");
    let hash = Command::new(system.join("certutil.exe"))
        .creation_flags(0x08000000)
        .arg("-hashfile")
        .arg(path)
        .arg("SHA256")
        .output()
        .map_err(|_| "verify")?;
    if !hash.status.success()
        || !hash
            .stdout
            .split(|b| *b == b'\n')
            .any(|line| line.trim_ascii().eq_ignore_ascii_case(expected.as_bytes()))
    {
        return Err("verify");
    }
    let executable: Vec<_> = path.as_os_str().encode_wide().chain([0]).collect();
    // Only a fixed-name, verified GitHub release installer, without parameters.
    // The API reports success with a value above 32, including on 64-bit Windows.
    let code = unsafe {
        ShellExecuteW(
            std::ptr::null_mut(),
            null(),
            executable.as_ptr(),
            null(),
            null(),
            1,
        )
    };
    if code > 32 {
        Ok(())
    } else {
        Err("install")
    }
}
