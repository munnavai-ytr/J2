'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  Check,
  Download,
  Info,
  Palette,
  Pause,
  Pencil,
  Play,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { mixProjectAudioBuffer } from '@/lib/audio-mixer';
import { loadDecryptedApiKey } from '@/lib/crypto';
import { deleteAudioClip, getAudioClip } from '@/lib/db';
import { detectExportCapabilities } from '@/lib/export-video';
import {
  generateScenePlanWithGemini,
  regenerateSingleSceneWithGemini,
} from '@/lib/gemini-scene-generator';
import { getCachedTtsClipsForScenes } from '@/lib/gemini-tts';
import { DEFAULT_TTS_VOICE_ID } from '@/lib/models';
import { canvas2DRenderer } from '@/lib/renderer/canvas-renderer';
import { ensureCanvasFontsLoaded } from '@/lib/renderer/text';
import {
  adaptSceneTemplate,
  createDefaultSamplePlan,
  getEffectiveSceneNarration,
  getExportDimensions,
  getSceneTimeRanges,
  getTotalDuration,
  remixScenePlanLocally,
  validateScenePlan,
} from '@/lib/scene-plan';
import { STRINGS } from '@/lib/strings';
import { buildSubtitleCues } from '@/lib/subtitles';
import type {
  AppSettingsRecord,
  AudioClipRecord,
  ExportCapabilities,
  GenerationProgressState,
  ProjectOptions,
  ReferenceStyleProfile,
  SceneBarDatum,
  ScenePlan,
  ScenePlanItem,
  SceneTemplate,
  TranscriptSegment,
  VideoProject,
  VideoStyle,
  VoiceMode,
} from '@/lib/types';
import ConfirmDialog from './ConfirmDialog';
import ExportModal from './ExportModal';
import GenerationStatusCard from './GenerationStatusCard';
import OptionsPanel from './OptionsPanel';
import ReferenceStyleModal from './ReferenceStyleModal';
import StudioAudioPanel from './StudioAudioPanel';

interface StudioViewProps {
  project: VideoProject | null;
  settings: AppSettingsRecord;
  draftOptions: ProjectOptions;
  draftScenePlan: ScenePlan;
  draftReferenceStyle?: ReferenceStyleProfile;
  onDraftReferenceStyleChange?: (
    nextStyle: ReferenceStyleProfile | undefined
  ) => void;
  justCreatedNotice: boolean;
  onOptionsChange: (nextOptions: ProjectOptions) => Promise<void>;
  onScenePlanChange: (nextPlan: ScenePlan) => Promise<void>;
  onUpdateProject: (
    updater: (current: VideoProject) => VideoProject
  ) => Promise<void>;
  onGoHome: () => void;
  onOpenSettings: () => void;
}

const STYLE_CYCLE: readonly VideoStyle[] = [
  'Minimal',
  'Bold',
  'Cinematic',
  'Explainer',
];

const TEMPLATE_OPTIONS: readonly SceneTemplate[] = [
  'kinetic_title',
  'bullet_list',
  'big_number',
  'quote',
  'bar_chart',
  'outro',
];

