//! Windows notification area flyout. Only the main WebView owns startup preferences.
use crate::island_notification::Notice;
use crate::tray_behavior::{badged_icon, placement, Clicks, Rect, TrayPolicy};
use crate::{navigate_main_window, restore_main_window};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, SystemTray, SystemTrayEvent};
use tokio::sync::Notify;

pub const PANEL: &str = "floating-island";
const TRAY_ID: &str = "tokentier";

#[derive(Default)]
pub struct Tray {
    icon: Option<tauri::Icon>,
    notice: Mutex<Option<(Instant, String)>>,
    started: AtomicBool,
    policy: Mutex<TrayPolicy>,
    clicks: Mutex<Clicks>,
    pub refresh: Notify,
}

impl Tray {
    pub fn new(icon: Option<tauri::Icon>) -> Self {
        Self {
            icon,
            ..Default::default()
        }
    }
}

pub fn notify(app: &AppHandle, message: Notice) -> Result<bool, String> {
    let tray = app.state::<Tray>();
    let (icon, panel) = tray.policy.lock().unwrap().notice_targets();
    if !icon {
        return Ok(false);
    }
    let Some(handle) = app.tray_handle_by_id(TRAY_ID) else {
        return Ok(false);
    };
    // Explorer accepts up to 127 UTF-16 code units. Bound even all-emoji messages.
    let tip = format!("{} · {}", message.title, message.body)
        .chars()
        .take(63)
        .collect::<String>();
    let token = Instant::now();
    let mut active = tray.notice.lock().unwrap();
    let mut sent = handle.set_tooltip(&tip).is_ok();
    if let Some(icon) = tray.icon.as_ref().and_then(badged_icon) {
        sent |= handle.set_icon(icon).is_ok();
    }
    if panel {
        if let Some(window) = app.get_window(PANEL) {
            sent |= window.emit("island-notification", message).is_ok();
        }
    }
    if !sent {
        return Ok(false);
    }
    *active = Some((token, tip));
    drop(active);

    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(8)).await;
        let app = handle.clone();
        let _ = handle.run_on_main_thread(move || clear_notice(&app, Some(token)));
    });
    Ok(true)
}

fn clear_notice(app: &AppHandle, token: Option<Instant>) {
    let tray = app.state::<Tray>();
    let visible = tray.policy.lock().unwrap().visible;
    let mut active = tray.notice.lock().unwrap();
    let Some((current, _)) = active.as_ref() else {
        return;
    };
    // An earlier timer must never clear a newer notice, even with identical text.
    if token.is_some_and(|key| key != *current) {
        return;
    }
    *active = None;
    if visible {
        if let Some(handle) = app.tray_handle_by_id(TRAY_ID) {
            let _ = handle.set_tooltip(tooltip());
            if let Some(icon) = &tray.icon {
                let _ = handle.set_icon(icon.clone());
            }
        }
    }
    if let Some(window) = app.get_window(PANEL) {
        let _ = window.emit("island-notification", ());
    }
}

fn tooltip() -> &'static str {
    if crate::tray_language::current() == "zh" {
        "TokenTier · 双击打开主窗口，右键显示菜单"
    } else {
        "TokenTier · Double-click to open, right-click for the menu"
    }
}

fn menu() -> SystemTray {
    SystemTray::new()
        .with_id(TRAY_ID)
        .with_menu(crate::tray_language::menu())
        .with_tooltip(tooltip())
}

pub fn sync_language(app: &AppHandle) -> Result<(), String> {
    let tray = app.state::<Tray>();
    tray.refresh.notify_one();
    if tray.policy.lock().unwrap().visible {
        if let Some(handle) = app.tray_handle_by_id(TRAY_ID) {
            handle
                .set_menu(crate::tray_language::menu())
                .map_err(|e| e.to_string())?;
            let active = tray.notice.lock().unwrap();
            let tip = active.as_ref().map_or(tooltip(), |(_, tip)| tip.as_str());
            handle.set_tooltip(tip).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

// A hidden tray WebView retains its DOM between opens and does not receive
// normal island updates. Clear it immediately on any permission change.
pub(crate) fn reset_snapshot(app: &AppHandle) {
    clear_notice(app, None);
    if let Some(panel) = app.get_window(PANEL) {
        let _ = panel.emit("tray-reset", ());
    }
    app.state::<Tray>().refresh.notify_one();
}

pub fn setup(app: &AppHandle) {
    let handle = app.clone();
    if let Some(panel) = app.get_window(PANEL) {
        panel.listen("tray-ready", move |_| {
            handle.state::<Tray>().refresh.notify_one()
        });
    }
    // Never strand the user with an invisible main window on a failed renderer startup.
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(6)).await;
        startup(&handle, false);
    });
}

fn startup(app: &AppHandle, start_in_tray: bool) {
    if !app.state::<Tray>().started.swap(true, Ordering::Relaxed) && !start_in_tray {
        restore_main_window(app);
    }
}

pub fn configure(app: &AppHandle, requested: TrayPolicy) -> Result<(), String> {
    let tray = app.state::<Tray>();
    // The global event handler stays registered when the tray is rebuilt. Tauri
    // retains destroyed handles by ID, so track visibility in the active policy.
    let mut policy = tray.policy.lock().unwrap();
    let result = policy.apply(requested, |visible| {
        if visible {
            menu().build(app).map_err(|e| e.to_string())?;
        } else {
            app.tray_handle_by_id(TRAY_ID)
                .ok_or("missing Windows tray handle")?
                .destroy()
                .map_err(|e| e.to_string())?;
        }
        Ok(())
    });
    let active = *policy;
    drop(policy);
    if !active.visible {
        clear_notice(app, None);
    }
    if !active.quick_view {
        if let Some(window) = app.get_window(PANEL) {
            let _ = window.emit("island-notification", ());
        }
        tray.clicks.lock().unwrap().cancel();
        hide(app);
    }
    if !active.visible
        && tray.started.load(Ordering::Relaxed)
        && app
            .get_window("main")
            .is_some_and(|w| !w.is_visible().unwrap_or(false))
    {
        restore_main_window(app);
    }
    startup(app, active.start_in_tray);
    result
}

