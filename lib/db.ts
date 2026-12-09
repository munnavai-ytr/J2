import {
  DEFAULT_TEXT_MODEL_ID,
  DEFAULT_TTS_VOICE_ID,
  VOICE_MODEL_ID,
} from './models';
import { normalizeVideoLength, validateScenePlan } from './scene-plan';
import { STRINGS } from './strings';
import type {
  AppSettingsRecord,
  AudioClipRecord,
  ChatMessage,
  DefaultProjectPreferences,
  JexraBackupBundle,
  ProjectOptions,
  ReferenceStyleProfile,
  SerializedAudioClipBackup,
  StorageUsageSummary,
  UndoSnapshot,
  VideoProject,
} from './types';

export const JEXRA_DB_NAME = 'jexra_db';
export const JEXRA_DB_VERSION = 4;

export const STORE_PROJECTS = 'projects';
export const STORE_KEYSTORE = 'keystore';
export const STORE_SECRETS = 'secrets';
export const STORE_SETTINGS = 'settings';
export const STORE_AUDIO_CLIPS = 'audio_clips';
export const STORE_STYLE_PROFILES = 'style_profiles';

const MAX_CHAT_MESSAGES = 200;
const MAX_UNDO_SNAPSHOTS = 15;

let dbPromise: Promise<IDBDatabase> | null = null;

export function openJexraDb(): Promise<IDBDatabase> {
  if (typeof window === 'undefined' || !('indexedDB' in window)) {
    return Promise.reject(new Error('IndexedDB unavailable'));
  }

  if (dbPromise) {
    return dbPromise;
  }

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const request = window.indexedDB.open(JEXRA_DB_NAME, JEXRA_DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_PROJECTS)) {
        const projectsStore = db.createObjectStore(STORE_PROJECTS, {
          keyPath: 'id',
        });
        projectsStore.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_KEYSTORE)) {
        db.createObjectStore(STORE_KEYSTORE, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SECRETS)) {
        db.createObjectStore(STORE_SECRETS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_AUDIO_CLIPS)) {
        const clipsStore = db.createObjectStore(STORE_AUDIO_CLIPS, {
          keyPath: 'id',
        });
        clipsStore.createIndex('projectId', 'projectId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_STYLE_PROFILES)) {
        const styleStore = db.createObjectStore(STORE_STYLE_PROFILES, {
          keyPath: 'id',
        });
        styleStore.createIndex('updatedAt', 'updatedAt', { unique: false });
      }
    };

    request.onsuccess = () => {
      const db = request.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      resolve(db);
    };

    request.onerror = () => {
      dbPromise = null;
      reject(request.error ?? new Error('Failed to open IndexedDB'));
    };
  });

  return dbPromise;
}

export function runIdbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('IndexedDB request failed'));
  });
}

export function createDefaultProjectPreferences(): DefaultProjectPreferences {
  return {
    voice: true,
    soundEffects: true,
    subtitles: true,
    smartText: true,
    aspectRatio: '9:16',
    resolution: '720p',
    style: 'Minimal',
  };
}

export function createDefaultProjectOptions(
  prefs?: Partial<DefaultProjectPreferences>
): ProjectOptions {
  const base = createDefaultProjectPreferences();
  return {
    voice: typeof prefs?.voice === 'boolean' ? prefs.voice : base.voice,
    soundEffects:
      typeof prefs?.soundEffects === 'boolean'
        ? prefs.soundEffects
        : base.soundEffects,
    subtitles:
      typeof prefs?.subtitles === 'boolean' ? prefs.subtitles : base.subtitles,
    smartText:
      typeof prefs?.smartText === 'boolean' ? prefs.smartText : base.smartText,
    aspectRatio:
      prefs?.aspectRatio === '9:16' ||
      prefs?.aspectRatio === '16:9' ||
      prefs?.aspectRatio === '1:1'
        ? prefs.aspectRatio
        : base.aspectRatio,
    resolution: prefs?.resolution === '1080p' ? '1080p' : base.resolution,
    length: { mode: 'auto', seconds: 30 },
    style:
      prefs?.style === 'Minimal' ||
      prefs?.style === 'Bold' ||
      prefs?.style === 'Cinematic' ||
      prefs?.style === 'Explainer'
        ? prefs.style
        : base.style,
    engine: 'Canvas',
  };
}

