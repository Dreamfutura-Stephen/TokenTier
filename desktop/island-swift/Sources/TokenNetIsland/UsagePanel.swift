import SwiftUI

struct UsagePanel: View {
    let usage: IslandUsage
    @Binding var range: UsageRange
    @Binding var dimension: UsageDimension
    @ObservedObject private var L = IslandStrings.shared

    var body: some View {
        let noHistory = usage.days.allSatisfy { $0.calls == 0 }
        VStack(spacing: 6) {
            if usage.failed && noHistory {
                Text(L.usageError).frame(maxWidth: .infinity, minHeight: 86)
            } else if usage.checked == 0 || (usage.scanning && noHistory) {
                Text(L.loadingUsage).frame(maxWidth: .infinity, minHeight: 86)
            } else {
                UsageTrend(series: UsageTrendData(usage.series(range), dimension: dimension),
                           range: $range, dimension: $dimension, status: status)
                    .id(range).id(dimension)
                Rectangle().fill(.white.opacity(0.1)).frame(height: 1)
                UsageHeatmap(usage: usage)
            }
        }
        .padding(14)
        .font(.system(size: 11)).monospacedDigit()
        .foregroundColor(.white.opacity(0.7))
        .background(Color.white.opacity(0.055), in: RoundedRectangle(cornerRadius: 12))
    }

    private var status: String? {
        if usage.failed { return L.usageError }
        if usage.scanning { return L.scanning }
        return usage.partial ? L.partial : nil
    }
}

private struct UsageTrend: View {
    let series: UsageTrendData
    private var points: [UsagePoint] { series.points }
    @Binding var range: UsageRange
    @Binding var dimension: UsageDimension
    let status: String?
    @ObservedObject private var L = IslandStrings.shared
    @State private var hover: Int?

    private var hourly: Bool { range == .today }

    var body: some View {
        let selection = hover.flatMap { points.indices.contains($0) ? $0 : nil }
        let tokens = series.total.tokens
        let calls = series.total.calls
        let peakIndex = points.indices.max { points[$0].tokens < points[$1].tokens } ?? 0
        let peak = max(1, points[peakIndex].tokens)
        VStack(spacing: 5) {
            VStack(spacing: 4) {
                HStack(spacing: 4) {
                    picker(UsageDimension.allCases, $dimension, title: L.title, activeColor: islandAccent)
                    Spacer(minLength: 0)
                    picker(UsageRange.allCases, $range, title: L.title)
                }
                HStack(alignment: .lastTextBaseline, spacing: 5) {
                    Text(tokens.formatted(.number.locale(Locale(identifier: L.lang))
                        .notation(.compactName).precision(.significantDigits(1...4))))
                        .font(.system(size: 22, weight: .semibold)).foregroundColor(.white)
                    Text("Token")
                    Spacer(minLength: 4)
                    Text(calls.formatted() + " " + L.calls)
                }
                if let status {
                    Text(status).font(.system(size: 10)).foregroundStyle(.orange).help(status)
                        .frame(maxWidth: .infinity, alignment: .leading)
                }
            }
            .lineLimit(1).minimumScaleFactor(0.8)
            .contentShape(Rectangle())
            .onHover { if $0 { hover = nil } }
            VStack(spacing: 6) {
                HStack(alignment: .bottom, spacing: 0) {
                    ForEach(points.indices, id: \.self) { i in
                        let value = points[i].tokens
                        UsageBar(point: points[i], order: series.order, dimension: dimension)
                            .opacity(hover == i ? 1 : 0.82)
                            .frame(maxWidth: 28)
                            .frame(height: value > 0 ? max(2, 68 * CGFloat(value) / CGFloat(peak)) : 0)
                            .padding(.horizontal, 2)
                            .frame(maxWidth: .infinity, minHeight: 72, alignment: .bottom)
                            .background(hover == i ? .white.opacity(0.09) : .clear)
                            .contentShape(Rectangle())
                            .onHover { if $0 { hover = i } }
                            .accessibilityLabel(label(i) + " " + details(points[i], L))
                    }
                }
                .frame(height: 72)
                .background {
                    VStack(spacing: 0) {
                        ForEach(0..<3) { _ in
                            Rectangle().fill(.white.opacity(0.08)).frame(height: 1)
                            Spacer(minLength: 0)
                        }
                        Rectangle().fill(.white.opacity(0.18)).frame(height: 1)
                    }
                }
                .overlay {
                    if calls == 0 { Text(L.noUsage).allowsHitTesting(false) }
                }
                GeometryReader { geometry in
                    let step = geometry.size.width / CGFloat(points.count)
                    let indices = hourly ? [0, 6, 12, 18, 23] : range == .week ? Array(0..<7) : [0, 7, 14, 21, 29]
                    ForEach(indices, id: \.self) { i in
                        Text(label(i)).fixedSize()
                            .position(x: min(geometry.size.width - 14, max(14, (CGFloat(i) + 0.5) * step)), y: 6)
                    }
                }
                .frame(height: 12)
                .font(.system(size: 10)).foregroundColor(.white.opacity(0.55))
            }
            HStack {
                if let hover = selection {
                    Text(label(hover)).foregroundColor(.white)
                    Spacer()
                    Text(details(points[hover], L))
                } else if tokens > 0 {
                    Text(L.peak + " · " + label(peakIndex)).foregroundColor(.white)
                    Spacer()
                    Text(details(points[peakIndex], L))
                } else {
                    Text(dateLabel(points[0].date) + (hourly ? "" : " – " + dateLabel(points[points.count - 1].date)))
                    Spacer()
                    Text("0 Token")
                }
            }
            if !series.order.isEmpty {
                UsageTable(point: selection.map { points[$0] } ?? series.total,
                           order: series.order, dimension: dimension, period: selection.map(label) ?? L.title(for: range))
            }
        }
        // Keep the hovered period selected while the pointer moves down to scroll its rows.
        .contentShape(Rectangle())
        .onHover { if !$0 { hover = nil } }
    }

