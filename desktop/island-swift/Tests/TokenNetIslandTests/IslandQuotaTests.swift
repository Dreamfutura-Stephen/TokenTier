import XCTest
@testable import TokenNetIsland

final class IslandQuotaTests: XCTestCase {
    private let now = Date(timeIntervalSince1970: 1800000000)
    private let quota: [String: Any] = ["minutes": 300, "remaining": 59]
    private var sample: DeviceQuota {
        DeviceQuota(["checked": now.timeIntervalSince1970, "windows": [quota], "installed": [
            ["id": "codex", "name": "Codex"],
            ["id": "workbuddy", "name": "WorkBuddy", "windows": [["minutes": 10080, "remaining": 0]]],
            ["id": "minimax", "name": "MiniMax Code"],
            ["id": "mmx", "name": "MiniMax Token Plan · mmx", "windows": [quota]],
            ["id": "claude", "name": "Claude"]
        ]], now: now)
    }

    func testCompactIslandGroupsAllReadingsByAccountAndKeepsCachedAndEmptyBalances() {
        let state = IslandState()
        let stamp = Int(Date().timeIntervalSince1970)
        let mini: [String:Any] = [
            "name":"MiniMax Code", "id":"minimax", "plan":"M Plan · Build",
            "checked":stamp - 400, "cached":true,
            "windows":[["minutes":300, "remaining":100], ["minutes":10080, "remaining":35]]
        ]
        let api: [String:Any] = ["id":"channel/4", "name":"Team", "mode":"api", "provider":"Team",
            "target":"channel/4", "channelId":4, "balance":["name":"Team", "unit":"USD", "remaining":0.0]]
        let pending: [String:Any] = ["id":"channel/6", "name":"Missing", "mode":"api", "provider":"Missing",
            "target":"channel/6", "channelId":6]
        state.applyData(["quotaAllowed":true, "quota":["checked":stamp, "plan":"ChatGPT Pro",
            "windows":[["minutes":10080, "remaining":98]], "installed":[mini]],
            "agentPlans":[api,api,pending], "balances":[["name":"DeepSeek", "remaining":7.15, "unit":"CNY"]]])
        let plans = state.selection.compactPlans
        XCTAssertEqual(plans.map(\.title), ["API · Team", "ChatGPT Pro", "MiniMax Build", "DeepSeek"])
        XCTAssertEqual(plans.map { $0.windows.map(\.remaining) }, [[], [98], [100, 35], []])
        XCTAssertEqual(plans.first?.balance?.remaining, 0)
        XCTAssertEqual(plans.first { $0.id == "subscription/minimax" }?.cached, true)
        state.applyData(["quotaAllowed":false])
        XCTAssertTrue(state.selection.compactPlans.isEmpty)
    }

    func testCompactIslandUsesOneSetupHintOnlyWhenNoReadingsExist() {
        var selection = IslandState().selection
        selection.plans = [QuotaPlan(id:"local/codex/openai", title:"OpenAI", apiTarget:"local/codex/openai"),
                           QuotaPlan(id:"subscription/claude", title:"Claude")]
        XCTAssertEqual(selection.compactPlans.map(\.title), ["OpenAI"])
        selection.plans[1].windows = [.init(minutes: 300, remaining: 0, reset: nil)]
        XCTAssertEqual(selection.compactPlans.map(\.title), ["Claude"])
    }

    func testCompactLayoutKeepsPlansTogetherAndFitsThePanel() {
        let rows = CompactQuotaLayout.rows([152, 249, 95, 500, 120])
        XCTAssertEqual(rows.map(\.items), [0..<2, 2..<3, 3..<4, 4..<5])
        XCTAssertTrue(rows.allSatisfy { $0.width <= 428 })
        XCTAssertEqual(CompactQuotaLayout.rows([201, 206]).count, 1)
        XCTAssertEqual(CompactQuotaLayout.rows([201, 207]).count, 2)
    }

    func testReopeningDefaultsToQuotaAndDoesNotResetAnOpenUsageTab() {
        let state = IslandState()
        state.applyData(["quotaAllowed":true, "usageAllowed":true])
        state.tab = .usage
        state.applyData(["quota":["checked":Date().timeIntervalSince1970, "windows":[quota]]])
        XCTAssertEqual(state.tab, .usage)
        state.selectDefaultTab()
        XCTAssertEqual(state.tab, .quota)
        state.applyData(["quotaAllowed":false])
        state.selectDefaultTab()
        XCTAssertEqual(state.tab, .usage)
    }

