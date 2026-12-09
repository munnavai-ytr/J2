import { canvas2DRenderer } from './renderer/canvas-renderer';
import type { ScenePlan } from './types';

export function renderPlanThumbnailDataUrl(
  plan: ScenePlan,
  smartText = true
): string | undefined {
  if (typeof document === 'undefined') return undefined;
  try {
    const firstScene = plan.scenes[0];
    if (!firstScene) return undefined;

    const maxSide = 160;
    const width =
      plan.aspect === '9:16'
        ? Math.round((maxSide * 9) / 16)
        : plan.aspect === '1:1'
          ? maxSide
          : maxSide;
    const height =
      plan.aspect === '16:9'
        ? Math.round((maxSide * 9) / 16)
        : maxSide;

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return undefined;

    // Render mid-entrance frame (~0.7s into scene 1) for a crisp recognizable thumbnail
    const sampleTime = Math.min(firstScene.duration * 0.65, 0.85);
    canvas2DRenderer.render(ctx, plan, sampleTime, {
      width,
      height,
      smartText,
      subtitles: false,
    });

    const webp = canvas.toDataURL('image/webp', 0.7);
    if (webp.startsWith('data:image/webp')) {
      return webp;
    }
    return canvas.toDataURL('image/jpeg', 0.72);
  } catch {
    return undefined;
  }
}
