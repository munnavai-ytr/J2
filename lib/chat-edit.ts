import {
  buildModelFallbackOrder,
  redactSecrets,
  regenerateSingleSceneWithGemini,
} from './gemini-scene-generator';
import {
  adaptSceneTemplate,
  remixScenePlanLocally,
  validateScenePlan,
} from './scene-plan';
import { STRINGS } from './strings';
import type {
  ChatClarifyOption,
  ChatMessage,
  ModelAvailabilityMap,
  ProjectOptions,
  ScenePlan,
  ScenePlanItem,
  SceneTemplate,
  SceneTransition,
  VideoStyle,
} from './types';
import type { QuickEditChipId } from '@/components/ChatPanel';

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const REQUEST_TIMEOUT_MS = 35_000;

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
const VALID_STYLES = new Set<VideoStyle>([
  'Minimal',
  'Bold',
  'Cinematic',
  'Explainer',
]);
const SAFE_HEX_REGEX = /^#[0-9a-fA-F]{6}$/;

const STYLE_CYCLE: readonly VideoStyle[] = [
  'Minimal',
  'Bold',
  'Cinematic',
  'Explainer',
];

const FAST_TRANSITIONS: readonly SceneTransition[] = ['slide', 'wipe', 'zoom'];

const CHAT_EDIT_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    kind: { type: 'STRING', enum: ['patch', 'clarify'] },
    reply: { type: 'STRING' },
    summary: { type: 'STRING' },
    ops: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          op: {
            type: 'STRING',
            enum: [
              'set_text',
              'set_duration',
              'set_template',
              'set_transition',
              'set_highlight_words',
              'add_scene',
              'delete_scene',
              'reorder_scenes',
              'set_style',
              'set_colors',
              'scale_pacing',
              'regenerate_scene',
            ],
          },
          sceneIndex: { type: 'INTEGER' },
          insertIndex: { type: 'INTEGER' },
          fromIndex: { type: 'INTEGER' },
          toIndex: { type: 'INTEGER' },
          headline: { type: 'STRING' },
          subtitle: { type: 'STRING' },
          narration: { type: 'STRING' },
          items: { type: 'ARRAY', items: { type: 'STRING' } },
          quoteAuthor: { type: 'STRING' },
          metricValue: { type: 'NUMBER' },
          metricSuffix: { type: 'STRING' },
          durationSec: { type: 'NUMBER' },
          template: {
            type: 'STRING',
            enum: [
              'kinetic_title',
              'bullet_list',
              'big_number',
              'quote',
              'bar_chart',
              'outro',
            ],
          },
          transition: {
            type: 'STRING',
            enum: ['fade', 'slide', 'zoom', 'wipe'],
          },
          highlightWords: { type: 'ARRAY', items: { type: 'STRING' } },
          style: {
            type: 'STRING',
            enum: ['Minimal', 'Bold', 'Cinematic', 'Explainer'],
          },
          primary: { type: 'STRING' },
          secondary: { type: 'STRING' },
          accent: { type: 'STRING' },
          factor: { type: 'NUMBER' },
        },
        required: ['op'],
      },
    },
    clarifyOptions: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          label: { type: 'STRING' },
          instruction: { type: 'STRING' },
        },
        required: ['label', 'instruction'],
      },
    },
  },
  required: ['kind', 'reply', 'summary'],
} as const;

