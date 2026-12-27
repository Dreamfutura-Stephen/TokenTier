use std::path::PathBuf;
use tauri::api::dialog::blocking::FileDialogBuilder;

const MAX_BYTES: usize = 12 * 1024 * 1024;

// Accept only a canvas PNG data URL with standard, padded base64.
fn poster_bytes(url: &str) -> Result<Vec<u8>, &'static str> {
    let encoded = url
        .strip_prefix("data:image/png;base64,")
        .ok_or("invalid")?;
    if encoded.len() > MAX_BYTES / 3 * 4 || !encoded.len().is_multiple_of(4) {
        return Err("invalid");
    }
    let data = encoded.trim_end_matches('=');
    if encoded.len() - data.len() > 2 {
        return Err("invalid");
    }
    let mut png = Vec::with_capacity(encoded.len() / 4 * 3);
    let mut bits = 0_u16;
    let mut count = 0;
    for ch in data.bytes() {
        let digit = match ch {
            b'A'..=b'Z' => ch - b'A',
            b'a'..=b'z' => ch - b'a' + 26,
            b'0'..=b'9' => ch - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return Err("invalid"),
        };
        bits = (bits << 6) | u16::from(digit);
        count += 6;
        if count >= 8 {
            count -= 8;
            png.push((bits >> count) as u8);
        }
    }
    if bits & ((1 << count) - 1) != 0
        || png.len() < 57
        || !png.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR")
        || !png.ends_with(b"\0\0\0\0IEND\xaeB\x60\x82")
    {
        return Err("invalid");
    }
    // Limit both PNG header dimensions before passing the image to AppKit.
    for dimension in png[16..24].chunks_exact(4) {
        let pixels = u32::from_be_bytes(dimension.try_into().unwrap());
        if !(1..=4096).contains(&pixels) {
            return Err("invalid");
        }
    }
    Ok(png)
}

// The caller can suggest a name, never a destination.
fn suggested_name(filename: &str) -> &str {
    match filename.strip_suffix(".png") {
        Some(stem)
            if filename.len() <= 128
                && !stem.is_empty()
                && stem
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'-' | b'_')) =>
        {
            filename
        }
        _ => "TokenTier.png",
    }
}

fn save_selected(dest: Option<PathBuf>, png: &[u8]) -> Result<bool, String> {
    let Some(dest) = dest else {
        return Ok(false);
    };
    if !dest
        .extension()
        .is_some_and(|ext| ext.eq_ignore_ascii_case("png"))
    {
        return Err("extension".into());
    }
    crate::atomic_write_with_rollback(&dest, png, None).map_err(|_| "storage")?;
    Ok(true)
}

#[tauri::command]
pub async fn save_usage_poster(data_url: String, filename: String) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let png = poster_bytes(&data_url)?;
        let dest = FileDialogBuilder::new()
            .add_filter("PNG", &["png"])
            .set_file_name(suggested_name(&filename))
            .save_file();
        save_selected(dest, &png)
    })
    .await
    .map_err(|_| "storage")?
}

#[tauri::command]
pub async fn share_usage_poster(window: tauri::Window, data_url: String) -> Result<bool, String> {
    #[cfg(target_os = "macos")]
    {
        extern "C" {
            fn tt_share_usage_poster(
                view: *mut std::ffi::c_void,
                bytes: *const u8,
                len: usize,
            ) -> bool;
        }
        if window.label() != "main" {
            return Err("unavailable".into());
        }
        let png = poster_bytes(&data_url)?;
        let (sender, shown) = tokio::sync::oneshot::channel();
        window
            .with_webview(move |view| {
                // Tauri runs this closure on the main thread. The bridge copies
                // the bytes before returning and AppKit handles user selection.
                let opened =
                    unsafe { tt_share_usage_poster(view.inner().cast(), png.as_ptr(), png.len()) };
                let _ = sender.send(opened);
            })
            .map_err(|_| "unavailable")?;
        if shown.await.unwrap_or(false) {
            return Ok(true);
        }
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (window, data_url);
    Err("unavailable".into())
}

#[cfg(test)]
mod tests {
    use super::*;

    const IMAGE: &str = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";

    #[test]
    fn rejects_wrong_mime_corrupt_padding_truncation_and_oversize() {
        assert!(poster_bytes(&IMAGE.replace("png", "jpeg")).is_err());
        assert!(poster_bytes(&IMAGE.replace("A8A", "A=A")).is_err());
        assert!(poster_bytes(&IMAGE.replace("YII=", "YIJ=")).is_err());
        assert!(poster_bytes(&IMAGE.replace("UgAAAAE", "UgEAAAE")).is_err());
        assert!(poster_bytes(&IMAGE[..IMAGE.len() - 4]).is_err());
        assert!(poster_bytes("data:image/png;base64,aGVsbG8=").is_err());
        let oversized = format!("data:image/png;base64,{}", "AAAA".repeat(MAX_BYTES / 3 + 1));
        assert!(poster_bytes(&oversized).is_err());
    }

    #[test]
    fn accepts_only_a_suggested_file_name() {
        assert_eq!(
            suggested_name("TokenTier-2026_12.png"),
            "TokenTier-2026_12.png"
        );
        for invalid in [
            "../foo.png",
            r"C:\foo.png",
            "/tmp/foo.png",
            "foo.exe",
            ".png",
        ] {
            assert_eq!(suggested_name(invalid), "TokenTier.png");
        }
    }

    #[test]
    fn writes_only_after_png_selection() {
        let png = poster_bytes(IMAGE).unwrap();
        assert_eq!(png.len(), 68);
        assert_eq!(save_selected(None, &png), Ok(false));
        let dest =
            std::env::temp_dir().join(format!("tokentier-poster-{}.PNG", std::process::id()));
        assert_eq!(
            save_selected(Some(dest.with_extension("txt")), &png),
            Err("extension".into())
        );
        assert_eq!(save_selected(Some(dest.clone()), &png), Ok(true));
        assert_eq!(std::fs::read(&dest).unwrap(), png);
        std::fs::remove_file(dest).unwrap();
    }
}