    private func picker<T: Hashable>(_ values: [T], _ selection: Binding<T>,
                                     title: @escaping (T) -> String, activeColor: Color = .white) -> some View {
        HStack(spacing: 2) {
            ForEach(values, id: \.self) { value in
                let selected = selection.wrappedValue == value
                let label = title(value)
                Button { selection.wrappedValue = value } label: {
                    Text(label)
                        .font(.system(size: 11, weight: .medium))
                        .foregroundColor(selected ? activeColor : .white.opacity(0.6))
                        .padding(.horizontal, 7).frame(height: 20)
                        .background(selected ? Color.white.opacity(0.13) : .clear,
                                    in: RoundedRectangle(cornerRadius: 5))
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .help((value as? UsageDimension) == .task ? L.taskGrouping : label)
                .accessibilityAddTraits(selected ? .isSelected : [])
            }
        }
        .padding(3)
        .background(Color.white.opacity(0.06), in: RoundedRectangle(cornerRadius: 8))
    }

    private func label(_ i: Int) -> String {
        hourly ? String(format: "%02d:00", i) : dateLabel(points[i].date)
    }
}

// The same dark palette and rank-based hue rotation as Workbench/overview-trend.css.
private let modelColors = [islandAccent, Color(red: 214/255, green: 163/255, blue: 110/255),
    Color(red: 130/255, green: 184/255, blue: 163/255), Color(red: 207/255, green: 145/255, blue: 170/255),
    Color(red: 163/255, green: 149/255, blue: 198/255), Color(red: 140/255, green: 140/255, blue: 149/255)]

private func modelColor(_ index: Int) -> Color {
    if index < modelColors.count { return modelColors[index] }
    let hue = (Double(index) * 137.508).rounded().truncatingRemainder(dividingBy: 360)
    return Color(hue: hue / 360, saturation: 0.411, brightness: 0.856)
}

private struct UsageBar: View {
    let point: UsagePoint
    let order: [String]
    let dimension: UsageDimension

