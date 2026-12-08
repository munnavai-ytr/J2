import type { Canvas2DContext } from './types';

export interface CanvasFontStacks {
  sans: string;
  display: string;
  mono: string;
}

let cachedFontStacks: CanvasFontStacks | null = null;
let fontLoadPromise: Promise<void> | null = null;

function cleanFontVar(value: string): string {
  return value.trim();
}

export function resolveCanvasFontStacks(): CanvasFontStacks {
  if (cachedFontStacks) {
    return cachedFontStacks;
  }

  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return {
      sans: '"Hind Siliguri", "Noto Sans Bengali", system-ui, sans-serif',
      display: '"Plus Jakarta Sans", "Hind Siliguri", system-ui, sans-serif',
      mono: '"JetBrains Mono", ui-monospace, monospace',
    };
  }

  const rootStyle = window.getComputedStyle(document.documentElement);
  const bengaliVar = cleanFontVar(rootStyle.getPropertyValue('--font-bengali'));
  const displayVar = cleanFontVar(rootStyle.getPropertyValue('--font-display'));
  const monoVar = cleanFontVar(rootStyle.getPropertyValue('--font-mono'));

  cachedFontStacks = {
    sans: [bengaliVar, displayVar, '"Hind Siliguri"', '"Noto Sans Bengali"', 'sans-serif']
      .filter(Boolean)
      .join(', '),
    display: [displayVar, bengaliVar, '"Plus Jakarta Sans"', '"Hind Siliguri"', 'sans-serif']
      .filter(Boolean)
      .join(', '),
    mono: [monoVar, '"JetBrains Mono"', 'monospace'].filter(Boolean).join(', '),
  };

  return cachedFontStacks;
}

export async function ensureCanvasFontsLoaded(): Promise<void> {
  if (typeof document === 'undefined' || !('fonts' in document)) {
    return;
  }

  if (fontLoadPromise) {
    return fontLoadPromise;
  }

  fontLoadPromise = (async () => {
    const stacks = resolveCanvasFontStacks();
    try {
      await document.fonts.ready;
      await Promise.allSettled([
        document.fonts.load(`400 32px ${stacks.sans}`, 'অআইঈউঊ'),
        document.fonts.load(`600 48px ${stacks.sans}`, 'অআইঈউঊ'),
        document.fonts.load(`700 56px ${stacks.display}`, 'JEXRA 0123456789'),
      ]);
      await document.fonts.ready;
    } catch {
      // Proceed gracefully with available system Bengali fonts if FontFaceSet throws
    }
  })();

  return fontLoadPromise;
}

/**
 * Splits a single overly long token into grapheme clusters using Intl.Segmenter('bn')
 * so Bengali conjuncts and vowel signs are never severed mid-cluster.
 */
export function splitBengaliGraphemes(text: string): string[] {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const segmenter = new Intl.Segmenter('bn', { granularity: 'grapheme' });
    return Array.from(segmenter.segment(text), (part) => part.segment);
  }
  return Array.from(text);
}

export function wrapTextToLines(
  ctx: Canvas2DContext,
  text: string,
  maxWidth: number
): string[] {
  const clean = text.trim();
  if (!clean) return [];

  const paragraphs = clean.split(/\r?\n/);
  const lines: string[] = [];

  for (const paragraph of paragraphs) {
    const words = paragraph.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) continue;

    let currentLine = '';

    for (const word of words) {
      const candidate = currentLine ? `${currentLine} ${word}` : word;
      if (ctx.measureText(candidate).width <= maxWidth) {
        currentLine = candidate;
      } else {
        if (currentLine) {
          lines.push(currentLine);
          currentLine = '';
        }

        // If a single word is wider than maxWidth, break safely at grapheme boundaries
        if (ctx.measureText(word).width > maxWidth) {
          const graphemes = splitBengaliGraphemes(word);
          let chunk = '';
          for (const g of graphemes) {
            const nextChunk = chunk + g;
            if (ctx.measureText(nextChunk).width > maxWidth && chunk) {
              lines.push(chunk);
              chunk = g;
            } else {
              chunk = nextChunk;
            }
          }
          currentLine = chunk;
        } else {
          currentLine = word;
        }
      }
    }

    if (currentLine) {
      lines.push(currentLine);
    }
  }

  return lines;
}

export interface FittedTextLayout {
  fontSize: number;
  lineHeight: number;
  lines: string[];
  totalHeight: number;
}

