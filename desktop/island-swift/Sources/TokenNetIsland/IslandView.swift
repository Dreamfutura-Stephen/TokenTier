import SwiftUI
import AppKit

// MARK: - Root view (single hostingView, state-driven like open-island)

struct IslandRootView: View {
    @ObservedObject var state: IslandState
    var onClose: () -> Void

    @State private var isHovering = false
    @State private var compactPlayback = CompactQuotaScroll()

    private let openAnim  = Animation.spring(response: 0.42, dampingFraction: 0.8)
    private let closeAnim = Animation.smooth(duration: 0.3)

    var body: some View {
        GeometryReader { geo in
            ZStack(alignment: .top) {
                Color.clear

                VStack(spacing: 0) {
                    // ── Compact pill — visible only when collapsed ─
                    if !state.expanded {
                        IslandCompactView(onTap: {
                            state.selectDefaultTab()
                            withAnimation(openAnim) { state.expanded = true }
                        }, selection: state.quotaAllowed ? state.selection : nil,
                           loading: state.quotaAllowed && state.quota.loading, playback: compactPlayback, notice: state.notice)
                        .onGeometryChange(for: CGSize.self) { $0.size } action: { size in
                            state.compactSize = size
                        }
                        .transition(.opacity.combined(with: .scale(scale: 0.95, anchor: .top)))
                    }

                    // ── Expanded content ──────────────────────────
                    if state.expanded {
                        IslandExpandedBodyView(state: state, onClose: onClose)
                            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height in
                                state.expandedHeight = height
                            }
                            .transition(
                                .asymmetric(
                                    insertion: .move(edge: .top).combined(with: .opacity),
                                    removal:   .move(edge: .top).combined(with: .opacity)
                                )
                            )
                    }
                }
                .background(Color.black.opacity(0.95))
                .clipShape(IslandPanelShape(
                    topCornerRadius: state.expanded
                        ? IslandPanelShape.openedTop
                        : IslandPanelShape.closedTop,
                    bottomCornerRadius: state.expanded
                        ? IslandPanelShape.openedBottom
                        : IslandPanelShape.closedBottom
                ))
                .overlay(
                    IslandPanelShape(
                        topCornerRadius: state.expanded
                            ? IslandPanelShape.openedTop : IslandPanelShape.closedTop,
                        bottomCornerRadius: state.expanded
                            ? IslandPanelShape.openedBottom : IslandPanelShape.closedBottom
                    )
                    .stroke(Color.white.opacity(state.expanded ? 0.07 : 0.04), lineWidth: 1)
                )
                .fixedSize(horizontal: !state.expanded, vertical: true)
                .frame(maxWidth: state.expanded ? 480 : nil, alignment: .top)
                .scaleEffect(
                    state.expanded ? 1 : (isHovering ? 1.028 : 1),
                    anchor: .top
                )
                .animation(state.expanded ? openAnim : closeAnim, value: state.expanded)
                .onHover { hovering in
                    withAnimation(.spring(response: 0.38, dampingFraction: 0.8)) {
                        isHovering = hovering
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .top)
        }
        .ignoresSafeArea()
    }
}

// MARK: - Compact View

private let compactHeight:   CGFloat = 34

struct IslandCompactView: View {
    var onTap: () -> Void
    let selection: QuotaSelection?
    let loading: Bool
    let playback: CompactQuotaScroll
    var notice: IslandNotice? = nil
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var distance: CGFloat = 0
    @State private var atEnd = false
    @ObservedObject private var L = IslandStrings.shared

