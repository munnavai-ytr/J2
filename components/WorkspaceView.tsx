'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, Check, FolderClock, Pencil, Settings } from 'lucide-react';
import {
  applyQuickEditLocally,
  executeChatEditWithGemini,
} from '@/lib/chat-edit';
import { mixProjectAudioBuffer } from '@/lib/audio-mixer';
import { loadDecryptedApiKey } from '@/lib/crypto';
import { deleteAudioClip, getAudioClip } from '@/lib/db';
import { detectExportCapabilities } from '@/lib/export-video';
import {
  generateScenePlanWithGemini,
  regenerateSingleSceneWithGemini,
} from '@/lib/gemini-scene-generator';
import {
  generateVoicesForScenes,
  getCachedTtsClipsForScenes,
} from '@/lib/gemini-tts';
import { DEFAULT_TTS_VOICE_ID } from '@/lib/models';
import { canvas2DRenderer } from '@/lib/renderer/canvas-renderer';
import { ensureCanvasFontsLoaded } from '@/lib/renderer/text';
import {
  createDefaultSamplePlan,
  getEffectiveSceneNarration,
  getExportDimensions,
  getSceneTimeRanges,
  getTotalDuration,
  validateScenePlan,
} from '@/lib/scene-plan';
import { STRINGS } from '@/lib/strings';
import { buildSubtitleCues } from '@/lib/subtitles';
import { renderPlanThumbnailDataUrl } from '@/lib/thumbnail';
import type {
  AppSettingsRecord,
  AudioClipRecord,
  ChatMessage,
  ExportCapabilities,
  GenerationProgressState,
  ProjectOptions,
  ReferenceStyleProfile,
  ScenePlan,
  ScenePlanItem,
  TranscriptSegment,
  UndoSnapshot,
  VideoProject,
  VoiceMode,
} from '@/lib/types';
import ChatPanel, { type QuickEditChipId } from './ChatPanel';
import ConfirmDialog from './ConfirmDialog';
import ExportModal from './ExportModal';
import ReferenceStyleModal from './ReferenceStyleModal';
import SceneEditSheet from './SceneEditSheet';
import VideoPanel, { type CompletedExportInfo } from './VideoPanel';

type MobileWorkspaceTab = 'chat' | 'video';

interface WorkspaceViewProps {
  project: VideoProject | null;
  settings: AppSettingsRecord;
  draftOptions: ProjectOptions;
  draftScenePlan: ScenePlan;
  draftReferenceStyle?: ReferenceStyleProfile;
  onDraftReferenceStyleChange?: (
    nextStyle: ReferenceStyleProfile | undefined
  ) => void;
  autoGenerateOnMount?: boolean;
  onAutoGenerateConsumed?: () => void;
  onOptionsChange: (nextOptions: ProjectOptions) => Promise<void>;
  onScenePlanChange: (nextPlan: ScenePlan) => Promise<void>;
  onUpdateProject: (
    updater: (current: VideoProject) => VideoProject
  ) => Promise<void>;
  onGoHome: () => void;
  onOpenHistory: () => void;
  onOpenSettings: () => void;
}

const MAX_UNDO_SNAPSHOTS = 15;

