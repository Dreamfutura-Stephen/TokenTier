-- TokenNet P2P 互助网络 Schema (PostgreSQL)
-- Version 2.0 - Karma 互助模型
-- 完全移除法币/余额/交易所概念

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ============================================================
-- 1. Peers (P2P 节点用户表)
-- 替代旧 users 表，仅支持 Google OAuth + 邮箱登录
-- ============================================================
CREATE TABLE peers (
    peer_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    
    -- 账号体系：仅 Google + 邮箱
    email VARCHAR(255) UNIQUE NOT NULL,
    display_name VARCHAR(100),
    auth_provider VARCHAR(20) NOT NULL DEFAULT 'email', -- 'google' | 'email'
    google_sub VARCHAR(255) UNIQUE,                      -- Google OAuth subject ID
    password_hash VARCHAR(255),                          -- 邮箱登录时使用
    
    -- P2P 身份
    public_key TEXT,                    -- 端到端加密公钥
    
    -- Karma 余额
    karma_balance BIGINT NOT NULL DEFAULT 10000, -- 新用户赠送 10,000 初始 Karma
    karma_total_seeded BIGINT NOT NULL DEFAULT 0, -- 累计做种赚取
    karma_total_leeched BIGINT NOT NULL DEFAULT 0, -- 累计吸血消耗
    
    -- 信誉
    reputation_score INT NOT NULL DEFAULT 10000,  -- 满分万分制
    is_throttled BOOLEAN DEFAULT FALSE,           -- 是否被限速
    is_suspended BOOLEAN DEFAULT FALSE,           -- 是否被暂停吸血
    
    -- 新手保护期
    newbie_expires_at TIMESTAMP WITH TIME ZONE,
    
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- ============================================================
-- 2. Model Tiers (模型等级折算表)
-- 定义 Karma 汇率，防止免费模型套利高价值模型
-- ============================================================
CREATE TABLE model_tiers (
    model_name VARCHAR(100) PRIMARY KEY,
    tier VARCHAR(10) NOT NULL,     -- 'S', 'A', 'B', 'F'
    input_karma_per_1k INT NOT NULL,   -- 每 1K input tokens 的 Karma 值
    output_karma_per_1k INT NOT NULL,  -- 每 1K output tokens 的 Karma 值
    is_free_tier BOOLEAN DEFAULT FALSE, -- 标记免费模型（不可换高价值）
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 预置常用模型汇率
INSERT INTO model_tiers (model_name, tier, input_karma_per_1k, output_karma_per_1k, is_free_tier) VALUES
    ('gpt-4',                'S', 30,  60,  FALSE),
    ('gpt-4-turbo',          'S', 10,  30,  FALSE),
    ('claude-3-opus',        'S', 15,  75,  FALSE),
    ('gpt-4o',               'A', 5,   15,  FALSE),
    ('claude-3-5-sonnet',    'A', 3,   15,  FALSE),
    ('gemini-1.5-pro',       'A', 4,   8,   FALSE),
    ('gpt-3.5-turbo',        'B', 1,   2,   FALSE),
    ('gemini-1.5-flash',     'B', 1,   1,   FALSE),
    ('claude-3-haiku',       'B', 1,   2,   FALSE),
    ('gpt-4o-mini',          'B', 1,   1,   FALSE),
    -- 免费模型：仅可换取同级
    ('gemini-1.0-pro-free',  'F', 0,   0,   TRUE),
    ('llama-3-free',         'F', 0,   0,   TRUE);

-- ============================================================
-- 3. Seeder Nodes (做种节点注册表)
-- 用户将闲置 API 额度挂载到共享池时创建
-- ============================================================
CREATE TABLE seeder_nodes (
    node_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    peer_id UUID REFERENCES peers(peer_id) ON DELETE CASCADE,
    
    -- 做种的模型配置
    model_name VARCHAR(100) NOT NULL REFERENCES model_tiers(model_name),
    upstream_base_url TEXT,           -- 上游 API BaseURL
    -- 注意：API Key 不存服务端，仅存在桌面端本地沙盒内
    
    -- 节点状态
    status VARCHAR(20) DEFAULT 'OFFLINE', -- 'ONLINE', 'OFFLINE', 'SUSPENDED', 'COOLDOWN'
    sandbox_version VARCHAR(50),          -- 沙盒版本号（强制热更新）
    
    -- 性能指标
    avg_latency_ms INT,
    qps_limit INT DEFAULT 5,             -- 拟人节流上限
    last_heartbeat TIMESTAMP WITH TIME ZONE,
    
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- ============================================================
-- 4. Swaps (P2P 互助交换记录)
-- 每次 Leecher 调用 Seeder 的一次完整会话
-- ============================================================
CREATE TABLE swaps (
    swap_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    
    seeder_id UUID REFERENCES peers(peer_id),
    seeder_node_id UUID REFERENCES seeder_nodes(node_id),
    leecher_id UUID REFERENCES peers(peer_id),
    
    model_name VARCHAR(100) NOT NULL REFERENCES model_tiers(model_name),
    
    -- Usage 零信任记账（从上游 API 返回的 usage 字段截取）
    prompt_tokens INT DEFAULT 0,
    completion_tokens INT DEFAULT 0,
    total_tokens INT DEFAULT 0,
    
    -- Karma 结算
    karma_settled BIGINT DEFAULT 0,    -- 本次交换结算的 Karma 数量
    
    -- 状态
    status VARCHAR(20) DEFAULT 'INITIATED', -- 'INITIATED', 'STREAMING', 'COMPLETED', 'FAILED', 'DISPUTED'
    
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    completed_at TIMESTAMP WITH TIME ZONE
);

-- ============================================================
-- 5. Karma Ledger (Karma 流水审计表)
-- 不可篡改的全量积分变动链
-- ============================================================
CREATE TABLE karma_ledger (
    ledger_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    peer_id UUID REFERENCES peers(peer_id),
    
    event_type VARCHAR(30) NOT NULL, 
    -- 'SEED_EARN'     : 做种赚取
    -- 'LEECH_SPEND'   : 吸血消耗
    -- 'NEWBIE_BONUS'   : 新手赠送
    -- 'PENALTY'        : 作弊罚没
    -- 'PROBE_REWARD'   : 探针验证奖励
    
    karma_amount BIGINT NOT NULL,       -- 正数=收入，负数=支出
    balance_after BIGINT NOT NULL,      -- 变动后余额快照
    
    related_swap_id UUID REFERENCES swaps(swap_id),
    model_name VARCHAR(100),
    note TEXT,                           -- 备注说明
    
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- ============================================================
-- 6. Disputes (争议与探针仲裁表)
-- ============================================================
CREATE TABLE disputes (
    dispute_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    swap_id UUID REFERENCES swaps(swap_id),
    reporter_id UUID REFERENCES peers(peer_id),
    
    reason VARCHAR(255) NOT NULL,  -- 'probe_failed', 'model_mismatch', 'timeout', 'fake_stream'
    
    -- 探针证据
    probe_id VARCHAR(100),
    probe_evidence TEXT,
    
    status VARCHAR(20) DEFAULT 'OPENED',  -- 'OPENED', 'RULING', 'CLOSED'
    verdict VARCHAR(20),                   -- 'REPORTER_WINS', 'NODE_WINS'
    
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    resolved_at TIMESTAMP WITH TIME ZONE
);

-- ============================================================
-- 7. Sessions (登录会话表)
-- ============================================================
CREATE TABLE sessions (
    session_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    peer_id UUID REFERENCES peers(peer_id) ON DELETE CASCADE,
    token_hash VARCHAR(256) NOT NULL,
    device_info TEXT,
    expires_at TIMESTAMP WITH TIME ZONE NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- ============================================================
-- 8. P2P Share Sessions (共享会话表)
-- ============================================================
CREATE TABLE p2p_share_sessions (
    share_session_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    requester_peer_id UUID NOT NULL REFERENCES peers(peer_id) ON DELETE CASCADE,
    provider_peer_id UUID NOT NULL REFERENCES peers(peer_id) ON DELETE CASCADE,
    requested_model VARCHAR(100) NOT NULL REFERENCES model_tiers(model_name),
    matched_node_id UUID REFERENCES seeder_nodes(node_id),
    policy_version VARCHAR(64) NOT NULL,
    status VARCHAR(20) NOT NULL DEFAULT 'MATCHED', -- 'MATCHED', 'CONNECTING', 'STREAMING', 'COMPLETED', 'FAILED', 'EXPIRED'
    started_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMP WITH TIME ZONE,
    ended_at TIMESTAMP WITH TIME ZONE
);

-- ============================================================
-- 9. P2P Session Participants (共享会话匿名身份映射表)
-- ============================================================
CREATE TABLE p2p_session_participants (
    participant_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    share_session_id UUID NOT NULL REFERENCES p2p_share_sessions(share_session_id) ON DELETE CASCADE,
    peer_id UUID NOT NULL REFERENCES peers(peer_id) ON DELETE CASCADE,
    role VARCHAR(20) NOT NULL, -- 'requester' | 'provider'
    internal_actor_id VARCHAR(64) NOT NULL,
    session_alias VARCHAR(64) NOT NULL,
    alias_epoch VARCHAR(16) NOT NULL, -- YYYYMMDD
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    expires_at TIMESTAMP WITH TIME ZONE,
    UNIQUE (share_session_id, role),
    UNIQUE (session_alias)
);

-- ============================================================
-- 10. Matching Policy Configs (匹配策略配置表)
-- ============================================================
CREATE TABLE matching_policy_configs (
    policy_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    version VARCHAR(64) NOT NULL UNIQUE,
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    weights_json JSONB NOT NULL,
    thresholds_json JSONB NOT NULL,
    geo_strategy VARCHAR(32) NOT NULL DEFAULT 'region-first',
    rollout_notes TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

INSERT INTO matching_policy_configs (version, enabled, weights_json, thresholds_json, geo_strategy, rollout_notes) VALUES
(
    'v1-default',
    TRUE,
    '{
      "model_fit": 0.40,
      "reputation": 0.30,
      "latency": 0.15,
      "geo": 0.05,
      "model_contribution": 0.10,
      "ratio_penalty": 0.35
    }'::jsonb,
    '{
      "min_reputation": 1000,
      "max_latency_ms": 3000,
      "require_model_support": true
    }'::jsonb,
    'region-first',
    'Seed default weighted policy for anonymous P2P matching'
);

-- ============================================================
-- 索引
-- ============================================================
CREATE INDEX idx_peers_email ON peers(email);
CREATE INDEX idx_peers_google_sub ON peers(google_sub);
CREATE INDEX idx_seeder_nodes_status ON seeder_nodes(status);
CREATE INDEX idx_seeder_nodes_model ON seeder_nodes(model_name);
CREATE INDEX idx_seeder_nodes_peer ON seeder_nodes(peer_id);
CREATE INDEX idx_swaps_seeder ON swaps(seeder_id);
CREATE INDEX idx_swaps_leecher ON swaps(leecher_id);
CREATE INDEX idx_swaps_status ON swaps(status);
CREATE INDEX idx_karma_ledger_peer ON karma_ledger(peer_id);
CREATE INDEX idx_karma_ledger_type ON karma_ledger(event_type);
CREATE INDEX idx_sessions_peer ON sessions(peer_id);
CREATE INDEX idx_p2p_share_sessions_requester ON p2p_share_sessions(requester_peer_id);
CREATE INDEX idx_p2p_share_sessions_provider ON p2p_share_sessions(provider_peer_id);
CREATE INDEX idx_p2p_share_sessions_status ON p2p_share_sessions(status);
CREATE INDEX idx_p2p_session_participants_session ON p2p_session_participants(share_session_id);
CREATE INDEX idx_p2p_session_participants_peer ON p2p_session_participants(peer_id);
CREATE INDEX idx_p2p_session_participants_alias_epoch ON p2p_session_participants(alias_epoch);
CREATE INDEX idx_matching_policy_configs_enabled ON matching_policy_configs(enabled);

-- ============================================================
-- 11. Provider Channels (多模型渠道配置表)
-- ============================================================
CREATE TABLE provider_channels (
    channel_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    owner_peer_id UUID REFERENCES peers(peer_id) ON DELETE CASCADE,
    name VARCHAR(100) NOT NULL,
    vendor_type VARCHAR(50) NOT NULL,
    base_url TEXT,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE', -- 'ACTIVE', 'DISABLED'
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (owner_peer_id, name)
);

-- ============================================================
-- 12. Channel Models (渠道模型声明层)
-- ============================================================
CREATE TABLE channel_models (
    channel_model_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    channel_id UUID NOT NULL REFERENCES provider_channels(channel_id) ON DELETE CASCADE,
    model_name VARCHAR(100) NOT NULL REFERENCES model_tiers(model_name),
    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (channel_id, model_name)
);

-- ============================================================
-- 13. Model Accounts (模型账号池)
-- ============================================================
CREATE TABLE model_accounts (
    model_account_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    channel_model_id UUID NOT NULL REFERENCES channel_models(channel_model_id) ON DELETE CASCADE,
    account_label VARCHAR(100) NOT NULL,
    credential_ref TEXT NOT NULL,
    quota_limit BIGINT DEFAULT 0,
    quota_used BIGINT DEFAULT 0,
    balance_available BIGINT DEFAULT 0,
    status VARCHAR(20) NOT NULL DEFAULT 'ACTIVE', -- 'ACTIVE', 'DISABLED', 'INVALID', 'COOLDOWN'
    last_health_state VARCHAR(30),
    last_failure_type VARCHAR(50),
    last_failure_reason TEXT,
    failure_count INT NOT NULL DEFAULT 0,
    last_failed_at TIMESTAMP WITH TIME ZONE,
    last_success_at TIMESTAMP WITH TIME ZONE,
    circuit_open_until TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (channel_model_id, account_label)
);

-- ============================================================
-- 14. Route Chain Entries (物化顺序链)
-- ============================================================
CREATE TABLE route_chain_entries (
    route_entry_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    channel_id UUID NOT NULL REFERENCES provider_channels(channel_id) ON DELETE CASCADE,
    position INT NOT NULL,
    channel_model_id UUID NOT NULL REFERENCES channel_models(channel_model_id) ON DELETE CASCADE,
    model_account_id UUID NOT NULL REFERENCES model_accounts(model_account_id) ON DELETE CASCADE,
    is_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    on_failure_action VARCHAR(30) NOT NULL DEFAULT 'NEXT', -- 'NEXT', 'STOP'
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (channel_id, position)
);

-- ============================================================
-- 15. Route Switch Logs (切换与提示日志)
-- ============================================================
CREATE TABLE route_switch_logs (
    switch_log_id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    request_id VARCHAR(100) NOT NULL,
    channel_id UUID NOT NULL REFERENCES provider_channels(channel_id) ON DELETE CASCADE,
    route_entry_id UUID REFERENCES route_chain_entries(route_entry_id) ON DELETE SET NULL,
    from_route_entry_id UUID REFERENCES route_chain_entries(route_entry_id) ON DELETE SET NULL,
    to_route_entry_id UUID REFERENCES route_chain_entries(route_entry_id) ON DELETE SET NULL,
    attempt_no INT NOT NULL DEFAULT 0,
    result VARCHAR(30) NOT NULL, -- 'SUCCESS', 'SWITCHED', 'STOPPED', 'SKIPPED'
    failure_type VARCHAR(50),
    failure_reason TEXT,
    notice_status VARCHAR(20) NOT NULL DEFAULT 'PENDING', -- 'PENDING', 'SENT', 'FAILED', 'SKIPPED'
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- 16. Notification Preferences (提醒偏好)
CREATE TABLE notification_preferences (
    owner_peer_id UUID PRIMARY KEY REFERENCES peers(peer_id) ON DELETE CASCADE,
    popup_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    sound_enabled BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX idx_provider_channels_owner ON provider_channels(owner_peer_id);
CREATE INDEX idx_provider_channels_status ON provider_channels(status);
CREATE INDEX idx_channel_models_channel ON channel_models(channel_id);
CREATE INDEX idx_channel_models_model ON channel_models(model_name);
CREATE INDEX idx_model_accounts_channel_model ON model_accounts(channel_model_id);
CREATE INDEX idx_model_accounts_status ON model_accounts(status);
CREATE INDEX idx_model_accounts_health ON model_accounts(last_health_state, circuit_open_until);
CREATE INDEX idx_route_chain_entries_channel ON route_chain_entries(channel_id);
CREATE INDEX idx_route_chain_entries_account ON route_chain_entries(model_account_id);
CREATE INDEX idx_route_switch_logs_request ON route_switch_logs(request_id);
CREATE INDEX idx_route_switch_logs_channel ON route_switch_logs(channel_id);
CREATE INDEX idx_notification_preferences_updated ON notification_preferences(updated_at);
CREATE UNIQUE INDEX uniq_matching_policy_single_active ON matching_policy_configs(enabled) WHERE enabled = TRUE;
