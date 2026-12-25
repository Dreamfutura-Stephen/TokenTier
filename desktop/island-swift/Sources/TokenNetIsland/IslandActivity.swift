import AppKit

// Only recognized desktop applications are considered. Running a background helper
// or having an installed bundle is not evidence of a foreground session.
struct OpenAgents: Equatable {
    var foreground: String?
    var running: [String] = []

    static let names = [
        "codex": "Codex", "minimax": "MiniMax Code", "mmx": "MiniMax CLI", "workbuddy": "WorkBuddy", "codebuddy": "CodeBuddy",
        "claude": "Claude", "dsh": "DeepSeek Harness", "opencode": "OpenCode",
        "openclaw": "OpenClaw", "hermes_agent": "Hermes", "windsurf": "Windsurf", "trae": "TRAE",
        "gemini": "Gemini CLI", "agy": "Antigravity", "grokbuild": "Grok Build", "media": "Media API",
        "kimi": "Kimi", "codearts": "CodeArts Agent", "vscode": "Visual Studio Code"
    ]
    static let bundles = [
        "com.openai.codex": "codex", "com.minimax.agent.cn": "minimax", "com.minimax.agent": "minimax",
        "com.tencent.workbuddy.mac": "workbuddy", "com.tencent.codebuddycn": "codebuddy",
        "com.anthropic.claudefordesktop": "claude", "com.todesktop.230313mzl4w4u92": "grokbuild",
        "com.exafunction.windsurf": "windsurf", "ai.opencode.desktop": "opencode"
    ]
    private static let aliases = [
        "minimax agent": "minimax", "minimax": "minimax", "claude code": "claude", "codebuddy cn": "codebuddy",
        "trae cn": "trae", "trae solo cn": "trae", "trae solo": "trae",
        "cursor": "grokbuild", "grok build": "grokbuild"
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
        self.tokens = tokens
        self.calls = calls
        self.seconds = seconds
        self.windows = (data["windows"] as? [[String: Any]] ?? []).compactMap(Window.init)
    }
}

struct QuotaCaller: Identifiable {
    let id: String
    let name: String
    var usage: PlanActivity?
}

// The stable key identifies the quota source, never a tier name or a client.
struct QuotaPlan: Identifiable {
    let id: String
    let title: String
    var channel = ""
    var maskedName: String?
    var accountNumber: Int?
    var windows: [SubscriptionQuota.Window] = []
    var credits: SubscriptionCredits?
    var checked: Date?
    var cached = false
    var balance: IslandBalance?
    var manual = false
    var apiTarget: String?
    var guide: DeviceQuota.Tool?
    var callers: [QuotaCaller] = []
    var hasRemaining: Bool { !windows.isEmpty || balance?.remaining != nil || credits?.balance != nil }
    var hasReading: Bool { hasRemaining || credits != nil || balance?.usedCredits != nil }

    func displayTitle(_ strings: IslandStrings) -> String {
        strings.accountTitle(title, number: accountNumber, mask: maskedName)
    }
}

struct QuotaGroup: Identifiable {
    let id: String
    var plans: [QuotaPlan] = []
    // Every plan is already deduplicated by source, with all of its windows together.
    var collapsible: Bool { plans.count > 1 }

    // Grouping affects presentation only. Calls and balances still use the exact source.
    static func name(_ provider: String) -> String {
        switch provider.lowercased() {
        case "openai", "openai api", "codex", "chatgpt", "gpt": return "GPT"
        case "minimax", "minimax code", "minimax cli", "mmx": return "MiniMax"
        case "anthropic", "claude", "claude code": return "Claude"
        case "deepseek": return "DeepSeek"
        case "": return "API"
        default: return provider
        }
    }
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
    var groups: [QuotaGroup] {
        var result: [QuotaGroup] = []
        var positions: [String: Int] = [:]
        for plan in plans {
            let name = QuotaGroup.name(plan.channel)
            let key = name.lowercased()
            if let index = positions[key] {
                result[index].plans.append(plan)
            } else {
                positions[key] = result.count
                result.append(QuotaGroup(id: name, plans: [plan]))
            }
        }
        return result
    }
    // Preserve the card order and per-login identity, including exhausted limits.
    // Only fall back to a setup hint when no plan has a readable quota.
    var compactPlans: [QuotaPlan] {
        let readings = plans.filter(\.hasRemaining)
        let visible = readings.isEmpty ? Array(plans.filter { !$0.hasReading }.prefix(1)) : readings
        return Self.labeledAccounts(visible)
    }

