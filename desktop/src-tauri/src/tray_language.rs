//! Reuse the main window preference when a tray or island starts later.
use std::sync::Mutex;
use tauri::{CustomMenuItem, SystemTrayMenu, SystemTrayMenuItem};

static LANGUAGE: Mutex<&'static str> = Mutex::new("en");

pub fn current() -> &'static str {
    *LANGUAGE.lock().unwrap()
}

pub fn change(lang: &str) -> bool {
    let mut active = LANGUAGE.lock().unwrap();
    let next = match lang {
        "zh" | "zh-tw" => "zh",
        "ja" => "ja",
        _ => "en",
    };
    let changed = *active != next;
    *active = next;
    changed
}

pub fn menu() -> SystemTrayMenu {
    let zh = current() == "zh";
    let item = |id: &str, en: &str, cn: &str| CustomMenuItem::new(id, if zh { cn } else { en });
    let menu = SystemTrayMenu::new()
        .add_item(item("show", "Open TokenTier", "打开 TokenTier"))
        .add_item(item("hide", "Hide window", "隐藏主窗口"))
        .add_native_item(SystemTrayMenuItem::Separator);
    #[cfg(windows)]
    let menu = menu
        .add_item(item("stats", "Data insights", "数据洞察"))
        .add_item(item("logs", "Logs", "日志"));
    #[cfg(not(windows))]
    let menu = menu.add_item(item("status", "Data insights", "数据洞察"));
    menu.add_item(item("agents", "Agents", "智能体配置"))
        .add_item(item("settings", "Settings", "设置"))
        .add_item(item("about", "About TokenTier", "关于 TokenTier"))
        .add_native_item(SystemTrayMenuItem::Separator)
        .add_item(item("restart", "Restart TokenTier", "重启 TokenTier"))
        .add_item(item("quit", "Quit TokenTier", "退出 TokenTier"))
}
