# Real Route Testing

This server is now wired for a real end-to-end routing smoke test:

1. Log in through OTP.
2. Persist a channel/model/account/route-chain config for the authenticated user.
3. Call `/v1/{agent}/chat/completions`.
4. Let the ordered router attempt real upstream providers using the configured account chain.

## Prerequisites

- PostgreSQL and Redis running.
- API server running on `http://localhost:8080`.
- Real upstream credential exported into the API process environment.

Example:

```bash
export OPENAI_API_KEY="sk-..."
cd server
go run .
```

## One-command smoke test

```bash
cd server
BASE_URL=http://localhost:8080 \
EMAIL=ralph-smoke@example.com \
CREDENTIAL_ENV=OPENAI_API_KEY \
MODEL_NAME=gpt-4o-mini \
bash scripts/real_route_smoke.sh
```

## One-command failover smoke test

This validates ordered fallback for two accounts under the same model and then queries switch logs:

```bash
cd server
BASE_URL=http://localhost:18080 \
VALID_CREDENTIAL_ENV=OPENROUTER_API_KEY \
INVALID_CREDENTIAL_ENV=OPENROUTER_API_KEY_MISSING \
bash scripts/real_route_failover_smoke.sh
```

## What the script does

- Calls `/auth/otp/request`
- Calls `/auth/otp/verify` with dev code `123456`
- Uses the returned bearer token to `PUT /routing/channels/OpenAI 官方渠道/config`
- Sends one routed request to `/v1/grokbuild/chat/completions`

## Expected success shape

The response should include:

- upstream model response fields
- `request_id`
- `route.channel`
- `route.entry`
- `route.account`
- `route.model`
- `route.switches`

For failover requests, you can also query:

```bash
GET /routing/switch-logs?request_id=<request_id>&limit=10
```

Returned events include:

- `request_id`
- `channel_name`
- `route_entry_id`
- `model_name`
- `account_label`
- `result`
- `failure_type`
- `failure_reason`
- `from_route_entry_id`
- `to_route_entry_id`

## Notes

- `credential_ref` supports:
  - `env:OPENAI_API_KEY`
  - a direct literal key string
- For Anthropic-style channels, set `vendor_type` to `ANTHROPIC`.
- The authenticated user now owns the routing config; mock owner IDs are no longer used for routing APIs.
