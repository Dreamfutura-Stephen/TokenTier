import XCTest
@testable import TokenNetIsland

final class PlanActivityTests: XCTestCase {
    func testPlanUsageKeepsProTiersSeparateInTheSameHour() {
        let t = 1_800_000_000
        let usage = IslandUsage([
            "buckets": [[t, 60, 3]],
            "plans": ["ChatGPT Pro 100": [[t, 10, 1]], "ChatGPT Pro 200": [[t, 20, 1]],
                      "ChatGPT Pro 500": [[t, 30, 1]]]
        ], now: Date(timeIntervalSince1970: Double(t)))
        let plans = UsageTrendData(usage.series(.today), dimension: .plan)
        XCTAssertEqual(plans.order, ["ChatGPT Pro 500", "ChatGPT Pro 200", "ChatGPT Pro 100"])
        XCTAssertEqual(plans.order.compactMap { plans.total[.plan][$0]?.tokens }, [30, 20, 10])
    }

    func testDimensionSwitchPreservesAllRangeTotals() {
        let t = 1_800_000_000
        let data: [String: Any] = [
            "buckets": [[t, 200, 4], [t - 86400, 10, 1]],
            "models": ["alpha": [[t, 200, 4], [t - 86400, 10, 1]]],
            "plans": ["Plan A": [[t, 140, 3]], "": [[t, 60, 1], [t - 86400, 10, 1]]],
            "agents": ["codex": [[t, 120, 2], [t - 86400, 10, 1]], "grokbuild": [[t, 80, 2]]],
            "tasks": ["codex:1800000000:1": [[t, 100, 1]], "codex:1800000000:2": [[t, 20, 1]],
                      "grokbuild:1800000000:1": [[t, 80, 2]], "": [[t - 86400, 10, 1]]]
        ]
        let usage = IslandUsage(data, now: Date(timeIntervalSince1970: Double(t)))
        for range in UsageRange.allCases {
            let points = usage.series(range)
            let models = UsageTrendData(points)
            let plans = UsageTrendData(points, dimension: .plan)
            let agents = UsageTrendData(points, dimension: .agent)
            XCTAssertEqual(models.order, ["alpha"])
            XCTAssertEqual(plans.order, ["Plan A", ""])
            XCTAssertEqual(agents.order, ["codex", "grokbuild"])
            XCTAssertEqual(agents.total[.agent]["codex"]?.tokens, range == .today ? 120 : 130)
            XCTAssertEqual(plans.total[.plan][""]?.calls, range == .today ? 1 : 2)
            XCTAssertEqual(agents.points.first { $0.tokens == 200 }?[.agent]["grokbuild"]?.tokens, 80)
            let tasks = UsageTrendData(points, dimension: .task)
            XCTAssertEqual(tasks.order.count, range == .today ? 3 : 4)
            XCTAssertEqual(tasks.total[.task]["codex:1800000000:1"]?.tokens, 100)
            XCTAssertEqual(tasks.points.first { $0.tokens == 200 }?[.task]["codex:1800000000:2"]?.calls, 1)
            XCTAssertEqual(tasks.total[.task][""]?.tokens, range == .today ? nil : 10)
            for series in [plans, agents, models, tasks] {
                XCTAssertEqual(series.total.tokens, range == .today ? 200 : 210)
                XCTAssertEqual(series.total.calls, range == .today ? 4 : 5)
            }
        }
    }

