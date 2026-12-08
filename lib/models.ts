export interface ModelConfigItem {
  id: string;
  name: string;
  role: 'default' | 'best' | 'other' | 'voice' | 'voice_fallback';
}

export const DEFAULT_TEXT_MODEL_ID = 'gemini-3.8-flash';
export const BEST_TEXT_MODEL_ID = 'gemini-4-hydrogen';

export const TEXT_MODELS: readonly ModelConfigItem[] = [
  {
    id: 'gemini-3.8-flash',
    name: 'Gemini 3.8 Flash',
    role: 'default',
  },
  {
    id: 'gemini-4-hydrogen',
    name: 'Gemini 4 Hydrogen',
    role: 'best',
  },
  {
    id: 'gemini-3.6-flash',
    name: 'Gemini 3.6 Flash',
    role: 'other',
  },
  {
    id: 'gemini-3.5-flash',
    name: 'Gemini 3.5 Flash',
    role: 'other',
  },
  {
    id: 'gemini-3.5-flash-lite',
    name: 'Gemini 3.5 Flash Lite',
    role: 'other',
  },
  {
    id: 'gemini-3.1-flash-lite',
    name: 'Gemini 3.1 Flash Lite',
    role: 'other',
  },
] as const;

export const VOICE_MODEL_ID = 'gemini-3.8-flash-tts';
export const VOICE_FALLBACK_MODEL_ID = 'gemini-3.1-flash-tts-preview';
export const TRANSCRIBE_MODEL_ID = 'gemini-3.5-transcribe';

export interface TtsVoiceOption {
  id: string;
  label: string;
  tone: string;
}

export const DEFAULT_TTS_VOICE_ID = 'Kore';

export const TTS_VOICES: readonly TtsVoiceOption[] = [
  { id: 'Kore', label: 'Kore', tone: 'স্পষ্ট ও ভারসাম্যপূর্ণ' },
  { id: 'Puck', label: 'Puck', tone: 'প্রাণবন্ত ও উজ্জ্বল' },
  { id: 'Charon', label: 'Charon', tone: 'গভীর ও শান্ত' },
  { id: 'Zephyr', label: 'Zephyr', tone: 'কোমল ও সাবলীল' },
  { id: 'Fenrir', label: 'Fenrir', tone: 'জোরালো ও গম্ভীর' },
] as const;

export const VOICE_MODELS: readonly ModelConfigItem[] = [
  {
    id: 'gemini-3.8-flash-tts',
    name: 'Gemini 3.8 Flash TTS',
    role: 'voice',
  },
  {
    id: 'gemini-3.1-flash-tts-preview',
    name: 'Gemini 3.1 Flash TTS Preview',
    role: 'voice_fallback',
  },
] as const;

export const TRANSCRIBE_MODELS: readonly ModelConfigItem[] = [
  {
    id: 'gemini-3.5-transcribe',
    name: 'Gemini 3.5 Transcribe',
    role: 'other',
  },
] as const;

export const ALL_CONFIGURED_MODELS: readonly ModelConfigItem[] = [
  ...TEXT_MODELS,
  ...VOICE_MODELS,
  ...TRANSCRIBE_MODELS,
];

/**
 * Strips the `models/` prefix returned by the Gemini REST API so model IDs
 * match our configuration identifiers directly.
 */
export function normalizeGeminiModelId(rawName: string): string {
  return rawName.replace(/^models\//, '').trim();
}
