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

export function computeTargetGhostBox(subject, aspectRatio = 0.75, subjectKind = 'scene') {
  const targetCx = subject.cx <= 0.5 ? 1 / 3 : 2 / 3;

  if (subjectKind === 'face') {
    const targetWidth = clamp(subject.w, 0.18, 0.32);
    const targetHeight = clamp(targetWidth * aspectRatio, 0.12, 0.45);
    let targetCy = 1 / 3;
    let targetY = targetCy - targetHeight / 2;

    const estimatedHeadTop = targetY - 0.30 * targetHeight;
    if (estimatedHeadTop < 0.06) {
      targetY += 0.06 - estimatedHeadTop;
      targetCy = targetY + targetHeight / 2;
    } else if (estimatedHeadTop > 0.14) {
      const shift = Math.min(estimatedHeadTop - 0.14, 0.08);
      targetY -= shift;
      targetCy = targetY + targetHeight / 2;
    }

    return {
      x: clamp(targetCx - targetWidth / 2, 0.04, 0.96 - targetWidth),
      y: clamp(targetY, 0.04, 0.96 - targetHeight),
      w: targetWidth,
      h: targetHeight,
      cx: targetCx,
      cy: targetCy,
    };
  }

  // General scene / object: aim for nearest power point with clean margin
  const targetCy = subject.cy <= 0.5 ? 1 / 3 : 2 / 3;
  const targetWidth = clamp(subject.w, 0.22, 0.46);
  const targetHeight = clamp(subject.h, 0.20, 0.46);

  return {
    x: clamp(targetCx - targetWidth / 2, 0.06, 0.94 - targetWidth),
    y: clamp(targetCy - targetHeight / 2, 0.06, 0.94 - targetHeight),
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
    score -= clamp((blownPct - 3) / 22, 0, 1) * 1.15;
  }
  if (crushedPct > 5) {
    score -= clamp((crushedPct - 5) / 30, 0, 1) * 0.95;
  }
  if (meanLuma < 45) {
    score -= clamp((45 - meanLuma) / 35, 0, 1) * 0.55;
  } else if (meanLuma > 215) {
    score -= clamp((meanLuma - 215) / 35, 0, 1) * 0.55;
  }

  return clamp(score, 0, WEIGHTS.light);
}

function scoreSharpness(sharpness) {
  const v = sharpness.laplacianVar;
  return clamp((v - 25) / (140 - 25), 0, 1) * WEIGHTS.sharpness;
}

function scoreLines(lines) {
  if (!lines || lines.dominantEdgeRatio < 0.015) {
    return {
      key: 'lines',
      label: 'Líneas guía',
      available: true,
      score: 0.35 * WEIGHTS.lines,
      max: WEIGHTS.lines,
      detail: 'Pocas líneas claras',
    };
  }

  // Reward clear architectural/vertical/horizontal structure + diagonal leading lines
  const structureScore = clamp(lines.dominantEdgeRatio / 0.12, 0, 1);
  const leadingBonus = clamp(lines.leadingRatio / 0.38, 0, 1);
  const combined = clamp(0.55 * structureScore + 0.45 * leadingBonus, 0.2, 1);

  let detail = 'Estructura equilibrada';
  if (lines.leadingRatio >= 0.25) {
    detail = `${Math.round(lines.leadingRatio * 100)}% líneas guía`;
  } else if (lines.verticalCount >= 20) {
    detail = 'Líneas verticales/horizontales';
  }

  return {
    key: 'lines',
    label: 'Líneas guía',
    available: true,
    score: combined * WEIGHTS.lines,
    max: WEIGHTS.lines,
    detail,
  };
}

