import { ANALYSIS_WIDTH, THRESHOLDS } from './config.js';
import {
  detectMainFace,
  getDetectorError,
  getDetectorStatus,
} from './faceDetector.js';

const analysisCanvas = document.createElement('canvas');
const analysisCtx = analysisCanvas.getContext('2d', { willReadFrequently: true });

function getSourceDimensions(source) {
  if (!source) return { width: 0, height: 0 };
  if ('videoWidth' in source && source.videoWidth > 0) {
    return { width: source.videoWidth, height: source.videoHeight };
  }
  if ('naturalWidth' in source && source.naturalWidth > 0) {
    return { width: source.naturalWidth, height: source.naturalHeight };
  }
  return { width: source.width || 0, height: source.height || 0 };
}

function classifyLightDirection(leftLuma, rightLuma, topLuma, bottomLuma, centerLuma, blownPct) {
  const lrDiff = leftLuma - rightLuma;
  const tbDiff = topLuma - bottomLuma;

  if (blownPct > 12 && topLuma - centerLuma > 35) {
    return 'Contraluz';
  }
  if (Math.abs(lrDiff) < 16 && Math.abs(tbDiff) < 18) {
    return 'Luz uniforme';
  }
  if (Math.abs(lrDiff) >= Math.abs(tbDiff)) {
    return lrDiff > 0 ? 'Luz lateral izq.' : 'Luz lateral der.';
  }
  return tbDiff > 0 ? 'Luz desde arriba' : 'Luz desde abajo';
}

/**
 * Computes full-scene real pixel metrics from ImageData:
 * - Luminance histogram, hard shadows, and light direction
 * - 4-neighbor Laplacian variance (sharpness/blur)
 * - Sobel edge energy, dominant/leading lines, and vertical/horizontal straightness
 * - Saliency grid for main visual object/subject + left/right visual balance
 * - Outer border clutter (cut-offs / distractions near frame edges)
 */
