# TokenNet Component System Usage Guide

## Overview

The Component System provides a modular architecture for managing external services:

- **CLIProxyAPIPlus Gateway** (built-in): OAuth proxy for OpenAI, Anthropic, Gemini, etc.
- **LLamaEngine** (optional): Local LLM inference using llama.cpp
- **Future components**: Ollama, vLLM, etc.

## Quick Start

### 1. Initialize Component System

```rust
use tokennet_components::{ComponentManager, create_component_system};

#[tauri::command]
async fn init_components(app_handle: tauri::AppHandle) -> Result<(), String> {
    let base_dir = app_handle
        .path_resolver()
        .app_data_dir()
        .unwrap()
        .join("components");
    
    let (manager, mut event_rx) = create_component_system(&base_dir)
        .await
        .map_err(|e| e.to_string())?;
    
    // Store manager in app state
    app_handle.manage(manager);
    
    // Handle global events
    tokio::spawn(async move {
        while let Some((component_id, event)) = event_rx.recv().await {
            println!("Component {} event: {:?}", component_id, event);
        }
    });
    
    Ok(())
}
```

### 2. Start Components

```rust
#[tauri::command]
async fn start_gateway(
    manager: tauri::State<'_, ComponentManager>
) -> Result<(), String> {
    // Start the gateway component (built-in)
    manager.start_component("gateway").await
        .map_err(|e| e.to_string())?;
    
    Ok(())
}

#[tauri::command]
async fn start_llama_engine(
    manager: tauri::State<'_, ComponentManager>
) -> Result<(), String> {
    // Check if llama.cpp is installed
    if !manager.get_component("llama-engine").await.is_ok() {
        return Err("llama.cpp is not installed".to_string());
    }
    
    // Start llama-engine (requires model to be configured)
    manager.start_component("llama-engine").await
        .map_err(|e| e.to_string())?;
    
    Ok(())
}
```

### 3. Health Checks

```rust
#[tauri::command]
async fn check_health(
    manager: tauri::State<'_, ComponentManager>
) -> Result<serde_json::Value, String> {
    let health = manager.health_check_all().await;
    
    let result: serde_json::Value = health
        .iter()
        .map(|(id, report)| {
            (id.clone(), serde_json::json!({
                "status": format!("{:?}", report.status),
                "error": report.error,
                "timestamp": report.timestamp
            }))
        })
        .collect::<serde_json::Map<_, _>>()
        .into();
    
    Ok(result)
}
```

### 4. Use Gateway API

```rust
#[tauri::command]
async fn chat_completion(
    manager: tauri::State<'_, ComponentManager>,
    request: ChatRequest
) -> Result<ChatResponse, String> {
    // Get gateway base URL
    let gateway = manager.get_component("gateway").await
        .map_err(|e| e.to_string())?;
    
    let base_url = gateway.base_url().await;
    
    // Make request through gateway
    let client = reqwest::Client::new();
    let response = client
        .post(format!("{}/v1/chat/completions", base_url))
        .json(&request)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    
    let result: ChatResponse = response
        .json()
        .await
        .map_err(|e| e.to_string())?;
    
    Ok(result)
}
```

## Component Lifecycle

```
Uninitialized → Initialize(config) → Initialized
                                     ↓
                              Start() → Starting → Running
                                                          ↓
                                                   Stop() → Stopped
                                                          ↓
                                                   Restart() → Starting
```

## Configuration

### Gateway Configuration

Located at `~/.tokennet/gateway/config.yaml`:

```yaml
enabled: true
auto_start: true
log_level: info
host: 127.0.0.1
port: 8765

extra:
  auth_dir: ~/.tokennet/gateway/accounts
  fallback_rules: ~/.tokennet/gateway/fallback-rules.yaml
  max_retries: 3
  request_retry: 3
```

### Fallback Rules

Located at `~/.tokennet/gateway/fallback-rules.yaml`:

```yaml
version: "1.0"

account_pools:
  openai-pool:
    provider: openai
    accounts:
      - id: openai-prod-1
        weight: 50
      - id: openai-prod-2
        weight: 30
        backup_only: true

fallback_strategies:
  openai-strategy:
    match:
      providers: [openai]
    primary_pool: openai-pool
    fallback_chain:
      - level: 0
        type: pool
        pool_id: openai-pool
      - level: 1
        type: same_account_retry
        retry_count: 1
```

## Event Handling

```rust
// Subscribe to component events
let mut events = manager.subscribe("gateway").await?;

tokio::spawn(async move {
    while let Some(event) = events.recv().await {
        match event {
            ComponentEvent::Started => {
                println!("Gateway started");
            }
            ComponentEvent::Log { level, message } => {
                println!("[{:?}] {}", level, message);
            }
            ComponentEvent::Error(msg) => {
                eprintln!("Gateway error: {}", msg);
            }
            _ => {}
        }
    }
});
```

## Adding Custom Components

```rust
use tokennet_components::{Component, ComponentMetadata, ComponentConfig};

pub struct MyCustomComponent {
    base: BaseComponent,
}

#[async_trait]
impl Component for MyCustomComponent {
    async fn initialize(&mut self, config: ComponentConfig) -> Result<(), ComponentError> {
        // Initialize your component
        self.base.initialize(config).await?;
        Ok(())
    }
    
    async fn start(&mut self) -> Result<(), ComponentError> {
        // Start your component
        Ok(())
    }
    
    async fn stop(&mut self) -> Result<(), ComponentError> {
        // Stop your component
        Ok(())
    }
    
    // ... implement other required methods
}

// Register with manager
let (my_component, _) = MyCustomComponent::new();
manager.register(
    my_component.metadata().clone(),
    Arc::new(Mutex::new(Box::new(my_component)))
).await?;
```

## Best Practices

1. **Always check component health before use**
   ```rust
   let health = manager.health_check("gateway").await?;
   if health.status != HealthStatus::Healthy {
       return Err("Gateway not ready");
   }
   ```

2. **Handle component events properly**
   - Log all events for debugging
   - Alert on errors
   - Monitor health changes

3. **Use fallback strategies**
   - Configure multiple accounts
   - Set up proper fallback chains
   - Monitor account quota

4. **Resource management**
   - Set memory/CPU limits
   - Monitor disk usage
   - Clean up logs periodically

5. **Security**
   - Protect management API with secret key
   - Store credentials securely
   - Use HTTPS in production

## Troubleshooting

### Gateway won't start

1. Check if port 8765 is available
2. Verify binary exists in `~/.tokennet/gateway/bin/`
3. Check logs at `~/.tokennet/gateway/logs/`

### LlamaEngine not available

1. Install llama.cpp: `brew install llama.cpp`
2. Download a model to `~/.tokennet/llama-engine/models/`
3. Configure default_model in config

### Fallback not working

1. Verify fallback-rules.yaml syntax
2. Check account credentials in accounts directory
3. Monitor health status of each account
