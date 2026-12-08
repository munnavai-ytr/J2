import { getSceneTimeRanges, getTotalDuration } from '@/lib/scene-plan';
import { getSubtitleTextAtTime } from '@/lib/subtitles';
import type { ScenePlan } from '@/lib/types';
import { easeInOutCubic } from './styles';
import { renderSingleScene } from './templates';
import { resolveCanvasFontStacks, wrapTextToLines } from './text';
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

function drawSubtitleOverlay(
  ctx: Canvas2DContext,
  text: string,
  width: number,
  height: number,
  aspect: ScenePlan['aspect'],
  styleProfile?: ScenePlan['styleProfile']
): void {
  const clean = text.trim();
  if (!clean) return;

  const minDim = Math.min(width, height);
  const stacks = resolveCanvasFontStacks();
  const fontSize = Math.max(15, Math.round(minDim * (aspect === '16:9' ? 0.036 : 0.038)));
  const lineHeight = Math.round(fontSize * 1.35);
  const safeMaxWidth = width * (aspect === '16:9' ? 0.72 : 0.82);

  ctx.save();
  ctx.font = `600 ${fontSize}px ${stacks.sans}`;
  const lines = wrapTextToLines(ctx, clean, safeMaxWidth).slice(0, 2);
  if (lines.length === 0) {
    ctx.restore();
    return;
  }

  let widestLine = 0;
  for (const line of lines) {
    widestLine = Math.max(widestLine, ctx.measureText(line).width);
  }

  const look = styleProfile?.preferredSubtitleLook ?? 'dark_pill';
  const accentColor = styleProfile?.colors.accent ?? '#6D6AF6';
  const textColor = styleProfile?.colors.textPrimary ?? '#F3F4F8';

  const padX = Math.max(12, Math.round(fontSize * 0.72));
  const padY = Math.max(7, Math.round(fontSize * 0.42));
  const boxW =
    look === 'minimal_bar'
      ? Math.min(width * 0.94, widestLine + padX * 2.4)
      : Math.min(width * 0.9, widestLine + padX * 2);
  const boxH = lines.length * lineHeight + padY * 2;

  const bottomMargin = height * (aspect === '9:16' ? 0.055 : 0.045);
  const boxX = Math.round((width - boxW) / 2);
  const boxY = Math.round(height - bottomMargin - boxH);

  ctx.fillStyle =
    look === 'minimal_bar'
      ? 'rgba(8, 10, 16, 0.65)'
      : 'rgba(10, 12, 18, 0.84)';
  ctx.strokeStyle =
    look === 'accent_outline'
      ? accentColor
      : look === 'minimal_bar'
        ? 'rgba(255, 255, 255, 0.06)'
        : 'rgba(255, 255, 255, 0.14)';
  ctx.lineWidth =
    look === 'accent_outline'
      ? Math.max(1.5, minDim * 0.003)
      : Math.max(1, minDim * 0.002);

  const cornerRadius =
    look === 'minimal_bar'
      ? Math.max(6, fontSize * 0.2)
      : Math.max(10, fontSize * 0.45);

  ctx.beginPath();
  ctx.roundRect(boxX, boxY, boxW, boxH, cornerRadius);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = textColor;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'alphabetic';
  const startY = boxY + padY + fontSize * 0.88;
  for (let i = 0; i < lines.length; i += 1) {
    ctx.fillText(lines[i], width / 2, startY + i * lineHeight);
  }
  ctx.restore();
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
    const {
      width,
      height,
      smartText = true,
      subtitles = false,
      subtitleCues,
    } = options;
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

    const prevRange = activeIdx > 0 ? ranges[activeIdx - 1] : null;
    const transitionDuration = prevRange
      ? Math.min(0.45, active.scene.duration * 0.35, prevRange.scene.duration * 0.35)
      : 0;

    let renderedWithTransition = false;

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
          styleProfile: plan.styleProfile,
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
          styleProfile: plan.styleProfile,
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
        } else if (transition === 'zoom') {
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
        } else if (transition === 'wipe') {
          ctx.drawImage(prevBuf.canvas, 0, 0);
          ctx.save();
          ctx.beginPath();
          ctx.rect(0, 0, Math.round(width * progress), height);
          ctx.clip();
          ctx.drawImage(nextBuf.canvas, 0, 0);
          ctx.restore();
        } else {
          ctx.drawImage(prevBuf.canvas, 0, 0);
          ctx.save();
          ctx.globalAlpha = progress;
          ctx.drawImage(nextBuf.canvas, 0, 0);
          ctx.restore();
        }
        renderedWithTransition = true;
      }
    }

    if (!renderedWithTransition) {
      ctx.clearRect(0, 0, width, height);
      renderSingleScene({
        ctx,
        scene: active.scene,
        sceneIndex: active.index,
        style: plan.style,
        styleProfile: plan.styleProfile,
        aspect: plan.aspect,
        width,
        height,
        localTime,
        globalTime: clampedTime,
        smartText,
        subtitles,
      });
    }

    if (subtitles) {
      const cueText = getSubtitleTextAtTime(subtitleCues, clampedTime);
      if (cueText) {
        drawSubtitleOverlay(
          ctx,
          cueText,
          width,
          height,
          plan.aspect,
          plan.styleProfile
        );
      }
    }
  }
}

export const canvas2DRenderer = new Canvas2DRenderer();
