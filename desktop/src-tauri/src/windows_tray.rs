//! Windows notification area flyout. Only the main WebView owns startup preferences.
use crate::tray_behavior::{placement, Clicks, Rect, TrayPolicy};
use crate::{navigate_main_window, restore_main_window};
use std::{
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::{
    AppHandle, CustomMenuItem, Manager, PhysicalPosition, PhysicalSize, SystemTray,
    SystemTrayEvent, SystemTrayMenu, SystemTrayMenuItem,
};
use tokio::sync::Notify;

pub const PANEL: &str = "floating-island";
const TRAY_ID: &str = "tokentier";

#[derive(Default)]
pub struct Tray {
    started: AtomicBool,
    policy: Mutex<TrayPolicy>,
    clicks: Mutex<Clicks>,
    pub refresh: Notify,
}

fn menu() -> SystemTray {
    let menu = SystemTrayMenu::new()
        .add_item(CustomMenuItem::new("show", "打开 TokenTier"))
        .add_item(CustomMenuItem::new("hide", "隐藏主窗口"))
        .add_native_item(SystemTrayMenuItem::Separator)
        .add_item(CustomMenuItem::new("stats", "数据洞察"))
        .add_item(CustomMenuItem::new("logs", "日志"))
        .add_item(CustomMenuItem::new("agents", "智能体配置"))
        .add_item(CustomMenuItem::new("settings", "设置"))
        .add_item(CustomMenuItem::new("about", "关于 TokenTier"))
        .add_native_item(SystemTrayMenuItem::Separator)
        .add_item(CustomMenuItem::new("restart", "重启 TokenTier"))
        .add_item(CustomMenuItem::new("quit", "退出 TokenTier"));
    SystemTray::new()
        .with_id(TRAY_ID)
        .with_menu(menu)
        .with_tooltip("TokenTier · 双击打开主窗口，右键显示菜单")
}

// A hidden tray WebView retains its DOM between opens and does not receive
// normal island updates. Clear it immediately on any permission change.
pub(crate) fn reset_snapshot(app: &AppHandle) {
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
    if !active.quick_view {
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