export function applyQuickEditLocally(params: {
  chipId: QuickEditChipId;
  plan: ScenePlan;
  options: ProjectOptions;
  remixStep?: number;
}): {
  nextPlan: ScenePlan;
  nextOptions: ProjectOptions;
  reply: string;
  summary: string;
} {
  const { chipId, plan, options, remixStep = 1 } = params;

  if (chipId === 'shorter') {
    const scaled = plan.scenes.map((scene) => ({
      ...scene,
      duration: Math.max(1.0, Math.round(scene.duration * 0.78 * 10) / 10),
    }));
    const { plan: sanitized } = validateScenePlan({ ...plan, scenes: scaled });
    return {
      nextPlan: sanitized,
      nextOptions: options,
      reply: 'Trimmed scene durations to make the video shorter.',
      summary: 'Duration scaled to ~78%',
    };
  }

  if (chipId === 'bigger_text') {
    const boosted = plan.scenes.map((scene) => {
      if (scene.highlightWords && scene.highlightWords.length > 0) {
        return scene;
      }
      const words = scene.texts.headline
        .split(/\s+/)
        .map((w) => w.replace(/[.,!?।]+$/g, ''))
        .filter((w) => w.length >= 3);
      const pick =
        words.sort((a, b) => b.length - a.length).slice(0, 2) ?? [];
      return {
        ...scene,
        highlightWords: pick.length > 0 ? pick : undefined,
      };
    });
    const nextStyle: VideoStyle =
      options.style === 'Minimal' ? 'Bold' : options.style;
    const { plan: sanitized } = validateScenePlan({
      ...plan,
      style: nextStyle,
      scenes: boosted,
    });
    return {
      nextPlan: sanitized,
      nextOptions: {
        ...options,
        smartText: true,
        style: nextStyle,
      },
      reply: 'Enabled Smart Text emphasis and stronger headline contrast.',
      summary:
        nextStyle !== options.style
          ? `Smart Text on · Style → ${nextStyle}`
          : 'Smart Text emphasis added',
    };
  }

  if (chipId === 'new_style') {
    const idx = STYLE_CYCLE.indexOf(options.style);
    const nextStyle = STYLE_CYCLE[(idx + 1) % STYLE_CYCLE.length];
    const remixed = remixScenePlanLocally(
      { ...plan, style: nextStyle },
      remixStep
    );
    const { plan: sanitized } = validateScenePlan(remixed);
    return {
      nextPlan: sanitized,
      nextOptions: {
        ...options,
        style: nextStyle,
      },
      reply: `Switched visual look to ${nextStyle} with refreshed palette and transitions.`,
      summary: `Style → ${nextStyle} · Palette remixed`,
    };
  }

  // faster_pacing
  const fasterScenes = plan.scenes.map((scene, idx) => ({
    ...scene,
    duration: Math.max(1.0, Math.round(scene.duration * 0.84 * 10) / 10),
    transition:
      scene.transition === 'fade'
        ? FAST_TRANSITIONS[idx % FAST_TRANSITIONS.length]
        : scene.transition,
  }));
  const { plan: sanitized } = validateScenePlan({
    ...plan,
    scenes: fasterScenes,
  });
  return {
    nextPlan: sanitized,
    nextOptions: options,
    reply: 'Picked up pacing and energized scene transitions.',
    summary: 'Pacing faster · Snappier transitions',
  };
}

interface RawPatchOp {
  op?: string;
  sceneIndex?: number;
  insertIndex?: number;
  fromIndex?: number;
  toIndex?: number;
  headline?: string;
  subtitle?: string;
  narration?: string;
  items?: string[];
  quoteAuthor?: string;
  metricValue?: number;
  metricSuffix?: string;
  durationSec?: number;
  template?: string;
  transition?: string;
  highlightWords?: string[];
  style?: string;
  primary?: string;
  secondary?: string;
  accent?: string;
  factor?: number;
}

interface RawChatEditPayload {
  kind?: string;
  reply?: string;
  summary?: string;
  ops?: RawPatchOp[];
  clarifyOptions?: Array<{ label?: string; instruction?: string }>;
}

const CHAT_EDIT_SYSTEM_INSTRUCTION = [
  'You are JEXRA Video Editor Assistant. Your task is to apply targeted edits to an existing JSON ScenePlan.',
  'STRICT RULES:',
  '- Return ONLY valid JSON matching responseSchema.',
  '- Match the exact language of the user message in `reply` and `summary` (e.g., Bengali if user writes Bengali, English if user writes English).',
  '- Keep `reply` to 1-2 short natural sentences and `summary` to <= 10 words.',
  '- Note: `sceneIndex`, `fromIndex`, `toIndex`, `insertIndex` are 0-based indices into `scenes`.',
  '- If the request is ambiguous (e.g. unclear which scene to modify), return `kind: "clarify"` with 2-4 crisp `clarifyOptions` pills instead of guessing.',
  '- Otherwise return `kind: "patch"` using ONLY these supported ops: set_text, set_duration, set_template, set_transition, set_highlight_words, add_scene, delete_scene, reorder_scenes, set_style, set_colors, scale_pacing, regenerate_scene.',
  '- Never invent unsupported operations or return executable code.',
].join('\n');