    var body: some View {
        Group {
            if let notice {
                IslandNoticeView(notice: notice, compact: true)
                    .frame(maxWidth: CompactQuotaScroll.maxWidth, alignment: .leading)
                    .padding(.horizontal, 18).frame(height: compactHeight)
            } else if let plans = selection?.compactPlans, !plans.isEmpty {
                HStack(spacing: 10) {
                    ForEach(plans) { plan in
                        if plan.id != plans.first?.id {
                            Color.white.opacity(0.24).frame(width: 1, height: 12).accessibilityHidden(true)
                        }
                        QuotaView(plan: plan, compact: true, multiple: plans.count > 1, loading: loading)
                    }
                }
                .fixedSize()
                .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width in
                    distance = CompactQuotaScroll.distance(for: width)
                }
                .offset(x: atEnd ? -distance : 0)
                .frame(minWidth: 0, maxWidth: CompactQuotaScroll.maxWidth, alignment: .leading)
                .frame(height: compactHeight)
                .padding(.horizontal, 18)
                .mask {
                    // Fade only in the padding so a percentage at the viewport edge stays readable.
                    LinearGradient(stops: [
                        .init(color: .clear, location: 0.015), .init(color: .white, location: 0.038),
                        .init(color: .white, location: 0.962), .init(color: .clear, location: 0.985)
                    ], startPoint: .leading, endPoint: .trailing)
                }
                .task(id: distance > 0 && !reduceMotion) { await scrollIfNeeded() }
            } else if loading || selection?.guides.isEmpty == false {
                HStack(spacing: 8) {
                    if loading { QuotaSpinner().frame(width: 10, height: 10) }
                    Text(loading ? L.loadingQuota : L.viewGuide).foregroundStyle(.white)
                    Image(systemName: "chevron.down").foregroundStyle(.white.opacity(0.6))
                }
                .font(.system(size: 11, weight: .semibold))
                .padding(.horizontal, 18).frame(height: compactHeight)
            } else {
                IdleLogoView()
                    .padding(.horizontal, 16)
                    .frame(height: compactHeight)
                    .fixedSize(horizontal: true, vertical: false)
            }
        }
        .background(Color.black.opacity(0.95))
        .clipShape(IslandPanelShape(topCornerRadius: IslandPanelShape.closedTop, bottomCornerRadius: IslandPanelShape.closedBottom))
        .contentShape(IslandPanelShape(topCornerRadius: IslandPanelShape.closedTop, bottomCornerRadius: IslandPanelShape.closedBottom))
        .onTapGesture { onTap() }
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { onTap() }
    }

    private func scrollIfNeeded() async {
        atEnd = false
        guard distance > 0, !reduceMotion else { return }
        do {
            while !Task.isCancelled {
                try await Task.sleep(until: playback.start(after: .now), clock: .continuous)
                let duration = playback.begin(at: .now, distance: distance)
                withAnimation(.linear(duration: duration)) { atEnd = true }
                try await Task.sleep(for: .seconds(duration) + CompactQuotaScroll.endPause)
                atEnd = false
            }
        } catch {
            // Expansion, reduced motion or a shorter row cancels the sleeping task.
            atEnd = false
        }
    }
}

// MARK: - Idle state: breathing dot + tokentier

private enum IslandBrandAsset {
    static func image(named name: String) -> NSImage? {
        if let resourceDir = ProcessInfo.processInfo.environment["TOKENTIER_ISLAND_RESOURCE_DIR"] {
            let url = URL(fileURLWithPath: resourceDir).appendingPathComponent("\(name).png")
            if let image = NSImage(contentsOf: url) {
                return image
            }
        }

        return nil
    }
}

private struct IslandBrandImage: View {
    let name: String
    let fallback: String
    let width: CGFloat
    let height: CGFloat

    var body: some View {
        if let nsImage = IslandBrandAsset.image(named: name) {
            Image(nsImage: nsImage)
                .resizable()
                .scaledToFit()
                .frame(width: width, height: height)
        } else {
            Text(fallback)
                .font(.system(size: height * 0.72, weight: .bold))
                .foregroundColor(Color(red: 0.82, green: 1, blue: 0.08))
                .frame(height: height)
        }
    }
}

struct IdleLogoView: View {
    @State private var glowing = false
    @ObservedObject private var L = IslandStrings.shared

    var body: some View {
        HStack(spacing: 6) {
            Circle()
                .fill(Color(red: 0, green: 0.83, blue: 0.67))
                .frame(width: 6, height: 6)
                .opacity(glowing ? 1.0 : 0.35)
                .scaleEffect(glowing ? 1.2 : 0.9)
                .animation(
                    .easeInOut(duration: 1.4).repeatForever(autoreverses: true),
                    value: glowing
                )

            IslandBrandImage(name: "tokentier-logo-mark", fallback: "∞", width: 34, height: 16)

            IslandBrandImage(name: "tokentier-wordmark", fallback: "TokenTier", width: 62, height: 11)

            Text(L.noLocalQuota)
                .font(.system(size: 9.5, weight: .medium))
                .foregroundColor(.white.opacity(0.46))
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
        }
        .onAppear { glowing = true }
    }
}