export function deriveProjectTitle(script: string): string {
  const firstLine = script
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line.length > 0);

  if (!firstLine) {
    return STRINGS.home.untitledProject;
  }

  return firstLine.length > 48 ? `${firstLine.slice(0, 48).trim()}...` : firstLine;
}

function sanitizeProjectOptions(rawOpts: unknown): ProjectOptions {
  const defaults = createDefaultProjectOptions();
  if (!rawOpts || typeof rawOpts !== 'object' || Array.isArray(rawOpts)) {
    return defaults;
  }
  const obj = rawOpts as Record<string, unknown>;
  return {
    voice: typeof obj.voice === 'boolean' ? obj.voice : defaults.voice,
    soundEffects:
      typeof obj.soundEffects === 'boolean'
        ? obj.soundEffects
        : defaults.soundEffects,
    subtitles:
      typeof obj.subtitles === 'boolean' ? obj.subtitles : defaults.subtitles,
    smartText:
      typeof obj.smartText === 'boolean' ? obj.smartText : defaults.smartText,
    aspectRatio:
      obj.aspectRatio === '9:16' ||
      obj.aspectRatio === '16:9' ||
      obj.aspectRatio === '1:1'
        ? obj.aspectRatio
        : defaults.aspectRatio,
    resolution: obj.resolution === '1080p' ? '1080p' : '720p',
    length: normalizeVideoLength(obj.length),
    style:
      obj.style === 'Minimal' ||
      obj.style === 'Bold' ||
      obj.style === 'Cinematic' ||
      obj.style === 'Explainer'
        ? obj.style
        : defaults.style,
    engine: 'Canvas',
  };
}

function sanitizeChatHistory(raw: unknown): ChatMessage[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned = raw
    .filter((entry): entry is Record<string, unknown> =>
      Boolean(entry && typeof entry === 'object' && !Array.isArray(entry))
    )
    .map((entry): ChatMessage | null => {
      const id = typeof entry.id === 'string' && entry.id.trim() ? entry.id.trim() : null;
      const role =
        entry.role === 'user' || entry.role === 'assistant' || entry.role === 'system'
          ? entry.role
          : null;
      const text = typeof entry.text === 'string' ? entry.text : '';
      if (!id || !role) return null;
      return {
        id,
        role,
        text,
        createdAt: Number(entry.createdAt) || Date.now(),
        aiGenerated: Boolean(entry.aiGenerated),
        summary: typeof entry.summary === 'string' ? entry.summary : undefined,
        undoSnapshotId:
          typeof entry.undoSnapshotId === 'string'
            ? entry.undoSnapshotId
            : undefined,
        clarifyOptions: Array.isArray(entry.clarifyOptions)
          ? entry.clarifyOptions
              .filter(
                (o): o is { label: string; instruction: string } =>
                  Boolean(o && typeof o === 'object') &&
                  typeof (o as Record<string, unknown>).label === 'string' &&
                  typeof (o as Record<string, unknown>).instruction === 'string'
              )
              .slice(0, 6)
          : undefined,
        droppedWarnings: Array.isArray(entry.droppedWarnings)
          ? entry.droppedWarnings.filter((s): s is string => typeof s === 'string')
          : undefined,
      };
    })
    .filter((item): item is ChatMessage => item !== null);

  return cleaned.slice(-MAX_CHAT_MESSAGES);
}

function sanitizeUndoSnapshots(raw: unknown): UndoSnapshot[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const cleaned: UndoSnapshot[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;
    if (typeof obj.id !== 'string' || !obj.scenePlan) continue;
    const validated = validateScenePlan(obj.scenePlan).plan;
    cleaned.push({
      id: obj.id,
      label: typeof obj.label === 'string' ? obj.label : 'Edit',
      createdAt: Number(obj.createdAt) || Date.now(),
      scenePlan: validated,
      planSource: obj.planSource === 'generated' ? 'generated' : 'sample',
      generatedWithModel:
        typeof obj.generatedWithModel === 'string'
          ? obj.generatedWithModel
          : undefined,
      options: obj.options ? sanitizeProjectOptions(obj.options) : undefined,
    });
  }
  return cleaned.slice(-MAX_UNDO_SNAPSHOTS);
}

