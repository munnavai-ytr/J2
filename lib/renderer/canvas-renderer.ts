import { getSceneTimeRanges, getTotalDuration } from '@/lib/scene-plan';
import type { ScenePlan } from '@/lib/types';
import { easeInOutCubic } from './styles';
import { renderSingleScene } from './templates';
import type { Canvas2DContext, RenderOptions, VideoRenderer } from './types';

type ScratchBuffer = {
  canvas: HTMLCanvasElement | OffscreenCanvas;
  ctx: Canvas2DContext;
};

function createScratchCanvas(width: number, height: number): ScratchBuffer | null {
  if (typeof OffscreenCanvas !== 'undefined') {
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (ctx) return { canvas, ctx };
  }
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (ctx) return { canvas, ctx };
  }
  return null;
}

export class Canvas2DRenderer implements VideoRenderer {
  readonly id = 'Canvas' as const;

  private scratchPrev: ScratchBuffer | null = null;
  private scratchNext: ScratchBuffer | null = null;

  private ensureScratch(
    slot: 'prev' | 'next',
    width: number,
    height: number
  ): ScratchBuffer | null {
    const existing = slot === 'prev' ? this.scratchPrev : this.scratchNext;
    if (existing && existing.canvas.width === width && existing.canvas.height === height) {
      return existing;
    }
    const created = createScratchCanvas(width, height);
    if (slot === 'prev') {
      this.scratchPrev = created;
    } else {
      this.scratchNext = created;
    }
    return created;
  }

  render(
    ctx: Canvas2DContext,
    plan: ScenePlan,
    timeSeconds: number,
    options: RenderOptions
  ): void {
    const { width, height, smartText = true, subtitles = false } = options;
    if (width <= 0 || height <= 0 || plan.scenes.length === 0) {
      return;
    }

    const totalDuration = Math.max(0.001, getTotalDuration(plan));
    const clampedTime = Math.min(Math.max(0, timeSeconds), totalDuration);
    const ranges = getSceneTimeRanges(plan);

    let activeIdx = ranges.length - 1;
    for (let i = 0; i < ranges.length; i++) {
      if (clampedTime < ranges[i].endTime || i === ranges.length - 1) {
        activeIdx = i;
        break;
      }
    }

    const active = ranges[activeIdx];
    const localTime = Math.max(0, clampedTime - active.startTime);

    // Smooth deterministic transition over the first transitionWindow seconds of incoming scene
    const prevRange = activeIdx > 0 ? ranges[activeIdx - 1] : null;
    const transitionDuration = prevRange
      ? Math.min(0.45, active.scene.duration * 0.35, prevRange.scene.duration * 0.35)
      : 0;

    if (prevRange && transitionDuration > 0.05 && localTime < transitionDuration) {
      const progress = easeInOutCubic(localTime / transitionDuration);
      const prevBuf = this.ensureScratch('prev', width, height);
      const nextBuf = this.ensureScratch('next', width, height);

      if (prevBuf && nextBuf) {
        prevBuf.ctx.clearRect(0, 0, width, height);
        renderSingleScene({
          ctx: prevBuf.ctx,
          scene: prevRange.scene,
          sceneIndex: prevRange.index,
          style: plan.style,
          aspect: plan.aspect,
          width,
          height,
          localTime: prevRange.scene.duration,
          globalTime: clampedTime,
          smartText,
          subtitles,
        });

        nextBuf.ctx.clearRect(0, 0, width, height);
        renderSingleScene({
          ctx: nextBuf.ctx,
          scene: active.scene,
          sceneIndex: active.index,
          style: plan.style,
          aspect: plan.aspect,
          width,
          height,
          localTime,
          globalTime: clampedTime,
          smartText,
          subtitles,
        });

        ctx.clearRect(0, 0, width, height);
        const transition = active.scene.transition;

        if (transition === 'slide') {
          const offset = Math.round(width * (1 - progress));
          ctx.drawImage(prevBuf.canvas, -Math.round(width * 0.25 * progress), 0);
          ctx.drawImage(nextBuf.canvas, offset, 0);
          return;
        }

        if (transition === 'zoom') {
          ctx.save();
          ctx.globalAlpha = 1 - progress;
          const outScale = 1 + 0.08 * progress;
          ctx.translate(width / 2, height / 2);
          ctx.scale(outScale, outScale);
          ctx.drawImage(prevBuf.canvas, -width / 2, -height / 2);
          ctx.restore();

          ctx.save();
          ctx.globalAlpha = progress;
          const inScale = 0.92 + 0.08 * progress;
          ctx.translate(width / 2, height / 2);
          ctx.scale(inScale, inScale);
          ctx.drawImage(nextBuf.canvas, -width / 2, -height / 2);
          ctx.restore();
          return;
        }

        if (transition === 'wipe') {
          ctx.drawImage(prevBuf.canvas, 0, 0);
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, Math.round(width * progress), height);
          ctx.clip();
          ctx.drawImage(nextBuf.canvas, 0, 0);
          ctx.restore();
          return;
        }

        // Default: 'fade'
        ctx.drawImage(prevBuf.canvas, 0, 0);
        ctx.save();
        ctx.globalAlpha = progress;
        ctx.drawImage(nextBuf.canvas, 0, 0);
        ctx.restore();
        return;
      }
    }

    ctx.clearRect(0, 0, width, height);
    renderSingleScene({
      ctx,
      scene: active.scene,
      sceneIndex: active.index,
      style: plan.style,
      aspect: plan.aspect,
      width,
      height,
      localTime,
      globalTime: clampedTime,
      smartText,
      subtitles,
    });
  }
}

export const canvas2DRenderer = new Canvas2DRenderer();
