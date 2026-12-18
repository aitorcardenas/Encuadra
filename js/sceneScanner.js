/**
 * On-demand single-frame scene scanner for Encuadra:
 * Evaluates subject candidates (MediaPipe person + high-contrast/color-distinct regions),
 * picks ONE winner by size, contrast, and rule-of-thirds proximity, computes targetBox,
 * suggested zoom, honest label ("Persona" or dominant color), and ONE locked brief advice.
 */

const POWER_POINTS = [
  { x: 1 / 3, y: 1 / 3 },
  { x: 2 / 3, y: 1 / 3 },
  { x: 1 / 3, y: 2 / 3 },
  { x: 2 / 3, y: 2 / 3 },
];

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function measureRegionColorAndTone(imageData, box) {
  const { data, width, height } = imageData;
  const x0 = clamp(Math.floor(box.x * width), 0, width - 1);
  const y0 = clamp(Math.floor(box.y * height), 0, height - 1);
  const x1 = clamp(Math.ceil((box.x + box.w) * width), x0 + 1, width);
  const y1 = clamp(Math.ceil((box.y + box.h) * height), y0 + 1, height);

  let rSum = 0;
  let gSum = 0;
  let bSum = 0;
  let lumaSum = 0;
  let lumaSqSum = 0;
  let count = 0;

  for (let y = y0; y < y1; y += 1) {
    for (let x = x0; x < x1; x += 1) {
      const i = (y * width + x) * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;

      rSum += r;
      gSum += g;
      bSum += b;
      lumaSum += l;
      lumaSqSum += l * l;
      count += 1;
    }
  }

  if (count === 0) {
    return { label: 'Motivo central', meanLuma: 128, contrastStd: 0 };
  }

  const rMean = rSum / count;
  const gMean = gSum / count;
  const bMean = bSum / count;
  const meanLuma = lumaSum / count;
  const contrastStd = Math.sqrt(Math.max(0, lumaSqSum / count - meanLuma * meanLuma));

  const maxC = Math.max(rMean, gMean, bMean);
  const minC = Math.min(rMean, gMean, bMean);
  const sat = maxC > 0 ? (maxC - minC) / maxC : 0;

  let colorLabel = 'Motivo';
  if (sat >= 0.20) {
    if (rMean > 155 && gMean > 90 && gMean < rMean * 0.88 && bMean < 95) {
      colorLabel = 'Objeto naranja';
    } else if (rMean > gMean * 1.25 && rMean > bMean * 1.25) {
      colorLabel = 'Objeto rojo';
    } else if (gMean > rMean * 1.15 && gMean > bMean * 1.15) {
      colorLabel = 'Elemento verde';
    } else if (bMean > rMean * 1.2 && bMean > gMean * 1.05) {
      colorLabel = 'Elemento azul';
    } else if (rMean > 150 && gMean > 130 && bMean < 110) {
      colorLabel = 'Objeto cálido';
    } else {
      colorLabel = 'Elemento vivo';
    }
  } else if (meanLuma > 185) {
    colorLabel = 'Zona clara';
  } else if (meanLuma < 65) {
    colorLabel = 'Motivo oscuro';
  } else {
    colorLabel = 'Zona de contraste';
  }

  return { label: colorLabel, meanLuma, contrastStd };
}

function nearestThirdDist(cx, cy) {
  let minD = Infinity;
  let nearest = POWER_POINTS[0];
  for (const pt of POWER_POINTS) {
    const d = Math.hypot(cx - pt.x, cy - pt.y);
    if (d < minD) {
      minD = d;
      nearest = pt;
    }
  }
  return { dist: minD, point: nearest };
}

function scoreCandidate(box, contrastStd, isFace) {
  const area = box.w * box.h;
  const sizeScore = clamp(1 - Math.abs(area - 0.16) / 0.25, 0.2, 1.0);
  const contrastScore = clamp(contrastStd / 45, 0.2, 1.0);
  const { dist } = nearestThirdDist(box.cx, box.cy);
  const thirdScore = clamp(1 - dist / 0.45, 0.2, 1.0);
  const faceBonus = isFace ? 0.12 : 0;
  return 0.35 * sizeScore + 0.35 * contrastScore + 0.30 * thirdScore + faceBonus;
}

