import type { RenderEngine, ScenePlan } from '@/lib/types';

export type Canvas2DContext =
  | CanvasRenderingContext2D
  | OffscreenCanvasRenderingContext2D;

export interface RenderOptions {
  width: number;
  height: number;
  smartText?: boolean;
  subtitles?: boolean;
}

export interface VideoRenderer {
  readonly id: RenderEngine;
  render(
    ctx: Canvas2DContext,
    plan: ScenePlan,
    timeSeconds: number,
    options: RenderOptions
  ): void;
}
