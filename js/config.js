export const MEDIAPIPE_BUNDLE_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/vision_bundle.mjs';

export const MEDIAPIPE_WASM_URL =
  'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.18/wasm';

export const FACE_MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite';

export const ANALYSIS_WIDTH = 160;
export const ANALYSIS_INTERVAL_MS = 110; // ~9 Hz for responsive tracking

export const WEIGHTS = Object.freeze({
  composition: 2.5,
  borders: 1.5,
  light: 2.0,
  lines: 1.0,
  horizon: 1.5,
  sharpness: 1.5,
});

export const ASPECT_FORMATS = Object.freeze({
  '3:4': { label: '3:4', ratio: 3 / 4 },
  '4:5': { label: '4:5', ratio: 4 / 5 },
  '1:1': { label: '1:1', ratio: 1 },
  '16:9': { label: '16:9', ratio: 9 / 16 }, // Vertical 9:16 mobile framing
});

export const LOOKS = Object.freeze([
  { id: 'original', label: 'Original' },
  { id: 'estadio', label: 'Estadio' },
  { id: 'amanecer', label: 'Amanecer' },
  { id: 'azul', label: 'Azul' },
  { id: 'contraste', label: 'Contraste' },
]);

export const FOCAL_LENGTHS = Object.freeze([24, 35, 50, 85, 135]);
export const BASE_FOCAL_MM = 26;

export const DIGITAL_ZOOM_MIN = 1.0;
export const DIGITAL_ZOOM_MAX = 8.0;
export const DIGITAL_ZOOM_STEP = 0.5;
export const DIGITAL_ZOOM_PRESETS = Object.freeze([1, 2, 4, 8]);

export const THRESHOLDS = Object.freeze({
  headroomMin: 0.05,
  headroomMax: 0.15,
  faceWidthMin: 0.15,
  faceWidthMax: 0.35,
  horizonIdealDeg: 2.0,
  blownLuma: 245,
  crushedLuma: 15,
  blurryLaplacianVar: 65,
  perfectScore: 9.0,
  perfectHoldMs: 1000,
  readyHoldMs: 500, // ~0.5s stable for Framed "Listo"
  proAlertScore: 9.5,
  smoothingWindow: 6,
});

export const SAMPLE_IMAGES = Object.freeze({
  good: './assets/sample-portrait.jpg',
  offcenter: './assets/sample-offcenter.jpg',
});

export const CALIBRATION_STORAGE_KEY = 'encuadra_pro_calibration_v1';
export const CALIBRATION_MAP_STORAGE_KEY = 'encuadra_pro_calibration_v2';
export const CAMERA_PREFS_STORAGE_KEY = 'encuadra_camera_prefs_v1';