export function normalizeVideoProject(project: VideoProject): VideoProject {
  return {
    ...project,
    options: sanitizeProjectOptions(project.options),
    chatHistory: sanitizeChatHistory(project.chatHistory),
    undoSnapshots: sanitizeUndoSnapshots(project.undoSnapshots),
    thumbnailDataUrl:
      typeof project.thumbnailDataUrl === 'string' &&
      project.thumbnailDataUrl.startsWith('data:image/')
        ? project.thumbnailDataUrl
        : undefined,
  };
}

export async function listProjects(): Promise<VideoProject[]> {
  const db = await openJexraDb();
  const tx = db.transaction(STORE_PROJECTS, 'readonly');
  const store = tx.objectStore(STORE_PROJECTS);
  const items = await runIdbRequest<VideoProject[]>(store.getAll());
  return items
    .map(normalizeVideoProject)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getProject(id: string): Promise<VideoProject | null> {
  const db = await openJexraDb();
  const tx = db.transaction(STORE_PROJECTS, 'readonly');
  const store = tx.objectStore(STORE_PROJECTS);
  const item = await runIdbRequest<VideoProject | undefined>(store.get(id));
  return item ? normalizeVideoProject(item) : null;
}

export async function saveProject(project: VideoProject): Promise<VideoProject> {
  const normalized = normalizeVideoProject(project);
  const db = await openJexraDb();
  const tx = db.transaction(STORE_PROJECTS, 'readwrite');
  const store = tx.objectStore(STORE_PROJECTS);
  await runIdbRequest(store.put(normalized));
  return normalized;
}

export async function deleteProject(id: string): Promise<void> {
  const db = await openJexraDb();
  const tx = db.transaction(STORE_PROJECTS, 'readwrite');
  const store = tx.objectStore(STORE_PROJECTS);
  await runIdbRequest(store.delete(id));
  await deleteAudioClipsByProject(id).catch(() => {});
}

export async function restoreProjectRecord(
  project: VideoProject
): Promise<VideoProject> {
  return saveProject(project);
}

export async function getAudioClip(id: string): Promise<AudioClipRecord | null> {
  const db = await openJexraDb();
  const tx = db.transaction(STORE_AUDIO_CLIPS, 'readonly');
  const store = tx.objectStore(STORE_AUDIO_CLIPS);
  const clip = await runIdbRequest<AudioClipRecord | undefined>(store.get(id));
  return clip ?? null;
}

export async function listAllAudioClips(): Promise<AudioClipRecord[]> {
  const db = await openJexraDb();
  const tx = db.transaction(STORE_AUDIO_CLIPS, 'readonly');
  const store = tx.objectStore(STORE_AUDIO_CLIPS);
  return runIdbRequest<AudioClipRecord[]>(store.getAll());
}

export async function putAudioClip(record: AudioClipRecord): Promise<AudioClipRecord> {
  const db = await openJexraDb();
  const tx = db.transaction(STORE_AUDIO_CLIPS, 'readwrite');
  const store = tx.objectStore(STORE_AUDIO_CLIPS);
  await runIdbRequest(store.put(record));
  return record;
}

export async function deleteAudioClip(id: string): Promise<void> {
  const db = await openJexraDb();
  const tx = db.transaction(STORE_AUDIO_CLIPS, 'readwrite');
  const store = tx.objectStore(STORE_AUDIO_CLIPS);
  await runIdbRequest(store.delete(id));
}

export async function deleteAudioClipsByProject(projectId: string): Promise<void> {
  const db = await openJexraDb();
  const tx = db.transaction(STORE_AUDIO_CLIPS, 'readwrite');
  const store = tx.objectStore(STORE_AUDIO_CLIPS);
  const index = store.index('projectId');
  const keys = await runIdbRequest<IDBValidKey[]>(index.getAllKeys(projectId));
  await Promise.all(keys.map((key) => runIdbRequest(store.delete(key))));
}

export async function clearCachedTtsAudioClips(): Promise<{
  deletedCount: number;
  reclaimedBytes: number;
}> {
  const clips = await listAllAudioClips();
  const ttsClips = clips.filter((c) => c.kind === 'tts');
  if (ttsClips.length === 0) {
    return { deletedCount: 0, reclaimedBytes: 0 };
  }

  const db = await openJexraDb();
  const tx = db.transaction(STORE_AUDIO_CLIPS, 'readwrite');
  const store = tx.objectStore(STORE_AUDIO_CLIPS);
  let reclaimedBytes = 0;

  await Promise.all(
    ttsClips.map((clip) => {
      reclaimedBytes += clip.bytes?.byteLength ?? 0;
      return runIdbRequest(store.delete(clip.id));
    })
  );

  return { deletedCount: ttsClips.length, reclaimedBytes };
}

export async function listStyleProfiles(): Promise<ReferenceStyleProfile[]> {
  const db = await openJexraDb();
  const tx = db.transaction(STORE_STYLE_PROFILES, 'readonly');
  const store = tx.objectStore(STORE_STYLE_PROFILES);
  const items = await runIdbRequest<ReferenceStyleProfile[]>(store.getAll());
  return items.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function saveStyleProfile(
  profile: ReferenceStyleProfile
): Promise<ReferenceStyleProfile> {
  const db = await openJexraDb();
  const tx = db.transaction(STORE_STYLE_PROFILES, 'readwrite');
  const store = tx.objectStore(STORE_STYLE_PROFILES);
  await runIdbRequest(store.put(profile));
  return profile;
}

export async function deleteStyleProfile(id: string): Promise<void> {
  const db = await openJexraDb();
  const tx = db.transaction(STORE_STYLE_PROFILES, 'readwrite');
  const store = tx.objectStore(STORE_STYLE_PROFILES);
  await runIdbRequest(store.delete(id));
}

export async function estimateAppStorage(): Promise<StorageUsageSummary> {
  let quotaBytes: number | null = null;
  let usageBytes: number | null = null;
  let availableBytes: number | null = null;

  if (
    typeof navigator !== 'undefined' &&
    navigator.storage &&
    typeof navigator.storage.estimate === 'function'
  ) {
    try {
      const est = await navigator.storage.estimate();
      if (typeof est.quota === 'number') quotaBytes = est.quota;
      if (typeof est.usage === 'number') usageBytes = est.usage;
      if (quotaBytes !== null && usageBytes !== null) {
        availableBytes = Math.max(0, quotaBytes - usageBytes);
      }
    } catch {
      // ignore storage estimate errors
    }
  }

  const [projects, styles, clips] = await Promise.all([
    listProjects().catch(() => [] as VideoProject[]),
    listStyleProfiles().catch(() => [] as ReferenceStyleProfile[]),
    listAllAudioClips().catch(() => [] as AudioClipRecord[]),
  ]);

  let ttsClipCount = 0;
  let ttsBytes = 0;
  let ownClipCount = 0;
  let ownBytes = 0;

  for (const clip of clips) {
    const len = clip.bytes?.byteLength ?? 0;
    if (clip.kind === 'own') {
      ownClipCount += 1;
      ownBytes += len;
    } else {
      ttsClipCount += 1;
      ttsBytes += len;
    }
  }

  return {
    quotaBytes,
    usageBytes,
    availableBytes,
    projectCount: projects.length,
    styleCount: styles.length,
    ttsClipCount,
    ttsBytes,
    ownClipCount,
    ownBytes,
  };
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const chunks: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    chunks.push(String.fromCharCode(...slice));
  }
  return btoa(chunks.join(''));
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

const HEX_COLOR_SAFE_REGEX = /^#[0-9a-fA-F]{6}$/;

function sanitizeStyleProfileInput(raw: unknown): ReferenceStyleProfile | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.id !== 'string' || !obj.id.trim()) return null;
  if (typeof obj.name !== 'string' || !obj.name.trim()) return null;
  const mappedStyle =
    obj.mappedStyle === 'Minimal' ||
    obj.mappedStyle === 'Bold' ||
    obj.mappedStyle === 'Cinematic' ||
    obj.mappedStyle === 'Explainer'
      ? obj.mappedStyle
      : 'Minimal';

  const rawColors =
    obj.colors && typeof obj.colors === 'object'
      ? (obj.colors as Record<string, unknown>)
      : {};

  const safeColor = (val: unknown, fallback: string) =>
    typeof val === 'string' && HEX_COLOR_SAFE_REGEX.test(val.trim())
      ? val.trim()
      : fallback;

  const motionEnergy =
    obj.motionEnergy === 'calm' ||
    obj.motionEnergy === 'balanced' ||
    obj.motionEnergy === 'energetic'
      ? obj.motionEnergy
      : 'balanced';

  const preferredSubtitleLook =
    obj.preferredSubtitleLook === 'dark_pill' ||
    obj.preferredSubtitleLook === 'minimal_bar' ||
    obj.preferredSubtitleLook === 'accent_outline'
      ? obj.preferredSubtitleLook
      : 'dark_pill';

  const rawPacing =
    obj.pacingSec && typeof obj.pacingSec === 'object'
      ? (obj.pacingSec as Record<string, unknown>)
      : {};
  const minP = Math.max(1.2, Math.min(8, Number(rawPacing.min) || 2.0));
  const maxP = Math.max(minP, Math.min(12, Number(rawPacing.max) || 4.5));

  const validTransitions = new Set(['fade', 'slide', 'zoom', 'wipe']);
  const preferredTransitions = Array.isArray(obj.preferredTransitions)
    ? obj.preferredTransitions.filter(
        (t): t is 'fade' | 'slide' | 'zoom' | 'wipe' =>
          typeof t === 'string' && validTransitions.has(t)
      )
    : [];

  return {
    id: obj.id.trim().slice(0, 80),
    name: obj.name.trim().slice(0, 80),
    createdAt: Number(obj.createdAt) || Date.now(),
    updatedAt: Number(obj.updatedAt) || Date.now(),
    sourceFileName:
      typeof obj.sourceFileName === 'string'
        ? obj.sourceFileName.slice(0, 120)
        : undefined,
    sourceDurationSec: Number.isFinite(Number(obj.sourceDurationSec))
      ? Number(obj.sourceDurationSec)
      : undefined,
    analysisMethod:
      obj.analysisMethod === 'files_api' ||
      obj.analysisMethod === 'video_inline' ||
      obj.analysisMethod === 'frames_fallback' ||
      obj.analysisMethod === 'manual'
        ? obj.analysisMethod
        : 'manual',
    mappedStyle,
    colors: {
      bgPrimary: safeColor(rawColors.bgPrimary, '#0E1017'),
      bgSecondary: safeColor(rawColors.bgSecondary, '#161A26'),
      accent: safeColor(rawColors.accent, '#7C79FF'),
      textPrimary: safeColor(rawColors.textPrimary, '#F5F6FA'),
      highlightColor: safeColor(rawColors.highlightColor, '#9E9BFF'),
    },
    motionEnergy,
    pacingSec: { min: minP, max: maxP },
    preferredTransitions:
      preferredTransitions.length > 0 ? preferredTransitions : ['fade', 'slide'],
    preferredSubtitleLook,
    matchedTraits: Array.isArray(obj.matchedTraits)
      ? obj.matchedTraits
          .filter((s): s is string => typeof s === 'string')
          .slice(0, 10)
      : [],
    unsupportedTraits: Array.isArray(obj.unsupportedTraits)
      ? obj.unsupportedTraits
          .filter((s): s is string => typeof s === 'string')
          .slice(0, 10)
      : [],
    notes:
      typeof obj.notes === 'string' ? obj.notes.slice(0, 280) : undefined,
  };
}