function buildChatEditPrompt(params: {
  userMessage: string;
  plan: ScenePlan;
  options: ProjectOptions;
  chatHistory: ChatMessage[];
}): string {
  const recentHistory = params.chatHistory
    .slice(-6)
    .map((m) => `${m.role.toUpperCase()}: ${m.text}`)
    .join('\n');

  const sceneSummary = params.plan.scenes.map((sc, idx) => ({
    sceneIndex: idx,
    template: sc.template,
    durationSec: sc.duration,
    transition: sc.transition,
    headline: sc.texts.headline,
    subtitle: sc.texts.subtitle ?? '',
    narration: sc.narration ?? '',
    highlightWords: sc.highlightWords ?? [],
  }));

  return [
    `CURRENT VIDEO STATE:`,
    JSON.stringify(
      {
        aspect: params.plan.aspect,
        style: params.options.style,
        smartText: params.options.smartText,
        scenes: sceneSummary,
      },
      null,
      0
    ),
    recentHistory ? `\nRECENT CHAT:\n${recentHistory}` : '',
    `\nUSER REQUEST:\n${params.userMessage}`,
  ]
    .filter(Boolean)
    .join('\n');
}

function stripJsonFences(text: string): string {
  const trimmed = text.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fenced ? fenced[1].trim() : trimmed;
}

export type ChatEditOutcome =
  | {
      ok: true;
      kind: 'patch';
      nextPlan: ScenePlan;
      nextOptions: ProjectOptions;
      reply: string;
      summary: string;
      modelUsed: string;
      droppedWarnings: string[];
    }
  | {
      ok: true;
      kind: 'clarify';
      reply: string;
      clarifyOptions: ChatClarifyOption[];
      modelUsed: string;
    }
  | {
      ok: false;
      message: string;
    };

