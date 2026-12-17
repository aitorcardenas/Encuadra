import { THRESHOLDS, WEIGHTS } from './config.js';

const POWER_POINTS = Object.freeze([
  { x: 1 / 3, y: 1 / 3 },
  { x: 2 / 3, y: 1 / 3 },
  { x: 1 / 3, y: 2 / 3 },
  { x: 2 / 3, y: 2 / 3 },
]);

export function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

export function getScoreColor(score) {
  if (score === null || score === undefined || !Number.isFinite(score)) {
    return 'neutral';
  }
  if (score < 5) return 'red';
  if (score <= 8) return 'yellow';
  return 'green';
}

export function computeTargetGhostBox(face, aspectRatio = 0.75) {
  const targetCx = face.cx <= 0.5 ? 1 / 3 : 2 / 3;
  const targetWidth = clamp(face.w, 0.18, 0.32);
  const targetHeight = clamp(targetWidth * aspectRatio, 0.12, 0.45);

  let targetCy = 1 / 3;
  let targetY = targetCy - targetHeight / 2;

  // Keep estimated top of head (0.30 * h above face box) inside [0.06, 0.14]
  let estimatedHeadTop = targetY - 0.30 * targetHeight;
  if (estimatedHeadTop < 0.06) {
    targetY += 0.06 - estimatedHeadTop;
    targetCy = targetY + targetHeight / 2;
  } else if (estimatedHeadTop > 0.14) {
    const shift = Math.min(estimatedHeadTop - 0.14, 0.08);
    targetY -= shift;
    targetCy = targetY + targetHeight / 2;
  }

  return {
    x: clamp(targetCx - targetWidth / 2, 0.02, 0.98 - targetWidth),
    y: clamp(targetY, 0.04, 0.96 - targetHeight),
    w: targetWidth,
    h: targetHeight,
    cx: targetCx,
    cy: targetCy,
  };
}

function scoreLight(light) {
  const { blownPct, crushedPct, meanLuma } = light;
  let score = WEIGHTS.light;

  if (blownPct > 3) {
    score -= clamp((blownPct - 3) / 22, 0, 1) * 1.2;
  }
  if (crushedPct > 5) {
    score -= clamp((crushedPct - 5) / 30, 0, 1) * 1.0;
  }
  if (meanLuma < 45) {
    score -= clamp((45 - meanLuma) / 35, 0, 1) * 0.6;
  } else if (meanLuma > 215) {
    score -= clamp((meanLuma - 215) / 35, 0, 1) * 0.6;
  }

  return clamp(score, 0, WEIGHTS.light);
}

function scoreSharpness(sharpness) {
  const v = sharpness.laplacianVar;
  return clamp((v - 25) / (140 - 25), 0, 1) * WEIGHTS.sharpness;
}

function scoreHorizon(horizonState) {
  if (!horizonState || horizonState.status !== 'active' || !Number.isFinite(horizonState.tiltDeg)) {
    return {
      key: 'horizon',
      label: 'Horizonte',
      available: false,
      score: null,
      max: WEIGHTS.horizon,
      detail: horizonState?.message || 'Sin sensor de orientación',
    };
  }

  const absTilt = Math.abs(horizonState.tiltDeg);
  const score =
    absTilt <= THRESHOLDS.horizonIdealDeg
      ? WEIGHTS.horizon
      : clamp(1 - (absTilt - THRESHOLDS.horizonIdealDeg) / 10, 0, 1) * WEIGHTS.horizon;

  return {
    key: 'horizon',
    label: 'Horizonte',
    available: true,
    score,
    max: WEIGHTS.horizon,
    tiltDeg: horizonState.tiltDeg,
    detail: `${absTilt.toFixed(1)}°`,
  };
}