    var body: some View {
        Canvas { context, size in
            let layers = order.indices.filter { (point[dimension][order[$0]]?.tokens ?? 0) > 0 }
            guard !layers.isEmpty else {
                context.fill(Path(CGRect(origin: .zero, size: size)), with: .color(islandAccent))
                return
            }
            // Keep small shares visible without increasing the overall bar height.
            let minimum = min(1, size.height / CGFloat(layers.count))
            var y = size.height
            for (offset, index) in layers.enumerated() {
                let count = point[dimension][order[index]]?.tokens ?? 0
                let height = size.height * CGFloat(count) / CGFloat(max(1, point.tokens))
                let reserve = minimum * CGFloat(layers.count - offset - 1)
                let top = reserve == 0 ? 0 : max(reserve, y - max(minimum, height))
                context.fill(Path(CGRect(x: 0, y: top, width: size.width, height: y - top)),
                             with: .color(modelColor(index)))
                y = top
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: 2))
    }
}

private struct UsageTable: View {
    let point: UsagePoint
    let order: [String]
    let dimension: UsageDimension
    let period: String
    @ObservedObject private var L = IslandStrings.shared

    var body: some View {
        // When hovering a period, keep its tasks in view even if they rank far down the full list.
        let indices = order.indices.filter { dimension != .task || point[dimension][order[$0]] != nil }
        VStack(spacing: 3) {
            HStack(spacing: 6) {
                HStack(spacing: 4) {
                    Text(L.title(for: dimension) + " · " + period)
                    if indices.count > 4 {
                        Text("(\(indices.count))")
                        Image(systemName: "arrow.up.arrow.down").font(.system(size: 9))
                    }
                }.frame(maxWidth: .infinity, alignment: .leading)
                Text(L.requestCount).frame(width: 49, alignment: .trailing)
                Text("Token").frame(width: 94, alignment: .trailing)
                Text(L.share).frame(width: 47, alignment: .trailing)
            }
            .font(.system(size: 10)).foregroundStyle(.white.opacity(0.6))
            if order.count > 4 {
                ScrollView { rows(indices) }.frame(height: 80)
                    .id(dimension == .task ? period : "")
            } else {
                rows(indices).frame(height: CGFloat(order.count) * 20, alignment: .top)
            }
        }
        .lineLimit(1)
    }

    private func rows(_ indices: [Int]) -> some View {
        LazyVStack(spacing: 0) {
            ForEach(indices, id: \.self) { index in
                let id = order[index]
                let name = displayName(id)
                let count = point[dimension][id]
                HStack(spacing: 6) {
                    HStack(spacing: 6) {
                        RoundedRectangle(cornerRadius: 2).fill(modelColor(index)).frame(width: 8, height: 8)
                        Text(name).truncationMode(.middle).help(name)
                    }
                    .frame(maxWidth: .infinity, alignment: .leading)
                    Text(count?.calls.formatted() ?? "—").frame(width: 49, alignment: .trailing)
                    Text(count?.tokens.formatted() ?? "—").fontWeight(.medium)
                        .frame(width: 94, alignment: .trailing)
                    Text(share(count)).foregroundStyle(.white.opacity(0.75))
                        .frame(width: 47, alignment: .trailing)
                }
                .frame(height: 20).minimumScaleFactor(0.85)
                .foregroundStyle(.white.opacity(count == nil ? 0.45 : 0.93))
            }
        }
    }

    private func displayName(_ id: String) -> String {
        if id.isEmpty { return dimension == .model ? L.unknownModel : L.unassigned }
        if dimension == .agent { return OpenAgents.names[id] ?? id }
        if dimension == .plan { return L.usagePlanTitle(id) }
        guard dimension == .task else { return id }
        // The island receives a label key only, never the session ID or prompt.
        let parts = id.split(separator: ":", maxSplits: 3, omittingEmptySubsequences: false)
        let hasProject = parts.count == 4 && parts[0] == "project" && !parts[3].isEmpty
        guard parts.count == 3 || hasProject, let timestamp = Int(parts[1]), let ordinal = Int(parts[2]) else {
            return L.unassigned
        }
        let label = hasProject ? String(parts[3]) : (OpenAgents.names[String(parts[0])] ?? L.title(for: .task))
        let date = Date(timeIntervalSince1970: TimeInterval(timestamp))
        let time = Calendar(identifier: .gregorian).dateComponents([.hour, .minute, .second], from: date)
        let clock = String(format: "%02d:%02d:%02d", time.hour ?? 0, time.minute ?? 0, time.second ?? 0)
        return label + " · " + dateLabel(date) + " " + clock + (ordinal > 1 ? " #\(ordinal)" : "")
    }