// MARK: - Island panel shape (direct port of open-island's NotchShape)
// topCornerRadius  : concave inward arc at top-left and top-right
// bottomCornerRadius: convex outward arc at bottom-left and bottom-right
// Both radii are animatable so SwiftUI can interpolate during expand/collapse.

struct IslandPanelShape: Shape {
    var topCornerRadius:    CGFloat
    var bottomCornerRadius: CGFloat

    // Animatable so SwiftUI interpolates the shape during transitions
    var animatableData: AnimatablePair<CGFloat, CGFloat> {
        get { AnimatablePair(topCornerRadius, bottomCornerRadius) }
        set { topCornerRadius = newValue.first; bottomCornerRadius = newValue.second }
    }

    func path(in rect: CGRect) -> Path {
        let topR = min(topCornerRadius, rect.width / 4, rect.height / 4)
        let botR = min(bottomCornerRadius, rect.width / 4, rect.height / 2)
        var p = Path()

        // top-left — concave inward curve (control point is to the right of
        // the start, at the same y=minY, pulling the curve inward)
        p.move(to: CGPoint(x: rect.minX, y: rect.minY))
        p.addQuadCurve(
            to:      CGPoint(x: rect.minX + topR, y: rect.minY + topR),
            control: CGPoint(x: rect.minX + topR, y: rect.minY)
        )

        // left edge down
        p.addLine(to: CGPoint(x: rect.minX + topR, y: rect.maxY - botR))

        // bottom-left convex arc
        p.addQuadCurve(
            to:      CGPoint(x: rect.minX + topR + botR, y: rect.maxY),
            control: CGPoint(x: rect.minX + topR, y: rect.maxY)
        )

        // bottom edge
        p.addLine(to: CGPoint(x: rect.maxX - topR - botR, y: rect.maxY))

        // bottom-right convex arc
        p.addQuadCurve(
            to:      CGPoint(x: rect.maxX - topR, y: rect.maxY - botR),
            control: CGPoint(x: rect.maxX - topR, y: rect.maxY)
        )

        // right edge up
        p.addLine(to: CGPoint(x: rect.maxX - topR, y: rect.minY + topR))

        // top-right — concave inward curve
        p.addQuadCurve(
            to:      CGPoint(x: rect.maxX, y: rect.minY),
            control: CGPoint(x: rect.maxX - topR, y: rect.minY)
        )

        // top edge back to start
        p.addLine(to: CGPoint(x: rect.minX, y: rect.minY))
        p.closeSubpath()
        return p
    }

    // Preset sizes matching open-island constants
    static let closedTop:    CGFloat = 6
    static let closedBottom: CGFloat = 20
    static let openedTop:    CGFloat = 10
    static let openedBottom: CGFloat = 26
}

// MARK: - Expanded Full View
// Unified background: top corners square (flush with screen top), bottom rounded.
// Pill content is inlined directly (no IslandCompactView wrapper) to avoid
// the nested RoundedRectangle background that would break the top corners.

struct IslandExpandedBodyView: View {
    @ObservedObject var state: IslandState
    var onClose: () -> Void

    @ObservedObject private var L = IslandStrings.shared

