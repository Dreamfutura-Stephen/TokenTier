# TokenTier 1.1 Version Notes

## Version Focus

TokenTier 1.1 moves the product direction beyond a simple API configuration panel. This version establishes the foundation for an agent calling strategy layer, multi-tool adapters, provider health routing, and safer desktop configuration writes.

## 修改项

- Agent strategy routing now separates tool-safe model names from upstream model names, allowing tools with strict model-name requirements to call through TokenTier without receiving incompatible model IDs.
- Provider route execution now records failure type, failure reason, health state, failure count, and circuit-breaker recovery windows.
- Route failure classification now recognizes insufficient balance, quota exhaustion, rate limits, authentication failures, provider errors, network failures, and timeout classes more explicitly.
- The SQL route schema and migrations now include provider health and circuit-breaker fields on model accounts.
- Desktop agent configuration injection now uses backup, validated read, atomic write, and rollback safeguards instead of direct file overwrite.
- The Agents page now shows adapter metadata, including connection mode, write mode, supported protocols, config path, and model-config capability.
- The local Tauri proxy strategy resolution now honors adapter defaults for tools that must use fixed tool-side model names.

## 补充项

- Added an `AgentToolAdapter` metadata model with:
  - `configPath`
  - `protocols`
  - `supportsModelConfig`
  - `launchCommand`
  - `writeMode`
  - `connectionMode`
  - `requiredFields`
  - default tool-safe model examples
- Added built-in adapters for ClaudeCode, ClaudeCode Desktop, Cursor, Codex, Codex Desktop, VS Code, OpenCode, OpenClaw, Windsurf, Hermes Agent, and Hermes Desktop.
- Added regression coverage for:
  - balance-insufficient classification
  - open-circuit route skipping
  - half-open recovery after cooldown
  - circuit opening after repeated transient failures
  - success-driven health reset
- Added UI store support for loading adapter metadata from Tauri with browser fallback metadata.
- Added schema-level indexes for model account health lookups.

## Verification

- `go test ./...` passed in `backend`.
- `npm run build` passed in `desktop/ui`.
- `cargo check` passed in `desktop/src-tauri` with existing unused-code warnings.
- `git diff --check` passed for the changed source files.

## Known Gaps

- `npm run lint` still fails on pre-existing React lint issues in Gateway, Models, Pet, Settings, Stats, and Workbench pages.
- Codex TOML writing is intentionally not enabled yet; the adapter metadata and backup boundary are present, but TOML mutation should wait for a structured TOML parser path.
- Circuit-breaker thresholds are currently conservative defaults and should be connected to explicit provider health probes in a later version.
