import SwiftUI
import AppKit

struct DeviceQuota {
    struct Tool: Identifiable {
        let id: String
        let plan: SubscriptionQuota
        var name: String { plan.name }
        var canRefresh: Bool { ["codex", "minimax", "mmx"].contains(id) }
    }

    var tools: [Tool] = []
    let loading: Bool
    let checked: Double

    init(_ data: [String: Any] = [:], now: Date = Date()) {
        let installed = data["installed"] as? [[String: Any]]
        checked = (data["checked"] as? NSNumber)?.doubleValue ?? 0
        loading = checked <= 0
        // The top-level windows belong to Codex only, including legacy frames.
        var codexSource = data
        if loading { codexSource["checked"] = data["codexChecked"] }
        let codex = SubscriptionQuota(codexSource, name: "Codex CLI", now: now)
        var seen = Set<String>()
        if !codex.windows.isEmpty || codex.label != nil || (installed == nil && !loading) {
            tools.append(Tool(id: "codex", plan: codex))
            seen.insert("codex")
        }
        for item in installed ?? [] {
            guard let id = item["id"] as? String, !id.isEmpty, let name = item["name"] as? String,
                  !name.isEmpty, seen.insert(id).inserted else { continue }
            var source = item
            source["checked"] = checked
            tools.append(Tool(id: id, plan: SubscriptionQuota(source, name: name, now: now)))
        }
    }

    func shouldRefresh(now: Date = Date()) -> Bool {
        let age = now.timeIntervalSince1970 - checked
        if loading || age < 0 || age >= 30 { return true }
        // Match the desktop refresh cooldown. A guide-only tool cannot supply a reading.
        return age >= 5 && tools.contains { $0.canRefresh && $0.plan.windows.isEmpty }
    }
}

struct SubscriptionQuota {
    struct Window {
        let minutes: Int
        let remaining: Int
        let reset: Date?

        var duration: String {
            if minutes % 1440 == 0 { return "\(minutes / 1440)d" }
            if minutes % 60 == 0 { return "\(minutes / 60)h" }
            return "\(minutes)m"
        }
        var tint: Color {
            remaining <= 10 ? .red : remaining <= 25 ? .orange : islandAccent
        }
    }

    let name: String
    let label: String?
    let issue: String?
    var title: String { label.map { name + " · " + $0 } ?? name }
    let checked: Date?
    let windows: [Window]

