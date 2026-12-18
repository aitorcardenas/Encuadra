/**
 * On-demand scene scanner:
 * Picks ONE best composition in the full scene, computes the fixed destination rectangle
 * in screen coordinates, and generates strictly measured labels & advice (never inventing objects).
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

/**
 * Measures dominant color / tone of a normalized box directly from ImageData.
 */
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
  let blown = 0;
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
      if (l > 245) blown += 1;
      count += 1;
    }
  }

  if (count === 0) {
    return { colorName: 'zona', meanLuma: 128, contrastStd: 0, blownPct: 0 };
  }

  const rMean = rSum / count;
  const gMean = gSum / count;
  const bMean = bSum / count;
  const meanLuma = lumaSum / count;
  const contrastStd = Math.sqrt(Math.max(0, lumaSqSum / count - meanLuma * meanLuma));
  const blownPct = (blown / count) * 100;

  const maxC = Math.max(rMean, gMean, bMean);
  const minC = Math.min(rMean, gMean, bMean);
  const sat = maxC > 0 ? (maxC - minC) / maxC : 0;

  let colorName = 'zona';
  if (sat >= 0.22) {
    if (rMean > gMean * 1.25 && rMean > bMean * 1.25) colorName = 'rojo';
    else if (gMean > rMean * 1.15 && gMean > bMean * 1.15) colorName = 'verde';
    else if (bMean > rMean * 1.2 && bMean > gMean * 1.05) colorName = 'azul';
    else if (rMean > 150 && gMean > 130 && bMean < 110) colorName = 'tono cálido';
    else colorName = 'color vivo';
  } else if (meanLuma > 185) {
    colorName = 'zona clara';
  } else if (meanLuma < 65) {
    colorName = 'zona oscura';
  } else {
    colorName = 'tono neutro';
  }

  return { colorName, meanLuma, contrastStd, blownPct };
}

/**
 * Computes an honest, purely measured label (no invented object names) and short advice.
 */
function buildMeasuredLabelAndAdvice(regionStats, analysis, horizonState, motif, targetBox) {
  const { blownPct, meanLuma, contrastStd, colorName } = regionStats;
  const sceneBlown = analysis.light?.blownPct ?? 0;
  const sceneCrushed = analysis.light?.crushedPct ?? 0;
  const leadingRatio = analysis.lines?.leadingRatio ?? 0;
  const vertCount = analysis.lines?.verticalCount ?? 0;

  // Measured label (without inventing object names)
  let label;
  if (blownPct > 28) {
    label = 'zona quemada';
  } else if (leadingRatio >= 0.30) {
    label = 'líneas en diagonal';
  } else if (contrastStd >= 48) {
    label = 'contraste fuerte';
  } else if (colorName !== 'zona' && colorName !== 'tono neutro') {
    label = meanLuma > 130 ? `${colorName} con luz` : colorName;
  } else if (vertCount >= 24) {
    label = 'líneas verticales';
  } else {
    label = analysis.light?.direction?.toLowerCase() || 'zona de interés';
  }

  // Measured short advice
  let advice;
  const tiltDeg =
    horizonState?.status === 'active' && Number.isFinite(horizonState.tiltDeg)
      ? Math.abs(horizonState.tiltDeg)
      : null;

  if (sceneBlown > 14) {
    advice = 'cuidado, luz quemada';
  } else if (sceneCrushed > 28) {
    advice = 'sombras muy cerradas';
  } else if (tiltDeg !== null && tiltDeg > 3.5) {
    advice = 'endereza el horizonte';
  } else if (motif.w > targetBox.w * 1.25) {
    advice = 'aléjate un poco';
  } else if (motif.w < targetBox.w * 0.72) {
    advice = 'acércate un poco';
  } else if (sceneBlown < 5 && sceneCrushed < 10) {
    advice = 'buena luz, quédate ahí';
  } else {
    advice = 'lleva la cruz al recuadro';
  }

  return { label, advice };
}

/**
 * Picks ONE best composition in the scene and returns the motif box + fixed target destination box.
 */
export function scanScene(analysis, imageData, horizonState) {
  if (!analysis || (!analysis.face && !analysis.scene?.hasDetail)) {
    return {
      ok: false,
      reason: 'Escena sin detalles: apunta a un espacio o sujeto',
    };
  }

  // Pick main motif: salient scene region (or face if present & salient)
  const rawMotif = analysis.scene?.subject || analysis.face;
  const motif = {
    x: clamp(rawMotif.x, 0.04, 0.84),
    y: clamp(rawMotif.y, 0.04, 0.84),
    w: clamp(rawMotif.w, 0.14, 0.48),
    h: clamp(rawMotif.h, 0.14, 0.48),
  };
  motif.cx = motif.x + motif.w / 2;
  motif.cy = motif.y + motif.h / 2;

  // Choose destination rule-of-thirds intersection (fixed in screen coordinates)
  const targetCx = motif.cx <= 0.5 ? 1 / 3 : 2 / 3;
  const targetCy = motif.cy <= 0.5 ? 1 / 3 : 2 / 3;
  const targetW = clamp(motif.w, 0.22, 0.38);
  const targetH = clamp(motif.h, 0.20, 0.38);

  const targetBox = {
    x: clamp(targetCx - targetW / 2, 0.06, 0.94 - targetW),
    y: clamp(targetCy - targetH / 2, 0.06, 0.94 - targetH),
    w: targetW,
    h: targetH,
    cx: targetCx,
    cy: targetCy,
  };

  const regionStats = measureRegionColorAndTone(imageData, motif);
  const { label, advice } = buildMeasuredLabelAndAdvice(
    regionStats,
    analysis,
    horizonState,
    motif,
    targetBox
  );

  return {
    ok: true,
    motif,
    targetBox,
    label,
    advice,
  };
}
