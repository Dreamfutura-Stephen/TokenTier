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

    func testIslandUsesEnglishUntilItReceivesTheAppPreference() {
        let strings = IslandStrings()
        XCTAssertEqual(strings.lang, "en")
        for (requested, expected) in [("zh-tw", "zh"), ("ja", "ja"), ("en", "en"), ("fr", "en")] {
            strings.apply(lang: requested)
            XCTAssertEqual(strings.lang, expected)
        }
    }

    func testCompactAndExpandedTitlesFollowTheReportedProTier() {
        let state = IslandState()
        let stamp = Int(Date().timeIntervalSince1970)
        for title in ["ChatGPT Pro 100", "ChatGPT Pro 200", "ChatGPT Pro 500", "ChatGPT Pro"] {
            state.applyData(["quotaAllowed": true, "quota": [
                "checked": stamp, "plan": title, "windows": [["minutes": 10080, "remaining": 14]]
            ]])
            XCTAssertEqual(state.selection.plans.map(\.title), [title])
            XCTAssertEqual(state.selection.compactPlans.map(\.title), [title])
        }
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

    func testChannelGroupsKeepEveryPlanAndCollapsedStateAcrossRefreshes() {
        let state = IslandState()
        let stamp = Int(Date().timeIntervalSince1970)
        let rows: [[String:Any]] = [
            ["id":"codex", "name":"Codex", "mode":"api", "provider":"OpenAI", "target":"channel/7", "channelId":7],
            ["id":"codex", "name":"Codex", "mode":"subscription", "provider":"OpenAI", "plan":"Team", "channelId":8]
        ]
        let data: [String:Any] = ["quotaAllowed":true, "agentPlans":rows,
            "balances":[["name":"MiniMax","remaining":0.0,"unit":"USD"]],
            "quota":["checked":stamp, "plan":"ChatGPT Pro", "windows":[quota], "installed":[
                ["id":"minimax","name":"MiniMax Code","windows":[quota]],
                ["id":"mmx","name":"MiniMax CLI","windows":[quota]]
            ]]]
        state.applyData(data)
        let groups = state.selection.groups
        XCTAssertEqual(groups.map(\.id), ["GPT","MiniMax"])
        XCTAssertEqual(groups[0].plans.map(\.id), ["subscription/codex","channel/7","channel/8"])
        XCTAssertEqual(groups[0].plans.last?.title, "OpenAI · Team")
        XCTAssertEqual(groups[1].plans.map(\.id), ["subscription/minimax","subscription/mmx","balance/0"])
        XCTAssertEqual(groups[1].plans.last?.balance?.remaining, 0)
        XCTAssertTrue(state.collapsedQuotaChannels.isEmpty)
        state.collapsedQuotaChannels.insert("GPT")
        state.applyData(data)
        XCTAssertEqual(state.collapsedQuotaChannels, ["GPT"])
        XCTAssertEqual(state.selection.compactPlans.count, 4)
        state.applyData(["quotaAllowed":false])
        XCTAssertTrue(state.collapsedQuotaChannels.isEmpty)
    }

    func testMaskedAccountTitlesPreserveDistinctActivityAndDisambiguateCollisions() {
        let stamp = Int(now.timeIntervalSince1970)
        let accounts: [[String:Any]] = ["abc***","xyz***","abc***","private@example.org",""].enumerated().map { i, mask in
            ["id":"codex", "number":i+1, "maskedName":mask, "current":i == 0, "checked":stamp,
             "plan":"ChatGPT Pro 200", "windows":[quota]]
        }
        let activity = IslandActivity(["localCalls":["codex"], "planActivity":[
            ["agent":"codex", "source":"subscription/codex/3", "tokens":120, "calls":2, "seconds":60]
        ]])
        let device = DeviceQuota(["checked":stamp, "accounts":accounts], now:now)
        let selection = QuotaSelection(quota:device, apps:OpenAgents(), activity:activity, balances:[])
        let strings = IslandStrings()
        let names = selection.compactPlans.map { $0.displayTitle(strings) }
        XCTAssertEqual(names, ["ChatGPT Pro 200 (abc*** #1)", "ChatGPT Pro 200 (xyz***)",
                               "ChatGPT Pro 200 (abc*** #3)", "ChatGPT Pro 200 (#4)", "ChatGPT Pro 200 (#5)"])
        XCTAssertEqual(selection.groups.first?.plans.map { $0.displayTitle(strings) }, names)
        XCTAssertEqual(selection.plans.flatMap(\.callers).map(\.id), ["codex"])
        XCTAssertTrue(selection.plans.flatMap(\.callers).allSatisfy { $0.usage == nil })
        strings.apply(lang:"zh")
        XCTAssertEqual(selection.plans[1].displayTitle(strings), "ChatGPT Pro 200（xyz***）")
    }

    func testSingleAccountWithTwoWindowsDropsTheHeaderAndForgetsCollapse() {
        let state = IslandState()
        let stamp = Int(Date().timeIntervalSince1970)
        let windows = [["minutes":300, "remaining":81], ["minutes":10080, "remaining":30]]
        let current: [String:Any] = ["id":"codex", "number":1, "maskedName":"abc***", "current":true,
            "multiple":true, "checked":stamp, "plan":"ChatGPT Pro 200", "windows":windows]
        let cached: [String:Any] = ["id":"codex", "number":2, "current":false, "checked":stamp,
            "plan":"ChatGPT Pro 100", "windows":[quota]]
        func refresh(_ accounts: [[String:Any]]) {
            state.applyData(["quotaAllowed":true, "quota":["checked":stamp, "accounts":accounts]])
        }
        refresh([current, cached])
        XCTAssertEqual(state.selection.groups.first?.collapsible, true)
        state.collapsedQuotaChannels.insert("GPT")
        refresh([current, cached])
        XCTAssertEqual(state.collapsedQuotaChannels, ["GPT"])
        refresh([current, current])
        XCTAssertTrue(state.collapsedQuotaChannels.isEmpty)
        XCTAssertEqual(state.selection.groups.first?.collapsible, false)
        XCTAssertEqual(state.selection.groups.first?.plans.count, 1)
        XCTAssertEqual(state.selection.compactPlans.first?.windows.count, 2)
        XCTAssertNil(state.selection.compactPlans.first?.maskedName)
        XCTAssertEqual(state.selection.plans[0].displayTitle(IslandStrings()), "ChatGPT Pro 200")
        var expired = cached
        expired["windows"] = [["minutes":300, "remaining":0, "reset":stamp-1]]
        refresh([current, expired])
        XCTAssertEqual(state.selection.plans[0].displayTitle(IslandStrings()), "ChatGPT Pro 200")
        XCTAssertNil(state.selection.compactPlans[0].accountNumber)
        refresh([current, cached])
        XCTAssertTrue(state.collapsedQuotaChannels.isEmpty)
        XCTAssertEqual(state.selection.plans[0].maskedName, "abc***")
    }

    func testUsageAccountNamesMatchTheQuotaCards() {
        let strings = IslandStrings.shared
        let title = "ChatGPT Pro 200"
        XCTAssertEqual(strings.usagePlanTitle(title), title)
        XCTAssertEqual(strings.usagePlanTitle(title + "（12号）"), strings.accountTitle(title, number: 12))
        XCTAssertNotEqual(strings.usagePlanTitle(title + "（未归属）"), title)
        let localized = IslandStrings()
        XCTAssertEqual(localized.usagePlanTitle("MiniMax Build（推定）"), "MiniMax Build (inferred)")
        XCTAssertEqual(localized.usagePlanTitle("MiniMax Build（2号）（推定）"), "MiniMax Build (#2) (inferred)")
        localized.apply(lang: "zh")
        XCTAssertEqual(localized.usagePlanTitle("MiniMax Build（推定）"), "MiniMax Build（推定）")
    }

    func testClaudeWindowsFollowTheNumberedLogin() {
        let stamp = Int(now.timeIntervalSince1970)
        let accounts: [[String: Any]] = [1, 2].map { number in
            ["id": "claude", "number": number, "current": number == 2, "checked": stamp,
             "plan": "Claude Pro", "windows": [["minutes": 300, "remaining": 10 * number]]]
        }
        let device = DeviceQuota(["checked": stamp, "accounts": accounts], now: now)
        let plans = QuotaSelection(quota: device, apps: OpenAgents(), activity: IslandActivity([:]), balances: []).compactPlans
        XCTAssertEqual(plans.map(\.id), ["subscription/claude/2", "subscription/claude/1"])
        XCTAssertEqual(plans.map { $0.windows.map(\.remaining) }, [[20], [10]])
        XCTAssertEqual(plans.map(\.cached), [false, true])
    }

    func testNumberedSubscriptionsIsolateQuotasAndCallsAcrossAccountSwitches() {
        let stamp = Int(now.timeIntervalSince1970)
        func account(_ number: Int, _ remaining: Int, _ current: Bool, reset: Int = 300) -> [String: Any] {
            ["id":"codex", "number":number, "multiple":true, "current":current, "plan":"ChatGPT Pro 200",
             "checked":stamp, "windows":[["minutes":300, "remaining":remaining, "reset":stamp + reset]]]
        }
        let first = account(1, 7, false)
        let expired = account(3, 50, false, reset: -1)
        let activity = IslandActivity(["localCalls":["codex"], "planActivity":[1, 2].map {
            ["agent":"codex", "source":"subscription/codex/\($0)", "tokens":10 * $0, "calls":1, "seconds":60] as [String: Any]
        }])
        func select(_ accounts: [[String: Any]]) -> QuotaSelection {
            let device = DeviceQuota(["checked":stamp, "windows":[quota], "plan":"ChatGPT Plus",
                                      "accounts":accounts], now: now)
            return QuotaSelection(quota:device, apps:OpenAgents(), activity:activity, balances:[])
        }
        let plans = select([first, account(2, 81, true), expired]).compactPlans
        XCTAssertEqual(plans.map(\.id), ["subscription/codex/2", "subscription/codex/1"])
        XCTAssertEqual(plans.map(\.accountNumber), [2, 1])
        XCTAssertEqual(plans.map { $0.windows.map(\.remaining) }, [[81], [7]])
        XCTAssertEqual(plans.map(\.cached), [false, true])
        XCTAssertEqual(plans.map { $0.callers.first?.usage?.tokens }, [20, nil])
        XCTAssertEqual(plans.map { $0.callers.map(\.id) }, [["codex"], []])
        let inactive = select([first])
        XCTAssertEqual(inactive.unmatched.map(\.id), ["codex"])
        XCTAssertEqual(inactive.plans.map(\.id), ["subscription/codex/1"])
        XCTAssertTrue(select([expired]).plans.isEmpty)
    }

    func testCurrentLoginSwitchKeepsKnownAccountWithoutWindowsAndRejectsAmbiguousActivity() {
        let state = IslandState()
        let stamp = Int(Date().timeIntervalSince1970)
        let previous: [String: Any] = ["id":"codex", "number":1, "checked":stamp,
            "plan":"ChatGPT Pro 200", "multiple":true, "windows":[quota]]
        func update(_ current: Int?) -> QuotaSelection {
            var a = previous, b = previous
            a["current"] = current == 1
            b["current"] = current == 2
            b["number"] = 2
            b["windows"] = []
            state.applyData(["localAllowed":true, "usageAllowed":true, "quotaAllowed":true, "localCalls":["codex"],
                "quota":["checked":stamp, "windows":[quota], "accounts":[a,b]],
                "planActivity":[["source":"subscription/codex", "agent":"codex", "tokens":500, "calls":2, "seconds":5]]])
            return state.selection
        }
        XCTAssertEqual(update(1).plans.map(\.id), ["subscription/codex/1"])
        XCTAssertNil(update(1).plans.first?.accountNumber)
        let switched = update(2)
        XCTAssertEqual(switched.plans.map(\.id), ["subscription/codex/1", "subscription/codex/2"])
        XCTAssertEqual(switched.plans.map(\.accountNumber), [1, 2])
        XCTAssertNil(switched.compactPlans[0].accountNumber)
        XCTAssertTrue(switched.plans[0].callers.isEmpty)
        XCTAssertNotNil(switched.plans[1].guide)
        XCTAssertTrue(switched.plans[1].windows.isEmpty)
        XCTAssertEqual(switched.plans[1].callers.first?.id, "codex")
        XCTAssertNil(switched.plans[1].callers.first?.usage)
        XCTAssertEqual(update(nil).unmatched.map(\.id), ["codex"])
        XCTAssertEqual(update(1).plans.first?.callers.first?.id, "codex")
    }

    func testAccountNumbersAreScopedToProviderAndNeverOwnApiCalls() {
        let stamp = Int(now.timeIntervalSince1970)
        let accounts: [[String: Any]] = [
            ["id":"codex", "number":1, "current":false, "checked":stamp, "windows":[quota]],
            ["id":"minimax", "number":1, "current":true, "checked":stamp, "windows":[quota], "plan":"M Plan · Build"]
        ]
        let api = ["id":"codex", "mode":"api", "name":"Codex", "provider":"OpenAI", "target":"local/codex/openai"]
        let device = DeviceQuota(["checked":stamp, "accounts":accounts], plans:[api], now:now)
        let selection = QuotaSelection(quota:device, apps:OpenAgents(),
            activity:IslandActivity(["localCalls":["codex","minimax"]]), balances:[])
        XCTAssertEqual(selection.plans.map(\.id), ["local/codex/openai", "subscription/codex/1", "subscription/minimax/1"])
        XCTAssertEqual(selection.plans.map { $0.callers.map(\.id) }, [["codex"], [], ["minimax"]])
        XCTAssertEqual(selection.plans.last?.title, "MiniMax Build")
        XCTAssertTrue(selection.plans.allSatisfy { $0.accountNumber == nil })
    }

    func testCompactIslandUsesOneSetupHintOnlyWhenNoReadingsExist() {
        var selection = IslandState().selection
        selection.plans = [QuotaPlan(id:"local/codex/openai", title:"OpenAI", apiTarget:"local/codex/openai"),
                           QuotaPlan(id:"subscription/claude", title:"Claude")]
        XCTAssertEqual(selection.compactPlans.map(\.title), ["OpenAI"])
        selection.plans[1].windows = [.init(minutes: 300, remaining: 0, reset: nil)]
        XCTAssertEqual(selection.compactPlans.map(\.title), ["Claude"])
    }

    func testCompactQuotaScrollOnlyMovesTheOverflow() {
        XCTAssertEqual(CompactQuotaScroll.distance(for: 152), 0)
        XCTAssertEqual(CompactQuotaScroll.distance(for: 428), 0)
        XCTAssertEqual(CompactQuotaScroll.distance(for: 429), 1)
        XCTAssertEqual(CompactQuotaScroll.distance(for: 710), 282)
    }

    func testCompactQuotaScrollRestsThreeMinutesEvenAfterReopening() {
        let playback = CompactQuotaScroll()
        let now = ContinuousClock.now
        let start = playback.start(after: now)
        XCTAssertEqual(start, now + .seconds(3))
        let duration = playback.begin(at: start, distance: 280)
        XCTAssertEqual(duration, 10)
        let finish = start + .seconds(duration) + .seconds(2)
        XCTAssertEqual(playback.start(after: finish), finish + .seconds(180))
        XCTAssertEqual(playback.start(after: finish + .seconds(10)), finish + .seconds(180))
        XCTAssertEqual(playback.start(after: finish + .seconds(200)), finish + .seconds(203))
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

    private let week: [String:Any] = ["daily":[12,10,30,40,20,68,20], "estimated":false]

    func testCreditProgressRequiresPositiveSevenDayUse() {
        for daily in [[0,0,0,0,0,0,0],[1,2],[1,2,3,4,5,6,-1],[1,2,3,4,5,6,true]] as [[Any]] {
            XCTAssertEqual(SubscriptionCredits(["balance":800,"week":["daily":daily,"estimated":false]],now:now)?.total, 0)
        }
        let unused: [String:Any] = ["checked":now.timeIntervalSince1970, "creditUsage":["balance":800,"used":100,"limit":200]]
        let selection = QuotaSelection(quota:DeviceQuota(unused, now:now), apps:OpenAgents(), activity:IslandActivity(), balances:[])
        XCTAssertEqual(selection.plans.first?.credits?.used, 100)
        let active = SubscriptionCredits(["balance":800,"week":week], now:now)
        XCTAssertEqual(active?.total,200)
        XCTAssertEqual(active?.fraction,0.2)
        XCTAssertEqual(SubscriptionCredits(["balance":0,"week":week], now:now)?.fraction,1)
        XCTAssertEqual(SubscriptionCredits(["limit":700,"used":500,"week":week], now:now)?.fraction,0.5)
        XCTAssertNil(SubscriptionCredits(["week":week],now:now)?.fraction)
    }

    func testHistoricalCreditsShowNoStaleBalanceOrShare() {
        let entry: [String:Any] = ["id":"codex","number":1,"checked":now.timeIntervalSince1970 - 90,
                                   "current":false,"cached":true,"windows":[quota],
                                   "creditUsage":["week":week,"balance":800,"used":45,"limit":100]]
        var data: [String:Any] = ["checked":now.timeIntervalSince1970,"accounts":[entry]]
        func select() -> [QuotaPlan] {
            QuotaSelection(quota:DeviceQuota(data, now:now), apps:OpenAgents(), activity:IslandActivity(), balances:[]).plans
        }
        XCTAssertEqual(select().first?.credits?.total,200)
        XCTAssertNil(select().first?.credits?.fraction)
        XCTAssertNil(select().first?.credits?.balance)
        data["accounts"] = [entry.merging(["windows":[]]) { _, v in v }]
        XCTAssertTrue(select().isEmpty)
        data["accounts"] = [entry.merging(["windows":[], "plan":"ChatGPT Pro 200"]) { _, v in v }]
        XCTAssertEqual(select().first?.credits?.total,200)
        data["signedOut"] = true
        XCTAssertNil(select().first?.credits)
    }

    func testCodexCreditsStayWithFreshAccountAndOutsideWindows() {
        let checked = now.timeIntervalSince1970
        let windows = [quota, ["minutes":10080, "remaining":22]]
        var frame: [String: Any] = ["checked":checked, "windows":windows, "creditUsage":["week":week,"used":99.0]]
        func credits() -> [Double] {
            let selection = QuotaSelection(quota: DeviceQuota(frame, now:now), apps:OpenAgents(), activity:IslandActivity(), balances:[])
            return selection.plans.compactMap { $0.credits?.used }
        }
        XCTAssertEqual(credits(), [99])
        let current: [String: Any] = ["id":"codex", "number":1, "current":true, "checked":checked,
                                      "windows":windows, "creditUsage":["week":week,"used":123.5, "resetsAt":checked + 60]]
        let other = current.merging(["number":2, "current":false]) { _, value in value }
        let mmx = current.merging(["id":"mmx"]) { _, value in value }
        frame["accounts"] = [current, other, mmx]
        XCTAssertEqual(credits(), [123.5])
        let invalid: [[String: Any]] = [["cached":true], ["checked":checked - 241], ["creditUsage":NSNull()],
                                         ["creditUsage":["week":week,"used":1.0, "resetsAt":checked]], ["creditUsage":["week":week,"used":-5.0]]]
        for patch in invalid {
            frame["accounts"] = [current.merging(patch) { _, value in value }, other, mmx]
            XCTAssertEqual(credits(), [])
        }
    }

    func testCreditBalancesAndLimitsAreIndependentAndScopedToTheLiveSubscription() {
        let checked = now.timeIntervalSince1970
        let mini: [String: Any] = ["id":"minimax", "name":"MiniMax Code", "plan":"M Plan · Build",
                                    "creditUsage":["week":week,"balance":4.5,"used":8.0,"limit":15.0]]
        var frame: [String: Any] = ["checked":checked, "creditUsage":["week":week,"balance":0.0], "installed":[mini]]
        func selection() -> QuotaSelection {
            QuotaSelection(quota:DeviceQuota(frame, now:now), apps:OpenAgents(), activity:IslandActivity(), balances:[])
        }
        XCTAssertEqual(selection().compactPlans.compactMap { $0.credits?.balance }, [0,4.5])
        XCTAssertTrue(selection().plans.allSatisfy { $0.guide == nil && $0.windows.isEmpty })
        XCTAssertEqual(selection().plans.compactMap { $0.credits?.used }, [8])
        XCTAssertEqual(selection().plans.compactMap { $0.credits?.limit }, [15])
        let current: [String: Any] = ["id":"minimax","number":2,"current":true,"checked":checked,
                                       "creditUsage":["week":week,"balance":12.0,"used":0.0,"limit":5.0]]
        let other = current.merging(["current":false, "number":1,"creditUsage":["week":week,"balance":99.0]]) { _, v in v }
        frame["accounts"] = [other, current]
        XCTAssertEqual(selection().plans.compactMap { $0.credits?.balance }, [0,12])
        XCTAssertEqual(selection().plans.compactMap { $0.credits?.used }, [0])
        for age in [0, 241] {
            let partial: [String: Any] = ["cached":true,"checked":checked - 600,
                                          "creditUsage":["week":week,"balance":800.0,"checkedAt":checked - Double(age)]]
            frame["accounts"] = [other, current.merging(partial) { _, v in v }]
            XCTAssertEqual(selection().plans.compactMap { $0.credits?.balance }, age == 0 ? [0,800] : [0])
        }
        let patches: [[String:Any]] = [["cached":true],["checked":checked - 241],["creditUsage":["week":week,"balance":-3,"used":true,"limit":Double.infinity]]]
        for patch in patches {
            frame["accounts"] = [other, current.merging(patch) { _, v in v }]
            XCTAssertEqual(selection().plans.compactMap { $0.credits?.balance }, [0])
            XCTAssertTrue(selection().plans.compactMap { $0.credits?.used }.isEmpty)
        }
        frame["accounts"] = [current.merging(["creditUsage":["week":week,"resetsAt":checked,"limit":4.0,"used":2.0,"balance":12.0]]) { _, v in v }]
        XCTAssertEqual(selection().plans.compactMap { $0.credits?.balance }, [0,12])
        XCTAssertTrue(selection().plans.compactMap { $0.credits?.limit }.isEmpty)
    }

    func testMiniMaxGrantUsageRequiresLiveWalletAndUnexpiredGrants() {
        let stamp = now.timeIntervalSince1970
        func read(_ patch: [String: Any], id: String = "minimax", age: Double = 0) -> SubscriptionCredits? {
            let reading: [String: Any] = ["balance":800, "activeGrantUsed":0, "grantExpiresAt":stamp+60, "used":7]
            return SubscriptionQuota(["id":id, "checked":stamp-age,
                                      "creditUsage":reading.merging(patch) { _, value in value }],
                                     now:now, readCredits:true).credits
        }
        XCTAssertEqual(read([:])?.activeGrantUsed, 0)
        XCTAssertEqual(read(["activeGrantUsed":2.25])?.activeGrantUsed, 2.25)
        XCTAssertEqual(read([:])?.used, 7)
        XCTAssertEqual(read([:])?.total, 0)
        XCTAssertNil(read([:])?.fraction)
        XCTAssertNil(read([:], id:"codex")?.activeGrantUsed)
        XCTAssertNil(read([:], age:241)?.activeGrantUsed)
        for patch: [String:Any] in [["balance":NSNull()], ["activeGrantUsed":-1], ["activeGrantUsed":true],
                                    ["grantExpiresAt":stamp], ["grantExpiresAt":stamp+0.5], ["grantExpiresAt":NSNull()]] {
            XCTAssertNil(read(patch)?.activeGrantUsed)
            XCTAssertEqual(read(patch)?.used, 7)
        }
    }

    func testBalanceSurvivesMissingOrEstimatedWeek() {
        let stale: [String:Any] = ["daily":[0,0,0,0,0,0,800], "estimated":true]
        for data in [["balance":800], ["balance":800, "week":stale, "balanceChange":-800]] as [[String:Any]] {
            let reading = SubscriptionCredits(data, now:now)
            XCTAssertEqual(reading?.balance, 800)
            XCTAssertEqual(reading?.total, 0)
            XCTAssertNil(reading?.fraction)
            XCTAssertNil(reading?.used)
        }
        XCTAssertNil(SubscriptionCredits(["week":stale], now:now))
    }

    func testCreditsWithoutBalancesStayOutOfCompactQuotas() {
        let state = IslandState()
        let codex: [String:Any] = ["checked":Date().timeIntervalSince1970, "creditUsage":["week":week,"used":35.0]]
        state.applyData(["quotaAllowed":true, "quota":codex, "balances":[["name":"Relay", "unit":"USD", "usedCredits":4.0]]])
        XCTAssertEqual(state.selection.plans.count, 2)
        XCTAssertTrue(state.selection.compactPlans.isEmpty)
        XCTAssertEqual(state.balances.first?.usedCredits, 4)
        XCTAssertNil(state.balances.first?.remaining)
        XCTAssertTrue(state.selection.plans.allSatisfy { $0.guide == nil })
    }

    func testExplicitCreditsAreSeparateFromMoneyAndRequireQuotaConsent() {
        let state = IslandState()
        var row: [String: Any] = ["name":"Relay", "unit":"USD", "remaining":0.25, "limit":1.0, "usedCredits":123.0]
        state.applyData(["balances":[row]])
        XCTAssertTrue(state.balances.isEmpty)
        state.applyData(["quotaAllowed":true, "balances":[row]])
        XCTAssertEqual(state.selection.plans.first?.balance?.usedCredits, 123)
        XCTAssertEqual(state.balances.first?.remaining, 0.25)
        XCTAssertEqual(state.balances.first?.unit, "USD")
        state.applyData(["quotaAllowed":false])
        XCTAssertTrue(state.selection.plans.isEmpty)
        row["usedCredits"] = 0.0
        XCTAssertEqual(IslandBalance(row)?.usedCredits, 0)
        for invalid in [-1.0, Double.nan, Double.infinity] {
            row["usedCredits"] = invalid
            XCTAssertNil(IslandBalance(row)?.usedCredits)
        }
        row["usedCredits"] = nil
        row["unit"] = "credits"
        XCTAssertNil(IslandBalance(row)?.usedCredits)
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
        XCTAssertTrue(state.selection.plans.isEmpty)
        XCTAssertTrue(state.balances.isEmpty)
        XCTAssertEqual(state.usage.checked, 0)
        frame["localAllowed"] = true
        frame["quotaAllowed"] = true
        frame["usageAllowed"] = true
        state.applyData(frame)
        XCTAssertEqual(state.selection.plans.first?.callers.map(\.name), ["Codex"])
        XCTAssertEqual(state.balances.count, 1)
        XCTAssertEqual(state.usage.checked, now)
        state.apps = OpenAgents(foreground: "codex", running: ["codex"])
        frame["localAllowed"] = false
        state.applyData(frame)
        XCTAssertEqual(state.apps, OpenAgents())
        XCTAssertTrue(state.activity.local.isEmpty)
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
        state.applyData(["localAllowed":true, "quotaAllowed":true, "activeAgentIds": []])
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
        state.applyData(["localAllowed":true, "quotaAllowed":true, "localCalls":[], "recentLocalIds":["cursor","cursor"]])
        XCTAssertTrue(state.selection.plans.allSatisfy { $0.callers.isEmpty })
        XCTAssertTrue(state.selection.unmatched.isEmpty)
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
        state.applyData(["quotaAllowed":true, "quota":["checked":Date().timeIntervalSince1970, "installed":[]],
            "agentPlans":[source(8, "cursor"), source(8, "claude")]])
        XCTAssertEqual(state.selection.groups.first?.collapsible, false)
        state.applyData(["localAllowed":true, "quotaAllowed":true, "quota":["checked":Date().timeIntervalSince1970, "installed":[]],
            "agentPlans":[source(8, "cursor"), source(8, "claude"), source(9, "cursor")],
            "localCalls":["cursor"], "recentLocalIds":["cursor","claude"]])
        XCTAssertEqual(state.selection.plans.map(\.title), ["Shared · Pro", "Shared · Pro"])
        XCTAssertEqual(state.selection.groups.first?.collapsible, true)
        XCTAssertTrue(state.selection.plans.allSatisfy { $0.callers.isEmpty })
        XCTAssertEqual(state.selection.unmatched.map(\.name), ["Cursor"])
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
