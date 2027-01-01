# TokenNet 架构代码索引对照表 (Architecture Index)

根据 `DEVELOPMENT_PLAN.md`，本项目正在进行 P2P 互助网络的核心基建。
后续多智能体或团队开发可以对照本索引深入每个具体实现。

---

## 文档体系 (对齐 P2P 互助定位)

| 文件 | 职责 | 状态 |
|------|------|------|
| `README.md` | 项目根介绍（源自 ARCHITECTURE_P2P.md） | ✅ |
| `ARCHITECTURE_P2P.md` | P2P 互助网络核心架构（唯一定位真相源） | ✅ |
| `OPENSPEC.md` | 技术规范、Karma 规则、账号体系 | ✅ 已重写 |
| `DEVELOPMENT_PLAN.md` | 五阶段开发路线图 | ✅ 已重写 |
| `PLANNING.md` | 当前任务追踪看板 | ✅ 已重写 |
| `docs/archive/` | 已归档的旧商业化文档 | 📦 归档 |

---

## 服务端核心模块 (backend/)

### 入口与基建
| 文件 | 职责 | 状态 |
|------|------|------|
| `backend/main.go` | Go Edge Gateway，HTTP 入口，authMiddleware | ✅ 骨架 |
| `backend/db/schema.sql` | P2P Karma Schema（peers/swaps/karma_ledger/model_tiers） | ✅ 已重构 |
| `backend/docker-compose.yml` | Postgres + Redis 基础环境 | ✅ |

### Karma 结算引擎
| 文件 | 职责 | 状态 |
|------|------|------|
| `backend/core/karma.go` | Karma 结算引擎（Tier 汇率折算、双向 Redis 原子记账） | ✅ 已重构 |
| `backend/core/ratio_guard.go` | Sharing Ratio 限速器 + 模型 Tier 反套利规则 | ✅ 新增 |

### P2P 网络基建
| 文件 | 职责 | 状态 |
|------|------|------|
| `backend/core/registry.go` | 节点注册、上下线、模型维度索引 | ✅ 新增 |
| `backend/core/heartbeat.go` | 30s 心跳探活、60s 超时自动下线 | ✅ 新增 |
| `backend/core/usage_interceptor.go` | SSE 流式代理 + 零信任 Usage 截取 | ✅ 新增 |

### 撮合与适配
| 文件 | 职责 | 状态 |
|------|------|------|
| `backend/core/matching.go` | 双路撮合（闲鱼直拍 + 滴滴盲发）+ PoS 防白嫖 | ✅ 骨架 |
| `backend/adapter/adapter.go` | 统一 ModelAdapter 接口定义 | ✅ |
| `backend/adapter/anthropic.go` | Anthropic Claude 报文转换 | ✅ |

### 安全与治理
| 文件 | 职责 | 状态 |
|------|------|------|
| `backend/core/tribunal.go` | 暗水印探针防作弊引擎 | ✅ 骨架（待重设计） |
| `backend/core/b2c_gateway.go` | 旧 B2C 网关（P2P 模式下仅保留兜底降级用） | ⚠️ 待评估 |

### 账号与身份 (Auth & Identity)
| 文件 | 职责 | 状态 |
|------|------|------|
| `backend/core/auth.go` | JWT 签发/校验、OTP 发送、Google OAuth 登录入口 | ✅ 骨架（OAuth 待实装） |
| `backend/core/handshake.go` | Peer 首次握手协议与公钥交换 | ✅ 新增 |
| `backend/core/crypto.go` | AES-GCM 加密/解密工具（做种沙盒用） | ✅ 新增 |
| `backend/core/alias.go` (+ `_test.go`) | Peer 显示名/别名管理 | ✅ 新增 |

### 路由配置子系统 (Private Gateway Mode)
对应桌面端「私有网关模式」的后端支撑，管理用户自带渠道、模型映射、切换与通知偏好。
| 文件 | 职责 | 状态 |
|------|------|------|
| `backend/core/route_repository.go` | 路由记录基础 CRUD | ✅ 新增 |
| `backend/core/route_config_repository.go` (+ `_test.go`) | 渠道/路由配置仓储 | ✅ 新增 |
| `backend/core/route_executor.go` (+ `_test.go`) | 实际路由下发与切换执行 | ✅ 新增 |
| `backend/core/route_notifications.go` (+ `_test.go`) | 路由切换事件通知与偏好 | ✅ 新增 |
| `backend/core/route_migrations.go` | 路由相关 Schema 迁移 | ✅ 新增 |
| `backend/core/upstream_chat.go` (+ `_test.go`) | 上游聊天接口的统一封装调用 | ✅ 新增 |

### 信誉与排行
| 文件 | 职责 | 状态 |
|------|------|------|
| `backend/core/trust_graph.go` | Peer 信誉/信任图谱 | ✅ 新增 |
| `backend/core/ranking.go` | 贡献榜 / 做种榜排序 | ✅ 新增 |

### 游戏化子系统 (Pets / Codex)
> 非 P2P 核心路径，作为鼓励做种的荣誉徽章系统存在，需在产品侧明确是否继续演进。
| 文件 | 职责 | 状态 |
|------|------|------|
| `backend/core/pets.go` (+ `_test.go`) | 养成/图鉴核心逻辑 | ✅ 骨架（范围待确认） |
| `backend/core/pet_migrations.go` | Pet 相关 Schema 迁移 | ✅ 新增 |

---

## 桌面端与前端 (desktop/ & frontend/)

| 文件 | 职责 | 状态 |
|------|------|------|
| `desktop/src-tauri/src/main.rs` | Rust 桌面网关（本地代理 + 沙盒控制） | ✅ 骨架 |
| `frontend/index.html` | 桌面控制台 UI | ✅ 架构完成 |
| `frontend/app.js` | 桌面交互逻辑 | ✅ 架构完成 |
| `frontend/app.css` | 桌面样式 | ✅ 架构完成 |

---

## 下载与发布

桌面应用及正式安装包在此仓库维护。[下载站](https://tokentier.app)独立开发，桌面构建无需网站、榜单或管理端源码。

过渡期间，CNB 同步和 Pages 发布从已公开的固定提交 `28d47c3a` 读取发布脚本，安装包版本仍由正式 Release 决定。发版会触发镜像同步并刷新下载链接。手动刷新可在 main 上运行 website.yml。新网站发布链路接管前只保留这一套生产发布者。
