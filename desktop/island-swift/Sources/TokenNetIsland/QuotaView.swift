import SwiftUI
import AppKit

struct ChannelPlan: Identifiable {
    let id: String
    let channel: String
    let provider: String
    let balance: IslandBalance?
    let manual: Bool

    let isAPI: Bool

    init?(_ item: [String: Any], tool: String) {
        channel = item["provider"] as? String ?? ""
        if item["mode"] as? String == "subscription", let channelID = item["channelId"] as? Int, channelID >= 0 {
            id = "channel/\(channelID)"
            isAPI = false
            let label = item["plan"] as? String ?? ""
            provider = label.isEmpty || channel == label ? channel : channel + " · " + label
        } else {
            guard item["mode"] as? String == "api", let target = item["target"] as? String,
                  target.range(of: #"^(channel/[0-9]+|local/[a-z0-9_-]+/[A-Za-z0-9._-]+)\z"#, options: .regularExpression) != nil,
                  !target.hasPrefix("local/") || target.hasPrefix("local/\(tool)/") else { return nil }
            if let channelID = item["channelId"] as? Int, target != "channel/\(channelID)" { return nil }
            id = target
            isAPI = true
            provider = channel
        }
        balance = (item["balance"] as? [String: Any]).flatMap(IslandBalance.init)
        manual = item["manual"] as? Bool == true
    }
}

struct DeviceQuota {
    struct Account {
        let number: Int
        let maskedName: String?
        let current: Bool
        let plan: SubscriptionQuota
    }

    struct Tool: Identifiable {
        let id: String
        var plan: SubscriptionQuota
        var sources: [ChannelPlan] = []
        var subscription = false
        var accounts: [Account] = []
        var hasDetails: Bool {
            if !sources.isEmpty { return true }
            if accounts.isEmpty { return plan.hasUsage }
            return accounts.contains { $0.current && $0.plan.hasUsage }
        }
        var hasSubscription: Bool { subscription || plan.hasUsage || plan.label != nil }
        var name: String { plan.name }
        var title: String {
            guard let label = plan.label else {
                guard hasSubscription else { return name }
                return id == "codex" ? "ChatGPT" : id == "minimax" ? "MiniMax" : name
            }
            if id == "minimax" {
                if label.hasPrefix("M Plan · ") { return "MiniMax " + label.dropFirst("M Plan · ".count) }
                if !label.hasPrefix("MiniMax") { return "MiniMax " + label }
            }
            return label
        }
        var canRefresh: Bool { ["codex", "minimax", "mmx"].contains(id) }
    }

    var tools: [Tool] = []
    let loading: Bool
    let checked: Double

