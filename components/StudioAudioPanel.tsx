'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Captions,
  CheckCircle2,
  Loader2,
  Mic,
  Minus,
  Plus,
  RotateCcw,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  audioBufferToWavArrayBuffer,
  decodeAudioBytesToBuffer,
} from '@/lib/audio-wav';
import { loadDecryptedApiKey } from '@/lib/crypto';
import { deleteAudioClip, putAudioClip } from '@/lib/db';
import {
  proposeSceneDurationsFromTranscript,
  transcribeAudioWithGemini,
} from '@/lib/gemini-transcribe';
import { generateVoicesForScenes, testGeminiVoice } from '@/lib/gemini-tts';
import { DEFAULT_TTS_VOICE_ID, TTS_VOICES } from '@/lib/models';
import { getEffectiveSceneNarration } from '@/lib/scene-plan';
import { STRINGS } from '@/lib/strings';
import type {
  AppSettingsRecord,
  AudioClipRecord,
  ScenePlan,
  TranscriptSegment,
  TtsProgressState,
  VoiceMode,
} from '@/lib/types';

interface StudioAudioPanelProps {
  projectId: string;
  plan: ScenePlan;
  totalDurationSec: number;
  settings: AppSettingsRecord;
  voiceEnabled: boolean;
  sfxEnabled: boolean;
  subtitlesEnabled: boolean;
  voiceMode: VoiceMode;
  voiceName: string;
  subtitleOffsetSec: number;
  ownVoiceClipId: string | undefined;
  ownVoiceDurationSec: number | undefined;
  ownVoiceTranscript: TranscriptSegment[] | undefined;
  ownVoiceBytes: ArrayBuffer | null;
  cachedClipCount: number;
  missingVoiceCount: number;
  totalNarrationCount: number;
  onStopPlayback: () => void;
  onVoiceModeChange: (mode: VoiceMode) => Promise<void>;
  onVoiceNameChange: (voiceName: string) => Promise<void>;
  onSubtitleOffsetChange: (offsetSec: number) => Promise<void>;
  onApplyGeneratedVoices: (payload: {
    clipsBySceneId: Record<string, AudioClipRecord>;
    updatedDurationsBySceneId: Record<string, number>;
  }) => Promise<void>;
  onSaveOwnVoice: (payload: {
    clip: AudioClipRecord;
    transcript?: TranscriptSegment[];
  }) => Promise<void>;
  onDeleteOwnVoice: () => Promise<void>;
  onApplyOwnVoiceTiming: (payload: {
    durationsBySceneId: Record<string, number>;
    narrationBySceneId?: Record<string, string>;
    transcript?: TranscriptSegment[];
  }) => Promise<void>;
  onAdjustSceneDuration: (sceneId: string, deltaSec: number) => Promise<void>;
  onOpenSettings: () => void;
}