    var body: some View {
        VStack(spacing: 0) {
            ExpandedHeader(sysInfo: state.sysInfo, notice: state.notice, onClose: onClose)
            HStack(spacing: 3) {
                ForEach(IslandTab.allCases, id: \.self) { tab in
                    let active = state.tab == tab
                    Button { state.tab = tab } label: {
                        Label(L.title(for: tab), systemImage: tab == .quota ? "gauge.medium" : "chart.bar.fill")
                            .font(.system(size: 12, weight: .semibold))
                            .foregroundStyle(active ? islandAccent : .white.opacity(0.65))
                            .frame(maxWidth: .infinity, minHeight: 28)
                            .background(active ? Color.white.opacity(0.1) : .clear, in: RoundedRectangle(cornerRadius: 7))
                            .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(active ? .isSelected : [])
                }
            }
            .padding(3)
            .background(Color.white.opacity(0.055), in: RoundedRectangle(cornerRadius: 10))
            .padding(.horizontal, 21)
            Group {
                if state.tab == .quota ? !state.quotaAllowed : !state.usageAllowed {
                    VStack(spacing: 8) {
                        Text(state.tab == .quota ? L.quotaDisabled : L.usageDisabled)
                            .foregroundStyle(.white.opacity(0.8))
                        Button(L.manageSources) { openMainApp(path: "sources") }
                            .buttonStyle(.plain).foregroundStyle(islandAccent)
                    }
                    .font(.system(size: 12))
                    .frame(maxWidth: .infinity, minHeight: 74)
                    .background(Color.white.opacity(0.045), in: RoundedRectangle(cornerRadius: 12))
                } else if state.tab == .quota {
                    QuotaPanel(state: state)
                } else {
                    UsagePanel(usage: state.usage, range: $state.range, dimension: $state.dimension)
                }
            }
            .padding(.horizontal, 21)
            .padding(.top, 10)
            .padding(.bottom, 14)
        }
        .background(Color.black.opacity(0.95))
        .clipShape(IslandPanelShape(topCornerRadius: IslandPanelShape.openedTop, bottomCornerRadius: IslandPanelShape.openedBottom))
    }
}

// MARK: - Header

private struct IslandNoticeView: View {
    let notice: IslandNotice
    let compact: Bool

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "bell.fill").foregroundStyle(islandAccent)
            let title = Text(notice.title).fontWeight(.semibold).foregroundColor(.white)
            let body = Text(notice.body).foregroundColor(.white.opacity(0.8))
            if compact {
                Text("\(title)  \(body)")
            } else {
                VStack(alignment: .leading, spacing: 2) {
                    title
                    body
                }
            }
        }
        .lineLimit(1)
        .font(.system(size: 11, weight: .medium))
        .accessibilityElement(children: .combine)
        .help(notice.title + " · " + notice.body)
    }
}

struct ExpandedHeader: View {
    let sysInfo: SysInfo
    let notice: IslandNotice?
    var onClose: () -> Void
    @ObservedObject private var L = IslandStrings.shared