function scoreHorizonAndVerticals(horizonState, lines) {
  const hasSensor =
    horizonState && horizonState.status === 'active' && Number.isFinite(horizonState.tiltDeg);

  // Measure real line straightness from the image itself
  const hasVert = lines && Number.isFinite(lines.verticalDevDeg);
  const hasHoriz = lines && Number.isFinite(lines.horizontalDevDeg);

  let imageTiltDeg = null;
  if (hasVert && hasHoriz) {
    imageTiltDeg = 0.65 * lines.verticalDevDeg + 0.35 * lines.horizontalDevDeg;
  } else if (hasVert) {
    imageTiltDeg = lines.verticalDevDeg;
  } else if (hasHoriz) {
    imageTiltDeg = lines.horizontalDevDeg;
  }

  if (!hasSensor && imageTiltDeg === null) {
    return {
      key: 'horizon',
      label: 'Horizonte / Vert.',
      available: false,
      score: null,
      max: WEIGHTS.horizon,
      imageTilted: false,
      detail: horizonState?.message || 'Sin sensor ni líneas rectas',
    };
  }

  let sensorRatio = null;
  if (hasSensor) {
    const absTilt = Math.abs(horizonState.tiltDeg);
    sensorRatio =
      absTilt <= THRESHOLDS.horizonIdealDeg
        ? 1.0
        : clamp(1 - (absTilt - THRESHOLDS.horizonIdealDeg) / 10, 0, 1);
  }

  let linesRatio = null;
  if (imageTiltDeg !== null) {
    linesRatio =
      imageTiltDeg <= 2.5 ? 1.0 : clamp(1 - (imageTiltDeg - 2.5) / 9, 0, 1);
  }

  let finalRatio;
  let detail;
  if (sensorRatio !== null && linesRatio !== null) {
    finalRatio = 0.55 * sensorRatio + 0.45 * linesRatio;
    detail = `Nivel ${Math.abs(horizonState.tiltDeg).toFixed(1)}° · Vert ${imageTiltDeg.toFixed(1)}°`;
  } else if (sensorRatio !== null) {
    finalRatio = sensorRatio;
    detail = `Nivel ${Math.abs(horizonState.tiltDeg).toFixed(1)}°`;
  } else {
    finalRatio = linesRatio;
    detail = `Líneas ${imageTiltDeg.toFixed(1)}°`;
  }

  return {
    key: 'horizon',
    label: 'Horizonte / Vert.',
    available: true,
    score: finalRatio * WEIGHTS.horizon,
    max: WEIGHTS.horizon,
    imageTilted: imageTiltDeg !== null && imageTiltDeg > 3.5 && (!hasSensor || linesRatio < sensorRatio),
    detail,
  };
}

