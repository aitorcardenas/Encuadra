/**
 * Zero-mean Normalized Cross-Correlation (ZNCC) template tracker.
 * Tracks the exact motif captured on scan across subsequent frames without drifting when still.
 */

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function buildGrayBuffer(imageData) {
  const { data, width, height } = imageData;
  const gray = new Float32Array(width * height);
  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    gray[p] = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
  }
  return gray;
}

/**
 * Extracts a normalized luminance template from imageData at normBox { x, y, w, h }.
 */
export function extractTemplate(imageData, normBox, patchSize = 18) {
  const { width, height } = imageData;
  const gray = buildGrayBuffer(imageData);

  const bx = clamp(normBox.x, 0, 0.92);
  const by = clamp(normBox.y, 0, 0.92);
  const bw = clamp(normBox.w, 0.08, 1 - bx);
  const bh = clamp(normBox.h, 0.08, 1 - by);

  const patch = new Float32Array(patchSize * patchSize);
  let sum = 0;

  for (let py = 0; py < patchSize; py += 1) {
    const sy = clamp(Math.round((by + ((py + 0.5) / patchSize) * bh) * height), 0, height - 1);
    for (let px = 0; px < patchSize; px += 1) {
      const sx = clamp(Math.round((bx + ((px + 0.5) / patchSize) * bw) * width), 0, width - 1);
      const val = gray[sy * width + sx];
      patch[py * patchSize + px] = val;
      sum += val;
    }
  }

  const n = patch.length;
  const mean = sum / n;
  let normSq = 0;
  for (let i = 0; i < n; i += 1) {
    patch[i] -= mean;
    normSq += patch[i] * patch[i];
  }

  return {
    patchSize,
    patch,
    stdNorm: Math.sqrt(normSq),
    normBox: { x: bx, y: by, w: bw, h: bh, cx: bx + bw / 2, cy: by + bh / 2 },
  };
}

function computeZnccAt(gray, imgW, imgH, template, cxPx, cyPx, boxWpx, boxHpx) {
  const { patchSize, patch, stdNorm } = template;
  if (stdNorm < 1e-3) return -1;

  const startX = cxPx - boxWpx * 0.5;
  const startY = cyPx - boxHpx * 0.5;
  if (startX < -boxWpx * 0.25 || startY < -boxHpx * 0.25) return -1;
  if (startX + boxWpx > imgW + boxWpx * 0.25 || startY + boxHpx > imgH + boxHpx * 0.25) return -1;

  const n = patchSize * patchSize;
  let sumCand = 0;
  let sumCandSq = 0;
  let dot = 0;

  for (let py = 0; py < patchSize; py += 1) {
    const sy = clamp(Math.round(startY + ((py + 0.5) / patchSize) * boxHpx), 0, imgH - 1);
    const rowOff = sy * imgW;
    const pOff = py * patchSize;

    for (let px = 0; px < patchSize; px += 1) {
      const sx = clamp(Math.round(startX + ((px + 0.5) / patchSize) * boxWpx), 0, imgW - 1);
      const val = gray[rowOff + sx];
      sumCand += val;
      sumCandSq += val * val;
      dot += val * patch[pOff + px];
    }
  }

  const candVar = sumCandSq - (sumCand * sumCand) / n;
  if (candVar / n <= 16) return -1; // Flat / covered lens / uniform gradient

  return dot / (stdNorm * Math.sqrt(candVar));
}

/**
 * Tracks the saved template in the current imageData.
 * Returns { found, score, box: { x, y, w, h, cx, cy }, scaleRatio }.
 */
