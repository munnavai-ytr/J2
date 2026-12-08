import type {
  AspectRatio,
  SceneBackground,
  SceneBarDatum,
  ScenePlan,
  ScenePlanItem,
  ScenePlanValidationResult,
  SceneTemplate,
  SceneTexts,
  SceneTransition,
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

    return {
      id,
      duration,
      template,
      background,
      texts,
      highlightWords,
      transition,
    };
  });

  return {
    plan: {
      version: 1,
      aspect,
      fps: SCENE_PLAN_FPS,
      style,
      scenes: sanitizedScenes,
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
