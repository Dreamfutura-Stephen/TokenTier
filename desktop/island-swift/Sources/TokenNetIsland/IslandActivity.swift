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
        "gemini": "Gemini CLI", "agy": "Antigravity", "grokbuild": "Grok Build", "media": "Media API",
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

struct PlanActivity {
    struct Window {
        let minutes: Int
        let reset: Int
        let percent: Double
        let tokens: Int
        let calls: Int
        let seconds: Int

        init?(_ data: [String: Any]) {
            guard let minutes = data["minutes"] as? Int, minutes > 0,
                  let reset = data["reset"] as? Int, reset > 0,
                  let percent = (data["percent"] as? NSNumber)?.doubleValue, (0...100).contains(percent),
                  let tokens = data["tokens"] as? Int, tokens >= 0,
                  let calls = data["calls"] as? Int, calls >= 0,
                  let seconds = data["seconds"] as? Int, seconds >= 0 else { return nil }
            self.minutes = minutes
            self.reset = reset
            self.percent = percent
            self.tokens = tokens
            self.calls = calls
            self.seconds = seconds
        }
    }

    let source: String
    let agent: String
    let recent: Bool
    let tokens: Int
    let calls: Int
    let seconds: Int
    var windows: [Window]
    var longest: Window? { windows.max { $0.minutes < $1.minutes } }

    init?(_ data: [String: Any]) {
        guard let source = data["source"] as? String, !source.isEmpty,
              let agent = data["agent"] as? String, !agent.isEmpty,
              let tokens = data["tokens"] as? Int, tokens >= 0,
              let calls = data["calls"] as? Int, calls > 0,
              let seconds = data["seconds"] as? Int, seconds >= 0 else { return nil }
        self.source = source
        self.agent = agent
        self.recent = data["recent"] as? Bool == true
        self.tokens = tokens
        self.calls = calls
        self.seconds = seconds
        self.windows = (data["windows"] as? [[String: Any]] ?? []).compactMap(Window.init)
    }
}

struct QuotaCaller: Identifiable {
    enum Status { case active, recent, history }
    let id: String
    let name: String
    var status = Status.active
    var usage: PlanActivity?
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
    var records: [PlanActivity]

    init(_ frame: [String: Any] = [:]) {
        records = (frame["planActivity"] as? [[String: Any]] ?? []).compactMap(PlanActivity.init)
        local = frame["localCalls"] as? [String] ?? []
        // Older desktops reported a mixed list of recent IDs, never in-flight work.
        recent = frame["recentLocalIds"] as? [String] ?? frame["activeAgentIds"] as? [String] ?? []
    }
}

struct QuotaSelection {
    var plans: [QuotaPlan] = []
    // Preserve the card order and per-login identity, including exhausted limits.
    // Only fall back to a setup hint when no plan has a readable quota.
    var compactPlans: [QuotaPlan] {
        let readings = plans.filter(\.hasReading)
        return readings.isEmpty ? Array(plans.prefix(1)) : readings
    }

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
        // Only an active local task can promote an unconfigured API in the expanded list.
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
        // An agent can use several accounts. Match recorded usage only by source
        // and only show shares for the exact quota windows still on the card.
        for var row in activity.records {
            guard let i = plans.firstIndex(where: { $0.id == row.source }),
                  let agentName = name(row.agent) else { continue }
            let matched = plans[i].windows.compactMap { limit in
                row.windows.first { $0.minutes == limit.minutes && Double($0.reset) == limit.reset?.timeIntervalSince1970 }
            }
            guard row.windows.isEmpty || !matched.isEmpty else { continue }
            row.windows = matched
            if row.recent { names.insert(agentName) }
            if let index = plans[i].callers.firstIndex(where: { $0.id == row.agent }) {
                if plans[i].callers[index].usage == nil { plans[i].callers[index].usage = row }
            } else {
                plans[i].callers.append(QuotaCaller(id: row.agent, name: agentName,
                                                    status: row.recent ? .recent : .history, usage: row))
            }
        }
        recent = activity.recent.compactMap(name).filter { names.insert($0).inserted }
    }
}