    var body: some View {
        HStack(spacing: 12) {
            if let notice {
                IslandNoticeView(notice: notice, compact: false)
            } else {
                Button { openMainApp(path: "workbench") } label: {
                    HStack(spacing: 4) {
                        Text("TokenTier")
                        Image(systemName: "arrow.up.right")
                    }
                    .font(.system(size: 11, weight: .semibold))
                    .foregroundColor(.white.opacity(0.85))
                }
                .buttonStyle(.plain)
                .help(L.dashboard)

                // CPU pill
                statPill(icon: "cpu",
                         value: "\(sysInfo.cpuPct)%",
                         color: sysInfo.cpuPct > 80
                            ? Color(red: 1, green: 0.35, blue: 0.35)
                            : Color(red: 0, green: 0.83, blue: 0.67))

                // Memory pill
                statPill(icon: "memorychip",
                         value: "\(sysInfo.memPct)%",
                         color: sysInfo.memPct > 80
                            ? Color(red: 1, green: 0.35, blue: 0.35)
                            : Color(red: 0.06, green: 0.52, blue: 0.89))
            }

            Spacer(minLength: 0)

            // 设置
            Button(action: { openMainApp(path: "settings") }) {
                Image(systemName: "gearshape")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundColor(.white.opacity(0.5))
                    .frame(width: 26, height: 26)
                    .background(Color.white.opacity(0.08))
                    .clipShape(RoundedRectangle(cornerRadius: 7))
            }
            .buttonStyle(.plain)
            .help(L.settings)

            // 关闭
            Button(action: onClose) {
                Image(systemName: "xmark")
                    .font(.system(size: 9, weight: .bold))
                    .foregroundColor(.white.opacity(0.5))
                    .frame(width: 26, height: 26)
                    .background(Color.white.opacity(0.08))
                    .clipShape(RoundedRectangle(cornerRadius: 7))
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 14)
        .frame(height: 44)
    }

    @ViewBuilder
    private func statPill(icon: String, value: String, color: Color) -> some View {
        HStack(spacing: 4) {
            Image(systemName: icon)
                .font(.system(size: 10))
                .foregroundColor(color)
            Text(value)
                .font(.system(size: 11, weight: .semibold))
                .foregroundColor(.white.opacity(0.8))
        }
        .padding(.horizontal, 8)
        .padding(.vertical, 4)
        .background(Color.white.opacity(0.07))
        .clipShape(Capsule())
    }
}

// Activate the main tokentier desktop app.
// 1. Ask the running Tauri process to restore and navigate.
// 2. Otherwise launch the installed or locally built app bundle.
func openMainApp(path: String) {
    if sendMainAppCommand(path: path) {
        return
    }

    // 1. Activate if already running — match by bundle ID or app name
    let running = NSWorkspace.shared.runningApplications
    let target = running.first(where: {
        let bid = ($0.bundleIdentifier ?? "").lowercased()
        let name = ($0.localizedName ?? "").lowercased()
        return bid == "com.tokentier.desktop"
            || bid.contains("tokentier")
            || bid.contains("tokennet")
            || name == "tokentier"
            || name.contains("tokentier")
            || name.contains("tokennet")
    })
    if let app = target {
        app.activate(options: .activateIgnoringOtherApps)
        return
    }

    // 2. Prefer the app that contains this helper, even outside /Applications.
    let targetDir = Bundle.main.executableURL?.deletingLastPathComponent().deletingLastPathComponent()
    let host = targetDir?.deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
    let home = NSHomeDirectory()
    var appCandidates = [
        "/Applications/tokentier.app",
        "/Applications/TokenTier.app",
        home + "/Applications/tokentier.app",
        home + "/Applications/TokenTier.app",
        "/Applications/TokenNet.app",
        home + "/Applications/TokenNet.app",
    ]
    if let host, host.pathExtension == "app", Bundle(url: host)?.bundleIdentifier == "com.tokentier.desktop" {
        appCandidates.insert(host.path, at: 0)
    }
    for appPath in appCandidates {
        if FileManager.default.fileExists(atPath: appPath) {
            let configuration = NSWorkspace.OpenConfiguration()
            configuration.activates = true
            configuration.arguments = ["--tokentier-open-page", path]
            NSWorkspace.shared.openApplication(
                at: URL(fileURLWithPath: appPath),
                configuration: configuration
            )
            return
        }
    }

    // 3. The development helper is staged at src-tauri/target/island/TokenNetIsland.
    guard let targetDir, targetDir.lastPathComponent == "target",
          targetDir.deletingLastPathComponent().lastPathComponent == "src-tauri" else { return }
    let srcTauri = targetDir.deletingLastPathComponent().path
    let devBins = [
        srcTauri + "/target/debug/tokentier-desktop",
        srcTauri + "/target/debug/tokentier",
        srcTauri + "/target/debug/tokennet-desktop",
    ]
    for devBin in devBins {
        if FileManager.default.fileExists(atPath: devBin) {
            let proc = Process()
            proc.executableURL = URL(fileURLWithPath: devBin)
            proc.currentDirectoryURL = URL(fileURLWithPath: srcTauri)
            proc.arguments = ["--tokentier-open-page", path]
            try? proc.run()
            return
        }
    }
}

func requestQuotaRefresh() -> Bool {
    sendDesktopMessage(["cmd": "refresh_quota"])
}

private func sendMainAppCommand(path: String) -> Bool {
    sendDesktopMessage(["cmd": "open_main", "page": path])
}

private func sendDesktopMessage(_ message: [String: String]) -> Bool {
    let socketPath = "/tmp/tokentier-desktop.sock"
    let fd = socket(AF_UNIX, SOCK_STREAM, 0)
    guard fd >= 0 else { return false }
    defer { close(fd) }

    var addr = sockaddr_un()
    addr.sun_family = sa_family_t(AF_UNIX)
    withUnsafeMutablePointer(to: &addr.sun_path) { ptr in
        socketPath.withCString { cstr in
            ptr.withMemoryRebound(to: CChar.self, capacity: 108) { dst in
                _ = strlcpy(dst, cstr, 108)
            }
        }
    }

    let connected = withUnsafePointer(to: &addr) { ptr -> Int32 in
        ptr.withMemoryRebound(to: sockaddr.self, capacity: 1) { sockPtr in
            connect(fd, sockPtr, socklen_t(MemoryLayout<sockaddr_un>.size))
        }
    }
    guard connected == 0 else { return false }

    guard var bytes = try? JSONSerialization.data(withJSONObject: message) else { return false }
    bytes.append(0x0A)
    var noSignal: Int32 = 1
    setsockopt(fd, SOL_SOCKET, SO_NOSIGPIPE, &noSignal, socklen_t(MemoryLayout<Int32>.size))
    let written = bytes.withUnsafeBytes { buffer -> Int in
        guard let baseAddress = buffer.baseAddress else { return -1 }
        return write(fd, baseAddress, bytes.count)
    }

    return written == bytes.count
}

// MARK: - SysInfo Model

struct SysInfo {
    var cpuPct: Int
    var memPct: Int

