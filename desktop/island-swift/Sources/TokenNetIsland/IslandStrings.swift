import Foundation
import Combine

// MARK: - Island Localisation
// Driven by {"cmd":"set_lang","lang":"zh"} IPC message from the Tauri app.
// Supported codes: "zh" (default), "en", "ja"

final class IslandStrings: ObservableObject {
    static let shared = IslandStrings()

    @Published private(set) var lang: String = {
        // Seed from system locale on first launch
        let code = Locale.current.language.languageCode?.identifier ?? "zh"
        if code.hasPrefix("ja") { return "ja" }
        if code.hasPrefix("zh") { return "zh" }
        return "en"
    }()

    func apply(lang: String) {
        let normalized: String
        if lang.hasPrefix("ja")      { normalized = "ja" }
        else if lang.hasPrefix("zh") { normalized = "zh" }
        else                         { normalized = "en" }
        guard normalized != self.lang else { return }
        DispatchQueue.main.async { self.lang = normalized }
    }

    // MARK: - Strings

    var connected:    String { s(zh: "已连接",    en: "Connected",    ja: "接続中") }
    var offline:      String { s(zh: "离线",      en: "Offline",      ja: "オフライン") }
    var running:      String { s(zh: "运行中",    en: "Running",      ja: "実行中") }
    var idle:         String { s(zh: "空闲",      en: "Idle",         ja: "待機中") }
    var settings:     String { s(zh: "设置",      en: "Settings",     ja: "設定") }
    var brandName:    String { "tokentier" }
    var updated: String { s(zh: "更新于", en: "Updated", ja: "更新") }
    var reset: String { s(zh: "重置", en: "Resets", ja: "リセット") }
    var loadingQuota: String { s(zh: "正在获取套餐和额度…", en: "Checking plans and quotas…", ja: "プランと利用枠を取得中…") }
    var quotaRefreshFailed: String { s(zh: "本次额度更新失败", en: "Couldn’t refresh quotas", ja: "利用枠の更新に失敗しました") }
    var noLocalQuota: String { s(zh: "暂未获取额度", en: "Quota unavailable", ja: "利用枠を取得できません") }
    var otherTools: String { s(zh: "其他已识别的智能体", en: "Other detected agents", ja: "検出した他のエージェント") }
    var quotaSyncNote: String {
        s(zh: "部分智能体仅在应用运行时自动获取额度。若未同步，请查看下方指引。",
          en: "Some agents only sync quota while their app is running. If no quota appears, see the guides below.",
          ja: "一部のエージェントはアプリの起動中のみ利用枠を自動取得します。表示されない場合は、以下の手順をご確認ください。")
    }
    var viewGuide: String { s(zh: "查看额度指引", en: "How to check quota", ja: "利用枠の確認方法") }
    var currentTool: String { s(zh: "当前智能体", en: "Current agent", ja: "現在のエージェント") }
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
        case "cursor":
            return s(zh: "登录 Cursor 控制台，在 Usage 中查看套餐用量和限额。",
                     en: "Sign in to the Cursor dashboard and check Usage for plan details.",
                     ja: "Cursor にログインし、ダッシュボードの Usage で確認してください。")
        default:
            return s(zh: "登录智能体，在账号或套餐页查看额度。使用 API 时，请到对应供应商的账单页查询。",
                     en: "Sign in and check your account or plan. For API usage, check your provider’s billing page.",
                     ja: "ログインしてアカウントやプランを確認してください。API の場合は提供元の請求画面を確認してください。")
        }
    }
    var gateway: String { s(zh: "网关", en: "Gateway", ja: "ゲートウェイ") }
    var noRunningAgents: String { s(zh: "当前没有智能体运行", en: "No agents running", ja: "実行中のエージェントはありません") }
    var noRunningAgentsHint: String {
        s(zh: "启动任意智能体后，这里会展示运行时长、额度与路由状态",
          en: "Start an agent to show runtime, quota, and routing status here",
          ja: "エージェントを起動すると、実行時間、クォータ、ルーティング状態がここに表示されます")
    }

    // Agent card rows
    var via:          String { s(zh: "通过",      en: "Via",          ja: "経由") }
    var runTime:      String { s(zh: "运行",      en: "Run",          ja: "実行") }
    var used:         String { s(zh: "已用",      en: "Used",         ja: "使用済") }
    var remaining:    String { s(zh: "剩",        en: "Left",         ja: "残り") }
    var exhausted:    String { s(zh: "已耗尽",    en: "Exhausted",    ja: "使い切り") }
    var dailyQuota:   String { s(zh: "日额度",    en: "Daily",        ja: "日次") }
    var weeklyQuota:  String { s(zh: "周额度",    en: "Weekly",       ja: "週次") }
    var refreshed:    String { s(zh: "已刷新",    en: "Refreshed",    ja: "更新済") }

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
    func subscriptionTitle(_ label: String?) -> String {
        if label == "ChatGPT Free" { return "ChatGPT Free" }
        let title = s(zh: "订阅套餐", en: "Subscription", ja: "サブスクリプション")
        return label.map { title + " · " + $0 } ?? title
    }
    var balance: String { s(zh: "余额", en: "Balance", ja: "残高") }
    var credits: String { s(zh: "积分", en: "credits", ja: "クレジット") }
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
