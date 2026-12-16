---
title: TokenNet - 项目开发规划
status: Phase 1 - Core P2P Infrastructure
---

# 1. 已完成的任务 (DONE)

- [x] **原型构建 (Aesthetic V1)**:
    - [x] HTML 骨架设计（响应式、语义化）。
    - [x] CSS 极致视觉设计（玻璃态、氛围光、网格渐变）。
    - [x] JS 核心交互逻辑（Hero 粒子动画、数字增长统计、节点交互）。
- [x] **核心交互增强**:
    - [x] 官网宣传站 (website/) 前端实现。
    - [x] 桌面端 UI 初版 (desktop/src/) 渠道/令牌管理。
- [x] **服务端骨架搭建**:
    - [x] Go Edge Gateway (`server/main.go`)。
    - [x] Karma 记账引擎 (`server/core/karma.go`)。
    - [x] 撮合引擎骨架 (`server/core/matching.go`)。
    - [x] 探针仲裁系统 (`server/core/tribunal.go`)。
    - [x] Model Adapter 中间件 (`server/adapter/`)。
    - [x] 旧版 Schema 定义 (`server/db/schema.sql`)。
- [x] **文档体系归档统一**:
    - [x] 归档旧商业化文档至 `docs/archive/`。
    - [x] 以 `ARCHITECTURE_P2P.md` 升格为项目 README。

# 2. 正在进行的任务 (CURRENT)

- [ ] **架构对齐 P2P 互助模型**:
    - [ ] 重构 Schema 为 Karma 记账模型（peers/swaps/karma_ledger）。
    - [ ] 补充缺失核心模块（节点注册/心跳/SSE 流式/Usage 截取）。
    - [ ] 桌面端 UI 重构为双模态设计（私有网关 + 做种互助）。
    - [ ] 实现 Sharing Ratio 限速中间件。

# 3. 待办任务 (TODO)

- [ ] **P2P 核心流程**:
    - [ ] 节点注册与心跳探活 (`server/core/registry.go`)。
    - [ ] SSE 流式代理与 Usage 零信任截取。
    - [ ] 模型 Tier 分级与反套利交换规则引擎。
    - [ ] Sharing Ratio 计算与限速中间件。
- [ ] **账号体系**:
    - [ ] Google OAuth 2.0 登录集成。
    - [ ] 邮箱验证码登录。
- [ ] **安全机制**:
    - [ ] 做种模式沙盒环境激活（AES-GCM 加密 + 数据保护水印）。
    - [ ] 探针系统重设计（独立探活替代搭车注入）。
    - [ ] Header 洗胃与拟人节流。
- [ ] **桌面端**:
    - [ ] 双模态 UI（网关配置 + Karma 做种面板）。
    - [ ] 与中央路由的通信协议实现。

# 4. 未来展望 (FUTURE)

- [ ] **全网沙盒热更新 (OTA)**。
- [ ] **分布式算力预测模型**。
- [ ] **社区治理机制**。