    func testNoConsentIgnoresCachedDataAndRevokeClearsIt() {
        let state = IslandState()
        let now = Int(Date().timeIntervalSince1970)
        var frame: [String: Any] = [
            "quota": ["checked": now, "plan": "ChatGPT Plus", "windows": [quota]],
            "localCalls": ["codex"], "recentLocalIds": ["cursor"],
            "balances": [["name": "API", "unit": "USD", "remaining": 2.0]],
            "usage": ["checked": now, "buckets": [[now, 500, 2]]]
        ]
        state.applyData(frame)
        XCTAssertTrue(state.selection.plans.isEmpty && state.selection.recent.isEmpty)
        XCTAssertTrue(state.balances.isEmpty)
        XCTAssertEqual(state.usage.checked, 0)
        frame["localAllowed"] = true
        frame["quotaAllowed"] = true
        frame["usageAllowed"] = true
        state.applyData(frame)
        XCTAssertEqual(state.selection.plans.first?.callers.map(\.name), ["Codex"])
        XCTAssertEqual(state.selection.recent, ["Cursor"])
        XCTAssertEqual(state.balances.count, 1)
        XCTAssertEqual(state.usage.checked, now)
        state.apps = OpenAgents(foreground: "codex", running: ["codex"])
        frame["localAllowed"] = false
        state.applyData(frame)
        XCTAssertEqual(state.apps, OpenAgents())
        XCTAssertTrue(state.activity.local.isEmpty && state.selection.recent.isEmpty)
        XCTAssertFalse(state.selection.plans.isEmpty)
        state.applyData(["quotaAllowed": false, "usageAllowed": false])
        XCTAssertTrue(state.balances.isEmpty && state.selection.plans.isEmpty)
        XCTAssertEqual(state.usage.checked, 0)
    }

    func testCachedReadingsStayVisibleDuringStartupAndFailedPollsWithoutActiveAgents() {
        let stamp = now.timeIntervalSince1970 - 3600
        for poll in [0, now.timeIntervalSince1970] {
            let data: [String: Any] = ["checked": poll, "cached": true, "codexChecked": stamp,
                "plan": "ChatGPT Pro", "windows": [quota], "installed": [
                    ["id": "minimax", "name": "MiniMax Code", "cached": true,
                     "checked": stamp - 60, "plan": "M Plan · Build", "windows": [
                        ["minutes": 300, "remaining": 40, "reset": 1799999999],
                        ["minutes": 10080, "remaining": 0, "reset": 1800000500]]]]]
            let device = DeviceQuota(data, now: now)
            XCTAssertEqual(device.loading, poll == 0)
            let selected = QuotaSelection(quota: device, apps: OpenAgents(), activity: IslandActivity(), balances: [])
            XCTAssertEqual(selected.plans.map(\.title), ["ChatGPT Pro", "MiniMax Build"])
            XCTAssertEqual(selected.plans.map { $0.checked?.timeIntervalSince1970 }, [stamp, stamp - 60])
            XCTAssertTrue(selected.plans.allSatisfy { $0.cached && $0.callers.isEmpty })
            XCTAssertEqual(selected.plans.map { $0.windows.map(\.remaining) }, [[59], [0]])
            let expired = DeviceQuota(data, now: now.addingTimeInterval(18000))
            XCTAssertTrue(expired.tools.allSatisfy { $0.plan.windows.isEmpty })
        }
    }

