import Foundation

enum IslandTab: CaseIterable {
    case quota, usage
}

enum UsageRange: Int, CaseIterable {
    case today = 1, week = 7, month = 30
}

enum UsageDimension: String, CaseIterable {
    case model = "models", plan = "plans", agent = "agents", task = "tasks"
}

struct UsageCount {
    var tokens = 0
    var calls = 0
}

struct UsagePoint {
    let date: Date
    var tokens = 0
    var calls = 0
    private var breakdown: [UsageDimension: [String: UsageCount]] = [:]

    init(date: Date) { self.date = date }

    subscript(_ dimension: UsageDimension) -> [String: UsageCount] {
        breakdown[dimension] ?? [:]
    }

    // All breakdowns split the same requests. Only aggregate rows affect the chart total.
    mutating func add(tokens: Int, calls: Int, group: (UsageDimension, String)? = nil) {
        if let (dimension, id) = group {
            breakdown[dimension, default: [:]][id, default: UsageCount()].tokens += tokens
            breakdown[dimension, default: [:]][id, default: UsageCount()].calls += calls
        } else {
            self.tokens += tokens
            self.calls += calls
        }
    }
}

struct UsageTrendData {
    let points: [UsagePoint]
    let total: UsagePoint
    let order: [String]

    let dimension: UsageDimension

    init(_ points: [UsagePoint], dimension: UsageDimension = .model) {
        self.dimension = dimension
        self.points = points
        var sum = UsagePoint(date: points[0].date)
        for point in points {
            sum.add(tokens: point.tokens, calls: point.calls)
            for (id, count) in point[dimension] {
                sum.add(tokens: count.tokens, calls: count.calls, group: (dimension, id))
            }
        }
        total = sum
        // Match the dashboard: each group keeps one color for the entire range.
        order = sum[dimension].sorted { a, b in
            if a.value.tokens != b.value.tokens { return a.value.tokens > b.value.tokens }
            return a.key.localizedCompare(b.key) == .orderedAscending
        }.map(\.key)
    }
}

// A quarter-hour UTC bucket falls entirely within one local hour, including
// half- and quarter-hour offsets. Group by the user's calendar, not by UTC day.
struct IslandUsage {
    let checked: Int
    let failed: Bool
    let scanning: Bool
    let partial: Bool
    let hours: [UsagePoint]
    let days: [UsagePoint]
    let leadingDays: Int
    let levels: [Int]
    let months: [(column: Int, date: Date)]

    init(_ data: [String: Any] = [:], now: Date = Date(), calendar: Calendar = Calendar(identifier: .gregorian)) {
        checked = data["checked"] as? Int ?? 0
        scanning = data["scanning"] as? Bool ?? false
        failed = data["failed"] as? Bool ?? false
        partial = data["partial"] as? Bool ?? false

        let today = calendar.startOfDay(for: now)
        let thisMonth = calendar.dateInterval(of: .month, for: today)!.start
        let first = calendar.date(byAdding: .month, value: -5, to: thisMonth)!
        let offset = (calendar.component(.weekday, from: first) + 5) % 7
        leadingDays = offset
        var dates: [UsagePoint] = []
        var labels: [(column: Int, date: Date)] = []
        var indexes: [Date: Int] = [:]
        var date = first
        while date <= today {
            if calendar.component(.day, from: date) == 1 {
                labels.append(((dates.count + offset) / 7, date))
            }
            indexes[date] = dates.count
            dates.append(UsagePoint(date: date))
            date = calendar.date(byAdding: .day, value: 1, to: date)!
        }
        months = labels
        var hourly = Array(repeating: UsagePoint(date: today), count: 24)
        func collect(_ buckets: [[Int]], group: (UsageDimension, String)? = nil) {
            for row in buckets where row.count == 3 && row[0] > 0 && row[1] >= 0 && row[2] > 0 {
                let stamp = Date(timeIntervalSince1970: TimeInterval(row[0]))
                guard stamp >= first, stamp <= now else { continue }
                let day = calendar.startOfDay(for: stamp)
                guard let i = indexes[day] else { continue }
                dates[i].add(tokens: row[1], calls: row[2], group: group)
                if day == today {
                    hourly[calendar.component(.hour, from: stamp)].add(tokens: row[1], calls: row[2], group: group)
                }
            }
        }
        collect(data["buckets"] as? [[Int]] ?? [])
        for dimension in UsageDimension.allCases {
            for (id, rows) in data[dimension.rawValue] as? [String: [[Int]]] ?? [:] {
                collect(rows, group: (dimension, id))
            }
        }
        hours = hourly
        days = dates
        // Same square-root scale and Monday-first layout as the desktop calendar.
        let peak = Double(max(1, dates.map(\.tokens).max() ?? 0))
        levels = dates.map { Int(ceil(4 * sqrt(Double($0.tokens) / peak))) }
    }

    var weeks: Int { (leadingDays + days.count + 6) / 7 }

    func series(_ range: UsageRange) -> [UsagePoint] {
        range == .today ? hours : Array(days.suffix(range.rawValue))
    }
}

struct IslandBalance {
    let checked: Date?
    let name: String
    let unit: String
    let remaining: Double?
    let limit: Double?
    let usedCredits: Double?

    init?(_ item: [String: Any]) {
        guard let name = item["name"] as? String, !name.isEmpty else { return nil }
        self.name = name
        remaining = (item["remaining"] as? Double).flatMap { $0.isFinite ? $0 : nil }
        checked = (item["checked"] as? NSNumber).map { Date(timeIntervalSince1970: $0.doubleValue) }
        unit = item["unit"] as? String ?? ""
        usedCredits = (item["usedCredits"] as? Double).flatMap { $0.isFinite && $0 >= 0 ? $0 : nil }
        guard remaining != nil || usedCredits != nil else { return nil }
        limit = (item["limit"] as? Double).flatMap { $0 > 0 && $0.isFinite ? $0 : nil }
    }
}
