// A single update attempt on an otherwise unused GitHub-hosted macOS VM.
// Never dump AX strings, application output, environment variables or images.
import AppKit
import ApplicationServices
import Foundation

func fail(_ message: String) -> Never {
    print("::error::\(message)")
    exit(1)
}

let env = ProcessInfo.processInfo.environment
guard env["GITHUB_ACTIONS"] == "true", env["CI"] == "true",
      env["RUNNER_ENVIRONMENT"] == "github-hosted", env["RUNNER_OS"] == "macOS",
      env["GITHUB_REPOSITORY"] == "Dreamfutura-Stephen/TokenTier",
      env["GITHUB_REF"] == "refs/heads/codex/verify-macos-162-164",
      CommandLine.arguments.count == 3, let original = Int32(CommandLine.arguments[1]), original > 1 else {
    fail("This probe only runs in the dedicated GitHub-hosted macOS job.")
}

let bundleID = "com.tokentier.desktop"
let app = FileManager.default.homeDirectoryForCurrentUser.appendingPathComponent("Applications/TokenTier.app")
let executable = app.appendingPathComponent("Contents/MacOS/tokentier")
let hasAX = AXIsProcessTrusted()
let hasQuartz = CGPreflightPostEventAccess()
print("Permissions: AX=\(hasAX), Quartz=\(hasQuartz)")
guard hasAX || hasQuartz else {
    fail("Runner lacks both Accessibility and Quartz event permissions. No click attempted, result inconclusive.")
}

func waitForUI() { RunLoop.current.run(until: Date(timeIntervalSinceNow: 0.5)) }
func matching(_ process: NSRunningApplication) -> Bool {
    !process.isTerminated && process.bundleIdentifier == bundleID &&
        process.executableURL?.resolvingSymlinksInPath().path == executable.resolvingSymlinksInPath().path
}

func window(_ pid: pid_t) -> CGRect? {
    guard let list = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID)
            as? [[String: Any]] else { return nil }
    for item in list where item[kCGWindowOwnerPID as String] as? pid_t == pid &&
        item[kCGWindowLayer as String] as? Int == 0 {
        guard let bounds = item[kCGWindowBounds as String] as? NSDictionary,
              let rect = CGRect(dictionaryRepresentation: bounds),
              rect.width >= 900, rect.height >= 500 else { continue }
        return rect
    }
    return nil
}

func value(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var result: CFTypeRef?
    return AXUIElementCopyAttributeValue(element, key as CFString, &result) == .success ? result : nil
}

struct Controls {
    var update: AXUIElement?
    var toolbar = false
    var onboarding = false
    var busy = false
    var failure: String?
}

func controls(_ pid: pid_t) -> Controls {
    var result = Controls()
    guard hasAX else { return result }
    let root = AXUIElementCreateApplication(pid)
    AXUIElementSetMessagingTimeout(root, 1)
    let windows = value(root, kAXWindowsAttribute) as? [AXUIElement] ?? []
    var queue = windows
    var index = 0
    while index < min(queue.count, 500) {
        let item = queue[index]
        index += 1
        let role = value(item, kAXRoleAttribute) as? String
        if role == kAXButtonRole {
            let label = [kAXTitleAttribute, kAXDescriptionAttribute, kAXValueAttribute, kAXHelpAttribute]
                .compactMap { value(item, $0) as? String }.joined(separator: " ").lowercased()
            if label.contains("tokentier github") { result.toolbar = true }
            if label.contains("skip without granting access") { result.onboarding = true }
            if label.contains("update now") && label.contains("v1.6.4") &&
                (value(item, kAXEnabledAttribute) as? Bool) != false {
                result.update = item
            }
            if label.contains("downloading") || label.contains("verifying") || label.contains("restarting") {
                result.busy = true
            }
            if label.contains("view release") { result.failure = "Release metadata did not offer an installable asset." }
            if label.contains("installer opened") { result.failure = "Manual installer opened, no automatic replacement." }
            if label.contains("update failed") {
                result.failure = label.contains("verification") ? "Installer verification failed." :
                    label.contains("download failed") ? "Network download failed." : "Update failed in the old client."
            }
        } else if let children = value(item, kAXChildrenAttribute) as? [AXUIElement] {
            queue.append(contentsOf: children)
        }
    }
    return result
}