function pickSingleInstruction(parts, context) {
  const { face, ghost, headTop, isBlurry, isFrontCamera } = context;

  // Check largest point loss across measurable dimensions
  const candidates = [];

  if (parts.sharpness.available) {
    const loss = parts.sharpness.max - parts.sharpness.score;
    if (isBlurry || loss > 0.25) {
      candidates.push({
        key: 'sharpness',
        loss: isBlurry ? Math.max(loss, 0.55) : loss,
        text: 'Quédate quieto, imagen borrosa',
      });
    }
  }

  if (parts.position.available) {
    const loss = parts.position.max - parts.position.score;
    if (loss > 0.15) {
      const dx = ghost.cx - face.cx;
      const dy = ghost.cy - face.cy;
      let text;
      if (Math.abs(dy) > Math.abs(dx) * 1.15) {
        text = dy > 0 ? 'Sube el móvil' : 'Baja el móvil';
      } else {
        // Rear camera: subject too far left (dx > 0) -> move camera left to bring subject toward center/thirds
        // Front camera (mirrored preview): invert left/right cue so it matches physical movement
        const moveLeft = isFrontCamera ? dx < 0 : dx > 0;
        text = moveLeft ? 'Muévete a la izquierda' : 'Muévete a la derecha';
      }
      candidates.push({ key: 'position', loss, text });
    }
  }

  if (parts.size.available) {
    const loss = parts.size.max - parts.size.score;
    if (loss > 0.15) {
      candidates.push({
        key: 'size',
        loss,
        text: face.w < THRESHOLDS.faceWidthMin ? 'Acércate' : 'Aléjate',
      });
    }
  }

  if (parts.headroom.available) {
    const loss = parts.headroom.max - parts.headroom.score;
    if (loss > 0.15) {
      candidates.push({
        key: 'headroom',
        loss,
        text: headTop < THRESHOLDS.headroomMin ? 'Sube el móvil' : 'Baja el móvil',
      });
    }
  }

  if (parts.light.available) {
    const loss = parts.light.max - parts.light.score;
    if (loss > 0.2) {
      candidates.push({
        key: 'light',
        loss,
        text: 'Busca mejor luz',
      });
    }
  }

  if (parts.horizon.available) {
    const loss = parts.horizon.max - parts.horizon.score;
    if (loss > 0.15) {
      candidates.push({
        key: 'horizon',
        loss,
        text: 'Endereza el horizonte',
      });
    }
  }

  if (candidates.length === 0) {
    return '¡Casi perfecto! Mantén el pulso';
  }

  candidates.sort((a, b) => b.loss - a.loss);
  return candidates[0].text;
}

/**
 * Evaluates a single analyzed frame from real pixel metrics + optional horizon sensor.
 */
export function evaluateFrame(analysis, horizonState, options = {}) {
  const lightScore = scoreLight(analysis.light);
  const sharpnessScore = scoreSharpness(analysis.sharpness);
  const isBlurry = analysis.sharpness.laplacianVar < THRESHOLDS.blurryLaplacianVar;

  const horizonPart = scoreHorizon(horizonState);
  const lightPart = {
    key: 'light',
    label: 'Luz',
    available: true,
    score: lightScore,
    max: WEIGHTS.light,
    detail: `${analysis.light.blownPct.toFixed(0)}% quem · ${analysis.light.crushedPct.toFixed(0)}% somb`,
  };
  const sharpnessPart = {
    key: 'sharpness',
    label: 'Nitidez',
    available: true,
    score: sharpnessScore,
    max: WEIGHTS.sharpness,
    isBlurry,
    detail: isBlurry
      ? `Borrosa (var ${Math.round(analysis.sharpness.laplacianVar)})`
      : `Nítida (var ${Math.round(analysis.sharpness.laplacianVar)})`,
  };

  if (!analysis.face) {
    let instruction = 'No veo a nadie: encuadra a una persona';
    if (analysis.detectorStatus === 'loading' || analysis.detectorStatus === 'idle') {
      instruction = 'Cargando detector facial…';
    } else if (analysis.detectorStatus === 'error') {
      instruction = 'Detector facial no disponible';
    }

    return {
      hasSubject: false,
      rawScore: null,
      scaledWithoutHorizon: !horizonPart.available,
      instruction,
      ghost: null,
      nearestThird: null,
      isBlurry,
      parts: {
        position: { key: 'position', label: 'Posición', available: false, score: null, max: WEIGHTS.position, detail: 'Sin sujeto' },
        headroom: { key: 'headroom', label: 'Aire', available: false, score: null, max: WEIGHTS.headroom, detail: 'Sin sujeto' },
        size: { key: 'size', label: 'Tamaño', available: false, score: null, max: WEIGHTS.size, detail: 'Sin sujeto' },
        light: lightPart,
        horizon: horizonPart,
        sharpness: sharpnessPart,
      },
    };
  }

  const face = analysis.face;

  // 1. Position (nearest rule-of-thirds power point)
  let nearestThird = POWER_POINTS[0];
  let minDist = Infinity;
  for (const pt of POWER_POINTS) {
    const d = Math.hypot(face.cx - pt.x, face.cy - pt.y);
    if (d < minDist) {
      minDist = d;
      nearestThird = pt;
    }
  }
  const positionScore =
    minDist <= 0.04
      ? WEIGHTS.position
      : clamp(1 - (minDist - 0.04) / 0.31, 0, 1) * WEIGHTS.position;

  // 2. Headroom (estimated top of hair/head ~ 0.30 * face box height above face top)
  const headTop = Math.max(0, face.y - 0.30 * face.h);
  let headroomScore;
  if (headTop >= THRESHOLDS.headroomMin && headTop <= THRESHOLDS.headroomMax) {
    headroomScore = WEIGHTS.headroom;
  } else if (headTop < THRESHOLDS.headroomMin) {
    headroomScore = clamp(headTop / THRESHOLDS.headroomMin, 0, 1) * WEIGHTS.headroom;
  } else {
    headroomScore =
      clamp(1 - (headTop - THRESHOLDS.headroomMax) / 0.30, 0, 1) * WEIGHTS.headroom;
  }

  // 3. Size (face width ratio vs frame width, ideal 15%-35%)
  let sizeScore;
  if (face.w >= THRESHOLDS.faceWidthMin && face.w <= THRESHOLDS.faceWidthMax) {
    sizeScore = WEIGHTS.size;
  } else if (face.w < THRESHOLDS.faceWidthMin) {
    sizeScore = clamp((face.w - 0.04) / (THRESHOLDS.faceWidthMin - 0.04), 0, 1) * WEIGHTS.size;
  } else {
    sizeScore = clamp(1 - (face.w - THRESHOLDS.faceWidthMax) / 0.30, 0, 1) * WEIGHTS.size;
  }

  const parts = {
    position: {
      key: 'position',
      label: 'Posición',
      available: true,
      score: positionScore,
      max: WEIGHTS.position,
      detail: `Dist ${(minDist * 100).toFixed(0)}%`,
    },
    headroom: {
      key: 'headroom',
      label: 'Aire',
      available: true,
      score: headroomScore,
      max: WEIGHTS.headroom,
      detail: `${(headTop * 100).toFixed(0)}% arriba`,
    },
    size: {
      key: 'size',
      label: 'Tamaño',
      available: true,
      score: sizeScore,
      max: WEIGHTS.size,
      detail: `${(face.w * 100).toFixed(0)}% ancho`,
    },
    light: lightPart,
    horizon: horizonPart,
    sharpness: sharpnessPart,
  };

  let earned = positionScore + headroomScore + sizeScore + lightScore + sharpnessScore;
  let maxPossible =
    WEIGHTS.position + WEIGHTS.headroom + WEIGHTS.size + WEIGHTS.light + WEIGHTS.sharpness;

  if (horizonPart.available) {
    earned += horizonPart.score;
    maxPossible += WEIGHTS.horizon;
  }

  const rawScore = clamp((earned / maxPossible) * 10, 0, 10);
  const ghost = computeTargetGhostBox(face, analysis.aspectRatio || 0.75);
  const instruction = pickSingleInstruction(parts, {
    face,
    ghost,
    headTop,
    isBlurry,
    isFrontCamera: Boolean(options.isFrontCamera),
  });

  return {
    hasSubject: true,
    rawScore,
    scaledWithoutHorizon: !horizonPart.available,
    instruction,
    ghost,
    nearestThird,
    isBlurry,
    parts,
  };
}