    init(_ data: [String: Any] = [:], plans: [[String: Any]] = [], now: Date = Date()) {
        let installed = data["installed"] as? [[String: Any]]
        checked = (data["checked"] as? NSNumber)?.doubleValue ?? 0
        loading = checked <= 0
        // The top-level windows belong to Codex only, including legacy frames.
        var codexSource = data
        if loading || data["cached"] as? Bool == true || data["codexChecked"] != nil { codexSource["checked"] = data["codexChecked"] }
        let codex = SubscriptionQuota(codexSource, name: "Codex CLI", now: now, readCredits: true)
        var seen = Set<String>()
        if codex.hasUsage || codex.label != nil || (installed == nil && !loading) {
            tools.append(Tool(id: "codex", plan: codex))
            seen.insert("codex")
        }
        for item in installed ?? [] {
            guard let id = item["id"] as? String, !id.isEmpty, let name = item["name"] as? String,
                  !name.isEmpty, seen.insert(id).inserted else { continue }
            var source = item
            if item["cached"] as? Bool != true && item["checked"] == nil { source["checked"] = checked }
            tools.append(Tool(id: id, plan: SubscriptionQuota(source, name: name, now: now, readCredits: id == "minimax")))
        }
        for item in plans {
            guard let id = item["id"] as? String, !id.isEmpty,
                  let name = item["name"] as? String, !name.isEmpty,
                  let mode = item["mode"] as? String else { continue }
            let index = tools.firstIndex { $0.id == id }
            var tool = index.map { tools[$0] } ?? Tool(id: id, plan: SubscriptionQuota(nil, name: name))
            if let source = ChannelPlan(item, tool: id) {
                guard !tool.sources.contains(where: { $0.id == source.id }) else { continue }
                // A local API login supersedes cached windows. Configured balances remain separate.
                if source.id.hasPrefix("local/") {
                    tool.plan = SubscriptionQuota(nil, name: name)
                    tool.subscription = false
                }
                tool.sources.append(source)
            } else if mode == "subscription", item["channelId"] == nil {
                guard !tool.sources.contains(where: { $0.id.hasPrefix("local/") }) else { continue }
                tool.subscription = true
                if tool.plan.label == nil {
                    var source = item
                    source["checked"] = checked
                    tool.plan.label = SubscriptionQuota(source, name: name, now: now).label
                }
            } else { continue }
            if let index { tools[index] = tool } else { tools.append(tool) }
        }

        let names = ["codex":"Codex CLI", "minimax":"MiniMax Code", "mmx":"MiniMax CLI"]
        for item in data["accounts"] as? [[String: Any]] ?? [] {
            guard let id = item["id"] as? String, let name = names[id],
                  let number = item["number"] as? Int, number > 0 else { continue }
            let index = tools.firstIndex { $0.id == id } ?? tools.endIndex
            if index == tools.endIndex {
                tools.append(Tool(id: id, plan: SubscriptionQuota(nil, name: name)))
            }
            let current = item["current"] as? Bool == true
            var reading = item
            if current { reading["issue"] = tools[index].plan.issue }
            else { reading["cached"] = true }
            let mask = (item["maskedName"] as? String).flatMap { value in
                value.range(of: #"^[\p{L}\p{N}._-]{3}\*{3}\z"#, options: .regularExpression) != nil
                    && value.contains(where: \.isLetter) ? value : nil
            }
            let api = tools[index].sources.contains { $0.id.hasPrefix("local/") }
            let showCredits = !api && (id == "minimax" ? tools[index].plan.issue != "login"
                : id == "codex" && data["signedOut"] as? Bool != true && data["mode"] as? String != "api")
            let account = Account(number: number, maskedName: mask, current: current,
                                  plan: SubscriptionQuota(reading, name: name, now: now, readCredits: showCredits))
            if !tools[index].accounts.contains(where: { $0.number == number }) {
                tools[index].accounts.append(account)
            }
        }
    }

    func shouldRefresh(now: Date = Date()) -> Bool {
        let age = now.timeIntervalSince1970 - checked
        if loading || age < 0 || age >= 30 { return true }
        // Match the desktop refresh cooldown. A guide-only tool cannot supply a reading.
        return age >= 5 && tools.contains { $0.canRefresh && !$0.hasDetails }
    }
}

// The wallet balance and the current spending cap are independent readings.
struct SubscriptionCredits {
    let balance: Double?
    let change: (amount: Double, at: Date)?
    let used: Double?
    let limit: Double?
    let reset: Date?

    let daily: [Double]
    let estimated: Bool
    let total: Double

    var fraction: Double? {
        if let balance { return total / (total + balance) }
        if let limit, let used { return total / (total + max(0, limit - used)) }
        return nil
    }

    init?(_ reading: [String: Any]?, now: Date, live: Bool = true) {
        func valid(_ number: NSNumber) -> Bool {
            CFGetTypeID(number) != CFBooleanGetTypeID() && (0...9_007_199_254_740_991).contains(number.doubleValue)
        }
        guard let week = reading?["week"] as? [String: Any],
              let values = week["daily"] as? [NSNumber], values.count == 7, values.allSatisfy(valid),
              let estimate = week["estimated"] as? NSNumber, CFGetTypeID(estimate) == CFBooleanGetTypeID()
        else { return nil }
        estimated = estimate.boolValue
        daily = values.map(\.doubleValue)
        total = daily.reduce(0, +)
        guard total > 0, total <= 9_007_199_254_740_991 else { return nil }
        // History belongs to a numbered account. Only a live login can supply its balance.
        let data = live ? (reading ?? [:]) : [:]
        func amount(_ key: String) -> Double? {
            guard let number = data[key] as? NSNumber, valid(number) else { return nil }
            return number.doubleValue
        }
        balance = amount("balance")
        if balance != nil, let value = data["balanceChange"] as? NSNumber,
           CFGetTypeID(value) != CFBooleanGetTypeID(), value.doubleValue != 0, abs(value.doubleValue) <= 9_007_199_254_740_991,
           let at = amount("changedAt"), at > 0, at.rounded() == at,
           (0..<86400).contains(now.timeIntervalSince1970 - at) {
            change = (value.doubleValue, Date(timeIntervalSince1970: at))
        } else {
            change = nil
        }
        let seconds = amount("resetsAt")
        let live = data["resetsAt"] == nil || data["resetsAt"] is NSNull ||
            (seconds.map { $0.rounded() == $0 && $0 > now.timeIntervalSince1970 && $0 <= 253_402_300_799 } ?? false)
        used = live ? amount("used") : nil
        limit = live ? amount("limit") : nil
        reset = used != nil || limit != nil ? seconds.map(Date.init(timeIntervalSince1970:)) : nil
    }
}

struct SubscriptionQuota {
    struct Window {
        let minutes: Int
        let remaining: Int
        let reset: Date?
        var amount: Int?
        var unit: String?

