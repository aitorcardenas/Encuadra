function drawCornerBrackets(ctx, x, y, w, h, len, color, lineWidth = 2.5) {
  const l = Math.min(len, w * 0.35, h * 0.35);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();

  ctx.moveTo(x, y + l);
  ctx.lineTo(x, y);
  ctx.lineTo(x + l, y);

  ctx.moveTo(x + w - l, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + l);

  ctx.moveTo(x + w, y + h - l);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w - l, y + h);

  ctx.moveTo(x + l, y + h);
  ctx.lineTo(x, y + h);
  ctx.lineTo(x, y + h - l);

  ctx.stroke();
  ctx.restore();
}

function drawArrow(ctx, fromX, fromY, toX, toY, color) {
  const dx = toX - fromX;
  const dy = toY - fromY;
  const dist = Math.hypot(dx, dy);
  if (dist < 14) return;

  const angle = Math.atan2(dy, dx);
  const headLen = Math.min(14, dist * 0.32);

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 3;
  ctx.lineCap = 'round';

  ctx.beginPath();
  ctx.moveTo(fromX, fromY);
  ctx.lineTo(toX, toY);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(toX, toY);
  ctx.lineTo(
    toX - headLen * Math.cos(angle - Math.PI / 6),
    toY - headLen * Math.sin(angle - Math.PI / 6)
  );
  ctx.lineTo(
    toX - headLen * Math.cos(angle + Math.PI / 6),
    toY - headLen * Math.sin(angle + Math.PI / 6)
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawRuleOfThirds(ctx, rect) {
  const { x, y, w, h } = rect;
  ctx.save();
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.22)';
  ctx.lineWidth = 1;

  for (const frac of [1 / 3, 2 / 3]) {
    const vx = x + w * frac;
    ctx.beginPath();
    ctx.moveTo(vx, y);
    ctx.lineTo(vx, y + h);
    ctx.stroke();

    const hy = y + h * frac;
    ctx.beginPath();
    ctx.moveTo(x, hy);
    ctx.lineTo(x + w, hy);
    ctx.stroke();
  }

  ctx.fillStyle = 'rgba(35, 181, 242, 0.45)';
  for (const fx of [1 / 3, 2 / 3]) {
    for (const fy of [1 / 3, 2 / 3]) {
      ctx.beginPath();
      ctx.arc(x + w * fx, y + h * fy, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawHorizonIndicator(ctx, rect, horizonState) {
  if (!horizonState || horizonState.status !== 'active' || !Number.isFinite(horizonState.tiltDeg)) {
    return;
  }

  const cx = rect.x + rect.w / 2;
  const cy = rect.y + rect.h / 2;
  const isLevel = Math.abs(horizonState.tiltDeg) <= 2.0;
  const color = isLevel ? '#22C55E' : 'rgba(255, 255, 255, 0.72)';
  const rad = (-horizonState.tiltDeg * Math.PI) / 180;
  const halfLen = Math.min(44, rect.w * 0.14);

  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(-halfLen - 10, 0);
  ctx.lineTo(-halfLen - 3, 0);
  ctx.moveTo(halfLen + 3, 0);
  ctx.lineTo(halfLen + 10, 0);
  ctx.stroke();

  ctx.rotate(rad);
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(-halfLen, 0);
  ctx.lineTo(-8, 0);
  ctx.moveTo(8, 0);
  ctx.lineTo(halfLen, 0);
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(0, 0, 3, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.restore();
}

function drawFramedTrackingOverlay(ctx, frameRect, framed) {
  const { scanState, targetBox, trackedBox, label } = framed;
  if (scanState !== 'tracking' && scanState !== 'ready') return;

  const isReady = scanState === 'ready';

  // 1. Fixed yellow rounded-corner destination rectangle
  if (targetBox) {
    const tx = frameRect.x + targetBox.x * frameRect.w;
    const ty = frameRect.y + targetBox.y * frameRect.h;
    const tw = targetBox.w * frameRect.w;
    const th = targetBox.h * frameRect.h;

    ctx.save();
    ctx.strokeStyle = isReady ? '#22C55E' : '#FACC15';
    ctx.lineWidth = isReady ? 3.5 : 2.5;
    ctx.fillStyle = isReady ? 'rgba(34, 197, 94, 0.12)' : 'rgba(250, 204, 21, 0.08)';
    ctx.beginPath();
    ctx.roundRect(tx, ty, tw, th, 16);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  // 2. Cross "+" following the real tracked motif + dashed line + measured label
  if (trackedBox) {
    const cx = frameRect.x + trackedBox.cx * frameRect.w;
    const cy = frameRect.y + trackedBox.cy * frameRect.h;
    const crossColor = isReady ? '#22C55E' : '#FFFFFF';

    ctx.save();
    ctx.strokeStyle = crossColor;
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - 12, cy);
    ctx.lineTo(cx + 12, cy);
    ctx.moveTo(cx, cy - 12);
    ctx.lineTo(cx, cy + 12);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, 4, 0, Math.PI * 2);
    ctx.fillStyle = isReady ? '#22C55E' : '#FACC15';
    ctx.fill();
    ctx.restore();

    if (label) {
      const placeLeft = cx > frameRect.x + frameRect.w * 0.52;
      const placeAbove = cy > frameRect.y + frameRect.h * 0.25;
      const arrowGlyph = placeLeft
        ? placeAbove ? '↘' : '↗'
        : placeAbove ? '↙' : '↖';
      const fullLabel = `${label} ${arrowGlyph}`;

      ctx.save();
      ctx.font = '700 12px system-ui, -apple-system, sans-serif';
      const textW = ctx.measureText(fullLabel).width;
      const pillW = textW + 18;
      const pillH = 26;

      const pillX = placeLeft
        ? Math.max(frameRect.x + 8, cx - pillW - 22)
        : Math.min(frameRect.x + frameRect.w - pillW - 8, cx + 22);
      const pillY = placeAbove
        ? Math.max(frameRect.y + 8, cy - pillH - 22)
        : Math.min(frameRect.y + frameRect.h - pillH - 8, cy + 22);

      const anchorX = placeLeft ? pillX + pillW : pillX;
      const anchorY = pillY + pillH / 2;

      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.85)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(anchorX, anchorY);
      ctx.lineTo(cx, cy);
      ctx.stroke();

      ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(10, 18, 36, 0.88)';
      ctx.strokeStyle = 'rgba(250, 204, 21, 0.65)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.roundRect(pillX, pillY, pillW, pillH, 999);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#FACC15';
      ctx.fillText(fullLabel, pillX + 9, pillY + 17);
      ctx.restore();
    }
  }
}

/**
 * Renders viewfinder overlays: aspect-ratio mask, Framed scan guides, or Pro/Test mode guides.
 */
export function renderOverlay(canvas, state) {
  const rect = canvas.getBoundingClientRect();
  const cssW = Math.round(rect.width);
  const cssH = Math.round(rect.height);
  if (!cssW || !cssH) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const targetW = Math.round(cssW * dpr);
  const targetH = Math.round(cssH * dpr);

  if (canvas.width !== targetW || canvas.height !== targetH) {
    canvas.width = targetW;
    canvas.height = targetH;
  }

  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);

  const frameRect = state.frameRect || { x: 0, y: 0, w: cssW, h: cssH };
  const hasAspectCrop =
    frameRect.x > 1 || frameRect.y > 1 || frameRect.w < cssW - 2 || frameRect.h < cssH - 2;

  // Mask outside active aspect format or Pro focal box
  if (state.isProMode || hasAspectCrop) {
    ctx.save();
    ctx.fillStyle = state.isProMode ? 'rgba(6, 11, 23, 0.68)' : 'rgba(6, 11, 23, 0.78)';
    ctx.beginPath();
    ctx.rect(0, 0, cssW, cssH);
    ctx.rect(frameRect.x, frameRect.y, frameRect.w, frameRect.h);
    ctx.fill('evenodd');

    ctx.strokeStyle = state.isPerfectLocked ? '#22C55E' : 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1;
    ctx.strokeRect(frameRect.x, frameRect.y, frameRect.w, frameRect.h);
    ctx.restore();
  }

  // Framed on-demand flow in Mobile Mode
  if (state.framed) {
    if (state.framed.scanState === 'tracking' || state.framed.scanState === 'ready') {
      drawRuleOfThirds(ctx, frameRect);
      drawHorizonIndicator(ctx, frameRect, state.horizon);
      drawFramedTrackingOverlay(ctx, frameRect, state.framed);
    }
    return;
  }

  if (state.isProMode) {
    drawCornerBrackets(
      ctx,
      frameRect.x,
      frameRect.y,
      frameRect.w,
      frameRect.h,
      16,
      state.isPerfectLocked ? '#22C55E' : '#23B5F2',
      3
    );

    if (state.focalMm) {
      ctx.save();
      const badge = `${state.focalMm} mm`;
      ctx.font = '700 12px system-ui, -apple-system, sans-serif';
      const tw = ctx.measureText(badge).width;
      const bx = frameRect.x + 10;
      const by = Math.max(8, frameRect.y + 10);
      ctx.fillStyle = 'rgba(10, 18, 36, 0.85)';
      ctx.beginPath();
      ctx.roundRect(bx, by, tw + 16, 24, 6);
      ctx.fill();
      ctx.fillStyle = '#23B5F2';
      ctx.fillText(badge, bx + 8, by + 16);

      if (state.proLensWarning) {
        const warnText = `Lente larga para ${state.focalMm} mm`;
        ctx.font = '600 11px system-ui, -apple-system, sans-serif';
        const ww = ctx.measureText(warnText).width;
        const wx = frameRect.x + 10;
        const wy = Math.min(frameRect.y + frameRect.h - 32, by + 30);
        ctx.fillStyle = 'rgba(120, 53, 15, 0.88)';
        ctx.beginPath();
        ctx.roundRect(wx, wy, ww + 14, 22, 6);
        ctx.fill();
        ctx.fillStyle = '#FDE68A';
        ctx.fillText(warnText, wx + 7, wy + 15);
      }
      ctx.restore();
    }
  }

  drawRuleOfThirds(ctx, frameRect);
  drawHorizonIndicator(ctx, frameRect, state.horizon);

  const subject = state.subject || state.face;
  const ghost = state.ghost;

  if (ghost) {
    const gx = frameRect.x + ghost.x * frameRect.w;
    const gy = frameRect.y + ghost.y * frameRect.h;
    const gw = ghost.w * frameRect.w;
    const gh = ghost.h * frameRect.h;

    ctx.save();
    ctx.setLineDash([6, 5]);
    ctx.strokeStyle = state.isPerfectLocked
      ? 'rgba(34, 197, 94, 0.7)'
      : 'rgba(35, 181, 242, 0.75)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(gx, gy, gw, gh, 10);
    ctx.stroke();
    ctx.restore();

    if (subject && !state.isPerfectLocked) {
      const fx = frameRect.x + subject.cx * frameRect.w;
      const fy = frameRect.y + subject.cy * frameRect.h;
      const gcx = gx + gw / 2;
      const gcy = gy + gh / 2;
      const normDist = Math.hypot(ghost.cx - subject.cx, ghost.cy - subject.cy);
      if (normDist > 0.045) {
        drawArrow(ctx, fx, fy, gcx, gcy, '#23B5F2');
      }
    }
  }

  if (subject) {
    const fx = frameRect.x + subject.x * frameRect.w;
    const fy = frameRect.y + subject.y * frameRect.h;
    const fw = subject.w * frameRect.w;
    const fh = subject.h * frameRect.h;

    const boxColor = state.isPerfectLocked ? '#22C55E' : '#FFFFFF';
    ctx.save();
    ctx.strokeStyle = state.isPerfectLocked
      ? 'rgba(34, 197, 94, 0.35)'
      : 'rgba(255, 255, 255, 0.25)';
    ctx.lineWidth = 1;
    ctx.strokeRect(fx, fy, fw, fh);
    ctx.restore();

    drawCornerBrackets(ctx, fx, fy, fw, fh, 14, boxColor, 3);
  }
}