    private func share(_ count: UsageCount?) -> String {
        guard let count, point.tokens > 0 else { return "—" }
        let percent = Double(count.tokens) * 100 / Double(point.tokens)
        return percent > 0 && percent < 0.1 ? "<0.1%" : String(format: "%.1f%%", percent)
    }
}

private struct UsageHeatmap: View {
    let usage: IslandUsage
    @ObservedObject private var L = IslandStrings.shared
    @State private var hover: Int?
    private let rowHeight: CGFloat = 12
    private let colors = [Color.white.opacity(0.09), islandAccent.opacity(0.25),
                          islandAccent.opacity(0.48), islandAccent.opacity(0.73), islandAccent]

    var body: some View {
        VStack(spacing: 8) {
            HStack(spacing: 4) {
                Text(L.heatmap).font(.system(size: 12, weight: .semibold)).foregroundColor(.white)
                Text(L.months).foregroundStyle(.white.opacity(0.55)).padding(.leading, 4)
                Spacer()
                Text(L.less)
                ForEach(colors.indices, id: \.self) { level in
                    RoundedRectangle(cornerRadius: 2).fill(colors[level]).frame(width: 9, height: 9)
                }
                Text(L.more)
            }
            HStack(alignment: .bottom, spacing: 6) {
                VStack(spacing: 0) {
                    ForEach(0..<7) { row in
                        Text(row.isMultiple(of: 2) ? L.weekdays[row / 2] : "").frame(height: rowHeight)
                    }
                }
                GeometryReader { geo in
                    let pitch = geo.size.width / CGFloat(usage.weeks)
                    let side = min(rowHeight, pitch) - 2.5
                    ZStack(alignment: .topLeading) {
                        ForEach(usage.months.indices, id: \.self) { index in
                            let month = usage.months[index]
                            Text(month.date.formatted(.dateTime.month(.abbreviated).locale(Locale(identifier: L.lang))))
                                .fixedSize()
                                .offset(x: min(geo.size.width - 24, CGFloat(month.column) * pitch))
                        }
                        ForEach(usage.days.indices, id: \.self) { i in
                            let position = i + usage.leadingDays
                            RoundedRectangle(cornerRadius: 2.5)
                                .fill(colors[usage.levels[i]])
                                .frame(width: side, height: side)
                                .overlay {
                                    if hover == i {
                                        RoundedRectangle(cornerRadius: 2.5).stroke(.white, lineWidth: 1.2)
                                    }
                                }
                                .frame(width: pitch, height: rowHeight)
                                .contentShape(Rectangle())
                                .onHover { inside in
                                    if inside { hover = i } else if hover == i { hover = nil }
                                }
                                .accessibilityLabel(dateLabel(usage.days[i].date) + " " + details(usage.days[i], L))
                                .offset(x: CGFloat(position / 7) * pitch, y: 16 + CGFloat(position % 7) * rowHeight)
                        }
                    }
                }
                .frame(height: rowHeight * 7 + 16)
            }
            .font(.system(size: 10))
            HStack {
                let index = hover.flatMap { usage.days.indices.contains($0) ? $0 : nil } ?? usage.days.count - 1
                let day = usage.days[index]
                Text(hover == nil ? L.title(for: .today) : day.date.formatted(.dateTime.year().month().day().locale(Locale(identifier: L.lang))))
                    .foregroundColor(.white)
                Spacer()
                Text(details(day, L))
            }
        }
    }
}

private func dateLabel(_ date: Date) -> String {
    let parts = Calendar(identifier: .gregorian).dateComponents([.month, .day], from: date)
    return String(format: "%02d/%02d", parts.month ?? 0, parts.day ?? 0)
}

private func details(_ point: UsagePoint, _ strings: IslandStrings) -> String {
    point.tokens.formatted() + " Token · " + point.calls.formatted() + " " + strings.calls
}
