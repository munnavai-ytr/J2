import type {
  AspectRatio,
  ReferenceStyleProfile,
  ScenePlanItem,
  VideoStyle,
} from '@/lib/types';
import {
  clamp01,
  easeInOutCubic,
  easeOutBackSoft,
  easeOutCubic,
  easeOutQuart,
  hashStringSeed,
  resolveStyleTheme,
  seededUnit,
  staggerProgress,
  type StyleTheme,
} from './styles';
import {
  drawHighlightedLine,
  fitTextBlock,
  formatBengaliNumber,
  resolveCanvasFontStacks,
} from './text';
import type { Canvas2DContext } from './types';

export interface TemplateDrawContext {
  ctx: Canvas2DContext;
  scene: ScenePlanItem;
  sceneIndex: number;
  style: VideoStyle;
  styleProfile?: ReferenceStyleProfile;
  aspect: AspectRatio;
  width: number;
  height: number;
  localTime: number;
  globalTime: number;
  smartText: boolean;
  subtitles: boolean;
}

interface SafeFrame {
  padX: number;
  padY: number;
  contentX: number;
  contentY: number;
  contentW: number;
  contentH: number;
  minDim: number;
  centerX: number;
  centerY: number;
}

function computeSafeFrame(
  width: number,
  height: number,
  aspect: AspectRatio,
  reserveSubtitleBand: boolean
): SafeFrame {
  const padX = width * (aspect === '16:9' ? 0.095 : 0.085);
  const padTop = height * (aspect === '9:16' ? 0.11 : 0.095);
  const padBottom =
    height * (aspect === '9:16' ? 0.11 : 0.095) +
    (reserveSubtitleBand ? height * 0.11 : 0);

  return {
    padX,
    padY: padTop,
    contentX: padX,
    contentY: padTop,
    contentW: width - padX * 2,
    contentH: height - padTop - padBottom,
    minDim: Math.min(width, height),
    centerX: width / 2,
    centerY: padTop + (height - padTop - padBottom) / 2,
  };
}