export function trackTemplate(imageData, template, lastNormPos = null) {
  if (!template || !imageData || template.stdNorm < 1e-3) {
    return { found: false, score: 0, box: null, scaleRatio: 1 };
  }

  const { width, height } = imageData;
  const gray = buildGrayBuffer(imageData);

  // Check if frame is completely dark/flat (e.g. lens covered)
  let mean = 0;
  for (let i = 0; i < gray.length; i += 4) mean += gray[i];
  const sampleCount = Math.ceil(gray.length / 4);
  mean /= Math.max(1, sampleCount);
  let varSum = 0;
  for (let i = 0; i < gray.length; i += 4) {
    const d = gray[i] - mean;
    varSum += d * d;
  }
  if (Math.sqrt(varSum / Math.max(1, sampleCount)) < 4.5) {
    return { found: false, score: 0, box: null, scaleRatio: 1 };
  }

  const baseWpx = Math.max(14, template.normBox.w * width);
  const baseHpx = Math.max(14, template.normBox.h * height);

  const hintCx = (lastNormPos?.cx ?? template.normBox.cx) * width;
  const hintCy = (lastNormPos?.cy ?? template.normBox.cy) * height;
  const lastScale = clamp(lastNormPos?.scaleRatio ?? 1, 0.7, 1.4);

  let bestScore = computeZnccAt(
    gray,
    width,
    height,
    template,
    Math.round(hintCx),
    Math.round(hintCy),
    baseWpx * lastScale,
    baseHpx * lastScale
  );
  let bestCx = Math.round(hintCx);
  let bestCy = Math.round(hintCy);
  let bestScale = lastScale;

  // 1. Local search around previous position (skipped if exact match >= 0.96)
  if (bestScore < 0.96) {
    const localRadiusX = Math.max(20, width * 0.22);
    const localRadiusY = Math.max(20, height * 0.22);
    const step = 2;

    for (
      let cy = Math.max(8, Math.round(hintCy - localRadiusY));
      cy <= Math.min(height - 8, Math.round(hintCy + localRadiusY));
      cy += step
    ) {
      for (
        let cx = Math.max(8, Math.round(hintCx - localRadiusX));
        cx <= Math.min(width - 8, Math.round(hintCx + localRadiusX));
        cx += step
      ) {
        const s = computeZnccAt(gray, width, height, template, cx, cy, baseWpx * lastScale, baseHpx * lastScale);
        if (s > bestScore) {
          bestScore = s;
          bestCx = cx;
          bestCy = cy;
        }
      }
    }
  }

  // 2. Global coarse search if local match is not strong
  if (bestScore < 0.88) {
    const globalStep = 4;
    for (let cy = 10; cy <= height - 10; cy += globalStep) {
      for (let cx = 10; cx <= width - 10; cx += globalStep) {
        const s = computeZnccAt(gray, width, height, template, cx, cy, baseWpx, baseHpx);
        if (s > bestScore) {
          bestScore = s;
          bestCx = cx;
          bestCy = cy;
          bestScale = 1.0;
        }
      }
    }
  }

  // 3. Fine 1px + scale refinement around best match
  let refinedScore = bestScore;
  let refinedCx = bestCx;
  let refinedCy = bestCy;
  let refinedScale = bestScale;

  for (const scale of [0.8, 0.92, 1.0, 1.12, 1.28]) {
    for (let dy = -3; dy <= 3; dy += 1) {
      for (let dx = -3; dx <= 3; dx += 1) {
        const cx = clamp(bestCx + dx, 4, width - 4);
        const cy = clamp(bestCy + dy, 4, height - 4);
        const s = computeZnccAt(gray, width, height, template, cx, cy, baseWpx * scale, baseHpx * scale);
        if (s > refinedScore) {
          refinedScore = s;
          refinedCx = cx;
          refinedCy = cy;
          refinedScale = scale;
        }
      }
    }
  }

  const found = refinedScore >= 0.44;
  if (!found) {
    return { found: false, score: refinedScore, box: null, scaleRatio: refinedScale };
  }

  const w = clamp((baseWpx * refinedScale) / width, 0.08, 0.92);
  const h = clamp((baseHpx * refinedScale) / height, 0.08, 0.92);
  const cx = clamp(refinedCx / width, 0.02, 0.98);
  const cy = clamp(refinedCy / height, 0.02, 0.98);

  return {
    found: true,
    score: refinedScore,
    scaleRatio: refinedScale,
    box: {
      x: clamp(cx - w / 2, 0, 1 - w),
      y: clamp(cy - h / 2, 0, 1 - h),
      w,
      h,
      cx,
      cy,
    },
  };
}