        func duration(_ strings: IslandStrings) -> String {
            Self.duration(minutes, strings)
        }
        static func duration(_ minutes: Int, _ strings: IslandStrings) -> String {
            if minutes == 10080 { return strings.weeklyQuota }
            if minutes == 1440 { return strings.dailyQuota }
            if minutes % 1440 == 0 { return "\(minutes / 1440)" + strings.dayUnit }
            if minutes % 60 == 0 { return "\(minutes / 60)" + strings.hourUnit }
            return "\(minutes)" + strings.minuteUnit
        }
        var tint: Color {
            remaining <= 10 ? .red : remaining <= 25 ? .orange : islandAccent
        }
    }

    let name: String
    var label: String?
    let issue: String?
    let checked: Date?
    let cached: Bool
    let windows: [Window]
    let credits: SubscriptionCredits?
    var hasUsage: Bool { !windows.isEmpty || credits != nil }

    init(_ data: [String: Any]?, name: String = "Codex", now: Date = Date(), readCredits: Bool = false) {
        self.name = name
        let stamp = (data?["checked"] as? NSNumber)?.doubleValue ?? 0
        checked = stamp > 0 ? Date(timeIntervalSince1970: stamp) : nil
        let age = now.timeIntervalSince1970 - stamp
        let historical = data?["cached"] as? Bool == true
        cached = historical
        let fresh = stamp > 0 && age >= 0 && (historical || age <= 240)
        let plan = (data?["plan"] as? String)?.trimmingCharacters(in: .whitespacesAndNewlines)
        label = fresh && plan?.isEmpty == false ? plan : nil
        issue = fresh ? data?["issue"] as? String : nil
        let creditData = data?["creditUsage"] as? [String: Any]
        let walletAt = data?["id"] as? String == "minimax" ? (creditData?["checkedAt"] as? NSNumber)?.doubleValue : nil
        let walletLive = walletAt.map { $0 > 0 && (0...240).contains(now.timeIntervalSince1970 - $0) } ?? (fresh && !historical)
        let live = walletLive && data?["current"] as? Bool != false
        let rows = data?["windows"] as? [[String: Any]] ?? []
        windows = rows.compactMap { item in
            guard fresh,
                  let minutes = item["minutes"] as? Int, minutes > 0,
                  !historical || age < Double(minutes) * 60,
                  let remaining = item["remaining"] as? Int, (0...100).contains(remaining) else { return nil }
            var reset: Date?
            if let raw = item["reset"], !(raw is NSNull) {
                guard let seconds = (raw as? NSNumber)?.doubleValue, seconds.isFinite,
                      seconds > now.timeIntervalSince1970 else { return nil }
                reset = Date(timeIntervalSince1970: seconds)
            }
            return Window(minutes: minutes, remaining: remaining, reset: reset)
        }
        let history = historical && fresh && (data?["number"] as? Int ?? 0) > 0 && (label != nil || !windows.isEmpty)
        credits = readCredits && (live || history) && data?["signedOut"] as? Bool != true && data?["mode"] as? String != "api" && issue != "login"
            ? SubscriptionCredits(creditData, now: now, live: live) : nil
    }
}

struct QuotaView: View {
    let plan: QuotaPlan
    var compact = false
    var multiple = false
    var loading = false
    @ObservedObject private var L = IslandStrings.shared