    func testLiveActivityMatchesSourceAndResetAndDisappearsWhenIdle() throws {
        let state = IslandState()
        let now = Int(Date().timeIntervalSince1970)
        let quota: [String: Any] = ["checked": now, "plan": "Pro", "windows": [
            ["minutes": 300, "remaining": 90, "reset": now+200],
            ["minutes": 10080, "remaining": 80, "reset": now+300]]]
        let row: [String: Any] = ["agent": "codex", "source": "subscription/codex",
            "recent": true, "seconds": 240, "tokens": 310, "calls": 3, "windows": [
                ["minutes":300, "reset":now+200, "tokens":100, "calls":1, "seconds":50, "percent":2.5],
                ["minutes":10080, "reset":now+300, "tokens":310, "calls":3, "seconds":240, "percent":5],
                ["minutes":10080, "reset":now+301, "tokens":310, "calls":3, "seconds":240, "percent":6]
            ]]
        var recent = row
        recent["agent"] = "grokbuild"
        var other = row
        other["source"] = "local/codex/openai"
        let frame: [String: Any] = [
            "usageAllowed": true, "localAllowed": true, "quotaAllowed": true, "quota": quota,
            "localCalls": ["codex"], "recentLocalIds": ["grokbuild", "codex"],
            "planActivity": [other, row, recent, row]]
        state.applyData(try JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject: frame)) as! [String: Any])
        let callers = try XCTUnwrap(state.selection.plans.first?.callers)
        XCTAssertEqual(callers.map(\.name), ["Codex"])
        XCTAssertEqual(callers[0].usage?.seconds, 240)
        XCTAssertEqual(callers[0].usage?.windows.map(\.percent), [2.5, 5])
        var idle = frame
        idle["localCalls"] = [String]()
        state.applyData(idle)
        XCTAssertEqual(state.selection.plans.first?.windows.map(\.remaining), [90, 80])
        XCTAssertTrue(state.selection.plans[0].callers.isEmpty)
        XCTAssertTrue(state.selection.unmatched.isEmpty)
        state.applyData(frame)
        XCTAssertEqual(state.selection.plans[0].callers.first?.usage?.tokens, 310)
        state.applyData(["localAllowed":false])
        XCTAssertTrue(state.selection.plans[0].callers.isEmpty)
        state.applyData(["localAllowed":true])
        XCTAssertTrue(state.selection.plans[0].callers.isEmpty)
        state.applyData(frame)
        state.applyData(["usageAllowed":false])
        XCTAssertTrue(state.selection.plans[0].callers.allSatisfy { $0.usage == nil })
    }

    func testQuotaFrameWithoutLiveCallsClearsPreviouslyDisplayedHistory() {
        let state = IslandState()
        let now = Int(Date().timeIntervalSince1970)
        let quota: [String:Any] = ["checked":now, "plan":"Pro", "windows":[
            ["minutes":10080, "remaining":87, "reset":now+3600]]]
        let row: [String:Any] = ["agent":"codex", "source":"subscription/codex",
                               "seconds":240, "tokens":310, "calls":3, "windows":[]]
        state.applyData(["localAllowed":true, "quotaAllowed":true, "usageAllowed":true,
                         "quota":quota, "localCalls":["codex"], "planActivity":[row]])
        XCTAssertEqual(state.selection.plans.first?.callers.first?.usage?.tokens, 310)
        state.applyData(["quota":quota])
        XCTAssertTrue(state.selection.plans[0].callers.isEmpty)
        XCTAssertEqual(state.selection.plans[0].windows.first?.remaining, 87)
    }

    func testPreviousCycleActivityDoesNotCarryOverAfterReset() {
        let state = IslandState()
        let now = Int(Date().timeIntervalSince1970)
        let limit = ["minutes": 300, "reset": now+500, "remaining": 99]
        let row: [String: Any] = [
            "agent": "codex", "source": "subscription/codex", "recent": false,
            "seconds": 120, "tokens": 200, "calls": 3, "windows": [
                ["minutes":300, "reset":now-100, "tokens":200, "calls":3, "seconds":120, "percent":80]
            ]]
        state.applyData(["usageAllowed":true, "localAllowed":true, "quotaAllowed":true,
                         "quota":["checked":now, "windows":[limit]], "localCalls":["codex"], "planActivity":[row]])
        XCTAssertEqual(state.selection.plans.count, 1)
        XCTAssertEqual(state.selection.plans[0].callers.map(\.id), ["codex"])
        XCTAssertNil(state.selection.plans[0].callers.first?.usage)
    }

    func testLocalAPIMatchesBySourceNotAgentName() {
        let state = IslandState()
        let api = ["id":"codex", "name":"Codex", "mode":"api", "provider":"OpenAI", "target":"local/codex/openai"]
        var row: [String: Any] = ["agent":"codex", "source":"subscription/codex", "recent":false,
                                  "seconds":120, "tokens":200, "calls":3, "windows":[]]
        state.applyData(["usageAllowed":true, "localAllowed":true, "quotaAllowed":true,
                         "quota":["checked":Date().timeIntervalSince1970, "installed":[]],
                         "agentPlans":[api], "localCalls":["codex"], "planActivity":[row]])
        XCTAssertEqual(state.selection.plans.count, 1)
        XCTAssertEqual(state.selection.plans[0].callers.map(\.id), ["codex"])
        XCTAssertNil(state.selection.plans[0].callers.first?.usage)
        row["source"] = api["target"]
        state.applyData(["planActivity":[row]])
        XCTAssertTrue(state.selection.plans[0].callers.isEmpty)
        state.applyData(["localCalls":["codex"], "planActivity":[row]])
        XCTAssertEqual(state.selection.plans[0].callers.first?.usage?.tokens, 200)
        state.applyData(["quotaAllowed":false])
        XCTAssertTrue(state.activity.records.isEmpty)
    }
}