    func testPlanLabelsStayWithTheirOwnWindows() throws {
        let data: [String: Any] = ["checked": now.timeIntervalSince1970,
            "plan": "ChatGPT Pro", "windows": [["minutes": 10080, "remaining": 25]],
            "installed": [["id": "codex", "name": "Codex"],
                          ["id": "minimax", "name": "MiniMax Code", "plan": "M Plan · Build", "windows": [quota]],
                          ["id": "workbuddy", "name": "WorkBuddy"]]]
        let device = DeviceQuota(data, now: now)
        XCTAssertEqual(device.tools.map(\.title), ["ChatGPT Pro", "MiniMax Build", "WorkBuddy"])
        XCTAssertEqual(device.tools.map { $0.plan.windows.map(\.remaining) }, [[25], [59], []])
        XCTAssertFalse(device.shouldRefresh(now: now.addingTimeInterval(10)))
        XCTAssertTrue(device.shouldRefresh(now: now.addingTimeInterval(31)))
        let expired = DeviceQuota(data, now: now.addingTimeInterval(241))
        XCTAssertTrue(expired.tools.allSatisfy { $0.plan.label == nil && $0.plan.windows.isEmpty })
    }

    func testLoadingAndMissingQuotaDoNotImplyAPlanOrZeroBalance() {
        let cold = DeviceQuota(["checked": 0, "installed": [["id": "minimax", "name": "MiniMax Code"]]], now: now)
        XCTAssertTrue(cold.loading)
        XCTAssertTrue(cold.shouldRefresh(now: now))
        let stale = DeviceQuota(["checked": now.timeIntervalSince1970, "plan": "ChatGPT Free", "installed": [
            ["id": "codex", "name": "Codex"], ["id": "minimax", "name": "MiniMax Code", "issue": "login"]
        ]], now: now)
        XCTAssertFalse(stale.loading)
        XCTAssertFalse(stale.shouldRefresh(now: now.addingTimeInterval(2)))
        XCTAssertTrue(stale.shouldRefresh(now: now.addingTimeInterval(6)))
        XCTAssertEqual(stale.tools.map(\.title), ["ChatGPT Free", "MiniMax Code"])
        XCTAssertEqual(stale.tools.last?.plan.issue, "login")
        XCTAssertTrue(stale.tools.allSatisfy { $0.plan.windows.isEmpty })
    }

    func testCodexPreviewDoesNotFinishTheMiniMaxCheck() {
        let quota = DeviceQuota(["checked": 0, "codexChecked": now.timeIntervalSince1970,
            "plan": "ChatGPT Pro", "windows": [self.quota],
            "installed": [["id": "minimax", "name": "MiniMax Code"]]], now: now)
        XCTAssertTrue(quota.loading)
        XCTAssertEqual(quota.tools.map(\.title), ["ChatGPT Pro", "MiniMax Code"])
        XCTAssertEqual(quota.tools.map { $0.plan.windows.map(\.remaining) }, [[59], []])
    }

    func testMiniMaxCodeHasItsOwnLimitsWithoutUsage() throws {
        let state = IslandState()
        state.apps = OpenAgents(foreground: "minimax")
        let limits = [["minutes": 300, "remaining": 0, "reset": 1800000100],
                      ["minutes": 10080, "remaining": 98, "reset": 1800600000]]
        let data: [String: Any] = ["checked": now.timeIntervalSince1970, "installed": [
            ["id": "minimax", "name": "MiniMax Code", "windows": limits],
            ["id": "mmx", "name": "MiniMax CLI", "windows": [quota]]
        ]]
        state.quota = DeviceQuota(data, now: now)
        let current = try XCTUnwrap(state.selection.plans.first)
        XCTAssertEqual(current.windows.map(\.remaining), [0, 98])
        XCTAssertEqual(state.selection.plans.last?.windows.first?.remaining, 59)
        XCTAssertTrue(state.usage.days.allSatisfy { $0[.model].isEmpty })
    }

    func testForegroundAndOldCallsCannotDisplacePlansOrAppearLive() {
        let state = IslandState()
        state.quota = sample
        state.apps = OpenAgents(foreground: "minimax", running: ["minimax", "workbuddy"])
        state.applyData(["localAllowed":true, "quotaAllowed":true, "activeAgentIds": ["mmx", "codex"]])
        XCTAssertEqual(state.selection.plans.map(\.id), ["subscription/codex", "subscription/workbuddy", "subscription/mmx"])
        XCTAssertEqual(state.selection.plans[1].windows.first?.remaining, 0)
        XCTAssertEqual(state.selection.guides.map(\.id), ["minimax", "claude"])
        XCTAssertTrue(state.selection.plans.allSatisfy { $0.callers.isEmpty })
        XCTAssertTrue(state.selection.unmatched.isEmpty)
        XCTAssertEqual(state.selection.recent, ["MiniMax CLI", "Codex"])
        state.applyData(["localAllowed":true, "quotaAllowed":true, "activeAgentIds": []])
        XCTAssertTrue(state.selection.recent.isEmpty)
        XCTAssertEqual(state.selection.plans.first?.id, "subscription/codex")
    }