// The default macOS WindowChrome in v1.6.2 has a 46pt title bar and five
// 32pt icons with 5pt gaps, a 14pt right inset and a 7pt button margin.
// Its update button ends 206pt from the right. No onboarding controls here.
func quartzClick(_ process: NSRunningApplication, _ frame: CGRect) {
    let point = CGPoint(x: frame.maxX - 250, y: frame.minY + 23)
    guard hasQuartz, process.isActive, matching(process), window(original) == frame,
          CGDisplayBounds(CGMainDisplayID()).contains(point) else {
        fail("No safe foreground toolbar target or Quartz permission, result inconclusive.")
    }
    for kind in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] {
        guard let event = CGEvent(mouseEventSource: nil, mouseType: kind, mouseCursorPosition: point, mouseButton: .left)
        else { fail("Could not construct a Quartz event.") }
        event.setIntegerValueField(.mouseEventClickState, value: 1)
        event.postToPid(original)
        Thread.sleep(forTimeInterval: 0.08)
    }
    print("Posted one Quartz click to the original process at the v1.6.2 toolbar position.")
}

let start = Date()
var clicked = false
var sawWindow = false
while Date().timeIntervalSince(start) < 60 {
    waitForUI()
    guard let process = NSRunningApplication(processIdentifier: original), matching(process),
          let frame = window(original) else { continue }
    if !sawWindow {
        print("Original application window visible. PID \(original).")
        sawWindow = true
        if hasAX {
            _ = AXUIElementSetAttributeValue(AXUIElementCreateApplication(original),
                                              "AXManualAccessibility" as CFString, kCFBooleanTrue)
        }
        if !process.isActive { _ = process.activate(options: []) }
    }
    let state = controls(original)
    if let failure = state.failure { fail(failure) }
    if let button = state.update, AXUIElementPerformAction(button, kAXPressAction as CFString) == .success {
        print("Pressed the enabled Update now v1.6.4 button via AX.")
        clicked = true
        break
    }
    if Date().timeIntervalSince(start) >= 25, hasQuartz, process.isActive {
        quartzClick(process, frame)
        clicked = true
        break
    }
}
guard clicked else { fail(sawWindow ? "No usable v1.6.4 update button." : "No visible v1.6.2 main window.") }

let deadline = Date(timeIntervalSinceNow: 395)
var observedProgress = false
var candidate: (pid: pid_t, since: Date)?
while Date() < deadline {
    waitForUI()
    if let previous = NSRunningApplication(processIdentifier: original), !previous.isTerminated {
        let state = controls(original)
        if let failure = state.failure { fail(failure) }
        if state.busy && !observedProgress {
            observedProgress = true
            print("Observed download, verification or restart state.")
        }
        continue
    }
    guard let next = NSRunningApplication.runningApplications(withBundleIdentifier: bundleID)
            .first(where: { $0.processIdentifier != original && matching($0) }),
          let plist = try? Data(contentsOf: app.appendingPathComponent("Contents/Info.plist")),
          let info = try? PropertyListSerialization.propertyList(from: plist, format: nil) as? [String: Any],
          info["CFBundleShortVersionString"] as? String == "1.6.4", window(next.processIdentifier) != nil else {
        candidate = nil
        continue
    }
    if candidate?.pid != next.processIdentifier {
        candidate = (next.processIdentifier, Date())
        print("Original process exited. v1.6.4 appeared at the same path with a new visible window.")
        if hasAX {
            _ = AXUIElementSetAttributeValue(AXUIElementCreateApplication(next.processIdentifier),
                                              "AXManualAccessibility" as CFString, kCFBooleanTrue)
        }
    }
    guard let started = candidate?.since, Date().timeIntervalSince(started) > 8 else { continue }
    let state = controls(next.processIdentifier)
    let ready = state.toolbar && state.onboarding
    if !ready && hasAX && Date().timeIntervalSince(started) < 25 { continue }
    print(ready ? "AX confirmed the v1.6.4 toolbar and onboarding controls." :
        "AX content unavailable. Confirmed stable v1.6.4 main window only.")
    do {
        try "\(next.processIdentifier)\n".write(toFile: CommandLine.arguments[2], atomically: true, encoding: .utf8)
    } catch { fail("Could not write the process identifier.") }
    exit(0)
}
fail("No automatic relaunch into a stable v1.6.4 window before timeout.")
