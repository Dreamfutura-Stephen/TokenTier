//! Short-lived in-app notices. No system notification permission or app activation.
use serde::Serialize;

#[cfg(target_os = "macos")]
use std::sync::atomic::{AtomicBool, Ordering};

#[cfg(target_os = "macos")]
static ISLAND_ENABLED: AtomicBool = AtomicBool::new(false);

#[cfg(target_os = "macos")]
pub fn set_enabled(enabled: bool) {
    ISLAND_ENABLED.store(enabled, Ordering::Relaxed);
}

#[derive(Clone, Serialize)]
pub struct Notice {
    pub title: String,
    pub body: String,
}

impl Notice {
    fn new(title: &str, body: &str) -> Option<Self> {
        fn line(text: &str, limit: usize) -> String {
            text.trim()
                .chars()
                .take(limit)
                .map(|c| if c.is_control() { ' ' } else { c })
                .collect::<String>()
                .trim()
                .to_string()
        }
        let title = line(title, 80);
        let body = line(body, 240);
        (!title.is_empty() && !body.is_empty()).then_some(Self { title, body })
    }
}

#[tauri::command]
pub fn publish_island_notification(
    window: tauri::Window,
    title: String,
    body: String,
) -> Result<bool, String> {
    if window.label() != "main" {
        return Ok(false);
    }
    let Some(notice) = Notice::new(&title, &body) else {
        return Ok(false);
    };
    #[cfg(target_os = "macos")]
    {
        if !ISLAND_ENABLED.load(Ordering::Relaxed) {
            return Ok(false);
        }
        let payload = serde_json::json!({"cmd":"notify","title":notice.title,"body":notice.body});
        super::send_island_ipc_payload(&payload.to_string())?;
        Ok(true)
    }
    #[cfg(windows)]
    {
        use tauri::Manager;
        super::windows_tray::notify(&window.app_handle(), notice)
    }
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = notice;
        Ok(false)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn local_notices_are_bounded_and_single_line() {
        assert!(Notice::new(" ", "Body").is_none());
        assert!(Notice::new("Test", "\0\n").is_none());
        let notice = Notice::new("  A\nB ", &"测".repeat(260)).unwrap();
        assert_eq!(notice.title, "A B");
        assert_eq!(notice.body.chars().count(), 240);
    }
}
