'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import {
  createDefaultAppSettings,
  createDefaultProjectOptions,
  deleteProject,
  deriveProjectTitle,
  getAppSettings,
  listProjects,
  restoreProjectRecord,
  saveAppSettings,
  saveProject,
} from '@/lib/db';
import { createDefaultSamplePlan } from '@/lib/scene-plan';
import { DEFAULT_TTS_VOICE_ID } from '@/lib/models';
import { STRINGS } from '@/lib/strings';
import { renderPlanThumbnailDataUrl } from '@/lib/thumbnail';
import type {
  AppScreen,
  AppSettingsRecord,
  ProjectOptions,
  ReferenceStyleProfile,
  ScenePlan,
  VideoProject,
  VoiceMode,
} from '@/lib/types';
import BottomSheetModal from './BottomSheetModal';
import HistoryDrawer from './HistoryDrawer';
import HomeView from './HomeView';
import SettingsView from './SettingsView';
import TopBar from './TopBar';
import WorkspaceView from './WorkspaceView';

export function generateProjectId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `proj_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export default function AppShell() {
  const [screen, setScreen] = useState<AppScreen>('home');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const [scriptDraft, setScriptDraft] = useState('');
  const [editingProjectId, setEditingProjectId] = useState<string | null>(null);
  const [draftOptions, setDraftOptions] = useState<ProjectOptions>(() =>
    createDefaultProjectOptions()
  );
  const [draftScenePlan, setDraftScenePlan] = useState<ScenePlan>(() =>
    createDefaultSamplePlan()
  );
  const [draftReferenceStyle, setDraftReferenceStyle] = useState<
    ReferenceStyleProfile | undefined
  >(undefined);
  const [draftVoiceMode, setDraftVoiceMode] = useState<VoiceMode>('ai');
  const [draftVoiceName, setDraftVoiceName] = useState<string>(
    DEFAULT_TTS_VOICE_ID
  );

  const [projects, setProjects] = useState<VideoProject[]>([]);
  const projectsRef = useRef<VideoProject[]>([]);
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [pendingAutoGenerateId, setPendingAutoGenerateId] = useState<
    string | null
  >(null);

  const [settings, setSettings] = useState<AppSettingsRecord>(() =>
    createDefaultAppSettings()
  );

  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);

  useEffect(() => {
    if (typeof navigator !== 'undefined') {
      const nav = navigator as Navigator & { deviceMemory?: number };
      if (typeof nav.deviceMemory === 'number' && nav.deviceMemory <= 3) {
        document.documentElement.dataset.lowMem = 'true';
      }
    }
  }, []);

  useEffect(() => {
    let mounted = true;

    Promise.all([listProjects(), getAppSettings()])
      .then(([loadedProjects, loadedSettings]) => {
        if (!mounted) return;
        projectsRef.current = loadedProjects;
        setProjects(loadedProjects);
        setSettings(loadedSettings);
        if (loadedSettings.defaultOptions) {
          setDraftOptions(createDefaultProjectOptions(loadedSettings.defaultOptions));
        }
        if (loadedSettings.defaultVoiceName) {
          setDraftVoiceName(loadedSettings.defaultVoiceName);
        }
        if (loadedProjects.length > 0) {
          setActiveProjectId(loadedProjects[0].id);
        }
      })
      .catch(() => {
        // Keep safe defaults if IndexedDB is blocked in private mode
      })
      .finally(() => {
        if (mounted) {
          setProjectsLoaded(true);
        }
      });

    return () => {
      mounted = false;
    };
  }, []);

  const activeProject =
    projects.find((item) => item.id === activeProjectId) ?? null;

  const editingProject = editingProjectId
    ? projects.find((item) => item.id === editingProjectId) ?? null
    : null;

  const homeActiveOptions = editingProject ? editingProject.options : draftOptions;
  const homeReferenceStyle = editingProject
    ? editingProject.referenceStyle
    : draftReferenceStyle;

  const handleHomeOptionsChange = useCallback(
    async (nextOptions: ProjectOptions) => {
      if (!editingProjectId) {
        setDraftOptions(nextOptions);
        return;
      }

      const current = projectsRef.current.find(
        (item) => item.id === editingProjectId
      );
      if (!current) {
        setDraftOptions(nextOptions);
        return;
      }

      const updated: VideoProject = {
        ...current,
        options: nextOptions,
        updatedAt: Date.now(),
      };

      const nextList = projectsRef.current
        .map((item) => (item.id === updated.id ? updated : item))
        .sort((a, b) => b.updatedAt - a.updatedAt);
      projectsRef.current = nextList;
      setProjects(nextList);

      try {
        await saveProject(updated);
      } catch {
        // Keep in-memory state responsive
      }
    },
    [editingProjectId]
  );

  const handleHomeReferenceStyleChange = useCallback(
    async (nextStyle: ReferenceStyleProfile | undefined) => {
      if (!editingProjectId) {
        setDraftReferenceStyle(nextStyle);
        if (nextStyle) {
          setDraftOptions((prev) => ({
            ...prev,
            style: nextStyle.mappedStyle,
          }));
        }
        return;
      }

      const current = projectsRef.current.find(
        (item) => item.id === editingProjectId
      );
      if (!current) {
        setDraftReferenceStyle(nextStyle);
        return;
      }

      const updated: VideoProject = {
        ...current,
        referenceStyle: nextStyle,
        options: nextStyle
          ? { ...current.options, style: nextStyle.mappedStyle }
          : current.options,
        scenePlan: current.scenePlan
          ? {
              ...current.scenePlan,
              style: nextStyle ? nextStyle.mappedStyle : current.scenePlan.style,
              styleProfile: nextStyle,
            }
          : current.scenePlan,
        updatedAt: Date.now(),
      };

      const nextList = projectsRef.current
        .map((item) => (item.id === updated.id ? updated : item))
        .sort((a, b) => b.updatedAt - a.updatedAt);
      projectsRef.current = nextList;
      setProjects(nextList);

      try {
        await saveProject(updated);
      } catch {
        // Keep in-memory state responsive
      }
    },
    [editingProjectId]
  );

  const handleLaunchWorkspace = useCallback(
    async (payload: {
      script: string;
      options: ProjectOptions;
      referenceStyle?: ReferenceStyleProfile;
      voiceMode: VoiceMode;
      voiceName: string;
      autoGenerate: boolean;
    }) => {
      const trimmed = payload.script.trim();
      if (!trimmed) return;

      const now = Date.now();
      const existing = editingProjectId
        ? projectsRef.current.find((item) => item.id === editingProjectId)
        : undefined;

      const activeStyleProfile = payload.referenceStyle ?? existing?.referenceStyle;
      const baseSample =
        existing?.scenePlan ??
        createDefaultSamplePlan(
          payload.options.aspectRatio,
          payload.options.style
        );
      const initialPlan: ScenePlan = activeStyleProfile
        ? { ...baseSample, styleProfile: activeStyleProfile }
        : baseSample;

      const thumbnailDataUrl =
        renderPlanThumbnailDataUrl(initialPlan, payload.options.smartText) ??
        existing?.thumbnailDataUrl;

      const projectToSave: VideoProject = existing
        ? {
            ...existing,
            title: deriveProjectTitle(trimmed),
            script: trimmed,
            options: { ...payload.options },
            referenceStyle: activeStyleProfile,
            voiceMode: payload.voiceMode,
            voiceName: payload.voiceName,
            scenePlan: initialPlan,
            planSource: existing.planSource ?? 'sample',
            thumbnailDataUrl,
            updatedAt: now,
          }
        : {
            id: generateProjectId(),
            title: deriveProjectTitle(trimmed),
            script: trimmed,
            options: { ...payload.options },
            referenceStyle: activeStyleProfile,
            voiceMode: payload.voiceMode,
            voiceName: payload.voiceName,
            scenePlan: initialPlan,
            planSource: 'sample',
            thumbnailDataUrl,
            createdAt: now,
            updatedAt: now,
          };

      try {
        await saveProject(projectToSave);
      } catch {
        // Proceed even if storage quota is constrained
      }

      const filtered = projectsRef.current.filter(
        (item) => item.id !== projectToSave.id
      );
      const nextList = [projectToSave, ...filtered];
      projectsRef.current = nextList;
      setProjects(nextList);
      setActiveProjectId(projectToSave.id);
      setEditingProjectId(null);
      if (!existing) {
        setDraftReferenceStyle(undefined);
      }
      setPendingAutoGenerateId(payload.autoGenerate ? projectToSave.id : null);
      setScreen('workspace');
    },
    [editingProjectId]
  );

  const handleOpenProject = useCallback((project: VideoProject) => {
    setActiveProjectId(project.id);
    setPendingAutoGenerateId(null);
    setHistoryOpen(false);
    setScreen('workspace');
  }, []);

  const handleDeleteProject = useCallback(
    async (projectId: string) => {
      try {
        await deleteProject(projectId);
      } catch {
        // Ignore IDB failure and update UI state
      }
      const nextList = projectsRef.current.filter(
        (item) => item.id !== projectId
      );
      projectsRef.current = nextList;
      setProjects(nextList);

      if (activeProjectId === projectId) {
        setActiveProjectId(nextList[0]?.id ?? null);
      }
      if (editingProjectId === projectId) {
        setEditingProjectId(null);
      }
    },
    [activeProjectId, editingProjectId]
  );

  const handleRestoreDeletedProject = useCallback(
    async (project: VideoProject) => {
      try {
        await restoreProjectRecord(project);
      } catch {
        // Ignore IDB error
      }
      const filtered = projectsRef.current.filter((p) => p.id !== project.id);
      const nextList = [project, ...filtered].sort(
        (a, b) => b.updatedAt - a.updatedAt
      );
      projectsRef.current = nextList;
      setProjects(nextList);
    },
    []
  );

  const handleRenameProject = useCallback(
    async (projectId: string, nextTitle: string) => {
      const trimmed = nextTitle.trim();
      if (!trimmed) return;
      const target = projectsRef.current.find((p) => p.id === projectId);
      if (!target) return;

      const updated: VideoProject = {
        ...target,
        title: trimmed,
        updatedAt: Date.now(),
      };
      const nextList = projectsRef.current
        .map((p) => (p.id === updated.id ? updated : p))
        .sort((a, b) => b.updatedAt - a.updatedAt);
      projectsRef.current = nextList;
      setProjects(nextList);

      try {
        await saveProject(updated);
      } catch {
        // keep UI responsive
      }
    },
    []
  );

  const handleDuplicateProject = useCallback(
    async (project: VideoProject) => {
      const now = Date.now();
      const copy: VideoProject = {
        ...project,
        id: generateProjectId(),
        title: `${project.title} ${STRINGS.history.copySuffix}`,
        chatHistory: undefined,
        undoSnapshots: undefined,
        ownVoiceClipId: undefined,
        ownVoiceDurationSec: undefined,
        ownVoiceTranscript: undefined,
        createdAt: now,
        updatedAt: now,
      };
      const nextList = [copy, ...projectsRef.current];
      projectsRef.current = nextList;
      setProjects(nextList);

      try {
        await saveProject(copy);
      } catch {
        // keep UI responsive
      }
    },
    []
  );

  const handleAtomicProjectUpdate = useCallback(
    async (updater: (current: VideoProject) => VideoProject) => {
      if (!activeProjectId) return;
      const current = projectsRef.current.find(
        (item) => item.id === activeProjectId
      );
      if (!current) return;

      const updated: VideoProject = {
        ...updater(current),
        updatedAt: Date.now(),
      };

      const nextList = projectsRef.current
        .map((item) => (item.id === updated.id ? updated : item))
        .sort((a, b) => b.updatedAt - a.updatedAt);
      projectsRef.current = nextList;
      setProjects(nextList);

      try {
        await saveProject(updated);
      } catch {
        // Keep in-memory state updated even if storage fails
      }
    },
    [activeProjectId]
  );

  const handleStudioOptionsChange = useCallback(
    async (nextOptions: ProjectOptions) => {
      if (!activeProjectId) {
        setDraftOptions(nextOptions);
        return;
      }

      await handleAtomicProjectUpdate((current) => ({
        ...current,
        options: nextOptions,
        scenePlan: current.scenePlan
          ? {
              ...current.scenePlan,
              aspect: nextOptions.aspectRatio,
              style: nextOptions.style,
            }
          : current.scenePlan,
      }));
    },
    [activeProjectId, handleAtomicProjectUpdate]
  );

  const handleStudioScenePlanChange = useCallback(
    async (nextPlan: ScenePlan) => {
      if (!activeProjectId) {
        setDraftScenePlan(nextPlan);
        return;
      }

      await handleAtomicProjectUpdate((current) => ({
        ...current,
        scenePlan: nextPlan,
        thumbnailDataUrl:
          renderPlanThumbnailDataUrl(nextPlan, current.options.smartText) ??
          current.thumbnailDataUrl,
      }));
    },
    [activeProjectId, handleAtomicProjectUpdate]
  );

  const handleGoHome = useCallback(() => {
    setScreen('home');
  }, []);

  const handleUpdateSettings = useCallback(
    async (nextSettings: AppSettingsRecord) => {
      setSettings(nextSettings);
      try {
        await saveAppSettings(nextSettings);
      } catch {
        // Keep in-memory settings updated
      }
    },
    []
  );

  const handleRefreshProjectsFromBackup = useCallback(async () => {
    try {
      const loadedProjects = await listProjects();
      projectsRef.current = loadedProjects;
      setProjects(loadedProjects);
      if (loadedProjects.length > 0) {
        setActiveProjectId((prev) =>
          prev && loadedProjects.some((p) => p.id === prev)
            ? prev
            : loadedProjects[0].id
        );
      }
    } catch {
      // ignore IndexedDB refresh error
    }
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <div className="relative flex min-h-dvh flex-col bg-[var(--bg-base)] text-[var(--text-primary)]">
        <div
          aria-hidden="true"
          className="jexra-noise-overlay pointer-events-none fixed inset-0 z-0"
        />

        {screen === 'home' ? (
          <TopBar
            onBrandClick={handleGoHome}
            onOpenHistory={() => setHistoryOpen(true)}
            onOpenSettings={() => setSettingsOpen(true)}
            projectCount={projects.length}
          />
        ) : null}

        <main className="relative z-10 flex-1">
          <AnimatePresence mode="wait" initial={false}>
            <motion.div
              key={screen}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4 }}
              transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
            >
              {screen === 'home' ? (
                <HomeView
                  script={scriptDraft}
                  onScriptChange={setScriptDraft}
                  options={homeActiveOptions}
                  onOptionsChange={handleHomeOptionsChange}
                  referenceStyle={homeReferenceStyle}
                  onReferenceStyleChange={handleHomeReferenceStyleChange}
                  voiceMode={draftVoiceMode}
                  onVoiceModeChange={setDraftVoiceMode}
                  voiceName={draftVoiceName}
                  onVoiceNameChange={setDraftVoiceName}
                  settings={settings}
                  onUpdateSettings={handleUpdateSettings}
                  onLaunchWorkspace={handleLaunchWorkspace}
                  onOpenSettings={() => setSettingsOpen(true)}
                />
              ) : (
                <WorkspaceView
                  project={activeProject}
                  settings={settings}
                  draftOptions={draftOptions}
                  draftScenePlan={draftScenePlan}
                  draftReferenceStyle={draftReferenceStyle}
                  onDraftReferenceStyleChange={setDraftReferenceStyle}
                  autoGenerateOnMount={
                    Boolean(activeProject) &&
                    activeProject?.id === pendingAutoGenerateId
                  }
                  onAutoGenerateConsumed={() => setPendingAutoGenerateId(null)}
                  onOptionsChange={handleStudioOptionsChange}
                  onScenePlanChange={handleStudioScenePlanChange}
                  onUpdateProject={handleAtomicProjectUpdate}
                  onGoHome={handleGoHome}
                  onOpenHistory={() => setHistoryOpen(true)}
                  onOpenSettings={() => setSettingsOpen(true)}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </main>

        <HistoryDrawer
          open={historyOpen}
          projects={projects}
          activeProjectId={activeProjectId}
          projectsLoaded={projectsLoaded}
          onClose={() => setHistoryOpen(false)}
          onOpenProject={handleOpenProject}
          onRenameProject={handleRenameProject}
          onDuplicateProject={handleDuplicateProject}
          onDeleteProject={handleDeleteProject}
          onRestoreProject={handleRestoreDeletedProject}
        />

        {/* Settings Sheet */}
        <BottomSheetModal
          open={settingsOpen}
          onClose={() => setSettingsOpen(false)}
          title={STRINGS.settings.heading}
          size="lg"
        >
          <SettingsView
            settings={settings}
            onUpdateSettings={handleUpdateSettings}
            onImportedBackup={handleRefreshProjectsFromBackup}
          />
        </BottomSheetModal>
      </div>
    </MotionConfig>
  );
}
