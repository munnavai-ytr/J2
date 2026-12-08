import {
  DEFAULT_TEXT_MODEL_ID,
  VOICE_MODEL_ID,
} from './models';
import { STRINGS } from './strings';
import type {
  AppSettingsRecord,
  AudioClipRecord,
  ProjectOptions,
  VideoProject,
} from './types';

export const JEXRA_DB_NAME = 'jexra_db';
export const JEXRA_DB_VERSION = 2;

export const STORE_PROJECTS = 'projects';
export const STORE_KEYSTORE = 'keystore';
export const STORE_SECRETS = 'secrets';
export const STORE_SETTINGS = 'settings';
export const STORE_AUDIO_CLIPS = 'audio_clips';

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

export function createDefaultProjectOptions(): ProjectOptions {
  return {
    voice: true,
    soundEffects: true,
    subtitles: true,
    smartText: true,
    aspectRatio: '9:16',
    resolution: '720p',
    length: '30s',
    style: 'Minimal',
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

export async function listProjects(): Promise<VideoProject[]> {
  const db = await openJexraDb();
  const tx = db.transaction(STORE_PROJECTS, 'readonly');
  const store = tx.objectStore(STORE_PROJECTS);
  const items = await runIdbRequest<VideoProject[]>(store.getAll());
  return items.sort((a, b) => b.updatedAt - a.updatedAt);
}

export async function getProject(id: string): Promise<VideoProject | null> {
  const db = await openJexraDb();
  const tx = db.transaction(STORE_PROJECTS, 'readonly');
  const store = tx.objectStore(STORE_PROJECTS);
  const item = await runIdbRequest<VideoProject | undefined>(store.get(id));
  return item ?? null;
}

export async function saveProject(project: VideoProject): Promise<VideoProject> {
  const db = await openJexraDb();
  const tx = db.transaction(STORE_PROJECTS, 'readwrite');
  const store = tx.objectStore(STORE_PROJECTS);
  await runIdbRequest(store.put(project));
  return project;
}

export async function deleteProject(id: string): Promise<void> {
  const db = await openJexraDb();
  const tx = db.transaction(STORE_PROJECTS, 'readwrite');
  const store = tx.objectStore(STORE_PROJECTS);
  await runIdbRequest(store.delete(id));
  await deleteAudioClipsByProject(id).catch(() => {});
}

export async function getAudioClip(id: string): Promise<AudioClipRecord | null> {
  const db = await openJexraDb();
  const tx = db.transaction(STORE_AUDIO_CLIPS, 'readonly');
  const store = tx.objectStore(STORE_AUDIO_CLIPS);
  const clip = await runIdbRequest<AudioClipRecord | undefined>(store.get(id));
  return clip ?? null;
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

export function createDefaultAppSettings(): AppSettingsRecord {
  return {
    id: 'preferences',
    selectedTextModel: DEFAULT_TEXT_MODEL_ID,
    selectedVoiceModel: VOICE_MODEL_ID,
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
  return stored ? { ...createDefaultAppSettings(), ...stored } : createDefaultAppSettings();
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

export function formatRelativeTimeBn(timestamp: number): string {
  const diffMs = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(diffMs / 60_000);
  if (minutes < 1) {
    return STRINGS.home.justNow;
  }
  if (minutes < 60) {
    return `${minutes} ${STRINGS.home.minutesAgoSuffix}`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours} ${STRINGS.home.hoursAgoSuffix}`;
  }
  const days = Math.floor(hours / 24);
  return `${days} ${STRINGS.home.daysAgoSuffix}`;
}