/**
 * Smooths scores over time and tracks 1-second 9.0+ hold & Pro 9.5+ alert triggers.
 */
export class ScoreTracker {
  constructor(windowSize = THRESHOLDS.smoothingWindow) {
    this.windowSize = windowSize;
    this.reset();
  }

  reset() {
    this.history = [];
    this.perfectSinceMs = null;
    this.isPerfectLocked = false;
    this.proAlertArmed = true;
    this.lastProAlertMs = -Infinity;
  }

  update(evaluation, nowMs = Date.now()) {
    if (!evaluation.hasSubject || evaluation.rawScore === null) {
      this.reset();
      return {
        ...evaluation,
        displayScore: null,
        color: 'neutral',
        isPerfectLocked: false,
        justLockedPerfect: false,
        shouldTriggerProAlert: false,
      };
    }

    this.history.push(evaluation.rawScore);
    if (this.history.length > this.windowSize) {
      this.history.shift();
    }

    const sum = this.history.reduce((acc, v) => acc + v, 0);
    const displayScore = sum / this.history.length;

    let justLockedPerfect = false;
    if (displayScore >= THRESHOLDS.perfectScore) {
      if (this.perfectSinceMs === null) {
        this.perfectSinceMs = nowMs;
      }
      if (!this.isPerfectLocked && nowMs - this.perfectSinceMs >= THRESHOLDS.perfectHoldMs) {
        this.isPerfectLocked = true;
        justLockedPerfect = true;
      }
    } else if (displayScore < THRESHOLDS.perfectScore - 0.3) {
      this.perfectSinceMs = null;
      this.isPerfectLocked = false;
    }

    let shouldTriggerProAlert = false;
    if (displayScore >= THRESHOLDS.proAlertScore) {
      if (this.proAlertArmed && nowMs - this.lastProAlertMs > 2500) {
        shouldTriggerProAlert = true;
        this.proAlertArmed = false;
        this.lastProAlertMs = nowMs;
      }
    } else if (displayScore < THRESHOLDS.proAlertScore - 0.5) {
      this.proAlertArmed = true;
    }

    return {
      ...evaluation,
      displayScore,
      color: getScoreColor(displayScore),
      instruction: this.isPerfectLocked ? '10/10, dispara' : evaluation.instruction,
      isPerfectLocked: this.isPerfectLocked,
      justLockedPerfect,
      shouldTriggerProAlert,
    };
  }
}
