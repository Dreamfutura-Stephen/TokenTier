import Foundation
import Combine

// MARK: - Island Localisation
// Driven by {"cmd":"set_lang","lang":"zh"} IPC message from the Tauri app.
// Supported codes: "zh", "en" (default), "ja"

final class IslandStrings: ObservableObject {
    static let shared = IslandStrings()

    @Published private(set) var lang: String = "en"

    func apply(lang: String) {
        let normalized: String
        if lang.hasPrefix("ja")      { normalized = "ja" }
        else if lang.hasPrefix("zh") { normalized = "zh" }
        else                         { normalized = "en" }
        guard normalized != self.lang else { return }
        self.lang = normalized
    }

    // MARK: - Strings

    var quotaDisabled: String { s(zh: "未开启额度查询", en: "Quota checks are off", ja: "残り枠の確認はオフです") }
    var usageDisabled: String { s(zh: "未开启用量统计", en: "Usage tracking is off", ja: "使用量の集計はオフです") }
    var manageSources: String { s(zh: "管理数据来源", en: "Manage data sources", ja: "データソースを管理") }
    var dashboard:    String { s(zh: "打开看板", en: "Open dashboard", ja: "ダッシュボードを開く") }
    var settings:     String { s(zh: "设置",      en: "Settings",     ja: "設定") }
    var brandName:    String { "tokentier" }
    func accountCount(_ count: Int) -> String {
        s(zh: "\(count) 个账号", en: "\(count) accounts", ja: "\(count) アカウント")
    }
    func accountTitle(_ title: String, number: Int?, mask: String? = nil) -> String {
        if let mask {
            let label = mask + (number.map { " #\($0)" } ?? "")
            return title + (lang == "en" ? " (\(label))" : "（\(label)）")
        }
        guard let number else { return title }
        return title + s(zh: "（\(number)号）", en: " (#\(number))", ja: "（\(number)番）")
    }
    func usagePlanTitle(_ group: String) -> String {
        let inferred = "（推定）"
        if group.hasSuffix(inferred) {
            return usageAccountTitle(String(group.dropLast(inferred.count))) + s(zh: inferred, en: " (inferred)", ja: inferred)
        }
        return usageAccountTitle(group)
    }
    private func usageAccountTitle(_ group: String) -> String {
        guard let start = group.lastIndex(of: "（"), group.last == "）" else { return group }
        let title = String(group[..<start])
        let suffix = group[start...].dropFirst().dropLast()
        if suffix == "未归属" {
            return title + s(zh: "（未归属）", en: " (unassigned)", ja: "（未割り当て）")
        }
        guard suffix.last == "号", let number = Int(suffix.dropLast()) else { return group }
        return accountTitle(title, number: number)
    }
    var lastReading: String { s(zh: "上次读数", en: "Last reading", ja: "前回の値") }
    var updated: String { s(zh: "更新于", en: "Updated", ja: "更新") }
    var reset: String { s(zh: "重置", en: "Resets", ja: "リセット") }
    var loadingQuota: String { s(zh: "正在获取套餐和额度…", en: "Checking plans and quotas…", ja: "プランと利用枠を取得中…") }
    var quotaRefreshFailed: String { s(zh: "本次额度更新失败", en: "Couldn’t refresh quotas", ja: "利用枠の更新に失敗しました") }
    var noLocalQuota: String { s(zh: "暂未获取额度", en: "Quota unavailable", ja: "利用枠を取得できません") }
    var quotaSyncNote: String {
        s(zh: "部分智能体需运行才能刷新。刷新失败时保留上次读数，直至对应周期重置。",
          en: "Some agents must be running to refresh. Last readings remain available until each limit resets.",
          ja: "一部のエージェントは起動中のみ更新できます。前回の値は各利用枠のリセットまで表示されます。")
    }
    var viewGuide: String { s(zh: "查看额度指引", en: "How to check quota", ja: "利用枠の確認方法") }
    var calling: String { s(zh: "正在调用", en: "Active agents", ja: "呼び出し中") }
    var unmatchedQuota: String { s(zh: "未匹配额度", en: "Quota unknown", ja: "利用枠が不明") }
    var taskActive: String { s(zh: "任务中", en: "Task in progress", ja: "タスク実行中") }
    var openTool: String { s(zh: "打开应用", en: "Open app", ja: "アプリを開く") }
    var openUsage: String { s(zh: "查看用量", en: "View usage", ja: "使用量を見る") }
    var retryQuota: String { s(zh: "重新获取", en: "Retry", ja: "再取得") }
    var retryFailed: String { s(zh: "操作未完成，请按以上步骤手动查看。", en: "Try the steps above to check manually.", ja: "上の手順で手動で確認してください。") }
    var noAgentsGuide: String {
        s(zh: "打开智能体并登录订阅账号，即可在这里查看可用额度或获取指引。",
          en: "Open an agent and sign in to see its quota or instructions for checking it.",
          ja: "エージェントを起動してログインすると、利用枠または確認方法が表示されます。")
    }

