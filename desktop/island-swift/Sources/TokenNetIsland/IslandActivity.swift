import AppKit

// Only recognized desktop applications are considered. Running a background helper
// or having an installed bundle is not evidence of a foreground session.
struct OpenAgents: Equatable {
    var foreground: String?
    var running: [String] = []

    static let names = [
        "codex": "Codex", "minimax": "MiniMax Code", "mmx": "MiniMax CLI", "workbuddy": "WorkBuddy", "codebuddy": "CodeBuddy",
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

struct QuotaCaller: Identifiable {
    let id: String
    let name: String
}

// The stable key identifies the quota source, never a tier name or a client.
struct QuotaPlan: Identifiable {
    let id: String
    let title: String
    var windows: [SubscriptionQuota.Window] = []
    var checked: Date?
    var cached = false
    var balance: IslandBalance?
    var manual = false
    var apiTarget: String?
    var guide: DeviceQuota.Tool?
    var callers: [QuotaCaller] = []
    var hasReading: Bool { !windows.isEmpty || balance != nil }
}

struct IslandActivity {
    let local: [String]
    let recent: [String]

    init(_ frame: [String: Any] = [:]) {
        local = frame["localCalls"] as? [String] ?? []
        // Older desktops reported a mixed list of recent IDs, never in-flight work.
        recent = frame["recentLocalIds"] as? [String] ?? frame["activeAgentIds"] as? [String] ?? []
    }
}

struct QuotaSelection {
    var plans: [QuotaPlan] = []
    var guides: [DeviceQuota.Tool] = []
    var unmatched: [QuotaCaller] = []
    var recent: [String] = []

    init(quota: DeviceQuota, apps: OpenAgents, activity: IslandActivity, balances: [IslandBalance]) {
        var localAPI: [String: String] = [:]
        var tools = quota.tools
        let foreground = [apps.foreground].compactMap { $0 }
        // A running app is useful for ordering guides only.
        for id in foreground + activity.local + activity.recent + apps.running where !tools.contains(where: { $0.id == id }) {
            if let name = OpenAgents.names[id] { tools.append(.init(id: id, plan: SubscriptionQuota(nil, name: name))) }
        }
        for tool in tools {
            if tool.hasSubscription {
                plans.append(QuotaPlan(id: "subscription/" + tool.id, title: tool.title, windows: tool.plan.windows,
                                       checked: tool.plan.checked, cached: tool.plan.cached,
                                       guide: tool.plan.windows.isEmpty ? tool : nil))
            } else if tool.sources.isEmpty {
                guides.append(tool)
            }
        }
        for tool in tools {
            for source in tool.sources where !plans.contains(where: { $0.id == source.id }) {
                let title = source.isAPI ? (source.provider.isEmpty ? "API" : "API · " + source.provider) : source.provider
                plans.append(QuotaPlan(id: source.id, title: title, balance: source.balance,
                                       manual: source.manual, apiTarget: source.isAPI ? source.id : nil))
                if source.id.hasPrefix("local/") { localAPI[tool.id] = source.id }
            }
        }
        for (i, balance) in balances.enumerated() {
            plans.append(QuotaPlan(id: "balance/\(i)", title: balance.name, checked: balance.checked, cached: balance.checked != nil, balance: balance))
        }
        // The compact island uses the first card. Only an active local task can promote
        // an API without a reading ahead of known balances.
        let activeLocal = Set(activity.local.compactMap { localAPI[$0] })
        func priority(_ plan: QuotaPlan) -> Int {
            if let target = plan.apiTarget {
                if activeLocal.contains(target) { return 1 }
                return plan.hasReading ? 2 : 4
            }
            return plan.hasReading ? 3 : 5
        }
        plans.sort { priority($0) < priority($1) }
        guides.sort { $0.id == apps.foreground && $1.id != apps.foreground }

        func name(_ id: String) -> String? {
            OpenAgents.names[id] ?? tools.first { $0.id == id }?.name
        }
        // A local task identifies the login, never a similarly named account.
        var names = Set<String>()
        var seen = Set<String>()
        for id in activity.local where seen.insert(id).inserted {
            guard let name = name(id) else { continue }
            names.insert(name)
            let caller = QuotaCaller(id: id, name: name)
            let source = localAPI[id] ?? "subscription/" + id
            if let index = plans.firstIndex(where: { $0.id == source }) {
                plans[index].callers.append(caller)
            } else {
                unmatched.append(caller)
            }
        }
        recent = activity.recent.compactMap(name).filter { names.insert($0).inserted }
    }
}
