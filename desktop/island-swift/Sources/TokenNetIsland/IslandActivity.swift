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
    let local: Bool
}

// The stable key identifies the quota source, never a tier name or a client.
struct QuotaPlan: Identifiable {
    let id: String
    let title: String
    var windows: [SubscriptionQuota.Window] = []
    var checked: Date?
    var balance: IslandBalance?
    var manual = false
    var apiTarget: String?
    var guide: DeviceQuota.Tool?
    var callers: [QuotaCaller] = []
    var hasReading: Bool { !windows.isEmpty || balance != nil }
}

struct IslandActivity {
    struct Gateway {
        let id: String
        let name: String
        let channel: String?
        let calling: Bool
    }
    var local: [String] = []
    var recent: [String] = []
    var gateway: [Gateway] = []

    init(_ frame: [String: Any] = [:]) {
        local = frame["localCalls"] as? [String] ?? []
        // Older desktops reported a mixed list of recent IDs, never in-flight work.
        recent = frame["recentLocalIds"] as? [String] ?? frame["activeAgentIds"] as? [String] ?? []
        gateway = (frame["gatewayCalls"] as? [[String: Any]] ?? []).compactMap { item in
            guard let id = item["id"] as? String, !id.isEmpty,
                  let name = item["name"] as? String, !name.isEmpty else { return nil }
            return Gateway(id: id, name: name, channel: (item["channelId"] as? Int).map { "channel/\($0)" },
                           calling: item["calling"] as? Bool == true)
        }
    }
}

struct QuotaSelection {
    var plans: [QuotaPlan] = []
    var guides: [DeviceQuota.Tool] = []
    var unmatched: [QuotaCaller] = []
    var recent: [String] = []

    init(quota: DeviceQuota, apps: OpenAgents, activity: IslandActivity, legacy: [QuotaPlan], balances: [IslandBalance]) {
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
                                       checked: tool.plan.checked, guide: tool.plan.windows.isEmpty ? tool : nil))
            } else if tool.sources.isEmpty && !legacy.contains(where: { $0.id == "legacy/" + tool.id }) {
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
        for route in legacy {
            if let i = plans.firstIndex(where: { $0.id == route.id }) {
                // Agent limits cannot fill in a missing API account balance.
                if plans[i].apiTarget == nil && !plans[i].hasReading { plans[i].windows = route.windows }
            } else if route.id.hasPrefix("legacy/"), localAPI[String(route.id.dropFirst("legacy/".count))] != nil {
                continue
            } else { plans.append(route) }
        }
        for (i, balance) in balances.enumerated() {
            plans.append(QuotaPlan(id: "balance/\(i)", title: balance.name, balance: balance))
        }
        // The compact island uses the first card. Only a live call can promote
        // an API without a reading ahead of known balances.
        let activeChannels = Set(activity.gateway.filter(\.calling).compactMap(\.channel))
        let activeLocal = Set(activity.local.compactMap { localAPI[$0] })
        func priority(_ plan: QuotaPlan) -> Int {
            if let target = plan.apiTarget {
                if activeChannels.contains(target) { return 0 }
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
        // A tier name may be shared by unrelated accounts. Only attach a
        // caller to the exact source, once for all of its quota windows.
        var names = Set<String>()
        func attach(_ caller: QuotaCaller, to source: String?) {
            names.insert(caller.name)
            if let source, let index = plans.firstIndex(where: { $0.id == source }) {
                plans[index].callers.append(caller)
            } else {
                unmatched.append(caller)
            }
        }
        var seen = Set<String>()
        for id in activity.local where seen.insert(id).inserted {
            guard let name = name(id) else { continue }
            // A routed request is more specific than its enclosing local task.
            if activity.gateway.contains(where: { $0.calling && $0.id == id && $0.name == name }) { continue }
            attach(QuotaCaller(id: id, name: name, local: true), to: localAPI[id] ?? "subscription/" + id)
        }
        for row in activity.gateway where row.calling {
            let key = "gateway/\(row.channel ?? "-")/\(row.id)/\(row.name)"
            guard seen.insert(key).inserted else { continue }
            attach(QuotaCaller(id: key, name: row.name, local: false), to: row.channel)
        }
        let completed = activity.recent.compactMap(name) + activity.gateway.filter { !$0.calling }.map(\.name)
        recent = completed.filter { names.insert($0).inserted }
    }
}
