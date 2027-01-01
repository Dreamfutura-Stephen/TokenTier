# TokenTier 官网下载与统计

在仓库根目录运行。Node.js 22.19+ 或 24 即可完成构建、测试和统计。

```sh
npm run downloads --prefix website
npm test --prefix website
npm run build --prefix website
```

## 怎么看下载量

| 指标 | 统计范围 | 注意事项 |
| --- | --- | --- |
| GitHub 正式版安装包下载次数 | [GitHub Releases API](https://docs.github.com/en/rest/releases/releases#list-releases) 的 `download_count`。所有正式版本中，与版本号匹配且已上传的通用 DMG 和 Windows x64 安装程序，按版本、平台汇总 | 包含官网、GitHub 直达、客户端更新、自动化下载及重试。排除源码、校验文件、草稿和预发布版。删除或替换资产可能改变历史总数 |
| 国内镜像完整响应 | 可选。按指定边缘日志文件统计两个平台的完整 HTTP 200 响应 | 不含分片，可能少算断点续传。日志覆盖的时段决定统计范围 |
| UAS 官网安装包点击次数 | 可选。访问者在官网点击 GitHub 或国内安装包直链，按 UAS 事件记录数统计 | 不能确认传输完成。会受隐私设置、网络、拦截器影响。未启用上报时，零条记录不能说明没有点击 |

三个数字分别展示。一次点击也可能出现在下载源的计数中，不能把点击数加进下载量。任一项都不能代表独立用户或成功安装数。某个来源查询失败时，命令保留其他结果并返回非零退出码。

## 发布和启用国内下载

官网使用 GitHub 作为主源，同一份安装包同步至腾讯 CNB。桌面端更新器仍使用原有来源和校验流程。[公开 CNB 仓库允许匿名下载附件](https://docs.cnb.cool/zh/guide/role-permissions.html)，[对象存储免费额度](https://docs.cnb.cool/zh/pricing.html)与同组织其他制品共享。

### 首次配置

1. 在 CNB 使用自己的组织创建公开镜像仓库，初始化 `main` 分支。仅同步发布附件，无需导入源代码或构建密钥。
2. 在 GitHub 仓库的 Settings → Secrets and variables → Actions 添加仓库变量 `TOKENTIER_CNB_REPO`，取值如 `org/tokentier`。添加仓库机密 `TOKENTIER_CNB_TOKEN`，使用仅该镜像仓库的 Release 读写令牌。令牌只交给同步步骤，不能放入变量、网站目录、镜像 URL 或提交历史。
3. 在 `main` 手动运行 [Sync TokenTier release to CNB](../.github/workflows/cnb-release.yml)，标签填 `latest` 或完整的 `vX.Y.Z`、`vX.Y.Z.N`，完成首次同步。确认 [简体中文官网](https://tokentier.app/?lang=zh-CN#downloads) 显示两个国内入口，并核对匿名下载和文件大小。

### 后续发版

- 将正式版的两个安装包及 `SHA256SUMS.txt` 全部上传到 GitHub 草稿后再发布。标签使用三段或四段数字，如 `v1.6.3.1`。附件名保留完整版本号，如 `TokenTier-1.6.3.1-macOS-Universal.dmg` 和 `TokenTier-1.6.3.1-Windows-x64-Setup.exe`。校验文件每行使用 SHA-256、两个空格和文件名。
- 发布正式 Release 后，[同步任务](../.github/workflows/cnb-release.yml)使用 `main` 的脚本和本次发布的标签，核对 GitHub 提供的大小及 SHA-256，上传至 CNB 草稿。已有相同文件会跳过，遇到冲突停止，禁止覆盖。机器人获取 GitHub 附件也可能被计为一次下载。若以后改用 GitHub Actions 默认的 `GITHUB_TOKEN` 发版，需在发版任务中[显式触发同步工作流](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/trigger-a-workflow)。
- 无论同步成功还是失败，都会从 `main` 触发[官网发布](../.github/workflows/website.yml)，始终选 GitHub 最新正式版。构建时匿名拉取每个镜像安装包，校验大小及 SHA-256，校验失败的平台只保留 GitHub。CNB 只允许一次从 `https://cnb.cool` 发行附件地址到 `https://asset.cnb.cool` 的 302，页面只写入固定链接。补传、更新令牌或修复故障后，可手动重跑同步。
- CNB [附件接口](https://api.cnb.cool/swagger.json)未列出实时下载量。官网记录镜像点击，UAS 在无下载日志时将镜像下载量显示为“—”。构建校验不产生官网点击。
- 如需临时下线国内入口，清空 `TOKENTIER_CNB_REPO` 和 `TOKENTIER_CN_MIRROR` 后重新发布官网。仅使用自有文件服务器时，可单独配置 `TOKENTIER_CN_MIRROR` 为无重定向的公共 HTTPS 目录，其下按 `完整标签/文件名` 存放相同附件。配置 CNB 时优先使用 CNB。

## 接入 DreamFutura UAS

国内 UAS 仅为官网来源 `https://tokentier.app` 放行统计路由的匿名 JSON POST 和 OPTIONS。不要将官网加入全局 `CORS_ORIGIN`，请求不得携带 Cookie 或 Authorization。使用以下命令验证预检。

```sh
curl -i -X OPTIONS https://auth.dreamfutura.com/api/v1/analytics/track \
  -H 'Origin: https://tokentier.app' \
  -H 'Access-Control-Request-Method: POST' \
  -H 'Access-Control-Request-Headers: content-type'
```

正式仓库的 Pages 工作流默认选择国内 UAS。需要关闭时，将 Actions Variable `TOKENTIER_UAS_REGION` 设为 `off` 并重新构建。分叉仓库和普通本地构建默认不启用。可用 `TOKENTIER_UAS_REGION=cn TOKENTIER_RELEASE=latest npm run build --prefix website` 在本地核验。构建只执行预检，不写入事件。预检失败时不上报，也不会改投海外。只在官网域名启用，浏览器开启 Do Not Track 或 Global Privacy Control 时跳过。启用时官网隐私说明会显示统计范围。

- 使用 UAS 的 `POST /api/v1/analytics/track`，单次发送一个 `events[]` 元素。应用为 `tokentier`，平台为 `web`，类型为 `event`，`data.event` 为 `download_click`。页面浏览、切换语言、打开发布页和查看校验文件均不记为下载。
- 自定义字段为 `source`（`github` 或 `cn`）、`os`（`macos` 或 `windows`）、`arch`（`universal` 或 `x64`）和 `version`。附带时间及本次页面随机生成的会话和设备标识，不持久化。请求不带凭据、来源页或桌面数据，失败不补发。
- 登录[国内 UAS 后台的下载统计](https://admin.dreamfutura.com/downloads)后，管理员可按版本、平台、下载源任意组合筛选。下载量和点击量独立显示。GitHub 数据缓存 5 分钟，刷新失败时标明上次更新时间。下方命令可以查询各版本 GitHub 下载量和官网点击总数。

```sh
TOKENTIER_UAS_REGION=cn npm run downloads --prefix website
```

## 可选访问统计

- 正式站 FAQ 的隐私说明下可选择仅统计下载点击（原有默认行为）、中国大陆访问统计、海外访问统计或关闭统计。每个区域单独预检 `POST /api/v1/app-analytics/events`。若某区域不可用，则停用该选项，已有选择不会自动改投其他区域。两区均需登记 `clientId=tokentier` 和 `website=https://tokentier.app`。
- 主动选择访问统计时，每次加载官网首页记录一次 `page_view`，点击安装包记录一次 `download_click`，后者替代原接口。官网访问渠道为 `direct`，安装包点击渠道与来源均为 `github` 或 `mirror`，版本为当时展示的安装包版本。浏览器按所选区域保存随机访客 UUID，切换区域、撤销或开启浏览器隐私信号后停用旧标识。浏览器禁止存储时只在当前页面有效。
- 区域登录、注册、安装和支付须分别从对应业务事实统计，官网点击不产生这些事件。设置 `TOKENTIER_UAS_REGION=off` 的正式 Pages 工作流会同时关闭两种统计。

## 可选的国内日志统计

使用直接向用户提供文件的服务器或 CDN **边缘日志**，避免拿 CDN 回源次数代替下载。下面的 [Nginx 日志示例](https://nginx.org/en/docs/http/ngx_http_log_module.html) 只保留方法、状态码、已发送正文大小、响应 Content-Length、是否为构建校验和文件路径。其他 CDN 可将日志转换成同样的六列空格分隔格式，不写入 IP、Cookie、查询参数和完整 UA。

```nginx
# http 块
map $http_user_agent $tt_check {
    default 0;
    "TokenTier-Mirror-Check" 1;
}
log_format tt_download '$request_method $status $body_bytes_sent $sent_http_content_length $tt_check $uri';

# 在实际下载目录的 location 块内启用
# access_log /var/log/nginx/tokentier-downloads.log tt_download;
```

```sh
TOKENTIER_CN_LOG=/var/log/nginx/tokentier-downloads.log npm run downloads --prefix website
```

仅统计匹配安装包路径、非校验请求、正文大小等于非零 Content-Length 的 GET 200。未配置日志时略过该指标，不把未知当作零。
