'use client';

import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Captions,
  Palette,
  Pencil,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Trash2,
  Undo2,
  Volume2,
  X,
} from 'lucide-react';
import { adaptSceneTemplate, getEffectiveSceneNarration, validateScenePlan } from '@/lib/scene-plan';
import { STRINGS } from '@/lib/strings';
import type {
  AppSettingsRecord,
  AspectRatio,
  ProjectOptions,
  ReferenceStyleProfile,
  Resolution,
  SceneBarDatum,
  ScenePlan,
  ScenePlanItem,
  SceneTemplate,
  TranscriptSegment,
  VideoStyle,
  VoiceMode,
} from '@/lib/types';
import BottomSheetModal from './BottomSheetModal';
import StudioAudioPanel from './StudioAudioPanel';

type SheetTab = 'scenes' | 'audio' | 'options';

const TEMPLATE_OPTIONS: readonly SceneTemplate[] = [
  'kinetic_title',
  'bullet_list',
  'big_number',
  'quote',
  'bar_chart',
  'outro',
];

const ASPECT_OPTIONS: readonly AspectRatio[] = ['9:16', '16:9', '1:1'];
const STYLE_OPTIONS: readonly VideoStyle[] = [
  'Minimal',
  'Bold',
  'Cinematic',
  'Explainer',
];

interface SceneRangeItem {
  scene: ScenePlanItem;
  index: number;
  startTime: number;
  endTime: number;
}

