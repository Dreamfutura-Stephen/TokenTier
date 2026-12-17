import SwiftUI
import AppKit

// MARK: - Root view (single hostingView, state-driven like open-island)

struct IslandRootView: View {
    @ObservedObject var state: IslandState
    var onClose: () -> Void

    @State private var isHovering = false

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
                            state.tab = .quota
                            withAnimation(openAnim) { state.expanded = true }
                        }, selection: state.selection, loading: state.quota.loading)
                        .frame(height: 34)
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

private let compactMinWidth: CGFloat = 180
private let compactMaxWidth: CGFloat = 480
private let compactHeight:   CGFloat = 34

struct IslandCompactView: View {
    var onTap: () -> Void
    let selection: QuotaSelection
    let loading: Bool
    @ObservedObject private var L = IslandStrings.shared

    var body: some View {
        Group {
            if let tool = selection.primary {
                if !tool.hasDetails {
                    HStack(spacing: 8) {
                        Text(tool.plan.title).foregroundStyle(.white)
                        if loading { QuotaSpinner().frame(width: 10, height: 10) }
                        Text(loading ? L.loadingQuota : tool.canRefresh ? L.noLocalQuota : L.viewGuide)
                            .foregroundStyle(islandAccent)
                        Image(systemName: "chevron.down").foregroundStyle(.white.opacity(0.6))
                    }
                    .font(.system(size: 11, weight: .semibold))
                    .padding(.horizontal, 18).frame(height: compactHeight)
                } else {
                    QuotaView(tool: tool, compact: true)
                }
            } else if let route = selection.primaryGateway {
                AgentInlineRow(agents: [route]).padding(.horizontal, 16)
            } else if !selection.routes.isEmpty {
                AgentMarqueeView(agents: selection.routes)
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

            Text(L.noRunningAgents)
                .font(.system(size: 9.5, weight: .medium))
                .foregroundColor(.white.opacity(0.46))
                .lineLimit(1)
                .fixedSize(horizontal: true, vertical: false)
        }
        .onAppear { glowing = true }
    }
}

// MARK: - Agent inline row (used both in marquee and static)

struct AgentInlineRow: View {
    let agents: [AgentInfo]

    var body: some View {
        HStack(spacing: 8) {
            ForEach(Array(agents.enumerated()), id: \.element.id) { i, agent in
                if i > 0 {
                    Rectangle()
                        .fill(Color.white.opacity(0.2))
                        .frame(width: 1, height: 12)
                }
                AgentInlineCell(agent: agent)
            }
        }
        .padding(.horizontal, 14)
    }
}

// MARK: - Width preference key

private struct ContentWidthKey: PreferenceKey {
    static var defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value = max(value, nextValue())
    }
}

// MARK: - Marquee (scrolls only when content wider than compactMaxWidth)

struct AgentMarqueeView: View {
    let agents: [AgentInfo]

    @State private var naturalWidth: CGFloat = 0
    @State private var offset: CGFloat = 0

    private var pillWidth: CGFloat {
        min(max(naturalWidth, compactMinWidth), compactMaxWidth)
    }
    private var needsScroll: Bool { naturalWidth > compactMaxWidth }

    var body: some View {
        // Invisible sizer — measures the natural row width
        AgentInlineRow(agents: agents)
            .fixedSize()
            .hidden()
            .background(
                GeometryReader { geo in
                    Color.clear.preference(key: ContentWidthKey.self,
                                           value: geo.size.width)
                }
            )
            .onPreferenceChange(ContentWidthKey.self) { w in
                if w > 0 { naturalWidth = w }
            }
            // Overlay the actual visible pill on top, sized to pillWidth
            .overlay(
                Group {
                    if needsScroll {
                        HStack(spacing: 0) {
                            AgentInlineRow(agents: agents).fixedSize()
                            AgentInlineRow(agents: agents).fixedSize()
                        }
                        .offset(x: offset)
                        .onAppear { startScroll() }
                        .onChange(of: naturalWidth) { _ in startScroll() }
                    } else {
                        AgentInlineRow(agents: agents)
                            .fixedSize()
                    }
                }
                .frame(width: pillWidth, height: compactHeight, alignment: .center)
                .clipped()
            )
            .frame(width: pillWidth, height: compactHeight)
    }