    func testSharedPlanAppearsOnceAndIgnoresOldCalls() {
        let state = IslandState()
        let channel: [String: Any] = ["id":"codex", "name":"Codex","mode":"subscription",
            "channelId":8, "provider":"Demo", "plan":"Team"]
        let cursor = channel.merging(["id":"cursor","name":"Cursor"]) { _, new in new }
        let call: [String: Any] = ["id":"cursor","channelId":8,"name":"Cursor","calling":true]
        state.applyData(["localAllowed":true, "quotaAllowed":true, "quota":["checked":Date().timeIntervalSince1970, "plan":"ChatGPT Pro", "windows":[quota]],
            "agentPlans":[channel,cursor], "localCalls":["codex","codex"], "recentLocalIds":["codex","minimax"],
            "gatewayCalls":[call,call,["id":"codex","name":"Codex Desktop","calling":true]]])
        XCTAssertEqual(state.selection.plans.map(\.title), ["ChatGPT Pro","Demo · Team"])
        XCTAssertEqual(state.selection.plans.map { $0.callers.map(\.name) }, [["Codex"], []])
        XCTAssertTrue(state.selection.unmatched.isEmpty)
        XCTAssertEqual(state.selection.recent, ["MiniMax Code"])
        state.applyData(["localAllowed":true, "quotaAllowed":true, "localCalls":[], "recentLocalIds":["cursor","cursor"]])
        XCTAssertTrue(state.selection.plans.allSatisfy { $0.callers.isEmpty })
        XCTAssertTrue(state.selection.unmatched.isEmpty)
        XCTAssertEqual(state.selection.recent, ["Cursor"])
    }

    func testExpiryAndMissingReadingsStayScopedToEachApp() {
        let expired = ["minutes": 300, "remaining": 25, "reset": 1800000000]
        let data: [String: Any] = ["checked": now.timeIntervalSince1970, "windows": [quota], "installed": [
            ["id": "workbuddy", "name": "WorkBuddy", "windows": [expired]],
            ["id": "claude", "name": "Claude", "windows": [["minutes": 60, "remaining": 101]]]
        ]]
        let state = IslandState()
        state.quota = DeviceQuota(data, now: now)
        state.apps = OpenAgents(foreground: "workbuddy", running: ["workbuddy"])
        XCTAssertEqual(state.selection.guides.map(\.id), ["workbuddy", "claude"])
        XCTAssertEqual(state.selection.plans.map(\.id), ["subscription/codex"])
        state.quota = DeviceQuota(data, now: now.addingTimeInterval(241))
        XCTAssertTrue(state.selection.plans.isEmpty)
    }

    func testOnlyRecognizedApplicationsQualifyAndNewLaunchesGetGuides() {
        XCTAssertEqual(OpenAgents.identify(bundleID: "com.tencent.workbuddy.mac", appName: nil), "workbuddy")
        XCTAssertEqual(OpenAgents.identify(bundleID: nil, appName: "MiniMax Code"), "minimax")
        XCTAssertNil(OpenAgents.identify(bundleID: nil, appName: "Codex Helper"))
        XCTAssertNil(OpenAgents.identify(bundleID: nil, appName: "Visual Studio Code"))
        let state = IslandState()
        state.apps = OpenAgents(foreground: "workbuddy", running: ["workbuddy"])
        state.tab = .usage
        state.applyData(["localAllowed":true, "quotaAllowed":true, "activeAgentIds": ["codex"], "quota": ["checked": 1800000000, "installed": []]])
        XCTAssertTrue(state.selection.plans.isEmpty)
        XCTAssertEqual(state.selection.guides.map(\.id), ["workbuddy", "codex"])
        XCTAssertEqual(state.tab, .usage)
        XCTAssertFalse(IslandStrings.shared.quotaGuide("workbuddy").isEmpty)
        XCTAssertTrue(IslandStrings.shared.quotaGuide("mmx").contains("mmx quota show"))
        XCTAssertTrue(IslandStrings.shared.quotaGuide("codex").contains("/status"))
    }

