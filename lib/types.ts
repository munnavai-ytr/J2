export type AppScreen = 'home' | 'studio' | 'settings';

export type AspectRatio = '9:16' | '16:9' | '1:1';
export type Resolution = '720p' | '1080p';
export type VideoLength = '15s' | '30s' | '60s';
export type VideoStyle = 'Minimal' | 'Bold' | 'Cinematic' | 'Explainer';
export type RenderEngine = 'Canvas';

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
  highlightWords?: string[];
  transition: SceneTransition;
}

export interface ScenePlan {
  version: 1;
  aspect: AspectRatio;
  fps: 30;
  style: VideoStyle;
  scenes: ScenePlanItem[];
}

export interface ScenePlanValidationResult {
  plan: ScenePlan;
  warnings: string[];
}

export type PlanSource = 'sample' | 'generated';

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
  webmFallbackSupported: boolean;
  webmMimeType: string | null;
}

export type ExportFormatKind = 'mp4' | 'webm';

export type ExportProgressState =
  | { status: 'idle' }
  | { status: 'exporting'; format: ExportFormatKind; progress: number; resolution: Resolution }
  | {
      status: 'done';
      format: ExportFormatKind;
      blobUrl: string;
      fileName: string;
      byteLength: number;
      resolution: Resolution;
    }
  | { status: 'canceled' }
  | { status: 'error'; message: string };
