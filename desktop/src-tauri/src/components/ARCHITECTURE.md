# TokenNet Component System Architecture

## Design Principles

1. **Complete Isolation**: Each component runs as an independent process
2. **Zero Coupling**: No code dependencies between components and main app
3. **Standard Interface**: All components implement the same `Component` trait
4. **Hot Upgradable**: Components can be updated independently
5. **Auto Recovery**: Process supervisor monitors and restarts failed components

## Component Hierarchy

```
tokennet_components/
├── types.rs           # Core trait definitions and types
├── base.rs            # BaseComponent with common functionality
├── supervisor.rs      # ProcessSupervisor for lifecycle management
├── manager.rs         # ComponentManager for registry and orchestration
├── gateway/           # CLIProxyAPIPlus (built-in)
│   └── mod.rs
├── llama-engine/      # LLama.cpp (optional)
│   └── mod.rs
└── mod.rs             # Public API exports
```

## Data Flow

```
┌─────────────────────────────────────────────────────────────┐
│                    TokenNet Desktop App                      │
│                                                              │
│  ┌─────────────────────────────────────────────────────────┐│
│  │              Component Manager                           ││
│  │  · Registry: component_id → Component trait object       ││
│  │  · Lifecycle: initialize → start → stop → restart      ││
│  │  · Health: periodic health checks                      ││
│  │  · Events: broadcast component events                   ││
│  └────────────────────────┬────────────────────────────────┘│
│                           │                                  │
│  ┌────────────────────────┴────────────────────────────────┐│
│  │             Process Supervisor                        ││
│  │  · Watch: monitor process stdout/stderr               ││
│  │  · Restart: auto-restart on failure                   ││
│  │  · Health: HTTP endpoint polling                      ││
│  │  · Circuit Breaker: disable failing accounts          ││
│  └────────────────────────┬────────────────────────────────┘│
│                           │                                  │
│              ┌────────────┴────────────┐                     │
│              │     IPC / HTTP          │                     │
│              │  (no shared memory)     │                     │
└──────────────┼─────────────────────────┼─────────────────────┘
               │                         │
┌──────────────┼─────────────────────────┼─────────────────────┐
│              ▼                         ▼                     │
│  ┌──────────────────┐      ┌──────────────────┐             │
│  │   Gateway        │      │  LlamaEngine     │             │
│  │   Process        │      │  Process         │             │
│  │                  │      │                  │             │
│  │  Port: 8765      │      │  Port: 8080      │             │
│  │  Protocol: HTTP  │      │  Protocol: HTTP  │             │
│  │  Binary: Go      │      │  Binary: C++     │             │
│  │                  │      │                  │             │
│  │  · OAuth proxy   │      │  · Local LLM     │             │
│  │  · Account mgmt  │      │  · GGUF models   │             │
│  │  · Fallback      │      │  · Inference     │             │
│  └──────────────────┘      └──────────────────┘             │
│                                                              │
│  Data Storage (per-component):                               │
│  ~/.tokennet/gateway/         ~/.tokennet/llama-engine/       │
│  ├── accounts/                ├── models/                     │
│  ├── config.yaml              ├── config.yaml                 │
│  ├── fallback-rules.yaml      └── logs/                       │
│  └── logs/                                                    │
└─────────────────────────────────────────────────────────────┘
```

## Key Design Decisions

### 1. Why Separate Processes?

- **Fault Isolation**: One component crash doesn't affect others
- **Resource Management**: OS-level CPU/memory limits per process
- **Independent Upgrades**: Update one component without restarting others
- **Language Freedom**: Components can be written in any language

### 2. Why Trait-Based Design?

```rust
#[async_trait]
pub trait Component: Send + Sync {
    async fn initialize(&mut self, config: ComponentConfig) -> Result<(), ComponentError>;
    async fn start(&mut self) -> Result<(), ComponentError>;
    async fn stop(&mut self) -> Result<(), ComponentError>;
    async fn health(&self) -> Result<HealthReport, ComponentError>;
    // ...
}
```

- **Uniform Interface**: All components behave the same way
- **Dynamic Dispatch**: Runtime component selection
- **Extensibility**: Easy to add new component types

### 3. Why Built-in vs Optional?

| Component | Type | Reason |
|-----------|------|--------|
| Gateway | Built-in | Core functionality, always needed |
| LlamaEngine | Optional | Requires manual setup (models, llama.cpp install) |

## Fallback Strategy Implementation

### Account-Level Fallback

