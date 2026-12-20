import XCTest
@testable import TokenNetIsland

final class IslandUsageTests: XCTestCase {
    func testUsageTabKeepsSixMonthsOfHistoryAcrossRanges() {
        XCTAssertEqual(IslandTab.allCases, [.quota, .usage])
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let time = Int(now.timeIntervalSince1970)
        let usage = IslandUsage(["checked": time, "buckets": [[time - 60 * 86400, 500, 3], [time, 10, 1]]], now: now)
        for range in UsageRange.allCases {
            XCTAssertEqual(usage.series(range).reduce(0) { $0 + $1.tokens }, 10)
            XCTAssertEqual(usage.months.count, 6)
            XCTAssertEqual(usage.levels.filter { $0 > 0 }.count, 2)
        }
    }

    func testLocalMidnightAndPeriods() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Kathmandu")!
        let midnight = calendar.date(from: DateComponents(year: 2026, month: 1, day: 2))!
        let time = Int(midnight.timeIntervalSince1970)
        let buckets = [[time-900, 80, 1], [time, 20, 2], [time+900, 10, 1], [time+3600, 50, 3],
                       [time-7*86400, 40, 1], [time-200*86400, 500, 1], [time+86400, 90, 1]]
        let usage = IslandUsage(["buckets": buckets], now: midnight.addingTimeInterval(4000), calendar: calendar)
        XCTAssertEqual(usage.series(.today).count, 24)
        XCTAssertEqual(usage.hours[0].tokens, 30)
        XCTAssertEqual(usage.hours[1].calls, 3)
        XCTAssertEqual(usage.days.last?.tokens, 80)
        XCTAssertEqual(usage.series(.week).reduce(0) { $0 + $1.calls }, 7)
        XCTAssertEqual(usage.series(.month).reduce(0) { $0 + $1.tokens }, 200)
        XCTAssertEqual(usage.leadingDays, 4) // 1 Aug 2025 was Friday.
        XCTAssertEqual(usage.months.count, 6)
        XCTAssertEqual(usage.levels.suffix(2), [4, 4])
        XCTAssertEqual(usage.levels.first, 0)
    }

    func testRepeatedHourIsAddedOncePerBucket() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "America/Los_Angeles")!
        let time = Int(ISO8601DateFormatter().date(from: "2026-11-01T08:00:00Z")!.timeIntervalSince1970)
        let usage = IslandUsage(["buckets": [[time, 10, 1], [time+3600, 20, 1]]],
                                now: Date(timeIntervalSince1970: Double(time + 7200)), calendar: calendar)
        XCTAssertEqual(usage.hours[1].tokens, 30)
        XCTAssertEqual(usage.days.last?.calls, 2)
    }

    func testSnapshotRetainsUsageAcrossStatusFramesAndDoesNotChangeTab() throws {
        let now = Int(Date().timeIntervalSince1970)
        let state = IslandState()
        state.tab = .usage
        state.range = .week
        let raw: [String: Any] = ["cmd": "update_data", "quotaAllowed": true, "usageAllowed": true, "usage": ["checked": now, "buckets": [[now, 500, 2]]],
                                   "balances": [["name": "Test", "unit": "USD", "remaining": 0, "limit": 10]]]
        let json = try JSONSerialization.data(withJSONObject: raw)
        state.applyData(try JSONSerialization.jsonObject(with: json) as! [String: Any])
        XCTAssertEqual(state.balances.first?.remaining, 0)
        state.applyData(["system": ["cpuPct": 30]])
        XCTAssertEqual(state.usage.days.last?.tokens, 500)
        XCTAssertEqual(state.tab, .usage)
        XCTAssertEqual(state.range, .week)
        XCTAssertEqual(state.sysInfo.cpuPct, 30)
        XCTAssertTrue(SubscriptionQuota(["checked": Double(now-241), "windows": [["minutes":300, "remaining": 88]]]).windows.isEmpty)
        XCTAssertNil(IslandBalance(["name":"No data"]))
    }

    func testLocalToolsDoNotRequireCodexOrGateway() {
        let now = Date(timeIntervalSince1970: 1_800_000_000)
        let devices = DeviceQuota(["checked": now.timeIntervalSince1970, "installed": [
            ["id": "minimax", "name": "MiniMax Code"],
            ["id": "workbuddy", "name": "WorkBuddy"],
            ["id": "minimax", "name": "MiniMax Code"],
            ["id": "codebuddy", "name": "CodeBuddy"],
            ["id": "mmx", "name": "MiniMax Token Plan · mmx", "windows": [["minutes": 300, "remaining": 0]]]
        ]], now: now)
        XCTAssertEqual(devices.tools.map(\.id), ["minimax", "workbuddy", "codebuddy", "mmx"])
        XCTAssertEqual(devices.tools.filter { !$0.plan.windows.isEmpty }.map(\.id), ["mmx"])
        XCTAssertEqual(devices.tools.last?.plan.windows.first?.remaining, 0)
    }

    func testModelTotalsAndHoverShareOneOrderAcrossLocalHours() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(identifier: "Asia/Kathmandu")!
        let day = calendar.date(from: DateComponents(year: 2026, month: 2, day: 1))!
        let t = Int(day.timeIntervalSince1970)
        let route = "minimax/DeepSeek-Flash"
        let models = [
            route: [[t-900, 600, 1], [t, 30, 2], [t+900, 10, 1], [t+3600, 1, 1]],
            "DeepSeek-Flash": [[t, 20, 1], [t+3600, 100, 2]],
            "": [[t, 2, 1]],
            "future": [[t+7200, 999, 1]]
        ]
        let raw: [String: Any] = ["models": models, "buckets": [
            [t-900, 600, 1], [t, 52, 4], [t+900, 10, 1], [t+3600, 101, 3]
        ]]
        let data = try JSONSerialization.jsonObject(with: JSONSerialization.data(withJSONObject: raw))
        let usage = IslandUsage(data as! [String: Any], now: day.addingTimeInterval(4200), calendar: calendar)
        let today = UsageTrendData(usage.series(.today))
        XCTAssertEqual(today.total.tokens, 163)
        XCTAssertEqual(today.total.calls, 8)
        XCTAssertEqual(today.order, ["DeepSeek-Flash", route, ""])
        XCTAssertEqual(today.total[.model][route]?.tokens, 41)
        XCTAssertEqual(today.points[0][.model][route]?.calls, 3)
        XCTAssertEqual(today.points[0][.model][route]?.tokens, 40)
        XCTAssertEqual(today.points[1][.model][route]?.tokens, 1)
        XCTAssertEqual(today.points[0][.model][""]?.tokens, 2)
        XCTAssertTrue(today.points[2][.model].isEmpty)
        for period in [UsageRange.week, .month] {
            let series = UsageTrendData(usage.series(period))
            XCTAssertEqual(series.order.first, route)
            XCTAssertEqual(series.total.tokens, 763)
            XCTAssertEqual(series.total[.model][route]?.tokens, 641)
            XCTAssertEqual(series.total[.model].values.map(\.tokens).reduce(0, +), series.total.tokens)
            XCTAssertEqual(series.total[.model].values.map(\.calls).reduce(0, +), series.total.calls)
        }
    }

    func testLegacyAndInvalidModelDetailsNeverChangeTotals() {
        let t = 1_800_000_000
        let now = Date(timeIntervalSince1970: Double(t))
        let usage = IslandUsage(["buckets": [[t, 45, 3]], "models": ["invalid": [[t,-3,1],[t,4]]]], now: now)
        let series = UsageTrendData(usage.hours)
        XCTAssertTrue(series.order.isEmpty)
        XCTAssertEqual(series.total.tokens, 45)
        XCTAssertEqual(series.total.calls, 3)
        XCTAssertEqual(usage.days.last?.tokens, 45)
    }
}
