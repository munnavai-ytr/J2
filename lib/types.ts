export type AppScreen = 'home' | 'studio' | 'settings';

export type AspectRatio = '9:16' | '16:9' | '1:1';
export type Resolution = '720p' | '1080p';
export type VideoLength = '15s' | '30s' | '60s' | '180s';
export type VideoStyle = 'Minimal' | 'Bold' | 'Cinematic' | 'Explainer';
export type RenderEngine = 'Canvas';

export type MotionEnergy = 'calm' | 'balanced' | 'energetic';
export type SubtitleLookPreset = 'dark_pill' | 'minimal_bar' | 'accent_outline';

export interface ReferenceStyleColors {
  bgPrimary: string;
  bgSecondary: string;
  accent: string;
  textPrimary: string;
  highlightColor: string;
}

export type ReferenceAnalysisStage =
  | 'idle'
  | 'reading'
  | 'compressing'
  | 'uploading'
  | 'processing'
  | 'analyzing'
  | 'frames_fallback';

export interface ReferenceAnalysisProgress {
  stage: ReferenceAnalysisStage;
  percent?: number;
  detail?: string;
}

export interface ReferenceStyleProfile {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  sourceFileName?: string;
  sourceDurationSec?: number;
  analysisMethod: 'files_api' | 'video_inline' | 'frames_fallback' | 'manual';
  mappedStyle: VideoStyle;
  colors: ReferenceStyleColors;
  motionEnergy: MotionEnergy;
  pacingSec: {
    min: number;
    max: number;
  };
  preferredTransitions: SceneTransition[];
  preferredSubtitleLook: SubtitleLookPreset;
  matchedTraits: string[];
  unsupportedTraits: string[];
  notes?: string;
}

export interface ProjectOptions {
  voice: boolean;
  soundEffects: boolean;
  subtitles: boolean;
  smartText: boolean;
  aspectRatio: AspectRatio;
  resolution: Resolution;
  length: VideoLength;
  style: VideoStyle;
  engine: RenderEngine;
}

export type SceneTemplate =
  | 'kinetic_title'
  | 'bullet_list'
  | 'big_number'
  | 'quote'
  | 'bar_chart'
  | 'outro';

export type SceneTransition = 'fade' | 'slide' | 'zoom' | 'wipe';

export interface SceneBackground {
  kind: 'solid' | 'gradient' | 'radial';
  primary: string;
  secondary: string;
  accent?: string;
}

export interface SceneBarDatum {
  label: string;
  value: number;
}

export interface SceneTexts {
  headline: string;
  subtitle?: string;
  items?: string[];
  metricValue?: number;
  metricPrefix?: string;
  metricSuffix?: string;
  quoteAuthor?: string;
  bars?: SceneBarDatum[];
}

export interface ScenePlanItem {
  id: string;
  duration: number;
  template: SceneTemplate;
  background: SceneBackground;
  texts: SceneTexts;
  narration?: string;
  highlightWords?: string[];
  transition: SceneTransition;
}

export interface ScenePlan {
  version: 1;
  aspect: AspectRatio;
  fps: 30;
  style: VideoStyle;
  scenes: ScenePlanItem[];
  styleProfile?: ReferenceStyleProfile;
}

export interface ScenePlanValidationResult {
  plan: ScenePlan;
  warnings: string[];
}

export type PlanSource = 'sample' | 'generated';

export type VoiceMode = 'ai' | 'own';

export interface TranscriptSegment {
  startSec: number;
  endSec: number;
  text: string;
}

export interface SubtitleCue {
  startSec: number;
  endSec: number;
  text: string;
}

export interface AudioClipRecord {
  id: string;
  kind: 'tts' | 'own';
  projectId?: string;
  voiceName?: string;
  modelUsed?: string;
  textHash?: string;
  mimeType: string;
  bytes: ArrayBuffer;
  durationSec: number;
  createdAt: number;
}

export interface PreviousPlanSnapshot {
  scenePlan: ScenePlan;
  planSource: PlanSource;
  generatedWithModel?: string;
  targetLength?: VideoLength;
}

