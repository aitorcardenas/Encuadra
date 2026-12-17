import {
  MEDIAPIPE_BUNDLE_URL,
  MEDIAPIPE_WASM_URL,
  FACE_MODEL_URL,
} from './config.js';

let detectorInstance = null;
let initPromise = null;
let status = 'idle'; // 'idle' | 'loading' | 'ready' | 'error'
let errorMessage = null;

export function getDetectorStatus() {
  return status;
}

export function getDetectorError() {
  return errorMessage;
}

export async function initFaceDetector() {
  if (detectorInstance) return detectorInstance;
  if (initPromise) return initPromise;

  status = 'loading';
  errorMessage = null;

  initPromise = (async () => {
    try {
      const visionModule = await import(MEDIAPIPE_BUNDLE_URL);
      const { FilesetResolver, FaceDetector } = visionModule;
      const vision = await FilesetResolver.forVisionTasks(MEDIAPIPE_WASM_URL);

      try {
        detectorInstance = await FaceDetector.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: FACE_MODEL_URL,
            delegate: 'GPU',
          },
          runningMode: 'IMAGE',
          minDetectionConfidence: 0.45,
        });
      } catch (_gpuErr) {
        detectorInstance = await FaceDetector.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: FACE_MODEL_URL,
            delegate: 'CPU',
          },
          runningMode: 'IMAGE',
          minDetectionConfidence: 0.45,
        });
      }

      status = 'ready';
      return detectorInstance;
    } catch (err) {
      status = 'error';
      errorMessage = err?.message || 'No se pudo cargar MediaPipe FaceDetector.';
      initPromise = null;
      throw err;
    }
  })();

  return initPromise;
}

/**
 * Detects the primary face inside a canvas and returns normalized bounds [0..1].
 */
export function detectMainFace(canvas) {
  if (!detectorInstance || status !== 'ready') {
    return null;
  }

  const width = canvas.width;
  const height = canvas.height;
  if (!width || !height) return null;

  const result = detectorInstance.detect(canvas);
  const detections = result?.detections;
  if (!detections || detections.length === 0) {
    return null;
  }

  let best = null;
  let bestWeight = -Infinity;

  for (const det of detections) {
    const box = det.boundingBox;
    if (!box || box.width <= 0 || box.height <= 0) continue;

    const x = Math.max(0, box.originX / width);
    const y = Math.max(0, box.originY / height);
    const w = Math.min(1 - x, box.width / width);
    const h = Math.min(1 - y, box.height / height);
    const cx = x + w / 2;
    const cy = y + h / 2;

    const area = w * h;
    const distCenter = Math.hypot(cx - 0.5, cy - 0.5);
    const weight = area * (1 - 0.25 * distCenter);

    if (weight > bestWeight) {
      bestWeight = weight;
      best = {
        x,
        y,
        w,
        h,
        cx,
        cy,
        confidence: det.categories?.[0]?.score ?? 1,
      };
    }
  }

  return best;
}
