import type { ReferenceStyleProfile, VideoStyle } from '@/lib/types';

export interface StyleTheme {
  id: VideoStyle;
  bgPrimary: string;
  bgSecondary: string;
  surface: string;
  surfaceBorder: string;
  textPrimary: string;
  textSecondary: string;
  accent: string;
  accentSoft: string;
  highlightColor: string;
  particleColor: string;
  particleCount: number;
  vignetteStrength: number;
  cornerRadiusFactor: number;
  motionSnappiness: number; // 0.78 (calm) to 1.26 (energetic)
}

export const STYLE_THEMES: Record<VideoStyle, StyleTheme> = {
  Minimal: {
    id: 'Minimal',
    bgPrimary: '#0E1017',
    bgSecondary: '#161A26',
    surface: 'rgba(255, 255, 255, 0.045)',
    surfaceBorder: 'rgba(255, 255, 255, 0.10)',
    textPrimary: '#F5F6FA',
    textSecondary: '#A8B0C2',
    accent: '#7C79FF',
    accentSoft: 'rgba(124, 121, 255, 0.16)',
    highlightColor: '#9E9BFF',
    particleColor: 'rgba(165, 168, 255, 0.22)',
    particleCount: 16,
    vignetteStrength: 0.25,
    cornerRadiusFactor: 1,
    motionSnappiness: 0.92,
  },
  Bold: {
    id: 'Bold',
    bgPrimary: '#0B0B14',
    bgSecondary: '#1C1438',
    surface: 'rgba(124, 108, 255, 0.12)',
    surfaceBorder: 'rgba(155, 140, 255, 0.28)',
    textPrimary: '#FFFFFF',
    textSecondary: '#C8CBE0',
    accent: '#8B7BFF',
    accentSoft: 'rgba(139, 123, 255, 0.25)',
    highlightColor: '#FBBF24',
    particleColor: 'rgba(251, 191, 36, 0.28)',
    particleCount: 24,
    vignetteStrength: 0.3,
    cornerRadiusFactor: 0.8,
    motionSnappiness: 1.2,
  },
  Cinematic: {
    id: 'Cinematic',
    bgPrimary: '#090B10',
    bgSecondary: '#171C28',
    surface: 'rgba(255, 255, 255, 0.04)',
    surfaceBorder: 'rgba(255, 255, 255, 0.12)',
    textPrimary: '#F7F4EC',
    textSecondary: '#B5B0A6',
    accent: '#D4AF6A',
    accentSoft: 'rgba(212, 175, 106, 0.18)',
    highlightColor: '#E8C988',
    particleColor: 'rgba(232, 201, 136, 0.2)',
    particleCount: 20,
    vignetteStrength: 0.55,
    cornerRadiusFactor: 0.65,
    motionSnappiness: 0.82,
  },
  Explainer: {
    id: 'Explainer',
    bgPrimary: '#0D131F',
    bgSecondary: '#162238',
    surface: 'rgba(255, 255, 255, 0.06)',
    surfaceBorder: 'rgba(148, 163, 184, 0.2)',
    textPrimary: '#F3F6FC',
    textSecondary: '#A5B4CC',
    accent: '#60A5FA',
    accentSoft: 'rgba(96, 165, 250, 0.18)',
    highlightColor: '#7DD3FC',
    particleColor: 'rgba(125, 211, 252, 0.22)',
    particleCount: 18,
    vignetteStrength: 0.2,
    cornerRadiusFactor: 1.1,
    motionSnappiness: 1.0,
  },
};

function hexToRgba(hex: string, alpha: number): string | null {
  const clean = hex.trim().replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function resolveStyleTheme(
  style: VideoStyle,
  styleProfile?: ReferenceStyleProfile
): StyleTheme {
  const base = STYLE_THEMES[style] ?? STYLE_THEMES.Minimal;
  if (!styleProfile) {
    return base;
  }

  const mappedBase = STYLE_THEMES[styleProfile.mappedStyle] ?? base;
  const motionSnappiness =
    styleProfile.motionEnergy === 'calm'
      ? 0.78
      : styleProfile.motionEnergy === 'energetic'
        ? 1.26
        : 1.0;

  const accent = styleProfile.colors.accent || mappedBase.accent;
  const accentSoft = hexToRgba(accent, 0.2) ?? mappedBase.accentSoft;
  const particleColor = hexToRgba(accent, 0.25) ?? mappedBase.particleColor;

  return {
    ...mappedBase,
    bgPrimary: styleProfile.colors.bgPrimary || mappedBase.bgPrimary,
    bgSecondary: styleProfile.colors.bgSecondary || mappedBase.bgSecondary,
    textPrimary: styleProfile.colors.textPrimary || mappedBase.textPrimary,
    accent,
    accentSoft,
    highlightColor:
      styleProfile.colors.highlightColor || mappedBase.highlightColor,
    particleColor,
    motionSnappiness,
  };
}

export function clamp01(value: number): number {
  if (value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

export function easeOutCubic(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 3);
}

export function easeOutQuart(t: number): number {
  const x = clamp01(t);
  return 1 - Math.pow(1 - x, 4);
}

export function easeInOutCubic(t: number): number {
  const x = clamp01(t);
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
}

export function easeOutBackSoft(t: number): number {
  const x = clamp01(t);
  const c1 = 1.25;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

export function staggerProgress(
  localTime: number,
  delaySeconds: number,
  durationSeconds: number
): number {
  if (durationSeconds <= 0) return 1;
  return clamp01((localTime - delaySeconds) / durationSeconds);
}

/**
 * Pure deterministic hash in [0, 1) from integer seeds — never uses Math.random().
 */
export function seededUnit(seedA: number, seedB = 0): number {
  let h = (Math.imul(seedA | 0, 374761393) + Math.imul(seedB | 0, 668265263)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967296;
}

export function hashStringSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h | 0;
}
