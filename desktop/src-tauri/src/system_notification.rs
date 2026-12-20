#[cfg(not(target_os = "macos"))]
use tauri::Manager;

// Tauri 1's JS permission check reflects the build allowlist, not the user's
// system preferences. Keep requests separate from passive checks and delivery.
#[cfg(target_os = "macos")]
async fn mac_notification(request: bool, message: Option<(String, String)>) -> i32 {
    use std::ffi::{c_char, CString};

    extern "C" {
        fn tt_notification(request: bool, title: *const c_char, body: *const c_char) -> i32;
    }

    tauri::async_runtime::spawn_blocking(move || {
        let strings = match message {
            None => None,
            Some((title, body)) => match (CString::new(title), CString::new(body)) {
                (Ok(title), Ok(body)) => Some((title, body)),
                _ => return 3,
            },
        };
        let (title, body) = strings
            .as_ref()
            .map_or((std::ptr::null(), std::ptr::null()), |(title, body)| {
                (title.as_ptr(), body.as_ptr())
            });
        // Both strings are copied by the Objective-C bridge before it returns.
        unsafe { tt_notification(request, title, body) }
    })
    .await
    .unwrap_or(3)
}

#[cfg(windows)]
fn windows_notifications_enabled(identifier: &str) -> bool {
    // Windows desktop toasts have no initial permission prompt. Respect the
    // user's global and app-specific off switches when they exist.
    #[link(name = "advapi32")]
    extern "system" {
        fn RegGetValueW(
            key: isize,
            path: *const u16,
            name: *const u16,
            flags: u32,
            kind: *mut u32,
            value: *mut u32,
            size: *mut u32,
        ) -> i32;
    }
    fn disabled(path: &str, name: &str) -> bool {
        const HKCU: isize = -2147483647;
        const RRF_RT_REG_DWORD: u32 = 0x10;
        let path: Vec<_> = path.encode_utf16().chain([0]).collect();
        let name: Vec<_> = name.encode_utf16().chain([0]).collect();
        let mut value = 0;
        let mut size = 4;
        // Buffers are null terminated, and the value is restricted to a DWORD.
        let status = unsafe {
            RegGetValueW(
                HKCU,
                path.as_ptr(),
                name.as_ptr(),
                RRF_RT_REG_DWORD,
                std::ptr::null_mut(),
                &mut value,
                &mut size,
            )
        };
        status == 0 && value == 0
    }
    !disabled(
        r"Software\Microsoft\Windows\CurrentVersion\PushNotifications",
        "ToastEnabled",
    ) && !disabled(
        &format!(r"Software\Microsoft\Windows\CurrentVersion\Notifications\Settings\{identifier}"),
        "Enabled",
    )
}

#[tauri::command]
pub async fn notification_permission(window: tauri::Window, request: bool) -> &'static str {
    if window.label() != "main" {
        return "unavailable";
    }
    #[cfg(target_os = "macos")]
    match mac_notification(request, None).await {
        0 => "default",
        1 => "granted",
        2 => "denied",
        _ => "unavailable",
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = request;
        #[cfg(windows)]
        if !windows_notifications_enabled(&window.config().tauri.bundle.identifier) {
            return "denied";
        }
        "granted"
    }
}

#[tauri::command]
pub async fn send_system_notification(window: tauri::Window, title: String, body: String) -> bool {
    if window.label() != "main" {
        return false;
    }
    #[cfg(target_os = "macos")]
    {
        mac_notification(false, Some((title, body))).await == 1
    }
    #[cfg(not(target_os = "macos"))]
    {
        let identifier = window.config().tauri.bundle.identifier.clone();
        #[cfg(windows)]
        if !windows_notifications_enabled(&identifier) {
            return false;
        }
        tauri::api::notification::Notification::new(identifier)
            .title(title)
            .body(body)
            .show()
            .is_ok()
    }
}