    var body: some View {
        if compact {
            let numbered = multiple && (plan.accountNumber != nil || plan.maskedName != nil)
            HStack(spacing: numbered ? 4 : multiple ? 5 : 9) {
                Text(plan.displayTitle(L)).foregroundColor(.white).truncationMode(.middle).layoutPriority(-1)
                if plan.cached {
                    if multiple {
                        Image(systemName: "clock.arrow.circlepath").accessibilityLabel(L.lastReading)
                            .foregroundStyle(.white.opacity(0.7))
                    } else {
                        Text(L.lastReading).foregroundStyle(.white.opacity(0.7))
                    }
                }
                if let balance = plan.balance, balance.remaining != nil {
                    Text(L.remaining + " " + balance.formatted(L)).foregroundStyle(balance.tint)
                } else if plan.windows.isEmpty, let balance = plan.credits?.balance {
                    Text(L.creditBalance + " " + balance.formatted(.number.precision(.fractionLength(0...6))))
                        .foregroundStyle(islandAccent)
                } else if plan.windows.isEmpty {
                    Text(plan.apiTarget != nil ? L.configureAPI : loading ? L.loadingQuota : L.noLocalQuota)
                        .foregroundStyle(.white.opacity(0.7))
                }
                ForEach(plan.windows.indices, id: \.self) { index in
                    let window = plan.windows[index]
                    Text(window.duration(L)).foregroundColor(.white.opacity(0.65))
                    Text("\(L.remaining) \(window.remaining)%").foregroundColor(window.tint)
                }
            }
            .font(.system(size: numbered ? 10 : 11, weight: .semibold)).monospacedDigit()
            .lineLimit(1).minimumScaleFactor(0.9)
        } else {
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 6) {
                    Text(plan.displayTitle(L)).font(.system(size: 13, weight: .semibold)).foregroundColor(.white).truncationMode(.middle)
                    Spacer(minLength: 2)
                    if let target = plan.apiTarget {
                        Button { openMainApp(path: "api-quota/" + target) } label: {
                            HStack(spacing: 4) {
                                Text(L.configureAPI)
                                Image(systemName: "arrow.up.right")
                            }
                        }.buttonStyle(.plain).foregroundStyle(islandAccent).fixedSize()
                    } else if let checked = plan.checked, plan.hasReading {
                        let style = Date.FormatStyle.dateTime.locale(Locale(identifier: L.lang)).hour().minute()
                        Text((plan.cached ? L.lastReading : L.updated) + " " + checked.formatted(plan.cached ? style.month().day() : style))
                            .foregroundColor(.white.opacity(0.6))
                    } else if !plan.hasReading {
                        Text(loading ? L.loadingQuota : L.noLocalQuota).foregroundStyle(.white.opacity(0.65))
                    }
                }.lineLimit(1).minimumScaleFactor(0.83)
                ForEach(plan.windows.indices, id: \.self) { index in
                    let window = plan.windows[index]
                    VStack(spacing: 5) {
                        HStack {
                            Text(window.duration(L))
                            Text("\(L.remaining) \(window.remaining)%").bold().foregroundColor(window.tint)
                            if let amount = window.amount {
                                Text("\(amount) " + (window.unit ?? "")).foregroundStyle(.white.opacity(0.7))
                            }
                            Spacer(minLength: 3)
                            if let reset = window.reset {
                                Text(L.reset + " " + reset.formatted(.dateTime.locale(Locale(identifier: L.lang)).month().day().hour().minute()))
                                    .foregroundColor(.white.opacity(0.65))
                            }
                        }.lineLimit(1).minimumScaleFactor(0.8)
                        QuotaBar(fraction: Double(window.remaining) / 100)
                    }
                }
                if let balance = plan.balance, let remaining = balance.remaining {
                    HStack(spacing: 6) {
                        if plan.manual { Text(L.manualQuota) }
                        Text((balance.unit == "balance" ? L.balance : L.remaining) + " " + balance.formatted(L)).bold()
                            .foregroundStyle(balance.tint)
                        Spacer(minLength: 2)
                        if let limit = balance.limit, balance.unit != "%" {
                            Text(L.totalQuota + " " + limit.formatted(.number.precision(.fractionLength(0...6))))
                                .foregroundStyle(.white.opacity(0.65))
                            if plan.apiTarget != nil, let percent = balance.remainingPercent {
                                Text(percent).foregroundStyle(balance.tint)
                            }
                        }
                    }.lineLimit(1).minimumScaleFactor(0.75)
                    if let limit = balance.limit { QuotaBar(fraction: remaining / limit) }
                }
                if let credits = plan.credits {
                    if credits.balance != nil || credits.used != nil || credits.limit != nil {
                        ViewThatFits(in: .horizontal) {
                            HStack { creditLabels(credits) }
                            VStack(alignment: .leading, spacing: 4) { creditLabels(credits) }
                        }
                        .lineLimit(1).minimumScaleFactor(0.8)
                    }
                    VStack(spacing: 5) {
                        HStack(spacing: 5) {
                            Text(L.weeklyCredits(credits.estimated))
                            Text(credits.total.formatted(.number.precision(.fractionLength(0...8))) + " " + L.credits)
                                .bold().foregroundStyle(Color.cyan)
                            Spacer(minLength: 2)
                            if let share = credits.fraction {
                                Text(share.formatted(.percent.precision(.fractionLength(0...2))))
                            }
                        }.lineLimit(1).minimumScaleFactor(0.8)
                        if let share = credits.fraction { QuotaBar(fraction: share, tint: .cyan) }
                    }
                    .contentShape(Rectangle())
                    .help(L.creditBreakdown(credits))
                }
                if let used = plan.balance?.usedCredits {
                    Text(L.creditUsage(used, estimated: plan.manual))
                        .foregroundStyle(.white.opacity(0.75)).lineLimit(1).minimumScaleFactor(0.8)
                }
            }
            .font(.system(size: 11)).monospacedDigit().foregroundColor(.white.opacity(0.86))
        }
    }

