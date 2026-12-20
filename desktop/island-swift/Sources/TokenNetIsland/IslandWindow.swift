import AppKit
import SwiftUI

// MARK: - Sizes
// Panel is always max (expanded) size. All visual transitions driven by SwiftUI.
private let panelWidth:  CGFloat = 480
private let panelHeight: CGFloat = 580   // Trend, four breakdown rows and six-month heatmap.

private let hoverOpenDelay:  TimeInterval = 0.15
private let hoverCloseDelay: TimeInterval = 0.55

// MARK: - Shared state (drives all SwiftUI transitions)

struct IslandNotice: Identifiable {
    let id = UUID()
    let title: String
    let body: String
}

class IslandState: ObservableObject {
    @Published var notice: IslandNotice?

    func presentNotice(_ payload: [String: Any], visible: Bool) {
        guard visible,
              let title = (payload["title"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
              let body = (payload["body"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines),
              !title.isEmpty, !body.isEmpty else { return }
        let message = IslandNotice(title: title, body: body)
        notice = message
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) { [weak self] in
            self?.dismissNotice(message)
        }
    }

    func dismissNotice(_ message: IslandNotice) {
        if notice?.id == message.id { notice = nil }
    }

    @Published var expanded: Bool = false
    var expandedHeight: CGFloat = 360
    var compactSize = CGSize(width: 180, height: 34)

    func selectDefaultTab() {
        tab = quotaAllowed || !usageAllowed ? .quota : .usage
    }
    @Published var localAllowed = false
    @Published var quotaAllowed = false
    @Published var usageAllowed = false
    @Published var quota = DeviceQuota()
    @Published var apps = OpenAgents()
    @Published var activity = IslandActivity()
    @Published var collapsedQuotaChannels = Set<String>()
    var selection: QuotaSelection {
        QuotaSelection(quota: quota, apps: apps, activity: activity, balances: balances)
    }
    @Published var balances: [IslandBalance] = []
    @Published var usage = IslandUsage()
    @Published var tab = IslandTab.quota
    @Published var range = UsageRange.today
    @Published var dimension = UsageDimension.model
    @Published var sysInfo: SysInfo = .placeholder
}

// MARK: - IslandWindowController

class IslandWindowController: NSWindowController {

    let state = IslandState()
    private var openTask:  DispatchWorkItem?
    private var closeTask: DispatchWorkItem?
    private var localMonitor:  Any?
    private var globalMonitor: Any?
    /// When true the mouse monitor will not re-expand the panel (used after
    /// the user explicitly presses the close button).
    private var suppressExpand = false

    convenience init() {
        let panel = IslandPanel()
        self.init(window: panel)
        positionPanel()
        // Mount single hostingView with IslandRootView
        let root = IslandRootView(state: state) { [weak self] in
            self?.forceCollapse()
        }
        let hv = IslandHostingView(rootView: root)
        panel.contentView = hv
        panel.orderFrontRegardless()
        startMouseMonitor()
    }

    private func updateAppObserver() {
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        guard state.localAllowed else { return }
        state.apps = .current()
        for event in [NSWorkspace.didActivateApplicationNotification, NSWorkspace.didLaunchApplicationNotification,
                      NSWorkspace.didTerminateApplicationNotification] {
            NSWorkspace.shared.notificationCenter.addObserver(self, selector: #selector(appsChanged), name: event, object: nil)
        }
    }

    @objc private func appsChanged(_ note: Notification) {
        guard state.localAllowed else { return }
        let apps = OpenAgents.current()
        if apps != state.apps { state.apps = apps }
    }

    deinit {
        NSWorkspace.shared.notificationCenter.removeObserver(self)
        if let m = localMonitor  { NSEvent.removeMonitor(m) }
        if let m = globalMonitor { NSEvent.removeMonitor(m) }
    }

    // MARK: - Expand / Collapse

    func expand() {
        guard !state.expanded else { return }
        if state.localAllowed { state.apps = .current() }
        state.selectDefaultTab()
        closeTask?.cancel(); closeTask = nil
        withAnimation(.spring(response: 0.42, dampingFraction: 0.8)) {
            state.expanded = true
        }
    }

    func collapse() {
        openTask?.cancel(); openTask = nil
        closeTask?.cancel(); closeTask = nil
        withAnimation(.smooth(duration: 0.3)) { state.expanded = false }
    }

    func showIsland() {
        window?.orderFrontRegardless()
    }

    func hideIsland() {
        state.notice = nil
        openTask?.cancel(); openTask = nil
        closeTask?.cancel(); closeTask = nil
        withAnimation(.smooth(duration: 0.2)) { state.expanded = false }
        window?.orderOut(nil)
    }

    /// Called by the close button — collapses immediately and prevents
    /// the mouse monitor from re-expanding for a short suppression window.
    func forceCollapse() {
        suppressExpand = true
        openTask?.cancel(); openTask = nil
        closeTask?.cancel(); closeTask = nil
        withAnimation(.smooth(duration: 0.25)) { state.expanded = false }
        // Allow hover-to-expand again after the user moves away
        DispatchQueue.main.asyncAfter(deadline: .now() + 1.2) { [weak self] in
            self?.suppressExpand = false
        }
    }

    func applyData(_ payload: [String: Any]) {
        let previous = state.localAllowed
        state.applyData(payload)
        if previous != state.localAllowed { updateAppObserver() }
    }

    func scheduleCollapse() {
        openTask?.cancel(); openTask = nil
        guard state.expanded, closeTask == nil else { return }
        let task = DispatchWorkItem { [weak self] in
            self?.closeTask = nil
            withAnimation(.smooth(duration: 0.3)) {
                self?.state.expanded = false
            }
        }
        closeTask = task
        DispatchQueue.main.asyncAfter(deadline: .now() + hoverCloseDelay, execute: task)
    }

    // MARK: - Mouse monitor (global — no tracking area needed)

    private func startMouseMonitor() {
        let handle: (NSEvent) -> Void = { [weak self] _ in
            self?.handleMouseMoved()
        }
        localMonitor  = NSEvent.addLocalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged]) { event in
            handle(event); return event
        }
        globalMonitor = NSEvent.addGlobalMonitorForEvents(matching: [.mouseMoved, .leftMouseDragged], handler: handle)
    }

    private func handleMouseMoved() {
        guard let panel = window else { return }
        let loc = NSEvent.mouseLocation
        let pf = panel.frame

        // The fixed backing panel extends below shorter quota and loading views.
        // Let clicks through there, even while the island is open.
        let height = min(pf.height, state.expanded ? state.expandedHeight : state.compactSize.height)
        let width = state.expanded ? pf.width : min(pf.width, state.compactSize.width)
        let hitRect = NSRect(x: pf.midX - width / 2, y: pf.maxY - height, width: width, height: height)
        let inside   = NSMouseInRect(loc, hitRect, false)

        // Passthrough: only block mouse events when mouse is inside the active hit area
        panel.ignoresMouseEvents = !inside

        if inside {
            closeTask?.cancel(); closeTask = nil
        }
        if inside && !state.expanded && !suppressExpand {
            guard openTask == nil else { return }
            let task = DispatchWorkItem { [weak self] in
                self?.openTask = nil
                self?.expand()
            }
            openTask = task
            DispatchQueue.main.asyncAfter(deadline: .now() + hoverOpenDelay, execute: task)
        } else if !inside && state.expanded {
            openTask?.cancel(); openTask = nil
            scheduleCollapse()
        } else if !inside {
            openTask?.cancel(); openTask = nil
        }
    }

    // MARK: - Position (once, panel never moves)

    private func positionPanel() {
        guard let screen = targetScreen(), let panel = window else { return }
        let sf = screen.frame
        let x = sf.minX + (sf.width - panelWidth) / 2
        let y = sf.maxY - panelHeight
        panel.setFrame(NSRect(x: x, y: y, width: panelWidth, height: panelHeight), display: false)
    }

    private func targetScreen() -> NSScreen? {
        NSScreen.screens.first(where: { $0.safeAreaInsets.top > 0 }) ?? NSScreen.main
    }
}

// MARK: - IslandHostingView (accepts first mouse so buttons work without app focus)

private final class IslandHostingView<Content: View>: NSHostingView<Content> {
    override func acceptsFirstMouse(for event: NSEvent?) -> Bool { true }
}

// MARK: - IslandPanel (fixed size, never resizes)

class IslandPanel: NSPanel {
    init() {
        super.init(
            contentRect: NSRect(origin: .zero, size: NSSize(width: panelWidth, height: panelHeight)),
            styleMask: [.borderless, .nonactivatingPanel],
            backing: .buffered,
            defer: false
        )
        isOpaque = false
        backgroundColor = .clear
        level = NSWindow.Level(rawValue: Int(CGWindowLevelForKey(.mainMenuWindow)) + 3)
        collectionBehavior = [.canJoinAllSpaces, .stationary, .ignoresCycle, .fullScreenAuxiliary]
        hasShadow = false
        ignoresMouseEvents = true   // start transparent; enabled only when mouse enters pill
        isMovable = false
        acceptsMouseMovedEvents = true
    }

}
