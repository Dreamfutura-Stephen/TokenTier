import test from 'node:test'
import assert from 'node:assert/strict'
import { gatewayConfig, isManualGateway, supportsChatEndpoint } from '../src/lib/gatewaySetup.ts'

test('manual settings use the local placeholder and a client-specific path', () => {
  for (const key of ['workbuddy', 'codebuddy', 'qwen_code', 'aider', 'cline_vscode', 'continue_vscode', 'zed', 'cherry_studio']) {
    const setup = gatewayConfig(key, 'provider/chat-v2')
    const suffix = ['workbuddy', 'codebuddy'].includes(key) ? '/chat/completions' : ''
    assert.equal(setup.url, 'http://127.0.0.1:18080/v1/' + key + suffix)
    assert.equal(setup.apiKey, 'tokentier-local')
    if (setup.snippet) {
      assert.ok(setup.snippet.includes(setup.url))
      assert.ok(setup.snippet.includes('provider/chat-v2'))
      assert.ok(setup.snippet.includes(setup.apiKey))
    }
  }
  assert.equal(isManualGateway('copilot'), false)
  assert.equal(isManualGateway('toString'), false)
})

test('each template is specific to the client and handles the chosen model', () => {
  const id = 'deepseek-flash'
  const config = key => gatewayConfig(key, id).snippet
  assert.equal(JSON.parse(config('codebuddy')).id, id)
  assert.match(config('qwen_code'), /^qwen --auth-type openai .*--openai-base-url .*--model deepseek-flash$/)
  assert.match(config('aider'), /^aider .*--openai-api-base .*--model openai\/deepseek-flash$/)
  assert.match(config('continue_vscode'), /provider: openai[\s\S]*useResponsesApi: false/)
  for (const dangerous of ['a;ls', 'a\nwhoami', '$(id)', '--help', 'a&b', 'a%PATH%', '${{secrets.X}}']) {
    for (const key of ['qwen_code', 'aider', 'continue_vscode']) assert.equal(gatewayConfig(key, dangerous).snippet, undefined)
  }
})

test('chat endpoint eligibility rejects loops, embedded credentials and protocol mismatches', () => {
  for (const url of ['http://localhost:18080', 'http://127.1:18080/v1', 'http://0.0.0.0:18080', 'http://[::1]:18080',
    'https://somewhere.test/v1?key=x', 'https://a@b.test', 'https://a.test/#x', 'file:///tmp', 'https://a.test/anthropic/v1']) {
    assert.equal(supportsChatEndpoint('OpenAI', url), false, url)
  }
  assert.equal(supportsChatEndpoint('Anthropic', 'https://a.test/v1'), false)
  assert.equal(supportsChatEndpoint('Google', 'https://a.test/v1beta/openai/'), true)
  assert.equal(supportsChatEndpoint('OpenAI', 'https://api.deepseek.com/v1'), true)
})