export async function executeChatEditWithGemini(params: {
  apiKey: string;
  selectedTextModel: string;
  textModelMode?: 'auto' | 'specific';
  modelAvailability: ModelAvailabilityMap | null;
  userMessage: string;
  script: string;
  plan: ScenePlan;
  options: ProjectOptions;
  chatHistory: ChatMessage[];
  signal?: AbortSignal;
}): Promise<ChatEditOutcome> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { ok: false, message: STRINGS.generation.errorOffline };
  }

  const models = buildModelFallbackOrder(
    params.selectedTextModel,
    params.modelAvailability,
    params.textModelMode ?? 'auto'
  );
  if (models.length === 0) {
    return { ok: false, message: STRINGS.generation.errorNoAvailableModels };
  }

  const userPrompt = buildChatEditPrompt({
    userMessage: params.userMessage,
    plan: params.plan,
    options: params.options,
    chatHistory: params.chatHistory,
  });

  let rawText = '';
  let modelUsed = models[0];
  let lastErrorMsg: string = STRINGS.generation.errorGeneric;

  for (const candidateModel of models) {
    if (params.signal?.aborted) {
      return { ok: false, message: STRINGS.generation.errorCanceled };
    }

    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    params.signal?.addEventListener('abort', onParentAbort, { once: true });
    const timer = window.setTimeout(
      () => controller.abort(),
      REQUEST_TIMEOUT_MS
    );

    try {
      const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(candidateModel)}:generateContent`;
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': params.apiKey,
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: CHAT_EDIT_SYSTEM_INSTRUCTION }],
          },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            responseMimeType: 'application/json',
            responseSchema: CHAT_EDIT_RESPONSE_SCHEMA,
          },
        }),
        cache: 'no-store',
        signal: controller.signal,
      });

      const payload = (await response.json().catch(() => null)) as {
        error?: { status?: string; message?: string };
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      } | null;

      if (!response.ok) {
        const status = response.status;
        if (status === 401 || status === 403) {
          return { ok: false, message: STRINGS.generation.errorInvalidKey };
        }
        const rawErr = redactSecrets(payload?.error?.message ?? '');
        if (
          status === 429 &&
          (rawErr.toLowerCase().includes('limit: 0') ||
            rawErr.toLowerCase().includes('limit:0'))
        ) {
          lastErrorMsg = STRINGS.generation.errorQuotaZero;
          continue;
        }
        lastErrorMsg =
          status === 429 || status >= 500
            ? STRINGS.generation.errorRateLimitOrServer
            : STRINGS.generation.errorGeneric;
        continue;
      }

      const text = (payload?.candidates?.[0]?.content?.parts ?? [])
        .map((p) => (typeof p?.text === 'string' ? p.text : ''))
        .join('')
        .trim();

      if (!text) {
        lastErrorMsg = STRINGS.generation.errorInvalidOutputAfterRepair;
        continue;
      }

      rawText = text;
      modelUsed = candidateModel;
      break;
    } catch (err) {
      if (params.signal?.aborted) {
        return { ok: false, message: STRINGS.generation.errorCanceled };
      }
      if (err instanceof DOMException && err.name === 'AbortError') {
        lastErrorMsg = STRINGS.generation.errorTimeout;
      } else {
        lastErrorMsg = STRINGS.generation.errorGeneric;
      }
    } finally {
      window.clearTimeout(timer);
      params.signal?.removeEventListener('abort', onParentAbort);
    }
  }

  if (!rawText) {
    return { ok: false, message: lastErrorMsg };
  }

  let parsed: RawChatEditPayload;
  try {
    parsed = JSON.parse(stripJsonFences(rawText)) as RawChatEditPayload;
  } catch {
    return {
      ok: false,
      message: STRINGS.generation.errorInvalidOutputAfterRepair,
    };
  }

  if (
    parsed.kind === 'clarify' &&
    Array.isArray(parsed.clarifyOptions) &&
    parsed.clarifyOptions.length > 0
  ) {
    const cleanOptions: ChatClarifyOption[] = parsed.clarifyOptions
      .filter(
        (o) =>
          typeof o?.label === 'string' &&
          o.label.trim().length > 0 &&
          typeof o?.instruction === 'string' &&
          o.instruction.trim().length > 0
      )
      .slice(0, 4)
      .map((o) => ({
        label: o.label!.trim().slice(0, 40),
        instruction: o.instruction!.trim().slice(0, 200),
      }));

    if (cleanOptions.length > 0) {
      return {
        ok: true,
        kind: 'clarify',
        reply: parsed.reply?.trim() || 'Which adjustment would you like?',
        clarifyOptions: cleanOptions,
        modelUsed,
      };
    }
  }

  const droppedWarnings: string[] = [];
  let workingScenes: ScenePlanItem[] = params.plan.scenes.map((s) => ({
    ...s,
    background: { ...s.background },
    texts: { ...s.texts },
    highlightWords: s.highlightWords ? [...s.highlightWords] : undefined,
  }));
  let nextOptions: ProjectOptions = { ...params.options };

  const ops = Array.isArray(parsed.ops) ? parsed.ops : [];

  for (const opItem of ops) {
    if (!opItem || typeof opItem !== 'object') {
      droppedWarnings.push('Ignored malformed operation.');
      continue;
    }

    switch (opItem.op) {
      case 'set_text': {
        const idx = Number(opItem.sceneIndex);
        if (!Number.isInteger(idx) || idx < 0 || idx >= workingScenes.length) {
          droppedWarnings.push(`Ignored set_text: invalid scene index.`);
          break;
        }
        const cur = workingScenes[idx];
        workingScenes[idx] = {
          ...cur,
          narration:
            typeof opItem.narration === 'string' && opItem.narration.trim()
              ? opItem.narration.trim().slice(0, 400)
              : cur.narration,
          texts: {
            ...cur.texts,
            headline:
              typeof opItem.headline === 'string' && opItem.headline.trim()
                ? opItem.headline.trim().slice(0, 140)
                : cur.texts.headline,
            subtitle:
              typeof opItem.subtitle === 'string'
                ? opItem.subtitle.trim().slice(0, 220) || undefined
                : cur.texts.subtitle,
            items: Array.isArray(opItem.items)
              ? opItem.items
                  .filter((i) => typeof i === 'string' && i.trim())
                  .map((i) => i.trim().slice(0, 90))
                  .slice(0, 5)
              : cur.texts.items,
            quoteAuthor:
              typeof opItem.quoteAuthor === 'string'
                ? opItem.quoteAuthor.trim().slice(0, 80) || undefined
                : cur.texts.quoteAuthor,
            metricValue: Number.isFinite(Number(opItem.metricValue))
              ? Number(opItem.metricValue)
              : cur.texts.metricValue,
            metricSuffix:
              typeof opItem.metricSuffix === 'string'
                ? opItem.metricSuffix.slice(0, 20)
                : cur.texts.metricSuffix,
          },
        };
        break;
      }

      case 'set_duration': {
        const idx = Number(opItem.sceneIndex);
        const dur = Number(opItem.durationSec);
        if (
          !Number.isInteger(idx) ||
          idx < 0 ||
          idx >= workingScenes.length ||
          !Number.isFinite(dur)
        ) {
          droppedWarnings.push('Ignored set_duration: invalid parameters.');
          break;
        }
        workingScenes[idx] = {
          ...workingScenes[idx],
          duration: Math.round(Math.min(30, Math.max(0.8, dur)) * 10) / 10,
        };
        break;
      }

      case 'set_template': {
        const idx = Number(opItem.sceneIndex);
        const tpl = opItem.template as SceneTemplate;
        if (
          !Number.isInteger(idx) ||
          idx < 0 ||
          idx >= workingScenes.length ||
          !VALID_TEMPLATES.has(tpl)
        ) {
          droppedWarnings.push('Ignored set_template: invalid template.');
          break;
        }
        workingScenes[idx] = adaptSceneTemplate(workingScenes[idx], tpl);
        break;
      }

      case 'set_transition': {
        const idx = Number(opItem.sceneIndex);
        const tr = opItem.transition as SceneTransition;
        if (
          !Number.isInteger(idx) ||
          idx < 0 ||
          idx >= workingScenes.length ||
          !VALID_TRANSITIONS.has(tr)
        ) {
          droppedWarnings.push('Ignored set_transition: invalid transition.');
          break;
        }
        workingScenes[idx] = { ...workingScenes[idx], transition: tr };
        break;
      }

      case 'set_highlight_words': {
        const idx = Number(opItem.sceneIndex);
        if (
          !Number.isInteger(idx) ||
          idx < 0 ||
          idx >= workingScenes.length ||
          !Array.isArray(opItem.highlightWords)
        ) {
          droppedWarnings.push('Ignored set_highlight_words: invalid scene.');
          break;
        }
        const words = opItem.highlightWords
          .filter((w) => typeof w === 'string' && w.trim())
          .map((w) => w.trim())
          .slice(0, 6);
        workingScenes[idx] = {
          ...workingScenes[idx],
          highlightWords: words.length > 0 ? words : undefined,
        };
        break;
      }

      case 'add_scene': {
        const headline =
          typeof opItem.headline === 'string' ? opItem.headline.trim() : '';
        if (!headline) {
          droppedWarnings.push('Ignored add_scene: missing headline.');
          break;
        }
        const tpl: SceneTemplate = VALID_TEMPLATES.has(
          opItem.template as SceneTemplate
        )
          ? (opItem.template as SceneTemplate)
          : 'kinetic_title';
        const tr: SceneTransition = VALID_TRANSITIONS.has(
          opItem.transition as SceneTransition
        )
          ? (opItem.transition as SceneTransition)
          : 'slide';
        const dur = Number.isFinite(Number(opItem.durationSec))
          ? Math.round(Math.min(20, Math.max(1.0, Number(opItem.durationSec))) * 10) / 10
          : 2.5;
        const baseBg = workingScenes[0]?.background ?? {
          kind: 'gradient' as const,
          primary: '#111522',
          secondary: '#1B2034',
          accent: '#6D6AF6',
        };
        const newScene: ScenePlanItem = adaptSceneTemplate(
          {
            id: `chat-scene-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            duration: dur,
            template: 'kinetic_title',
            background: { ...baseBg },
            texts: {
              headline: headline.slice(0, 140),
              subtitle:
                typeof opItem.subtitle === 'string'
                  ? opItem.subtitle.trim().slice(0, 220) || undefined
                  : undefined,
            },
            narration:
              typeof opItem.narration === 'string' && opItem.narration.trim()
                ? opItem.narration.trim().slice(0, 400)
                : headline.slice(0, 140),
            transition: tr,
          },
          tpl
        );
        const insertAt =
          Number.isInteger(opItem.insertIndex) &&
          Number(opItem.insertIndex) >= 0 &&
          Number(opItem.insertIndex) <= workingScenes.length
            ? Number(opItem.insertIndex)
            : workingScenes.length;
        workingScenes.splice(insertAt, 0, newScene);
        break;
      }

      case 'delete_scene': {
        const idx = Number(opItem.sceneIndex);
        if (
          workingScenes.length <= 1 ||
          !Number.isInteger(idx) ||
          idx < 0 ||
          idx >= workingScenes.length
        ) {
          droppedWarnings.push('Ignored delete_scene: cannot remove scene.');
          break;
        }
        workingScenes.splice(idx, 1);
        break;
      }

      case 'reorder_scenes': {
        const from = Number(opItem.fromIndex);
        const to = Number(opItem.toIndex);
        if (
          !Number.isInteger(from) ||
          !Number.isInteger(to) ||
          from < 0 ||
          to < 0 ||
          from >= workingScenes.length ||
          to >= workingScenes.length
        ) {
          droppedWarnings.push('Ignored reorder_scenes: invalid indices.');
          break;
        }
        const [moved] = workingScenes.splice(from, 1);
        workingScenes.splice(to, 0, moved);
        break;
      }

      case 'set_style': {
        const st = opItem.style as VideoStyle;
        if (!VALID_STYLES.has(st)) {
          droppedWarnings.push('Ignored set_style: unsupported style.');
          break;
        }
        nextOptions = { ...nextOptions, style: st };
        break;
      }

      case 'set_colors': {
        const primary =
          typeof opItem.primary === 'string' &&
          SAFE_HEX_REGEX.test(opItem.primary.trim())
            ? opItem.primary.trim()
            : undefined;
        const secondary =
          typeof opItem.secondary === 'string' &&
          SAFE_HEX_REGEX.test(opItem.secondary.trim())
            ? opItem.secondary.trim()
            : undefined;
        const accent =
          typeof opItem.accent === 'string' &&
          SAFE_HEX_REGEX.test(opItem.accent.trim())
            ? opItem.accent.trim()
            : undefined;

        if (!primary && !secondary && !accent) {
          droppedWarnings.push('Ignored set_colors: invalid hex colors.');
          break;
        }

        const applyColors = (sc: ScenePlanItem): ScenePlanItem => ({
          ...sc,
          background: {
            ...sc.background,
            primary: primary ?? sc.background.primary,
            secondary: secondary ?? sc.background.secondary,
            accent: accent ?? sc.background.accent,
          },
        });

        if (
          opItem.sceneIndex !== undefined &&
          Number.isInteger(opItem.sceneIndex) &&
          opItem.sceneIndex >= 0 &&
          opItem.sceneIndex < workingScenes.length
        ) {
          workingScenes[opItem.sceneIndex] = applyColors(
            workingScenes[opItem.sceneIndex]
          );
        } else {
          workingScenes = workingScenes.map(applyColors);
        }
        break;
      }

      case 'scale_pacing': {
        const factor = Number(opItem.factor);
        if (!Number.isFinite(factor) || factor <= 0) {
          droppedWarnings.push('Ignored scale_pacing: invalid factor.');
          break;
        }
        const safeFactor = Math.min(2.0, Math.max(0.5, factor));
        workingScenes = workingScenes.map((sc) => ({
          ...sc,
          duration: Math.max(
            0.8,
            Math.min(30, Math.round(sc.duration * safeFactor * 10) / 10)
          ),
        }));
        break;
      }

      case 'regenerate_scene': {
        const idx = Number(opItem.sceneIndex);
        if (!Number.isInteger(idx) || idx < 0 || idx >= workingScenes.length) {
          droppedWarnings.push('Ignored regenerate_scene: invalid index.');
          break;
        }
        const regen = await regenerateSingleSceneWithGemini({
          apiKey: params.apiKey,
          selectedTextModel: params.selectedTextModel,
          textModelMode: params.textModelMode,
          modelAvailability: params.modelAvailability,
          script: params.script,
          plan: { ...params.plan, style: nextOptions.style, scenes: workingScenes },
          sceneIndex: idx,
          smartText: nextOptions.smartText,
          onProgress: () => {},
          signal: params.signal,
        });
        if (regen.ok) {
          workingScenes[idx] = regen.scene;
        } else {
          droppedWarnings.push(`Scene ${idx + 1} could not be regenerated.`);
        }
        break;
      }

      default:
        droppedWarnings.push(`Ignored unsupported op: ${String(opItem.op)}`);
    }
  }

  const candidatePlan: ScenePlan = {
    ...params.plan,
    aspect: nextOptions.aspectRatio,
    style: nextOptions.style,
    scenes: workingScenes,
  };
  const { plan: sanitizedPlan } = validateScenePlan(candidatePlan);

  return {
    ok: true,
    kind: 'patch',
    nextPlan: sanitizedPlan,
    nextOptions,
    reply: parsed.reply?.trim() || 'Updated the video plan.',
    summary: parsed.summary?.trim() || 'Applied edits',
    modelUsed,
    droppedWarnings,
  };
}
