import type {
  AspectRatio,
  ReferenceStyleProfile,
  SceneBackground,
  SceneBarDatum,
  ScenePlan,
  ScenePlanItem,
  ScenePlanValidationResult,
  SceneTemplate,
  SceneTexts,
  SceneTransition,
  VideoLength,
  VideoStyle,
} from './types';

export const SCENE_PLAN_FPS = 30 as const;

const VALID_ASPECTS = new Set<AspectRatio>(['9:16', '16:9', '1:1']);
const VALID_STYLES = new Set<VideoStyle>([
  'Minimal',
  'Bold',
  'Cinematic',
  'Explainer',
]);
const VALID_TEMPLATES = new Set<SceneTemplate>([
  'kinetic_title',
  'bullet_list',
  'big_number',
  'quote',
  'bar_chart',
  'outro',
]);
const VALID_TRANSITIONS = new Set<SceneTransition>([
  'fade',
  'slide',
  'zoom',
  'wipe',
]);

const HEX_OR_RGB_COLOR_REGEX =
  /^(#[0-9a-fA-F]{3,8}|rgba?\(\s*\d+\s*,\s*\d+\s*,\s*\d+(?:\s*,\s*(?:0|1|0?\.\d+))?\s*\))$/;

function isSafeColor(value: unknown): value is string {
  return typeof value === 'string' && HEX_OR_RGB_COLOR_REGEX.test(value.trim());
}

export function createDefaultSamplePlan(
  aspect: AspectRatio = '9:16',
  style: VideoStyle = 'Minimal'
): ScenePlan {
  // 15-second Bengali sample plan showcasing all 6 templates:
  // 2.5 + 3.0 + 2.5 + 2.5 + 2.5 + 2.0 = 15.0s
  const scenes: ScenePlanItem[] = [
    {
      id: 'sample-1-title',
      duration: 2.5,
      template: 'kinetic_title',
      background: {
        kind: 'radial',
        primary: '#0F1322',
        secondary: '#181E38',
        accent: '#6D6AF6',
      },
      texts: {
        headline: 'শব্দ যখন দৃশ্যে রূপ নেয়',
        subtitle: 'সহজ বাংলা স্ক্রিপ্ট থেকেই তৈরি হোক মোশন গ্রাফিক্স',
      },
      narration: 'আপনার সহজ বাংলা স্ক্রিপ্ট থেকেই তৈরি হোক আকর্ষণীয় মোশন গ্রাফিক্স ভিডিও।',
      highlightWords: ['দৃশ্যে', 'মোশন'],
      transition: 'fade',
    },
    {
      id: 'sample-2-bullets',
      duration: 3.0,
      template: 'bullet_list',
      background: {
        kind: 'gradient',
        primary: '#111625',
        secondary: '#1A2033',
        accent: '#7C79FF',
      },
      texts: {
        headline: 'তিনটি সহজ ধাপে সাজান',
        items: [
          'আপনার মূল বার্তা স্পষ্টভাবে লিখুন',
          'অনুপাত ও ভিজ্যুয়াল স্টাইল বেছে নিন',
          'ব্রাউজারেই প্রিভিউ ও রপ্তানি করুন',
        ],
      },
      narration: 'তিনটি সহজ ধাপে আপনার মূল বার্তা লিখুন, স্টাইল বেছে নিন আর ব্রাউজারেই প্রিভিউ দেখুন।',
      highlightWords: ['স্পষ্টভাবে', 'রপ্তানি'],
      transition: 'slide',
    },
    {
      id: 'sample-3-number',
      duration: 2.5,
      template: 'big_number',
      background: {
        kind: 'radial',
        primary: '#0E121D',
        secondary: '#1D1B38',
        accent: '#8A87FA',
      },
      texts: {
        headline: 'প্রতি সেকেন্ডে ৩০ ফ্রেম মসৃণ গতি',
        subtitle: 'ডিটারমিনিস্টিক ক্যানভাস রেন্ডারিং',
        metricValue: 30,
        metricPrefix: '',
        metricSuffix: ' FPS',
      },
      narration: 'প্রতি সেকেন্ডে ত্রিশ ফ্রেম গতির মসৃণ অ্যানিমেশন তৈরি হয় সরাসরি ক্যানভাসে।',
      highlightWords: ['৩০', 'মসৃণ'],
      transition: 'zoom',
    },
    {
      id: 'sample-4-quote',
      duration: 2.5,
      template: 'quote',
      background: {
        kind: 'gradient',
        primary: '#121520',
        secondary: '#1B1D2B',
        accent: '#A78BFA',
      },
      texts: {
        headline: 'ভালো গল্প সবসময় সহজ ও স্পষ্ট ভাষায় মানুষের মনে জায়গা করে নেয়।',
        quoteAuthor: 'নমুনা বার্তা · JEXRA স্টুডিও',
      },
      narration: 'ভালো গল্প সবসময় সহজ ও স্পষ্ট ভাষায় মানুষের মনে জায়গা করে নেয়।',
      highlightWords: ['সহজ', 'স্পষ্ট'],
      transition: 'wipe',
    },
    {
      id: 'sample-5-chart',
      duration: 2.5,
      template: 'bar_chart',
      background: {
        kind: 'gradient',
        primary: '#101521',
        secondary: '#172133',
        accent: '#6366F1',
      },
      texts: {
        headline: 'দর্শকের মনোযোগ ধরে রাখার হার',
        bars: [
          { label: 'সাধারণ লেখা', value: 38 },
          { label: 'স্থির ছবি', value: 62 },
          { label: 'মোশন গ্রাফিক্স', value: 92 },
        ],
      },
      narration: 'সাধারণ লেখার তুলনায় মোশন গ্রাফিক্স দর্শকের মনোযোগ অনেক বেশি ধরে রাখে।',
      highlightWords: ['মনোযোগ'],
      transition: 'slide',
    },
    {
      id: 'sample-6-outro',
      duration: 2.0,
      template: 'outro',
      background: {
        kind: 'radial',
        primary: '#0C0E16',
        secondary: '#1E1B4B',
        accent: '#6D6AF6',
      },
      texts: {
        headline: 'JEXRA স্টুডিও',
        subtitle: 'এটি একটি ১৫ সেকেন্ডের নমুনা প্রিভিউ',
      },
      narration: 'এটি ছিল পনেরো সেকেন্ডের একটি নমুনা প্রিভিউ, তৈরি হয়েছে JEXRA স্টুডিওতে।',
      highlightWords: ['JEXRA'],
      transition: 'fade',
    },
  ];

  return {
    version: 1,
    aspect,
    fps: SCENE_PLAN_FPS,
    style,
    scenes,
  };
}

function sanitizeBackground(raw: unknown, warnings: string[], index: number): SceneBackground {
  const fallback: SceneBackground = {
    kind: 'gradient',
    primary: '#111522',
    secondary: '#1B2034',
    accent: '#6D6AF6',
  };

  if (!raw || typeof raw !== 'object') {
    warnings.push(`দৃশ্য ${index + 1}: ব্যাকগ্রাউন্ড তথ্য সঠিক না হওয়ায় ডিফল্ট ব্যবহার করা হয়েছে।`);
    return fallback;
  }

  const candidate = raw as Record<string, unknown>;
  const kind =
    candidate.kind === 'solid' ||
    candidate.kind === 'gradient' ||
    candidate.kind === 'radial'
      ? candidate.kind
      : 'gradient';

  const primary = isSafeColor(candidate.primary)
    ? candidate.primary.trim()
    : fallback.primary;
  const secondary = isSafeColor(candidate.secondary)
    ? candidate.secondary.trim()
    : fallback.secondary;
  const accent = isSafeColor(candidate.accent)
    ? candidate.accent.trim()
    : fallback.accent;

  if (
    !isSafeColor(candidate.primary) ||
    !isSafeColor(candidate.secondary)
  ) {
    warnings.push(`দৃশ্য ${index + 1}: অবৈধ রঙের মান নিরাপদ ডিফল্টে পরিবর্তন করা হয়েছে।`);
  }

  return { kind, primary, secondary, accent };
}

function sanitizeBars(rawBars: unknown): SceneBarDatum[] {
  if (!Array.isArray(rawBars)) {
    return [
      { label: 'ধাপ ১', value: 45 },
      { label: 'ধাপ ২', value: 75 },
      { label: 'ধাপ ৩', value: 90 },
    ];
  }

  const parsed = rawBars
    .slice(0, 5)
    .map((entry, idx) => {
      if (!entry || typeof entry !== 'object') {
        return { label: `আইটেম ${idx + 1}`, value: 50 };
      }
      const item = entry as Record<string, unknown>;
      const label =
        typeof item.label === 'string' && item.label.trim().length > 0
          ? item.label.trim().slice(0, 40)
          : `আইটেম ${idx + 1}`;
      const rawVal = Number(item.value);
      const value = Number.isFinite(rawVal)
        ? Math.min(100, Math.max(1, Math.round(rawVal)))
        : 50;
      return { label, value };
    });

  return parsed.length > 0
    ? parsed
    : [
        { label: 'ধাপ ১', value: 45 },
        { label: 'ধাপ ২', value: 75 },
      ];
}

function sanitizeTexts(
  raw: unknown,
  template: SceneTemplate,
  warnings: string[],
  index: number
): SceneTexts {
  const defaultHeadline = 'নমুনা দৃশ্য শিরোনাম';
  if (!raw || typeof raw !== 'object') {
    warnings.push(`দৃশ্য ${index + 1}: টেক্সট তথ্য অনুপস্থিত থাকায় ডিফল্ট বসানো হয়েছে।`);
    return { headline: defaultHeadline };
  }

  const candidate = raw as Record<string, unknown>;
  const headline =
    typeof candidate.headline === 'string' && candidate.headline.trim().length > 0
      ? candidate.headline.trim().slice(0, 180)
      : defaultHeadline;

  if (headline === defaultHeadline && typeof candidate.headline !== 'string') {
    warnings.push(`দৃশ্য ${index + 1}: শিরোনাম খালি থাকায় ডিফল্ট শিরোনাম ব্যবহৃত হয়েছে।`);
  }

  const subtitle =
    typeof candidate.subtitle === 'string' && candidate.subtitle.trim().length > 0
      ? candidate.subtitle.trim().slice(0, 200)
      : undefined;

  const items = Array.isArray(candidate.items)
    ? candidate.items
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .map((x) => x.trim().slice(0, 100))
        .slice(0, 5)
    : undefined;

  const rawMetric = Number(candidate.metricValue);
  const metricValue =
    template === 'big_number'
      ? Number.isFinite(rawMetric)
        ? Math.max(-999999, Math.min(9999999, rawMetric))
        : 100
      : Number.isFinite(rawMetric)
        ? rawMetric
        : undefined;

  const metricPrefix =
    typeof candidate.metricPrefix === 'string'
      ? candidate.metricPrefix.slice(0, 12)
      : undefined;

  const metricSuffix =
    typeof candidate.metricSuffix === 'string'
      ? candidate.metricSuffix.slice(0, 16)
      : undefined;

  const quoteAuthor =
    typeof candidate.quoteAuthor === 'string' && candidate.quoteAuthor.trim().length > 0
      ? candidate.quoteAuthor.trim().slice(0, 80)
      : undefined;

  const bars =
    template === 'bar_chart' || Array.isArray(candidate.bars)
      ? sanitizeBars(candidate.bars)
      : undefined;

  return {
    headline,
    subtitle,
    items:
      template === 'bullet_list' && (!items || items.length === 0)
        ? ['প্রথম পয়েন্ট', 'দ্বিতীয় পয়েন্ট']
        : items,
    metricValue,
    metricPrefix,
    metricSuffix,
    quoteAuthor,
    bars,
  };
}

export function validateScenePlan(input: unknown): ScenePlanValidationResult {
  const warnings: string[] = [];
  const fallbackPlan = createDefaultSamplePlan();

  if (!input || typeof input !== 'object') {
    return {
      plan: fallbackPlan,
      warnings: ['দৃশ্য পরিকল্পনার কাঠামো সঠিক নয়; নিরাপদ নমুনা পরিকল্পনা লোড করা হয়েছে।'],
    };
  }

  const raw = input as Record<string, unknown>;

  if (raw.version !== 1) {
    warnings.push('অজানা স্কিমা সংস্করণ; সংস্করণ ১ হিসেবে পড়া হয়েছে।');
  }

  let aspect: AspectRatio = '9:16';
  if (typeof raw.aspect === 'string' && VALID_ASPECTS.has(raw.aspect as AspectRatio)) {
    aspect = raw.aspect as AspectRatio;
  } else {
    warnings.push('অজানা অনুপাত (aspect); ডিফল্ট 9:16 ব্যবহার করা হয়েছে।');
  }

  if (raw.fps !== SCENE_PLAN_FPS) {
    warnings.push('ফ্রেম রেট (fps) ৩০ এ নির্ধারণ করা হয়েছে।');
  }

  let style: VideoStyle = 'Minimal';
  if (typeof raw.style === 'string' && VALID_STYLES.has(raw.style as VideoStyle)) {
    style = raw.style as VideoStyle;
  } else {
    warnings.push('অজানা ভিডিও স্টাইল; ডিফল্ট Minimal ব্যবহার করা হয়েছে।');
  }

  if (!Array.isArray(raw.scenes) || raw.scenes.length === 0) {
    warnings.push('কোনো বৈধ দৃশ্য না থাকায় নমুনা দৃশ্য তালিকা ব্যবহার করা হয়েছে।');
    return {
      plan: createDefaultSamplePlan(aspect, style),
      warnings,
    };
  }

  const sanitizedScenes: ScenePlanItem[] = raw.scenes.map((sceneRaw, idx) => {
    const obj =
      sceneRaw && typeof sceneRaw === 'object'
        ? (sceneRaw as Record<string, unknown>)
        : {};

    const id =
      typeof obj.id === 'string' && obj.id.trim().length > 0
        ? obj.id.trim()
        : `scene-${idx + 1}`;

    let duration = Number(obj.duration);
    if (!Number.isFinite(duration) || duration < 0.5 || duration > 30) {
      warnings.push(`দৃশ্য ${idx + 1}: সময়কাল ০.৫ থেকে ৩০ সেকেন্ডের মধ্যে সীমাবদ্ধ করা হয়েছে।`);
      duration = Number.isFinite(duration)
        ? Math.min(30, Math.max(0.5, duration))
        : 2.5;
    }
    duration = Math.round(duration * 10) / 10;

    let template: SceneTemplate = 'kinetic_title';
    if (
      typeof obj.template === 'string' &&
      VALID_TEMPLATES.has(obj.template as SceneTemplate)
    ) {
      template = obj.template as SceneTemplate;
    } else {
      warnings.push(`দৃশ্য ${idx + 1}: অজানা টেমপ্লেট থাকায় kinetic_title ব্যবহার হয়েছে।`);
    }

    let transition: SceneTransition = 'fade';
    if (
      typeof obj.transition === 'string' &&
      VALID_TRANSITIONS.has(obj.transition as SceneTransition)
    ) {
      transition = obj.transition as SceneTransition;
    } else {
      warnings.push(`দৃশ্য ${idx + 1}: অজানা ট্রানজিশন থাকায় fade ব্যবহার হয়েছে।`);
    }

    const background = sanitizeBackground(obj.background, warnings, idx);
    const texts = sanitizeTexts(obj.texts, template, warnings, idx);

    const highlightWords = Array.isArray(obj.highlightWords)
      ? obj.highlightWords
          .filter((w): w is string => typeof w === 'string' && w.trim().length > 0)
          .map((w) => w.trim())
          .slice(0, 12)
      : undefined;

    const narration =
      typeof obj.narration === 'string' && obj.narration.trim().length > 0
        ? obj.narration.trim().slice(0, 420)
        : undefined;

    return {
      id,
      duration,
      template,
      background,
      texts,
      narration,
      highlightWords,
      transition,
    };
  });

  const rawStyleProfile = raw.styleProfile as ReferenceStyleProfile | undefined;
  const styleProfile =
    rawStyleProfile &&
    typeof rawStyleProfile === 'object' &&
    typeof rawStyleProfile.id === 'string' &&
    rawStyleProfile.colors &&
    isSafeColor(rawStyleProfile.colors.bgPrimary) &&
    isSafeColor(rawStyleProfile.colors.bgSecondary) &&
    isSafeColor(rawStyleProfile.colors.accent)
      ? rawStyleProfile
      : undefined;

  return {
    plan: {
      version: 1,
      aspect,
      fps: SCENE_PLAN_FPS,
      style,
      scenes: sanitizedScenes,
      ...(styleProfile ? { styleProfile } : {}),
    },
    warnings,
  };
}

export interface SceneTimeRange {
  scene: ScenePlanItem;
  index: number;
  startTime: number;
  endTime: number;
}

export function getSceneTimeRanges(plan: ScenePlan): SceneTimeRange[] {
  const ranges: SceneTimeRange[] = [];
  let cursor = 0;
  plan.scenes.forEach((scene, index) => {
    const startTime = cursor;
    const endTime = cursor + scene.duration;
    ranges.push({ scene, index, startTime, endTime });
    cursor = endTime;
  });
  return ranges;
}

export function getTotalDuration(plan: ScenePlan): number {
  return plan.scenes.reduce((sum, scene) => sum + scene.duration, 0);
}

export function getExportDimensions(
  aspect: AspectRatio,
  resolution: '720p' | '1080p'
): { width: number; height: number } {
  const base = resolution === '1080p' ? 1080 : 720;
  if (aspect === '9:16') {
    return {
      width: base,
      height: resolution === '1080p' ? 1920 : 1280,
    };
  }
  if (aspect === '16:9') {
    return {
      width: resolution === '1080p' ? 1920 : 1280,
      height: base,
    };
  }
  return {
    width: base,
    height: base,
  };
}

export function parseVideoLengthSeconds(length: VideoLength): number {
  if (length === '15s') return 15;
  if (length === '60s') return 60;
  if (length === '180s') return 180;
  return 30;
}

export function assessScriptLengthFit(
  script: string,
  targetLength: VideoLength
): {
  status: 'ok' | 'too_short' | 'too_long';
  wordCount: number;
  targetSeconds: number;
  recommendedLength: VideoLength;
  message: string;
} {
  const trimmed = script.trim();
  const wordCount = trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0;
  const targetSeconds = parseVideoLengthSeconds(targetLength);

  if (targetLength === '15s') {
    if (wordCount < 5) {
      return {
        status: 'too_short',
        wordCount,
        targetSeconds,
        recommendedLength: '15s',
        message: `${wordCount} শব্দের স্ক্রিপ্টটি ১৫ সেকেন্ডের জন্য অনেক ছোট। আরও কয়েকটি তথ্য যোগ করলে দৃশ্যগুলো সুন্দরভাবে সাজানো যাবে।`,
      };
    }
    if (wordCount > 48) {
      const recommendedLength: VideoLength =
        wordCount <= 100 ? '30s' : wordCount <= 210 ? '60s' : '180s';
      return {
        status: 'too_long',
        wordCount,
        targetSeconds,
        recommendedLength,
        message: `${wordCount} শব্দের স্ক্রিপ্টটি ১৫ সেকেন্ডে স্বাচ্ছন্দ্যে পড়ার জন্য বেশ বড়। ${recommendedLength === '180s' ? '3 min' : recommendedLength} বেছে নিতে পারেন, অথবা মূল ভাব সংক্ষেপ করে ১৫ সেকেন্ডে তৈরি করতে পারেন।`,
      };
    }
  } else if (targetLength === '30s') {
    if (wordCount < 12) {
      return {
        status: 'too_short',
        wordCount,
        targetSeconds,
        recommendedLength: '15s',
        message: `${wordCount} শব্দের স্ক্রিপ্টটি ৩০ সেকেন্ডের জন্য কিছুটা ছোট। ১৫ সেকেন্ডে দৃশ্যগুলো আরও গতিশীল লাগবে।`,
      };
    }
    if (wordCount > 100) {
      const recommendedLength: VideoLength = wordCount <= 210 ? '60s' : '180s';
      return {
        status: 'too_long',
        wordCount,
        targetSeconds,
        recommendedLength,
        message: `${wordCount} শব্দের স্ক্রিপ্টটি ৩০ সেকেন্ডে পড়তে তাড়াহুড়ো হতে পারে। ${recommendedLength === '180s' ? '3 min' : '৬০ সেকেন্ড'} নিলে প্রতিটি পয়েন্ট পড়ার সুযোগ থাকবে।`,
      };
    }
  } else if (targetLength === '60s') {
    if (wordCount < 26) {
      const recommendedLength: VideoLength = wordCount < 14 ? '15s' : '30s';
      return {
        status: 'too_short',
        wordCount,
        targetSeconds,
        recommendedLength,
        message: `${wordCount} শব্দের স্ক্রিপ্টটি ৬০ সেকেন্ডের ভিডিওর জন্য অনেক ছোট। ${recommendedLength} নিলে দর্শকের মনোযোগ ধরে রাখা সহজ হবে।`,
      };
    }
    if (wordCount > 210) {
      return {
        status: 'too_long',
        wordCount,
        targetSeconds,
        recommendedLength: '180s',
        message: `${wordCount} শব্দের স্ক্রিপ্টটি ৬০ সেকেন্ডের জন্য খুব দীর্ঘ। 3 min বেছে নিলে পুরো স্ক্রিপ্টটি স্বাচ্ছন্দ্যে সাজানো যাবে, অথবা ৬০ সেকেন্ডের সারসংক্ষেপ বানাতে পারেন।`,
      };
    }
  } else {
    // 180s (3 min)
    if (wordCount < 75) {
      const recommendedLength: VideoLength =
        wordCount < 16 ? '15s' : wordCount < 45 ? '30s' : '60s';
      return {
        status: 'too_short',
        wordCount,
        targetSeconds,
        recommendedLength,
        message: `${wordCount} শব্দের স্ক্রিপ্টটি ৩ মিনিটের ভিডিওর জন্য অনেক ছোট। ${recommendedLength} বেছে নিলে দৃশ্যগুলো আরও প্রাণবন্ত লাগবে।`,
      };
    }
    if (wordCount > 620) {
      return {
        status: 'too_long',
        wordCount,
        targetSeconds,
        recommendedLength: '180s',
        message: `${wordCount} শব্দের স্ক্রিপ্টটি ৩ মিনিটের জন্য বেশ বড়। চাইলে স্ক্রিপ্ট একটু সংক্ষেপ করতে পারেন, অথবা ৩ মিনিটের সারসংক্ষেপ বানাতে পারেন।`,
      };
    }
  }

  return {
    status: 'ok',
    wordCount,
    targetSeconds,
    recommendedLength: targetLength,
    message: '',
  };
}

export function scriptContainsNumbers(script: string): boolean {
  return /[0-9০-৯]/.test(script);
}

const CODE_OR_MARKUP_REGEX =
  /(<\s*script|<\/\s*script|javascript:|=>\s*\{|\bfunction\s*\(|\beval\s*\(|\bimport\s+[\w*{])/i;

function hasCodeOrMarkupInTexts(texts: Record<string, unknown>): boolean {
  const inspect = (val: unknown): boolean => {
    if (typeof val === 'string') return CODE_OR_MARKUP_REGEX.test(val);
    if (Array.isArray(val)) return val.some(inspect);
    if (val && typeof val === 'object') {
      return Object.values(val as Record<string, unknown>).some(inspect);
    }
    return false;
  };
  return inspect(texts);
}

function collectSceneTextTokens(texts: SceneTexts): string {
  const parts = [
    texts.headline,
    texts.subtitle ?? '',
    texts.quoteAuthor ?? '',
    ...(texts.items ?? []),
    ...(texts.bars?.map((b) => b.label) ?? []),
  ];
  return parts.join(' ').toLowerCase();
}

function filterGroundedHighlights(
  rawWords: unknown,
  texts: SceneTexts,
  smartText: boolean
): string[] | undefined {
  if (!smartText || !Array.isArray(rawWords)) {
    return undefined;
  }
  const haystack = collectSceneTextTokens(texts);
  const cleaned = rawWords
    .filter((w): w is string => typeof w === 'string')
    .map((w) => w.replace(/[।,!?;:'"()[\]{}]/g, '').trim())
    .filter((w) => w.length > 0 && haystack.includes(w.toLowerCase()));

  const unique = Array.from(new Set(cleaned)).slice(0, 3);
  return unique.length > 0 ? unique : undefined;
}

function validateStrictSceneItem(
  raw: unknown,
  index: number,
  allowNumericVisuals: boolean,
  smartText: boolean
): { scene?: ScenePlanItem; errors: string[] } {
  const errors: string[] = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { errors: [`Scene ${index + 1} must be an object.`] };
  }

  const obj = raw as Record<string, unknown>;
  const template =
    typeof obj.template === 'string' &&
    VALID_TEMPLATES.has(obj.template as SceneTemplate)
      ? (obj.template as SceneTemplate)
      : null;

  if (!template) {
    errors.push(
      `Scene ${index + 1}: invalid template "${String(obj.template)}". Allowed: kinetic_title, bullet_list, big_number, quote, bar_chart, outro.`
    );
  }

  const transition =
    typeof obj.transition === 'string' &&
    VALID_TRANSITIONS.has(obj.transition as SceneTransition)
      ? (obj.transition as SceneTransition)
      : null;

  if (!transition) {
    errors.push(
      `Scene ${index + 1}: invalid transition "${String(obj.transition)}". Allowed: fade, slide, zoom, wipe.`
    );
  }

  const durationRaw = Number(obj.duration);
  if (!Number.isFinite(durationRaw) || durationRaw < 1.2 || durationRaw > 15) {
    errors.push(
      `Scene ${index + 1}: duration must be a number between 1.2 and 15 seconds.`
    );
  }

  if (!obj.background || typeof obj.background !== 'object' || Array.isArray(obj.background)) {
    errors.push(`Scene ${index + 1}: background object is required.`);
  } else {
    const bg = obj.background as Record<string, unknown>;
    if (
      bg.kind !== 'solid' &&
      bg.kind !== 'gradient' &&
      bg.kind !== 'radial'
    ) {
      errors.push(`Scene ${index + 1}: background.kind must be solid, gradient, or radial.`);
    }
    if (!isSafeColor(bg.primary) || !isSafeColor(bg.secondary)) {
      errors.push(`Scene ${index + 1}: background.primary and background.secondary must be valid hex colors.`);
    }
  }

  if (!obj.texts || typeof obj.texts !== 'object' || Array.isArray(obj.texts)) {
    errors.push(`Scene ${index + 1}: texts object is required.`);
  } else {
    const textsObj = obj.texts as Record<string, unknown>;
    if (hasCodeOrMarkupInTexts(textsObj)) {
      errors.push(`Scene ${index + 1}: texts must contain plain text only, never code or HTML.`);
    }
    const headline =
      typeof textsObj.headline === 'string' ? textsObj.headline.trim() : '';
    if (!headline) {
      errors.push(`Scene ${index + 1}: texts.headline must be a non-empty string.`);
    } else if (headline.length > 160) {
      errors.push(`Scene ${index + 1}: texts.headline is too long (${headline.length} chars, max 160).`);
    }

    if (template === 'bullet_list') {
      const items = Array.isArray(textsObj.items)
        ? textsObj.items.filter(
            (item): item is string => typeof item === 'string' && item.trim().length > 0
          )
        : [];
      if (items.length < 2) {
        errors.push(`Scene ${index + 1}: bullet_list requires at least 2 items in texts.items.`);
      }
    }

    if (template === 'big_number') {
      if (!allowNumericVisuals) {
        errors.push(
          `Scene ${index + 1}: script contains no numbers; do not use big_number, choose kinetic_title, bullet_list, or quote instead.`
        );
      } else if (!Number.isFinite(Number(textsObj.metricValue))) {
        errors.push(`Scene ${index + 1}: big_number requires a finite number in texts.metricValue.`);
      }
    }

    if (template === 'bar_chart') {
      if (!allowNumericVisuals) {
        errors.push(
          `Scene ${index + 1}: script contains no numbers; do not use bar_chart, choose kinetic_title or bullet_list instead.`
        );
      } else {
        const bars = Array.isArray(textsObj.bars) ? textsObj.bars : [];
        const validBars = bars.filter((entry) => {
          if (!entry || typeof entry !== 'object') return false;
          const b = entry as Record<string, unknown>;
          return (
            typeof b.label === 'string' &&
            b.label.trim().length > 0 &&
            Number.isFinite(Number(b.value)) &&
            Number(b.value) > 0
          );
        });
        if (validBars.length < 2) {
          errors.push(`Scene ${index + 1}: bar_chart requires at least 2 valid {label, value} entries in texts.bars.`);
        }
      }
    }
  }

  if (typeof obj.narration === 'string' && CODE_OR_MARKUP_REGEX.test(obj.narration)) {
    errors.push(`Scene ${index + 1}: narration must contain plain spoken text only.`);
  }

  if (errors.length > 0 || !template || !transition) {
    return { errors };
  }

  const dummyWarnings: string[] = [];
  const bg = sanitizeBackground(obj.background, dummyWarnings, index);
  const texts = sanitizeTexts(obj.texts, template, dummyWarnings, index);
  const narration =
    typeof obj.narration === 'string' && obj.narration.trim().length > 0
      ? obj.narration.trim().slice(0, 420)
      : undefined;
  const id =
    typeof obj.id === 'string' && obj.id.trim().length > 0
      ? obj.id.trim().slice(0, 60)
      : `gen-scene-${index + 1}-${Date.now()}`;

  return {
    errors: [],
    scene: {
      id,
      duration: Math.round(durationRaw * 10) / 10,
      template,
      background: bg,
      texts,
      narration,
      highlightWords: filterGroundedHighlights(
        obj.highlightWords,
        texts,
        smartText
      ),
      transition,
    },
  };
}

export function getEffectiveSceneNarration(scene: ScenePlanItem): string {
  const explicit = scene.narration?.trim();
  if (explicit) return explicit;
  const parts = [scene.texts.headline, scene.texts.subtitle]
    .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
    .map((v) => v.trim());
  return parts.join('। ');
}

export function validateGeneratedScenePlanResponse(
  raw: unknown,
  context: {
    aspect: AspectRatio;
    style: VideoStyle;
    targetLengthSeconds: number;
    smartText: boolean;
    sourceScript: string;
  }
):
  | { ok: true; plan: ScenePlan; warnings: string[] }
  | { ok: false; errors: string[] } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, errors: ['Root response must be a JSON object.'] };
  }

  const obj = raw as Record<string, unknown>;
  if (!Array.isArray(obj.scenes)) {
    return { ok: false, errors: ['"scenes" must be an array.'] };
  }

  if (obj.scenes.length < 2 || obj.scenes.length > 24) {
    return {
      ok: false,
      errors: [`"scenes" length must be between 2 and 24 (got ${obj.scenes.length}).`],
    };
  }

  const allowNumericVisuals = scriptContainsNumbers(context.sourceScript);
  const allErrors: string[] = [];
  const scenes: ScenePlanItem[] = [];

  obj.scenes.forEach((rawScene, index) => {
    const res = validateStrictSceneItem(
      rawScene,
      index,
      allowNumericVisuals,
      context.smartText
    );
    if (res.errors.length > 0) {
      allErrors.push(...res.errors);
    } else if (res.scene) {
      scenes.push(res.scene);
    }
  });

  if (allErrors.length > 0) {
    return { ok: false, errors: allErrors.slice(0, 10) };
  }

  const rawTotal = scenes.reduce((sum, s) => sum + s.duration, 0);
  const tolerance = Math.max(2.0, context.targetLengthSeconds * 0.12);
  if (Math.abs(rawTotal - context.targetLengthSeconds) > tolerance) {
    return {
      ok: false,
      errors: [
        `Total duration (${rawTotal.toFixed(1)}s) must be close to target length (${context.targetLengthSeconds}s). Adjust scene durations so they sum to ${context.targetLengthSeconds}s.`,
      ],
    };
  }

  // Normalize durations cleanly to hit targetLengthSeconds at 0.1s precision
  const scale = context.targetLengthSeconds / rawTotal;
  const normalized = scenes.map((s) => ({
    ...s,
    duration: Math.max(1.2, Math.round(s.duration * scale * 10) / 10),
  }));
  const currentSum = normalized.reduce((sum, s) => sum + s.duration, 0);
  const diff = Math.round((context.targetLengthSeconds - currentSum) * 10) / 10;
  if (normalized.length > 0 && Math.abs(diff) > 0) {
    const lastIdx = normalized.length - 1;
    const adjustedLast = Math.round((normalized[lastIdx].duration + diff) * 10) / 10;
    if (adjustedLast >= 1.2) {
      normalized[lastIdx] = {
        ...normalized[lastIdx],
        duration: adjustedLast,
      };
    }
  }

  const plan: ScenePlan = {
    version: 1,
    aspect: context.aspect,
    fps: SCENE_PLAN_FPS,
    style: context.style,
    scenes: normalized,
  };

  return { ok: true, plan, warnings: [] };
}

export function validateSingleGeneratedScene(
  raw: unknown,
  context: {
    smartText: boolean;
    targetDuration: number;
    sourceScript: string;
    sceneIndex: number;
  }
): { ok: true; scene: ScenePlanItem } | { ok: false; errors: string[] } {
  let candidate = raw;
  if (
    raw &&
    typeof raw === 'object' &&
    !Array.isArray(raw) &&
    'scene' in (raw as Record<string, unknown>)
  ) {
    candidate = (raw as Record<string, unknown>).scene;
  }

  const res = validateStrictSceneItem(
    candidate,
    context.sceneIndex,
    scriptContainsNumbers(context.sourceScript),
    context.smartText
  );

  if (res.errors.length > 0 || !res.scene) {
    return { ok: false, errors: res.errors };
  }

  return {
    ok: true,
    scene: {
      ...res.scene,
      duration: Math.round(Math.min(15, Math.max(1.2, context.targetDuration)) * 10) / 10,
    },
  };
}

export function adaptSceneTemplate(
  scene: ScenePlanItem,
  nextTemplate: SceneTemplate
): ScenePlanItem {
  if (scene.template === nextTemplate) {
    return scene;
  }

  const nextTexts: SceneTexts = { ...scene.texts };

  if (nextTemplate === 'bullet_list') {
    if (!nextTexts.items || nextTexts.items.length === 0) {
      const candidates = [
        nextTexts.subtitle,
        nextTexts.quoteAuthor,
        nextTexts.headline,
      ]
        .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
        .slice(0, 3);
      nextTexts.items =
        candidates.length >= 2
          ? candidates
          : [nextTexts.headline, nextTexts.subtitle || 'মূল বক্তব্য'];
    }
  } else if (nextTemplate === 'big_number') {
    if (!Number.isFinite(nextTexts.metricValue)) {
      const match = `${nextTexts.headline} ${nextTexts.subtitle ?? ''}`.match(
        /[0-9০-৯]+/
      );
      if (match) {
        const ascii = match[0].replace(/[০-৯]/g, (d) =>
          String('০১২৩৪৫৬৭৮৯'.indexOf(d))
        );
        nextTexts.metricValue = Number(ascii) || 1;
      } else {
        nextTexts.metricValue = 100;
      }
    }
  } else if (nextTemplate === 'bar_chart') {
    if (!nextTexts.bars || nextTexts.bars.length < 2) {
      nextTexts.bars = [
        { label: nextTexts.items?.[0] || 'ধাপ ১', value: 45 },
        { label: nextTexts.items?.[1] || 'ধাপ ২', value: 75 },
        { label: nextTexts.items?.[2] || 'ধাপ ৩', value: 92 },
      ];
    }
  } else if (nextTemplate === 'quote') {
    if (!nextTexts.quoteAuthor && nextTexts.subtitle) {
      nextTexts.quoteAuthor = nextTexts.subtitle.slice(0, 60);
    }
  }

  return {
    ...scene,
    template: nextTemplate,
    texts: nextTexts,
  };
}

const REMIX_PALETTES: ReadonlyArray<{
  primary: string;
  secondary: string;
  accent: string;
}> = [
  { primary: '#0F1322', secondary: '#1A2138', accent: '#6D6AF6' },
  { primary: '#101520', secondary: '#1E1A36', accent: '#A78BFA' },
  { primary: '#0D141F', secondary: '#162438', accent: '#60A5FA' },
  { primary: '#12121C', secondary: '#231B36', accent: '#EC4899' },
  { primary: '#0E151B', secondary: '#14262E', accent: '#34D399' },
];

const TRANSITION_ORDER: readonly SceneTransition[] = [
  'fade',
  'slide',
  'zoom',
  'wipe',
];

/**
 * One-Tap Remix: refreshes visual layout (templates, transitions, dark palette moods)
 * without altering narration, numbers, core text meaning, or durations.
 */
export function remixScenePlanLocally(
  plan: ScenePlan,
  remixStep = 1
): ScenePlan {
  const step = Math.max(1, Math.round(remixStep));
  const preferredTransitions =
    plan.styleProfile?.preferredTransitions?.length
      ? plan.styleProfile.preferredTransitions
      : TRANSITION_ORDER;

  const remixedScenes = plan.scenes.map((scene, idx) => {
    const palette = plan.styleProfile
      ? {
          primary:
            idx % 2 === 0
              ? plan.styleProfile.colors.bgPrimary
              : plan.styleProfile.colors.bgSecondary,
          secondary:
            idx % 2 === 0
              ? plan.styleProfile.colors.bgSecondary
              : plan.styleProfile.colors.bgPrimary,
          accent: plan.styleProfile.colors.accent,
        }
      : REMIX_PALETTES[(idx + step) % REMIX_PALETTES.length];

    const nextTransition =
      preferredTransitions[(idx + step) % preferredTransitions.length] ?? 'fade';

    let nextTemplate: SceneTemplate = scene.template;
    const isFirst = idx === 0;
    const isLast = idx === plan.scenes.length - 1;

    if (isFirst) {
      nextTemplate = 'kinetic_title';
    } else if (isLast) {
      nextTemplate = 'outro';
    } else if (
      scene.template === 'kinetic_title' ||
      scene.template === 'quote' ||
      scene.template === 'bullet_list'
    ) {
      const safeNonNumericCycle: SceneTemplate[] = [
        'kinetic_title',
        'bullet_list',
        'quote',
      ];
      const currentPos = safeNonNumericCycle.indexOf(scene.template);
      nextTemplate =
        safeNonNumericCycle[(currentPos + 1) % safeNonNumericCycle.length];
    }

    const adapted = adaptSceneTemplate(scene, nextTemplate);

    return {
      ...adapted,
      transition: nextTransition,
      background: {
        kind: (idx + step) % 2 === 0 ? ('radial' as const) : ('gradient' as const),
        primary: palette.primary,
        secondary: palette.secondary,
        accent: palette.accent,
      },
    };
  });

  return {
    ...plan,
    scenes: remixedScenes,
  };
}