function drawBackdropAndParticles(params: TemplateDrawContext, theme: StyleTheme): void {
  const { ctx, scene, sceneIndex, width, height, localTime, globalTime } = params;
  const { background } = scene;
  const seed = hashStringSeed(scene.id) ^ (sceneIndex * 997);

  // Layer 1: Base background (apply extracted ReferenceStyleProfile palette when active)
  const primary = params.styleProfile
    ? theme.bgPrimary
    : background.primary || theme.bgPrimary;
  const secondary = params.styleProfile
    ? theme.bgSecondary
    : background.secondary || theme.bgSecondary;
  const accent = params.styleProfile
    ? theme.accent
    : background.accent || theme.accent;

  if (background.kind === 'solid') {
    ctx.fillStyle = primary;
    ctx.fillRect(0, 0, width, height);
  } else if (background.kind === 'radial') {
    const driftX = Math.sin(globalTime * 0.55) * width * 0.06;
    const driftY = Math.cos(globalTime * 0.42) * height * 0.05;
    const grad = ctx.createRadialGradient(
      width * 0.5 + driftX,
      height * 0.42 + driftY,
      width * 0.05,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.85
    );
    grad.addColorStop(0, secondary);
    grad.addColorStop(1, primary);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  } else {
    const grad = ctx.createLinearGradient(0, 0, width * 0.8, height);
    grad.addColorStop(0, primary);
    grad.addColorStop(1, secondary);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);
  }

  // Layer 2: Parallax accent glow orbs
  ctx.save();
  const orb1X = width * (0.22 + 0.08 * Math.sin(globalTime * 0.4 + sceneIndex));
  const orb1Y = height * (0.25 + 0.06 * Math.cos(globalTime * 0.35));
  const orb1R = Math.min(width, height) * 0.52;
  const orbGrad1 = ctx.createRadialGradient(orb1X, orb1Y, 0, orb1X, orb1Y, orb1R);
  orbGrad1.addColorStop(0, theme.accentSoft);
  orbGrad1.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = orbGrad1;
  ctx.fillRect(0, 0, width, height);

  const orb2X = width * (0.78 - 0.07 * Math.cos(globalTime * 0.32));
  const orb2Y = height * (0.76 - 0.05 * Math.sin(globalTime * 0.45));
  const orb2R = Math.min(width, height) * 0.46;
  const orbGrad2 = ctx.createRadialGradient(orb2X, orb2Y, 0, orb2X, orb2Y, orb2R);
  orbGrad2.addColorStop(0, theme.id === 'Bold' ? 'rgba(251, 191, 36, 0.12)' : theme.accentSoft);
  orbGrad2.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = orbGrad2;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();

  // Layer 3: Style-specific structural motif
  ctx.save();
  if (theme.id === 'Minimal' || theme.id === 'Explainer') {
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
    ctx.lineWidth = 1;
    const step = Math.round(Math.min(width, height) * 0.11);
    const parallaxOffset = (localTime * 14) % step;
    for (let x = -step + parallaxOffset; x < width + step; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = 0; y < height; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }
  } else if (theme.id === 'Bold') {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.03)';
    ctx.translate(width * 0.5, height * 0.5);
    ctx.rotate(-0.22);
    ctx.fillRect(-width, -height * 0.08, width * 2, height * 0.16);
  }
  ctx.restore();

  // Layer 4: Deterministic seeded subtle floating particles
  ctx.save();
  for (let i = 0; i < theme.particleCount; i++) {
    const baseX = seededUnit(seed, i * 3 + 1);
    const baseY = seededUnit(seed, i * 3 + 2);
    const speed = 0.03 + seededUnit(seed, i * 3 + 3) * 0.05;
    const radius =
      Math.max(1.5, Math.min(width, height) * (0.0022 + seededUnit(seed, i + 40) * 0.0038));

    const px = ((baseX + globalTime * speed * 0.35) % 1.08 - 0.04) * width;
    const py =
      ((baseY - globalTime * speed + Math.sin(globalTime * 0.9 + i) * 0.015 + 1.2) % 1.08 -
        0.04) *
      height;

    const twinkle = 0.45 + 0.55 * Math.sin(globalTime * 2.1 + i * 1.7);
    ctx.globalAlpha = twinkle * 0.75;
    ctx.fillStyle = i % 4 === 0 ? accent : theme.particleColor;
    ctx.beginPath();
    ctx.arc(px, py, radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // Layer 5: Cinematic vignette & subtle edge framing
  if (theme.vignetteStrength > 0) {
    ctx.save();
    const vig = ctx.createRadialGradient(
      width * 0.5,
      height * 0.5,
      Math.min(width, height) * 0.25,
      width * 0.5,
      height * 0.5,
      Math.max(width, height) * 0.78
    );
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, `rgba(0,0,0,${theme.vignetteStrength})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);

    if (theme.id === 'Cinematic') {
      const barH = Math.round(height * 0.032);
      ctx.fillStyle = 'rgba(0,0,0,0.55)';
      ctx.fillRect(0, 0, width, barH);
      ctx.fillRect(0, height - barH, width, barH);
    }
    ctx.restore();
  }
}

function drawOptionalSubtitle(
  params: TemplateDrawContext,
  theme: StyleTheme
): void {
  if (!params.subtitles) return;
  const { ctx, scene, width, height, localTime } = params;
  const text = (scene.texts.subtitle || scene.texts.headline || '').trim();
  if (!text) return;

  const stacks = resolveCanvasFontStacks();
  const minDim = Math.min(width, height);
  const maxW = width * 0.82;
  const fontSize = Math.max(15, Math.round(minDim * 0.028));
  const enter = easeOutCubic(staggerProgress(localTime, 0.15, 0.35));

  ctx.save();
  ctx.globalAlpha = enter;
  ctx.font = `500 ${fontSize}px ${stacks.sans}`;
  const display = text.length > 74 ? `${text.slice(0, 74).trim()}...` : text;
  const measured = Math.min(maxW, ctx.measureText(display).width + fontSize * 1.4);
  const pillH = fontSize * 1.9;
  const pillX = (width - measured) / 2;
  const pillY = height - height * 0.08 - pillH / 2;

  ctx.fillStyle = 'rgba(10, 12, 18, 0.78)';
  ctx.beginPath();
  ctx.roundRect(pillX, pillY, measured, pillH, pillH * 0.35);
  ctx.fill();

  ctx.strokeStyle = 'rgba(255, 255, 255, 0.12)';
  ctx.lineWidth = 1;
  ctx.stroke();

  ctx.fillStyle = theme.textPrimary;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(display, width / 2, pillY + pillH / 2 + 1, maxW - fontSize * 0.6);
  ctx.restore();
}

function drawKineticTitle(
  params: TemplateDrawContext,
  theme: StyleTheme,
  frame: SafeFrame
): void {
  const { ctx, scene, localTime, smartText } = params;
  const stacks = resolveCanvasFontStacks();
  const snap = theme.motionSnappiness;

  const headlineLayout = fitTextBlock(ctx, scene.texts.headline, {
    maxWidth: frame.contentW,
    maxHeight: frame.contentH * 0.56,
    maxFontSize: frame.minDim * 0.088,
    minFontSize: frame.minDim * 0.044,
    fontWeight: 700,
    fontFamily: stacks.sans,
    lineHeightMultiplier: 1.28,
  });

  const subtitleText = scene.texts.subtitle ?? '';
  const subtitleLayout = subtitleText
    ? fitTextBlock(ctx, subtitleText, {
        maxWidth: frame.contentW * 0.9,
        maxHeight: frame.contentH * 0.24,
        maxFontSize: frame.minDim * 0.042,
        minFontSize: frame.minDim * 0.028,
        fontWeight: 400,
        fontFamily: stacks.sans,
        lineHeightMultiplier: 1.38,
      })
    : null;

  const gapBetween = frame.minDim * 0.04;
  const accentRuleHeight = Math.max(3, Math.round(frame.minDim * 0.006));
  const totalBlockHeight =
    headlineLayout.totalHeight +
    accentRuleHeight +
    gapBetween +
    (subtitleLayout ? subtitleLayout.totalHeight + gapBetween * 0.6 : 0);

  let cursorY = frame.centerY - totalBlockHeight / 2 + headlineLayout.fontSize * 0.85;

  // Staggered headline lines
  ctx.save();
  ctx.font = `700 ${headlineLayout.fontSize}px ${stacks.sans}`;
  ctx.textBaseline = 'alphabetic';

  headlineLayout.lines.forEach((line, i) => {
    const p = easeOutCubic(staggerProgress(localTime, i * (0.12 / snap), 0.48 / snap));
    const offsetY = (1 - p) * frame.minDim * 0.045;
    ctx.save();
    ctx.globalAlpha = p;
    drawHighlightedLine(ctx, line, frame.centerX, cursorY + offsetY, {
      align: 'center',
      baseColor: theme.textPrimary,
      highlightColor: theme.highlightColor,
      highlightBg: theme.accentSoft,
      highlightWords: scene.highlightWords,
      enableHighlight: smartText,
      fontSize: headlineLayout.fontSize,
      fontWeight: 700,
      fontFamily: stacks.sans,
      maxWidth: frame.contentW,
    });
    ctx.restore();
    cursorY += headlineLayout.lineHeight;
  });

  // Animated accent bar
  const barProgress = easeOutQuart(
    staggerProgress(localTime, 0.2 / snap, 0.55 / snap)
  );
  const barFullW = Math.min(frame.contentW * 0.34, frame.minDim * 0.26);
  const barW = barFullW * barProgress;
  const barY = cursorY - headlineLayout.lineHeight * 0.2 + gapBetween * 0.35;

  ctx.fillStyle = theme.accent;
  ctx.beginPath();
  ctx.roundRect(
    frame.centerX - barW / 2,
    barY,
    Math.max(0, barW),
    accentRuleHeight,
    accentRuleHeight / 2
  );
  ctx.fill();

  // Subtitle fade-slide
  if (subtitleLayout) {
    let subY = barY + accentRuleHeight + gapBetween * 0.85 + subtitleLayout.fontSize * 0.8;
    const subP = easeOutCubic(
      staggerProgress(localTime, 0.35 / snap, 0.5 / snap)
    );
    const subOffsetY = (1 - subP) * frame.minDim * 0.03;

    ctx.globalAlpha = subP;
    ctx.font = `400 ${subtitleLayout.fontSize}px ${stacks.sans}`;
    ctx.fillStyle = theme.textSecondary;
    ctx.textAlign = 'center';

    for (const line of subtitleLayout.lines) {
      ctx.fillText(line, frame.centerX, subY + subOffsetY);
      subY += subtitleLayout.lineHeight;
    }
  }

  ctx.restore();
}

function drawBulletList(
  params: TemplateDrawContext,
  theme: StyleTheme,
  frame: SafeFrame
): void {
  const { ctx, scene, localTime, smartText } = params;
  const stacks = resolveCanvasFontStacks();
  const snap = theme.motionSnappiness;

  const headerLayout = fitTextBlock(ctx, scene.texts.headline, {
    maxWidth: frame.contentW,
    maxHeight: frame.contentH * 0.22,
    maxFontSize: frame.minDim * 0.064,
    minFontSize: frame.minDim * 0.038,
    fontWeight: 700,
    fontFamily: stacks.sans,
    lineHeightMultiplier: 1.25,
  });

  const items = (scene.texts.items ?? []).slice(0, 4);
  const itemCount = Math.max(1, items.length);
  const listTop = frame.contentY + headerLayout.totalHeight + frame.minDim * 0.06;
  const availableListH = frame.contentH - (listTop - frame.contentY);
  const rowGap = frame.minDim * 0.025;
  const cardH = Math.min(
    frame.minDim * 0.145,
    (availableListH - rowGap * (itemCount - 1)) / itemCount
  );

  // Header
  ctx.save();
  const headP = easeOutCubic(staggerProgress(localTime, 0, 0.42 / snap));
  ctx.globalAlpha = headP;
  ctx.font = `700 ${headerLayout.fontSize}px ${stacks.sans}`;
  let hy = frame.contentY + headerLayout.fontSize * 0.85 + (1 - headP) * 16;
  for (const line of headerLayout.lines) {
    drawHighlightedLine(ctx, line, frame.contentX, hy, {
      align: 'left',
      baseColor: theme.textPrimary,
      highlightColor: theme.highlightColor,
      highlightBg: theme.accentSoft,
      highlightWords: scene.highlightWords,
      enableHighlight: smartText,
      fontSize: headerLayout.fontSize,
      fontWeight: 700,
      fontFamily: stacks.sans,
      maxWidth: frame.contentW,
    });
    hy += headerLayout.lineHeight;
  }
  ctx.restore();

  // Staggered Bullet Cards
  const cardRadius = Math.round(frame.minDim * 0.026 * theme.cornerRadiusFactor);
  const itemFontSize = Math.max(
    14,
    Math.min(Math.round(cardH * 0.34), Math.round(frame.minDim * 0.04))
  );

  items.forEach((item, index) => {
    const p = easeOutCubic(
      staggerProgress(localTime, (0.18 + index * 0.22) / snap, 0.45 / snap)
    );
    const slideX = (1 - p) * frame.minDim * 0.07;
    const y = listTop + index * (cardH + rowGap);

    ctx.save();
    ctx.globalAlpha = p;
    ctx.translate(slideX, 0);

    ctx.fillStyle = theme.surface;
    ctx.beginPath();
    ctx.roundRect(frame.contentX, y, frame.contentW, cardH, cardRadius);
    ctx.fill();

    ctx.strokeStyle = theme.surfaceBorder;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    // Index badge inside row
    const badgeSize = Math.round(cardH * 0.52);
    const badgeX = frame.contentX + cardH * 0.26;
    const badgeY = y + (cardH - badgeSize) / 2;

    ctx.fillStyle = theme.accentSoft;
    ctx.beginPath();
    ctx.roundRect(badgeX, badgeY, badgeSize, badgeSize, badgeSize * 0.32);
    ctx.fill();

    ctx.fillStyle = theme.highlightColor;
    ctx.font = `700 ${Math.round(badgeSize * 0.48)}px ${stacks.sans}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(
      formatBengaliNumber(index + 1),
      badgeX + badgeSize / 2,
      badgeY + badgeSize / 2 + 1
    );

    // Bullet text wrapped safely inside card
    const textX = badgeX + badgeSize + frame.minDim * 0.028;
    const textMaxW = frame.contentX + frame.contentW - textX - cardH * 0.22;
    const layout = fitTextBlock(ctx, item, {
      maxWidth: textMaxW,
      maxHeight: cardH * 0.78,
      maxFontSize: itemFontSize,
      minFontSize: Math.max(12, Math.round(itemFontSize * 0.72)),
      fontWeight: 500,
      fontFamily: stacks.sans,
      lineHeightMultiplier: 1.22,
    });

    ctx.font = `500 ${layout.fontSize}px ${stacks.sans}`;
    ctx.textBaseline = 'alphabetic';
    let textY =
      y + (cardH - layout.totalHeight) / 2 + layout.fontSize * 0.85;

    for (const line of layout.lines.slice(0, 2)) {
      drawHighlightedLine(ctx, line, textX, textY, {
        align: 'left',
        baseColor: theme.textPrimary,
        highlightColor: theme.highlightColor,
        highlightWords: scene.highlightWords,
        enableHighlight: smartText,
        fontSize: layout.fontSize,
        fontWeight: 500,
        fontFamily: stacks.sans,
        maxWidth: textMaxW,
      });
      textY += layout.lineHeight;
    }

    ctx.restore();
  });
}

