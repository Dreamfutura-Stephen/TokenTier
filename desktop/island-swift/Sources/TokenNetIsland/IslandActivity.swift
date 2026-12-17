import AppKit

// Only recognized desktop applications are considered. Running a background helper
// or having an installed bundle is not evidence of a foreground session.
struct OpenAgents: Equatable {
    var foreground: String?
    var running: [String] = []

    static let names = [
        "codex": "Codex", "minimax": "MiniMax Code", "workbuddy": "WorkBuddy", "codebuddy": "CodeBuddy",
        "claude": "Claude", "cursor": "Cursor", "dsh": "DeepSeek Harness", "opencode": "OpenCode",
        "openclaw": "OpenClaw", "hermes_agent": "Hermes", "windsurf": "Windsurf", "trae": "TRAE",
        "kimi": "Kimi", "codearts": "CodeArts Agent", "vscode": "Visual Studio Code"
    ]
    static let bundles = [
        "com.openai.codex": "codex", "com.minimax.agent.cn": "minimax", "com.minimax.agent": "minimax",
        "com.tencent.workbuddy.mac": "workbuddy", "com.tencent.codebuddycn": "codebuddy",
        "com.anthropic.claudefordesktop": "claude", "com.todesktop.230313mzl4w4u92": "cursor",
        "com.exafunction.windsurf": "windsurf", "ai.opencode.desktop": "opencode"
    ]
    private static let aliases = [
        "minimax agent": "minimax", "minimax": "minimax", "claude code": "claude", "codebuddy cn": "codebuddy",
        "trae cn": "trae", "trae solo cn": "trae", "trae solo": "trae"
    ]

    static func identify(bundleID: String?, appName: String?) -> String? {
        if let id = bundles[bundleID?.lowercased() ?? ""] { return id }
        guard let name = appName?.lowercased(), name != "visual studio code" else { return nil }
        return aliases[name] ?? names.first { $0.value.lowercased() == name }?.key
    }

    static func current() -> Self {
        var result = Self()
        let apps = NSWorkspace.shared.runningApplications.filter { !$0.isTerminated && $0.activationPolicy == .regular }
        for app in apps.sorted(by: { ($0.launchDate ?? .distantPast) > ($1.launchDate ?? .distantPast) }) {
            guard let id = identify(bundleID: app.bundleIdentifier, appName: app.bundleURL?.deletingPathExtension().lastPathComponent) else { continue }
            if app.isActive { result.foreground = id }
            if !result.running.contains(id) { result.running.append(id) }
        }
        return result
    }
}

extension AgentInfo {
    var toolID: String {
        switch agentType {
        case "codex_desktop": return "codex"
        case "claudecode", "claudecode_desktop": return "claude"
        case "hermes_desktop": return "hermes_agent"
        case "": return OpenAgents.identify(bundleID: nil, appName: shortName) ?? shortName
        default: return agentType
        }
    }
}

// The pill and expanded panel must agree even when the focused app has no quota.
struct QuotaSelection {
    let primary: DeviceQuota.Tool?
    let primaryGateway: AgentInfo?
    let plans: [DeviceQuota.Tool]
    let guides: [DeviceQuota.Tool]
    let others: [DeviceQuota.Tool]
    let routes: [AgentInfo]
    let active: Bool

    init(quota: DeviceQuota, apps: OpenAgents, recent: [String]?, agents: [AgentInfo]) {
        // A gateway's old Running flag can outlive the request. Use it only for pre-activity frames.
        let calls = recent ?? agents.filter { $0.status == "Running" }.map(\.toolID)
        let order = [apps.foreground].compactMap { $0 } + calls + apps.running
        var seen = Set<String>()
        let ids = order.filter { seen.insert($0).inserted }
        var tools = quota.tools
        for id in ids where !tools.contains(where: { $0.id == id }) {
            if let name = OpenAgents.names[id] {
                tools.append(.init(id: id, plan: SubscriptionQuota(nil, name: name)))
            }
        }
        let ordered = ids.compactMap { id in tools.first { $0.id == id } } + tools.filter { !seen.contains($0.id) }
        let available = ordered.filter { $0.hasDetails }
        let cards = agents.filter { agent in
            !agent.visibleTiers.isEmpty || (agent.status == "Running" && calls.contains(agent.toolID)
                && !available.contains { $0.id == agent.toolID && !$0.sources.isEmpty })
        }
        let focus = ids.first { id in ordered.contains { $0.id == id } || cards.contains { $0.toolID == id } }
        let tool = ordered.first { $0.id == focus }
        let gateway = cards.first { $0.toolID == focus && !$0.visibleTiers.isEmpty }
        let firstGateway = tool?.hasDetails == true ? nil : gateway
        let first = focus == nil ? available.first : firstGateway == nil ? tool : nil
        primary = first
        primaryGateway = firstGateway
        active = focus != nil
        plans = available.filter { $0.id != first?.id }
        routes = cards.filter { $0.id != firstGateway?.id }
        let missing = ordered.filter { item in
            item.id != first?.id && !item.hasDetails &&
                !cards.contains { $0.toolID == item.id && !$0.visibleTiers.isEmpty }
        }
        guides = missing.filter { seen.contains($0.id) }
        others = missing.filter { !seen.contains($0.id) }
    }
}