function pickSingleInstruction(parts, context) {
  const { subject, subjectKind, ghost, headTop, isBlurry, isFrontCamera, light, borders } = context;

  const candidates = [];

  if (parts.sharpness.available) {
    const loss = parts.sharpness.max - parts.sharpness.score;
    if (isBlurry || loss > 0.3) {
      candidates.push({
        key: 'sharpness',
        loss: isBlurry ? Math.max(loss, 0.75) : loss,
        text: 'Quédate quieto, imagen borrosa',
      });
    }
  }

  if (parts.horizon.available) {
    const loss = parts.horizon.max - parts.horizon.score;
    if (loss > 0.2) {
      candidates.push({
        key: 'horizon',
        loss,
        text: parts.horizon.imageTilted ? 'Endereza las verticales' : 'Endereza el horizonte',
      });
    }
  }

  if (parts.light.available) {
    const loss = parts.light.max - parts.light.score;
    if (loss > 0.25) {
      candidates.push({
        key: 'light',
        loss,
        text: light?.direction === 'Contraluz' ? 'Evita el contraluz' : 'Busca mejor luz',
      });
    }
  }

  if (parts.composition.available && subject && ghost) {
    const loss = parts.composition.max - parts.composition.score;
    if (loss > 0.22) {
      const dx = ghost.cx - subject.cx;
      const dy = ghost.cy - subject.cy;
      let text;
      if (Math.abs(dy) > Math.abs(dx) * 1.15) {
        text = dy > 0 ? 'Sube el móvil' : 'Baja el móvil';
      } else {
        const moveLeft = isFrontCamera ? dx < 0 : dx > 0;
        text = moveLeft ? 'Muévete a la izquierda' : 'Muévete a la derecha';
      }
      candidates.push({ key: 'composition', loss, text });
    }
  }

  if (parts.borders.available) {
    const loss = parts.borders.max - parts.borders.score;
    if (loss > 0.2) {
      let text = 'Evita cortes en los bordes';
      if (subjectKind === 'face') {
        if (subject.w < THRESHOLDS.faceWidthMin) text = 'Acércate';
        else if (subject.w > THRESHOLDS.faceWidthMax) text = 'Aléjate';
        else if (headTop < THRESHOLDS.headroomMin) text = 'Sube el móvil';
        else if (headTop > THRESHOLDS.headroomMax) text = 'Baja el móvil';
      } else if (borders?.worstEdge === 'left') {
        text = 'Limpia el borde izquierdo';
      } else if (borders?.worstEdge === 'right') {
        text = 'Limpia el borde derecho';
      } else if (subject && subject.areaRatio < 0.05) {
        text = 'Acércate al punto de interés';
      } else if (subject && subject.areaRatio > 0.62) {
        text = 'Aléjate para dar aire';
      }
      candidates.push({ key: 'borders', loss, text });
    }
  }

  if (parts.lines.available) {
    const loss = parts.lines.max - parts.lines.score;
    if (loss > 0.25) {
      candidates.push({
        key: 'lines',
        loss: loss * 0.85,
        text: 'Busca líneas guía o mejor ángulo',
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
 * Evaluates the complete scene (people, rooms, objects, architecture) from real pixel metrics + sensors.
 */
export function evaluateFrame(analysis, horizonState, options = {}) {
  const lightScore = scoreLight(analysis.light);
  const sharpnessScore = scoreSharpness(analysis.sharpness);
  const isBlurry = analysis.sharpness.laplacianVar < THRESHOLDS.blurryLaplacianVar;

  const linesPart = scoreLines(analysis.lines);
  const horizonPart = scoreHorizonAndVerticals(horizonState, analysis.lines);

  const dirPrefix = analysis.light.direction ? `${analysis.light.direction} · ` : '';
  const lightPart = {
    key: 'light',
    label: 'Iluminación',
    available: true,
    score: lightScore,
    max: WEIGHTS.light,
    detail: `${dirPrefix}${analysis.light.blownPct.toFixed(0)}% quem · ${analysis.light.crushedPct.toFixed(0)}% somb`,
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

  const hasFace = Boolean(analysis.face);
  const sceneSubject = analysis.scene?.subject || null;
  const hasSceneDetail = Boolean(analysis.scene?.hasDetail && sceneSubject);

  // Only refuse to score when the camera sees virtually nothing (e.g. lens covered / pitch dark)
  if (!hasFace && !hasSceneDetail) {
    return {
      hasSubject: false,
      subjectKind: null,
      rawScore: null,
      scaledWithoutHorizon: !horizonPart.available,
      instruction: 'Escena sin detalles: apunta a un espacio o sujeto',
      ghost: null,
      activeSubject: null,
      nearestThird: null,
      isBlurry,
      parts: {
        composition: { key: 'composition', label: 'Equilibrio / Tercios', available: false, score: null, max: WEIGHTS.composition, detail: 'Sin detalles' },
        borders: { key: 'borders', label: 'Bordes y aire', available: false, score: null, max: WEIGHTS.borders, detail: 'Sin detalles' },
        light: lightPart,
        lines: linesPart,
        horizon: horizonPart,
        sharpness: sharpnessPart,
      },
    };
  }

  const subjectKind = hasFace ? 'face' : 'scene';
  const subject = hasFace ? analysis.face : sceneSubject;

  // 1. Composition: Rule of thirds (1.5 pts) + Visual left/right balance (1.0 pt)
  let nearestThird = POWER_POINTS[0];
  let minDist = Infinity;
  for (const pt of POWER_POINTS) {
    const d = Math.hypot(subject.cx - pt.x, subject.cy - pt.y);
    if (d < minDist) {
      minDist = d;
      nearestThird = pt;
    }
  }
  const thirdsRatio =
    minDist <= 0.05 ? 1.0 : clamp(1 - (minDist - 0.05) / 0.30, 0, 1);

  const lrImbalance = analysis.scene?.lrImbalance ?? 0;
  // Slight asymmetry (up to ~0.18) is fine for rule-of-thirds; severe >0.55 is unbalanced
  const balanceRatio =
    lrImbalance <= 0.22 ? 1.0 : clamp(1 - (lrImbalance - 0.22) / 0.55, 0, 1);

  const compositionScore =
    (0.60 * thirdsRatio + 0.40 * balanceRatio) * WEIGHTS.composition;

  // 2. Clean borders + subject framing/headroom
  const clutterRatio = analysis.borders?.clutterRatio ?? 0;
  const borderCleanRatio =
    clutterRatio <= 0.90 ? 1.0 : clamp(1 - (clutterRatio - 0.90) / 0.70, 0, 1);

  let headTop = null;
  let framingRatio = 1.0;

  if (subjectKind === 'face') {
    headTop = Math.max(0, subject.y - 0.30 * subject.h);
    let headroomRatio;
    if (headTop >= THRESHOLDS.headroomMin && headTop <= THRESHOLDS.headroomMax) {
      headroomRatio = 1.0;
    } else if (headTop < THRESHOLDS.headroomMin) {
      headroomRatio = clamp(headTop / THRESHOLDS.headroomMin, 0, 1);
    } else {
      headroomRatio = clamp(1 - (headTop - THRESHOLDS.headroomMax) / 0.30, 0, 1);
    }

    let sizeRatio;
    if (subject.w >= THRESHOLDS.faceWidthMin && subject.w <= THRESHOLDS.faceWidthMax) {
      sizeRatio = 1.0;
    } else if (subject.w < THRESHOLDS.faceWidthMin) {
      sizeRatio = clamp((subject.w - 0.04) / (THRESHOLDS.faceWidthMin - 0.04), 0, 1);
    } else {
      sizeRatio = clamp(1 - (subject.w - THRESHOLDS.faceWidthMax) / 0.30, 0, 1);
    }

    framingRatio = 0.5 * headroomRatio + 0.5 * sizeRatio;
  } else {
    const area = subject.areaRatio ?? subject.w * subject.h;
    if (area >= 0.06 && area <= 0.48) {
      framingRatio = 1.0;
    } else if (area < 0.06) {
      framingRatio = clamp(area / 0.06, 0.25, 1);
    } else {
      framingRatio = clamp(1 - (area - 0.48) / 0.42, 0.2, 1);
    }
  }

  const bordersScore = (0.60 * borderCleanRatio + 0.40 * framingRatio) * WEIGHTS.borders;

  const parts = {
    composition: {
      key: 'composition',
      label: 'Equilibrio / Tercios',
      available: true,
      score: compositionScore,
      max: WEIGHTS.composition,
      detail: `Tercios ${(minDist * 100).toFixed(0)}% · Equil ${Math.round((1 - lrImbalance) * 100)}%`,
    },
    borders: {
      key: 'borders',
      label: 'Bordes y aire',
      available: true,
      score: bordersScore,
      max: WEIGHTS.borders,
      detail:
        subjectKind === 'face'
          ? `Aire ${(headTop * 100).toFixed(0)}% · Bordes ${Math.round(borderCleanRatio * 100)}%`
          : `Bordes ${Math.round(borderCleanRatio * 100)}% limpios`,
    },
    light: lightPart,
    lines: linesPart,
    horizon: horizonPart,
    sharpness: sharpnessPart,
  };

  let earned =
    compositionScore + bordersScore + lightScore + linesPart.score + sharpnessScore;
  let maxPossible =
    WEIGHTS.composition + WEIGHTS.borders + WEIGHTS.light + WEIGHTS.lines + WEIGHTS.sharpness;

  if (horizonPart.available) {
    earned += horizonPart.score;
    maxPossible += WEIGHTS.horizon;
  }

  const rawScore = clamp((earned / maxPossible) * 10, 0, 10);
  const ghost = computeTargetGhostBox(subject, analysis.aspectRatio || 0.75, subjectKind);
  const instruction = pickSingleInstruction(parts, {
    subject,
    subjectKind,
    ghost,
    headTop,
    isBlurry,
    isFrontCamera: Boolean(options.isFrontCamera),
    light: analysis.light,
    borders: analysis.borders,
  });

  return {
    hasSubject: true,
    subjectKind,
    rawScore,
    scaledWithoutHorizon: !horizonPart.available,
    instruction,
    ghost,
    activeSubject: subject,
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
