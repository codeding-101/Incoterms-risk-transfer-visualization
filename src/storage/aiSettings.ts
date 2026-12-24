export type AiProviderPreset = 'ollama' | 'openai' | 'deepseek' | 'custom'

export interface AiExtractorSettings {
  preset: AiProviderPreset
  endpointUrl: string
  model: string
  apiKey: string
  /** When false, API key stays in memory only and is never written to localStorage. */
  rememberKeyLocally: boolean
}

const SETTINGS_KEY = 'freightlint:ai-settings:v1'

export const AI_PROVIDER_PRESETS: Record<
  AiProviderPreset,
  { labelZh: string; labelEn: string; endpointUrl: string; defaultModel: string; requiresKey: boolean }
> = {
  ollama: {
    labelZh: '本机 Ollama（100% 离线隐私推荐）',
    labelEn: 'Local Ollama (100% Offline Privacy)',
    endpointUrl: 'http://localhost:11434/v1/chat/completions',
    defaultModel: 'qwen2.5vl:7b',
    requiresKey: false,
  },
  deepseek: {
    labelZh: 'DeepSeek API（自带 Key）',
    labelEn: 'DeepSeek API (BYOK)',
    endpointUrl: 'https://api.deepseek.com/v1/chat/completions',
    defaultModel: 'deepseek-chat',
    requiresKey: true,
  },
  openai: {
    labelZh: 'OpenAI API（自带 Key · 支持图片视觉）',
    labelEn: 'OpenAI API (BYOK · Vision)',
    endpointUrl: 'https://api.openai.com/v1/chat/completions',
    defaultModel: 'gpt-4o-mini',
    requiresKey: true,
  },
  custom: {
    labelZh: '自定义 OpenAI 兼容接口',
    labelEn: 'Custom OpenAI-Compatible Endpoint',
    endpointUrl: 'http://localhost:8000/v1/chat/completions',
    defaultModel: 'custom-model',
    requiresKey: false,
  },
}

export const DEFAULT_AI_SETTINGS: AiExtractorSettings = {
  preset: 'ollama',
  endpointUrl: AI_PROVIDER_PRESETS.ollama.endpointUrl,
  model: AI_PROVIDER_PRESETS.ollama.defaultModel,
  apiKey: '',
  rememberKeyLocally: false,
}

export function loadAiSettings(): AiExtractorSettings {
  try {
    if (typeof globalThis === 'undefined' || !('localStorage' in globalThis) || !globalThis.localStorage) {
      return { ...DEFAULT_AI_SETTINGS }
    }
    const raw = globalThis.localStorage.getItem(SETTINGS_KEY)
    if (!raw) return { ...DEFAULT_AI_SETTINGS }
    const parsed = JSON.parse(raw) as Partial<AiExtractorSettings>
    return {
      ...DEFAULT_AI_SETTINGS,
      ...parsed,
    }
  } catch {
    return { ...DEFAULT_AI_SETTINGS }
  }
}

export function saveAiSettings(settings: AiExtractorSettings): void {
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      const toPersist: AiExtractorSettings = {
        ...settings,
        apiKey: settings.rememberKeyLocally ? settings.apiKey : '',
      }
      globalThis.localStorage.setItem(SETTINGS_KEY, JSON.stringify(toPersist))
    }
  } catch {
    // Ignore storage errors
  }
}