pub fn close_main(app: &AppHandle) {
    if !app.state::<Tray>().policy.lock().unwrap().close_to_tray {
        app.exit(0);
    } else if let Some(main) = app.get_window("main") {
        let _ = main.hide();
    }
}

pub fn hide(app: &AppHandle) {
    if let Some(panel) = app.get_window(PANEL) {
        let _ = panel.hide();
    }
}

pub fn blur(app: &AppHandle) {
    if app
        .get_window(PANEL)
        .is_some_and(|w| w.is_visible().unwrap_or(false))
    {
        app.state::<Tray>()
            .clicks
            .lock()
            .unwrap()
            .blurred(Instant::now());
        hide(app);
    }
}

pub fn on_event(app: &AppHandle, event: SystemTrayEvent) {
    let tray = app.state::<Tray>();
    let policy = *tray.policy.lock().unwrap();
    if !policy.visible {
        return;
    }
    match event {
        SystemTrayEvent::LeftClick { position, size, .. } => {
            if !policy.quick_view {
                restore_main_window(app);
                return;
            }
            let token = tray.clicks.lock().unwrap().schedule(Instant::now());
            let Some(token) = token else { return };
            if app
                .get_window(PANEL)
                .is_some_and(|w| w.is_visible().unwrap_or(false))
            {
                hide(app);
                return;
            }
            let handle = app.clone();
            tauri::async_runtime::spawn(async move {
                // A short grace period keeps a normal double-click from flashing the panel.
                tokio::time::sleep(Duration::from_millis(200)).await;
                let app = handle.clone();
                let _ = handle.run_on_main_thread(move || {
                    let tray = app.state::<Tray>();
                    if !tray.clicks.lock().unwrap().pending(token) {
                        return;
                    }
                    if show(&app, position, size).is_none() {
                        hide(&app);
                        restore_main_window(&app);
                    }
                });
            });
        }
        SystemTrayEvent::DoubleClick { .. } => {
            tray.clicks.lock().unwrap().double_click(Instant::now());
            hide(app);
            restore_main_window(app);
        }
        SystemTrayEvent::RightClick { .. } | SystemTrayEvent::MenuItemClick { .. } => {
            tray.clicks.lock().unwrap().cancel();
            hide(app);
            if let SystemTrayEvent::MenuItemClick { id, .. } = event {
                match id.as_str() {
                    "show" => restore_main_window(app),
                    "hide" => {
                        if let Some(w) = app.get_window("main") {
                            let _ = w.hide();
                        }
                    }
                    "stats" | "logs" | "agents" | "settings" | "about" => {
                        navigate_main_window(app, Some(&id))
                    }
                    "restart" => app.restart(),
                    "quit" => app.exit(0),
                    _ => {}
                }
            }
        }
        _ => {}
    }
}

#[repr(C)]
#[derive(Default, Clone, Copy)]
struct Point {
    x: i32,
    y: i32,
}

#[repr(C)]
#[derive(Default)]
struct MonitorInfo {
    size: u32,
    monitor: Rect,
    work: Rect,
    flags: u32,
}

// Tauri v1 exposes full monitor bounds but not the working area excluding taskbars.
#[link(name = "user32")]
extern "system" {
    fn MonitorFromPoint(point: Point, flags: u32) -> isize;
    fn GetMonitorInfoW(monitor: isize, info: *mut MonitorInfo) -> i32;
    fn GetCursorPos(point: *mut Point) -> i32;
}

fn show(app: &AppHandle, position: PhysicalPosition<f64>, size: PhysicalSize<f64>) -> Option<()> {
    let panel = app.get_window(PANEL)?;
    let mut origin = Point {
        x: position.x as i32,
        y: position.y as i32,
    };
    let mut info = MonitorInfo {
        size: std::mem::size_of::<MonitorInfo>() as u32,
        ..Default::default()
    };
    // SAFETY: the output buffers are initialized Win32 POINT and MONITORINFO layouts.
    // The monitor handle is borrowed only for this call. Explorer may omit the icon rect.
    unsafe {
        if (size.width <= 0. || size.height <= 0.) && GetCursorPos(&mut origin) == 0 {
            return None;
        }
        let monitor = MonitorFromPoint(origin, 2); // MONITOR_DEFAULTTONEAREST
        if monitor == 0 || GetMonitorInfoW(monitor, &mut info) == 0 {
            return None;
        }
    }
    let scale = panel
        .available_monitors()
        .ok()?
        .into_iter()
        .find(|m| m.position().x == info.monitor.left && m.position().y == info.monitor.top)?
        .scale_factor();
    let icon = Rect {
        left: origin.x,
        top: origin.y,
        right: origin.x + size.width as i32,
        bottom: origin.y + size.height as i32,
    };
    let r = placement(info.work, icon, scale);
    panel
        .set_position(PhysicalPosition::new(r.left, r.top))
        .ok()?;
    panel
        .set_size(PhysicalSize::new(
            (r.right - r.left) as u32,
            (r.bottom - r.top) as u32,
        ))
        .ok()?;
    // The regular update immediately below supplies a permission-checked frame.
    let _ = panel.emit("tray-open", ());
    panel.show().ok()?;
    panel.set_focus().ok()?;
    app.state::<Tray>().refresh.notify_one();
    Some(())
}