/**
 * Exports projects, saved styles, and associated audio clips to a portable bundle.
 * Security contract: NEVER reads or includes API keys (`secrets` or `keystore`).
 */
export async function exportProjectsBackupBundle(
  projectIds?: string[]
): Promise<JexraBackupBundle> {
  const [allProjects, savedStyles, allClips] = await Promise.all([
    listProjects(),
    listStyleProfiles().catch(() => [] as ReferenceStyleProfile[]),
    listAllAudioClips().catch(() => [] as AudioClipRecord[]),
  ]);

  const selectedProjects =
    projectIds && projectIds.length > 0
      ? allProjects.filter((p) => projectIds.includes(p.id))
      : allProjects;

  const projectIdSet = new Set(selectedProjects.map((p) => p.id));
  const ownVoiceIdSet = new Set(
    selectedProjects
      .map((p) => p.ownVoiceClipId)
      .filter((id): id is string => typeof id === 'string' && id.length > 0)
  );

  const relevantClips = allClips.filter(
    (clip) =>
      ownVoiceIdSet.has(clip.id) ||
      (clip.projectId ? projectIdSet.has(clip.projectId) : false)
  );

  const serializedClips: SerializedAudioClipBackup[] = [];
  let runningAudioBytes = 0;
  const MAX_BACKUP_AUDIO_BYTES = 45 * 1024 * 1024;

  for (const clip of relevantClips) {
    if (!clip.bytes || clip.bytes.byteLength === 0) continue;
    if (runningAudioBytes + clip.bytes.byteLength > MAX_BACKUP_AUDIO_BYTES) {
      continue;
    }
    runningAudioBytes += clip.bytes.byteLength;
    serializedClips.push({
      id: clip.id,
      kind: clip.kind,
      projectId: clip.projectId,
      voiceName: clip.voiceName,
      modelUsed: clip.modelUsed,
      textHash: clip.textHash,
      mimeType: clip.mimeType,
      base64Data: arrayBufferToBase64(clip.bytes),
      durationSec: clip.durationSec,
      createdAt: clip.createdAt,
    });
  }

  return {
    format: 'jexra-backup',
    version: 1,
    exportedAt: Date.now(),
    includesApiKey: false,
    projects: selectedProjects,
    savedStyles,
    audioClips: serializedClips,
  };
}