    func testLocalAPILoginReplacesCachedSubscriptionAndGuide() throws {
        let state = IslandState()
        state.apps = OpenAgents(foreground: "codex")
        let source: [String: Any] = ["id": "codex", "name": "Codex CLI", "mode": "api",
            "provider": "OpenAI", "target": "local/codex/openai", "manual": true,
            "balance": ["name": "OpenAI", "unit": "USD", "remaining": 0.0, "limit": 20.0]]
        state.applyData(["localAllowed":true, "quotaAllowed":true, "quota": ["checked": Date().timeIntervalSince1970, "windows": [quota], "plan": "ChatGPT Pro"],
                         "agentPlans": [source]])
        let tool = try XCTUnwrap(state.quota.tools.first)
        XCTAssertTrue(tool.hasDetails)
        XCTAssertFalse(tool.hasSubscription)
        XCTAssertEqual(tool.sources.first?.balance?.remaining, 0)
        XCTAssertEqual(tool.sources.first?.manual, true)
        XCTAssertTrue(state.selection.guides.isEmpty)
        XCTAssertEqual(state.selection.plans.map(\.title), ["API · OpenAI"])
        XCTAssertFalse(state.quota.shouldRefresh(now: Date().addingTimeInterval(6)))
    }

    func testIndependentAPIChannelsKeepSeparateCardsAndSubscriptionWindows() throws {
        let state = IslandState()
        let api = ["id": "codex", "name": "Codex", "mode": "api", "provider": "Demo", "target": "channel/1"]
        let second = api.merging(["target": "channel/2"]) { _, new in new }
        state.applyData(["localAllowed":true, "quotaAllowed":true, "quota": ["checked": Date().timeIntervalSince1970, "windows": [quota]],
                         "activeAgentIds": ["codex"], "agentPlans": [api, second, api],
                         "agents": [["name": "Demo", "agentType": "codex", "status": "Running"]]])
        let tool = try XCTUnwrap(state.quota.tools.first)
        XCTAssertEqual(tool.sources.map(\.id), ["channel/1", "channel/2"])
        XCTAssertTrue(tool.sources.allSatisfy { $0.balance == nil })
        XCTAssertEqual(tool.plan.windows.first?.remaining, 59)
        XCTAssertEqual(state.selection.plans.map(\.id), ["subscription/codex", "channel/1", "channel/2"])
        XCTAssertTrue(state.selection.plans.allSatisfy { $0.callers.isEmpty })
        XCTAssertTrue(state.selection.unmatched.isEmpty)
    }

    func testLinkedSubscriptionDoesNotOfferManualApiSettings() throws {
        let source: [String: Any] = ["id": "workbuddy", "name": "WorkBuddy", "mode": "subscription",
            "channelId": 8, "plan": "Team", "provider": "Demo", "balance": ["name": "Demo", "unit": "credits", "remaining": 34.0]]
        let device = DeviceQuota(["checked": now.timeIntervalSince1970, "installed": []], plans: [source], now: now)
        let plan = try XCTUnwrap(device.tools.first?.sources.first)
        XCTAssertFalse(plan.isAPI)
        XCTAssertEqual(plan.provider, "Demo · Team")
        XCTAssertEqual(plan.balance?.remaining, 34)
    }

    func testKnownSubscriptionCanShowPlanWithoutInventingRemainingQuota() throws {
        let plans = [["id": "claude", "name": "Claude Code", "mode": "subscription", "plan": "Claude Pro"]]
        let device = DeviceQuota(["checked": now.timeIntervalSince1970, "installed": []], plans: plans, now: now)
        let tool = try XCTUnwrap(device.tools.first)
        XCTAssertTrue(tool.hasSubscription)
        XCTAssertEqual(tool.plan.label, "Claude Pro")
        XCTAssertFalse(tool.hasDetails)
        for target in ["channel/-1", "channel/1/settings", "local/codex/openai", "https://example.com", "local/claude/a?b"] {
            XCTAssertNil(ChannelPlan(["mode": "api", "target": target], tool: "claude"))
        }
    }