    var model: String { s(zh: "模型", en: "Model", ja: "モデル") }
    func title(for dimension: UsageDimension) -> String {
        switch dimension {
        case .model: return model
        case .plan: return s(zh: "套餐", en: "Plan", ja: "プラン")
        case .agent: return s(zh: "智能体", en: "Agent", ja: "エージェント")
        case .task: return s(zh: "任务", en: "Task", ja: "タスク")
        }
    }
    var taskGrouping: String {
        s(zh: "按会话统计，显示项目名和首次调用时间，缺少项目名时显示智能体。无法区分的调用归入「未归类」。",
          en: "Each task is a session, labeled by project (or agent if unknown) and first recorded call. Unmatched calls are unassigned.",
          ja: "セッションごとに集計し、プロジェクト名（不明な場合はエージェント名）と最初の記録時刻を表示します。判別できない呼び出しは未分類です。")
    }
    var unassigned: String { s(zh: "未归类", en: "Unassigned", ja: "未分類") }
    var lastDay: String { s(zh: "近 24 小时", en: "Last 24h", ja: "過去24時間") }
    func used(_ window: String) -> String {
        s(zh: window + "已用", en: window + " used", ja: window + "使用率")
    }
    func cycle(_ window: String) -> String {
        s(zh: (window == weeklyQuota || window == dailyQuota ? "本" : "") + window + "周期",
          en: window + " cycle", ja: window + "の集計期間")
    }
    var estimatedUsage: String {
        s(zh: "按有调用的分钟估算时长，同一分钟只计一次。各周期占用按本机 Token 占比分摊已用额度，百分比相对于该周期总额度。",
          en: "Each minute with local calls counts once. Used quota is split by local token share and shown as a percentage of each period’s total limit.",
          ja: "呼び出しがある分を重複なく数えて稼働時間を推定します。使用済みの枠を端末のトークン比率で按分し、各期間の総枠に対する割合を表示します。")
    }
    var unknownModel: String { s(zh: "未识别模型", en: "Unknown model", ja: "不明なモデル") }
    var requestCount: String { s(zh: "请求", en: "Calls", ja: "回数") }
    var share: String { s(zh: "占比", en: "Share", ja: "割合") }