    @ViewBuilder
    private func creditLabels(_ credits: SubscriptionCredits) -> some View {
        if let balance = credits.balance {
            HStack(spacing: 6) {
                Text(L.creditBalance)
                Text(balance.formatted(.number.precision(.fractionLength(0...6)))).bold().foregroundStyle(islandAccent)
                if let change = credits.change {
                    let time = change.at.formatted(.dateTime.locale(Locale(identifier: L.lang)).hour().minute())
                    let delta = change.amount.formatted(.number.sign(strategy: .always()).precision(.fractionLength(0...6)))
                    Text("· " + time + " " + delta).foregroundStyle(.white.opacity(0.65))
                }
            }
        }
        if let used = credits.used {
            Text(L.creditUsage(used, estimated: false, limit: credits.limit))
        } else if let limit = credits.limit {
            Text(L.creditLimit + " " + limit.formatted(.number.precision(.fractionLength(0...6))))
        }
        if let reset = credits.reset {
            Text(L.reset + " " + reset.formatted(.dateTime.locale(Locale(identifier: L.lang)).month().day().hour().minute()))
                .frame(maxWidth: .infinity, alignment: .trailing).foregroundStyle(.white.opacity(0.65))
        }
    }
}

private struct QuotaCallersView: View {
    let callers: [QuotaCaller]
    var matched = true
    @ObservedObject private var L = IslandStrings.shared

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ForEach(callers) { caller in
                VStack(alignment: .leading, spacing: 4) {
                    HStack(spacing: 6) {
                        Text(caller.name).fontWeight(.semibold).foregroundStyle(.white)
                            .truncationMode(.middle).layoutPriority(1)
                        Circle().fill(islandAccent).frame(width: 5, height: 5)
                        Text(L.calling)
                        Spacer(minLength: 0)
                        if let usage = caller.usage {
                            Text(summary(usage)).layoutPriority(1)
                        } else if !matched {
                            Text(L.unmatchedQuota)
                        }
                    }
                    if let usage = caller.usage {
                        HStack(spacing: 12) {
                            Text(period(usage))
                            Spacer(minLength: 0)
                            ForEach(usage.windows.indices, id: \.self) { index in
                                let window = usage.windows[index]
                                HStack(spacing: 4) {
                                    Text(L.used(SubscriptionQuota.Window.duration(window.minutes, L)))
                                    Text(share(window)).foregroundStyle(.white)
                                }
                            }
                        }
                    }
                }
                .accessibilityElement(children: .combine)
                .help(caller.usage.map(tooltip) ?? caller.name)
            }
        }
        .font(.system(size: 11)).monospacedDigit().foregroundStyle(.white.opacity(0.68))
        .lineLimit(1).minimumScaleFactor(0.8)
    }

    private func period(_ usage: PlanActivity) -> String {
        guard let window = usage.longest else { return L.lastDay }
        return L.cycle(SubscriptionQuota.Window.duration(window.minutes, L))
    }

    private func share(_ window: PlanActivity.Window) -> String {
        if window.tokens == 0 && window.calls > 0 { return "—" }
        if window.percent > 0 && window.percent < 0.01 { return "<0.01%" }
        return "≈" + window.percent.formatted(.number.precision(.fractionLength(0...2))) + "%"
    }

    private func duration(_ seconds: Int) -> String {
        guard seconds >= 60 else { return seconds == 0 ? "—" : "<1" + L.minuteUnit }
        let hours = seconds / 3600
        let minutes = seconds / 60 % 60
        var parts = [String]()
        if hours > 0 { parts.append(String(hours) + L.hourUnit) }
        if minutes > 0 { parts.append(String(minutes) + L.minuteUnit) }
        return "≈" + parts.joined(separator: " ")
    }

    private func summary(_ usage: PlanActivity) -> String {
        let window = usage.longest
        let tokens = (window?.tokens ?? usage.tokens).formatted(.number.notation(.compactName).precision(.significantDigits(1...4)))
        let calls = (window?.calls ?? usage.calls).formatted()
        return duration(window?.seconds ?? usage.seconds) + " · " + calls + " " + L.calls + " · " + tokens + " Token"
    }

    private func tooltip(_ usage: PlanActivity) -> String {
        let periods = usage.windows.sorted { $0.minutes > $1.minutes }
        let details = periods.map { window in
            SubscriptionQuota.Window.duration(window.minutes, L) + " · " + duration(window.seconds)
                + " · " + window.calls.formatted() + " " + L.calls + " · " + window.tokens.formatted() + " Token"
        }
        let rows = details.isEmpty ? [L.lastDay + " · " + summary(usage)] : details
        return (rows + [L.estimatedUsage]).joined(separator: "\n")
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
        let groups = selection.groups
        let hasLimits = !groups.isEmpty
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
            ForEach(groups) { group in
                quotaGroup(group, checking: checking)
            }
            if !selection.unmatched.isEmpty {
                QuotaCallersView(callers: selection.unmatched, matched: false)
                    .padding(.horizontal, 14).padding(.vertical, 5)
            }
            if !checking && !state.quota.loading && !selection.guides.isEmpty {
                VStack(spacing: 0) {
                    Button { showOthers.toggle() } label: {
                        HStack {
                            Text(L.viewGuide + " · " + String(selection.guides.count))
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
                        ForEach(selection.guides) { guideRow($0, showName: true) }
                    }
                }
                .padding(.horizontal, 14).padding(.vertical, 4)
                .background(Color.white.opacity(0.045), in: RoundedRectangle(cornerRadius: 12))
            } else if phase == .ready && !hasLimits && selection.guides.isEmpty {
                Text(L.noAgentsGuide)
                    .font(.system(size: 12)).foregroundStyle(.white.opacity(0.75))
                    .fixedSize(horizontal: false, vertical: true).padding(12)
            }
        }
        let maxHeight: CGFloat = 456
        ViewThatFits(in: .vertical) {
            content.fixedSize(horizontal: false, vertical: true)
            ScrollView { content }.frame(height: maxHeight)
        }
        .frame(maxHeight: maxHeight, alignment: .top)
        .fixedSize(horizontal: false, vertical: true)
        .onChange(of: state.quota.checked) { stamp in
            if stamp > 0 { phase = .ready }
        }
        .task(id: phase) {
            if phase == .opening {
                phase = state.quota.shouldRefresh() ? .checking : .ready
            } else if phase == .checking {
                // Startup already has a read in flight. A retry also works after an IPC timeout.
                guard requestQuotaRefresh() || state.quota.loading else { phase = .failed; return }
                do { try await Task.sleep(for: .seconds(67)) } catch { return }
                if phase == .checking { phase = .failed }
            }
        }
    }

    private func quotaGroup(_ group: QuotaGroup, checking: Bool) -> some View {
        let collapsed = group.collapsible && state.collapsedQuotaChannels.contains(group.id)
        return VStack(spacing: 5) {
            if group.collapsible {
                Button {
                    state.collapsedQuotaChannels.formSymmetricDifference([group.id])
                } label: {
                    HStack(spacing: 6) {
                        Image(systemName: collapsed ? "chevron.right" : "chevron.down")
                            .font(.system(size: 10, weight: .semibold)).frame(width: 12)
                        Text(group.id).fontWeight(.semibold).lineLimit(1)
                        Text("· " + L.accountCount(group.plans.count))
                            .font(.system(size: 11)).foregroundStyle(.white.opacity(0.6))
                        Spacer(minLength: 5)
                    }
                    .font(.system(size: 12)).foregroundStyle(.white.opacity(0.85))
                    .padding(.horizontal, 10).frame(height: 24).contentShape(Rectangle())
                }.buttonStyle(.plain)
            }
            if !collapsed {
                ForEach(group.plans) { plan in
                    VStack(alignment: .leading, spacing: 7) {
                        QuotaView(plan: plan, loading: checking)
                        if !plan.callers.isEmpty {
                            Divider().opacity(0.65)
                            QuotaCallersView(callers: plan.callers)
                        }
                        if let tool = plan.guide, !checking {
                            guideRow(tool, showName: false)
                        }
                    }
                    .padding(.horizontal, 14).padding(.vertical, 11)
                    .background(Color.white.opacity(0.045), in: RoundedRectangle(cornerRadius: 12))
                }
            }
        }
    }

    private func guideRow(_ tool: DeviceQuota.Tool, showName: Bool) -> some View {
        VStack(spacing: 0) {
            Button { guideID = guideID == tool.id ? nil : tool.id } label: {
                HStack(spacing: 6) {
                    if showName {
                        Text(tool.name).fontWeight(.medium).foregroundStyle(.white)
                        Spacer()
                    }
                    Text(L.viewGuide).foregroundStyle(islandAccent)
                    Image(systemName: guideID == tool.id ? "chevron.up" : "chevron.down")
                        .font(.system(size: 10)).foregroundStyle(.white.opacity(0.65))
                    if !showName { Spacer() }
                }
                .font(.system(size: 11)).frame(height: showName ? 30 : 17).contentShape(Rectangle())
            }.buttonStyle(.plain)
            if guideID == tool.id {
                QuotaGuide(tool: tool) { phase = .checking }
            }
        }
    }
}

