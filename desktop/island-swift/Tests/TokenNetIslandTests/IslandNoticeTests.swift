import XCTest
@testable import TokenNetIsland

final class IslandNoticeTests: XCTestCase {
    func testNoticeDoesNotExpandOrChangeSelectionAndExpiresAfterReplacement() throws {
        let state = IslandState()
        state.tab = .usage
        let payload = ["title": "额度提醒", "body": "ChatGPT Pro 周额度剩余 10%"]
        state.presentNotice(payload, visible: true)
        let first = try XCTUnwrap(state.notice)
        state.presentNotice(payload, visible: true)
        state.dismissNotice(first)
        let second = try XCTUnwrap(state.notice)
        XCTAssertEqual(second.body, payload["body"])
        XCTAssertFalse(state.expanded)
        XCTAssertEqual(state.tab, .usage)
        state.dismissNotice(second)
        XCTAssertNil(state.notice)
    }

    func testHiddenOrEmptyNoticeIsIgnored() {
        let state = IslandState()
        state.presentNotice(["title": "Test", "body": "Hello"], visible: false)
        XCTAssertNil(state.notice)
        state.presentNotice(["title": " ", "body": "Hello"], visible: true)
        XCTAssertNil(state.notice)
        state.presentNotice(["title": "Test"], visible: true)
        XCTAssertNil(state.notice)
    }
}