```
Request with X-Agent-ID: "coding-assistant"
         │
         ▼
┌─────────────────────┐
│ 1. Parse Fallback   │
│    Rules            │
└──────────┬──────────┘
           │
           ▼
┌─────────────────────┐
│ 2. Select Initial   │
│    Account          │
│  anthropic-pool     │
│  → claude-team-1    │
└──────────┬──────────┘
           │
           ▼
┌─────────────────────┐
│ 3. Forward Request  │
│    (Same Model)     │
│  claude-3-5-sonnet  │
└──────────┬──────────┘
           │
    ┌──────┴──────┐
    ▼             ▼
 [Success]    [Failed]
    │             │
    ▼             ▼
 Return      ┌──────────────────┐
 Response    │ 4. Switch to     │
             │    Next Account    │
             │  anthropic-pool   │
             │  → claude-team-2  │
             └────────┬───────────┘
                      │
                      ▼
             ┌──────────────────┐
             │ 5. Retry with    │
             │    Same Model      │
             │  claude-3-5-sonnet│
             └────────┬───────────┘
                      │
               ┌──────┴──────┐
               ▼             ▼
            [Success]    [Failed]
               │             │
               ▼             ▼
         Return        ┌──────────────────┐
         Response      │ 6. Exhausted     │
                      │    All Accounts  │
                      │  → Return Error  │
                      └──────────────────┘
```

## Process Supervision

### Restart Policy

```rust
RestartPolicy {
    auto_restart: true,
    max_restarts: 5,
    restart_delay_secs: 5,
    reset_window_secs: 300,  // Reset counter after 5 minutes
}
```

### Health Check

```rust
HealthCheckConfig {
    enabled: true,
    interval_secs: 30,
    timeout_secs: 10,
    failure_threshold: 3,   // Mark unhealthy after 3 failures
    success_threshold: 2,     // Mark healthy after 2 successes
}
```

## Configuration Hot-Reload

```rust
// Watch config files for changes
let watcher = notify::recommended_watcher(move |res| {
    match res {
        Ok(event) => {
            // Validate new config
            // Atomically swap routing table
            // Notify components to reload
        }
        Err(e) => error!("Watch error: {:?}", e),
    }
})?;
```

## Security Considerations

1. **Credential Storage**: OAuth tokens stored in component-specific directories
2. **API Authentication**: Management API protected by secret key
3. **Network Isolation**: Components bind to 127.0.0.1 only
4. **No Shared Memory**: All communication via HTTP/IPC

## Performance Characteristics

| Metric | Gateway | LlamaEngine |
|--------|---------|-------------|
| Startup Time | < 1s | 5-30s (model loading) |
| Memory Usage | ~50MB | 4-48GB (depends on model) |
| CPU Usage | Low | High (inference) |
| Network I/O | High | Low |

## Future Extensions

### Planned Components

- **Ollama**: Alternative local LLM manager
- **vLLM**: High-throughput inference serving
- **SGLang**: Structured generation
- **TGI**: HuggingFace text generation inference

### Advanced Features

- **Distributed Mode**: Components on remote hosts
- **GPU Sharing**: Schedule multiple components on one GPU
- **Model Caching**: Share models between components
- **A/B Testing**: Route traffic to different component versions

## Testing Strategy

### Unit Tests

```rust
#[tokio::test]
async fn test_gateway_start_stop() {
    let (mut gateway, _) = create_default_gateway();
    let config = create_test_config();
    
    gateway.initialize(config).await.unwrap();
    gateway.start().await.unwrap();
    
    let health = gateway.health().await.unwrap();
    assert_eq!(health.status, HealthStatus::Healthy);
    
    gateway.stop().await.unwrap();
}
```

### Integration Tests

```rust
#[tokio::test]
async fn test_fallback_chain() {
    let manager = ComponentManager::new(temp_dir()).await.unwrap();
    
    // Setup accounts with intentional failures
    // Verify fallback to secondary account
    // Verify same model is preserved
}
```

## Migration from Monolithic

### Before (Monolithic)

```rust
// Gateway logic embedded in main app
fn chat_completion(request: Request) -> Response {
    let token = get_oauth_token();
    call_openai_api(token, request)
}
```

### After (Component)

```rust
// Gateway runs as separate process
async fn chat_completion(request: Request) -> Response {
    let gateway = manager.get_component("gateway").await?;
    let base_url = gateway.base_url().await;
    
    reqwest::post(format!("{}/v1/chat/completions", base_url))
        .json(&request)
        .send().await?
        .json().await?
}
```

## Contributing

To add a new component:

1. Create `components/your-component/mod.rs`
2. Implement `Component` trait
3. Register in `create_component_system()`
4. Add example config in `config/`
5. Update documentation

## References

- [CLIProxyAPI](https://github.com/luispater/CLIProxyAPI) - Gateway implementation
- [llama.cpp](https://github.com/ggerganov/llama.cpp) - Local inference
- [Tauri Sidecar](https://tauri.app/v1/guides/building/sidecar/) - Binary management