export function computePixelMetrics(imageData) {
  const { data, width, height } = imageData;
  const totalPixels = width * height;
  if (totalPixels === 0 || width < 16 || height < 16) {
    return {
      light: {
        blownPct: 0,
        crushedPct: 0,
        meanLuma: 0,
        lumaStd: 0,
        direction: 'Sin señal',
        bins: new Array(16).fill(0),
      },
      sharpness: { laplacianVar: 0 },
      lines: {
        verticalDevDeg: null,
        verticalCount: 0,
        horizontalDevDeg: null,
        horizontalCount: 0,
        leadingRatio: 0,
        dominantEdgeRatio: 0,
      },
      borders: { clutterRatio: 0, worstEdge: null },
      scene: {
        hasDetail: false,
        subject: null,
        lrImbalance: 0,
        comX: 0.5,
        comY: 0.5,
        meanEnergy: 0,
      },
    };
  }

  const luma = new Float32Array(totalPixels);
  const sat = new Float32Array(totalPixels);
  const bins = new Array(16).fill(0);

  let blownCount = 0;
  let crushedCount = 0;
  let lumaSum = 0;
  let lumaSqSum = 0;

  let leftSum = 0;
  let leftCount = 0;
  let rightSum = 0;
  let rightCount = 0;
  let topSum = 0;
  let topCount = 0;
  let bottomSum = 0;
  let bottomCount = 0;
  let centerSum = 0;
  let centerCount = 0;

  const halfW = width * 0.5;
  const halfH = height * 0.5;

  for (let row = 0; row < height; row += 1) {
    const rowOff = row * width;
    for (let col = 0; col < width; col += 1) {
      const p = rowOff + col;
      const i = p * 4;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];

      const y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      luma[p] = y;
      lumaSum += y;
      lumaSqSum += y * y;

      const maxC = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const minC = r < g ? (r < b ? r : b) : (g < b ? g : b);
      sat[p] = maxC - minC;

      if (y > THRESHOLDS.blownLuma) blownCount += 1;
      if (y < THRESHOLDS.crushedLuma) crushedCount += 1;

      const bin = Math.min(15, Math.max(0, Math.floor(y / 16)));
      bins[bin] += 1;

      if (col < halfW) {
        leftSum += y;
        leftCount += 1;
      } else {
        rightSum += y;
        rightCount += 1;
      }

      if (row < halfH) {
        topSum += y;
        topCount += 1;
      } else {
        bottomSum += y;
        bottomCount += 1;
      }

      if (col > width * 0.25 && col < width * 0.75 && row > height * 0.25 && row < height * 0.75) {
        centerSum += y;
        centerCount += 1;
      }
    }
  }

  const meanLuma = lumaSum / totalPixels;
  const lumaStd = Math.sqrt(Math.max(0, lumaSqSum / totalPixels - meanLuma * meanLuma));
  const blownPct = (blownCount / totalPixels) * 100;
  const crushedPct = (crushedCount / totalPixels) * 100;
  const lightDirection = classifyLightDirection(
    leftSum / Math.max(1, leftCount),
    rightSum / Math.max(1, rightCount),
    topSum / Math.max(1, topCount),
    bottomSum / Math.max(1, bottomCount),
    centerSum / Math.max(1, centerCount),
    blownPct
  );

  // Grid for saliency (16 x 16 blocks)
  const GRID = 16;
  const gridEnergy = new Float32Array(GRID * GRID);
  const gridCounts = new Uint16Array(GRID * GRID);

  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;

  let strongEdgeCount = 0;
  let leadingCount = 0;
  let vertDevSum = 0;
  let vertCount = 0;
  let horizDevSum = 0;
  let horizCount = 0;

  let borderEdgeSum = 0;
  let borderPixelCount = 0;
  let innerEdgeSum = 0;
  let innerPixelCount = 0;
  let leftEdgeSum = 0;
  let leftEdgeCnt = 0;
  let rightEdgeSum = 0;
  let rightEdgeCnt = 0;
  let topEdgeSum = 0;
  let topEdgeCnt = 0;
  let bottomEdgeSum = 0;
  let bottomEdgeCnt = 0;

  let totalEnergySum = 0;
  let leftEnergy = 0;
  let rightEnergy = 0;
  let comXSum = 0;
  let comYSum = 0;

  const marginX = Math.max(4, Math.round(width * 0.08));
  const marginY = Math.max(4, Math.round(height * 0.08));

  for (let row = 1; row < height - 1; row += 1) {
    const rowOff = row * width;
    const gyIdx = Math.min(GRID - 1, Math.floor((row / height) * GRID));

    for (let col = 1; col < width - 1; col += 1) {
      const idx = rowOff + col;
      const lap =
        luma[idx - width] +
        luma[idx + width] +
        luma[idx - 1] +
        luma[idx + 1] -
        4 * luma[idx];
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount += 1;

      // Sobel gradients
      const tl = luma[idx - width - 1];
      const tc = luma[idx - width];
      const tr = luma[idx - width + 1];
      const ml = luma[idx - 1];
      const mr = luma[idx + 1];
      const bl = luma[idx + width - 1];
      const bc = luma[idx + width];
      const br = luma[idx + width + 1];

      const gx = (tr + 2 * mr + br) - (tl + 2 * ml + bl);
      const gy = (bl + 2 * bc + br) - (tl + 2 * tc + tr);
      const gradMag = Math.abs(gx) + Math.abs(gy);

      // Visual interest energy
      const energy = 0.65 * gradMag + 0.25 * Math.abs(luma[idx] - meanLuma) + 0.1 * sat[idx];
      totalEnergySum += energy;

      const normX = col / width;
      const normY = row / height;
      comXSum += normX * energy;
      comYSum += normY * energy;
      if (col < halfW) leftEnergy += energy;
      else rightEnergy += energy;

      const gxIdx = Math.min(GRID - 1, Math.floor(normX * GRID));
      const gCell = gyIdx * GRID + gxIdx;
      gridEnergy[gCell] += energy;
      gridCounts[gCell] += 1;

      // Border vs inner edge clutter
      const isLeft = col < marginX;
      const isRight = col >= width - marginX;
      const isTop = row < marginY;
      const isBottom = row >= height - marginY;

      if (isLeft || isRight || isTop || isBottom) {
        borderEdgeSum += gradMag;
        borderPixelCount += 1;
        if (isLeft) {
          leftEdgeSum += gradMag;
          leftEdgeCnt += 1;
        }
        if (isRight) {
          rightEdgeSum += gradMag;
          rightEdgeCnt += 1;
        }
        if (isTop) {
          topEdgeSum += gradMag;
          topEdgeCnt += 1;
        }
        if (isBottom) {
          bottomEdgeSum += gradMag;
          bottomEdgeCnt += 1;
        }
      } else {
        innerEdgeSum += gradMag;
        innerPixelCount += 1;
      }

      // Line orientation analysis on strong edges
      if (gradMag > 65) {
        strongEdgeCount += 1;
        // Edge tangent angle in degrees [-90, 90)
        let angleDeg = (Math.atan2(gy, gx) * 180) / Math.PI + 90;
        while (angleDeg >= 90) angleDeg -= 180;
        while (angleDeg < -90) angleDeg += 180;

        const absAngle = Math.abs(angleDeg);
        if (absAngle >= 76) {
          // Near-vertical edge (90 deg)
          vertDevSum += 90 - absAngle;
          vertCount += 1;
        } else if (absAngle <= 14) {
          // Near-horizontal edge (0 deg)
          horizDevSum += absAngle;
          horizCount += 1;
        } else if (absAngle > 16 && absAngle < 74) {
          leadingCount += 1;
        }
      }
    }
  }

  let laplacianVar = 0;
  if (lapCount > 0) {
    const meanLap = lapSum / lapCount;
    laplacianVar = Math.max(0, lapSqSum / lapCount - meanLap * meanLap);
  }

  const innerMeanEdge = innerEdgeSum / Math.max(1, innerPixelCount);
  const borderMeanEdge = borderEdgeSum / Math.max(1, borderPixelCount);
  const clutterRatio = innerMeanEdge > 2 ? borderMeanEdge / innerMeanEdge : 0;

  let worstEdge = null;
  if (clutterRatio > 1.05) {
    const edgeAvgs = [
      { edge: 'left', val: leftEdgeSum / Math.max(1, leftEdgeCnt) },
      { edge: 'right', val: rightEdgeSum / Math.max(1, rightEdgeCnt) },
      { edge: 'top', val: topEdgeSum / Math.max(1, topEdgeCnt) },
      { edge: 'bottom', val: bottomEdgeSum / Math.max(1, bottomEdgeCnt) },
    ].sort((a, b) => b.val - a.val);
    worstEdge = edgeAvgs[0].edge;
  }

  // Compute salient subject box from 16x16 energy grid
  const meanEnergy = totalEnergySum / Math.max(1, lapCount);
  const hasDetail = meanEnergy >= 4.5 && lumaStd >= 6;
  let subject = null;

  if (hasDetail) {
    const cellAvg = new Float32Array(GRID * GRID);
    let maxCell = 0;
    let maxIdx = 0;
    let sumCell = 0;

    for (let i = 0; i < GRID * GRID; i += 1) {
      cellAvg[i] = gridCounts[i] > 0 ? gridEnergy[i] / gridCounts[i] : 0;
      sumCell += cellAvg[i];
      if (cellAvg[i] > maxCell) {
        maxCell = cellAvg[i];
        maxIdx = i;
      }
    }

    const avgCell = sumCell / (GRID * GRID);
    const threshold = avgCell + (maxCell - avgCell) * 0.42;

    const peakR = Math.floor(maxIdx / GRID);
    const peakC = maxIdx % GRID;

    // Connected flood-fill around the peak saliency cell
    const visited = new Uint8Array(GRID * GRID);
    const queue = [maxIdx];
    visited[maxIdx] = 1;

    let minR = peakR;
    let maxR = peakR;
    let minC = peakC;
    let maxC = peakC;
    let weightedX = 0;
    let weightedY = 0;
    let weightSum = 0;

    while (queue.length > 0) {
      const curr = queue.pop();
      const r = Math.floor(curr / GRID);
      const c = curr % GRID;
      const w = cellAvg[curr];

      if (r < minR) minR = r;
      if (r > maxR) maxR = r;
      if (c < minC) minC = c;
      if (c > maxC) maxC = c;

      weightedX += ((c + 0.5) / GRID) * w;
      weightedY += ((r + 0.5) / GRID) * w;
      weightSum += w;

      for (const [dr, dc] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
        const nr = r + dr;
        const nc = c + dc;
        if (nr < 0 || nr >= GRID || nc < 0 || nc >= GRID) continue;
        const nIdx = nr * GRID + nc;
        if (!visited[nIdx] && cellAvg[nIdx] >= threshold) {
          visited[nIdx] = 1;
          queue.push(nIdx);
        }
      }
    }

    const x = minC / GRID;
    const y = minR / GRID;
    const w = Math.max(0.14, (maxC - minC + 1) / GRID);
    const h = Math.max(0.14, (maxR - minR + 1) / GRID);
    const cx = weightSum > 0 ? weightedX / weightSum : x + w / 2;
    const cy = weightSum > 0 ? weightedY / weightSum : y + h / 2;

    subject = {
      x: Math.min(x, 1 - w),
      y: Math.min(y, 1 - h),
      w,
      h,
      cx,
      cy,
      areaRatio: w * h,
    };
  }

  const lrImbalance =
    Math.abs(leftEnergy - rightEnergy) / Math.max(1e-5, leftEnergy + rightEnergy);

  return {
    light: {
      blownPct,
      crushedPct,
      meanLuma,
      lumaStd,
      direction: lightDirection,
      bins: bins.map((c) => c / totalPixels),
    },
    sharpness: {
      laplacianVar,
    },
    lines: {
      verticalDevDeg: vertCount >= 18 ? vertDevSum / vertCount : null,
      verticalCount: vertCount,
      horizontalDevDeg: horizCount >= 18 ? horizDevSum / horizCount : null,
      horizontalCount: horizCount,
      leadingRatio: strongEdgeCount > 20 ? leadingCount / strongEdgeCount : 0,
      dominantEdgeRatio: strongEdgeCount / Math.max(1, lapCount),
    },
    borders: {
      clutterRatio,
      worstEdge,
    },
    scene: {
      hasDetail,
      subject,
      lrImbalance,
      comX: totalEnergySum > 0 ? comXSum / totalEnergySum : 0.5,
      comY: totalEnergySum > 0 ? comYSum / totalEnergySum : 0.5,
      meanEnergy,
    },
  };
}