    func testMissingTierCanUseTheMatchingLocalPlanWithoutDiscardingItsLimits() {
        let info: [String: Any] = ["checked": now.timeIntervalSince1970, "windows": [quota], "installed": [
            ["id":"minimax", "name":"MiniMax Code", "plan":"Token Plan · Plus", "windows":[quota]]]]
        let route = ["id":"codex", "name":"Codex", "mode":"subscription", "plan":"ChatGPT Pro"]
        let q = DeviceQuota(info, plans: [route], now: now)
        XCTAssertEqual(q.tools.map(\.title), ["ChatGPT Pro", "MiniMax Token Plan · Plus"])
        XCTAssertEqual(q.tools.first?.plan.windows.first?.remaining, 59)
        XCTAssertNil(ChannelPlan(["mode":"api", "target":"channel/2", "channelId":1], tool:"codex"))
    }

    func testLiveLocalAPIIsSeparateFromConfiguredAccountAndAnUnverifiedTier() {
        let state = IslandState()
        let routes: [[String: Any]] = [
            ["id":"codex", "name":"Codex", "mode":"api", "provider":"OpenAI", "target":"local/codex/openai"],
            ["id":"codex", "name":"Codex", "mode":"api", "provider":"Shared", "target":"channel/9", "channelId":9]]
        state.applyData(["localAllowed":true, "quotaAllowed":true, "quota":["checked":Date().timeIntervalSince1970, "plan":"ChatGPT Pro", "windows":[quota]],
            "agentPlans":routes, "localCalls":["codex"]])
        XCTAssertEqual(state.selection.plans.first { $0.id == "local/codex/openai" }?.callers.map(\.name), ["Codex"])
        XCTAssertEqual(state.selection.plans.first { $0.id == "channel/9" }?.callers.map(\.name), [])
        XCTAssertTrue(state.selection.unmatched.isEmpty)
        XCTAssertEqual(state.selection.plans.count, 2)
        XCTAssertTrue(state.selection.plans.allSatisfy { !$0.hasReading })
    }

    func testConfiguredApiBalancesLeadButOnlyLocalTasksAreAttributed() {
        let state = IslandState()
        let api: [String: Any] = ["id":"channel/4", "name":"Team", "mode":"api", "provider":"Team",
            "target":"channel/4", "channelId":4, "manual":true,
            "balance":["name":"Team", "unit":"CNY", "remaining":0.0, "limit":100.0]]
        let second: [String: Any] = ["id":"cursor", "name":"Cursor", "mode":"api", "provider":"Other",
            "target":"channel/7", "channelId":7,
            "balance":["name":"Other", "unit":"tokens", "remaining":125.0, "limit":500.0]]
        state.applyData(["localAllowed":true, "quotaAllowed":true, "quota":["checked":Date().timeIntervalSince1970, "plan":"ChatGPT Pro", "windows":[quota]],
                         "agentPlans":[api,second]])
        XCTAssertEqual(state.selection.plans.map(\.title), ["API · Team","API · Other","ChatGPT Pro"])
        XCTAssertEqual(state.selection.plans.first?.balance?.remaining, 0)
        XCTAssertTrue(state.selection.plans.allSatisfy { $0.callers.isEmpty })
        XCTAssertTrue(state.selection.unmatched.isEmpty)
        XCTAssertTrue(state.selection.guides.isEmpty)
        state.applyData(["localAllowed":true, "quotaAllowed":true, "localCalls":["cursor","codex"]])
        XCTAssertEqual(state.selection.plans.first?.apiTarget, "channel/4")
        XCTAssertEqual(state.selection.plans.last?.callers.map(\.name), ["Codex"])
        XCTAssertEqual(state.selection.unmatched.map(\.name), ["Cursor"])
        XCTAssertEqual(state.selection.plans.last?.windows.first?.remaining, 59)
    }

    func testSmallApiBalancesStayDistinctFromZeroAndUnknownLimits() {
        let tiny = IslandBalance(["name":"Team", "unit":"USD", "remaining":0.000001, "limit":25.0])
        XCTAssertEqual(tiny?.remainingPercent, "<0.01%")
        XCTAssertNil(IslandBalance(["name":"Team", "unit":"USD", "remaining":2.0])?.remainingPercent)
        XCTAssertNotEqual(IslandBalance(["name":"Team", "unit":"USD", "remaining":0.0,
                                        "limit":25.0])?.remainingPercent, tiny?.remainingPercent)
    }