    static var placeholder: SysInfo {
        SysInfo(
            cpuPct: 0,
            memPct: 0
        )
    }
}

extension IslandState {
    func applyData(_ payload: [String: Any]) {
        // A status-only frame may omit data. Explicit revocation discards it.
        if let allowed = payload["localAllowed"] as? Bool, localAllowed != allowed {
            localAllowed = allowed
            if !allowed {
                apps = OpenAgents()
                activity = IslandActivity()
            }
        }
        if let allowed = payload["quotaAllowed"] as? Bool, quotaAllowed != allowed {
            quotaAllowed = allowed
            if !allowed {
                quota = DeviceQuota()
                balances = []
                collapsedQuotaChannels.removeAll()
            }
        }
        if let allowed = payload["usageAllowed"] as? Bool, usageAllowed != allowed {
            usageAllowed = allowed
            if !allowed { usage = IslandUsage() }
        }
        // A new quota frame must confirm the current callers. CPU-only updates may omit them.
        if localAllowed && quotaAllowed, ["quota", "localCalls", "recentLocalIds", "activeAgentIds", "planActivity"].contains(where: { payload[$0] != nil }) {
            activity = IslandActivity(payload)
        }
        if !quotaAllowed { activity = IslandActivity() }
        if !usageAllowed { activity.records = [] }
        if quotaAllowed, let data = payload["quota"] as? [String: Any] {
            quota = DeviceQuota(data, plans: payload["agentPlans"] as? [[String: Any]] ?? [])
        }
        if quotaAllowed, let rows = payload["balances"] as? [[String: Any]] {
            balances = rows.compactMap(IslandBalance.init)
        }
        if !collapsedQuotaChannels.isEmpty && (payload["quota"] != nil || payload["balances"] != nil) {
            let kept = collapsedQuotaChannels.intersection(selection.groups.filter(\.collapsible).map(\.id))
            if kept != collapsedQuotaChannels { collapsedQuotaChannels = kept }
        }
        // The smaller status frames omit usage between background scans.
        if usageAllowed, let data = payload["usage"] as? [String: Any] {
            usage = IslandUsage(data)
        }
        if let system = payload["system"] as? [String: Any] {
            sysInfo = SysInfo(
                cpuPct: intValue(system["cpuPct"]),
                memPct: intValue(system["memPct"])
            )
        }
    }
}

private func intValue(_ value: Any?) -> Int {
    if let int = value as? Int { return int }
    if let int64 = value as? Int64 { return Int(int64) }
    if let double = value as? Double { return Int(double) }
    if let string = value as? String { return Int(string) ?? 0 }
    return 0
}

// The root keeps the deadline across expansions and quota refreshes.
final class CompactQuotaScroll {
    static let maxWidth: CGFloat = 428 // Leave room for padding and hover scaling inside 480 pt.
    static let endPause: Duration = .seconds(2)
    private var nextStart: ContinuousClock.Instant?

    static func distance(for width: CGFloat) -> CGFloat {
        max(0, width - maxWidth)
    }

    func start(after now: ContinuousClock.Instant) -> ContinuousClock.Instant {
        max(now + .seconds(3), nextStart ?? now)
    }

    func begin(at now: ContinuousClock.Instant, distance: CGFloat) -> TimeInterval {
        let duration = Double(distance) / 28
        nextStart = now + .seconds(duration) + Self.endPause + .seconds(180)
        return duration
    }
}
