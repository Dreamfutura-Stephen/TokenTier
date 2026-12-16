import { parseOpenAI, parseAnthropic } from './standard.ts'
import { parseGemini } from './gemini.ts'
import { parseDeepSeek } from './deepseek.ts'
import { parseZai, parseMiniMax, parseGrok, parseMistral, parseBytePlus } from './vendorTables.ts'
import { parseQwen } from './qwen.ts'
import { parseMoonshot } from './moonshot.ts'

export const parsers = {
  openai: parseOpenAI, anthropic: parseAnthropic, deepseek: parseDeepSeek, google: parseGemini,
  zai: parseZai, minimax: parseMiniMax, moonshot: parseMoonshot, qwen: parseQwen,
  xai: parseGrok, mistral: parseMistral, byteplus: parseBytePlus,
}
