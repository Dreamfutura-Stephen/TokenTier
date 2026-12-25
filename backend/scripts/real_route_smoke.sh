#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:8080}"
EMAIL="${EMAIL:-ralph-smoke@example.com}"
CHANNEL_NAME="${CHANNEL_NAME:-OpenAI 官方渠道}"
MODEL_NAME="${MODEL_NAME:-gpt-4o-mini}"
CREDENTIAL_ENV="${CREDENTIAL_ENV:-OPENAI_API_KEY}"

echo "== Request OTP =="
curl -sS -X POST "${BASE_URL}/auth/otp/request" \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"${EMAIL}\"}" >/dev/null

echo "== Verify OTP (dev code 123456) =="
VERIFY_JSON="$(curl -sS -X POST "${BASE_URL}/auth/otp/verify" \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"${EMAIL}\",\"code\":\"123456\"}")"
TOKEN="$(printf '%s' "${VERIFY_JSON}" | python3 -c 'import json,sys; print(json.load(sys.stdin)["token"])')"

echo "== Upsert route config =="
curl -sS -X PUT "${BASE_URL}/routing/channels/${CHANNEL_NAME}/config" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H 'Content-Type: application/json' \
  -d "{
    \"vendor_type\": \"OPENAI\",
    \"base_url\": \"https://api.openai.com\",
    \"status\": \"ACTIVE\",
    \"models\": [
      {
        \"model_name\": \"${MODEL_NAME}\",
        \"is_enabled\": true,
        \"accounts\": [
          {
            \"account_label\": \"primary\",
            \"credential_ref\": \"env:${CREDENTIAL_ENV}\",
            \"quota_limit\": 0,
            \"quota_used\": 0,
            \"balance_available\": 1,
            \"status\": \"ACTIVE\"
          }
        ]
      }
    ],
    \"route_chain\": [
      {
        \"position\": 1,
        \"model_name\": \"${MODEL_NAME}\",
        \"account_label\": \"primary\",
        \"is_enabled\": true,
        \"on_failure_action\": \"NEXT\"
      }
    ]
  }" >/dev/null

echo "== Execute routed chat completion =="
curl -sS -X POST "${BASE_URL}/v1/grokbuild/chat/completions" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H 'Content-Type: application/json' \
  -d "{
    \"model\": \"${MODEL_NAME}\",
    \"messages\": [
      {\"role\":\"user\",\"content\":\"Reply with ok\"}
    ]
  }"

echo
echo "Smoke test finished. Ensure ${CREDENTIAL_ENV} is set in the API process environment."
