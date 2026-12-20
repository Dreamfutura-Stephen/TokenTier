import AppKit
import SwiftUI

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let delegate = AppDelegate()
app.delegate = delegate
app.run()

class AppDelegate: NSObject, NSApplicationDelegate {
    var islandController: IslandWindowController?
    var ipcServer: IPCServer?
    private var parentWatcher: DispatchSourceProcess?

    func applicationDidFinishLaunching(_ notification: Notification) {
        islandController = IslandWindowController()
        islandController?.showWindow(nil)

        ipcServer = IPCServer { [weak self] payload in
            guard let cmd = payload["cmd"] as? String else { return }
            DispatchQueue.main.async {
                switch cmd {
                case "show":
                    self?.islandController?.showIsland()
                case "hide":
                    self?.islandController?.hideIsland()
                case "notify":
                    if let island = self?.islandController {
                        island.state.presentNotice(payload, visible: island.window?.isVisible == true)
                    }
                case "expand":
                    self?.islandController?.expand()
                case "collapse":
                    self?.islandController?.collapse()
                case "set_lang":
                    if let lang = payload["lang"] as? String {
                        IslandStrings.shared.apply(lang: lang)
                    }
                case "update_data":
                    if let lang = payload["lang"] as? String {
                        IslandStrings.shared.apply(lang: lang)
                    }
                    self?.islandController?.applyData(payload)
                default:
                    break
                }
            }
        }
        ipcServer?.start()
        watchParentProcess()
    }

    // MARK: - Parent process lifecycle

    private func watchParentProcess() {
        guard let pidStr = ProcessInfo.processInfo.environment["TOKENNET_PARENT_PID"],
              let pid = pid_t(pidStr) else {
            // Not launched by Tauri (e.g. manual dev run) — no-op
            return
        }

        let source = DispatchSource.makeProcessSource(
            identifier: pid,
            eventMask: .exit,
            queue: .main
        )
        source.setEventHandler {
            // Parent exited — close island gracefully
            NSApp.terminate(nil)
        }
        source.resume()
        parentWatcher = source
    }
}