extension IslandBalance {
    var remainingPercent: String? {
        guard let limit, let remaining, remaining >= 0 else { return nil }
        let ratio = remaining / limit
        if remaining > 0 && ratio < 0.0001 { return "<0.01%" }
        return ratio.formatted(.percent.precision(.fractionLength(0...2)))
    }
}

private extension IslandBalance {
    var tint: Color {
        guard let remaining else { return .white.opacity(0.6) }
        if remaining <= 0 { return .red }
        guard let limit else { return islandAccent }
        let fraction = remaining / limit
        return fraction <= 0.1 ? .red : fraction <= 0.25 ? .orange : islandAccent
    }

    func formatted(_ strings: IslandStrings) -> String {
        guard let remaining else { return "—" }
        let suffix = switch unit {
        case "tokens": "Token"
        case "credits": strings.credits
        case "requests": strings.calls
        case "balance": ""
        default: unit
        }
        let number = remaining.formatted(.number.precision(.fractionLength(0...6)))
        return number + (suffix == "%" ? "%" : " " + suffix)
    }
}

private struct QuotaGuide: View {
    let tool: DeviceQuota.Tool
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
                Text(tool.name).fontWeight(.medium).foregroundStyle(.white.opacity(0.75))
                Spacer(minLength: 4)
                action
            }
            .buttonStyle(.plain).foregroundStyle(islandAccent)
            .fontWeight(.medium)
            Text(L.quotaGuide(tool.id, issue: tool.plan.issue)).fixedSize(horizontal: false, vertical: true).lineSpacing(3)
            if failed { Text(L.retryFailed).foregroundStyle(.orange) }
        }
        .font(.system(size: 11)).foregroundStyle(.white.opacity(0.86))
        .padding(.vertical, 8)
    }
}

private struct QuotaBar: View {
    let fraction: Double
    var tint: Color? = nil
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var appeared = false

    var body: some View {
        GeometryReader { geometry in
            Capsule().fill(.white.opacity(0.12))
                .overlay(alignment: .leading) {
                    Capsule().fill(tint ?? (fraction <= 0.1 ? Color.red : fraction <= 0.25 ? .orange : islandAccent))
                        .frame(width: geometry.size.width * min(1, max(0, fraction)))
                        .scaleEffect(x: appeared || reduceMotion ? 1 : 0, anchor: .leading)
                        .onAppear { withAnimation(.easeOut(duration: 0.35)) { appeared = true } }
                }
        }.frame(height: 5)
    }
}