export async function importProjectsBackupBundle(rawInput: unknown): Promise<{
  importedProjects: number;
  importedStyles: number;
  importedAudioClips: number;
}> {
  if (!rawInput || typeof rawInput !== 'object' || Array.isArray(rawInput)) {
    throw new Error(STRINGS.settings.backupImportInvalid);
  }

  const root = rawInput as Record<string, unknown>;
  if (root.format !== 'jexra-backup' || root.version !== 1) {
    throw new Error(STRINGS.settings.backupImportInvalid);
  }
  if (!Array.isArray(root.projects)) {
    throw new Error(STRINGS.settings.backupImportInvalid);
  }

  const validProjects: VideoProject[] = [];
  for (const entry of root.projects) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
    const p = entry as Record<string, unknown>;
    if (typeof p.id !== 'string' || !p.id.trim()) continue;
    if (typeof p.script !== 'string') continue;

    const options = sanitizeProjectOptions(p.options);
    const refStyle = sanitizeStyleProfileInput(p.referenceStyle) ?? undefined;
    const validatedPlan = p.scenePlan
      ? validateScenePlan(p.scenePlan).plan
      : undefined;
    if (validatedPlan && refStyle && !validatedPlan.styleProfile) {
      validatedPlan.styleProfile = refStyle;
    }

    validProjects.push({
      id: p.id.trim().slice(0, 80),
      title:
        typeof p.title === 'string' && p.title.trim()
          ? p.title.trim().slice(0, 100)
          : deriveProjectTitle(p.script),
      script: p.script,
      options,
      scenePlan: validatedPlan,
      planSource: p.planSource === 'generated' ? 'generated' : 'sample',
      generatedWithModel:
        typeof p.generatedWithModel === 'string'
          ? p.generatedWithModel.slice(0, 80)
          : undefined,
      chatHistory: sanitizeChatHistory(p.chatHistory),
      undoSnapshots: sanitizeUndoSnapshots(p.undoSnapshots),
      thumbnailDataUrl:
        typeof p.thumbnailDataUrl === 'string' &&
        p.thumbnailDataUrl.startsWith('data:image/')
          ? p.thumbnailDataUrl
          : undefined,
      referenceStyle: refStyle,
      voiceMode: p.voiceMode === 'own' ? 'own' : 'ai',
      voiceName:
        typeof p.voiceName === 'string' ? p.voiceName.slice(0, 60) : undefined,
      subtitleOffsetSec: Number.isFinite(Number(p.subtitleOffsetSec))
        ? Math.max(-2.5, Math.min(2.5, Number(p.subtitleOffsetSec)))
        : undefined,
      ownVoiceClipId:
        typeof p.ownVoiceClipId === 'string'
          ? p.ownVoiceClipId.slice(0, 100)
          : undefined,
      ownVoiceDurationSec: Number.isFinite(Number(p.ownVoiceDurationSec))
        ? Number(p.ownVoiceDurationSec)
        : undefined,
      ownVoiceTranscript: Array.isArray(p.ownVoiceTranscript)
        ? p.ownVoiceTranscript.filter(
            (seg): seg is { startSec: number; endSec: number; text: string } =>
              Boolean(seg && typeof seg === 'object') &&
              Number.isFinite(Number((seg as Record<string, unknown>).startSec)) &&
              Number.isFinite(Number((seg as Record<string, unknown>).endSec)) &&
              typeof (seg as Record<string, unknown>).text === 'string'
          )
        : undefined,
      createdAt: Number(p.createdAt) || Date.now(),
      updatedAt: Number(p.updatedAt) || Date.now(),
    });
  }

  const validStyles: ReferenceStyleProfile[] = Array.isArray(root.savedStyles)
    ? root.savedStyles
        .map((s) => sanitizeStyleProfileInput(s))
        .filter((s): s is ReferenceStyleProfile => s !== null)
    : [];

  const validClips: AudioClipRecord[] = [];
  if (Array.isArray(root.audioClips)) {
    for (const rawClip of root.audioClips) {
      if (!rawClip || typeof rawClip !== 'object' || Array.isArray(rawClip)) {
        continue;
      }
      const c = rawClip as Record<string, unknown>;
      if (
        typeof c.id !== 'string' ||
        !c.id.trim() ||
        typeof c.base64Data !== 'string' ||
        !c.base64Data
      ) {
        continue;
      }
      try {
        const bytes = base64ToArrayBuffer(c.base64Data);
        if (bytes.byteLength === 0) continue;
        validClips.push({
          id: c.id.trim().slice(0, 120),
          kind: c.kind === 'own' ? 'own' : 'tts',
          projectId:
            typeof c.projectId === 'string'
              ? c.projectId.slice(0, 80)
              : undefined,
          voiceName:
            typeof c.voiceName === 'string'
              ? c.voiceName.slice(0, 60)
              : undefined,
          modelUsed:
            typeof c.modelUsed === 'string'
              ? c.modelUsed.slice(0, 80)
              : undefined,
          textHash:
            typeof c.textHash === 'string' ? c.textHash.slice(0, 80) : undefined,
          mimeType:
            typeof c.mimeType === 'string' && c.mimeType.startsWith('audio/')
              ? c.mimeType
              : 'audio/wav',
          bytes,
          durationSec: Math.max(0.1, Number(c.durationSec) || 1),
          createdAt: Number(c.createdAt) || Date.now(),
        });
      } catch {
        // skip corrupted base64 entry
      }
    }
  }

  if (validProjects.length === 0 && validStyles.length === 0) {
    throw new Error(STRINGS.settings.backupImportInvalid);
  }

  await Promise.all([
    ...validProjects.map((p) => saveProject(p)),
    ...validStyles.map((s) => saveStyleProfile(s)),
    ...validClips.map((c) => putAudioClip(c)),
  ]);

  return {
    importedProjects: validProjects.length,
    importedStyles: validStyles.length,
    importedAudioClips: validClips.length,
  };
}