export default function StudioView({
  project,
  settings,
  draftOptions,
  draftScenePlan,
  draftReferenceStyle,
  onDraftReferenceStyleChange,
  justCreatedNotice,
  onOptionsChange,
  onScenePlanChange,
  onUpdateProject,
  onGoHome,
  onOpenSettings,
}: StudioViewProps) {
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [refStyleModalOpen, setRefStyleModalOpen] = useState(false);
  const [regenerateDialogOpen, setRegenerateDialogOpen] = useState(false);
  const [capabilities, setCapabilities] = useState<ExportCapabilities | null>(
    null
  );

  const [remixStep, setRemixStep] = useState(0);
  const [remixNoticeVisible, setRemixNoticeVisible] = useState(false);
  const remixTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [fontsReady, setFontsReady] = useState(false);

  // Per-scene inline editor state
  const [editingSceneId, setEditingSceneId] = useState<string | null>(null);
  const [editHeadline, setEditHeadline] = useState('');
  const [editSubtitle, setEditSubtitle] = useState('');
  const [editItemsText, setEditItemsText] = useState('');
  const [editMetricValue, setEditMetricValue] = useState('');
  const [editMetricSuffix, setEditMetricSuffix] = useState('');
  const [editAuthor, setEditAuthor] = useState('');
  const [editBars, setEditBars] = useState<SceneBarDatum[]>([]);
  const [editHighlightWords, setEditHighlightWords] = useState('');
  const [editDuration, setEditDuration] = useState('2.5');
  const [editNarration, setEditNarration] = useState('');

  // Draft fallback audio metadata when previewing without a saved project
  const [draftVoiceMode, setDraftVoiceMode] = useState<VoiceMode>('ai');
  const [draftVoiceName, setDraftVoiceName] = useState<string>(
    DEFAULT_TTS_VOICE_ID
  );
  const [draftSubtitleOffsetSec, setDraftSubtitleOffsetSec] = useState(0);
  const [draftOwnVoiceClipId, setDraftOwnVoiceClipId] = useState<
    string | undefined
  >(undefined);
  const [draftOwnVoiceDurationSec, setDraftOwnVoiceDurationSec] = useState<
    number | undefined
  >(undefined);
  const [draftOwnVoiceTranscript, setDraftOwnVoiceTranscript] = useState<
    TranscriptSegment[] | undefined
  >(undefined);

  // Cached IndexedDB audio clips & own-voice bytes
  const [voiceClipsBySceneId, setVoiceClipsBySceneId] = useState<
    Record<string, AudioClipRecord>
  >({});
  const [missingVoiceSceneIds, setMissingVoiceSceneIds] = useState<string[]>([]);
  const [ownVoiceBytes, setOwnVoiceBytes] = useState<ArrayBuffer | null>(null);
  const [audioSyncNonce, setAudioSyncNonce] = useState(0);

  // Gemini generation / regeneration state
  const [aiProgress, setAiProgress] = useState<GenerationProgressState>({
    stage: 'idle',
    activeModel: null,
    isRepair: false,
  });
  const [regeneratingSceneId, setRegeneratingSceneId] = useState<string | null>(
    null
  );
  const [isRegeneratingAll, setIsRegeneratingAll] = useState(false);
  const aiBusyRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const currentTimeRef = useRef(0);
  const isPlayingRef = useRef(false);

  // Shared Web Audio clock playback refs
  const audioCtxRef = useRef<AudioContext | null>(null);
  const playbackSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const activeMixedAudioRef = useRef<AudioBuffer | null>(null);
  const audioClockAnchorRef = useRef<{
    audioStartCtxTime: number;
    videoStartOffsetSec: number;
  } | null>(null);

  const activeOptions = project ? project.options : draftOptions;
  const rawPlan = project?.scenePlan ?? draftScenePlan;
  const activeReferenceStyle = project
    ? project.referenceStyle
    : draftReferenceStyle;
  const isSamplePlan = project?.planSource !== 'generated';
  const isAiBusy = isRegeneratingAll || regeneratingSceneId !== null;

  const voiceMode: VoiceMode = project?.voiceMode ?? draftVoiceMode;
  const voiceName: string = project?.voiceName ?? draftVoiceName;
  const subtitleOffsetSec: number =
    project?.subtitleOffsetSec ?? draftSubtitleOffsetSec;
  const ownVoiceClipId: string | undefined = project
    ? project.ownVoiceClipId
    : draftOwnVoiceClipId;
  const ownVoiceDurationSec: number | undefined = project
    ? project.ownVoiceDurationSec
    : draftOwnVoiceDurationSec;
  const ownVoiceTranscript: TranscriptSegment[] | undefined = project
    ? project.ownVoiceTranscript
    : draftOwnVoiceTranscript;

  const validated = useMemo(() => {
    const merged: ScenePlan = {
      ...rawPlan,
      aspect: activeOptions.aspectRatio,
      style: activeOptions.style,
      styleProfile: activeReferenceStyle ?? rawPlan.styleProfile,
    };
    return validateScenePlan(merged);
  }, [
    rawPlan,
    activeOptions.aspectRatio,
    activeOptions.style,
    activeReferenceStyle,
  ]);

  const activePlan = validated.plan;
  const sceneRanges = useMemo(
    () => getSceneTimeRanges(activePlan),
    [activePlan]
  );
  const totalDuration = useMemo(
    () => Math.max(0.5, getTotalDuration(activePlan)),
    [activePlan]
  );
  const previewDims = useMemo(
    () => getExportDimensions(activePlan.aspect, '720p'),
    [activePlan.aspect]
  );

  const clipDurationsBySceneId = useMemo(() => {
    const map: Record<string, number> = {};
    for (const [sceneId, clip] of Object.entries(voiceClipsBySceneId)) {
      map[sceneId] = clip.durationSec;
    }
    return map;
  }, [voiceClipsBySceneId]);

  const subtitleCues = useMemo(
    () =>
      buildSubtitleCues({
        plan: activePlan,
        voiceEnabled: activeOptions.voice,
        voiceMode,
        clipDurationsBySceneId,
        ownVoiceTranscript,
        subtitleOffsetSec,
      }),
    [
      activePlan,
      activeOptions.voice,
      voiceMode,
      clipDurationsBySceneId,
      ownVoiceTranscript,
      subtitleOffsetSec,
    ]
  );

  const stopAudioPlayback = useCallback(() => {
    if (playbackSourceRef.current) {
      try {
        playbackSourceRef.current.onended = null;
        playbackSourceRef.current.stop();
        playbackSourceRef.current.disconnect();
      } catch {
        // ignore already stopped
      }
      playbackSourceRef.current = null;
    }
    audioClockAnchorRef.current = null;
    activeMixedAudioRef.current = null;
  }, []);

  useEffect(() => {
    currentTimeRef.current = currentTime;
  }, [currentTime]);

  useEffect(() => {
    isPlayingRef.current = isPlaying;
  }, [isPlaying]);

  useEffect(() => {
    return () => {
      if (remixTimerRef.current) clearTimeout(remixTimerRef.current);
      abortControllerRef.current?.abort();
      stopAudioPlayback();
      if (audioCtxRef.current && audioCtxRef.current.state !== 'closed') {
        audioCtxRef.current.close().catch(() => {});
      }
    };
  }, [stopAudioPlayback]);

  useEffect(() => {
    let active = true;
    ensureCanvasFontsLoaded().then(() => {
      if (active) setFontsReady(true);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    detectExportCapabilities(activePlan.aspect).then((caps) => {
      if (active) setCapabilities(caps);
    });
    return () => {
      active = false;
    };
  }, [activePlan.aspect]);

  // Load cached AI TTS clips for current scenes + selected voice
  useEffect(() => {
    let active = true;
    getCachedTtsClipsForScenes(activePlan.scenes, voiceName)
      .then((res) => {
        if (!active) return;
        setVoiceClipsBySceneId(res.clipsBySceneId);
        setMissingVoiceSceneIds(res.missingSceneIds);
      })
      .catch(() => {
        if (!active) return;
        setVoiceClipsBySceneId({});
      });
    return () => {
      active = false;
    };
  }, [activePlan.scenes, voiceName, audioSyncNonce]);

  // Load own-voice audio bytes from IndexedDB when clip id changes
  useEffect(() => {
    if (!ownVoiceClipId) {
      return;
    }
    let active = true;
    getAudioClip(ownVoiceClipId)
      .then((clip) => {
        if (!active) return;
        setOwnVoiceBytes(clip?.bytes ?? null);
      })
      .catch(() => {
        if (!active) return;
        setOwnVoiceBytes(null);
      });
    return () => {
      active = false;
    };
  }, [ownVoiceClipId]);

  const resolvedOwnVoiceBytes = ownVoiceClipId ? ownVoiceBytes : null;

  // Draw deterministic frame whenever time, plan, options, subtitles, or font readiness changes
  const drawFrameAt = useCallback(
    (timeSec: number) => {
      const canvas = canvasRef.current;
      if (!canvas) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      canvas2DRenderer.render(ctx, activePlan, timeSec, {
        width: previewDims.width,
        height: previewDims.height,
        smartText: activeOptions.smartText,
        subtitles: activeOptions.subtitles,
        subtitleCues,
      });
    },
    [
      activePlan,
      previewDims.width,
      previewDims.height,
      activeOptions.smartText,
      activeOptions.subtitles,
      subtitleCues,
    ]
  );

  const effectiveTime = Math.min(currentTime, totalDuration);

  useEffect(() => {
    drawFrameAt(effectiveTime);
  }, [drawFrameAt, effectiveTime, fontsReady]);

  // Shared timeline playback RAF loop (audio clock drives preview when active)
  useEffect(() => {
    if (!isPlaying) return;
    let rafId = 0;
    let lastTimestamp: number | null = null;

    const tick = (nowMs: number) => {
      if (!isPlayingRef.current) return;

      let nextTime: number;
      const anchor = audioClockAnchorRef.current;
      const audioCtx = audioCtxRef.current;

      if (anchor && audioCtx && audioCtx.state === 'running') {
        nextTime =
          anchor.videoStartOffsetSec +
          Math.max(0, audioCtx.currentTime - anchor.audioStartCtxTime);
      } else {
        if (lastTimestamp === null) {
          lastTimestamp = nowMs;
        }
        const deltaSec = Math.min(0.1, (nowMs - lastTimestamp) / 1000);
        lastTimestamp = nowMs;
        nextTime = currentTimeRef.current + deltaSec;
      }

      if (nextTime >= totalDuration) {
        currentTimeRef.current = totalDuration;
        setCurrentTime(totalDuration);
        stopAudioPlayback();
        setIsPlaying(false);
        return;
      }

      currentTimeRef.current = nextTime;
      setCurrentTime(nextTime);
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
    };
  }, [isPlaying, totalDuration, stopAudioPlayback]);

  useEffect(() => {
    if (!mobileSheetOpen) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileSheetOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [mobileSheetOpen]);

  const handleTogglePlay = async () => {
    if (isPlaying) {
      stopAudioPlayback();
      setIsPlaying(false);
      return;
    }

    const startOffset =
      currentTime >= totalDuration - 0.03 ? 0 : Math.max(0, currentTime);
    if (startOffset === 0) {
      currentTimeRef.current = 0;
      setCurrentTime(0);
    }

    stopAudioPlayback();

    const needsAudio = activeOptions.voice || activeOptions.soundEffects;
    if (needsAudio) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;

      if (AudioCtx) {
        if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
          audioCtxRef.current = new AudioCtx();
        }
        const ctx = audioCtxRef.current;
        await ctx.resume().catch(() => {});

        try {
          const mixed = await mixProjectAudioBuffer({
            plan: activePlan,
            totalDurationSec: totalDuration,
            voiceEnabled: activeOptions.voice,
            voiceMode,
            voiceClipsBySceneId,
            ownVoiceBytes: resolvedOwnVoiceBytes,
            sfxEnabled: activeOptions.soundEffects,
          });

          if (mixed.buffer && startOffset < mixed.buffer.duration - 0.02) {
            const source = ctx.createBufferSource();
            source.buffer = mixed.buffer;
            source.connect(ctx.destination);
            const startCtxTime = ctx.currentTime + 0.015;
            source.start(startCtxTime, startOffset);

            playbackSourceRef.current = source;
            activeMixedAudioRef.current = mixed.buffer;
            audioClockAnchorRef.current = {
              audioStartCtxTime: startCtxTime,
              videoStartOffsetSec: startOffset,
            };
          }
        } catch {
          // Graceful fallback to visual clock if audio mixing cannot start
        }
      }
    }

    setIsPlaying(true);
  };

  const handleSeek = (value: number) => {
    stopAudioPlayback();
    setIsPlaying(false);
    const clamped = Math.min(Math.max(0, value), totalDuration);
    currentTimeRef.current = clamped;
    setCurrentTime(clamped);
  };

  const handleJumpToScene = (startTime: number) => {
    stopAudioPlayback();
    setIsPlaying(false);
    currentTimeRef.current = startTime;
    setCurrentTime(startTime);
  };

  const populateEditorFields = (scene: ScenePlanItem) => {
    setEditHeadline(scene.texts.headline);
    setEditSubtitle(scene.texts.subtitle ?? '');
    setEditItemsText((scene.texts.items ?? []).join('\n'));
    setEditMetricValue(
      scene.texts.metricValue !== undefined
        ? String(scene.texts.metricValue)
        : ''
    );
    setEditMetricSuffix(scene.texts.metricSuffix ?? '');
    setEditAuthor(scene.texts.quoteAuthor ?? '');
    setEditBars(
      scene.texts.bars ? scene.texts.bars.map((b) => ({ ...b })) : []
    );
    setEditHighlightWords((scene.highlightWords ?? []).join(', '));
    setEditDuration(String(scene.duration));
    setEditNarration(getEffectiveSceneNarration(scene));
  };

  const openSceneEditor = (scene: ScenePlanItem) => {
    if (editingSceneId === scene.id) {
      setEditingSceneId(null);
      return;
    }
    setEditingSceneId(scene.id);
    populateEditorFields(scene);
  };

  const handleSaveSceneEdit = async (scene: ScenePlanItem) => {
    const parsedDuration = Number(editDuration);
    const safeDuration = Number.isFinite(parsedDuration)
      ? Math.round(Math.min(30, Math.max(0.5, parsedDuration)) * 10) / 10
      : scene.duration;

    const parsedHighlights = editHighlightWords
      .split(/[,،]+/)
      .map((w) => w.trim())
      .filter(Boolean)
      .slice(0, 8);

    const updatedScene: ScenePlanItem = {
      ...scene,
      duration: safeDuration,
      narration: editNarration.trim() || undefined,
      highlightWords:
        parsedHighlights.length > 0 ? parsedHighlights : undefined,
      texts: {
        ...scene.texts,
        headline: editHeadline.trim() || scene.texts.headline,
        subtitle: editSubtitle.trim() || undefined,
        items:
          scene.template === 'bullet_list'
            ? editItemsText
                .split('\n')
                .map((l) => l.trim())
                .filter(Boolean)
                .slice(0, 5)
            : scene.texts.items,
        metricValue:
          scene.template === 'big_number' &&
          Number.isFinite(Number(editMetricValue))
            ? Number(editMetricValue)
            : scene.texts.metricValue,
        metricSuffix:
          scene.template === 'big_number'
            ? editMetricSuffix
            : scene.texts.metricSuffix,
        quoteAuthor:
          scene.template === 'quote'
            ? editAuthor.trim() || undefined
            : scene.texts.quoteAuthor,
        bars:
          scene.template === 'bar_chart'
            ? editBars.map((b, idx) => ({
                label: b.label.trim() || `আইটেম ${idx + 1}`,
                value: Number.isFinite(Number(b.value))
                  ? Math.min(100, Math.max(1, Math.round(Number(b.value))))
                  : 50,
              }))
            : scene.texts.bars,
      },
    };

    const nextPlanRaw: ScenePlan = {
      ...activePlan,
      scenes: activePlan.scenes.map((item) =>
        item.id === scene.id ? updatedScene : item
      ),
    };

    const { plan: sanitized } = validateScenePlan(nextPlanRaw);
    setEditingSceneId(null);
    await onScenePlanChange(sanitized);
  };

  const handleChangeSceneTemplate = async (
    scene: ScenePlanItem,
    nextTemplate: SceneTemplate
  ) => {
    if (scene.template === nextTemplate) return;
    const adapted = adaptSceneTemplate(scene, nextTemplate);
    const nextPlanRaw: ScenePlan = {
      ...activePlan,
      scenes: activePlan.scenes.map((item) =>
        item.id === scene.id ? adapted : item
      ),
    };
    const { plan: sanitized } = validateScenePlan(nextPlanRaw);
    const updatedAdapted = sanitized.scenes.find((s) => s.id === scene.id);
    if (editingSceneId === scene.id && updatedAdapted) {
      populateEditorFields(updatedAdapted);
    }
    await onScenePlanChange(sanitized);
  };

  const handleMoveScene = async (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= activePlan.scenes.length) return;
    const nextScenes = [...activePlan.scenes];
    const [moved] = nextScenes.splice(index, 1);
    nextScenes.splice(targetIndex, 0, moved);
    const nextPlan: ScenePlan = {
      ...activePlan,
      scenes: nextScenes,
    };
    await onScenePlanChange(nextPlan);
  };

  const handleDeleteScene = async (sceneId: string) => {
    if (activePlan.scenes.length <= 1) return;
    setIsPlaying(false);
    if (editingSceneId === sceneId) {
      setEditingSceneId(null);
    }
    const nextScenes = activePlan.scenes.filter((s) => s.id !== sceneId);
    const nextPlan: ScenePlan = {
      ...activePlan,
      scenes: nextScenes,
    };
    await onScenePlanChange(nextPlan);
  };

  const handleCycleStyleLocally = async () => {
    const currentIdx = STYLE_CYCLE.indexOf(activeOptions.style);
    const nextStyle = STYLE_CYCLE[(currentIdx + 1) % STYLE_CYCLE.length];
    const nextOptions: ProjectOptions = {
      ...activeOptions,
      style: nextStyle,
    };
    await onOptionsChange(nextOptions);
  };

  const handleOneTapRemix = async () => {
    const nextStep = remixStep + 1;
    setRemixStep(nextStep);
    const remixed = remixScenePlanLocally(activePlan, nextStep);
    await onScenePlanChange(remixed);
    setRemixNoticeVisible(true);
    if (remixTimerRef.current) clearTimeout(remixTimerRef.current);
    remixTimerRef.current = setTimeout(() => {
      setRemixNoticeVisible(false);
    }, 3200);
  };

  const handleApplyReferenceStyle = async (profile: ReferenceStyleProfile) => {
    if (project) {
      await onUpdateProject((current) => ({
        ...current,
        referenceStyle: profile,
        options: {
          ...current.options,
          style: profile.mappedStyle,
        },
        scenePlan: current.scenePlan
          ? {
              ...current.scenePlan,
              style: profile.mappedStyle,
              styleProfile: profile,
            }
          : {
              ...activePlan,
              style: profile.mappedStyle,
              styleProfile: profile,
            },
      }));
    } else {
      onDraftReferenceStyleChange?.(profile);
      await onOptionsChange({
        ...activeOptions,
        style: profile.mappedStyle,
      });
      await onScenePlanChange({
        ...activePlan,
        style: profile.mappedStyle,
        styleProfile: profile,
      });
    }
  };

  const handleRemoveReferenceStyle = async () => {
    if (project) {
      await onUpdateProject((current) => ({
        ...current,
        referenceStyle: undefined,
        scenePlan: current.scenePlan
          ? {
              ...current.scenePlan,
              styleProfile: undefined,
            }
          : current.scenePlan,
      }));
    } else {
      onDraftReferenceStyleChange?.(undefined);
      await onScenePlanChange({
        ...activePlan,
        styleProfile: undefined,
      });
    }
  };

  const handleResetSamplePlan = async () => {
    setIsPlaying(false);
    setEditingSceneId(null);
    currentTimeRef.current = 0;
    setCurrentTime(0);
    const fresh = createDefaultSamplePlan(
      activeOptions.aspectRatio,
      activeOptions.style
    );
    if (project) {
      await onUpdateProject((current) => ({
        ...current,
        scenePlan: fresh,
        planSource: 'sample',
        generatedWithModel: undefined,
      }));
    } else {
      await onScenePlanChange(fresh);
    }
  };

  const handleCancelAi = () => {
    abortControllerRef.current?.abort();
  };

  const handleRegenerateAll = async () => {
    if (!project || !project.script.trim() || aiBusyRef.current) return;
    setRegenerateDialogOpen(false);
    aiBusyRef.current = true;
    setIsRegeneratingAll(true);
    setIsPlaying(false);
    setEditingSceneId(null);
    setAiProgress({ stage: 'idle', activeModel: null, isRepair: false });

    const apiKey = await loadDecryptedApiKey().catch(() => null);
    if (!apiKey) {
      aiBusyRef.current = false;
      setIsRegeneratingAll(false);
      setAiProgress({
        stage: 'error',
        activeModel: null,
        isRepair: false,
        message: STRINGS.home.missingKeyBody,
      });
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const result = await generateScenePlanWithGemini({
        apiKey,
        selectedTextModel: settings.selectedTextModel,
        modelAvailability: settings.modelAvailability,
        script: project.script,
        style: activeOptions.style,
        styleProfile: activeReferenceStyle,
        aspect: activeOptions.aspectRatio,
        length: activeOptions.length,
        smartText: activeOptions.smartText,
        onProgress: setAiProgress,
        signal: controller.signal,
      });

      if (result.ok) {
        currentTimeRef.current = 0;
        setCurrentTime(0);
        await onUpdateProject((current) => ({
          ...current,
          previousPlanSnapshot: current.scenePlan
            ? {
                scenePlan: current.scenePlan,
                planSource: current.planSource ?? 'sample',
                generatedWithModel: current.generatedWithModel,
                targetLength: current.options.length,
              }
            : current.previousPlanSnapshot,
          scenePlan: result.plan,
          planSource: 'generated',
          generatedWithModel: result.modelUsed,
        }));
      }
    } finally {
      abortControllerRef.current = null;
      aiBusyRef.current = false;
      setIsRegeneratingAll(false);
    }
  };

  const handleUndoRegenerate = async () => {
    if (!project?.previousPlanSnapshot) return;
    const snap = project.previousPlanSnapshot;
    setIsPlaying(false);
    setEditingSceneId(null);
    currentTimeRef.current = 0;
    setCurrentTime(0);
    setAiProgress({ stage: 'idle', activeModel: null, isRepair: false });

    await onUpdateProject((current) => ({
      ...current,
      scenePlan: snap.scenePlan,
      planSource: snap.planSource,
      generatedWithModel: snap.generatedWithModel,
      options: {
        ...current.options,
        aspectRatio: snap.scenePlan.aspect,
        style: snap.scenePlan.style,
        length: snap.targetLength ?? current.options.length,
      },
      previousPlanSnapshot: undefined,
    }));
  };

  const handleRegenerateSingleScene = async (
    scene: ScenePlanItem,
    sceneIndex: number
  ) => {
    if (!project || aiBusyRef.current) return;
    aiBusyRef.current = true;
    setRegeneratingSceneId(scene.id);
    setIsPlaying(false);
    setAiProgress({ stage: 'idle', activeModel: null, isRepair: false });

    const apiKey = await loadDecryptedApiKey().catch(() => null);
    if (!apiKey) {
      aiBusyRef.current = false;
      setRegeneratingSceneId(null);
      setAiProgress({
        stage: 'error',
        activeModel: null,
        isRepair: false,
        message: STRINGS.home.missingKeyBody,
      });
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const result = await regenerateSingleSceneWithGemini({
        apiKey,
        selectedTextModel: settings.selectedTextModel,
        modelAvailability: settings.modelAvailability,
        script: project.script,
        plan: activePlan,
        sceneIndex,
        smartText: activeOptions.smartText,
        onProgress: setAiProgress,
        signal: controller.signal,
      });

      if (result.ok) {
        const nextPlan: ScenePlan = {
          ...activePlan,
          scenes: activePlan.scenes.map((item) =>
            item.id === scene.id ? result.scene : item
          ),
        };
        if (editingSceneId === scene.id) {
          populateEditorFields(result.scene);
        }
        await onUpdateProject((current) => ({
          ...current,
          scenePlan: nextPlan,
          generatedWithModel: result.modelUsed,
        }));
      }
    } finally {
      abortControllerRef.current = null;
      aiBusyRef.current = false;
      setRegeneratingSceneId(null);
    }
  };

  const handleVoiceModeChange = async (nextMode: VoiceMode) => {
    stopAudioPlayback();
    setIsPlaying(false);
    if (project) {
      await onUpdateProject((current) => ({
        ...current,
        voiceMode: nextMode,
      }));
    } else {
      setDraftVoiceMode(nextMode);
    }
  };

  const handleVoiceNameChange = async (nextVoice: string) => {
    stopAudioPlayback();
    setIsPlaying(false);
    if (project) {
      await onUpdateProject((current) => ({
        ...current,
        voiceName: nextVoice,
      }));
    } else {
      setDraftVoiceName(nextVoice);
    }
  };

  const handleSubtitleOffsetChange = async (offsetSec: number) => {
    const clamped = Math.round(Math.max(-2.5, Math.min(2.5, offsetSec)) * 10) / 10;
    if (project) {
      await onUpdateProject((current) => ({
        ...current,
        subtitleOffsetSec: clamped,
      }));
    } else {
      setDraftSubtitleOffsetSec(clamped);
    }
  };

  const handleApplyGeneratedVoices = async (payload: {
    clipsBySceneId: Record<string, AudioClipRecord>;
    updatedDurationsBySceneId: Record<string, number>;
  }) => {
    stopAudioPlayback();
    setIsPlaying(false);
    setVoiceClipsBySceneId(payload.clipsBySceneId);
    setMissingVoiceSceneIds([]);
    setAudioSyncNonce((n) => n + 1);

    const nextPlan: ScenePlan = {
      ...activePlan,
      scenes: activePlan.scenes.map((scene) => ({
        ...scene,
        duration:
          payload.updatedDurationsBySceneId[scene.id] ?? scene.duration,
      })),
    };
    const { plan: sanitized } = validateScenePlan(nextPlan);
    await onScenePlanChange(sanitized);
  };

  const handleSaveOwnVoice = async (payload: {
    clip: AudioClipRecord;
    transcript?: TranscriptSegment[];
  }) => {
    stopAudioPlayback();
    setIsPlaying(false);
    setOwnVoiceBytes(payload.clip.bytes);
    if (project) {
      await onUpdateProject((current) => ({
        ...current,
        voiceMode: 'own',
        ownVoiceClipId: payload.clip.id,
        ownVoiceDurationSec: payload.clip.durationSec,
        ownVoiceTranscript: payload.transcript,
      }));
    } else {
      setDraftVoiceMode('own');
      setDraftOwnVoiceClipId(payload.clip.id);
      setDraftOwnVoiceDurationSec(payload.clip.durationSec);
      setDraftOwnVoiceTranscript(payload.transcript);
    }
  };

  const handleDeleteOwnVoice = async () => {
    stopAudioPlayback();
    setIsPlaying(false);
    if (ownVoiceClipId) {
      await deleteAudioClip(ownVoiceClipId).catch(() => {});
    }
    setOwnVoiceBytes(null);
    if (project) {
      await onUpdateProject((current) => ({
        ...current,
        ownVoiceClipId: undefined,
        ownVoiceDurationSec: undefined,
        ownVoiceTranscript: undefined,
      }));
    } else {
      setDraftOwnVoiceClipId(undefined);
      setDraftOwnVoiceDurationSec(undefined);
      setDraftOwnVoiceTranscript(undefined);
    }
  };

  const handleApplyOwnVoiceTiming = async (payload: {
    durationsBySceneId: Record<string, number>;
    narrationBySceneId?: Record<string, string>;
    transcript?: TranscriptSegment[];
  }) => {
    stopAudioPlayback();
    setIsPlaying(false);
    const nextPlan: ScenePlan = {
      ...activePlan,
      scenes: activePlan.scenes.map((scene) => ({
        ...scene,
        duration: payload.durationsBySceneId[scene.id] ?? scene.duration,
        narration:
          payload.narrationBySceneId?.[scene.id] !== undefined
            ? payload.narrationBySceneId[scene.id]
            : scene.narration,
      })),
    };
    const { plan: sanitized } = validateScenePlan(nextPlan);

    if (project) {
      await onUpdateProject((current) => ({
        ...current,
        scenePlan: sanitized,
        ownVoiceTranscript:
          payload.transcript !== undefined
            ? payload.transcript
            : current.ownVoiceTranscript,
      }));
    } else {
      await onScenePlanChange(sanitized);
      if (payload.transcript !== undefined) {
        setDraftOwnVoiceTranscript(payload.transcript);
      }
    }
  };

  const handleAdjustSceneDuration = async (
    sceneId: string,
    deltaSec: number
  ) => {
    stopAudioPlayback();
    setIsPlaying(false);
    const nextPlan: ScenePlan = {
      ...activePlan,
      scenes: activePlan.scenes.map((scene) =>
        scene.id === sceneId
          ? {
              ...scene,
              duration:
                Math.round(
                  Math.max(0.8, Math.min(30, scene.duration + deltaSec)) * 10
                ) / 10,
            }
          : scene
      ),
    };
    const { plan: sanitized } = validateScenePlan(nextPlan);
    await onScenePlanChange(sanitized);
  };

  const totalNarrationCount = useMemo(
    () =>
      activePlan.scenes.filter((s) => getEffectiveSceneNarration(s).length > 0)
        .length,
    [activePlan.scenes]
  );

  const activeSceneIndex = useMemo(() => {
    for (let i = 0; i < sceneRanges.length; i++) {
      if (
        effectiveTime < sceneRanges[i].endTime ||
        i === sceneRanges.length - 1
      ) {
        return i;
      }
    }
    return 0;
  }, [sceneRanges, effectiveTime]);

  const aspectBoxClass =
    activePlan.aspect === '9:16'
      ? 'aspect-[9/16] max-h-[380px] sm:max-h-[430px] w-auto'
      : activePlan.aspect === '1:1'
        ? 'aspect-square max-h-[340px] sm:max-h-[390px] w-auto'
        : 'aspect-video w-full max-w-[580px]';

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-5 sm:px-6 lg:py-7">
      {/* Studio sub-header */}
      <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <button
            type="button"
            onClick={onGoHome}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#141721] px-3.5 text-sm font-medium text-[#E2E5EE] transition-colors duration-150 hover:bg-[#1B1F2C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>{STRINGS.studio.backToHome}</span>
          </button>

          <div className="min-w-0">
            <h1 className="truncate text-lg font-semibold text-[#F3F4F8]">
              {project ? project.title : STRINGS.studio.title}
            </h1>
            <p className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-[#6F7689] tabular-nums">
              {project ? (
                <>
                  <Check
                    className="h-3.5 w-3.5 text-emerald-400"
                    aria-hidden="true"
                  />
                  <span>{STRINGS.studio.savedBadge}</span>
                  <span aria-hidden="true">·</span>
                </>
              ) : null}
              <span>{activeOptions.aspectRatio}</span>
              <span aria-hidden="true">·</span>
              <span>{activeOptions.style}</span>
              <span aria-hidden="true">·</span>
              <span>{totalDuration.toFixed(1)}s</span>
              <span aria-hidden="true">·</span>
              {isSamplePlan ? (
                <span className="font-medium text-amber-300">
                  {STRINGS.studio.sampleBadge}
                </span>
              ) : (
                <span className="font-mono text-[#8A87FA]">
                  {project?.generatedWithModel || STRINGS.studio.generatedLabel}
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => void handleCycleStyleLocally()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#141721] px-3.5 text-xs font-medium text-[#E2E5EE] transition-colors duration-150 hover:bg-[#1B1F2C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap shrink-0"
          >
            <Palette className="h-4 w-4 text-[#8A87FA]" aria-hidden="true" />
            <span>{STRINGS.studio.anotherStyleBtn}</span>
          </button>

          <button
            type="button"
            disabled={isAiBusy}
            onClick={() => void handleOneTapRemix()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#6D6AF6]/35 bg-[#6D6AF6]/12 px-3.5 text-xs font-medium text-[#E2E5EE] transition-colors duration-150 hover:bg-[#6D6AF6]/22 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap shrink-0"
          >
            <Sparkles className="h-4 w-4 text-[#8A87FA]" aria-hidden="true" />
            <span>{STRINGS.studio.oneTapRemixBtn}</span>
          </button>

          <button
            type="button"
            onClick={() => {
              stopAudioPlayback();
              setIsPlaying(false);
              setExportModalOpen(true);
            }}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#6D6AF6] px-4 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#7A77F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap shrink-0"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>{STRINGS.export.openExportCta}</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileSheetOpen(true)}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/[0.1] bg-[#141721] px-3.5 text-sm font-medium text-[#E2E5EE] transition-colors duration-150 hover:bg-[#1B1F2C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] lg:hidden whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            <span>{STRINGS.studio.openOptionsSheet}</span>
          </button>
        </div>
      </div>

      {remixNoticeVisible ? (
        <div
          role="status"
          className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-4 py-2.5 text-xs text-emerald-200"
        >
          <Sparkles className="h-4 w-4 shrink-0 text-emerald-300" aria-hidden="true" />
          <span>{STRINGS.studio.remixDoneNotice}</span>
        </div>
      ) : null}

      {/* Honest Sample vs Generated Notice */}
      {isSamplePlan ? (
        <div
          role="status"
          className="mb-5 flex flex-wrap items-start justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#141721] p-4"
        >
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <Info
              className="mt-0.5 h-5 w-5 shrink-0 text-amber-300"
              aria-hidden="true"
            />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#F3F4F8]">
                {STRINGS.studio.phaseTwoNoticeTitle}
              </p>
              <p className="mt-0.5 text-xs leading-relaxed text-[#A1A7B8] sm:text-sm">
                {STRINGS.studio.phaseTwoNoticeBody}
              </p>
            </div>
          </div>
          {project?.script?.trim() ? (
            <button
              type="button"
              disabled={isAiBusy}
              onClick={() => void handleRegenerateAll()}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#6D6AF6] px-4 text-xs font-semibold text-white transition-colors duration-150 hover:bg-[#7A77F8] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{STRINGS.studio.generateFromScriptNow}</span>
            </button>
          ) : null}
        </div>
      ) : justCreatedNotice ? (
        <div
          role="status"
          className="mb-5 flex items-start gap-3 rounded-2xl border border-[#6D6AF6]/45 bg-[#6D6AF6]/12 p-4"
        >
          <Sparkles
            className="mt-0.5 h-5 w-5 shrink-0 text-[#8A87FA]"
            aria-hidden="true"
          />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-[#F3F4F8]">
              {STRINGS.studio.generatedReadyNoticeTitle}
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-[#A1A7B8] sm:text-sm">
              {STRINGS.studio.generatedReadyNoticeBody}
            </p>
          </div>
        </div>
      ) : null}

      {/* AI Generation / Single-Scene Regeneration Live Status */}
      {aiProgress.stage !== 'idle' ? (
        <div className="mb-5">
          <GenerationStatusCard
            progress={aiProgress}
            onCancel={handleCancelAi}
            showSettingsAction={
              aiProgress.stage === 'error' &&
              (aiProgress.message === STRINGS.generation.errorInvalidKey ||
                aiProgress.message === STRINGS.home.missingKeyBody)
            }
            onOpenSettings={onOpenSettings}
          />
        </div>
      ) : null}

      {/* Validation Warnings (if any) */}
      {validated.warnings.length > 0 ? (
        <div
          role="alert"
          className="mb-5 flex items-start gap-3 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs text-amber-200"
        >
          <AlertTriangle
            className="mt-0.5 h-4 w-4 shrink-0 text-amber-400"
            aria-hidden="true"
          />
          <div>
            <p className="font-semibold">
              {STRINGS.studio.validationWarningTitle}
            </p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-amber-200/85">
              {validated.warnings.map((w, idx) => (
                <li key={idx}>{w}</li>
              ))}
            </ul>
          </div>
        </div>
      ) : null}

      {!project ? (
        <div className="mb-6 flex flex-col items-start justify-between gap-4 rounded-2xl border border-white/[0.08] bg-[#141721] p-5 sm:flex-row sm:items-center">
          <div>
            <p className="text-sm font-semibold text-[#F3F4F8]">
              {STRINGS.studio.noProjectTitle}
            </p>
            <p className="mt-1 text-xs leading-relaxed text-[#A1A7B8]">
              {STRINGS.studio.noProjectBody}
            </p>
          </div>
          <button
            type="button"
            onClick={onGoHome}
            className="min-h-[44px] rounded-xl bg-[#6D6AF6] px-4 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#7A77F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap shrink-0"
          >
            {STRINGS.studio.goToHomeCta}
          </button>
        </div>
      ) : null}

      {/* Main Split Layout */}
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <div className="min-w-0 flex-1 space-y-6">
          {/* Live Canvas Preview + Playback Bar */}
          <section aria-labelledby="studio-preview-heading">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2
                  id="studio-preview-heading"
                  className="text-sm font-semibold text-[#E2E5EE]"
                >
                  {STRINGS.studio.previewHeading}
                </h2>
                {isSamplePlan ? (
                  <>
                    <span aria-hidden="true" className="text-[#6F7689]">
                      ·
                    </span>
                    <span className="text-xs font-medium text-amber-300">
                      {STRINGS.studio.sampleBadge}
                    </span>
                  </>
                ) : project?.generatedWithModel ? (
                  <>
                    <span aria-hidden="true" className="text-[#6F7689]">
                      ·
                    </span>
                    <span className="font-mono text-xs text-[#8A87FA]">
                      {project.generatedWithModel}
                    </span>
                  </>
                ) : null}
              </div>
              <span className="text-xs text-[#6F7689] tabular-nums">
                {activeOptions.aspectRatio} · {activePlan.fps} FPS ·{' '}
                {activeOptions.engine}
              </span>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#10131C] p-4 sm:p-6">
              <div className="flex min-h-[240px] items-center justify-center">
                <canvas
                  ref={canvasRef}
                  width={previewDims.width}
                  height={previewDims.height}
                  className={`${aspectBoxClass} rounded-xl border border-white/[0.08] bg-[#0C0E14] shadow-xl`}
                />
              </div>

              {/* Playback & Seek Bar */}
              <div className="mt-4 flex items-center gap-3 border-t border-white/[0.07] pt-3.5">
                <button
                  type="button"
                  onClick={() => void handleTogglePlay()}
                  aria-label={
                    isPlaying ? STRINGS.studio.pause : STRINGS.studio.play
                  }
                  className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-[#6D6AF6] text-white transition-colors duration-150 hover:bg-[#7A77F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6]"
                >
                  {isPlaying ? (
                    <Pause className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Play className="h-4 w-4 translate-x-0.5" aria-hidden="true" />
                  )}
                </button>

                <div className="flex min-h-[44px] flex-1 items-center">
                  <input
                    type="range"
                    min={0}
                    max={totalDuration}
                    step={0.033}
                    value={effectiveTime}
                    onChange={(event) => handleSeek(Number(event.target.value))}
                    aria-label={STRINGS.studio.seekAria}
                    className="h-2 w-full cursor-pointer accent-[#6D6AF6]"
                  />
                </div>

                <span className="shrink-0 font-mono text-xs text-[#A1A7B8] tabular-nums">
                  {effectiveTime.toFixed(1)}s / {totalDuration.toFixed(1)}s
                </span>
              </div>
            </div>
          </section>

          {/* Mobile/Tablet Quick Options Trigger */}
          <div className="lg:hidden">
            <button
              type="button"
              onClick={() => setMobileSheetOpen(true)}
              className="flex min-h-[48px] w-full items-center justify-between rounded-2xl border border-white/[0.08] bg-[#141721] px-4 text-left transition-colors duration-150 hover:bg-[#1B1F2C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6]"
            >
              <span className="flex items-center gap-2.5 text-sm font-medium text-[#F3F4F8]">
                <SlidersHorizontal
                  className="h-4 w-4 text-[#8A87FA]"
                  aria-hidden="true"
                />
                <span>{STRINGS.studio.openOptionsSheet}</span>
              </span>
              <span className="text-xs text-[#A1A7B8] tabular-nums">
                {activeOptions.aspectRatio} · {activeOptions.style}
              </span>
            </button>
          </div>

          {/* Voice, Sound Effects & Subtitles Audio Sync Panel */}
          <StudioAudioPanel
            projectId={project?.id ?? 'sample_draft'}
            plan={activePlan}
            totalDurationSec={totalDuration}
            settings={settings}
            voiceEnabled={activeOptions.voice}
            sfxEnabled={activeOptions.soundEffects}
            subtitlesEnabled={activeOptions.subtitles}
            voiceMode={voiceMode}
            voiceName={voiceName}
            subtitleOffsetSec={subtitleOffsetSec}
            ownVoiceClipId={ownVoiceClipId}
            ownVoiceDurationSec={ownVoiceDurationSec}
            ownVoiceTranscript={ownVoiceTranscript}
            ownVoiceBytes={resolvedOwnVoiceBytes}
            cachedClipCount={Object.keys(voiceClipsBySceneId).length}
            missingVoiceCount={missingVoiceSceneIds.length}
            totalNarrationCount={totalNarrationCount}
            onStopPlayback={() => {
              stopAudioPlayback();
              setIsPlaying(false);
            }}
            onVoiceModeChange={handleVoiceModeChange}
            onVoiceNameChange={handleVoiceNameChange}
            onSubtitleOffsetChange={handleSubtitleOffsetChange}
            onApplyGeneratedVoices={handleApplyGeneratedVoices}
            onSaveOwnVoice={handleSaveOwnVoice}
            onDeleteOwnVoice={handleDeleteOwnVoice}
            onApplyOwnVoiceTiming={handleApplyOwnVoiceTiming}
            onAdjustSceneDuration={handleAdjustSceneDuration}
            onOpenSettings={onOpenSettings}
          />

          {/* Interactive Scene List & Editor */}
          <section aria-labelledby="studio-scenes-heading">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <h2
                  id="studio-scenes-heading"
                  className="text-sm font-semibold text-[#E2E5EE]"
                >
                  {STRINGS.studio.scenesHeading}
                </h2>
                <span aria-hidden="true" className="text-[#6F7689]">
                  ·
                </span>
                <span className="text-xs font-medium text-[#A1A7B8] tabular-nums">
                  {isSamplePlan
                    ? `${STRINGS.studio.sampleBadge} (${sceneRanges.length})`
                    : `${sceneRanges.length}`}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {project?.previousPlanSnapshot ? (
                  <button
                    type="button"
                    disabled={isAiBusy}
                    onClick={() => void handleUndoRegenerate()}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-amber-500/35 bg-amber-500/10 px-3 text-xs font-medium text-amber-200 transition-colors duration-150 hover:bg-amber-500/20 disabled:opacity-50 whitespace-nowrap"
                  >
                    <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{STRINGS.studio.undoRegenerateBtn}</span>
                  </button>
                ) : null}

                {project?.script?.trim() && !isSamplePlan ? (
                  <button
                    type="button"
                    disabled={isAiBusy}
                    onClick={() => setRegenerateDialogOpen(true)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#141721] px-3 text-xs font-medium text-[#E2E5EE] transition-colors duration-150 hover:bg-[#1B1F2C] disabled:opacity-50 whitespace-nowrap"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-[#8A87FA]" aria-hidden="true" />
                    <span>{STRINGS.studio.regenerateAllBtn}</span>
                  </button>
                ) : null}

                {isSamplePlan ? (
                  <button
                    type="button"
                    disabled={isAiBusy}
                    onClick={() => void handleResetSamplePlan()}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-[#A1A7B8] transition-colors duration-150 hover:bg-white/[0.05] hover:text-white disabled:opacity-50 whitespace-nowrap"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{STRINGS.studio.resetSamplePlan}</span>
                  </button>
                ) : null}
              </div>
            </div>

            <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#141721]">
              {sceneRanges.map((range) => {
                const { scene, index, startTime } = range;
                const isActive = index === activeSceneIndex;
                const isEditing = editingSceneId === scene.id;
                const isThisSceneRegenerating =
                  regeneratingSceneId === scene.id;

                return (
                  <div
                    key={scene.id}
                    className={`p-3 transition-colors duration-150 first:rounded-t-2xl last:rounded-b-2xl ${
                      isActive ? 'bg-[#6D6AF6]/[0.08]' : ''
                    }`}
                  >
                    {/* Scene Header & Tap-to-Seek */}
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <button
                        type="button"
                        onClick={() => handleJumpToScene(startTime)}
                        className="flex min-h-[48px] min-w-0 flex-1 flex-col items-start justify-center rounded-xl px-2 py-1 text-left transition-colors hover:bg-white/[0.03] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6]"
                      >
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#A1A7B8] tabular-nums">
                          <span
                            className={`font-semibold ${
                              isActive ? 'text-[#8A87FA]' : 'text-[#E2E5EE]'
                            }`}
                          >
                            {STRINGS.studio.sceneSlotLabel} {index + 1}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{STRINGS.studio.templates[scene.template]}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {scene.duration.toFixed(1)}{' '}
                            {STRINGS.studio.sceneSecondsSuffix}
                          </span>
                        </div>
                        <span className="mt-1 w-full truncate text-sm font-medium text-[#F3F4F8]">
                          {scene.texts.headline}
                        </span>
                      </button>

                      {/* Reorder + Edit + Delete Controls */}
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={index === 0 || isAiBusy}
                          onClick={() => void handleMoveScene(index, -1)}
                          aria-label={`${STRINGS.studio.moveSceneUpAria} (${index + 1})`}
                          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#1B1F2C] text-[#A1A7B8] transition-colors hover:bg-[#242A3B] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ArrowUp className="h-4 w-4" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          disabled={
                            index === sceneRanges.length - 1 || isAiBusy
                          }
                          onClick={() => void handleMoveScene(index, 1)}
                          aria-label={`${STRINGS.studio.moveSceneDownAria} (${index + 1})`}
                          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#1B1F2C] text-[#A1A7B8] transition-colors hover:bg-[#242A3B] hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <ArrowDown className="h-4 w-4" aria-hidden="true" />
                        </button>

                        <button
                          type="button"
                          onClick={() => openSceneEditor(scene)}
                          aria-expanded={isEditing}
                          aria-label={`${STRINGS.studio.editScene} ${index + 1}`}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#1B1F2C] px-3 text-xs font-medium text-[#E2E5EE] transition-colors duration-150 hover:bg-[#242A3B] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>
                            {isEditing
                              ? STRINGS.studio.closeEdit
                              : STRINGS.studio.editScene}
                          </span>
                        </button>

                        <button
                          type="button"
                          disabled={sceneRanges.length <= 1 || isAiBusy}
                          title={
                            sceneRanges.length <= 1
                              ? STRINGS.studio.deleteSceneDisabledHint
                              : STRINGS.studio.deleteSceneAria
                          }
                          onClick={() => void handleDeleteScene(scene.id)}
                          aria-label={`${STRINGS.studio.deleteSceneAria} ${index + 1}`}
                          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#1B1F2C] text-[#A1A7B8] transition-colors hover:border-red-500/35 hover:bg-red-500/12 hover:text-red-400 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    {/* Per-Scene Template Selector & Regenerate Single Scene Row */}
                    <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.05] pt-2.5">
                      <label className="flex items-center gap-2 text-xs text-[#A1A7B8]">
                        <span className="shrink-0">
                          {STRINGS.studio.changeTemplateLabel}:
                        </span>
                        <select
                          value={scene.template}
                          disabled={isAiBusy}
                          onChange={(e) =>
                            void handleChangeSceneTemplate(
                              scene,
                              e.target.value as SceneTemplate
                            )
                          }
                          aria-label={`${STRINGS.studio.changeTemplateLabel} ${index + 1}`}
                          className="min-h-[44px] rounded-xl border border-white/[0.08] bg-[#0E1119] px-3 text-xs font-medium text-[#F3F4F8] focus:border-[#6D6AF6]/70 focus:outline-none disabled:opacity-50"
                        >
                          {TEMPLATE_OPTIONS.map((tpl) => (
                            <option key={tpl} value={tpl}>
                              {STRINGS.studio.templates[tpl]}
                            </option>
                          ))}
                        </select>
                      </label>

                      {project ? (
                        <button
                          type="button"
                          disabled={isAiBusy}
                          onClick={() =>
                            void handleRegenerateSingleScene(scene, index)
                          }
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#6D6AF6]/35 bg-[#6D6AF6]/10 px-3.5 text-xs font-medium text-[#C5C3FF] transition-colors duration-150 hover:bg-[#6D6AF6]/20 hover:text-white disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${
                              isThisSceneRegenerating ? 'animate-spin' : ''
                            }`}
                            aria-hidden="true"
                          />
                          <span>
                            {isThisSceneRegenerating
                              ? STRINGS.studio.regeneratingSceneLabel
                              : STRINGS.studio.regenerateSceneBtn}
                          </span>
                        </button>
                      ) : null}
                    </div>

                    {/* Inline Scene Text & Duration Editor */}
                    {isEditing ? (
                      <div className="mt-3 space-y-3 rounded-xl border border-white/[0.08] bg-[#0E1119] p-4">
                        <div>
                          <label className="mb-1.5 block text-xs font-medium text-[#A1A7B8]">
                            {STRINGS.studio.headlineLabel}
                          </label>
                          <input
                            type="text"
                            value={editHeadline}
                            onChange={(e) => setEditHeadline(e.target.value)}
                            className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#141721] px-3 text-sm text-[#F3F4F8] focus:border-[#6D6AF6]/70 focus:outline-none"
                          />
                        </div>

                        {scene.template === 'kinetic_title' ||
                        scene.template === 'big_number' ||
                        scene.template === 'outro' ? (
                          <div>
                            <label className="mb-1.5 block text-xs font-medium text-[#A1A7B8]">
                              {STRINGS.studio.subtitleLabel}
                            </label>
                            <input
                              type="text"
                              value={editSubtitle}
                              onChange={(e) => setEditSubtitle(e.target.value)}
                              className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#141721] px-3 text-sm text-[#F3F4F8] focus:border-[#6D6AF6]/70 focus:outline-none"
                            />
                          </div>
                        ) : null}

                        {scene.template === 'bullet_list' ? (
                          <div>
                            <label className="mb-1.5 block text-xs font-medium text-[#A1A7B8]">
                              {STRINGS.studio.itemsLabel}
                            </label>
                            <textarea
                              rows={3}
                              value={editItemsText}
                              onChange={(e) => setEditItemsText(e.target.value)}
                              className="w-full rounded-xl border border-white/[0.08] bg-[#141721] p-3 text-sm text-[#F3F4F8] focus:border-[#6D6AF6]/70 focus:outline-none"
                            />
                          </div>
                        ) : null}

                        {scene.template === 'big_number' ? (
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="mb-1.5 block text-xs font-medium text-[#A1A7B8]">
                                {STRINGS.studio.metricValueLabel}
                              </label>
                              <input
                                type="number"
                                value={editMetricValue}
                                onChange={(e) =>
                                  setEditMetricValue(e.target.value)
                                }
                                className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#141721] px-3 text-sm text-[#F3F4F8] tabular-nums focus:border-[#6D6AF6]/70 focus:outline-none"
                              />
                            </div>
                            <div>
                              <label className="mb-1.5 block text-xs font-medium text-[#A1A7B8]">
                                {STRINGS.studio.metricSuffixLabel}
                              </label>
                              <input
                                type="text"
                                value={editMetricSuffix}
                                onChange={(e) =>
                                  setEditMetricSuffix(e.target.value)
                                }
                                className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#141721] px-3 text-sm text-[#F3F4F8] focus:border-[#6D6AF6]/70 focus:outline-none"
                              />
                            </div>
                          </div>
                        ) : null}

                        {scene.template === 'quote' ? (
                          <div>
                            <label className="mb-1.5 block text-xs font-medium text-[#A1A7B8]">
                              {STRINGS.studio.authorLabel}
                            </label>
                            <input
                              type="text"
                              value={editAuthor}
                              onChange={(e) => setEditAuthor(e.target.value)}
                              className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#141721] px-3 text-sm text-[#F3F4F8] focus:border-[#6D6AF6]/70 focus:outline-none"
                            />
                          </div>
                        ) : null}

                        {scene.template === 'bar_chart' && editBars.length > 0 ? (
                          <div className="space-y-2">
                            {editBars.map((bar, barIdx) => (
                              <div
                                key={barIdx}
                                className="grid grid-cols-3 gap-2"
                              >
                                <input
                                  type="text"
                                  value={bar.label}
                                  aria-label={`বার ${barIdx + 1} নাম`}
                                  onChange={(e) =>
                                    setEditBars((prev) =>
                                      prev.map((item, i) =>
                                        i === barIdx
                                          ? { ...item, label: e.target.value }
                                          : item
                                      )
                                    )
                                  }
                                  className="col-span-2 min-h-[44px] rounded-xl border border-white/[0.08] bg-[#141721] px-3 text-sm text-[#F3F4F8] focus:border-[#6D6AF6]/70 focus:outline-none"
                                />
                                <input
                                  type="number"
                                  min={1}
                                  max={100}
                                  value={bar.value}
                                  aria-label={`বার ${barIdx + 1} মান`}
                                  onChange={(e) =>
                                    setEditBars((prev) =>
                                      prev.map((item, i) =>
                                        i === barIdx
                                          ? {
                                              ...item,
                                              value: Number(e.target.value),
                                            }
                                          : item
                                      )
                                    )
                                  }
                                  className="min-h-[44px] rounded-xl border border-white/[0.08] bg-[#141721] px-3 text-sm text-[#F3F4F8] tabular-nums focus:border-[#6D6AF6]/70 focus:outline-none"
                                />
                              </div>
                            ))}
                          </div>
                        ) : null}

                        <div>
                          <label className="mb-1.5 block text-xs font-medium text-[#A1A7B8]">
                            {STRINGS.studio.highlightWordsLabel}
                          </label>
                          <input
                            type="text"
                            value={editHighlightWords}
                            onChange={(e) =>
                              setEditHighlightWords(e.target.value)
                            }
                            className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#141721] px-3 text-sm text-[#F3F4F8] focus:border-[#6D6AF6]/70 focus:outline-none"
                          />
                          {!activeOptions.smartText ? (
                            <p className="mt-1 text-[11px] text-[#6F7689]">
                              {STRINGS.studio.highlightWordsOffHint}
                            </p>
                          ) : null}
                        </div>

                        <div>
                          <label className="mb-1.5 block text-xs font-medium text-[#A1A7B8]">
                            {STRINGS.studio.narrationLabel}
                          </label>
                          <textarea
                            rows={2}
                            value={editNarration}
                            placeholder={STRINGS.studio.narrationPlaceholder}
                            onChange={(e) => setEditNarration(e.target.value)}
                            className="w-full rounded-xl border border-white/[0.08] bg-[#141721] p-3 text-sm text-[#F3F4F8] focus:border-[#6D6AF6]/70 focus:outline-none"
                          />
                          <p className="mt-1 text-[11px] text-[#6F7689]">
                            {STRINGS.studio.narrationChangeHint}
                          </p>
                        </div>

                        <div className="flex flex-wrap items-end justify-between gap-3">
                          <div className="w-40">
                            <label className="mb-1.5 block text-xs font-medium text-[#A1A7B8]">
                              {STRINGS.studio.durationLabel}
                            </label>
                            <input
                              type="number"
                              min={0.5}
                              max={30}
                              step={0.5}
                              value={editDuration}
                              onChange={(e) => setEditDuration(e.target.value)}
                              className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#141721] px-3 text-sm text-[#F3F4F8] tabular-nums focus:border-[#6D6AF6]/70 focus:outline-none"
                            />
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingSceneId(null)}
                              className="min-h-[44px] rounded-xl border border-white/[0.08] bg-[#1B1F2C] px-4 text-xs font-medium text-[#E2E5EE] hover:bg-[#252B3D]"
                            >
                              {STRINGS.home.cancel}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleSaveSceneEdit(scene)}
                              className="min-h-[44px] rounded-xl bg-[#6D6AF6] px-4 text-xs font-semibold text-white hover:bg-[#7A77F8]"
                            >
                              {STRINGS.studio.saveScene}
                            </button>
                          </div>
                        </div>
                        <p className="text-[11px] text-[#6F7689]">
                          {STRINGS.studio.durationRangeHint}
                        </p>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Script Preview if project loaded */}
          {project ? (
            <section aria-labelledby="studio-script-heading">
              <div className="mb-3 flex items-center justify-between gap-3">
                <h2
                  id="studio-script-heading"
                  className="text-sm font-semibold text-[#E2E5EE]"
                >
                  {STRINGS.studio.scriptPreviewHeading}
                </h2>
                <button
                  type="button"
                  onClick={onGoHome}
                  className="min-h-[44px] rounded-lg px-2 text-xs font-medium text-[#8A87FA] transition-colors duration-150 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap"
                >
                  {STRINGS.studio.editScriptInHome}
                </button>
              </div>
              <div className="rounded-2xl border border-white/[0.08] bg-[#141721] p-4 text-sm leading-relaxed text-[#D2D6E2] whitespace-pre-wrap">
                {project.script}
              </div>
            </section>
          ) : null}
        </div>

        {/* Desktop Side Options Panel */}
        <aside
          aria-label={STRINGS.studio.optionsTitle}
          className="hidden w-[360px] shrink-0 rounded-2xl border border-white/[0.08] bg-[#11141D] p-5 lg:block xl:w-[390px]"
        >
          <div className="mb-5 flex items-center justify-between border-b border-white/[0.07] pb-3.5">
            <h2 className="text-base font-semibold text-[#F3F4F8]">
              {STRINGS.studio.optionsTitle}
            </h2>
            <SlidersHorizontal
              className="h-4 w-4 text-[#8A87FA]"
              aria-hidden="true"
            />
          </div>
          <OptionsPanel
            options={activeOptions}
            onChange={(next) => void onOptionsChange(next)}
            supports1080p={capabilities?.mp4Supported1080p ?? null}
            referenceStyle={activeReferenceStyle}
            onOpenReferenceStyle={() => setRefStyleModalOpen(true)}
            onRemoveReferenceStyle={() => void handleRemoveReferenceStyle()}
          />
        </aside>
      </div>

      {/* Mobile / Tablet Bottom Sheet Options */}
      <AnimatePresence>
        {mobileSheetOpen ? (
          <div
            className="fixed inset-0 z-50 flex items-end justify-center lg:hidden"
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-options-sheet-title"
          >
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              onClick={() => setMobileSheetOpen(false)}
              className="fixed inset-0 bg-black/70 backdrop-blur-xs"
            />

            <motion.div
              initial={{ y: '100%' }}
              animate={{ y: 0 }}
              exit={{ y: '100%' }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="relative z-10 flex max-h-[85dvh] w-full max-w-2xl flex-col rounded-t-3xl border-t border-white/[0.1] bg-[#11141D] shadow-2xl"
            >
              <div className="shrink-0 border-b border-white/[0.07] px-5 pt-3 pb-3.5">
                <div
                  aria-hidden="true"
                  className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-white/20"
                />
                <div className="flex items-center justify-between gap-3">
                  <h2
                    id="mobile-options-sheet-title"
                    className="text-base font-semibold text-[#F3F4F8]"
                  >
                    {STRINGS.studio.optionsTitle}
                  </h2>
                  <button
                    type="button"
                    onClick={() => setMobileSheetOpen(false)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#1B1F2C] px-3.5 text-sm font-medium text-[#F3F4F8] transition-colors duration-150 hover:bg-[#252B3D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                    <span>{STRINGS.studio.closeOptionsSheet}</span>
                  </button>
                </div>
              </div>

              <div className="overflow-y-auto px-5 py-5 pb-8">
                <OptionsPanel
                  options={activeOptions}
                  onChange={(next) => void onOptionsChange(next)}
                  supports1080p={capabilities?.mp4Supported1080p ?? null}
                  referenceStyle={activeReferenceStyle}
                  onOpenReferenceStyle={() => {
                    setMobileSheetOpen(false);
                    setRefStyleModalOpen(true);
                  }}
                  onRemoveReferenceStyle={() =>
                    void handleRemoveReferenceStyle()
                  }
                />
              </div>
            </motion.div>
          </div>
        ) : null}
      </AnimatePresence>

      <ConfirmDialog
        open={regenerateDialogOpen}
        title={STRINGS.studio.regenerateDialogTitle}
        body={STRINGS.studio.regenerateDialogBody}
        confirmLabel={STRINGS.studio.regenerateDialogConfirm}
        cancelLabel={STRINGS.home.cancel}
        tone="accent"
        onConfirm={() => void handleRegenerateAll()}
        onCancel={() => setRegenerateDialogOpen(false)}
      />

      <ReferenceStyleModal
        open={refStyleModalOpen}
        activeStyle={activeReferenceStyle}
        settings={settings}
        onApplyStyle={handleApplyReferenceStyle}
        onRemoveStyle={handleRemoveReferenceStyle}
        onOpenSettings={onOpenSettings}
        onClose={() => setRefStyleModalOpen(false)}
      />

      <ExportModal
        open={exportModalOpen}
        plan={activePlan}
        initialResolution={activeOptions.resolution}
        smartText={activeOptions.smartText}
        subtitles={activeOptions.subtitles}
        subtitleCues={subtitleCues}
        voiceEnabled={activeOptions.voice}
        voiceMode={voiceMode}
        voiceClipsBySceneId={voiceClipsBySceneId}
        ownVoiceBytes={resolvedOwnVoiceBytes}
        sfxEnabled={activeOptions.soundEffects}
        capabilities={capabilities}
        onCapabilitiesResolved={setCapabilities}
        onClose={() => setExportModalOpen(false)}
      />
    </div>
  );
}