export function fitTextBlock(
  ctx: Canvas2DContext,
  text: string,
  options: {
    maxWidth: number;
    maxHeight: number;
    maxFontSize: number;
    minFontSize: number;
    fontWeight: number;
    fontFamily: string;
    lineHeightMultiplier?: number;
  }
): FittedTextLayout {
  const {
    maxWidth,
    maxHeight,
    maxFontSize,
    minFontSize,
    fontWeight,
    fontFamily,
    lineHeightMultiplier = 1.32,
  } = options;

  let size = Math.round(maxFontSize);
  const floorSize = Math.max(12, Math.round(minFontSize));

  while (size >= floorSize) {
    ctx.font = `${fontWeight} ${size}px ${fontFamily}`;
    const lines = wrapTextToLines(ctx, text, maxWidth);
    const lineHeight = size * lineHeightMultiplier;
    const totalHeight = lines.length * lineHeight;

    if (totalHeight <= maxHeight || size === floorSize) {
      return {
        fontSize: size,
        lineHeight,
        lines,
        totalHeight,
      };
    }

    size -= Math.max(2, Math.round(size * 0.08));
  }

  ctx.font = `${fontWeight} ${floorSize}px ${fontFamily}`;
  const lines = wrapTextToLines(ctx, text, maxWidth);
  const lineHeight = floorSize * lineHeightMultiplier;
  return {
    fontSize: floorSize,
    lineHeight,
    lines,
    totalHeight: lines.length * lineHeight,
  };
}

function normalizeMatchToken(word: string): string {
  return word.replace(/[।,!?;:'"()[\]{}—–-]/g, '').trim().toLowerCase();
}

export function drawHighlightedLine(
  ctx: Canvas2DContext,
  line: string,
  x: number,
  y: number,
  options: {
    align: 'left' | 'center';
    baseColor: string;
    highlightColor: string;
    highlightBg?: string;
    highlightWords?: string[];
    enableHighlight: boolean;
    fontSize: number;
    fontWeight?: number;
    fontFamily?: string;
    maxWidth?: number;
  }
): void {
  const {
    align,
    baseColor,
    highlightColor,
    highlightBg,
    highlightWords,
    enableHighlight,
    fontSize,
    fontWeight = 700,
    fontFamily,
    maxWidth,
  } = options;

  const highlightSet =
    enableHighlight && highlightWords && highlightWords.length > 0
      ? new Set(highlightWords.map(normalizeMatchToken).filter(Boolean))
      : null;

  if (!highlightSet || highlightSet.size === 0) {
    ctx.fillStyle = baseColor;
    ctx.textAlign = align;
    ctx.fillText(line, x, y);
    return;
  }

  const resolvedFamily = fontFamily ?? resolveCanvasFontStacks().sans;
  const baseFont = `${fontWeight} ${fontSize}px ${resolvedFamily}`;
  const emphasizedFontSize = Math.round(fontSize * 1.12);
  const emphasizedWeight = Math.min(800, fontWeight + 100);
  const emphasizedFont = `${emphasizedWeight} ${emphasizedFontSize}px ${resolvedFamily}`;

  const words = line.split(' ');
  const hitFlags = words.map((w) => highlightSet.has(normalizeMatchToken(w)));

  ctx.save();
  ctx.font = baseFont;
  const spaceWidth = ctx.measureText(' ').width;
  const wordWidths = words.map((w, idx) => {
    ctx.font = hitFlags[idx] ? emphasizedFont : baseFont;
    return ctx.measureText(w).width;
  });

  const totalWidth =
    wordWidths.reduce((sum, w) => sum + w, 0) +
    Math.max(0, words.length - 1) * spaceWidth;

  const scaleFit =
    maxWidth && maxWidth > 0 && totalWidth > maxWidth
      ? maxWidth / totalWidth
      : 1;

  if (scaleFit < 1) {
    ctx.translate(x, y);
    ctx.scale(scaleFit, scaleFit);
    ctx.translate(-x, -y);
  }

  let cursorX = align === 'center' ? x - totalWidth / 2 : x;
  ctx.textAlign = 'left';

  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    const wWidth = wordWidths[i];
    const isHit = hitFlags[i];
    const activeFontSize = isHit ? emphasizedFontSize : fontSize;

    if (isHit) {
      if (highlightBg) {
        const padX = Math.max(5, activeFontSize * 0.14);
        const padY = Math.max(3, activeFontSize * 0.08);
        ctx.save();
        ctx.fillStyle = highlightBg;
        ctx.beginPath();
        ctx.roundRect(
          cursorX - padX,
          y - activeFontSize * 0.84 - padY,
          wWidth + padX * 2,
          activeFontSize * 1.08 + padY * 2,
          Math.max(6, activeFontSize * 0.2)
        );
        ctx.fill();
        ctx.restore();
      }
      ctx.font = emphasizedFont;
      ctx.fillStyle = highlightColor;
    } else {
      ctx.font = baseFont;
      ctx.fillStyle = baseColor;
    }

    ctx.fillText(word, cursorX, y);
    cursorX += wWidth + spaceWidth;
  }

  ctx.restore();
}

export function formatBengaliNumber(value: number): string {
  try {
    return new Intl.NumberFormat('bn-BD', {
      maximumFractionDigits: 0,
    }).format(Math.round(value));
  } catch {
    return String(Math.round(value));
  }
}