function drawBigNumber(
  params: TemplateDrawContext,
  theme: StyleTheme,
  frame: SafeFrame
): void {
  const { ctx, scene, localTime, smartText } = params;
  const stacks = resolveCanvasFontStacks();
  const snap = theme.motionSnappiness;

  const targetValue = scene.texts.metricValue ?? 100;
  const prefix = scene.texts.metricPrefix ?? '';
  const suffix = scene.texts.metricSuffix ?? '';

  const countP = easeOutQuart(staggerProgress(localTime, 0.08, 1.35 / snap));
  const displayValue = targetValue * countP;
  const numberLabel = `${prefix}${formatBengaliNumber(displayValue)}${suffix}`;

  const ringRadius = frame.minDim * 0.24;
  const ringCenterY = frame.centerY - frame.minDim * 0.08;

  ctx.save();
  // Background ring
  ctx.strokeStyle = theme.surfaceBorder;
  ctx.lineWidth = Math.max(4, frame.minDim * 0.012);
  ctx.beginPath();
  ctx.arc(frame.centerX, ringCenterY, ringRadius, 0, Math.PI * 2);
  ctx.stroke();

  // Animated progress arc
  ctx.strokeStyle = theme.accent;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.arc(
    frame.centerX,
    ringCenterY,
    ringRadius,
    -Math.PI / 2,
    -Math.PI / 2 + Math.PI * 2 * Math.max(0.04, countP * 0.88)
  );
  ctx.stroke();

  // Big counter text auto-fitted inside ring + margin
  const numScale = easeOutBackSoft(staggerProgress(localTime, 0.04, 0.5 / snap));
  ctx.save();
  ctx.translate(frame.centerX, ringCenterY);
  ctx.scale(0.88 + 0.12 * numScale, 0.88 + 0.12 * numScale);
  ctx.globalAlpha = clamp01(countP * 2.4);

  let numFontSize = Math.round(frame.minDim * 0.135);
  ctx.font = `700 ${numFontSize}px ${stacks.display}`;
  const maxNumberW = frame.contentW * 0.85;
  while (ctx.measureText(numberLabel).width > maxNumberW && numFontSize > 24) {
    numFontSize -= 3;
    ctx.font = `700 ${numFontSize}px ${stacks.display}`;
  }

  ctx.fillStyle = theme.textPrimary;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(numberLabel, 0, 2);
  ctx.restore();

  // Supporting headline below ring
  const labelTop = ringCenterY + ringRadius + frame.minDim * 0.075;
  const labelMaxH = frame.contentY + frame.contentH - labelTop;
  const headlineLayout = fitTextBlock(ctx, scene.texts.headline, {
    maxWidth: frame.contentW,
    maxHeight: Math.max(40, labelMaxH * 0.65),
    maxFontSize: frame.minDim * 0.058,
    minFontSize: frame.minDim * 0.032,
    fontWeight: 600,
    fontFamily: stacks.sans,
    lineHeightMultiplier: 1.3,
  });

  const textP = easeOutCubic(staggerProgress(localTime, 0.25 / snap, 0.45 / snap));
  ctx.globalAlpha = textP;
  ctx.font = `600 ${headlineLayout.fontSize}px ${stacks.sans}`;
  let ly = labelTop + headlineLayout.fontSize * 0.75 + (1 - textP) * 14;
  for (const line of headlineLayout.lines) {
    drawHighlightedLine(ctx, line, frame.centerX, ly, {
      align: 'center',
      baseColor: theme.textPrimary,
      highlightColor: theme.highlightColor,
      highlightBg: theme.accentSoft,
      highlightWords: scene.highlightWords,
      enableHighlight: smartText,
      fontSize: headlineLayout.fontSize,
      fontWeight: 600,
      fontFamily: stacks.sans,
      maxWidth: frame.contentW,
    });
    ly += headlineLayout.lineHeight;
  }

  if (scene.texts.subtitle) {
    const subSize = Math.max(14, Math.round(headlineLayout.fontSize * 0.64));
    ctx.font = `400 ${subSize}px ${stacks.sans}`;
    ctx.fillStyle = theme.textSecondary;
    ctx.textAlign = 'center';
    ctx.fillText(
      scene.texts.subtitle,
      frame.centerX,
      ly + frame.minDim * 0.015,
      frame.contentW
    );
  }

  ctx.restore();
}