    func quotaGuide(_ id: String, issue: String? = nil) -> String {
        switch id {
        case "codex":
            return s(zh: "暂未获取额度。可在 Codex CLI 会话中输入 /status 查看。",
                     en: "Quota unavailable. Type /status in a Codex CLI session to check.",
                     ja: "利用枠を取得できません。Codex CLI で /status を入力して確認してください。")
        case "mmx":
            return s(zh: "登录 MiniMax CLI 后重新获取，或在终端运行 mmx quota show。",
                     en: "Sign in to MiniMax CLI and retry, or run mmx quota show in your terminal.",
                     ja: "MiniMax CLI にログインして再取得するか、端末で mmx quota show を実行してください。")
        case "minimax":
            switch issue {
            case "network":
                return s(zh: "暂时无法连接额度服务，请检查网络后重试。",
                         en: "Quota service unavailable. Check your connection and retry.",
                         ja: "利用枠サービスに接続できません。通信環境を確認して再試行してください。")
            case "login":
                return s(zh: "未检测到有效登录状态，请在 MiniMax Code 中登录后重试。",
                         en: "No active session. Sign in to MiniMax Code and retry.",
                         ja: "MiniMax Code にログインして再取得してください。")
            case "client", "incompatible":
                return s(zh: "需要兼容的 mcode 和 Node.js 才能自动读取。可在「设置 → 用量与模型」查看。",
                         en: "Automatic checks require compatible mcode and Node.js. See Settings → Usage & Models.",
                         ja: "自動取得には対応する mcode と Node.js が必要です。設定 → 使用量とモデルで確認してください。")
            default:
                return s(zh: "暂未获取额度。请重试，或在 MiniMax Code 的「设置 → 用量与模型」查看。",
                         en: "Quota unavailable. Retry or check MiniMax Code → Settings → Usage & Models.",
                         ja: "再取得するか、MiniMax Code の設定 → 使用量とモデルで確認してください。")
            }
        case "workbuddy":
            return s(zh: "暂不支持自动同步积分。请点击头像，在「设置 → 套餐与积分」中查看。",
                     en: "Credits don’t sync automatically. Click your avatar and open Settings → Plan & credits.",
                     ja: "クレジットの自動同期は未対応です。プロフィール写真から設定 → プランとクレジットを開いてください。")
        case "codebuddy":
            return s(zh: "登录官网，点击右上角头像，进入「个人主页 → 套餐与用量」。",
                     en: "Sign in on the website and open your profile → Plan & usage.",
                     ja: "公式サイトにログインし、プロフィール → プランと使用量を開いてください。")
        case "claude":
            return s(zh: "在 Claude 的「设置 → 用量」中查看，或在 Claude Code 输入 /usage。",
                     en: "Open Settings → Usage in Claude, or type /usage in Claude Code.",
                     ja: "Claude の設定 → 使用量を開くか、Claude Code で /usage を入力してください。")
        case "grokbuild", "cursor":
            switch issue {
            case "fork":
                return s(zh: "旧版 Grok Build 桌面安装未写入官方账单日志。请安装 grok CLI 或官方发行版，登录后在 TokenTier 中刷新。",
                         en: "Legacy Grok Build desktop install: no official billing logs. Install the Grok CLI or official release, sign in, then refresh in TokenTier.",
                         ja: "旧版 Grok Build デスクトップでは公式の請求ログがありません。Grok CLI または公式版を入れてログイン後、TokenTier で更新してください。")
            case "login":
                return s(zh: "请登录 Grok Build 后重新获取额度。",
                         en: "Sign in to Grok Build and refresh quota.",
                         ja: "Grok Build にログインしてから再取得してください。")
            default:
                return s(zh: "打开 Grok Build 并登录，或安装 grok CLI 后点击刷新。",
                         en: "Open Grok Build and sign in, or install the Grok CLI, then refresh.",
                         ja: "Grok Build を開いてログインするか、grok CLI を入れてから更新してください。")
            }
        default:
            return s(zh: "登录智能体，在账号或套餐页查看额度。使用 API 时，请到对应供应商的账单页查询。",
                     en: "Sign in and check your account or plan. For API usage, check your provider’s billing page.",
                     ja: "ログインしてアカウントやプランを確認してください。API の場合は提供元の請求画面を確認してください。")
        }
    }
    var remaining:    String { s(zh: "剩",        en: "Left",         ja: "残り") }
    var dayUnit: String { s(zh: " 天", en: "d", ja: "日") }
    var hourUnit: String { s(zh: " 小时", en: "h", ja: "時間") }
    var minuteUnit: String { s(zh: " 分钟", en: "m", ja: "分") }
    var dailyQuota:   String { s(zh: "日额度",    en: "Daily",        ja: "日次") }
    var weeklyQuota:  String { s(zh: "周额度",    en: "Weekly",       ja: "週次") }

