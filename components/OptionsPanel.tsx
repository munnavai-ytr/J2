'use client';

import {
  Captions,
  Film,
  Mic,
  Palette,
  RectangleHorizontal,
  RectangleVertical,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import { STRINGS } from '@/lib/strings';
import type {
  AspectRatio,
  ProjectOptions,
  ReferenceStyleProfile,
  Resolution,
  VideoLength,
  VideoStyle,
} from '@/lib/types';

interface OptionsPanelProps {
  options: ProjectOptions;
  onChange: (nextOptions: ProjectOptions) => void;
  supports1080p?: boolean | null;
  referenceStyle?: ReferenceStyleProfile;
  onOpenReferenceStyle?: () => void;
  onRemoveReferenceStyle?: () => void;
}

const ASPECT_RATIOS: readonly {
  value: AspectRatio;
  label: string;
  Icon: typeof RectangleVertical;
}[] = [
  { value: '9:16', label: '9:16', Icon: RectangleVertical },
  { value: '16:9', label: '16:9', Icon: RectangleHorizontal },
  { value: '1:1', label: '1:1', Icon: Square },
];

const RESOLUTIONS: readonly Resolution[] = ['720p', '1080p'];
const LENGTHS: readonly { value: VideoLength; label: string }[] = [
  { value: '15s', label: '15s' },
  { value: '30s', label: '30s' },
  { value: '60s', label: '60s' },
  { value: '180s', label: STRINGS.options.lengthThreeMin },
];
const STYLES: readonly VideoStyle[] = [
  'Minimal',
  'Bold',
  'Cinematic',
  'Explainer',
];

export default function OptionsPanel({
  options,
  onChange,
  supports1080p = null,
  referenceStyle,
  onOpenReferenceStyle,
  onRemoveReferenceStyle,
}: OptionsPanelProps) {
  const toggleField = (
    field: 'voice' | 'soundEffects' | 'subtitles' | 'smartText'
  ) => {
    onChange({
      ...options,
      [field]: !options[field],
    });
  };

  const toggleItems = [
    {
      key: 'voice' as const,
      label: STRINGS.options.voice,
      desc: STRINGS.options.voiceDesc,
      Icon: Mic,
      checked: options.voice,
    },
    {
      key: 'soundEffects' as const,
      label: STRINGS.options.soundEffects,
      desc: STRINGS.options.soundEffectsDesc,
      Icon: Volume2,
      checked: options.soundEffects,
    },
    {
      key: 'subtitles' as const,
      label: STRINGS.options.subtitles,
      desc: STRINGS.options.subtitlesDesc,
      Icon: Captions,
      checked: options.subtitles,
    },
    {
      key: 'smartText' as const,
      label: STRINGS.options.smartText,
      desc: STRINGS.options.smartTextDesc,
      Icon: Sparkles,
      checked: options.smartText,
    },
  ];

  return (
    <div className="space-y-6">
      {/* Toggles */}
      <section aria-labelledby="options-toggles-heading">
        <h3
          id="options-toggles-heading"
          className="mb-3 text-xs font-semibold tracking-wide text-[#A1A7B8]"
        >
          {STRINGS.options.togglesHeading}
        </h3>
        <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#141721]">
          {toggleItems.map(({ key, label, desc, Icon, checked }) => (
            <button
              key={key}
              type="button"
              role="switch"
              aria-checked={checked}
              onClick={() => toggleField(key)}
              className="flex min-h-[56px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-150 first:rounded-t-2xl last:rounded-b-2xl hover:bg-white/[0.03] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#6D6AF6]"
            >
              <div className="flex min-w-0 items-center gap-3">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1B1F2C] text-[#A1A7B8]">
                  <Icon className="h-4 w-4" aria-hidden="true" />
                </span>
                <div className="min-w-0">
                  <div className="text-sm font-medium text-[#F3F4F8]">
                    {label}
                  </div>
                  <div className="truncate text-xs text-[#6F7689]">{desc}</div>
                </div>
              </div>

              <span
                aria-hidden="true"
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 ${
                  checked ? 'bg-[#6D6AF6]' : 'bg-[#262B3B]'
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform duration-200 ${
                    checked ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* Aspect Ratio */}
      <section aria-labelledby="options-aspect-heading">
        <h3
          id="options-aspect-heading"
          className="mb-3 text-xs font-semibold tracking-wide text-[#A1A7B8]"
        >
          {STRINGS.options.aspectRatioHeading}
        </h3>
        <div className="grid grid-cols-3 gap-2">
          {ASPECT_RATIOS.map(({ value, label, Icon }) => {
            const active = options.aspectRatio === value;
            return (
              <button
                key={value}
                type="button"
                onClick={() => onChange({ ...options, aspectRatio: value })}
                aria-pressed={active}
                className={`flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-3 text-sm font-medium tabular-nums transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap ${
                  active
                    ? 'border-[#6D6AF6]/70 bg-[#6D6AF6]/16 text-white'
                    : 'border-white/[0.08] bg-[#141721] text-[#A1A7B8] hover:bg-[#1B1F2C] hover:text-[#F3F4F8]'
                }`}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Resolution */}
      <section aria-labelledby="options-resolution-heading">
        <h3
          id="options-resolution-heading"
          className="mb-3 text-xs font-semibold tracking-wide text-[#A1A7B8]"
        >
          {STRINGS.options.resolutionHeading}
        </h3>
        <div className="grid grid-cols-2 gap-2">
          {RESOLUTIONS.map((res) => {
            const disabled1080 = res === '1080p' && supports1080p === false;
            const active = options.resolution === res && !disabled1080;
            return (
              <button
                key={res}
                type="button"
                disabled={disabled1080}
                aria-disabled={disabled1080}
                onClick={() => onChange({ ...options, resolution: res })}
                aria-pressed={active}
                className={`flex min-h-[44px] flex-col items-center justify-center rounded-xl border px-3 text-sm font-medium tabular-nums transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap ${
                  disabled1080
                    ? 'cursor-not-allowed border-white/[0.05] bg-[#12151E] text-[#6F7689] opacity-70'
                    : active
                      ? 'border-[#6D6AF6]/70 bg-[#6D6AF6]/16 text-white'
                      : 'border-white/[0.08] bg-[#141721] text-[#A1A7B8] hover:bg-[#1B1F2C] hover:text-[#F3F4F8]'
                }`}
              >
                <span>{res}</span>
                {disabled1080 ? (
                  <span className="text-[10px] font-normal text-[#6F7689]">
                    {STRINGS.options.comingSoon}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>
      </section>

      {/* Length (15s, 30s, 60s, 3 min) */}
      <section aria-labelledby="options-length-heading">
        <h3
          id="options-length-heading"
          className="mb-3 text-xs font-semibold tracking-wide text-[#A1A7B8]"
        >
          {STRINGS.options.lengthHeading}
        </h3>
        <div className="grid grid-cols-4 gap-2">
          {LENGTHS.map(({ value, label }) => {
            const active = options.length === value;
            return (
              <button
                key={value}
                type="button"
                onClick={() => onChange({ ...options, length: value })}
                aria-pressed={active}
                className={`flex min-h-[44px] items-center justify-center rounded-xl border px-2 text-xs font-medium tabular-nums transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap sm:text-sm ${
                  active
                    ? 'border-[#6D6AF6]/70 bg-[#6D6AF6]/16 text-white'
                    : 'border-white/[0.08] bg-[#141721] text-[#A1A7B8] hover:bg-[#1B1F2C] hover:text-[#F3F4F8]'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Video Style */}
      <section aria-labelledby="options-style-heading">
        <h3
          id="options-style-heading"
          className="mb-3 text-xs font-semibold tracking-wide text-[#A1A7B8]"
        >
          {STRINGS.options.styleHeading}
        </h3>
        <div className="grid grid-cols-2 gap-2">
          {STYLES.map((style) => {
            const active = options.style === style;
            return (
              <button
                key={style}
                type="button"
                onClick={() => onChange({ ...options, style })}
                aria-pressed={active}
                className={`flex min-h-[56px] flex-col items-start justify-center rounded-xl border px-3.5 py-2 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] ${
                  active
                    ? 'border-[#6D6AF6]/70 bg-[#6D6AF6]/16 text-white'
                    : 'border-white/[0.08] bg-[#141721] text-[#E2E5EE] hover:bg-[#1B1F2C]'
                }`}
              >
                <span className="text-sm font-medium">{style}</span>
                <span className="mt-0.5 text-[11px] text-[#A1A7B8]">
                  {STRINGS.options.styles[style]}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Reference Style (Active in Phase 5) */}
      <section aria-labelledby="options-reference-heading">
        <h3
          id="options-reference-heading"
          className="mb-3 text-xs font-semibold tracking-wide text-[#A1A7B8]"
        >
          {STRINGS.options.referenceVideoHeading}
        </h3>

        {referenceStyle ? (
          <div className="space-y-2.5 rounded-2xl border border-[#6D6AF6]/45 bg-[#141724] p-3.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2.5">
                <Palette
                  className="h-4 w-4 shrink-0 text-[#8A87FA]"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-[#F3F4F8]">
                    {referenceStyle.name}
                  </p>
                  <p className="text-[11px] text-[#A1A7B8]">
                    {STRINGS.options.referenceStyleActiveLabel} ·{' '}
                    {referenceStyle.mappedStyle}
                  </p>
                </div>
              </div>

              <span className="flex shrink-0 -space-x-1">
                {[
                  referenceStyle.colors.bgPrimary,
                  referenceStyle.colors.accent,
                  referenceStyle.colors.highlightColor,
                ].map((c, idx) => (
                  <span
                    key={idx}
                    className="h-4 w-4 rounded-full border border-white/25"
                    style={{ backgroundColor: c }}
                  />
                ))}
              </span>
            </div>

            <div className="flex items-center gap-2">
              {onOpenReferenceStyle ? (
                <button
                  type="button"
                  onClick={onOpenReferenceStyle}
                  className="min-h-[40px] flex-1 rounded-xl border border-white/[0.1] bg-[#1B1F2C] px-3 text-xs font-medium text-[#E2E5EE] hover:bg-[#23283A]"
                >
                  {STRINGS.options.referenceStyleEditCta}
                </button>
              ) : null}
              {onRemoveReferenceStyle ? (
                <button
                  type="button"
                  onClick={onRemoveReferenceStyle}
                  aria-label={STRINGS.options.referenceStyleRemoveCta}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-xl border border-white/[0.1] bg-[#1B1F2C] px-3 text-xs font-medium text-red-300 hover:bg-red-500/15"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{STRINGS.options.referenceStyleRemoveCta}</span>
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={onOpenReferenceStyle}
            className="flex min-h-[54px] w-full items-center justify-between gap-3 rounded-2xl border border-dashed border-[#6D6AF6]/40 bg-[#141721] px-4 py-3 text-left text-[#E2E5EE] transition-colors hover:border-[#6D6AF6] hover:bg-[#191D2C] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6]"
          >
            <span className="flex min-w-0 items-center gap-3">
              <Upload
                className="h-4 w-4 shrink-0 text-[#8A87FA]"
                aria-hidden="true"
              />
              <span className="min-w-0">
                <span className="block truncate text-sm font-medium">
                  {STRINGS.options.referenceVideoPlaceholder}
                </span>
                <span className="block truncate text-[11px] text-[#6F7689]">
                  {STRINGS.options.referenceVideoLimitsHint}
                </span>
              </span>
            </span>
          </button>
        )}
      </section>

      {/* Engine */}
      <section aria-labelledby="options-engine-heading">
        <h3
          id="options-engine-heading"
          className="mb-3 text-xs font-semibold tracking-wide text-[#A1A7B8]"
        >
          {STRINGS.options.engineHeading}
        </h3>
        <div className="grid grid-cols-3 gap-2">
          <button
            type="button"
            aria-pressed={options.engine === 'Canvas'}
            onClick={() => onChange({ ...options, engine: 'Canvas' })}
            className="flex min-h-[48px] flex-col items-center justify-center rounded-xl border border-[#6D6AF6]/70 bg-[#6D6AF6]/16 px-2 text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6]"
          >
            <span className="flex items-center gap-1.5 text-sm font-medium whitespace-nowrap">
              <Film className="h-3.5 w-3.5" aria-hidden="true" />
              {STRINGS.options.engineCanvas}
            </span>
          </button>

          {[STRINGS.options.engineRemotion, STRINGS.options.engineHyperFrames].map(
            (disabledEngine) => (
              <button
                key={disabledEngine}
                type="button"
                disabled
                aria-disabled="true"
                className="flex min-h-[48px] cursor-not-allowed flex-col items-center justify-center rounded-xl border border-white/[0.05] bg-[#12151E] px-2 py-1 text-[#6F7689] opacity-75"
              >
                <span className="truncate text-xs font-medium leading-tight">
                  {disabledEngine}
                </span>
                <span className="text-[10px] leading-tight text-[#6F7689]">
                  {STRINGS.options.comingSoon}
                </span>
              </button>
            )
          )}
        </div>
      </section>
    </div>
  );
}