function createUndoSnapshot(
  label: string,
  plan: ScenePlan,
  planSource: 'sample' | 'generated',
  generatedWithModel?: string,
  options?: ProjectOptions
): UndoSnapshot {
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `undo_${crypto.randomUUID()}`
      : `undo_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  return {
    id,
    label,
    createdAt: Date.now(),
    scenePlan: plan,
    planSource,
    generatedWithModel,
    options,
  };
}

export default function WorkspaceView({
  project,
  settings,
  draftOptions,
  draftScenePlan,
  draftReferenceStyle,
  onDraftReferenceStyleChange,
  autoGenerateOnMount = false,
  onAutoGenerateConsumed,
  onOptionsChange,
  onScenePlanChange,
  onUpdateProject,
  onGoHome,
  onOpenHistory,
  onOpenSettings,
}: WorkspaceViewProps) {
  const [mobileTab, setMobileTab] = useState<MobileWorkspaceTab>(
    autoGenerateOnMount ? 'chat' : 'video'
  );
  const [hasNewVideoDot, setHasNewVideoDot] = useState(false);

  const [isRenamingTitle, setIsRenamingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState('');

  const [editSheetOpen, setEditSheetOpen] = useState(false);
  const [exportModalOpen, setExportModalOpen] = useState(false);
  const [refStyleModalOpen, setRefStyleModalOpen] = useState(false);
  const [regenerateDialogOpen, setRegenerateDialogOpen] = useState(false);
  const [capabilities, setCapabilities] = useState<ExportCapabilities | null>(
    null
  );

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [fontsReady, setFontsReady] = useState(false);

  // Draft fallback audio metadata when previewing without a saved project
  const [draftVoiceMode, setDraftVoiceMode] = useState<VoiceMode>('ai');
  const [draftVoiceName, setDraftVoiceName] = useState<string>(
    settings.defaultVoiceName || DEFAULT_TTS_VOICE_ID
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
  const [isChatSending, setIsChatSending] = useState(false);
  const aiBusyRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);

  // Track last completed export tied to current plan/audio/options revision
  const [latestExport, setLatestExport] = useState<CompletedExportInfo | null>(
    null
  );
  const latestExportRef = useRef<CompletedExportInfo | null>(null);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const currentTimeRef = useRef(0);
  const isPlayingRef = useRef(false);
  const mobileTabRef = useRef<MobileWorkspaceTab>(mobileTab);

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
  const voiceName: string =
    project?.voiceName ?? settings.defaultVoiceName ?? draftVoiceName;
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

  const currentRevisionKey = useMemo(
    () =>
      JSON.stringify({
        projectId: project?.id ?? 'draft',
        plan: activePlan,
        aspectRatio: activeOptions.aspectRatio,
        style: activeOptions.style,
        resolution: activeOptions.resolution,
        smartText: activeOptions.smartText,
        subtitles: activeOptions.subtitles,
        voice: activeOptions.voice,
        soundEffects: activeOptions.soundEffects,
        voiceMode,
        voiceName,
        subtitleOffsetSec,
        ownVoiceClipId: ownVoiceClipId ?? '',
        audioSyncNonce,
      }),
    [
      project?.id,
      activePlan,
      activeOptions.aspectRatio,
      activeOptions.style,
      activeOptions.resolution,
      activeOptions.smartText,
      activeOptions.subtitles,
      activeOptions.voice,
      activeOptions.soundEffects,
      voiceMode,
      voiceName,
      subtitleOffsetSec,
      ownVoiceClipId,
      audioSyncNonce,
    ]
  );

  useEffect(() => {
    latestExportRef.current = latestExport;
  }, [latestExport]);

  useEffect(() => {
    if (
      latestExportRef.current &&
      latestExportRef.current.revisionKey !== currentRevisionKey
    ) {
      URL.revokeObjectURL(latestExportRef.current.blobUrl);
      latestExportRef.current = null;
      setLatestExport(null);
    }
  }, [currentRevisionKey]);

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
    mobileTabRef.current = mobileTab;
  }, [mobileTab]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      stopAudioPlayback();
      if (latestExportRef.current) {
        URL.revokeObjectURL(latestExportRef.current.blobUrl);
        latestExportRef.current = null;
      }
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
  }, [drawFrameAt, effectiveTime, fontsReady, mobileTab]);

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
          // Graceful fallback to visual clock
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

  const handleBeginRenameTitle = () => {
    if (!project) return;
    setTitleDraft(project.title);
    setIsRenamingTitle(true);
  };

  const handleCommitRenameTitle = async () => {
    setIsRenamingTitle(false);
    if (!project) return;
    const trimmed = titleDraft.trim();
    if (!trimmed || trimmed === project.title) return;
    await onUpdateProject((current) => ({
      ...current,
      title: trimmed,
    }));
  };

  const handleApplyReferenceStyle = async (profile: ReferenceStyleProfile) => {
    if (project) {
      await onUpdateProject((current) => {
        const nextPlan: ScenePlan = current.scenePlan
          ? {
              ...current.scenePlan,
              style: profile.mappedStyle,
              styleProfile: profile,
            }
          : {
              ...activePlan,
              style: profile.mappedStyle,
              styleProfile: profile,
            };
        return {
          ...current,
          referenceStyle: profile,
          options: {
            ...current.options,
            style: profile.mappedStyle,
          },
          scenePlan: nextPlan,
          thumbnailDataUrl:
            renderPlanThumbnailDataUrl(nextPlan, current.options.smartText) ??
            current.thumbnailDataUrl,
        };
      });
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
      await onUpdateProject((current) => {
        const nextPlan = current.scenePlan
          ? { ...current.scenePlan, styleProfile: undefined }
          : undefined;
        return {
          ...current,
          referenceStyle: undefined,
          scenePlan: nextPlan,
          thumbnailDataUrl: nextPlan
            ? renderPlanThumbnailDataUrl(nextPlan, current.options.smartText) ??
              current.thumbnailDataUrl
            : current.thumbnailDataUrl,
        };
      });
    } else {
      onDraftReferenceStyleChange?.(undefined);
      await onScenePlanChange({
        ...activePlan,
        styleProfile: undefined,
      });
    }
  };

  const handleResetSamplePlan = async () => {
    stopAudioPlayback();
    setIsPlaying(false);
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
        thumbnailDataUrl:
          renderPlanThumbnailDataUrl(fresh, current.options.smartText) ??
          current.thumbnailDataUrl,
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
    stopAudioPlayback();
    setIsPlaying(false);
    setAiProgress({ stage: 'idle', activeModel: null, isRepair: false });

    const apiKey = await loadDecryptedApiKey().catch(() => null);
    if (!apiKey) {
      aiBusyRef.current = false;
      setIsRegeneratingAll(false);
      setAiProgress({
        stage: 'error',
        activeModel: null,
        isRepair: false,
        message: STRINGS.settings.keyNotSavedBadge,
      });
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const result = await generateScenePlanWithGemini({
        apiKey,
        selectedTextModel: settings.selectedTextModel,
        textModelMode: settings.textModelMode ?? 'auto',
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

      if (!result.ok) {
        return;
      }

      let finalPlan = result.plan;
      currentTimeRef.current = 0;
      setCurrentTime(0);

      const snapshot = project.scenePlan
        ? createUndoSnapshot(
            STRINGS.studio.regenerateAllBtn,
            project.scenePlan,
            project.planSource ?? 'sample',
            project.generatedWithModel,
            project.options
          )
        : null;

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
        undoSnapshots: snapshot
          ? [snapshot, ...(current.undoSnapshots ?? [])].slice(
              0,
              MAX_UNDO_SNAPSHOTS
            )
          : current.undoSnapshots,
        scenePlan: finalPlan,
        planSource: 'generated',
        generatedWithModel: result.modelUsed,
        thumbnailDataUrl:
          renderPlanThumbnailDataUrl(finalPlan, current.options.smartText) ??
          current.thumbnailDataUrl,
      }));

      // Automatically generate AI voice clips when Voice is ON and AI mode selected
      if (activeOptions.voice && voiceMode === 'ai') {
        const totalNarrated = finalPlan.scenes.filter(
          (s) => getEffectiveSceneNarration(s).length > 0
        ).length;

        setAiProgress({
          stage: 'voice',
          activeModel: settings.selectedVoiceModel,
          isRepair: false,
          voiceCompleted: 0,
          voiceTotal: totalNarrated,
          message: STRINGS.generation.stageDescriptions.voice,
        });

        try {
          const ttsResult = await generateVoicesForScenes({
            apiKey,
            projectId: project.id,
            scenes: finalPlan.scenes,
            voiceName: voiceName || DEFAULT_TTS_VOICE_ID,
            preferredModel: settings.selectedVoiceModel,
            modelAvailability: settings.modelAvailability,
            signal: controller.signal,
            onProgress: (ttsState) => {
              if (ttsState.stage === 'generating' || ttsState.stage === 'waiting_rate_limit') {
                setAiProgress({
                  stage: 'voice',
                  activeModel: ttsState.activeModel,
                  isRepair: false,
                  voiceCompleted: ttsState.completedClips,
                  voiceTotal: ttsState.totalClips,
                  message:
                    ttsState.stage === 'waiting_rate_limit'
                      ? STRINGS.audio.ttsRateLimitWait
                      : STRINGS.generation.stageDescriptions.voice,
                });
              }
            },
          });

          setVoiceClipsBySceneId(ttsResult.clipsBySceneId);
          setMissingVoiceSceneIds([]);
          setAudioSyncNonce((n) => n + 1);

          const syncedRaw: ScenePlan = {
            ...finalPlan,
            scenes: finalPlan.scenes.map((scene) => ({
              ...scene,
              duration:
                ttsResult.updatedDurationsBySceneId[scene.id] ?? scene.duration,
            })),
          };
          const { plan: syncedPlan } = validateScenePlan(syncedRaw);
          finalPlan = syncedPlan;

          await onUpdateProject((current) => ({
            ...current,
            scenePlan: finalPlan,
            thumbnailDataUrl:
              renderPlanThumbnailDataUrl(finalPlan, current.options.smartText) ??
              current.thumbnailDataUrl,
          }));
        } catch (ttsErr) {
          if (ttsErr instanceof DOMException && ttsErr.name === 'AbortError') {
            setAiProgress({
              stage: 'canceled',
              activeModel: null,
              isRepair: false,
              message: STRINGS.generation.errorCanceled,
            });
            return;
          }
          const voiceErrMsg =
            ttsErr instanceof Error && ttsErr.message
              ? ttsErr.message
              : STRINGS.audio.ttsNoAudioError;
          setAiProgress({
            stage: 'error',
            activeModel: settings.selectedVoiceModel,
            isRepair: false,
            message: voiceErrMsg,
          });
          return;
        }
      }

      setAiProgress({
        stage: 'ready',
        activeModel: result.modelUsed,
        isRepair: false,
      });

      if (mobileTabRef.current === 'chat') {
        setHasNewVideoDot(true);
      }
    } finally {
      abortControllerRef.current = null;
      aiBusyRef.current = false;
      setIsRegeneratingAll(false);
    }
  };

  const autoTriggeredForRef = useRef<string | null>(null);
  const handleRegenerateAllRef = useRef(handleRegenerateAll);

  useEffect(() => {
    handleRegenerateAllRef.current = handleRegenerateAll;
  });

  useEffect(() => {
    if (!autoGenerateOnMount || !project?.id) return;
    if (autoTriggeredForRef.current === project.id) return;
    autoTriggeredForRef.current = project.id;
    onAutoGenerateConsumed?.();
    void handleRegenerateAllRef.current();
  }, [autoGenerateOnMount, project?.id, onAutoGenerateConsumed]);

  const handleRestoreUndoSnapshot = async (snapshotId?: string) => {
    if (!project) return;
    stopAudioPlayback();
    setIsPlaying(false);
    currentTimeRef.current = 0;
    setCurrentTime(0);

    const list = project.undoSnapshots ?? [];
    const target = snapshotId
      ? list.find((s) => s.id === snapshotId)
      : list[0];

    if (target) {
      await onUpdateProject((current) => ({
        ...current,
        scenePlan: target.scenePlan,
        planSource: target.planSource,
        generatedWithModel: target.generatedWithModel,
        options: target.options ?? {
          ...current.options,
          aspectRatio: target.scenePlan.aspect,
          style: target.scenePlan.style,
        },
        undoSnapshots: (current.undoSnapshots ?? []).filter(
          (s) => s.id !== target.id
        ),
        thumbnailDataUrl:
          renderPlanThumbnailDataUrl(
            target.scenePlan,
            target.options?.smartText ?? current.options.smartText
          ) ?? current.thumbnailDataUrl,
      }));
      return;
    }

    if (project.previousPlanSnapshot) {
      const snap = project.previousPlanSnapshot;
      await onUpdateProject((current) => ({
        ...current,
        scenePlan: snap.scenePlan,
        planSource: snap.planSource,
        generatedWithModel: snap.generatedWithModel,
        options: {
          ...current.options,
          aspectRatio: snap.scenePlan.aspect,
          style: snap.scenePlan.style,
        },
        previousPlanSnapshot: undefined,
        thumbnailDataUrl:
          renderPlanThumbnailDataUrl(
            snap.scenePlan,
            current.options.smartText
          ) ?? current.thumbnailDataUrl,
      }));
    }
  };

  const handleRegenerateSingleScene = async (
    scene: ScenePlanItem,
    sceneIndex: number
  ) => {
    if (!project || aiBusyRef.current) return;
    aiBusyRef.current = true;
    setRegeneratingSceneId(scene.id);
    stopAudioPlayback();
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
        message: STRINGS.settings.keyNotSavedBadge,
      });
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const result = await regenerateSingleSceneWithGemini({
        apiKey,
        selectedTextModel: settings.selectedTextModel,
        textModelMode: settings.textModelMode ?? 'auto',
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
        const snap = createUndoSnapshot(
          STRINGS.studio.regenerateSceneBtn,
          activePlan,
          project.planSource ?? 'generated',
          project.generatedWithModel,
          project.options
        );
        await onUpdateProject((current) => ({
          ...current,
          undoSnapshots: [snap, ...(current.undoSnapshots ?? [])].slice(
            0,
            MAX_UNDO_SNAPSHOTS
          ),
          scenePlan: nextPlan,
          generatedWithModel: result.modelUsed,
          thumbnailDataUrl:
            renderPlanThumbnailDataUrl(nextPlan, current.options.smartText) ??
            current.thumbnailDataUrl,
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
    const clamped =
      Math.round(Math.max(-2.5, Math.min(2.5, offsetSec)) * 10) / 10;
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
        thumbnailDataUrl:
          renderPlanThumbnailDataUrl(sanitized, current.options.smartText) ??
          current.thumbnailDataUrl,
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

  const remixStepRef = useRef(0);

  const commitPatchedPlanWithDeltaTts = async (params: {
    userMsg: ChatMessage;
    reply: string;
    summary: string;
    nextPlan: ScenePlan;
    nextOptions: ProjectOptions;
    aiGenerated: boolean;
    modelUsed?: string;
    droppedWarnings?: string[];
    apiKey?: string | null;
  }) => {
    if (!project) return;
    stopAudioPlayback();
    setIsPlaying(false);

    const snap = createUndoSnapshot(
      params.summary,
      activePlan,
      project.planSource ?? 'generated',
      project.generatedWithModel,
      activeOptions
    );

    let resolvedPlan = params.nextPlan;

    // Delta TTS re-sync only when AI voice is active and any scene narration is missing/changed
    if (params.nextOptions.voice && voiceMode === 'ai') {
      const { missingSceneIds } = await getCachedTtsClipsForScenes(
        resolvedPlan.scenes,
        voiceName
      );
      if (missingSceneIds.length > 0 && params.apiKey) {
        try {
          const ttsRes = await generateVoicesForScenes({
            apiKey: params.apiKey,
            projectId: project.id,
            scenes: resolvedPlan.scenes,
            voiceName: voiceName || DEFAULT_TTS_VOICE_ID,
            preferredModel: settings.selectedVoiceModel,
            modelAvailability: settings.modelAvailability,
          });
          setVoiceClipsBySceneId(ttsRes.clipsBySceneId);
          setMissingVoiceSceneIds([]);
          setAudioSyncNonce((n) => n + 1);
          const { plan: synced } = validateScenePlan({
            ...resolvedPlan,
            scenes: resolvedPlan.scenes.map((sc) => ({
              ...sc,
              duration:
                ttsRes.updatedDurationsBySceneId[sc.id] ?? sc.duration,
            })),
          });
          resolvedPlan = synced;
        } catch {
          // Keep visual edits even if delta TTS hits quota/error
        }
      }
    }

    const assistantMsg: ChatMessage = {
      id: `msg_${Date.now()}_a`,
      role: 'assistant',
      text: params.reply,
      summary: params.summary,
      aiGenerated: params.aiGenerated,
      undoSnapshotId: snap.id,
      droppedWarnings:
        params.droppedWarnings && params.droppedWarnings.length > 0
          ? params.droppedWarnings
          : undefined,
      createdAt: Date.now(),
    };

    await onUpdateProject((current) => ({
      ...current,
      options: params.nextOptions,
      scenePlan: resolvedPlan,
      planSource: current.planSource ?? 'generated',
      generatedWithModel: params.modelUsed ?? current.generatedWithModel,
      undoSnapshots: [snap, ...(current.undoSnapshots ?? [])].slice(
        0,
        MAX_UNDO_SNAPSHOTS
      ),
      chatHistory: [...(current.chatHistory ?? []), params.userMsg, assistantMsg].slice(
        -200
      ),
      thumbnailDataUrl:
        renderPlanThumbnailDataUrl(resolvedPlan, params.nextOptions.smartText) ??
        current.thumbnailDataUrl,
    }));

    if (mobileTabRef.current === 'chat') {
      setHasNewVideoDot(true);
    }
  };

  const handleSendChat = async (text: string) => {
    const trimmed = text.trim();
    if (!trimmed || !project || isChatSending || isAiBusy) return;

    const userMsg: ChatMessage = {
      id: `msg_${Date.now()}_u`,
      role: 'user',
      text: trimmed,
      createdAt: Date.now(),
    };

    setIsChatSending(true);
    const apiKey = await loadDecryptedApiKey().catch(() => null);
    if (!apiKey) {
      const errMsg: ChatMessage = {
        id: `msg_${Date.now()}_a`,
        role: 'assistant',
        text: STRINGS.settings.keyNotSavedBadge,
        createdAt: Date.now(),
      };
      await onUpdateProject((current) => ({
        ...current,
        chatHistory: [...(current.chatHistory ?? []), userMsg, errMsg].slice(-200),
      }));
      setIsChatSending(false);
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const outcome = await executeChatEditWithGemini({
        apiKey,
        selectedTextModel: settings.selectedTextModel,
        textModelMode: settings.textModelMode ?? 'auto',
        modelAvailability: settings.modelAvailability,
        userMessage: trimmed,
        script: project.script,
        plan: activePlan,
        options: activeOptions,
        chatHistory: project.chatHistory ?? [],
        signal: controller.signal,
      });

      if (!outcome.ok) {
        const errMsg: ChatMessage = {
          id: `msg_${Date.now()}_a`,
          role: 'assistant',
          text: outcome.message,
          createdAt: Date.now(),
        };
        await onUpdateProject((current) => ({
          ...current,
          chatHistory: [...(current.chatHistory ?? []), userMsg, errMsg].slice(-200),
        }));
        return;
      }

      if (outcome.kind === 'clarify') {
        const clarifyMsg: ChatMessage = {
          id: `msg_${Date.now()}_a`,
          role: 'assistant',
          text: outcome.reply,
          aiGenerated: true,
          clarifyOptions: outcome.clarifyOptions,
          createdAt: Date.now(),
        };
        await onUpdateProject((current) => ({
          ...current,
          chatHistory: [
            ...(current.chatHistory ?? []),
            userMsg,
            clarifyMsg,
          ].slice(-200),
        }));
        return;
      }

      await commitPatchedPlanWithDeltaTts({
        userMsg,
        reply: outcome.reply,
        summary: outcome.summary,
        nextPlan: outcome.nextPlan,
        nextOptions: outcome.nextOptions,
        aiGenerated: true,
        modelUsed: outcome.modelUsed,
        droppedWarnings: outcome.droppedWarnings,
        apiKey,
      });
    } finally {
      abortControllerRef.current = null;
      setIsChatSending(false);
    }
  };

  const handleQuickChip = async (chipId: QuickEditChipId, label: string) => {
    if (!project || isChatSending || isAiBusy) return;
    remixStepRef.current += 1;
    const localResult = applyQuickEditLocally({
      chipId,
      plan: activePlan,
      options: activeOptions,
      remixStep: remixStepRef.current,
    });

    const userMsg: ChatMessage = {
      id: `msg_${Date.now()}_u`,
      role: 'user',
      text: label,
      createdAt: Date.now(),
    };

    setIsChatSending(true);
    try {
      await commitPatchedPlanWithDeltaTts({
        userMsg,
        reply: localResult.reply,
        summary: localResult.summary,
        nextPlan: localResult.nextPlan,
        nextOptions: localResult.nextOptions,
        aiGenerated: false,
      });
    } finally {
      setIsChatSending(false);
    }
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

  const canUndo = Boolean(
    (project?.undoSnapshots && project.undoSnapshots.length > 0) ||
      project?.previousPlanSnapshot
  );

  const switchMobileTab = (next: MobileWorkspaceTab) => {
    setMobileTab(next);
    if (next === 'video') {
      setHasNewVideoDot(false);
      requestAnimationFrame(() => drawFrameAt(effectiveTime));
    }
  };

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[#0A0C10]">
      {/* Workspace Top Bar */}
      <header className="jexra-glass-bar sticky top-0 z-30 shrink-0 border-b border-white/[0.07]">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-2 px-3 sm:px-5">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <button
              type="button"
              onClick={onGoHome}
              aria-label={STRINGS.nav.back}
              title={STRINGS.nav.back}
              className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#181D26] px-3 text-xs font-medium text-[#F2EFE9] transition-colors hover:bg-[#1F2530]"
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span className="hidden sm:inline">{STRINGS.nav.back}</span>
            </button>

            {isRenamingTitle && project ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void handleCommitRenameTitle();
                }}
                className="flex min-w-0 flex-1 items-center gap-1.5"
              >
                <input
                  type="text"
                  autoFocus
                  value={titleDraft}
                  onChange={(e) => setTitleDraft(e.target.value)}
                  onBlur={() => void handleCommitRenameTitle()}
                  aria-label={STRINGS.workspace.renameAria}
                  className="min-h-[44px] w-full max-w-xs rounded-xl border border-[#FFB454]/60 bg-[#0A0C10] px-3 text-sm font-semibold text-[#F2EFE9] focus:outline-none"
                />
                <button
                  type="submit"
                  aria-label={STRINGS.studio.saveScene}
                  title={STRINGS.studio.saveScene}
                  className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-[#FFB454]/20 text-[#FFB454]"
                >
                  <Check className="h-4 w-4" aria-hidden="true" />
                </button>
              </form>
            ) : (
              <button
                type="button"
                disabled={!project}
                onClick={handleBeginRenameTitle}
                aria-label={STRINGS.workspace.renameAria}
                title={STRINGS.workspace.renameAria}
                className="group flex min-h-[44px] min-w-0 items-center gap-1.5 rounded-xl px-2 text-left transition-colors hover:bg-white/[0.04]"
              >
                <span className="truncate text-sm font-semibold text-[#F2EFE9]">
                  {project ? project.title : STRINGS.studio.title}
                </span>
                {project ? (
                  <Pencil
                    className="h-3.5 w-3.5 shrink-0 text-[#8A92A0] opacity-70 transition-opacity group-hover:opacity-100"
                    aria-hidden="true"
                  />
                ) : null}
              </button>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenHistory}
              aria-label={STRINGS.nav.history}
              title={STRINGS.nav.history}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#181D26] text-[#A7ADB8] transition-colors hover:text-[#F2EFE9]"
            >
              <FolderClock className="h-4 w-4" aria-hidden="true" />
            </button>
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label={STRINGS.nav.settings}
              title={STRINGS.nav.settings}
              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#181D26] text-[#A7ADB8] transition-colors hover:text-[#F2EFE9]"
            >
              <Settings className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* Mobile Chat | Video Switcher */}
        <div className="border-t border-white/[0.06] px-3 py-2 lg:hidden">
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-[#0A0C10] p-1">
            <button
              type="button"
              aria-pressed={mobileTab === 'chat'}
              onClick={() => switchMobileTab('chat')}
              className={`min-h-[44px] rounded-lg text-xs font-semibold transition-all ${
                mobileTab === 'chat'
                  ? 'jexra-btn-primary'
                  : 'text-[#A7ADB8] hover:text-[#F2EFE9]'
              }`}
            >
              {STRINGS.workspace.chatTab}
            </button>
            <button
              type="button"
              aria-pressed={mobileTab === 'video'}
              onClick={() => switchMobileTab('video')}
              className={`relative flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-all ${
                mobileTab === 'video'
                  ? 'jexra-btn-primary'
                  : 'text-[#A7ADB8] hover:text-[#F2EFE9]'
              }`}
            >
              <span>{STRINGS.workspace.videoTab}</span>
              {hasNewVideoDot ? (
                <span
                  aria-label="Updated"
                  className="jexra-dot-pulse h-2 w-2 rounded-full bg-[#FFB454]"
                />
              ) : null}
            </button>
          </div>
        </div>
      </header>

      {/* Main Responsive Split: Mobile tabs / Desktop side-by-side (Chat 40% | Video 60%) */}
      <div className="mx-auto grid min-h-0 w-full max-w-7xl flex-1 grid-cols-1 lg:grid-cols-12">
        <section
          aria-label={STRINGS.workspace.chatTab}
          className={`min-h-0 border-white/[0.07] lg:col-span-5 lg:block lg:border-r ${
            mobileTab === 'chat' ? 'block h-full' : 'hidden'
          }`}
        >
          <ChatPanel
            progress={aiProgress}
            isBusy={isAiBusy}
            voicePlanned={activeOptions.voice && voiceMode === 'ai'}
            chatHistory={project?.chatHistory ?? []}
            isChatSending={isChatSending}
            hasGeneratedPlan={Boolean(project)}
            showSettingsOnError={
              aiProgress.stage === 'error' &&
              (aiProgress.message === STRINGS.generation.errorInvalidKey ||
                aiProgress.message === STRINGS.settings.keyNotSavedBadge)
            }
            onCancelGeneration={handleCancelAi}
            onRetryGeneration={() => void handleRegenerateAll()}
            onOpenSettings={onOpenSettings}
            onWatchVideo={() => switchMobileTab('video')}
            onSendChat={handleSendChat}
            onQuickChip={handleQuickChip}
            onUndoSnapshot={(id) => void handleRestoreUndoSnapshot(id)}
            onClarifySelect={handleSendChat}
          />
        </section>

        <section
          aria-label={STRINGS.workspace.videoTab}
          className={`min-h-0 lg:col-span-7 lg:block ${
            mobileTab === 'video' ? 'block h-full' : 'hidden'
          }`}
        >
          <VideoPanel
            canvasRef={canvasRef}
            aspect={activePlan.aspect}
            style={activePlan.style}
            previewWidth={previewDims.width}
            previewHeight={previewDims.height}
            isPlaying={isPlaying}
            effectiveTime={effectiveTime}
            totalDuration={totalDuration}
            isSamplePlan={isSamplePlan}
            generatedWithModel={project?.generatedWithModel}
            latestExport={latestExport}
            currentRevisionKey={currentRevisionKey}
            onTogglePlay={() => void handleTogglePlay()}
            onSeek={handleSeek}
            onOpenExport={() => {
              stopAudioPlayback();
              setIsPlaying(false);
              setExportModalOpen(true);
            }}
            onOpenEditScenes={() => setEditSheetOpen(true)}
          />
        </section>
      </div>

      {/* Unified Edit Scenes / Audio / Options Sheet */}
      <SceneEditSheet
        open={editSheetOpen}
        onClose={() => setEditSheetOpen(false)}
        projectId={project?.id ?? 'sample_draft'}
        hasProject={Boolean(project)}
        hasScript={Boolean(project?.script?.trim())}
        isSamplePlan={isSamplePlan}
        isAiBusy={isAiBusy}
        regeneratingSceneId={regeneratingSceneId}
        canUndo={canUndo}
        activePlan={activePlan}
        sceneRanges={sceneRanges}
        activeSceneIndex={activeSceneIndex}
        totalDuration={totalDuration}
        options={activeOptions}
        supports1080p={capabilities?.mp4Supported1080p ?? null}
        referenceStyle={activeReferenceStyle}
        settings={settings}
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
        onJumpToScene={handleJumpToScene}
        onScenePlanChange={onScenePlanChange}
        onOptionsChange={onOptionsChange}
        onUndoLast={() => handleRestoreUndoSnapshot()}
        onRequestRegenerateAll={() => setRegenerateDialogOpen(true)}
        onResetSamplePlan={handleResetSamplePlan}
        onRegenerateSingleScene={handleRegenerateSingleScene}
        onOpenReferenceStyle={() => setRefStyleModalOpen(true)}
        onRemoveReferenceStyle={handleRemoveReferenceStyle}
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

      <ConfirmDialog
        open={regenerateDialogOpen}
        title={STRINGS.studio.regenerateDialogTitle}
        body={STRINGS.studio.regenerateDialogBody}
        confirmLabel={STRINGS.studio.regenerateDialogConfirm}
        cancelLabel={STRINGS.history.cancel}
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
        onExportCompleted={({ blobUrl, fileName, byteLength }) => {
          if (latestExportRef.current) {
            URL.revokeObjectURL(latestExportRef.current.blobUrl);
          }
          const next: CompletedExportInfo = {
            revisionKey: currentRevisionKey,
            blobUrl,
            fileName,
            byteLength,
          };
          latestExportRef.current = next;
          setLatestExport(next);
        }}
        onClose={() => setExportModalOpen(false)}
      />
    </div>
  );
}