    init(_ data: [String: Any]?, name: String = "Codex", now: Date = Date()) {
        self.name = name
        let stamp = (data?["checked"] as? NSNumber)?.doubleValue ?? 0
        checked = stamp > 0 ? Date(timeIntervalSince1970: stamp) : nil
        let fresh = stamp > 0 && (0...240).contains(now.timeIntervalSince1970 - stamp)
        let plan = (data?["plan"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        label = fresh && plan?.isEmpty == false ? plan : nil
        issue = fresh ? data?["issue"] as? String : nil
        let rows = data?["windows"] as? [[String: Any]] ?? []
        windows = rows.compactMap { item in
            guard fresh,
                  let minutes = item["minutes"] as? Int, minutes > 0,
                  let remaining = item["remaining"] as? Int, (0...100).contains(remaining) else { return nil }
            var reset: Date?
            if let raw = item["reset"], !(raw is NSNull) {
                guard let seconds = (raw as? NSNumber)?.doubleValue, seconds.isFinite,
                      seconds > now.timeIntervalSince1970 else { return nil }
                reset = Date(timeIntervalSince1970: seconds)
            }
            return Window(minutes: minutes, remaining: remaining, reset: reset)
        }
    }
}

struct QuotaView: View {
    let quota: SubscriptionQuota
    let compact: Bool
    var current = false
    @ObservedObject private var L = IslandStrings.shared

    var body: some View {
        if compact {
            HStack(spacing: 10) {
                Text(quota.name).foregroundColor(.white)
                ForEach(quota.windows.indices, id: \.self) { index in
                    let window = quota.windows[index]
                    Text(window.duration).foregroundColor(.white.opacity(0.65))
                    Text("\(L.remaining) \(window.remaining)%").foregroundColor(window.tint)
                }
            }
            .font(.system(size: 11, weight: .semibold)).monospacedDigit()
            .padding(.horizontal, 18).frame(height: 34)
        } else {
            VStack(alignment: .leading, spacing: 11) {
                HStack {
                    Text(quota.title)
                        .font(.system(size: 13, weight: .semibold)).foregroundColor(.white)
                    if current { Text(L.currentTool).foregroundStyle(islandAccent) }
                    Spacer(minLength: 2)
                    if let checked = quota.checked, !quota.windows.isEmpty {
                        Text(L.updated + " " + checked.formatted(.dateTime.locale(Locale(identifier: L.lang)).hour().minute()))
                            .foregroundColor(.white.opacity(0.6))
                    }
                }.lineLimit(1).minimumScaleFactor(0.83)
                ForEach(quota.windows.indices, id: \.self) { index in
                    let window = quota.windows[index]
                    VStack(spacing: 5) {
                        HStack {
                            Text(window.minutes == 10080 ? L.weeklyQuota : window.duration)
                            Text("\(L.remaining) \(window.remaining)%").bold().foregroundColor(window.tint)
                            Spacer()
                            if let reset = window.reset {
                                Text(L.reset + " " + reset.formatted(.dateTime.locale(Locale(identifier: L.lang)).month().day().hour().minute()))
                                    .foregroundColor(.white.opacity(0.65))
                            }
                        }
                        QuotaBar(fraction: Double(window.remaining) / 100)
                    }
                }
            }
            .font(.system(size: 11)).monospacedDigit().foregroundColor(.white.opacity(0.86))
            .padding(14).background(Color.white.opacity(0.045), in: RoundedRectangle(cornerRadius: 12))
        }
    }
}

let islandAccent = Color(red: 212.0 / 255, green: 1, blue: 0)

struct QuotaSpinner: View {
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var spinning = false

    var body: some View {
        Circle().stroke(.white.opacity(0.16), lineWidth: 2)
            .overlay {
                Circle().trim(from: 0, to: 0.32)
                    .stroke(islandAccent, style: StrokeStyle(lineWidth: 2, lineCap: .round))
                    .rotationEffect(.degrees(spinning ? 360 : 0))
            }
            .accessibilityHidden(true)
            .onAppear {
                if !reduceMotion {
                    withAnimation(.linear(duration: 0.85).repeatForever(autoreverses: false)) { spinning = true }
                }
            }
    }
}

struct QuotaPanel: View {
    private enum Phase { case opening, checking, ready, failed }
    @ObservedObject var state: IslandState
    @State private var phase = Phase.opening
    @State private var showOthers = false
    @State private var guideID: String?
    @ObservedObject private var L = IslandStrings.shared

    var body: some View {
        let selection = state.selection
        let checking = phase == .checking || (phase == .opening && state.quota.shouldRefresh())
        let hasLimits = !selection.plans.isEmpty || selection.primary?.plan.windows.isEmpty == false
        // Keep the primary guide and the next readable plan together above the fold.
        let missing = selection.plans.isEmpty ? selection.others : selection.guides + selection.others
        let inline = (selection.plans.isEmpty ? selection.guides : []) + missing.filter { $0.plan.label != nil }
        let folded = missing.filter { $0.plan.label == nil }
        let heading = selection.primary == nil && selection.primaryGateway == nil ? L.viewGuide : L.otherTools
        let content = VStack(spacing: 8) {
            if checking || phase == .failed {
                HStack(spacing: 8) {
                    if checking {
                        QuotaSpinner().frame(width: 13, height: 13)
                        Text(L.loadingQuota)
                    } else {
                        Text(L.quotaRefreshFailed)
                        Button(L.retryQuota) { phase = .checking }
                            .buttonStyle(.plain).foregroundStyle(islandAccent)
                    }
                }
                .font(.system(size: 12)).foregroundStyle(.white.opacity(0.8))
                .frame(maxWidth: .infinity, minHeight: hasLimits ? 26 : 74)
                .background(Color.white.opacity(0.045), in: RoundedRectangle(cornerRadius: 12))
            }
            if let tool = selection.primary {
                if tool.plan.windows.isEmpty {
                    if !checking && !state.quota.loading { guide(tool, current: true) }
                } else {
                    plan(tool, current: selection.active)
                }
            } else if let agent = selection.primaryGateway {
                AgentDetailCard(agent: agent)
            } else if phase == .ready && selection.routes.isEmpty && state.balances.isEmpty && state.quota.tools.isEmpty {
                Text(L.noAgentsGuide)
                    .font(.system(size: 12)).foregroundStyle(.white.opacity(0.75))
                    .fixedSize(horizontal: false, vertical: true).padding(12)
            }
            ForEach(selection.plans) { tool in
                plan(tool, current: false)
            }
            ForEach(selection.routes) { agent in
                AgentDetailCard(agent: agent)
            }
            ForEach(state.balances.indices, id: \.self) { index in
                balanceRow(state.balances[index])
            }
            if !checking && !state.quota.loading && (!inline.isEmpty || !folded.isEmpty) {
                VStack(spacing: 0) {
                    ForEach(inline) { guideRow($0) }
                    if !folded.isEmpty {
                        Button { showOthers.toggle() } label: {
                            HStack {
                                Text(heading + " · " + String(folded.count))
                                Spacer()
                                Image(systemName: showOthers ? "chevron.up" : "chevron.down")
                            }
                            .font(.system(size: 11)).foregroundStyle(.white.opacity(0.7))
                            .frame(height: 31).contentShape(Rectangle())
                        }.buttonStyle(.plain)
                        if showOthers {
                            Text(L.quotaSyncNote)
                                .font(.system(size: 11)).foregroundStyle(.white.opacity(0.65))
                                .fixedSize(horizontal: false, vertical: true)
                                .frame(maxWidth: .infinity, alignment: .leading)
                                .padding(.bottom, 6)
                            ForEach(folded) { guideRow($0) }
                        }
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 4)
                .background(Color.white.opacity(0.045), in: RoundedRectangle(cornerRadius: 12))
            }
        }
        let maxHeight: CGFloat = selection.plans.isEmpty ? 236 : 388
        ViewThatFits(in: .vertical) {
            content.fixedSize(horizontal: false, vertical: true)
            ScrollView { content }.frame(height: maxHeight)
        }
        .frame(maxHeight: maxHeight, alignment: .top)
        .fixedSize(horizontal: false, vertical: true)
        .id(selection.primary?.id ?? selection.primaryGateway?.toolID)
        .onChange(of: selection.primary?.id ?? selection.primaryGateway?.toolID) { _ in
            guideID = nil
            showOthers = false
        }
        .onChange(of: state.quota.checked) { stamp in
            if stamp > 0 { phase = .ready }
        }
        .task(id: phase) {
            if phase == .opening {
                phase = state.quota.shouldRefresh() ? .checking : .ready
            } else if phase == .checking {
                // Startup already has a read in flight. A retry also works after an IPC timeout.
                guard requestQuotaRefresh() || state.quota.loading else { phase = .failed; return }
                do { try await Task.sleep(for: .seconds(52)) } catch { return }
                if phase == .checking { phase = .failed }
            }
        }
    }

    private func plan(_ tool: DeviceQuota.Tool, current: Bool) -> some View {
        QuotaView(quota: tool.plan, compact: false, current: current)
    }

    private func guide(_ tool: DeviceQuota.Tool, current: Bool) -> some View {
        QuotaGuide(tool: tool, current: current) { phase = .checking }
    }

    private func guideRow(_ tool: DeviceQuota.Tool) -> some View {
        VStack(spacing: 0) {
            Button { guideID = guideID == tool.id ? nil : tool.id } label: {
                HStack(spacing: 6) {
                    Text(tool.plan.title).fontWeight(.medium).foregroundStyle(.white)
                        .lineLimit(1).minimumScaleFactor(0.85)
                    Spacer()
                    if tool.canRefresh {
                        Text(L.noLocalQuota).foregroundStyle(.white.opacity(0.6))
                    }
                    Text(L.viewGuide).foregroundStyle(islandAccent)
                    Image(systemName: guideID == tool.id ? "chevron.up" : "chevron.down")
                        .font(.system(size: 10)).foregroundStyle(.white.opacity(0.65))
                }
                .font(.system(size: 11)).frame(height: 30).contentShape(Rectangle())
            }.buttonStyle(.plain)
            if guideID == tool.id {
                guide(tool, current: false)
            }
        }
    }

    private func balanceRow(_ row: IslandBalance) -> some View {
        let unit = switch row.unit {
        case "tokens": "Token"
        case "credits": L.credits
        case "requests": L.calls
        case "balance": ""
        default: row.unit
        }
        let number = row.remaining.formatted(.number.precision(.fractionLength(0...6)))
        return VStack(spacing: 8) {
            HStack {
                Text(row.name).fontWeight(.semibold).lineLimit(1)
                Spacer(minLength: 6)
                Text(row.unit == "balance" ? L.balance : L.remaining)
                    .foregroundStyle(.white.opacity(0.65))
                Text(number + (unit == "%" ? "%" : " " + unit))
                    .fontWeight(.semibold).monospacedDigit().foregroundStyle(row.remaining > 0 ? islandAccent : .orange)
                    .lineLimit(1).minimumScaleFactor(0.8)
            }
            if let limit = row.limit {
                QuotaBar(fraction: row.remaining / limit)
            }
        }
        .padding(.horizontal, 14).padding(.vertical, 12)
        .font(.system(size: 12)).foregroundStyle(.white)
        .background(Color.white.opacity(0.055), in: RoundedRectangle(cornerRadius: 12))
    }
}

private struct QuotaGuide: View {
    let tool: DeviceQuota.Tool
    let current: Bool
    let retry: () -> Void
    @ObservedObject private var L = IslandStrings.shared
    @State private var failed = false

    // No URL or command supplied by an IPC payload is ever opened.
    private var destination: URL? {
        switch tool.id {
        case "minimax", "workbuddy":
            let bundles = tool.id == "minimax" ? ["com.minimax.agent.cn", "com.minimax.agent"] : ["com.tencent.workbuddy.mac"]
            return bundles.lazy.compactMap { NSWorkspace.shared.urlForApplication(withBundleIdentifier: $0) }.first
        case "codebuddy": return URL(string: "https://www.codebuddy.cn/")
        case "cursor": return URL(string: "https://cursor.com/dashboard/usage")
        case "claude": return URL(string: "https://claude.ai/settings/usage")
        default: return nil
        }
    }

    @ViewBuilder private var action: some View {
        if tool.canRefresh {
            Button(action: retry) { Label(L.retryQuota, systemImage: "arrow.clockwise") }
        }
        if let url = destination {
            Button {
                if url.isFileURL {
                    NSWorkspace.shared.openApplication(at: url, configuration: .init()) { _, error in
                        DispatchQueue.main.async { failed = error != nil }
                    }
                } else {
                    failed = !NSWorkspace.shared.open(url)
                }
            } label: {
                HStack(spacing: 4) {
                    Text(url.isFileURL ? L.openTool : L.openUsage)
                    Image(systemName: "arrow.up.right")
                }
            }
        }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            HStack(spacing: 8) {
                if current {
                    Text(tool.plan.title).font(.system(size: 13, weight: .semibold)).foregroundStyle(.white)
                        .lineLimit(1).minimumScaleFactor(0.85)
                    Text(L.currentTool).foregroundStyle(islandAccent)
                } else {
                    Text(L.noLocalQuota).foregroundStyle(.white.opacity(0.65))
                }
                Spacer(minLength: 4)
                action
            }
            .buttonStyle(.plain).foregroundStyle(islandAccent)
            .fontWeight(.medium)
            Text(L.quotaGuide(tool.id, issue: tool.plan.issue)).fixedSize(horizontal: false, vertical: true).lineSpacing(3)
            if failed { Text(L.retryFailed).foregroundStyle(.orange) }
        }
        .font(.system(size: 11)).foregroundStyle(.white.opacity(0.86))
        .padding(.horizontal, current ? 14 : 0).padding(.vertical, current ? 12 : 8)
        .background(Color.white.opacity(current ? 0.055 : 0), in: RoundedRectangle(cornerRadius: 12))
    }
}

private struct QuotaBar: View {
    let fraction: Double
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var appeared = false

    var body: some View {
        GeometryReader { geometry in
            Capsule().fill(.white.opacity(0.12))
                .overlay(alignment: .leading) {
                    Capsule().fill(fraction <= 0.1 ? Color.red : fraction <= 0.25 ? .orange : islandAccent)
                        .frame(width: geometry.size.width * min(1, max(0, fraction)))
                        .scaleEffect(x: appeared || reduceMotion ? 1 : 0, anchor: .leading)
                        .onAppear { withAnimation(.easeOut(duration: 0.35)) { appeared = true } }
                }
        }.frame(height: 5)
    }
}
