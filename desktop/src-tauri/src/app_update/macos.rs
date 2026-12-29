// The release DMG and its payload are checked independently. Never run code
// from the disk image, request elevation, or overwrite a non-installed build.
use std::ffi::CString;
use std::fs;
use std::os::unix::{ffi::OsStrExt, fs::DirBuilderExt, process::CommandExt};
use std::path::{Path, PathBuf};
use std::process::{self, Command, Stdio};
use std::time::Duration;

const EXECUTABLE: &str = "Contents/MacOS/tokentier";
const REQUIREMENT: &str = "anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = RCSCZR4NRW";

extern "C" {
    fn renamex_np(from: *const std::ffi::c_char, to: *const std::ffi::c_char, flags: u32) -> i32;
    fn getppid() -> i32;
}

fn success(cmd: &mut Command) -> bool {
    cmd.output().is_ok_and(|out| out.status.success())
}

fn signed(path: &Path, identifier: &str) -> bool {
    success(
        Command::new("/usr/bin/codesign")
            .args(["--verify", "--deep", "--strict"])
            .arg(format!("-R={REQUIREMENT} and identifier \"{identifier}\""))
            .arg(path),
    )
}

fn verify_app(app: &Path, version: &str) -> bool {
    let plist = app.join("Contents/Info.plist");
    let matches = |key: &str, expected: &str| {
        Command::new("/usr/bin/plutil")
            .args(["-extract", key, "raw", "-o", "-"])
            .arg(&plist)
            .output()
            .is_ok_and(|out| {
                out.status.success() && out.stdout == format!("{expected}\n").as_bytes()
            })
    };
    app.is_dir()
        && !app.is_symlink()
        && app.join(EXECUTABLE).is_file()
        && !app.join(EXECUTABLE).is_symlink()
        && signed(app, "com.tokentier.desktop")
        && matches("CFBundleIdentifier", "com.tokentier.desktop")
        && matches("CFBundleExecutable", "tokentier")
        && matches("CFBundleShortVersionString", version)
        && signed(
            &app.join("Contents/Resources/target/island/TokenNetIsland"),
            "TokenNetIsland",
        )
}

fn installed_bundle(exe: &Path, home: Option<PathBuf>) -> Option<PathBuf> {
    let app = exe.ancestors().nth(3)?;
    let system = Path::new("/Applications/TokenTier.app");
    let user = home.map(|p| p.join("Applications/TokenTier.app"));
    if (app == system || user.as_deref() == Some(app)) && exe == app.join(EXECUTABLE) {
        Some(app.to_owned())
    } else {
        None
    }
}

fn private_directory(base: &Path, purpose: &str) -> Result<PathBuf, &'static str> {
    let path = base.join(format!(".tokentier-{purpose}-{}", process::id()));
    fs::DirBuilder::new()
        .mode(0o700)
        .create(&path)
        .map_err(|_| "install")?;
    Ok(path)
}

struct Mounted(PathBuf);

impl Mounted {
    fn attach(dmg: &Path) -> Result<Self, &'static str> {
        if !signed(dmg, "TokenTier")
            || !success(
                Command::new("/usr/sbin/spctl")
                    .args([
                        "--assess",
                        "--type",
                        "open",
                        "--context",
                        "context:primary-signature",
                    ])
                    .arg(dmg),
            )
        {
            return Err("verify");
        }
        let path = private_directory(&std::env::temp_dir(), "mount")?;
        if !success(
            Command::new("/usr/bin/hdiutil")
                .args([
                    "attach",
                    "-readonly",
                    "-nobrowse",
                    "-noautoopen",
                    "-mountpoint",
                ])
                .arg(&path)
                .arg(dmg),
        ) {
            let _ = fs::remove_dir(&path);
            return Err("install");
        }
        Ok(Self(path))
    }
}

impl Drop for Mounted {
    fn drop(&mut self) {
        success(Command::new("/usr/bin/hdiutil").arg("detach").arg(&self.0));
        let _ = fs::remove_dir(&self.0);
    }
}

fn swap(a: &Path, b: &Path) -> bool {
    let (Ok(a), Ok(b)) = (
        CString::new(a.as_os_str().as_bytes()),
        CString::new(b.as_os_str().as_bytes()),
    ) else {
        return false;
    };
    // Darwin <sys/stdio.h>. Both pointers are live NUL-terminated pathnames.
    const RENAME_SWAP: u32 = 0x00000002;
    unsafe { renamex_np(a.as_ptr(), b.as_ptr(), RENAME_SWAP) == 0 }
}

// Wait before claiming the main window and island sockets. Only the immediate
// parent can be waited for, and a normal launch has no update argument.
pub(crate) fn wait_for_previous_app() {
    let Some(arg) = std::env::args_os().nth(1) else {
        return;
    };
    let parent = unsafe { getppid() };
    if parent <= 1 || arg != format!("--wait-for-update-parent={parent}").as_str() {
        return;
    }
    for _ in 0..200 {
        if unsafe { getppid() } != parent {
            return;
        }
        std::thread::sleep(Duration::from_millis(50));
    }
    process::exit(1);
}