function pickEncuadraAdvice(motif, analysis, isFace) {
  const headTop = Math.max(0, motif.y - (isFace ? 0.25 * motif.h : 0));

  if (isFace && headTop < 0.05) {
    return { advice: 'Deja aire arriba', useCenter: false };
  }
  if (motif.w < 0.17) {
    return { advice: 'Acércate un poco', useCenter: false };
  }
  if ((analysis.borders?.clutterRatio ?? 0) > 1.05) {
    return { advice: 'Aísla el sujeto', useCenter: false };
  }
  if (Math.abs(motif.cx - 0.5) < 0.10 && Math.abs(motif.cy - 0.5) < 0.12) {
    return { advice: 'Centra el motivo', useCenter: true };
  }
  return { advice: 'Equilibra el tercio', useCenter: false };
}

/**
 * Performs a single-frame scan, picks ONE candidate, and returns locked targetBox,
 * motif, suggestedZoom, honest label, and ONE brief Encuadra advice.
 */
export function scanScene(analysis, imageData, options = {}) {
  const maxZoom = Math.max(1, Number(options.maxZoom) || 4);

  if (!analysis || (!analysis.face && !analysis.scene?.hasDetail)) {
    return {
      ok: false,
      reason: 'Sin detalles claros: apunta a un sujeto o espacio',
    };
  }

  const candidates = [];

  if (analysis.face) {
    const f = {
      x: clamp(analysis.face.x, 0.04, 0.86),
      y: clamp(analysis.face.y, 0.04, 0.86),
      w: clamp(analysis.face.w, 0.12, 0.55),
      h: clamp(analysis.face.h, 0.12, 0.55),
    };
    f.cx = f.x + f.w / 2;
    f.cy = f.y + f.h / 2;
    const stats = measureRegionColorAndTone(imageData, f);
    candidates.push({
      box: f,
      isFace: true,
      label: 'Persona',
      score: scoreCandidate(f, stats.contrastStd, true),
    });
  }

  if (analysis.scene?.subject) {
    const s = {
      x: clamp(analysis.scene.subject.x, 0.04, 0.84),
      y: clamp(analysis.scene.subject.y, 0.04, 0.84),
      w: clamp(analysis.scene.subject.w, 0.14, 0.52),
      h: clamp(analysis.scene.subject.h, 0.14, 0.52),
    };
    s.cx = s.x + s.w / 2;
    s.cy = s.y + s.h / 2;
    const stats = measureRegionColorAndTone(imageData, s);
    candidates.push({
      box: s,
      isFace: false,
      label: stats.label,
      score: scoreCandidate(s, stats.contrastStd, false),
    });
  }

  if (candidates.length === 0) {
    return {
      ok: false,
      reason: 'Sin detalles claros: apunta a un sujeto o espacio',
    };
  }

  candidates.sort((a, b) => b.score - a.score);
  const winner = candidates[0];
  const motif = winner.box;

  const { advice, useCenter } = pickEncuadraAdvice(motif, analysis, winner.isFace);

  let targetCx;
  let targetCy;
  if (useCenter) {
    targetCx = 0.5;
    targetCy = 0.5;
  } else {
    const { point } = nearestThirdDist(motif.cx, motif.cy);
    targetCx = point.x;
    targetCy = point.y;
  }

  const targetW = clamp(Math.max(motif.w, 0.24), 0.24, 0.42);
  const targetH = clamp(Math.max(motif.h, 0.22), 0.22, 0.42);

  const targetBox = {
    x: clamp(targetCx - targetW / 2, 0.06, 0.94 - targetW),
    y: clamp(targetCy - targetH / 2, 0.06, 0.94 - targetH),
    w: targetW,
    h: targetH,
    cx: targetCx,
    cy: targetCy,
  };

  // Suggested zoom = target size / current size, clamped to available zoom (0.5 step)
  const rawZoom = targetW / Math.max(0.06, motif.w);
  const clampedZoom = clamp(rawZoom, 1.0, maxZoom);
  const suggestedZoom = Math.round(clampedZoom * 2) / 2;

  return {
    ok: true,
    isFace: winner.isFace,
    motif,
    targetBox,
    suggestedZoom,
    label: winner.label,
    advice,
  };
}
