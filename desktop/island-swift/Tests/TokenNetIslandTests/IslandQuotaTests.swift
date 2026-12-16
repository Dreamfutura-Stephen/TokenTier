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

    func testPlanLabelsStayWithTheirOwnWindows() throws {
        let data: [String: Any] = ["checked": now.timeIntervalSince1970,
            "plan": "ChatGPT Pro", "windows": [["minutes": 10080, "remaining": 25]],
            "installed": [["id": "codex", "name": "Codex"],
                          ["id": "minimax", "name": "MiniMax Code", "plan": "M Plan · Build", "windows": [quota]],
                          ["id": "workbuddy", "name": "WorkBuddy"]]]
        let device = DeviceQuota(data, now: now)
        XCTAssertEqual(device.tools.map(\.plan.title), ["Codex CLI · ChatGPT Pro", "MiniMax Code · M Plan · Build", "WorkBuddy"])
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
        XCTAssertEqual(stale.tools.map(\.plan.title), ["Codex CLI · ChatGPT Free", "MiniMax Code"])
        XCTAssertEqual(stale.tools.last?.plan.issue, "login")
        XCTAssertTrue(stale.tools.allSatisfy { $0.plan.windows.isEmpty })
    }

    func testCodexPreviewDoesNotFinishTheMiniMaxCheck() {
        let quota = DeviceQuota(["checked": 0, "codexChecked": now.timeIntervalSince1970,
            "plan": "ChatGPT Pro", "windows": [self.quota],
            "installed": [["id": "minimax", "name": "MiniMax Code"]]], now: now)
        XCTAssertTrue(quota.loading)
        XCTAssertEqual(quota.tools.map(\.plan.title), ["Codex CLI · ChatGPT Pro", "MiniMax Code"])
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
        let current = try XCTUnwrap(state.selection.primary)
        XCTAssertEqual(current.plan.windows.map(\.remaining), [0, 98])
        XCTAssertEqual(state.selection.plans.first?.plan.windows.first?.remaining, 59)
        XCTAssertTrue(state.usage.days.allSatisfy { $0.models.isEmpty })
    }

    func testForegroundThenRecentThenRunning() {
        let state = IslandState()
        state.quota = sample
        state.apps = OpenAgents(foreground: "workbuddy", running: ["minimax", "workbuddy"])
        state.applyData(["activeAgentIds": ["mmx", "codex"]])
        XCTAssertEqual(state.selection.primary?.id, "workbuddy")
        XCTAssertEqual(state.selection.primary?.plan.windows.first?.remaining, 0)
        XCTAssertEqual(state.selection.plans.map(\.id), ["mmx", "codex"])
        XCTAssertEqual(state.selection.others.map(\.id), ["claude"])
        state.apps = OpenAgents(running: ["minimax"])
        XCTAssertEqual(state.selection.primary?.id, "mmx")
        state.applyData(["activeAgentIds": []])
        XCTAssertEqual(state.selection.primary?.id, "minimax")
        XCTAssertTrue(state.selection.primary!.plan.windows.isEmpty)
        XCTAssertEqual(state.selection.plans.map(\.id), ["codex", "workbuddy", "mmx"])
        state.apps = OpenAgents()
        XCTAssertEqual(state.selection.primary?.id, "codex")
        XCTAssertEqual(state.selection.others.map(\.id), ["minimax", "claude"])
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
        XCTAssertTrue(state.selection.primary!.plan.windows.isEmpty)
        XCTAssertEqual(state.selection.others.map(\.id), ["claude"])
        XCTAssertEqual(state.selection.plans.map(\.id), ["codex"])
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
        state.applyData(["activeAgentIds": ["codex"], "quota": ["checked": 1800000000, "installed": []]])
        XCTAssertEqual(state.selection.primary?.name, "WorkBuddy")
        XCTAssertEqual(state.selection.guides.map(\.id), ["codex"])
        XCTAssertEqual(state.tab, .usage)
        XCTAssertFalse(IslandStrings.shared.quotaGuide("workbuddy").isEmpty)
        XCTAssertTrue(IslandStrings.shared.quotaGuide("mmx").contains("mmx quota show"))
        XCTAssertTrue(IslandStrings.shared.quotaGuide("codex").contains("/status"))
    }

    func testActiveGatewayQuotaAndOldSnapshots() {
        let state = IslandState()
        state.quota = sample
        let route: [String: Any] = ["name": "Test", "agentType": "claudecode_desktop",
            "status": "Running", "weeklyUsed": 33, "weeklyLimit": 100,
            "weeklyResetAt": ISO8601DateFormatter().string(from: Date().addingTimeInterval(3600))]
        state.applyData(["agents": [route], "activeAgentIds": ["claude"]])
        XCTAssertEqual(state.selection.primaryGateway?.pillRemainingPct, 67)
        XCTAssertFalse(state.selection.others.contains { $0.id == "claude" })
        state.applyData(["activeAgentIds": []])
        XCTAssertNil(state.selection.primaryGateway)
        XCTAssertEqual(state.selection.primary?.id, "codex")
        XCTAssertEqual(DeviceQuota(["checked": now.timeIntervalSince1970, "windows": [quota]], now: now).tools.first?.id, "codex")
    }
}
