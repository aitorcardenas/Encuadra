function drawCornerBrackets(ctx, x, y, w, h, len, color, lineWidth = 2.5) {
  const l = Math.min(len, w * 0.35, h * 0.35);
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();

  // Top-left
  ctx.moveTo(x, y + l);
  ctx.lineTo(x, y);
  ctx.lineTo(x + l, y);

  // Top-right
  ctx.moveTo(x + w - l, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + l);

  // Bottom-right
  ctx.moveTo(x + w, y + h - l);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + w - l, y + h);

  // Bottom-left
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

/**
 * Renders viewfinder overlays: Pro mask, rule of thirds, horizon level, face box, ghost box & arrow.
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

  // Pro Mode darkened outer crop + focal frame border
  if (state.isProMode) {
    ctx.save();
    ctx.fillStyle = 'rgba(6, 11, 23, 0.68)';
    ctx.beginPath();
    ctx.rect(0, 0, cssW, cssH);
    ctx.rect(frameRect.x, frameRect.y, frameRect.w, frameRect.h);
    ctx.fill('evenodd');

    ctx.strokeStyle = state.isPerfectLocked ? '#22C55E' : 'rgba(35, 181, 242, 0.7)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(frameRect.x, frameRect.y, frameRect.w, frameRect.h);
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
    }
    ctx.restore();
  }

  drawRuleOfThirds(ctx, frameRect);
  drawHorizonIndicator(ctx, frameRect, state.horizon);

  const subject = state.subject || state.face;
  const ghost = state.ghost;

  // Target Ghost Box + Guidance Arrow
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

  // Detected Main Subject (Face or Scene Focal Object)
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