    private func startScroll() {
        guard naturalWidth > compactMaxWidth else { return }
        offset = 0
        withAnimation(.linear(duration: Double(naturalWidth) / 40)
                        .repeatForever(autoreverses: false)) {
            offset = -naturalWidth
        }
    }
}

struct AgentInlineCell: View {
    let agent: AgentInfo

    var body: some View {
        HStack(spacing: 4) {
            Text(agent.shortName)
                .font(.system(size: 11, weight: .semibold))
                .foregroundColor(.white.opacity(0.9))
            Text(agent.sessionTime)
                .font(.system(size: 10))
                .foregroundColor(.white.opacity(0.45))
            if !agent.visibleTiers.isEmpty {
                Text("\(agent.pillRemainingPct)%")
                .font(.system(size: 10, weight: .semibold))
                    .foregroundColor(agent.pillColor)
            }
            if !agent.timeRemaining.isEmpty {
                Text(agent.timeRemaining)
                    .font(.system(size: 10))
                    .foregroundColor(.white.opacity(0.35))
            }
        }
    }
}

struct IconBtn: View {
    let systemName: String
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Image(systemName: systemName)
                .font(.system(size: 10, weight: .medium))
                .foregroundColor(.white.opacity(0.5))
                .frame(width: 22, height: 22)
                .background(Color.white.opacity(0.06))
                .clipShape(RoundedRectangle(cornerRadius: 5))
        }
        .buttonStyle(.plain)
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
            ExpandedHeader(sysInfo: state.sysInfo, onClose: onClose)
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
                switch state.tab {
                case .quota:
                    QuotaPanel(state: state)
                case .usage:
                    UsagePanel(usage: state.usage, range: $state.range)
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

struct ExpandedHeader: View {
    let sysInfo: SysInfo
    var onClose: () -> Void
    @ObservedObject private var L = IslandStrings.shared

    var body: some View {
        HStack(spacing: 12) {
            // 网络状态
            HStack(spacing: 5) {
                Circle()
                    .fill(sysInfo.networkOK
                          ? Color(red: 0, green: 0.83, blue: 0.67)
                          : Color(red: 1, green: 0.35, blue: 0.35))
                    .frame(width: 5, height: 5)
                Text(L.gateway + " · " + (sysInfo.networkOK ? L.connected : L.offline))
                    .font(.system(size: 11, weight: .medium))
                    .foregroundColor(.white.opacity(0.75))
            }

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

            Spacer(minLength: 0)

            // 设置
            Button(action: { openMainApp(path: "workbench") }) {
                Image(systemName: "gearshape")
                    .font(.system(size: 11, weight: .medium))
                    .foregroundColor(.white.opacity(0.5))
                    .frame(width: 26, height: 26)
                    .background(Color.white.opacity(0.08))
                    .clipShape(RoundedRectangle(cornerRadius: 7))
            }
            .buttonStyle(.plain)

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

// MARK: - Agent Detail Card  (open-island task-row style)

struct AgentDetailCard: View {
    let agent: AgentInfo
    @ObservedObject private var L = IslandStrings.shared

    private var statusColor: Color {
        agent.status == "Running"
            ? Color(red: 0, green: 0.83, blue: 0.67)
            : Color.white.opacity(0.3)
    }
    private var gatewayColor: Color {
        agent.gatewayOK
            ? Color(red: 0, green: 0.83, blue: 0.67)
            : Color(red: 1, green: 0.35, blue: 0.35)
    }

    var body: some View {
        HStack(alignment: .center, spacing: 10) {

            // ── Centre: title + subtitle ──
            VStack(alignment: .leading, spacing: 3) {
                // Row 1: name + status badge + network dot
                HStack(spacing: 6) {
                    Circle().fill(statusColor).frame(width: 5, height: 5)
                    Text(agent.name)
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundColor(.white.opacity(0.95))
                    Text(agent.status == "Running" ? L.running : L.idle)
                        .font(.system(size: 9, weight: .medium))
                        .foregroundColor(statusColor)
                        .padding(.horizontal, 5).padding(.vertical, 2)
                        .background(statusColor.opacity(0.12))
                        .clipShape(Capsule())
                    Spacer()
                }

                if !agent.plan.isEmpty {
                    Text(L.subscriptionTitle(agent.plan))
                        .font(.system(size: 11)).foregroundStyle(.white.opacity(0.7))
                }
                Label(L.runTime + " " + agent.sessionTime, systemImage: "clock")
                    .font(.system(size: 10))
                    .foregroundColor(.white.opacity(0.6))

                ForEach(agent.visibleTiers, id: \.label) { tier in
                    // Capture into locals so nested closures see stable values
                    let tierPct        = tier.pct
                    let tierBarColor   = tier.barColor
                    let tierIsDaily    = tier.label == "日"
                    let tierExhausted  = tier.isExhausted
                    let tierRemaining  = tier.remainingLabel
                    let tierResetAt    = tier.resetAt

                    VStack(alignment: .leading, spacing: 3) {
                        // ── Progress bar + % used ──
                        HStack(spacing: 6) {
                            GeometryReader { geo in
                                ZStack(alignment: .leading) {
                                    Capsule().fill(Color.white.opacity(0.07))
                                    Capsule()
                                        .fill(tierBarColor)
                                        .frame(width: geo.size.width * min(Double(tierPct) / 100, 1))
                                }
                            }
                            .frame(height: 3)
                            Text("\(L.used) \(tierPct)%")
                                .font(.system(size: 9, weight: .semibold))
                                .foregroundColor(tierBarColor)
                                .fixedSize()
                        }

                        // ── Tier row: [日/周额度] [剩余/已耗尽]   →   [↻ 14h 32m] ──
                        HStack(spacing: 4) {
                            // Tier name
                            Text(tierIsDaily ? L.dailyQuota : L.weeklyQuota)
                                .font(.system(size: 8, weight: .medium))
                                .foregroundColor(.white.opacity(0.28))
                            // Remaining or exhausted
                            if tierExhausted {
                                Text("· " + L.exhausted)
                                    .font(.system(size: 8, weight: .semibold))
                                    .foregroundColor(Color(red: 1, green: 0.35, blue: 0.35))
                            } else if !tierRemaining.isEmpty {
                                Text("· \(L.remaining) \(tierRemaining)")
                                    .font(.system(size: 8))
                                    .foregroundColor(.white.opacity(0.28))
                            }
                            Spacer(minLength: 4)
                            // Reset countdown — given layout priority so it is never clipped
                            TimelineView(.periodic(from: .now, by: 60)) { ctx in
                                HStack(spacing: 3) {
                                    Image(systemName: "arrow.clockwise")
                                        .font(.system(size: 7))
                                        .foregroundColor(.white.opacity(0.25))
                                    Text(quotaResetCountdown(from: ctx.date, to: tierResetAt))
                                        .font(.system(size: 8))
                                        .foregroundColor(.white.opacity(0.35))
                                        .monospacedDigit()
                                        .fixedSize()
                                }
                            }
                            .layoutPriority(1)
                        }
                    }
                }
            }

            // ── Gateway button ──
            Button(action: { openMainApp(path: "stats") }) {
                ZStack {
                    RoundedRectangle(cornerRadius: 8)
                        .fill(gatewayColor.opacity(0.1))
                        .frame(width: 38, height: 38)
                    Image(systemName: agent.gatewayOK
                          ? "antenna.radiowaves.left.and.right"
                          : "antenna.radiowaves.left.and.right.slash")
                        .font(.system(size: 14))
                        .foregroundColor(gatewayColor)
                }
            }
            .buttonStyle(.plain)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 10)
        .background(Color.white.opacity(0.04))
        .clipShape(RoundedRectangle(cornerRadius: 10))
        .overlay(RoundedRectangle(cornerRadius: 10)
            .stroke(Color.white.opacity(0.06), lineWidth: 0.5))
    }

    @ViewBuilder
    private func planBadge(_ icon: String, _ label: String) -> some View {
        HStack(spacing: 3) {
            Image(systemName: icon)
                .font(.system(size: 8))
                .foregroundColor(Color(red: 0.64, green: 0.61, blue: 1.0))
            Text(label)
                .font(.system(size: 9, weight: .medium))
                .foregroundColor(.white.opacity(0.6))
        }
        .padding(.horizontal, 6).padding(.vertical, 3)
        .background(Color(red: 0.64, green: 0.61, blue: 1.0).opacity(0.1))
        .clipShape(Capsule())
    }
}


// MARK: - Quota reset countdown helper

private func quotaResetCountdown(from now: Date, to target: Date) -> String {
    let secs = target.timeIntervalSince(now)
    guard secs > 0 else { return IslandStrings.shared.refreshed }
    let total = Int(secs)
    let d = total / 86400
    let h = (total % 86400) / 3600
    let m = (total % 3600) / 60
    if d > 0 { return "\(d)d \(h)h" }
    if h > 0 { return "\(h)h \(m)m" }
    return "\(m)m"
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
        "/Applications/TokenNet Gateway.app",
        "/Applications/TokenNet.app",
        home + "/Applications/TokenNet Gateway.app",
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
        srcTauri + "/target/debug/TokenNet Gateway",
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
    var networkOK: Bool
    var cpuPct: Int
    var memPct: Int

    static var placeholder: SysInfo {
        SysInfo(
            networkOK: false,
            cpuPct: 0,
            memPct: 0
        )
    }
}

// MARK: - Agent Info Model

struct QuotaTier {
    let label: String   // "日" | "周"
    let used: Int
    let limit: Int
    let resetAt: Date
    /// Unit string from the channel's response.
    /// "tokens" | "credits" | "次" | "" (empty = no absolute count, show % only)
    let unit: String

    var pct: Int {
        guard limit > 0 else { return 0 }
        return min(100, Int(Double(used) / Double(limit) * 100))
    }
    var remaining: Int { max(0, limit - used) }
    var isExhausted: Bool { limit > 0 && used >= limit }

    /// Formatted remaining count string (empty when unit is unknown / limit is 0)
    var remainingLabel: String {
        guard limit > 0, !unit.isEmpty else { return "" }
        let r = remaining
        if r >= 1000 { return String(format: "%.1fK \(unit)", Double(r)/1000) }
        return "\(r) \(unit)"
    }
    /// Formatted used count string
    var usedLabel: String {
        guard limit > 0, !unit.isEmpty else { return "" }
        if used >= 1000 { return String(format: "%.1fK \(unit)", Double(used)/1000) }
        return "\(used) \(unit)"
    }
    var resetLabel: String {
        let secs = max(0, resetAt.timeIntervalSinceNow)
        let t = Int(secs)
        let d = t/86400; let h = (t%86400)/3600; let m = (t%3600)/60
        if d > 0 { return "\(d)d \(h)h" }
        if h > 0 { return "\(h)h \(m)m" }
        return "\(m)m"
    }
    var barColor: Color {
        let r = limit > 0 ? Double(remaining)/Double(limit) : 1
        if r < 0.2 { return Color(red: 1, green: 0.35, blue: 0.35) }
        if r < 0.5 { return Color(red: 0.99, green: 0.8, blue: 0.43) }
        return Color(red: 0, green: 0.83, blue: 0.67)
    }
}

struct AgentInfo: Identifiable {
    let id: UUID
    var agentType: String = ""
    let name: String
    let shortName: String
    let status: String        // "Running" | "Idle" | "Offline"
    let description: String   // e.g. "Via OpenAI · gpt-4o"
    let sessionTime: String   // e.g. "5h"
    let sessionTokensUsed: Int
    let gatewayOK: Bool
    let networkOK: Bool
    let plan: String          // "" | "CodingPlan"
    /// Unit for quota values as returned by the channel.
    /// "tokens" for API mode, "credits" / "次" / "" for CodingPlan channels that
    /// don't expose absolute counts.
    let quotaUnit: String

    // Daily quota (CodingPlan)
    let dailyLimit: Int       // 0 = unlimited / not applicable
    let dailyUsed: Int
    let dailyResetAt: Date

    // Weekly quota (CodingPlan)
    let weeklyLimit: Int
    let weeklyUsed: Int
    let weeklyResetAt: Date

    // ── Derived helpers ───────────────────────────────────────────────

    var dailyTier:  QuotaTier { QuotaTier(label: "日", used: dailyUsed,  limit: dailyLimit,  resetAt: dailyResetAt,  unit: quotaUnit) }
    var weeklyTier: QuotaTier { QuotaTier(label: "周", used: weeklyUsed, limit: weeklyLimit, resetAt: weeklyResetAt, unit: quotaUnit) }

    var visibleTiers: [QuotaTier] {
        [dailyTier, weeklyTier].filter { $0.limit > 0 && $0.resetAt > Date() }
    }

    var pillRemainingPct: Int {
        visibleTiers.map { max(0, 100 - $0.pct) }.min() ?? 0
    }
    var pillColor: Color {
        guard !visibleTiers.isEmpty else {
            return Color(red: 0, green: 0.83, blue: 0.67)
        }
        let pct = pillRemainingPct
        if pct < 20 { return Color(red: 1, green: 0.35, blue: 0.35) }
        if pct < 50 { return Color(red: 0.99, green: 0.8, blue: 0.43) }
        return Color(red: 0, green: 0.83, blue: 0.67)
    }

    // Legacy compat for marquee/compact cell (timeRemaining kept for display)
    var timeRemaining: String {
        guard !visibleTiers.isEmpty else { return "" }
        return visibleTiers.max { $0.pct < $1.pct }?.resetLabel ?? ""
    }

    static var samples: [AgentInfo] {
        let now = Date()
        // Cursor: CodingPlan, day 28% used, week 15% used — only day shown
        let a1 = AgentInfo(id: UUID(),
                           name: "Cursor Agent", shortName: "Cursor",
                           status: "Running", description: "Via OpenAI · gpt-4o",
                           sessionTime: "5h", sessionTokensUsed: 1450,
                           gatewayOK: true, networkOK: true,
                           plan: "CodingPlan", quotaUnit: "tokens",
                           dailyLimit: 5000, dailyUsed: 1400,
                           dailyResetAt:  now.addingTimeInterval(14*3600 + 32*60),
                           weeklyLimit: 35000, weeklyUsed: 5250,
                           weeklyResetAt: now.addingTimeInterval(9*86400 + 14*3600))
        // Windsurf: CodingPlan, day exhausted (100%), week 55% — both shown
        let a2 = AgentInfo(id: UUID(),
                           name: "Windsurf Agent", shortName: "Windsurf",
                           status: "Running", description: "Via Anthropic · claude-3-5",
                           sessionTime: "7d", sessionTokensUsed: 2750,
                           gatewayOK: true, networkOK: true,
                           plan: "CodingPlan", quotaUnit: "credits",
                           dailyLimit: 5000, dailyUsed: 5000,
                           dailyResetAt:  now.addingTimeInterval(2*3600 + 15*60),
                           weeklyLimit: 35000, weeklyUsed: 19250,
                           weeklyResetAt: now.addingTimeInterval(86400))
        // Codex: API mode, no plan, no reset
        let a3 = AgentInfo(id: UUID(),
                           name: "Codex Agent", shortName: "Codex",
                           status: "Idle", description: "Via OpenAI · codex",
                           sessionTime: "5h", sessionTokensUsed: 1000,
                           gatewayOK: false, networkOK: false,
                           plan: "", quotaUnit: "",
                           dailyLimit: 0, dailyUsed: 0, dailyResetAt: now,
                           weeklyLimit: 0, weeklyUsed: 0, weeklyResetAt: now)
        return [a1, a2, a3]
    }
}

extension AgentInfo {
    static func fromPayload(_ payload: [String: Any]) -> AgentInfo? {
        let name = payload["name"] as? String ?? "Agent"
        let shortName = payload["shortName"] as? String ?? name
        let status = payload["status"] as? String ?? "Idle"
        let description = payload["description"] as? String ?? "Via Gateway · 未配置模型"
        let sessionTime = payload["sessionTime"] as? String ?? "0s"
        let sessionTokensUsed = intValue(payload["sessionTokensUsed"])
        let plan = payload["plan"] as? String ?? ""
        let quotaUnit = payload["quotaUnit"] as? String ?? "tokens"
        let now = Date()

        return AgentInfo(
            id: UUID(),
            agentType: payload["agentType"] as? String ?? "",
            name: name,
            shortName: shortName,
            status: status,
            description: description,
            sessionTime: sessionTime,
            sessionTokensUsed: sessionTokensUsed,
            gatewayOK: boolValue(payload["gatewayOk"]),
            networkOK: boolValue(payload["networkOk"]),
            plan: plan,
            quotaUnit: quotaUnit,
            dailyLimit: intValue(payload["dailyLimit"]),
            dailyUsed: intValue(payload["dailyUsed"]),
            dailyResetAt: parseDate(payload["dailyResetAt"] as? String) ?? now,
            weeklyLimit: intValue(payload["weeklyLimit"]),
            weeklyUsed: intValue(payload["weeklyUsed"]),
            weeklyResetAt: parseDate(payload["weeklyResetAt"] as? String) ?? now
        )
    }
}

extension IslandState {
    func applyData(_ payload: [String: Any]) {
        if let ids = payload["activeAgentIds"] as? [String] { recentAgentIDs = ids }
        if let data = payload["quota"] as? [String: Any] {
            quota = DeviceQuota(data, plans: payload["agentPlans"] as? [[String: Any]] ?? [])
        }
        if let rows = payload["balances"] as? [[String: Any]] {
            balances = rows.compactMap(IslandBalance.init)
        }
        // The smaller status frames omit usage between background scans.
        if let data = payload["usage"] as? [String: Any] {
            usage = IslandUsage(data)
        }
        if let system = payload["system"] as? [String: Any] {
            sysInfo = SysInfo(
                networkOK: boolValue(system["networkOk"]),
                cpuPct: intValue(system["cpuPct"]),
                memPct: intValue(system["memPct"])
            )
        }

        if let agentPayloads = payload["agents"] as? [[String: Any]] {
            agents = agentPayloads.compactMap { AgentInfo.fromPayload($0) }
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

private func boolValue(_ value: Any?) -> Bool {
    if let bool = value as? Bool { return bool }
    if let int = value as? Int { return int != 0 }
    if let string = value as? String {
        return ["true", "1", "yes", "connected", "active", "running"].contains(string.lowercased())
    }
    return false
}

private func parseDate(_ value: String?) -> Date? {
    guard let value, !value.isEmpty else { return nil }
    let iso = ISO8601DateFormatter()
    iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = iso.date(from: value) { return date }
    iso.formatOptions = [.withInternetDateTime]
    return iso.date(from: value)
}
