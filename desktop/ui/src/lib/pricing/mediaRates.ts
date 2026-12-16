// Standard online rates, captured from the official price sheets via parseMediaSheet.
// Doubao in CNY, all other providers in USD. Token and character prices are per million.
export const mediaDate = '2026-12-16'
export const mediaFeeds = ['openai', 'doubao', 'byteplus'] as const
export type MediaFeed = typeof mediaFeeds[number]
export type MediaRates = Record<string, string>
export type MediaSheet = Record<string, MediaRates>
export const bundledMedia: Record<MediaFeed, MediaSheet> = {
  openai: {
    'gpt-image-2.6-sunburst': { imageIn: '8.00', imageOut: '30.00', imageCache: '2.00', textIn: '5.00', textCache: '1.25' },
    'gpt-image-2.6-flare': { imageIn: '8.00', imageOut: '30.00', imageCache: '2.00', textIn: '5.00', textCache: '1.25' },
    'gpt-image-2.5-sunburst': { imageIn: '8.00', imageOut: '30.00', imageCache: '2.00', textIn: '5.00', textCache: '1.25' },
    'gpt-image-2.5-flare': { imageIn: '8.00', imageOut: '30.00', imageCache: '2.00', textIn: '5.00', textCache: '1.25' },
    'gpt-image-2': { imageIn: '8.00', imageOut: '30.00', imageCache: '2.00', textIn: '5.00', textCache: '1.25' },
    'gpt-live-transcribe': { minute: '0.017' },
    'gpt-transcribe': { minute: '0.0045' },
    'gpt-4o-transcribe': { audioIn: '6.00', textIn: '2.50', textOut: '10.00' },
    'gpt-4o-mini-transcribe': { audioIn: '3.00', textIn: '1.25', textOut: '5.00' },
    'gpt-4o-transcribe-diarize': { audioIn: '6.00', textIn: '2.50', textOut: '10.00' },
    'whisper-1': { minute: '0.006' },
    'gpt-audio-1.5': { audioIn: '32.00', audioOut: '64.00', textIn: '2.50', textOut: '10.00' },
    'gpt-audio-mini': { audioIn: '10.00', audioOut: '20.00', textIn: '0.60', textOut: '2.40' },
    'gpt-audio': { audioIn: '32.00', audioOut: '64.00', textIn: '2.50', textOut: '10.00' },
    'gpt-4o-mini-tts': { audioOut: '12.00', textIn: '0.60' },
    'tts-1': { characters: '15.00' },
    'tts-1-hd': { characters: '30.00' },
  },
  doubao: {
    'doubao-seedance-2.5': { '480p': '70.00', '480pVideo': '42.00', '720p': '70.00', '720pVideo': '42.00', '1080p': '77.00', '1080pVideo': '46.00', '4k': '31.00', '4kVideo': '19.00' },
    'doubao-seedance-2.5-flash': { '480p': '46.00', '480pVideo': '28.00', '720p': '46.00', '720pVideo': '28.00' },
    'doubao-seedance-2.0': { '480p': '46.00', '480pVideo': '28.00', '720p': '46.00', '720pVideo': '28.00', '1080p': '51.00', '1080pVideo': '31.00', '4k': '26.00', '4kVideo': '16.00' },
    'doubao-seedance-2.0-fast': { '480p': '37.00', '480pVideo': '22.00', '720p': '37.00', '720pVideo': '22.00' },
    'doubao-seedance-2.0-mini': { '480p': '23.00', '480pVideo': '14.00', '720p': '23.00', '720pVideo': '14.00' },
    'doubao-seedream-5.5': { inputImage: '0.05', low: '0.13', medium: '0.23', high: '0.52' },
    'doubao-seedream-5.0-flash': { image: '0.12' },
    'doubao-seedream-4.0': { image: '0.20' },
  },
  byteplus: {
    'dreamina-seedance-2-6-261215': { '720p': '11.30', '1080p': '12.40', '4k': '5.00', '720pVideo': '6.80', '1080pVideo': '7.40', '4kVideo': '3.10' },
    'dreamina-seedance-2-6-flash-261215': { '720p': '7.40', '1080p': '8.20', '720pVideo': '4.50', '1080pVideo': '5.00' },
    'dreamina-seedance-2-5-flash-261115': { '480p': '7.00', '720p': '7.00', '480pVideo': '4.30', '720pVideo': '4.30' },
    'dreamina-seedance-2-5-260628': { '480p': '10.70', '720p': '10.70', '1080p': '11.70', '4k': '4.70', '480pVideo': '6.40', '720pVideo': '6.40', '1080pVideo': '7.00', '4kVideo': '2.90' },
    'dreamina-seedance-2-0-260128': { '480p': '7.00', '720p': '7.00', '1080p': '7.70', '4k': '4.00', '480pVideo': '4.30', '720pVideo': '4.30', '1080pVideo': '4.70', '4kVideo': '2.40' },
    'dreamina-seedance-2-0-fast-260128': { '480p': '5.60', '720p': '5.60', '480pVideo': '3.30', '720pVideo': '3.30' },
    'dreamina-seedance-2-0-mini-260615': { '480p': '3.50', '720p': '3.50', '480pVideo': '2.10', '720pVideo': '2.10' },
    'seedance-1-0-pro-250528': { '480p': '2.50', '720p': '2.50' },
    'seedance-1-0-pro-fast-251015': { '480p': '1', '720p': '1' },
    'dola-seedream-5-0-flash-260915': { image: '0.018' },
    'seedream-5-0-lite-260128': { image: '0.035' },
    'seedream-4-5-251128': { image: '0.04' },
    'seedream-4-0-250828': { image: '0.03' },
  },
}

// Archived image models and xAI model-card rates have no complete live table.
export const fixedMedia: Record<'openai' | 'xai', MediaSheet> = {
  openai: {
    'gpt-image-1': { textIn: '5', textCache: '1.25', imageIn: '10', imageCache: '2.50', imageOut: '40' },
    'gpt-image-1.5': { textIn: '5', textCache: '1.25', imageIn: '8', imageCache: '2', imageOut: '32' },
  },
  xai: {
    'grok-imagine-image': { inputImage: '0.002', image: '0.02' },
    'grok-imagine-video': { inputImage: '0.002', '480p': '0.05', '720p': '0.07' },
    'grok-imagine-video-1.5': { inputImage: '0.01', '480p': '0.08', '720p': '0.14', '1080p': '0.25' },
  },
}

// Only public model IDs are offered for new configurations. Keep version matching exact.
export const arkModels: Record<string, string> = {
  'doubao-seedance-2-5-260628': 'doubao-seedance-2.5',
  'doubao-seedance-2-5-flash-261115': 'doubao-seedance-2.5-flash',
  'doubao-seedance-2-0-260128': 'doubao-seedance-2.0',
  'doubao-seedance-2-0-fast-260128': 'doubao-seedance-2.0-fast',
  'doubao-seedance-2-0-mini-260615': 'doubao-seedance-2.0-mini',
  'doubao-seedream-5-5-261028': 'doubao-seedream-5.5',
  'doubao-seedream-5-0-flash-260915': 'doubao-seedream-5.0-flash',
  'doubao-seedream-4-0-260415': 'doubao-seedream-4.0',
}