/**
 * Analyzes an ROI of a <video>, <img>, or <canvas> on a hidden 160px-wide canvas.
 */
export function analyzeSource(source, roiNorm = { x: 0, y: 0, w: 1, h: 1 }, options = {}) {
  const { width: srcW, height: srcH } = getSourceDimensions(source);
  if (!srcW || !srcH) return null;

  const sx = Math.max(0, Math.min(srcW - 1, roiNorm.x * srcW));
  const sy = Math.max(0, Math.min(srcH - 1, roiNorm.y * srcH));
  const sw = Math.max(2, Math.min(srcW - sx, roiNorm.w * srcW));
  const sh = Math.max(2, Math.min(srcH - sy, roiNorm.h * srcH));

  const targetW = ANALYSIS_WIDTH;
  const targetH = Math.max(40, Math.round(targetW * (sh / sw)));

  if (analysisCanvas.width !== targetW || analysisCanvas.height !== targetH) {
    analysisCanvas.width = targetW;
    analysisCanvas.height = targetH;
  }

  analysisCtx.save();
  analysisCtx.clearRect(0, 0, targetW, targetH);
  if (options.mirrorX) {
    analysisCtx.translate(targetW, 0);
    analysisCtx.scale(-1, 1);
  }
  analysisCtx.drawImage(source, sx, sy, sw, sh, 0, 0, targetW, targetH);
  analysisCtx.restore();

  const detectorStatus = getDetectorStatus();
  const detectorError = getDetectorError();
  let face = null;

  if (detectorStatus === 'ready') {
    try {
      face = detectMainFace(analysisCanvas);
    } catch (_err) {
      face = null;
    }
  }

  const imageData = analysisCtx.getImageData(0, 0, targetW, targetH);
  const metrics = computePixelMetrics(imageData);

  return {
    width: targetW,
    height: targetH,
    aspectRatio: targetW / targetH,
    face,
    detectorStatus,
    detectorError,
    imageData,
    ...metrics,
  };
}