export function createDefaultAppSettings(): AppSettingsRecord {
  return {
    id: 'preferences',
    textModelMode: 'auto',
    selectedTextModel: DEFAULT_TEXT_MODEL_ID,
    selectedVoiceModel: VOICE_MODEL_ID,
    defaultVoiceName: DEFAULT_TTS_VOICE_ID,
    defaultOptions: createDefaultProjectPreferences(),
    modelAvailability: null,
    lastKeyTestAt: null,
    lastKeyModelCount: null,
  };
}

export async function getAppSettings(): Promise<AppSettingsRecord> {
  const db = await openJexraDb();
  const tx = db.transaction(STORE_SETTINGS, 'readonly');
  const store = tx.objectStore(STORE_SETTINGS);
  const stored = await runIdbRequest<AppSettingsRecord | undefined>(
    store.get('preferences')
  );
  const defaults = createDefaultAppSettings();
  if (!stored) return defaults;
  return {
    ...defaults,
    ...stored,
    defaultOptions: {
      ...createDefaultProjectPreferences(),
      ...(stored.defaultOptions ?? {}),
    },
  };
}

export async function saveAppSettings(
  settings: AppSettingsRecord
): Promise<AppSettingsRecord> {
  const db = await openJexraDb();
  const tx = db.transaction(STORE_SETTINGS, 'readwrite');
  const store = tx.objectStore(STORE_SETTINGS);
  await runIdbRequest(store.put(settings));
  return settings;
}

export function formatRelativeTime(timestamp: number): string {
  const diffMs = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) {
    return STRINGS.home.justNow;
  }
  if (minutes < 60) {
    return `${minutes}${STRINGS.home.minutesAgoSuffix}`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}${STRINGS.home.hoursAgoSuffix}`;
  }
  const days = Math.floor(hours / 24);
  return `${days}${STRINGS.home.daysAgoSuffix}`;
}