    // Only visible subscription logins need disambiguation. A guide or a
    // historical card can disappear when switching to the compact island.
    private static func labeledAccounts(_ visible: [QuotaPlan]) -> [QuotaPlan] {
        let accounts = visible.filter { $0.accountNumber != nil || $0.maskedName != nil }
        let byChannel = Dictionary(grouping: accounts, by: \.channel)
        return visible.map { plan in
            guard plan.accountNumber != nil || plan.maskedName != nil else { return plan }
            var result = plan
            let peers = byChannel[plan.channel] ?? []
            if peers.count < 2 {
                result.maskedName = nil
                result.accountNumber = nil
            } else if let mask = plan.maskedName,
                      !peers.contains(where: { $0.id != plan.id && $0.maskedName == mask }) {
                result.accountNumber = nil
            }
            return result
        }
    }

    var guides: [DeviceQuota.Tool] = []
    var unmatched: [QuotaCaller] = []

    init(quota: DeviceQuota, apps: OpenAgents, activity: IslandActivity, balances: [IslandBalance]) {
        var localSource: [String: String] = [:]
        var tools = quota.tools
        let foreground = [apps.foreground].compactMap { $0 }
        // A running app is useful for ordering guides only.
        for id in foreground + activity.local + activity.recent + apps.running where !tools.contains(where: { $0.id == id }) {
            if let name = OpenAgents.names[id] { tools.append(.init(id: id, plan: SubscriptionQuota(nil, name: name))) }
        }
        for tool in tools {
            let channel = QuotaGroup.name(["codex","mmx","minimax","claude"].contains(tool.id) ? tool.id : tool.name)
            if !tool.accounts.isEmpty {
                // Explicit account readings replace the legacy per-tool windows.
                let api = tool.sources.contains { $0.id.hasPrefix("local/") }
                let ordered = tool.accounts.sorted { a, b in a.current == b.current ? a.number < b.number : a.current }
                for account in ordered {
                    if account.current ? api : !account.plan.hasUsage { continue }
                    var entry = tool
                    entry.subscription = true
                    entry.plan = account.plan
                    let source = "subscription/\(tool.id)/\(account.number)"
                    if account.current { localSource[tool.id] = source }
                    plans.append(QuotaPlan(id: source, title: entry.title, channel: channel, maskedName: account.maskedName, accountNumber: account.number,
                                           windows: entry.plan.windows, credits: entry.plan.credits, checked: entry.plan.checked, cached: entry.plan.cached,
                                           guide: entry.plan.hasUsage ? nil : entry))
                }
            } else if tool.hasSubscription {
                let source = "subscription/" + tool.id
                localSource[tool.id] = source
                plans.append(QuotaPlan(id: source, title: tool.title, channel: channel, windows: tool.plan.windows,
                                       credits: tool.plan.credits,
                                       checked: tool.plan.checked, cached: tool.plan.cached,
                                       guide: tool.plan.hasUsage ? nil : tool))
            } else if tool.sources.isEmpty {
                guides.append(tool)
            }
        }
        for tool in tools {
            for source in tool.sources where !plans.contains(where: { $0.id == source.id }) {
                let title = source.isAPI ? (source.provider.isEmpty ? "API" : "API · " + source.provider) : source.provider
                plans.append(QuotaPlan(id: source.id, title: title, channel: source.channel, balance: source.balance,
                                       manual: source.manual, apiTarget: source.isAPI ? source.id : nil))
                if source.id.hasPrefix("local/") { localSource[tool.id] = source.id }
            }
        }
        for (i, balance) in balances.enumerated() {
            plans.append(QuotaPlan(id: "balance/\(i)", title: balance.name, channel: balance.name, checked: balance.checked, cached: balance.checked != nil, balance: balance))
        }
        plans = Self.labeledAccounts(plans)
        // Only an active local task can promote an unconfigured API in the expanded list.
        let activeLocal = Set(activity.local.compactMap { localSource[$0] })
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
        var seen = Set<String>()
        for id in activity.local where seen.insert(id).inserted {
            guard let name = name(id) else { continue }
            let caller = QuotaCaller(id: id, name: name)
            if let source = localSource[id], let index = plans.firstIndex(where: { $0.id == source }) {
                plans[index].callers.append(caller)
            } else {
                unmatched.append(caller)
            }
        }
        // History can enrich a live caller, never create one. Match its login and reset window.
        for var row in activity.records where seen.contains(row.agent) {
            guard let i = plans.firstIndex(where: { $0.id == row.source }),
                  let index = plans[i].callers.firstIndex(where: { $0.id == row.agent }),
                  plans[i].callers[index].usage == nil else { continue }
            let matched = plans[i].windows.compactMap { limit in
                row.windows.first { $0.minutes == limit.minutes && Double($0.reset) == limit.reset?.timeIntervalSince1970 }
            }
            guard row.windows.isEmpty || !matched.isEmpty else { continue }
            row.windows = matched
            plans[i].callers[index].usage = row
        }
    }
}