function drawQuote(
  params: TemplateDrawContext,
  theme: StyleTheme,
  frame: SafeFrame
): void {
  const { ctx, scene, localTime, smartText } = params;
  const stacks = resolveCanvasFontStacks();
  const snap = theme.motionSnappiness;

  const quoteLayout = fitTextBlock(ctx, scene.texts.headline, {
    maxWidth: frame.contentW * 0.92,
    maxHeight: frame.contentH * 0.54,
    maxFontSize: frame.minDim * 0.068,
    minFontSize: frame.minDim * 0.034,
    fontWeight: 600,
    fontFamily: stacks.sans,
    lineHeightMultiplier: 1.36,
  });

  const markSize = Math.round(frame.minDim * 0.12);
  const blockH =
    markSize * 0.55 +
    quoteLayout.totalHeight +
    (scene.texts.quoteAuthor ? frame.minDim * 0.09 : 0);

  let y = frame.centerY - blockH / 2;

  ctx.save();
  // Typographic quote mark
  const markP = easeOutCubic(staggerProgress(localTime, 0, 0.35 / snap));
  ctx.globalAlpha = markP * 0.85;
  ctx.fillStyle = theme.accent;
  ctx.font = `700 ${markSize}px ${stacks.display}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('“', frame.centerX, y - markSize * 0.15);

  y += markSize * 0.62 + quoteLayout.fontSize * 0.75;

  // Staggered quote lines
  ctx.font = `600 ${quoteLayout.fontSize}px ${stacks.sans}`;
  ctx.textBaseline = 'alphabetic';
  quoteLayout.lines.forEach((line, idx) => {
    const p = easeOutCubic(staggerProgress(localTime, (0.1 + idx * 0.11) / snap, 0.45 / snap));
    ctx.save();
    ctx.globalAlpha = p;
    drawHighlightedLine(ctx, line, frame.centerX, y + (1 - p) * 12, {
      align: 'center',
      baseColor: theme.textPrimary,
      highlightColor: theme.highlightColor,
      highlightBg: theme.accentSoft,
      highlightWords: scene.highlightWords,
      enableHighlight: smartText,
      fontSize: quoteLayout.fontSize,
      fontWeight: 600,
      fontFamily: stacks.sans,
      maxWidth: frame.contentW * 0.92,
    });
    ctx.restore();
    y += quoteLayout.lineHeight;
  });

  // Author attribution
  if (scene.texts.quoteAuthor) {
    const authP = easeOutCubic(staggerProgress(localTime, 0.38 / snap, 0.45 / snap));
    const lineW = Math.min(frame.minDim * 0.14, frame.contentW * 0.25) * authP;

    ctx.globalAlpha = authP;
    ctx.fillStyle = theme.accent;
    ctx.fillRect(frame.centerX - lineW / 2, y + frame.minDim * 0.015, lineW, 2);

    const authSize = Math.max(14, Math.round(frame.minDim * 0.032));
    ctx.font = `500 ${authSize}px ${stacks.sans}`;
    ctx.fillStyle = theme.textSecondary;
    ctx.textAlign = 'center';
    ctx.fillText(
      scene.texts.quoteAuthor,
      frame.centerX,
      y + frame.minDim * 0.055,
      frame.contentW
    );
  }

  ctx.restore();
}

function drawBarChart(
  params: TemplateDrawContext,
  theme: StyleTheme,
  frame: SafeFrame
): void {
  const { ctx, scene, localTime, smartText } = params;
  const stacks = resolveCanvasFontStacks();
  const snap = theme.motionSnappiness;

  const headerLayout = fitTextBlock(ctx, scene.texts.headline, {
    maxWidth: frame.contentW,
    maxHeight: frame.contentH * 0.22,
    maxFontSize: frame.minDim * 0.062,
    minFontSize: frame.minDim * 0.036,
    fontWeight: 700,
    fontFamily: stacks.sans,
    lineHeightMultiplier: 1.25,
  });

  ctx.save();
  const headP = easeOutCubic(staggerProgress(localTime, 0, 0.4 / snap));
  ctx.globalAlpha = headP;
  ctx.font = `700 ${headerLayout.fontSize}px ${stacks.sans}`;
  let hy = frame.contentY + headerLayout.fontSize * 0.85 + (1 - headP) * 14;
  for (const line of headerLayout.lines) {
    drawHighlightedLine(ctx, line, frame.contentX, hy, {
      align: 'left',
      baseColor: theme.textPrimary,
      highlightColor: theme.highlightColor,
      highlightBg: theme.accentSoft,
      highlightWords: scene.highlightWords,
      enableHighlight: smartText,
      fontSize: headerLayout.fontSize,
      fontWeight: 700,
      fontFamily: stacks.sans,
      maxWidth: frame.contentW,
    });
    hy += headerLayout.lineHeight;
  }
  ctx.restore();

  const bars = (scene.texts.bars ?? []).slice(0, 5);
  if (bars.length === 0) return;

  const chartTop = frame.contentY + headerLayout.totalHeight + frame.minDim * 0.065;
  const chartH = frame.contentH - (chartTop - frame.contentY);
  const maxVal = Math.max(100, ...bars.map((b) => b.value));
  const rowGap = frame.minDim * 0.032;
  const rowH = Math.min(
    frame.minDim * 0.145,
    (chartH - rowGap * (bars.length - 1)) / bars.length
  );
  const labelFontSize = Math.max(14, Math.round(frame.minDim * 0.034));
  const barTrackH = Math.max(14, Math.round(rowH * 0.36));

  bars.forEach((bar, index) => {
    const enterP = easeOutCubic(
      staggerProgress(localTime, (0.14 + index * 0.16) / snap, 0.42 / snap)
    );
    const growP = easeOutQuart(
      staggerProgress(localTime, (0.2 + index * 0.16) / snap, 0.85 / snap)
    );
    const y = chartTop + index * (rowH + rowGap);

    ctx.save();
    ctx.globalAlpha = enterP;

    // Label & value row
    ctx.font = `500 ${labelFontSize}px ${stacks.sans}`;
    ctx.fillStyle = theme.textPrimary;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    ctx.fillText(bar.label, frame.contentX, y + labelFontSize * 0.9, frame.contentW * 0.72);

    const animatedVal = Math.round(bar.value * growP);
    ctx.font = `700 ${labelFontSize}px ${stacks.display}`;
    ctx.fillStyle = index === bars.length - 1 ? theme.highlightColor : theme.textSecondary;
    ctx.textAlign = 'right';
    ctx.fillText(`${formatBengaliNumber(animatedVal)}%`, frame.contentX + frame.contentW, y + labelFontSize * 0.9);

    // Track
    const trackY = y + labelFontSize * 1.25;
    const radius = barTrackH / 2;
    ctx.fillStyle = theme.surface;
    ctx.beginPath();
    ctx.roundRect(frame.contentX, trackY, frame.contentW, barTrackH, radius);
    ctx.fill();

    // Filled Bar
    const fillW = Math.max(barTrackH, frame.contentW * (bar.value / maxVal) * growP);
    const isTop = index === bars.length - 1;
    const barGrad = ctx.createLinearGradient(
      frame.contentX,
      trackY,
      frame.contentX + fillW,
      trackY
    );
    barGrad.addColorStop(0, isTop ? theme.accent : 'rgba(161, 167, 184, 0.55)');
    barGrad.addColorStop(1, isTop ? theme.highlightColor : 'rgba(161, 167, 184, 0.82)');

    ctx.fillStyle = barGrad;
    ctx.beginPath();
    ctx.roundRect(frame.contentX, trackY, fillW, barTrackH, radius);
    ctx.fill();

    ctx.restore();
  });
}

function drawOutro(
  params: TemplateDrawContext,
  theme: StyleTheme,
  frame: SafeFrame
): void {
  const { ctx, scene, localTime, smartText } = params;
  const stacks = resolveCanvasFontStacks();
  const snap = theme.motionSnappiness;

  const haloP = easeInOutCubic(staggerProgress(localTime, 0, 0.7 / snap));
  const titleP = easeOutBackSoft(staggerProgress(localTime, 0.08, 0.55 / snap));
  const subP = easeOutCubic(staggerProgress(localTime, 0.25, 0.5 / snap));

  ctx.save();
  // Expanding halo rings
  const ringR = frame.minDim * (0.18 + 0.06 * haloP);
  ctx.strokeStyle = theme.accentSoft;
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.65 * haloP;
  ctx.beginPath();
  ctx.arc(frame.centerX, frame.centerY - frame.minDim * 0.04, ringR, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = theme.surfaceBorder;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(
    frame.centerX,
    frame.centerY - frame.minDim * 0.04,
    ringR * 1.32,
    0,
    Math.PI * 2
  );
  ctx.stroke();
  ctx.restore();

  const headlineLayout = fitTextBlock(ctx, scene.texts.headline, {
    maxWidth: frame.contentW,
    maxHeight: frame.contentH * 0.36,
    maxFontSize: frame.minDim * 0.092,
    minFontSize: frame.minDim * 0.045,
    fontWeight: 700,
    fontFamily: stacks.display,
    lineHeightMultiplier: 1.24,
  });

  ctx.save();
  ctx.translate(frame.centerX, frame.centerY - frame.minDim * 0.03);
  const scale = 0.92 + 0.08 * titleP;
  ctx.scale(scale, scale);
  ctx.globalAlpha = clamp01(titleP);
  ctx.font = `700 ${headlineLayout.fontSize}px ${stacks.display}`;
  ctx.textBaseline = 'alphabetic';

  let y =
    -headlineLayout.totalHeight / 2 + headlineLayout.fontSize * 0.8;
  for (const line of headlineLayout.lines) {
    drawHighlightedLine(ctx, line, 0, y, {
      align: 'center',
      baseColor: theme.textPrimary,
      highlightColor: theme.highlightColor,
      highlightBg: theme.accentSoft,
      highlightWords: scene.highlightWords,
      enableHighlight: smartText,
      fontSize: headlineLayout.fontSize,
      fontWeight: 700,
      fontFamily: stacks.display,
      maxWidth: frame.contentW,
    });
    y += headlineLayout.lineHeight;
  }
  ctx.restore();

  if (scene.texts.subtitle) {
    const subLayout = fitTextBlock(ctx, scene.texts.subtitle, {
      maxWidth: frame.contentW * 0.86,
      maxHeight: frame.contentH * 0.2,
      maxFontSize: frame.minDim * 0.04,
      minFontSize: frame.minDim * 0.026,
      fontWeight: 400,
      fontFamily: stacks.sans,
      lineHeightMultiplier: 1.35,
    });

    ctx.save();
    ctx.globalAlpha = subP;
    ctx.font = `400 ${subLayout.fontSize}px ${stacks.sans}`;
    ctx.fillStyle = theme.textSecondary;
    ctx.textAlign = 'center';
    let sy =
      frame.centerY +
      headlineLayout.totalHeight * 0.5 +
      frame.minDim * 0.045 +
      (1 - subP) * 10;
    for (const line of subLayout.lines) {
      ctx.fillText(line, frame.centerX, sy);
      sy += subLayout.lineHeight;
    }
    ctx.restore();
  }
}

export function renderSingleScene(params: TemplateDrawContext): void {
  const theme = resolveStyleTheme(params.style, params.styleProfile);
  const frame = computeSafeFrame(
    params.width,
    params.height,
    params.aspect,
    params.subtitles
  );

  drawBackdropAndParticles(params, theme);

  switch (params.scene.template) {
    case 'kinetic_title':
      drawKineticTitle(params, theme, frame);
      break;
    case 'bullet_list':
      drawBulletList(params, theme, frame);
      break;
    case 'big_number':
      drawBigNumber(params, theme, frame);
      break;
    case 'quote':
      drawQuote(params, theme, frame);
      break;
    case 'bar_chart':
      drawBarChart(params, theme, frame);
      break;
    case 'outro':
      drawOutro(params, theme, frame);
      break;
    default:
      drawKineticTitle(params, theme, frame);
      break;
  }

  drawOptionalSubtitle(params, theme);
}