interface SceneEditSheetProps {
  open: boolean;
  onClose: () => void;
  projectId: string;
  hasProject: boolean;
  hasScript: boolean;
  isSamplePlan: boolean;
  isAiBusy: boolean;
  regeneratingSceneId: string | null;
  canUndo: boolean;
  activePlan: ScenePlan;
  sceneRanges: SceneRangeItem[];
  activeSceneIndex: number;
  totalDuration: number;
  options: ProjectOptions;
  supports1080p: boolean | null;
  referenceStyle?: ReferenceStyleProfile;
  settings: AppSettingsRecord;
  voiceMode: VoiceMode;
  voiceName: string;
  subtitleOffsetSec: number;
  ownVoiceClipId?: string;
  ownVoiceDurationSec?: number;
  ownVoiceTranscript?: TranscriptSegment[];
  ownVoiceBytes: ArrayBuffer | null;
  cachedClipCount: number;
  missingVoiceCount: number;
  totalNarrationCount: number;
  onJumpToScene: (startTime: number) => void;
  onScenePlanChange: (nextPlan: ScenePlan) => Promise<void>;
  onOptionsChange: (nextOptions: ProjectOptions) => Promise<void>;
  onUndoLast: () => Promise<void>;
  onRequestRegenerateAll: () => void;
  onResetSamplePlan: () => Promise<void>;
  onRegenerateSingleScene: (scene: ScenePlanItem, index: number) => Promise<void>;
  onOpenReferenceStyle: () => void;
  onRemoveReferenceStyle: () => Promise<void>;
  onStopPlayback: () => void;
  onVoiceModeChange: (mode: VoiceMode) => Promise<void>;
  onVoiceNameChange: (voiceName: string) => Promise<void>;
  onSubtitleOffsetChange: (offsetSec: number) => Promise<void>;
  onApplyGeneratedVoices: (payload: {
    clipsBySceneId: Record<string, import('@/lib/types').AudioClipRecord>;
    updatedDurationsBySceneId: Record<string, number>;
  }) => Promise<void>;
  onSaveOwnVoice: (payload: {
    clip: import('@/lib/types').AudioClipRecord;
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

export default function SceneEditSheet({
  open,
  onClose,
  projectId,
  hasProject,
  hasScript,
  isSamplePlan,
  isAiBusy,
  regeneratingSceneId,
  canUndo,
  activePlan,
  sceneRanges,
  activeSceneIndex,
  totalDuration,
  options,
  supports1080p,
  referenceStyle,
  settings,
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
  onJumpToScene,
  onScenePlanChange,
  onOptionsChange,
  onUndoLast,
  onRequestRegenerateAll,
  onResetSamplePlan,
  onRegenerateSingleScene,
  onOpenReferenceStyle,
  onRemoveReferenceStyle,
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
}: SceneEditSheetProps) {
  const [tab, setTab] = useState<SheetTab>('scenes');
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

  const populateEditor = (scene: ScenePlanItem) => {
    setEditHeadline(scene.texts.headline);
    setEditSubtitle(scene.texts.subtitle ?? '');
    setEditItemsText((scene.texts.items ?? []).join('\n'));
    setEditMetricValue(
      scene.texts.metricValue !== undefined ? String(scene.texts.metricValue) : ''
    );
    setEditMetricSuffix(scene.texts.metricSuffix ?? '');
    setEditAuthor(scene.texts.quoteAuthor ?? '');
    setEditBars(scene.texts.bars ? scene.texts.bars.map((b) => ({ ...b })) : []);
    setEditHighlightWords((scene.highlightWords ?? []).join(', '));
    setEditDuration(String(scene.duration));
    setEditNarration(getEffectiveSceneNarration(scene));
  };

  const toggleEditScene = (scene: ScenePlanItem) => {
    if (editingSceneId === scene.id) {
      setEditingSceneId(null);
      return;
    }
    setEditingSceneId(scene.id);
    populateEditor(scene);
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
                label: b.label.trim() || `Item ${idx + 1}`,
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

  const handleChangeTemplate = async (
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
      populateEditor(updatedAdapted);
    }
    await onScenePlanChange(sanitized);
  };

  const handleMoveScene = async (index: number, direction: -1 | 1) => {
    const targetIndex = index + direction;
    if (targetIndex < 0 || targetIndex >= activePlan.scenes.length) return;
    const nextScenes = [...activePlan.scenes];
    const [moved] = nextScenes.splice(index, 1);
    nextScenes.splice(targetIndex, 0, moved);
    await onScenePlanChange({ ...activePlan, scenes: nextScenes });
  };

  const handleDeleteScene = async (sceneId: string) => {
    if (activePlan.scenes.length <= 1) return;
    onStopPlayback();
    if (editingSceneId === sceneId) {
      setEditingSceneId(null);
    }
    await onScenePlanChange({
      ...activePlan,
      scenes: activePlan.scenes.filter((s) => s.id !== sceneId),
    });
  };

  const updateOption = <K extends keyof ProjectOptions>(
    key: K,
    value: ProjectOptions[K]
  ) => {
    void onOptionsChange({ ...options, [key]: value });
  };

  return (
    <BottomSheetModal
      open={open}
      onClose={onClose}
      title={STRINGS.workspace.editScenesBtn}
      size="lg"
    >
      <div className="space-y-4">
        {/* Segmented Sheet Tabs */}
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#0A0C10] p-1">
          {(
            [
              { id: 'scenes', label: STRINGS.studio.scenesHeading },
              { id: 'audio', label: STRINGS.audio.modeAiLabel.replace('AI ', '') },
              { id: 'options', label: STRINGS.studio.optionsTitle },
            ] as const
          ).map((item) => {
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => setTab(item.id)}
                className={`min-h-[44px] rounded-lg px-2 text-xs font-semibold transition-all ${
                  active
                    ? 'jexra-btn-primary'
                    : 'text-[#A7ADB8] hover:text-[#F2EFE9]'
                }`}
              >
                {item.id === 'audio' ? 'Audio' : item.label}
              </button>
            );
          })}
        </div>

        {/* SCENES TAB */}
        {tab === 'scenes' ? (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-[#A7ADB8] tabular-nums">
                {sceneRanges.length} {STRINGS.studio.scenesHeading.toLowerCase()} ·{' '}
                {totalDuration.toFixed(1)}s
              </span>

              <div className="flex flex-wrap items-center gap-2">
                {canUndo ? (
                  <button
                    type="button"
                    disabled={isAiBusy}
                    onClick={() => void onUndoLast()}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#FFB454]/35 bg-[#FFB454]/10 px-3 text-xs font-medium text-[#FFB454] hover:bg-[#FFB454]/20 disabled:opacity-50"
                  >
                    <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{STRINGS.studio.undoRegenerateBtn}</span>
                  </button>
                ) : null}

                {hasScript ? (
                  <button
                    type="button"
                    disabled={isAiBusy}
                    onClick={() => {
                      onClose();
                      onRequestRegenerateAll();
                    }}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#11151B] px-3 text-xs font-medium text-[#F2EFE9] hover:bg-white/[0.06] disabled:opacity-50"
                  >
                    <RefreshCw className="h-3.5 w-3.5 text-[#FFB454]" aria-hidden="true" />
                    <span>{STRINGS.studio.regenerateAllBtn}</span>
                  </button>
                ) : null}

                {isSamplePlan ? (
                  <button
                    type="button"
                    disabled={isAiBusy}
                    onClick={() => void onResetSamplePlan()}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#11151B] px-3 text-xs font-medium text-[#A7ADB8] hover:text-[#F2EFE9] disabled:opacity-50"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{STRINGS.studio.resetSamplePlan}</span>
                  </button>
                ) : null}
              </div>
            </div>

            <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#11151B]">
              {sceneRanges.map(({ scene, index, startTime }) => {
                const isActive = index === activeSceneIndex;
                const isEditing = editingSceneId === scene.id;
                const isRegeneratingThis = regeneratingSceneId === scene.id;

                return (
                  <div
                    key={scene.id}
                    className={`p-3 ${
                      isActive ? 'bg-[#FFB454]/[0.06]' : ''
                    }`}
                  >
                    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <button
                        type="button"
                        onClick={() => onJumpToScene(startTime)}
                        className="flex min-h-[48px] min-w-0 flex-1 flex-col items-start justify-center rounded-xl px-2 py-1 text-left hover:bg-white/[0.04]"
                      >
                        <div className="flex flex-wrap items-center gap-1.5 text-xs text-[#A7ADB8] tabular-nums">
                          <span
                            className={`font-semibold ${
                              isActive ? 'text-[#FFB454]' : 'text-[#F2EFE9]'
                            }`}
                          >
                            {STRINGS.studio.sceneSlotLabel} {index + 1}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{STRINGS.studio.templates[scene.template]}</span>
                          <span aria-hidden="true">·</span>
                          <span>
                            {scene.duration.toFixed(1)}
                            {STRINGS.studio.sceneSecondsSuffix}
                          </span>
                        </div>
                        <span className="mt-0.5 w-full truncate text-sm font-medium text-[#F2EFE9]">
                          {scene.texts.headline}
                        </span>
                      </button>

                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          disabled={index === 0 || isAiBusy}
                          onClick={() => void handleMoveScene(index, -1)}
                          aria-label={`${STRINGS.studio.moveSceneUpAria} ${index + 1}`}
                          title={STRINGS.studio.moveSceneUpAria}
                          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#181D26] text-[#A7ADB8] hover:text-[#F2EFE9] disabled:opacity-40"
                        >
                          <ArrowUp className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          disabled={index === sceneRanges.length - 1 || isAiBusy}
                          onClick={() => void handleMoveScene(index, 1)}
                          aria-label={`${STRINGS.studio.moveSceneDownAria} ${index + 1}`}
                          title={STRINGS.studio.moveSceneDownAria}
                          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#181D26] text-[#A7ADB8] hover:text-[#F2EFE9] disabled:opacity-40"
                        >
                          <ArrowDown className="h-4 w-4" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          onClick={() => toggleEditScene(scene)}
                          aria-expanded={isEditing}
                          aria-label={`${STRINGS.studio.editScene} ${index + 1}`}
                          title={STRINGS.studio.editScene}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#181D26] px-3 text-xs font-medium text-[#F2EFE9] hover:bg-white/[0.08]"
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
                          onClick={() => void handleDeleteScene(scene.id)}
                          aria-label={`${STRINGS.studio.deleteSceneAria} ${index + 1}`}
                          title={
                            sceneRanges.length <= 1
                              ? STRINGS.studio.deleteSceneDisabledHint
                              : STRINGS.studio.deleteSceneAria
                          }
                          className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#181D26] text-[#A7ADB8] hover:border-[#F2616F]/40 hover:bg-[#F2616F]/15 hover:text-[#F2616F] disabled:opacity-40"
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </button>
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-white/[0.05] pt-2">
                      <select
                        value={scene.template}
                        disabled={isAiBusy}
                        onChange={(e) =>
                          void handleChangeTemplate(
                            scene,
                            e.target.value as SceneTemplate
                          )
                        }
                        aria-label={`${STRINGS.studio.changeTemplateLabel} ${index + 1}`}
                        className="min-h-[44px] rounded-xl border border-white/[0.08] bg-[#0A0C10] px-3 text-xs font-medium text-[#F2EFE9] focus:border-[#FFB454]/60 focus:outline-none disabled:opacity-50"
                      >
                        {TEMPLATE_OPTIONS.map((tpl) => (
                          <option key={tpl} value={tpl}>
                            {STRINGS.studio.templates[tpl]}
                          </option>
                        ))}
                      </select>

                      {hasProject ? (
                        <button
                          type="button"
                          disabled={isAiBusy}
                          onClick={() => {
                            void onRegenerateSingleScene(scene, index);
                          }}
                          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#FFB454]/35 bg-[#FFB454]/10 px-3 text-xs font-medium text-[#FFB454] hover:bg-[#FFB454]/20 disabled:opacity-50"
                        >
                          <RefreshCw
                            className={`h-3.5 w-3.5 ${
                              isRegeneratingThis ? 'animate-spin' : ''
                            }`}
                            aria-hidden="true"
                          />
                          <span>
                            {isRegeneratingThis
                              ? STRINGS.studio.regeneratingSceneLabel
                              : STRINGS.studio.regenerateSceneBtn}
                          </span>
                        </button>
                      ) : null}
                    </div>

                    {isEditing ? (
                      <div className="mt-3 space-y-3 rounded-xl border border-white/[0.08] bg-[#0A0C10] p-3.5">
                        <div>
                          <label className="mb-1 block text-xs font-medium text-[#A7ADB8]">
                            {STRINGS.studio.headlineLabel}
                          </label>
                          <input
                            type="text"
                            value={editHeadline}
                            onChange={(e) => setEditHeadline(e.target.value)}
                            className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#11151B] px-3 text-sm text-[#F2EFE9] focus:border-[#FFB454]/60 focus:outline-none"
                          />
                        </div>

                        {scene.template === 'kinetic_title' ||
                        scene.template === 'big_number' ||
                        scene.template === 'outro' ? (
                          <div>
                            <label className="mb-1 block text-xs font-medium text-[#A7ADB8]">
                              {STRINGS.studio.subtitleLabel}
                            </label>
                            <input
                              type="text"
                              value={editSubtitle}
                              onChange={(e) => setEditSubtitle(e.target.value)}
                              className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#11151B] px-3 text-sm text-[#F2EFE9] focus:border-[#FFB454]/60 focus:outline-none"
                            />
                          </div>
                        ) : null}

                        {scene.template === 'bullet_list' ? (
                          <div>
                            <label className="mb-1 block text-xs font-medium text-[#A7ADB8]">
                              {STRINGS.studio.itemsLabel}
                            </label>
                            <textarea
                              rows={3}
                              value={editItemsText}
                              onChange={(e) => setEditItemsText(e.target.value)}
                              className="w-full rounded-xl border border-white/[0.08] bg-[#11151B] p-3 text-sm text-[#F2EFE9] focus:border-[#FFB454]/60 focus:outline-none"
                            />
                          </div>
                        ) : null}

                        {scene.template === 'big_number' ? (
                          <div className="grid grid-cols-2 gap-2.5">
                            <div>
                              <label className="mb-1 block text-xs font-medium text-[#A7ADB8]">
                                {STRINGS.studio.metricValueLabel}
                              </label>
                              <input
                                type="number"
                                value={editMetricValue}
                                onChange={(e) => setEditMetricValue(e.target.value)}
                                className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#11151B] px-3 text-sm text-[#F2EFE9] tabular-nums focus:border-[#FFB454]/60 focus:outline-none"
                              />
                            </div>
                            <div>
                              <label className="mb-1 block text-xs font-medium text-[#A7ADB8]">
                                {STRINGS.studio.metricSuffixLabel}
                              </label>
                              <input
                                type="text"
                                value={editMetricSuffix}
                                onChange={(e) => setEditMetricSuffix(e.target.value)}
                                className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#11151B] px-3 text-sm text-[#F2EFE9] focus:border-[#FFB454]/60 focus:outline-none"
                              />
                            </div>
                          </div>
                        ) : null}

                        {scene.template === 'quote' ? (
                          <div>
                            <label className="mb-1 block text-xs font-medium text-[#A7ADB8]">
                              {STRINGS.studio.authorLabel}
                            </label>
                            <input
                              type="text"
                              value={editAuthor}
                              onChange={(e) => setEditAuthor(e.target.value)}
                              className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#11151B] px-3 text-sm text-[#F2EFE9] focus:border-[#FFB454]/60 focus:outline-none"
                            />
                          </div>
                        ) : null}

                        {scene.template === 'bar_chart' && editBars.length > 0 ? (
                          <div className="space-y-2">
                            {editBars.map((bar, barIdx) => (
                              <div key={barIdx} className="grid grid-cols-3 gap-2">
                                <input
                                  type="text"
                                  value={bar.label}
                                  aria-label={`Bar ${barIdx + 1} label`}
                                  onChange={(e) =>
                                    setEditBars((prev) =>
                                      prev.map((item, i) =>
                                        i === barIdx
                                          ? { ...item, label: e.target.value }
                                          : item
                                      )
                                    )
                                  }
                                  className="col-span-2 min-h-[44px] rounded-xl border border-white/[0.08] bg-[#11151B] px-3 text-sm text-[#F2EFE9]"
                                />
                                <input
                                  type="number"
                                  min={1}
                                  max={100}
                                  value={bar.value}
                                  aria-label={`Bar ${barIdx + 1} value`}
                                  onChange={(e) =>
                                    setEditBars((prev) =>
                                      prev.map((item, i) =>
                                        i === barIdx
                                          ? { ...item, value: Number(e.target.value) }
                                          : item
                                      )
                                    )
                                  }
                                  className="min-h-[44px] rounded-xl border border-white/[0.08] bg-[#11151B] px-3 text-sm text-[#F2EFE9] tabular-nums"
                                />
                              </div>
                            ))}
                          </div>
                        ) : null}

                        <div>
                          <label className="mb-1 block text-xs font-medium text-[#A7ADB8]">
                            {STRINGS.studio.highlightWordsLabel}
                          </label>
                          <input
                            type="text"
                            value={editHighlightWords}
                            onChange={(e) => setEditHighlightWords(e.target.value)}
                            className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#11151B] px-3 text-sm text-[#F2EFE9]"
                          />
                        </div>

                        <div>
                          <label className="mb-1 block text-xs font-medium text-[#A7ADB8]">
                            {STRINGS.studio.narrationLabel}
                          </label>
                          <textarea
                            rows={2}
                            value={editNarration}
                            placeholder={STRINGS.studio.narrationPlaceholder}
                            onChange={(e) => setEditNarration(e.target.value)}
                            className="w-full rounded-xl border border-white/[0.08] bg-[#11151B] p-3 text-sm text-[#F2EFE9]"
                          />
                        </div>

                        <div className="flex flex-wrap items-end justify-between gap-2.5">
                          <div className="w-32">
                            <label className="mb-1 block text-xs font-medium text-[#A7ADB8]">
                              {STRINGS.studio.durationLabel}
                            </label>
                            <input
                              type="number"
                              min={0.5}
                              max={30}
                              step={0.5}
                              value={editDuration}
                              onChange={(e) => setEditDuration(e.target.value)}
                              className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#11151B] px-3 text-sm text-[#F2EFE9] tabular-nums"
                            />
                          </div>

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setEditingSceneId(null)}
                              className="min-h-[44px] rounded-xl border border-white/[0.08] bg-[#181D26] px-4 text-xs font-medium text-[#F2EFE9]"
                            >
                              {STRINGS.history.cancel}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleSaveSceneEdit(scene)}
                              className="jexra-btn-primary min-h-[44px] rounded-xl px-4 text-xs font-semibold"
                            >
                              {STRINGS.studio.saveScene}
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* AUDIO TAB */}
        {tab === 'audio' ? (
          <StudioAudioPanel
            projectId={projectId}
            plan={activePlan}
            totalDurationSec={totalDuration}
            settings={settings}
            voiceEnabled={options.voice}
            sfxEnabled={options.soundEffects}
            subtitlesEnabled={options.subtitles}
            voiceMode={voiceMode}
            voiceName={voiceName}
            subtitleOffsetSec={subtitleOffsetSec}
            ownVoiceClipId={ownVoiceClipId}
            ownVoiceDurationSec={ownVoiceDurationSec}
            ownVoiceTranscript={ownVoiceTranscript}
            ownVoiceBytes={ownVoiceBytes}
            cachedClipCount={cachedClipCount}
            missingVoiceCount={missingVoiceCount}
            totalNarrationCount={totalNarrationCount}
            onStopPlayback={onStopPlayback}
            onVoiceModeChange={onVoiceModeChange}
            onVoiceNameChange={onVoiceNameChange}
            onSubtitleOffsetChange={onSubtitleOffsetChange}
            onApplyGeneratedVoices={onApplyGeneratedVoices}
            onSaveOwnVoice={onSaveOwnVoice}
            onDeleteOwnVoice={onDeleteOwnVoice}
            onApplyOwnVoiceTiming={onApplyOwnVoiceTiming}
            onAdjustSceneDuration={onAdjustSceneDuration}
            onOpenSettings={onOpenSettings}
          />
        ) : null}

        {/* OPTIONS TAB */}
        {tab === 'options' ? (
          <div className="space-y-4">
            {/* 2x2 Feature Toggles */}
            <div>
              <p className="mb-2 text-xs font-medium text-[#A7ADB8]">
                {STRINGS.options.togglesHeading}
              </p>
              <div className="grid grid-cols-2 gap-2">
                {[
                  {
                    key: 'voice' as const,
                    label: STRINGS.options.voice,
                    icon: Volume2,
                  },
                  {
                    key: 'soundEffects' as const,
                    label: STRINGS.options.soundEffects,
                    icon: Sparkles,
                  },
                  {
                    key: 'subtitles' as const,
                    label: STRINGS.options.subtitles,
                    icon: Captions,
                  },
                  {
                    key: 'smartText' as const,
                    label: STRINGS.options.smartText,
                    icon: Palette,
                  },
                ].map((item) => {
                  const active = options[item.key];
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.key}
                      type="button"
                      role="switch"
                      aria-checked={active}
                      onClick={() => updateOption(item.key, !active)}
                      className={`flex min-h-[46px] items-center justify-between gap-2 rounded-xl border px-3.5 text-xs font-medium transition-all ${
                        active
                          ? 'jexra-active-glow text-[#F2EFE9]'
                          : 'border-white/[0.08] bg-[#11151B] text-[#A7ADB8] hover:text-[#F2EFE9]'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <Icon
                          className={`h-4 w-4 ${
                            active ? 'text-[#FFB454]' : 'text-[#8A92A0]'
                          }`}
                          aria-hidden="true"
                        />
                        <span>{item.label}</span>
                      </span>
                      <span
                        className={`h-2.5 w-2.5 rounded-full ${
                          active ? 'bg-[#FFB454]' : 'bg-white/20'
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Aspect Ratio */}
            <div>
              <p className="mb-2 text-xs font-medium text-[#A7ADB8]">
                {STRINGS.options.aspectRatioHeading}
              </p>
              <div className="grid grid-cols-3 gap-2">
                {ASPECT_OPTIONS.map((ratio) => {
                  const active = options.aspectRatio === ratio;
                  return (
                    <button
                      key={ratio}
                      type="button"
                      aria-pressed={active}
                      onClick={() => updateOption('aspectRatio', ratio)}
                      className={`min-h-[44px] rounded-xl border px-3 text-xs font-semibold tabular-nums transition-all ${
                        active
                          ? 'jexra-active-glow text-[#F2EFE9]'
                          : 'border-white/[0.08] bg-[#11151B] text-[#A7ADB8] hover:text-[#F2EFE9]'
                      }`}
                    >
                      {ratio}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Style */}
            <div>
              <p className="mb-2 text-xs font-medium text-[#A7ADB8]">
                {STRINGS.options.styleHeading}
              </p>
              <div className="grid grid-cols-2 gap-2">
                {STYLE_OPTIONS.map((st) => {
                  const active = options.style === st;
                  return (
                    <button
                      key={st}
                      type="button"
                      aria-pressed={active}
                      onClick={() => updateOption('style', st)}
                      className={`min-h-[44px] rounded-xl border px-3 text-xs font-medium transition-all ${
                        active
                          ? 'jexra-active-glow text-[#F2EFE9]'
                          : 'border-white/[0.08] bg-[#11151B] text-[#A7ADB8] hover:text-[#F2EFE9]'
                      }`}
                    >
                      {st}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Resolution */}
            <div>
              <p className="mb-2 text-xs font-medium text-[#A7ADB8]">
                {STRINGS.options.resolutionHeading}
              </p>
              <div className="grid grid-cols-2 gap-2">
                {(['720p', '1080p'] as readonly Resolution[]).map((res) => {
                  const active = options.resolution === res;
                  const disabled = res === '1080p' && supports1080p === false;
                  return (
                    <button
                      key={res}
                      type="button"
                      disabled={disabled}
                      aria-pressed={active}
                      onClick={() => updateOption('resolution', res)}
                      className={`min-h-[44px] rounded-xl border px-3 text-xs font-semibold tabular-nums transition-all disabled:opacity-40 ${
                        active
                          ? 'jexra-active-glow text-[#F2EFE9]'
                          : 'border-white/[0.08] bg-[#11151B] text-[#A7ADB8] hover:text-[#F2EFE9]'
                      }`}
                    >
                      {res}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Reference Style */}
            <div>
              <p className="mb-2 text-xs font-medium text-[#A7ADB8]">
                {STRINGS.options.referenceVideoHeading}
              </p>
              {referenceStyle ? (
                <div className="flex items-center justify-between gap-2 rounded-xl border border-[#FFB454]/35 bg-[#FFB454]/10 p-3">
                  <div className="flex min-w-0 items-center gap-2.5">
                    <div className="flex shrink-0 -space-x-1">
                      <span
                        className="h-5 w-5 rounded-full border border-white/20"
                        style={{ backgroundColor: referenceStyle.colors.bgPrimary }}
                      />
                      <span
                        className="h-5 w-5 rounded-full border border-white/20"
                        style={{ backgroundColor: referenceStyle.colors.accent }}
                      />
                    </div>
                    <span className="truncate text-xs font-medium text-[#F2EFE9]">
                      {referenceStyle.name}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenReferenceStyle();
                      }}
                      className="min-h-[44px] rounded-lg border border-white/[0.1] bg-[#181D26] px-3 text-xs font-medium text-[#F2EFE9]"
                    >
                      {STRINGS.options.referenceStyleEditCta}
                    </button>
                    <button
                      type="button"
                      onClick={() => void onRemoveReferenceStyle()}
                      aria-label={STRINGS.options.referenceStyleRemoveCta}
                      title={STRINGS.options.referenceStyleRemoveCta}
                      className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-white/[0.1] bg-[#181D26] text-[#A7ADB8] hover:text-[#F2616F]"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenReferenceStyle();
                  }}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.15] bg-[#11151B] px-3 text-xs font-medium text-[#F2EFE9] hover:border-[#FFB454]/50"
                >
                  <Palette className="h-4 w-4 text-[#FFB454]" aria-hidden="true" />
                  <span>{STRINGS.options.referenceVideoPlaceholder}</span>
                </button>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </BottomSheetModal>
  );
}