fn replace(current: &Path, staged: &Path) -> Result<bool, &'static str> {
    if !swap(current, staged) {
        return Ok(false);
    }
    let started = Command::new(current.join(EXECUTABLE))
        .arg(format!("--wait-for-update-parent={}", process::id()))
        .process_group(0)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn();
    if started.is_ok() {
        return Ok(true);
    }
    if !swap(current, staged) {
        // Keep the previous app intact in the staging directory.
        return Err("install");
    }
    Ok(false)
}

fn try_install(mounted: Mounted, version: &str) -> Result<bool, &'static str> {
    let source = mounted.0.join("TokenTier.app");
    if !verify_app(&source, version)
        || !success(
            Command::new("/usr/sbin/spctl")
                .args(["--assess", "--type", "execute"])
                .arg(&source),
        )
    {
        return Err("verify");
    }
    let exe = std::env::current_exe().map_err(|_| "install")?;
    let Some(current) = installed_bundle(&exe, std::env::var_os("HOME").map(PathBuf::from)) else {
        return Ok(false);
    };
    if cfg!(debug_assertions)
        || !verify_app(&current, &super::public_version(env!("CARGO_PKG_VERSION")))
    {
        return Ok(false);
    }
    // A private sibling keeps the atomic exchange on one filesystem.
    let Ok(dir) = private_directory(current.parent().ok_or("install")?, "stage") else {
        return Ok(false);
    };
    let staged = dir.join("TokenTier.app");
    let copied = success(Command::new("/usr/bin/ditto").arg(source).arg(&staged));
    // Never hold up relaunch waiting for a volume to unmount.
    drop(mounted);
    let result = if !copied {
        Ok(false)
    } else if !verify_app(&staged, version) {
        Err("verify")
    } else {
        replace(&current, &staged)
    };
    if result != Err("install") {
        let _ = fs::remove_dir_all(dir);
    }
    result
}

pub(super) fn install(dmg: &Path, version: &str) -> Result<bool, &'static str> {
    let mounted = Mounted::attach(dmg)?;
    if try_install(mounted, version)? {
        return Ok(true);
    }
    if success(
        Command::new("/usr/bin/open")
            .args(["-a", "/System/Library/CoreServices/DiskImageMounter.app"])
            .arg(dmg),
    ) {
        Ok(false)
    } else {
        Err("install")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_installed_main_executable_is_replaceable() {
        let home = Path::new("/Users/demo");
        for path in [
            "/Applications/TokenTier.app",
            "/Users/demo/Applications/TokenTier.app",
        ] {
            let app = Path::new(path);
            assert_eq!(
                installed_bundle(&app.join(EXECUTABLE), Some(home.into())).as_deref(),
                Some(app)
            );
        }
        for path in [
            "/Users/demo/Downloads/TokenTier.app",
            "/Volumes/TokenTier/TokenTier.app",
            "/Applications/Other.app",
            "/Users/other/Applications/TokenTier.app",
        ] {
            assert_eq!(
                installed_bundle(&Path::new(path).join(EXECUTABLE), Some(home.into())),
                None
            );
        }
        assert!(installed_bundle(
            Path::new("/Applications/TokenTier.app/Contents/MacOS/other"),
            None
        )
        .is_none());
    }

    #[test]
    fn failed_launch_restores_the_original_bundle() {
        let dir = private_directory(&std::env::temp_dir(), "rollback-test").unwrap();
        let original = dir.join("TokenTier.app");
        let updated = dir.join("staged.app");
        fs::create_dir(&original).unwrap();
        fs::create_dir(&updated).unwrap();
        fs::write(original.join("old"), b"v1").unwrap();
        fs::write(updated.join("new"), b"v2").unwrap();
        assert!(swap(&original, &updated));
        assert!(original.join("new").exists());
        assert!(swap(&original, &updated));
        // The staged fixture has no executable, so spawn must fail.
        assert_eq!(replace(&original, &updated), Ok(false));
        assert_eq!(fs::read(original.join("old")).unwrap(), b"v1");
        assert_eq!(fs::read(updated.join("new")).unwrap(), b"v2");
        assert!(!verify_app(&updated, "1.3.2"));
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn rejects_an_unsigned_image_before_mounting() {
        let dir = private_directory(&std::env::temp_dir(), "unsigned-test").unwrap();
        let image = dir.join("TokenTier.dmg");
        fs::write(&image, b"untrusted").unwrap();
        assert_eq!(install(&image, "1.3.2"), Err("verify"));
        fs::remove_dir_all(dir).unwrap();
    }
}