    func title(for tab: IslandTab) -> String {
        switch tab {
        case .quota: return s(zh: "额度", en: "Quota", ja: "利用枠")
        case .usage: return s(zh: "用量", en: "Usage", ja: "使用量")
        }
    }
    func title(for range: UsageRange) -> String {
        if range == .today { return s(zh: "今天", en: "Today", ja: "今日") }
        return String(range.rawValue) + s(zh: " 天", en: "D", ja: " 日")
    }
    var peak: String { s(zh: "峰值", en: "Peak", ja: "ピーク") }
    var calls: String { s(zh: "次请求", en: "requests", ja: "件のリクエスト") }
    var loadingUsage: String { s(zh: "正在读取本机用量…", en: "Loading local usage…", ja: "使用量を読み込み中…") }
    var usageError: String { s(zh: "本机用量读取失败", en: "Local usage unavailable", ja: "使用量を取得できません") }
    var noUsage: String { s(zh: "暂无调用记录", en: "No requests", ja: "リクエストなし") }
    var scanning: String { s(zh: "同步中", en: "Syncing", ja: "同期中") }
    var partial: String {
        s(zh: "无权读取或无法解析的本地记录不计入统计",
          en: "Local records we can’t access or parse are excluded.",
          ja: "権限不足や解析エラーで読めない記録は集計対象外です")
    }
    var heatmap: String { s(zh: "用量热力图", en: "Usage heatmap", ja: "使用量ヒートマップ") }
    var months: String { s(zh: "近 6 个月", en: "Last 6 months", ja: "過去 6 か月") }
    var less: String { s(zh: "少", en: "Less", ja: "少") }
    var more: String { s(zh: "多", en: "More", ja: "多") }
    var configureAPI: String { s(zh: "配置额度或金额", en: "Set quota or balance", ja: "利用枠・残高を設定") }
    var manualQuota: String { s(zh: "手动设置", en: "Manual", ja: "手動設定") }
    var totalQuota: String { s(zh: "共", en: "Total", ja: "合計") }
    var balance: String { s(zh: "余额", en: "Balance", ja: "残高") }
    var credits: String { s(zh: "积分", en: "credits", ja: "クレジット") }
    var creditBalance: String { s(zh: "积分余额", en: "Credit balance", ja: "クレジット残高") }
    var creditLimit: String { s(zh: "积分上限", en: "Credit limit", ja: "クレジット上限") }
    var weeklyCredits: String {
        s(zh: "近 7 天消耗", en: "7d spent", ja: "過去7日間の消費")
    }

    func creditBreakdown(_ usage: SubscriptionCredits) -> String {
        var lines = [weeklyCredits]
        for (index, value) in usage.daily.reversed().enumerated() {
            let range = "\(index * 24)–\((index + 1) * 24)"
            let label = s(zh: "过去 \(range) 小时", en: "\(range) h ago", ja: "\(range) 時間前")
            lines.append(label + "   " + value.formatted(.number.precision(.fractionLength(0...8))) + " " + credits)
        }
        if usage.fraction != nil {
            lines.append(s(zh: "占比 = 近 7 天消耗 ÷（近 7 天消耗 + 当前剩余）",
                           en: "Share = 7d spent ÷ (7d spent + remaining)",
                           ja: "割合 = 7日間の消費 ÷（7日間の消費 + 残高）"))
        }
        return lines.joined(separator: "\n")
    }

    func creditUsage(_ value: Double, limit: Double? = nil) -> String {
        let amount = [value, limit].compactMap { $0?.formatted(.number.precision(.fractionLength(0...6))) }.joined(separator: " / ")
        return s(zh: "已用 " + amount + " 积分",
                 en: "Used " + amount + " credits",
                 ja: "使用済み " + amount + " クレジット")
    }

    var weekdays: [String] { lang == "en" ? ["Mon", "Wed", "Fri", "Sun"] : lang == "ja" ? ["月", "水", "金", "日"] : ["一", "三", "五", "日"] }

    // MARK: - Private helper

    private func s(zh: String, en: String, ja: String) -> String {
        switch lang {
        case "ja": return ja
        case "en": return en
        default:   return zh
        }
    }
}
