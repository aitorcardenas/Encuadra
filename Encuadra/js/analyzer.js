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

/**
 * Computes luminance histogram stats and 4-neighbor Laplacian variance from ImageData.
 */
export function computePixelMetrics(imageData) {
  const { data, width, height } = imageData;
  const totalPixels = width * height;
  if (totalPixels === 0) {
    return {
      light: { blownPct: 0, crushedPct: 0, meanLuma: 0, bins: new Array(16).fill(0) },
      sharpness: { laplacianVar: 0 },
    };
  }

  const luma = new Float32Array(totalPixels);
  const bins = new Array(16).fill(0);
  let blownCount = 0;
  let crushedCount = 0;
  let lumaSum = 0;

  for (let i = 0, p = 0; i < data.length; i += 4, p += 1) {
    const y = 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2];
    luma[p] = y;
    lumaSum += y;

    if (y > THRESHOLDS.blownLuma) blownCount += 1;
    if (y < THRESHOLDS.crushedLuma) crushedCount += 1;

    const bin = Math.min(15, Math.max(0, Math.floor(y / 16)));
    bins[bin] += 1;
  }

  const normalizedBins = bins.map((count) => count / totalPixels);

  let lapSum = 0;
  let lapSqSum = 0;
  let lapCount = 0;

  for (let row = 1; row < height - 1; row += 1) {
    const rowOffset = row * width;
    for (let col = 1; col < width - 1; col += 1) {
      const idx = rowOffset + col;
      const lap =
        luma[idx - width] +
        luma[idx + width] +
        luma[idx - 1] +
        luma[idx + 1] -
        4 * luma[idx];
      lapSum += lap;
      lapSqSum += lap * lap;
      lapCount += 1;
    }
  }

  let laplacianVar = 0;
  if (lapCount > 0) {
    const meanLap = lapSum / lapCount;
    laplacianVar = Math.max(0, lapSqSum / lapCount - meanLap * meanLap);
  }

  return {
    light: {
      blownPct: (blownCount / totalPixels) * 100,
      crushedPct: (crushedCount / totalPixels) * 100,
      meanLuma: lumaSum / totalPixels,
      bins: normalizedBins,
    },
    sharpness: {
      laplacianVar,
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
  const { light, sharpness } = computePixelMetrics(imageData);

  return {
    width: targetW,
    height: targetH,
    aspectRatio: targetW / targetH,
    face,
    detectorStatus,
    detectorError,
    light,
    sharpness,
  };
}