function generateAudioClipId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `own_${crypto.randomUUID()}`;
  }
  return `own_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
}

export default function StudioAudioPanel({
  projectId,
  plan,
  totalDurationSec,
  settings,
  voiceEnabled,
  sfxEnabled,
  subtitlesEnabled,
  voiceMode,
  voiceName,
  subtitleOffsetSec,
  ownVoiceClipId,
  ownVoiceDurationSec,
  ownVoiceTranscript,
  ownVoiceBytes,
  cachedClipCount,
  missingVoiceCount,
  totalNarrationCount,
  onStopPlayback,
  onVoiceModeChange,
  onVoiceNameChange,
  onSubtitleOffsetChange,
  onApplyGeneratedVoices,
  onSaveOwnVoice,
  onDeleteOwnVoice,
  onApplyOwnVoiceTiming,
  onAdjustSceneDuration,
  onOpenSettings,
}: StudioAudioPanelProps) {
  const [ttsProgress, setTtsProgress] = useState<TtsProgressState>({
    stage: 'idle',
    completedClips: 0,
    totalClips: 0,
    activeModel: null,
  });
  const [ttsError, setTtsError] = useState<string | null>(null);
  const [isTestingVoice, setIsTestingVoice] = useState(false);

  const [isRecording, setIsRecording] = useState(false);
  const [recordingSec, setRecordingSec] = useState(0);
  const [isProcessingOwnAudio, setIsProcessingOwnAudio] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [ownVoiceError, setOwnVoiceError] = useState<string | null>(null);
  const [approxTimingApplied, setApproxTimingApplied] = useState(false);

  const ttsAbortRef = useRef<AbortController | null>(null);
  const testAudioCtxRef = useRef<AudioContext | null>(null);
  const testAudioSourceRef = useRef<AudioBufferSourceNode | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      ttsAbortRef.current?.abort();
      if (recordTimerRef.current !== null) {
        window.clearInterval(recordTimerRef.current);
      }
      mediaStreamRef.current?.getTracks().forEach((t) => t.stop());
      try {
        testAudioSourceRef.current?.stop();
      } catch {
        // ignore
      }
      if (testAudioCtxRef.current && testAudioCtxRef.current.state !== 'closed') {
        testAudioCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  const handleTestVoice = async () => {
    if (isTestingVoice) {
      try {
        testAudioSourceRef.current?.stop();
      } catch {
        // ignore
      }
      setIsTestingVoice(false);
      return;
    }

    setTtsError(null);
    const apiKey = await loadDecryptedApiKey().catch(() => null);
    if (!apiKey) {
      setTtsError(STRINGS.audio.ttsMissingKeyError);
      return;
    }

    // Create/resume AudioContext synchronously on click gesture
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtx) {
      setTtsError(STRINGS.audio.ttsNoAudioError);
      return;
    }
    if (!testAudioCtxRef.current || testAudioCtxRef.current.state === 'closed') {
      testAudioCtxRef.current = new AudioCtx();
    }
    const ctx = testAudioCtxRef.current;
    await ctx.resume().catch(() => {});

    setIsTestingVoice(true);
    const controller = new AbortController();
    ttsAbortRef.current = controller;

    try {
      const { wavBytes } = await testGeminiVoice({
        apiKey,
        voiceName: voiceName || DEFAULT_TTS_VOICE_ID,
        preferredModel: settings.selectedVoiceModel,
        modelAvailability: settings.modelAvailability,
        signal: controller.signal,
      });

      const buffer = await decodeAudioBytesToBuffer(ctx, wavBytes);
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(ctx.destination);
      testAudioSourceRef.current = source;
      source.onended = () => {
        testAudioSourceRef.current = null;
        setIsTestingVoice(false);
      };
      source.start();
    } catch (err) {
      setIsTestingVoice(false);
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setTtsError(
          err instanceof Error && err.message
            ? err.message
            : STRINGS.audio.ttsNoAudioError
        );
      }
    } finally {
      ttsAbortRef.current = null;
    }
  };

  const handleGenerateAiVoices = async () => {
    onStopPlayback();
    setTtsError(null);

    const apiKey = await loadDecryptedApiKey().catch(() => null);
    if (!apiKey) {
      setTtsError(STRINGS.audio.ttsMissingKeyError);
      return;
    }

    const controller = new AbortController();
    ttsAbortRef.current = controller;

    try {
      const result = await generateVoicesForScenes({
        apiKey,
        projectId,
        scenes: plan.scenes,
        voiceName: voiceName || DEFAULT_TTS_VOICE_ID,
        preferredModel: settings.selectedVoiceModel,
        modelAvailability: settings.modelAvailability,
        onProgress: setTtsProgress,
        signal: controller.signal,
      });

      await onApplyGeneratedVoices({
        clipsBySceneId: result.clipsBySceneId,
        updatedDurationsBySceneId: result.updatedDurationsBySceneId,
      });
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setTtsProgress((prev) => ({ ...prev, stage: 'canceled' }));
      } else {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : STRINGS.audio.ttsNoAudioError;
        setTtsError(msg);
        setTtsProgress((prev) => ({
          ...prev,
          stage: 'error',
          message: msg,
        }));
      }
    } finally {
      ttsAbortRef.current = null;
    }
  };

  const handleCancelTts = () => {
    ttsAbortRef.current?.abort();
  };

  const processAndStoreOwnAudioBytes = async (rawBytes: ArrayBuffer) => {
    setIsProcessingOwnAudio(true);
    setOwnVoiceError(null);
    setApproxTimingApplied(false);

    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) {
        throw new Error(STRINGS.audio.ownVoiceUploadError);
      }
      const tempCtx = new AudioCtx();
      let decoded: AudioBuffer | null = null;
      try {
        decoded = await decodeAudioBytesToBuffer(tempCtx, rawBytes);
      } finally {
        await tempCtx.close().catch(() => {});
      }

      if (!decoded || decoded.duration <= 0.1) {
        throw new Error(STRINGS.audio.ownVoiceUploadError);
      }

      const wavBytes = audioBufferToWavArrayBuffer(decoded, 24000);
      const durationSec = Number(decoded.duration.toFixed(2));
      decoded = null;

      if (ownVoiceClipId) {
        await deleteAudioClip(ownVoiceClipId).catch(() => {});
      }

      const clip: AudioClipRecord = {
        id: generateAudioClipId(),
        kind: 'own',
        projectId,
        mimeType: 'audio/wav',
        bytes: wavBytes,
        durationSec,
        createdAt: Date.now(),
      };

      await putAudioClip(clip);
      await onSaveOwnVoice({ clip, transcript: undefined });
    } catch (err) {
      setOwnVoiceError(
        err instanceof Error && err.message
          ? err.message
          : STRINGS.audio.ownVoiceUploadError
      );
    } finally {
      setIsProcessingOwnAudio(false);
    }
  };

  const handleStartRecording = async () => {
    if (isRecording) {
      mediaRecorderRef.current?.stop();
      return;
    }

    onStopPlayback();
    setOwnVoiceError(null);

    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      setOwnVoiceError(STRINGS.audio.ownVoiceMicError);
      return;
    }

    try {
      // Request microphone permission ONLY when user starts recording
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const mimeCandidates = [
        'audio/webm;codecs=opus',
        'audio/webm',
        'audio/mp4',
      ];
      const mimeType = mimeCandidates.find(
        (m) =>
          typeof MediaRecorder !== 'undefined' &&
          typeof MediaRecorder.isTypeSupported === 'function' &&
          MediaRecorder.isTypeSupported(m)
      );

      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data && event.data.size > 0) {
          chunks.push(event.data);
        }
      };

      recorder.onstop = async () => {
        if (recordTimerRef.current !== null) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        mediaStreamRef.current = null;
        mediaRecorderRef.current = null;
        setIsRecording(false);
        setRecordingSec(0);

        const blob = new Blob(chunks, {
          type: recorder.mimeType || 'audio/webm',
        });
        if (blob.size > 0) {
          const buf = await blob.arrayBuffer();
          await processAndStoreOwnAudioBytes(buf);
        }
      };

      recorder.start(250);
      setIsRecording(true);
      setRecordingSec(0);
      const startedAt = Date.now();
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSec((Date.now() - startedAt) / 1000);
      }, 200);
    } catch {
      setOwnVoiceError(STRINGS.audio.ownVoiceMicError);
    }
  };

  const handleUploadOwnAudio = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    onStopPlayback();
    const buf = await file.arrayBuffer();
    await processAndStoreOwnAudioBytes(buf);
  };

  const handleTranscribeOwnVoice = async () => {
    if (!ownVoiceBytes || !ownVoiceDurationSec) return;
    onStopPlayback();
    setOwnVoiceError(null);

    const apiKey = await loadDecryptedApiKey().catch(() => null);
    if (!apiKey) {
      setOwnVoiceError(STRINGS.audio.ttsMissingKeyError);
      return;
    }

    setIsTranscribing(true);
    try {
      const segments = await transcribeAudioWithGemini({
        apiKey,
        audioBytes: ownVoiceBytes,
        mimeType: 'audio/wav',
        totalDurationSec: ownVoiceDurationSec,
        modelAvailability: settings.modelAvailability,
      });

      const proposal = proposeSceneDurationsFromTranscript(
        segments,
        plan.scenes,
        ownVoiceDurationSec
      );

      await onApplyOwnVoiceTiming({
        durationsBySceneId: proposal.durationsBySceneId,
        narrationBySceneId: proposal.narrationBySceneId,
        transcript: segments,
      });
      setApproxTimingApplied(true);
    } catch (err) {
      setOwnVoiceError(
        err instanceof Error && err.message
          ? err.message
          : STRINGS.audio.ownVoiceTranscribeUnavailable
      );
    } finally {
      setIsTranscribing(false);
    }
  };

  const handleSplitScenesEvenly = async () => {
    if (!ownVoiceDurationSec || plan.scenes.length === 0) return;
    onStopPlayback();
    const perScene = Math.max(
      1.0,
      Number((ownVoiceDurationSec / plan.scenes.length).toFixed(1))
    );
    const durationsBySceneId: Record<string, number> = {};
    let allocated = 0;
    for (let i = 0; i < plan.scenes.length; i += 1) {
      const scene = plan.scenes[i];
      if (i === plan.scenes.length - 1) {
        durationsBySceneId[scene.id] = Math.max(
          1.0,
          Number((ownVoiceDurationSec - allocated).toFixed(1))
        );
      } else {
        durationsBySceneId[scene.id] = perScene;
        allocated += perScene;
      }
    }
    await onApplyOwnVoiceTiming({ durationsBySceneId });
    setApproxTimingApplied(true);
  };

  const isTtsBusy =
    ttsProgress.stage === 'generating' ||
    ttsProgress.stage === 'waiting_rate_limit';

  const hasOwnClip = Boolean(ownVoiceClipId && ownVoiceDurationSec);

  return (
    <section
      aria-labelledby="studio-audio-heading"
      className="rounded-2xl border border-white/[0.08] bg-[#141721] p-4 sm:p-5"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Volume2 className="h-4 w-4 text-[#8A87FA]" aria-hidden="true" />
          <h2
            id="studio-audio-heading"
            className="text-sm font-semibold text-[#E2E5EE]"
          >
            {STRINGS.audio.panelTitle}
          </h2>
        </div>

        <div className="flex items-center gap-2 text-[11px]">
          <span
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium ${
              sfxEnabled
                ? 'bg-[#6D6AF6]/16 text-[#C5C3FF]'
                : 'bg-[#1B1F2C] text-[#6F7689]'
            }`}
          >
            {sfxEnabled ? (
              <Volume2 className="h-3 w-3" aria-hidden="true" />
            ) : (
              <VolumeX className="h-3 w-3" aria-hidden="true" />
            )}
            <span>
              {sfxEnabled
                ? STRINGS.audio.sfxActiveBadge
                : STRINGS.audio.sfxInactiveBadge}
            </span>
          </span>
        </div>
      </div>

      {!voiceEnabled ? (
        <p className="rounded-xl border border-white/[0.06] bg-[#10131C] px-3.5 py-2.5 text-xs leading-relaxed text-[#A1A7B8]">
          {STRINGS.audio.voiceDisabledHint}
        </p>
      ) : (
        <div className="space-y-4">
          {/* Voice Mode Switch: AI Voice vs Own Voice */}
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#10131C] p-1">
            <button
              type="button"
              onClick={() => void onVoiceModeChange('ai')}
              aria-pressed={voiceMode === 'ai'}
              className={`min-h-[44px] rounded-lg px-3 text-xs font-semibold transition-colors duration-150 ${
                voiceMode === 'ai'
                  ? 'bg-[#6D6AF6] text-white'
                  : 'text-[#A1A7B8] hover:text-white'
              }`}
            >
              {STRINGS.audio.modeAiLabel}
            </button>
            <button
              type="button"
              onClick={() => void onVoiceModeChange('own')}
              aria-pressed={voiceMode === 'own'}
              className={`min-h-[44px] rounded-lg px-3 text-xs font-semibold transition-colors duration-150 ${
                voiceMode === 'own'
                  ? 'bg-[#6D6AF6] text-white'
                  : 'text-[#A1A7B8] hover:text-white'
              }`}
            >
              {STRINGS.audio.modeOwnLabel}
            </button>
          </div>

          {voiceMode === 'ai' ? (
            <div className="space-y-3">
              {/* Voice Selector & Short Test */}
              <div className="flex flex-wrap items-end gap-2.5">
                <label className="min-w-[190px] flex-1">
                  <span className="mb-1.5 block text-xs font-medium text-[#A1A7B8]">
                    {STRINGS.audio.voiceSelectLabel}
                  </span>
                  <select
                    value={voiceName || DEFAULT_TTS_VOICE_ID}
                    disabled={isTtsBusy}
                    onChange={(e) => void onVoiceNameChange(e.target.value)}
                    className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#10131C] px-3 text-xs font-medium text-[#F3F4F8] focus:border-[#6D6AF6]/70 focus:outline-none disabled:opacity-50"
                  >
                    {TTS_VOICES.map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.label} — {v.tone}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  disabled={isTtsBusy}
                  onClick={() => void handleTestVoice()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#1B1F2C] px-3.5 text-xs font-medium text-[#E2E5EE] transition-colors hover:bg-[#252B3D] disabled:opacity-50 whitespace-nowrap"
                >
                  {isTestingVoice ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-[#8A87FA]" aria-hidden="true" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5 text-[#8A87FA]" aria-hidden="true" />
                  )}
                  <span>
                    {isTestingVoice
                      ? STRINGS.audio.testingVoiceBtn
                      : STRINGS.audio.testVoiceBtn}
                  </span>
                </button>
              </div>

              {/* Generate / Sync AI Voice CTA */}
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isTtsBusy}
                  onClick={() => void handleGenerateAiVoices()}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#6D6AF6] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#7A77F8] disabled:opacity-55"
                >
                  {isTtsBusy ? (
                    <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                  ) : (
                    <Sparkles className="h-4 w-4" aria-hidden="true" />
                  )}
                  <span>
                    {isTtsBusy
                      ? STRINGS.audio.generatingVoiceBtn
                      : cachedClipCount > 0 && missingVoiceCount > 0
                      ? STRINGS.audio.regenerateVoiceBtn
                      : STRINGS.audio.generateVoiceBtn}
                  </span>
                </button>

                {isTtsBusy ? (
                  <button
                    type="button"
                    onClick={handleCancelTts}
                    className="min-h-[44px] rounded-xl border border-white/[0.1] bg-[#1B1F2C] px-3.5 text-xs font-medium text-[#E2E5EE] hover:bg-red-500/15 hover:text-red-300"
                  >
                    {STRINGS.audio.cancelTtsBtn}
                  </button>
                ) : null}
              </div>

              {/* Live TTS Progress */}
              {isTtsBusy ? (
                <div className="space-y-1.5 rounded-xl border border-[#6D6AF6]/30 bg-[#10131C] p-3 text-xs">
                  <div className="flex items-center justify-between text-[#E2E5EE] tabular-nums">
                    <span>
                      {STRINGS.audio.ttsProgressPrefix} {ttsProgress.completedClips}/
                      {ttsProgress.totalClips}
                    </span>
                    {ttsProgress.activeModel ? (
                      <span className="font-mono text-[11px] text-[#8A87FA]">
                        {ttsProgress.activeModel}
                      </span>
                    ) : null}
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/[0.08]">
                    <div
                      className="h-full rounded-full bg-[#6D6AF6] transition-[width] duration-200"
                      style={{
                        width: `${
                          ttsProgress.totalClips > 0
                            ? Math.round(
                                (ttsProgress.completedClips / ttsProgress.totalClips) *
                                  100
                              )
                            : 0
                        }%`,
                      }}
                    />
                  </div>
                  {ttsProgress.stage === 'waiting_rate_limit' ? (
                    <p className="text-[11px] text-amber-300">
                      {STRINGS.audio.ttsRateLimitWait}
                    </p>
                  ) : null}
                </div>
              ) : null}

              {/* Cache status */}
              {!isTtsBusy && totalNarrationCount > 0 ? (
                missingVoiceCount === 0 ? (
                  <p className="flex items-center gap-1.5 text-xs text-emerald-300">
                    <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    <span>
                      {STRINGS.audio.ttsReadySummary} ({cachedClipCount}/
                      {totalNarrationCount})
                    </span>
                  </p>
                ) : (
                  <p className="text-xs text-amber-300/90">
                    {STRINGS.audio.ttsNeedsSyncNotice} ({cachedClipCount}/
                    {totalNarrationCount})
                  </p>
                )
              ) : null}

              {/* Over 60s Warning */}
              {totalDurationSec > 60 ? (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-200"
                >
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0 text-amber-400"
                    aria-hidden="true"
                  />
                  <span>
                    {STRINGS.audio.ttsDurationOver60Warning} ({totalDurationSec.toFixed(1)}s)
                  </span>
                </div>
              ) : null}

              {ttsError ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-300"
                >
                  <span>{ttsError}</span>
                  {ttsError === STRINGS.audio.ttsMissingKeyError ? (
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/20"
                    >
                      {STRINGS.home.goToSettingsCta}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : (
            /* Own Voice Mode */
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isProcessingOwnAudio || isTranscribing}
                  onClick={() => void handleStartRecording()}
                  className={`inline-flex min-h-[44px] items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-colors disabled:opacity-50 ${
                    isRecording
                      ? 'bg-red-500 text-white hover:bg-red-600'
                      : 'bg-[#6D6AF6] text-white hover:bg-[#7A77F8]'
                  }`}
                >
                  {isRecording ? (
                    <>
                      <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                      <span>
                        {STRINGS.audio.ownVoiceRecordStop} ({recordingSec.toFixed(1)}s)
                      </span>
                    </>
                  ) : (
                    <>
                      <Mic className="h-4 w-4" aria-hidden="true" />
                      <span>{STRINGS.audio.ownVoiceRecordStart}</span>
                    </>
                  )}
                </button>

                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*"
                  onChange={(e) => void handleUploadOwnAudio(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isRecording || isProcessingOwnAudio || isTranscribing}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#1B1F2C] px-3.5 text-xs font-medium text-[#E2E5EE] hover:bg-[#252B3D] disabled:opacity-50"
                >
                  <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{STRINGS.audio.ownVoiceUpload}</span>
                </button>

                {hasOwnClip ? (
                  <button
                    type="button"
                    disabled={isRecording || isProcessingOwnAudio || isTranscribing}
                    onClick={() => void onDeleteOwnVoice()}
                    aria-label={STRINGS.audio.ownVoiceDelete}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#1B1F2C] px-3 text-xs text-red-300 hover:bg-red-500/15 disabled:opacity-50"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{STRINGS.audio.ownVoiceDelete}</span>
                  </button>
                ) : null}
              </div>

              {isProcessingOwnAudio ? (
                <div className="flex items-center gap-2 text-xs text-[#A1A7B8]">
                  <Loader2 className="h-3.5 w-3.5 animate-spin text-[#8A87FA]" aria-hidden="true" />
                  <span>অডিও প্রক্রিয়াকরণ হচ্ছে...</span>
                </div>
              ) : null}

              {hasOwnClip ? (
                <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#10131C] p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="inline-flex items-center gap-1.5 font-medium text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      {STRINGS.audio.ownVoiceReadyStatus}
                    </span>
                    <span className="font-mono text-[#A1A7B8] tabular-nums">
                      {STRINGS.audio.ownVoiceDurationLabel}{' '}
                      {ownVoiceDurationSec?.toFixed(1)}s
                    </span>
                  </div>

                  <p className="text-[11px] leading-relaxed text-[#A1A7B8]">
                    {STRINGS.audio.ownVoicePrivacyNote}
                  </p>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={isTranscribing}
                      onClick={() => void handleTranscribeOwnVoice()}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#6D6AF6]/20 px-3.5 text-xs font-semibold text-[#C5C3FF] transition-colors hover:bg-[#6D6AF6]/30 disabled:opacity-50"
                    >
                      {isTranscribing ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      ) : (
                        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                      <span>
                        {isTranscribing
                          ? STRINGS.audio.transcribingBtn
                          : STRINGS.audio.ownVoiceTranscribeBtn}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={isTranscribing}
                      onClick={() => void handleSplitScenesEvenly()}
                      className="inline-flex min-h-[44px] items-center rounded-xl border border-white/[0.08] bg-[#1B1F2C] px-3 text-xs font-medium text-[#E2E5EE] hover:bg-[#252B3D] disabled:opacity-50"
                    >
                      {STRINGS.audio.ownVoiceSplitEvenlyBtn}
                    </button>
                  </div>

                  {approxTimingApplied || (ownVoiceTranscript && ownVoiceTranscript.length > 0) ? (
                    <p className="text-[11px] text-amber-300/90">
                      {STRINGS.audio.ownVoiceApproxTimingNote}
                    </p>
                  ) : null}

                  {/* Manual Per-Scene Boundary & Duration Adjuster (works with or without transcription) */}
                  <div className="space-y-1.5 border-t border-white/[0.06] pt-2.5">
                    <p className="text-[11px] font-medium text-[#A1A7B8]">
                      {STRINGS.audio.ownVoiceManualHint}
                    </p>
                    <div className="grid gap-1.5 sm:grid-cols-2">
                      {plan.scenes.map((scene, idx) => (
                        <div
                          key={scene.id}
                          className="flex items-center justify-between gap-2 rounded-lg border border-white/[0.06] bg-[#141721] px-2.5 py-1.5 text-xs"
                        >
                          <span className="min-w-0 truncate text-[#E2E5EE]">
                            {STRINGS.studio.sceneSlotLabel} {idx + 1}:{' '}
                            {getEffectiveSceneNarration(scene) || scene.texts.headline}
                          </span>
                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              aria-label={`দৃশ্য ${idx + 1} সময় কমান`}
                              onClick={() => void onAdjustSceneDuration(scene.id, -0.5)}
                              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-[#1B1F2C] text-[#A1A7B8] hover:text-white"
                            >
                              <Minus className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                            <span className="w-10 text-center font-mono text-[11px] text-[#F3F4F8] tabular-nums">
                              {scene.duration.toFixed(1)}s
                            </span>
                            <button
                              type="button"
                              aria-label={`দৃশ্য ${idx + 1} সময় বাড়ান`}
                              onClick={() => void onAdjustSceneDuration(scene.id, 0.5)}
                              className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-[#1B1F2C] text-[#A1A7B8] hover:text-white"
                            >
                              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  {ownVoiceTranscript && ownVoiceTranscript.length > 0 ? (
                    <div className="space-y-1 border-t border-white/[0.06] pt-2.5">
                      <p className="text-[11px] font-medium text-[#A1A7B8]">
                        {STRINGS.audio.ownVoiceTranscriptHeading}
                      </p>
                      <div className="max-h-28 space-y-1 overflow-y-auto text-[11px] text-[#D2D6E2]">
                        {ownVoiceTranscript.map((seg, i) => (
                          <p key={i} className="leading-relaxed">
                            <span className="mr-1.5 font-mono text-[#8A87FA] tabular-nums">
                              [{seg.startSec.toFixed(1)}s]
                            </span>
                            <span>{seg.text}</span>
                          </p>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {ownVoiceError ? (
                <div
                  role="alert"
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2.5 text-xs text-amber-200"
                >
                  <span>{ownVoiceError}</span>
                  {ownVoiceError === STRINGS.audio.ttsMissingKeyError ? (
                    <button
                      type="button"
                      onClick={onOpenSettings}
                      className="rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-white/20"
                    >
                      {STRINGS.home.goToSettingsCta}
                    </button>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}
        </div>
      )}

      {/* Subtitle Offset Control (Works with Voice ON or OFF whenever Subtitles are ON) */}
      {subtitlesEnabled ? (
        <div className="mt-4 border-t border-white/[0.07] pt-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              htmlFor="subtitle-offset-slider"
              className="flex items-center gap-1.5 text-xs font-medium text-[#E2E5EE]"
            >
              <Captions className="h-3.5 w-3.5 text-[#8A87FA]" aria-hidden="true" />
              <span>{STRINGS.audio.subtitleOffsetLabel}</span>
            </label>
            <div className="flex items-center gap-2">
              <span className="font-mono text-xs text-[#8A87FA] tabular-nums">
                {subtitleOffsetSec >= 0 ? '+' : ''}
                {subtitleOffsetSec.toFixed(1)}s
              </span>
              {subtitleOffsetSec !== 0 ? (
                <button
                  type="button"
                  onClick={() => void onSubtitleOffsetChange(0)}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-[#1B1F2C] px-3 text-[11px] text-[#A1A7B8] hover:text-white"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>{STRINGS.audio.subtitleOffsetReset}</span>
                </button>
              ) : null}
            </div>
          </div>

          <input
            id="subtitle-offset-slider"
            type="range"
            min={-2.5}
            max={2.5}
            step={0.1}
            value={subtitleOffsetSec}
            onChange={(e) => void onSubtitleOffsetChange(Number(e.target.value))}
            className="mt-2 h-2 w-full cursor-pointer accent-[#6D6AF6]"
          />

          {!voiceEnabled ? (
            <p className="mt-1.5 text-[11px] text-[#6F7689]">
              {STRINGS.audio.subtitleOnlyModeNote}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