    func testUnknownLiveApiDoesNotBorrowAgentOrSubscriptionLimits() {
        let state = IslandState()
        let api: [String: Any] = ["id":"codex", "name":"Codex", "mode":"api", "provider":"Team",
            "target":"channel/4", "channelId":4]
        let old: [String: Any] = ["channelId":4, "agentType":"codex", "weeklyLimit":100, "weeklyUsed":5,
            "weeklyResetAt":ISO8601DateFormatter().string(from:Date().addingTimeInterval(3600))]
        state.applyData(["localAllowed":true, "quotaAllowed":true, "quota":["checked":Date().timeIntervalSince1970, "plan":"ChatGPT Pro", "windows":[quota]],
            "agentPlans":[api], "agents":[old]])
        XCTAssertEqual(state.selection.plans.first?.windows.first?.remaining, 59)
        XCTAssertEqual(state.selection.plans.last?.apiTarget, "channel/4")
        XCTAssertEqual(state.selection.plans.last?.hasReading, false)
        XCTAssertTrue(state.selection.plans.allSatisfy { $0.callers.isEmpty })
    }

    func testSameTitleDoesNotConflateChannelsOrAttributeLocalTasks() {
        let state = IslandState()
        func source(_ channel: Int, _ id: String) -> [String: Any] {
            ["id":id, "name":id, "mode":"subscription", "provider":"Shared", "plan":"Pro", "channelId":channel]
        }
        state.applyData(["localAllowed":true, "quotaAllowed":true, "quota":["checked":Date().timeIntervalSince1970, "installed":[]],
            "agentPlans":[source(8, "cursor"), source(8, "claude"), source(9, "cursor")],
            "localCalls":["cursor"], "recentLocalIds":["cursor","claude"]])
        XCTAssertEqual(state.selection.plans.map(\.title), ["Shared · Pro", "Shared · Pro"])
        XCTAssertTrue(state.selection.plans.allSatisfy { $0.callers.isEmpty })
        XCTAssertEqual(state.selection.unmatched.map(\.name), ["Cursor"])
        XCTAssertEqual(state.selection.recent, ["Claude"])
    }

    func testLocalTaskBelongsToThePlanOnceAcrossMultipleWindows() {
        let state = IslandState()
        let mini: [String:Any] = ["id":"minimax", "name":"MiniMax Code", "plan":"M Plan · Build",
                                 "windows":[quota, ["minutes":10080,"remaining":90]]]
        state.applyData(["localAllowed":true, "quotaAllowed":true, "quota":["checked":Date().timeIntervalSince1970, "installed":[mini]],
                         "localCalls":["minimax", "minimax", "workbuddy"]])
        XCTAssertEqual(state.selection.plans.first?.windows.count, 2)
        XCTAssertEqual(state.selection.plans.first?.callers.map(\.name), ["MiniMax Code"])
        XCTAssertEqual(state.selection.unmatched.map(\.name), ["WorkBuddy"])
    }

    func testOldAgentLimitsDoNotSupplySubscriptionReadings() {
        let state = IslandState()
        state.quota = sample
        let route: [String: Any] = ["name": "Test", "agentType": "claudecode_desktop",
            "status": "Running", "weeklyUsed": 33, "weeklyLimit": 100,
            "weeklyResetAt": ISO8601DateFormatter().string(from: Date().addingTimeInterval(3600))]
        state.applyData(["localAllowed":true, "quotaAllowed":true, "agents": [route], "activeAgentIds": ["claude"]])
        XCTAssertFalse(state.selection.plans.contains { $0.windows.first?.remaining == 67 })
        XCTAssertTrue(state.selection.guides.contains { $0.id == "claude" })
        XCTAssertTrue(state.selection.plans.allSatisfy { $0.callers.isEmpty })
        XCTAssertTrue(state.selection.unmatched.isEmpty)
        XCTAssertEqual(DeviceQuota(["checked": now.timeIntervalSince1970, "windows": [quota]], now: now).tools.first?.id, "codex")
    }
}
