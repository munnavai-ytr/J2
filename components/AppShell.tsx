'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'motion/react';
import { Clapperboard, Home, Plus, Settings } from 'lucide-react';
import {
  createDefaultAppSettings,
  createDefaultProjectOptions,
  deleteProject,
  deriveProjectTitle,
  getAppSettings,
  listProjects,
  saveAppSettings,
  saveProject,
} from '@/lib/db';
import { createDefaultSamplePlan } from '@/lib/scene-plan';
import { STRINGS } from '@/lib/strings';
import type {
  AppScreen,
  AppSettingsRecord,
  ProjectOptions,
  ReferenceStyleProfile,
  ScenePlan,
  VideoProject,
} from '@/lib/types';
import HomeView from './HomeView';
import SettingsView from './SettingsView';
import StudioView from './StudioView';

function generateProjectId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `proj_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export default function AppShell() {
  const [screen, setScreen] = useState<AppScreen>('home');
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

  const [projects, setProjects] = useState<VideoProject[]>([]);
  const projectsRef = useRef<VideoProject[]>([]);
  const [projectsLoaded, setProjectsLoaded] = useState(false);
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null);
  const [justCreatedNotice, setJustCreatedNotice] = useState(false);

  const [settings, setSettings] = useState<AppSettingsRecord>(() =>
    createDefaultAppSettings()
  );

  useEffect(() => {
    projectsRef.current = projects;
  }, [projects]);

  useEffect(() => {
    let mounted = true;

    Promise.all([listProjects(), getAppSettings()])
      .then(([loadedProjects, loadedSettings]) => {
        if (!mounted) return;
        projectsRef.current = loadedProjects;
        setProjects(loadedProjects);
        setSettings(loadedSettings);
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

  const handleSaveGeneratedProject = useCallback(
    async (payload: {
      script: string;
      options: ProjectOptions;
      plan: ScenePlan;
      modelUsed: string;
    }) => {
      const trimmed = payload.script.trim();
      if (!trimmed) return;

      const now = Date.now();
      const existing = editingProjectId
        ? projectsRef.current.find((item) => item.id === editingProjectId)
        : undefined;

      const previousSnapshot =
        existing?.scenePlan && existing.planSource === 'generated'
          ? {
              scenePlan: existing.scenePlan,
              planSource: existing.planSource,
              generatedWithModel: existing.generatedWithModel,
              targetLength: existing.options.length,
            }
          : existing?.previousPlanSnapshot;

      const activeStyleProfile = existing
        ? (existing.referenceStyle ?? payload.plan.styleProfile)
        : (draftReferenceStyle ?? payload.plan.styleProfile);

      const finalPlan: ScenePlan = activeStyleProfile
        ? { ...payload.plan, styleProfile: activeStyleProfile }
        : payload.plan;

      const projectToSave: VideoProject = existing
        ? {
            ...existing,
            title: deriveProjectTitle(trimmed),
            script: trimmed,
            options: { ...payload.options },
            referenceStyle: activeStyleProfile,
            scenePlan: finalPlan,
            planSource: 'generated',
            generatedWithModel: payload.modelUsed,
            previousPlanSnapshot: previousSnapshot,
            updatedAt: now,
          }
        : {
            id: generateProjectId(),
            title: deriveProjectTitle(trimmed),
            script: trimmed,
            options: { ...payload.options },
            referenceStyle: activeStyleProfile,
            scenePlan: finalPlan,
            planSource: 'generated',
            generatedWithModel: payload.modelUsed,
            createdAt: now,
            updatedAt: now,
          };

      try {
        await saveProject(projectToSave);
      } catch {
        // Proceed to Studio even if storage quota is constrained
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
      setJustCreatedNotice(true);
      setScreen('studio');
    },
    [editingProjectId, draftReferenceStyle]
  );

  const handleSaveDraftWithSample = useCallback(
    async (scriptText: string, optionsSnapshot: ProjectOptions) => {
      const trimmed = scriptText.trim();
      if (!trimmed) return;

      const now = Date.now();
      const existing = editingProjectId
        ? projectsRef.current.find((item) => item.id === editingProjectId)
        : undefined;

      const activeStyleProfile = existing
        ? existing.referenceStyle
        : draftReferenceStyle;
      const baseSample =
        existing?.scenePlan ??
        createDefaultSamplePlan(
          optionsSnapshot.aspectRatio,
          optionsSnapshot.style
        );
      const sampleWithStyle: ScenePlan = activeStyleProfile
        ? { ...baseSample, styleProfile: activeStyleProfile }
        : baseSample;

      const projectToSave: VideoProject = existing
        ? {
            ...existing,
            title: deriveProjectTitle(trimmed),
            script: trimmed,
            options: { ...optionsSnapshot },
            referenceStyle: activeStyleProfile,
            scenePlan: sampleWithStyle,
            planSource: existing.planSource ?? 'sample',
            updatedAt: now,
          }
        : {
            id: generateProjectId(),
            title: deriveProjectTitle(trimmed),
            script: trimmed,
            options: { ...optionsSnapshot },
            referenceStyle: activeStyleProfile,
            scenePlan: sampleWithStyle,
            planSource: 'sample',
            createdAt: now,
            updatedAt: now,
          };

      try {
        await saveProject(projectToSave);
      } catch {
        // Proceed to Studio even if storage quota is constrained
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
      setJustCreatedNotice(false);
      setScreen('studio');
    },
    [editingProjectId, draftReferenceStyle]
  );

  const handleOpenProject = useCallback((project: VideoProject) => {
    setActiveProjectId(project.id);
    setJustCreatedNotice(false);
    setScreen('studio');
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
      }));
    },
    [activeProjectId, handleAtomicProjectUpdate]
  );

  const handleStartNewScript = useCallback(() => {
    setEditingProjectId(null);
    setScriptDraft('');
    setDraftReferenceStyle(undefined);
    setJustCreatedNotice(false);
    setScreen('home');
  }, []);

  const handleEditCurrentInHome = useCallback(() => {
    if (activeProject) {
      setEditingProjectId(activeProject.id);
      setScriptDraft(activeProject.script);
    }
    setJustCreatedNotice(false);
    setScreen('home');
  }, [activeProject]);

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

  const navItems: readonly {
    id: AppScreen;
    label: string;
    Icon: typeof Home;
  }[] = [
    { id: 'home', label: STRINGS.nav.home, Icon: Home },
    { id: 'studio', label: STRINGS.nav.studio, Icon: Clapperboard },
    { id: 'settings', label: STRINGS.nav.settings, Icon: Settings },
  ];

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex min-h-dvh flex-col bg-[#0C0E14] text-[#F3F4F8]">
        {/* Top Bar: 3-zone contract on desktop; compact non-sticky bar on mobile */}
        <header className="relative z-30 border-b border-white/[0.07] bg-[#0C0E14]/95 md:sticky md:top-0 md:backdrop-blur-md">
          <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6 md:h-16">
            {/* Zone 1: Brand wordmark (single text element) */}
            <button
              type="button"
              onClick={() => setScreen('home')}
              className="font-display text-lg font-bold tracking-tight text-[#F3F4F8] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6D6AF6]"
            >
              {STRINGS.brand.name}
            </button>

            {/* Zone 2: Desktop single-line nav links */}
            <nav
              aria-label="প্রধান নেভিগেশন"
              className="hidden items-center gap-7 md:flex"
            >
              {navItems.map(({ id, label }) => {
                const active = screen === id;
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => {
                      if (id !== 'studio') setJustCreatedNotice(false);
                      setScreen(id);
                    }}
                    aria-current={active ? 'page' : undefined}
                    className={`relative flex min-h-[44px] items-center text-sm font-medium transition-colors duration-150 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#6D6AF6] ${
                      active
                        ? 'text-white'
                        : 'text-[#A1A7B8] hover:text-[#F3F4F8]'
                    }`}
                  >
                    <span>{label}</span>
                    {active ? (
                      <span
                        aria-hidden="true"
                        className="absolute inset-x-0 bottom-0 h-0.5 rounded-full bg-[#6D6AF6]"
                      />
                    ) : null}
                  </button>
                );
              })}
            </nav>

            {/* Zone 3: Single primary action */}
            <div className="flex items-center shrink-0">
              <button
                type="button"
                onClick={handleStartNewScript}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#141721] px-3.5 text-xs font-medium text-[#E2E5EE] transition-colors duration-150 hover:bg-[#1B1F2C] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap shrink-0 sm:px-4 sm:text-sm"
              >
                <Plus className="h-4 w-4 text-[#8A87FA]" aria-hidden="true" />
                <span>{STRINGS.nav.newScript}</span>
              </button>
            </div>
          </div>
        </header>

        {/* Main Content */}
        <main className="flex-1 pb-20 md:pb-10">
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
                  settings={settings}
                  onSaveGeneratedProject={handleSaveGeneratedProject}
                  onSaveDraftWithSample={handleSaveDraftWithSample}
                  projects={projects}
                  projectsLoaded={projectsLoaded}
                  onOpenProject={handleOpenProject}
                  onDeleteProject={handleDeleteProject}
                  onImportedBackup={handleRefreshProjectsFromBackup}
                  onOpenSettings={() => setScreen('settings')}
                />
              ) : null}

              {screen === 'studio' ? (
                <StudioView
                  project={activeProject}
                  settings={settings}
                  draftOptions={draftOptions}
                  draftScenePlan={draftScenePlan}
                  draftReferenceStyle={draftReferenceStyle}
                  onDraftReferenceStyleChange={setDraftReferenceStyle}
                  justCreatedNotice={justCreatedNotice}
                  onOptionsChange={handleStudioOptionsChange}
                  onScenePlanChange={handleStudioScenePlanChange}
                  onUpdateProject={handleAtomicProjectUpdate}
                  onGoHome={handleEditCurrentInHome}
                  onOpenSettings={() => setScreen('settings')}
                />
              ) : null}

              {screen === 'settings' ? (
                <SettingsView
                  settings={settings}
                  onUpdateSettings={handleUpdateSettings}
                  onImportedBackup={handleRefreshProjectsFromBackup}
                />
              ) : null}
            </motion.div>
          </AnimatePresence>
        </main>

        {/* Mobile Fixed Bottom Navigation Bar (<= 60px, well within 15% mobile sticky cap) */}
        <nav
          aria-label="মোবাইল নেভিগেশন"
          className="fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.08] bg-[#0C0E14]/95 backdrop-blur-md md:hidden"
        >
          <div className="grid h-[60px] grid-cols-3 items-center px-2">
            {navItems.map(({ id, label, Icon }) => {
              const active = screen === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    if (id !== 'studio') setJustCreatedNotice(false);
                    setScreen(id);
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 rounded-xl transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#6D6AF6] ${
                    active ? 'text-[#8A87FA]' : 'text-[#A1A7B8] hover:text-white'
                  }`}
                >
                  <Icon className="h-5 w-5 shrink-0" aria-hidden="true" />
                  <span className="text-[11px] font-medium leading-tight whitespace-nowrap">
                    {label}
                  </span>
                </button>
              );
            })}
          </div>
        </nav>
      </div>
    </MotionConfig>
  );
}