export interface VideoProject {
  id: string;
  title: string;
  script: string;
  options: ProjectOptions;
  scenePlan?: ScenePlan;
  planSource?: PlanSource;
  generatedWithModel?: string;
  previousPlanSnapshot?: PreviousPlanSnapshot;
  referenceStyle?: ReferenceStyleProfile;
  voiceMode?: VoiceMode;
  voiceName?: string;
  subtitleOffsetSec?: number;
  ownVoiceClipId?: string;
  ownVoiceDurationSec?: number;
  ownVoiceTranscript?: TranscriptSegment[];
  createdAt: number;
  updatedAt: number;
}

export type GenerationStage =
  | 'idle'
  | 'sending'
  | 'receiving'
  | 'checking'
  | 'ready'
  | 'error'
  | 'canceled';

export interface GenerationProgressState {
  stage: GenerationStage;
  activeModel: string | null;
  isRepair: boolean;
  message?: string;
  sectionIndex?: number;
  totalSections?: number;
}

export interface TtsProgressState {
  stage: 'idle' | 'generating' | 'waiting_rate_limit' | 'ready' | 'error' | 'canceled';
  completedClips: number;
  totalClips: number;
  activeModel: string | null;
  message?: string;
}

export type SfxKind = 'whoosh' | 'pop' | 'click' | 'riser' | 'impact';

export interface SfxEvent {
  timeSec: number;
  kind: SfxKind;
  gain: number;
}

export interface ScriptFitAssessment {
  status: 'ok' | 'too_short' | 'too_long';
  wordCount: number;
  targetSeconds: number;
  recommendedLength: VideoLength;
  message: string;
}

export type ModelAvailabilityMap = Record<string, boolean>;

export interface AppSettingsRecord {
  id: 'preferences';
  selectedTextModel: string;
  selectedVoiceModel: string;
  modelAvailability: ModelAvailabilityMap | null;
  lastKeyTestAt: number | null;
  lastKeyModelCount: number | null;
}

export type KeyTestStatus =
  | { state: 'idle' }
  | { state: 'testing' }
  | { state: 'valid'; modelCount: number; testedAt: number }
  | { state: 'invalid'; message: string }
  | { state: 'rate_limit'; message: string }
  | { state: 'offline'; message: string }
  | { state: 'error'; message: string };

export interface ExportCapabilities {
  checked: boolean;
  mp4Supported720p: boolean;
  mp4Supported1080p: boolean;
  aacSupported: boolean;
  opusSupported: boolean;
  webmWebCodecsSupported: boolean;
  webmFallbackSupported: boolean;
  webmMimeType: string | null;
  opfsSupported: boolean;
  estimatedAvailableBytes: number | null;
  isLowEndDevice: boolean;
  recommendedMaxResolution: Resolution;
}

export type ExportFormatKind = 'mp4' | 'webm';

export type ExportProgressState =
  | { status: 'idle' }
  | {
      status: 'exporting';
      format: ExportFormatKind;
      progress: number;
      resolution: Resolution;
      usedOpfs?: boolean;
    }
  | {
      status: 'needs_silent_confirm';
      audioErrorMessage: string;
      resolution: Resolution;
    }
  | {
      status: 'done';
      format: ExportFormatKind;
      blobUrl: string;
      fileName: string;
      byteLength: number;
      resolution: Resolution;
      hasAudio: boolean;
      usedOpfs?: boolean;
    }
  | { status: 'canceled' }
  | { status: 'error'; message: string; tabHiddenAborted?: boolean };

export interface StorageUsageSummary {
  quotaBytes: number | null;
  usageBytes: number | null;
  availableBytes: number | null;
  projectCount: number;
  styleCount: number;
  ttsClipCount: number;
  ttsBytes: number;
  ownClipCount: number;
  ownBytes: number;
}

export interface SerializedAudioClipBackup {
  id: string;
  kind: 'tts' | 'own';
  projectId?: string;
  voiceName?: string;
  modelUsed?: string;
  textHash?: string;
  mimeType: string;
  base64Data: string;
  durationSec: number;
  createdAt: number;
}

export interface JexraBackupBundle {
  format: 'jexra-backup';
  version: 1;
  exportedAt: number;
  includesApiKey: false;
  projects: VideoProject[];
  savedStyles: ReferenceStyleProfile[];
  audioClips: SerializedAudioClipBackup[];
}
