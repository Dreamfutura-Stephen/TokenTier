#!/usr/bin/env bash
set -euo pipefail

BASE_URL="${BASE_URL:-http://localhost:18080}"
EMAIL="${EMAIL:-ralph-failover@example.com}"
CHANNEL_NAME="${CHANNEL_NAME:-OpenAI 官方渠道}"
MODEL_NAME="${MODEL_NAME:-google/gemma-4-31b-it:free}"
VALID_CREDENTIAL_ENV="${VALID_CREDENTIAL_ENV:-OPENROUTER_API_KEY}"
INVALID_CREDENTIAL_ENV="${INVALID_CREDENTIAL_ENV:-OPENROUTER_API_KEY_MISSING}"
CHANNEL_PATH="$(python3 -c 'import sys, urllib.parse; print(urllib.parse.quote(sys.argv[1]))' "${CHANNEL_NAME}")"

echo "== Request OTP =="
curl -sS -X POST "${BASE_URL}/auth/otp/request" \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"${EMAIL}\"}" >/dev/null

echo "== Verify OTP =="
VERIFY_JSON="$(curl -sS -X POST "${BASE_URL}/auth/otp/verify" \
  -H 'Content-Type: application/json' \
  -d "{\"email\":\"${EMAIL}\",\"code\":\"123456\"}")"
TOKEN="$(printf '%s' "${VERIFY_JSON}" | python3 -c 'import json,sys; print(json.load(sys.stdin)["token"])')"

echo "== Configure two ordered accounts =="
curl -sS -X PUT "${BASE_URL}/routing/channels/${CHANNEL_PATH}/config" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H 'Content-Type: application/json' \
  -d "{
    \"vendor_type\": \"OPENAI\",
    \"base_url\": \"https://openrouter.ai/api/v1\",
    \"status\": \"ACTIVE\",
    \"models\": [
      {
        \"model_name\": \"${MODEL_NAME}\",
        \"is_enabled\": true,
        \"accounts\": [
          {
            \"account_label\": \"broken-first\",
            \"credential_ref\": \"env:${INVALID_CREDENTIAL_ENV}\",
            \"quota_limit\": 0,
            \"quota_used\": 0,
            \"balance_available\": 1,
            \"status\": \"ACTIVE\"
          },
          {
            \"account_label\": \"working-second\",
            \"credential_ref\": \"env:${VALID_CREDENTIAL_ENV}\",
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
        \"account_label\": \"broken-first\",
        \"is_enabled\": true,
        \"on_failure_action\": \"NEXT\"
      },
      {
        \"position\": 2,
        \"model_name\": \"${MODEL_NAME}\",
        \"account_label\": \"working-second\",
        \"is_enabled\": true,
        \"on_failure_action\": \"NEXT\"
      }
    ]
  }" >/dev/null

echo "== Execute routed request =="
CHAT_JSON="$(curl -sS -X POST "${BASE_URL}/v1/grokbuild/chat/completions" \
  -H "Authorization: Bearer ${TOKEN}" \
  -H 'Content-Type: application/json' \
  -d "{
    \"model\": \"${MODEL_NAME}\",
    \"messages\": [{\"role\":\"user\",\"content\":\"Reply with exactly ok\"}],
    \"stream\": false
  }")"
REQUEST_ID="$(printf '%s' "${CHAT_JSON}" | python3 -c 'import json,sys; print(json.load(sys.stdin)["request_id"])')"
printf '%s' "${CHAT_JSON}"
echo

echo "== Query switch logs for request =="
curl -sS "${BASE_URL}/routing/switch-logs?request_id=${REQUEST_ID}&limit=10" \
  -H "Authorization: Bearer ${TOKEN}"
echo
echo "Failover smoke finished. Expected: first account fails, second account succeeds, switch log is present."
