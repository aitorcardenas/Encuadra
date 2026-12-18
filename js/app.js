import {
  ANALYSIS_INTERVAL_MS,
  ASPECT_FORMATS,
  BASE_FOCAL_MM,
  CALIBRATION_MAP_STORAGE_KEY,
  CALIBRATION_STORAGE_KEY,
  CAMERA_PREFS_STORAGE_KEY,
  DIGITAL_ZOOM_MAX,
  DIGITAL_ZOOM_MIN,
  DIGITAL_ZOOM_PRESETS,
  DIGITAL_ZOOM_STEP,
  FOCAL_LENGTHS,
  LOOKS,
  SAMPLE_IMAGES,
  THRESHOLDS,
} from './config.js';
import { initFaceDetector, getDetectorStatus, getDetectorError } from './faceDetector.js';
import { analyzeSource } from './analyzer.js';
import { evaluateFrame, ScoreTracker, clamp } from './scorer.js';
import { HorizonSensor } from './sensors.js';
import { SoundFeedback } from './audio.js';
import { renderOverlay } from './overlay.js';
import {
  applyDigitalZoomToRoi,
  classifyVideoDevices,
  computeEffectiveBaseFocal,
  computeProFrameRatio,
  findPreferredLens,
  formatZoom,
  loadCalibrationMap,
  loadCameraPrefs,
  saveCalibrationMap,
  saveCameraPrefs,
} from './cameraLenses.js';
import { extractTemplate, trackTemplate } from './tracker.js';
import { scanScene } from './sceneScanner.js';
import { renderEditedCanvas } from './editor.js';

const PART_ORDER = ['composition', 'borders', 'light', 'lines', 'horizon', 'sharpness'];
const RING_CIRCUMFERENCE = 2 * Math.PI * 26;

const DEFAULT_REAR_LENS = Object.freeze({
  id: 'default',
  deviceId: null,
  rawLabel: '',
  role: 'wide',
  label: '1x',
  shortName: 'Principal',
  baseFocalMm: BASE_FOCAL_MM,
});

const state = {
  screen: 'home', // 'home' | 'camera' | 'test'
  cameraMode: 'mobile', // 'mobile' | 'pro'
  facingMode: 'environment',
  stream: null,
  analysisTimer: null,
  showCameraBreakdown: false,
  showCalibration: false,
  focalMm: 50,
  aspectFormat: '3:4',
  rearLenses: [],
  canDistinguishLenses: false,
  lensNotice: null,
  activeLens: { ...DEFAULT_REAR_LENS },
  zoom: 1.0,
  zoomMode: 'digital', // 'optical' | 'digital'
  zoomMin: DIGITAL_ZOOM_MIN,
  zoomMax: DIGITAL_ZOOM_MAX,
  opticalMaxZoom: 1.0,
  lastOpticalApplyMs: 0,
  cameraPrefs: loadCameraPrefs(CAMERA_PREFS_STORAGE_KEY),
  calibrationMap: loadCalibrationMap(CALIBRATION_MAP_STORAGE_KEY, CALIBRATION_STORAGE_KEY),
  soundEnabled: true,
  deferredInstallPrompt: null,
  testSampleKey: 'good',
  testObjectUrl: null,
  thumbBlobUrl: null,
  framed: {
    scanState: 'idle', // 'idle' | 'tracking' | 'ready' | 'lost'
    template: null,
    targetBox: null,
    trackedBox: null,
    lastTrack: null,
    label: '',
    advice: '',
    readySinceMs: null,
    readySoundPlayed: false,
    pendingScan: false,
    invalidatedMsg: null,
  },
  editor: {
    sourceCanvas: document.createElement('canvas'),
    look: 'original',
    brightness: 0,
    contrast: 0,
    saturation: 0,
  },
};

const tracker = new ScoreTracker();
const horizonSensor = new HorizonSensor();
const sound = new SoundFeedback();

const els = {
  screenHome: document.getElementById('screen-home'),
  screenCamera: document.getElementById('screen-camera'),
  screenTest: document.getElementById('screen-test'),

  btnModeMobile: document.getElementById('btn-mode-mobile'),
  btnModePro: document.getElementById('btn-mode-pro'),
  btnModeTest: document.getElementById('btn-mode-test'),
  btnInstallPwa: document.getElementById('btn-install-pwa'),
  installManualHint: document.getElementById('install-manual-hint'),

  cameraStage: document.getElementById('camera-stage'),
  cameraVideo: document.getElementById('camera-video'),
  cameraOverlay: document.getElementById('camera-overlay'),
  perfectBorder: document.getElementById('perfect-border'),
  cameraErrorPanel: document.getElementById('camera-error-panel'),
  cameraErrorTitle: document.getElementById('camera-error-title'),
  cameraErrorText: document.getElementById('camera-error-text'),
  btnCameraRetry: document.getElementById('btn-camera-retry'),
  btnCameraToTest: document.getElementById('btn-camera-to-test'),

  btnCamBack: document.getElementById('btn-cam-back'),
  camModePill: document.getElementById('cam-mode-pill'),
  btnIosLevel: document.getElementById('btn-ios-level'),
  btnSoundToggle: document.getElementById('btn-sound-toggle'),

  camScoreBtn: document.getElementById('cam-score-btn'),
  camRingProgress: document.getElementById('cam-ring-progress'),
  camScoreValue: document.getElementById('cam-score-value'),
  camHorizonBadge: document.getElementById('cam-horizon-badge'),
  camDetectorBadge: document.getElementById('cam-detector-badge'),
  formatBar: document.getElementById('format-bar'),
  camLensZoomBadge: document.getElementById('cam-lens-zoom-badge'),

  camBreakdownPanel: document.getElementById('cam-breakdown-panel'),
  camBreakdownList: document.getElementById('cam-breakdown-list'),
  camScaleNote: document.getElementById('cam-scale-note'),
  camInstructionPill: document.getElementById('cam-instruction-pill'),
  camAdviceSub: document.getElementById('cam-advice-sub'),

  lensZoomDock: document.getElementById('lens-zoom-dock'),
  lensFallbackNote: document.getElementById('lens-fallback-note'),
  lensSelector: document.getElementById('lens-selector'),
  btnZoomOut: document.getElementById('btn-zoom-out'),
  zoomReadout: document.getElementById('zoom-readout'),
  btnZoomIn: document.getElementById('btn-zoom-in'),

  mobileControls: document.getElementById('mobile-controls'),
  lastThumbImg: document.getElementById('last-thumb-img'),
  btnFlipCamera: document.getElementById('btn-flip-camera'),
  btnShutter: document.getElementById('btn-shutter'),
  btnScanScene: document.getElementById('btn-scan-scene'),
  btnDiscardScan: document.getElementById('btn-discard-scan'),

  proControls: document.getElementById('pro-controls'),
  focalBar: document.getElementById('focal-bar'),
  btnCalibToggle: document.getElementById('btn-calib-toggle'),
  calibPanel: document.getElementById('calib-panel'),
  calibLensLabel: document.getElementById('calib-lens-label'),
  calibXInput: document.getElementById('calib-x'),
  calibYInput: document.getElementById('calib-y'),
  calibXVal: document.getElementById('calib-x-val'),
  calibYVal: document.getElementById('calib-y-val'),
  btnCalibReset: document.getElementById('btn-calib-reset'),

  editorModal: document.getElementById('editor-modal'),
  editorCanvas: document.getElementById('editor-canvas'),
  editorLooksBar: document.getElementById('editor-looks-bar'),
  editBrightness: document.getElementById('edit-brightness'),
  editContrast: document.getElementById('edit-contrast'),
  editSaturation: document.getElementById('edit-saturation'),
  editBrightnessVal: document.getElementById('edit-brightness-val'),
  editContrastVal: document.getElementById('edit-contrast-val'),
  editSaturationVal: document.getElementById('edit-saturation-val'),
  editorSaveNote: document.getElementById('editor-save-note'),
  btnEditorDelete: document.getElementById('btn-editor-delete'),
  btnEditorSave: document.getElementById('btn-editor-save'),

  btnTestBack: document.getElementById('btn-test-back'),
  testSampleTabs: document.getElementById('test-sample-tabs'),
  testFileInput: document.getElementById('test-file-input'),
  testImage: document.getElementById('test-image'),
  testOverlay: document.getElementById('test-overlay'),
  testRingProgress: document.getElementById('test-ring-progress'),
  testScoreValue: document.getElementById('test-score-value'),
  testInstructionPill: document.getElementById('test-instruction-pill'),
  testBreakdownList: document.getElementById('test-breakdown-list'),
  testScaleNote: document.getElementById('test-scale-note'),
  testRawStats: document.getElementById('test-raw-stats'),
};

function isUsingFrontCamera() {
  return state.cameraMode === 'mobile' && state.facingMode === 'user';
}

function getCurrentLensKey() {
  if (isUsingFrontCamera()) return 'front';
  return state.activeLens?.deviceId || state.activeLens?.role || 'default';
}

function getActiveCalibration() {
  const key = getCurrentLensKey();
  return (
    state.calibrationMap[key] ||
    state.calibrationMap[state.activeLens?.role] ||
    state.calibrationMap.default || { x: 0, y: 0 }
  );
}

function setActiveCalibration(x, y) {
  const key = getCurrentLensKey();
  const next = {
    x: clamp(Number(x) || 0, -0.25, 0.25),
    y: clamp(Number(y) || 0, -0.25, 0.25),
  };
  state.calibrationMap[key] = next;
  if (state.activeLens?.role) {
    state.calibrationMap[state.activeLens.role] = next;
  }
  saveCalibrationMap(CALIBRATION_MAP_STORAGE_KEY, state.calibrationMap);
}

function getEffectiveDigitalZoom() {
  return state.zoomMode === 'digital' ? state.zoom : 1;
}

function persistCameraPrefs() {
  const lensKey = getCurrentLensKey();
  const nextZoomByLens = {
    ...(state.cameraPrefs.zoomByLens || {}),
    [lensKey]: state.zoom,
  };
  state.cameraPrefs = {
    deviceId: isUsingFrontCamera() ? state.cameraPrefs.deviceId : state.activeLens?.deviceId || null,
    lensRole: isUsingFrontCamera() ? state.cameraPrefs.lensRole : state.activeLens?.role || 'wide',
    rawLabel: isUsingFrontCamera() ? state.cameraPrefs.rawLabel : state.activeLens?.rawLabel || '',
    zoom: state.zoom,
    zoomByLens: nextZoomByLens,
  };
  saveCameraPrefs(CAMERA_PREFS_STORAGE_KEY, state.cameraPrefs);
}

function setActiveScreen(name) {
  state.screen = name;
  els.screenHome.classList.toggle('active', name === 'home');
  els.screenCamera.classList.toggle('active', name === 'camera');
  els.screenTest.classList.toggle('active', name === 'test');
}

function resetFramedSuggestion(reasonMsg = null) {
  state.framed.scanState = 'idle';
  state.framed.template = null;
  state.framed.targetBox = null;
  state.framed.trackedBox = null;
  state.framed.lastTrack = null;
  state.framed.label = '';
  state.framed.advice = '';
  state.framed.readySinceMs = null;
  state.framed.readySoundPlayed = false;
  state.framed.pendingScan = false;
  state.framed.invalidatedMsg = reasonMsg;

  els.btnDiscardScan.hidden = true;
  els.perfectBorder.classList.remove('is-active');
  els.camInstructionPill.classList.remove('is-ready-framed', 'is-lost', 'is-perfect');
  els.camAdviceSub.hidden = true;

  if (state.cameraMode === 'mobile') {
    els.camInstructionPill.textContent = reasonMsg || 'Pulsa ✦ para escanear la escena';
  }
}

function invalidateSuggestionIfActive() {
  if (state.cameraMode === 'mobile' && state.framed.scanState !== 'idle') {
    resetFramedSuggestion('Configuración cambiada, pulsa ✦ para escanear');
  }
}

/**
 * Computes how a video element with object-fit: cover maps its intrinsic pixels onto the CSS stage.
 */
function getCoverMapping(videoW, videoH, stageW, stageH) {
  if (!videoW || !videoH || !stageW || !stageH) {
    return { scale: 1, offsetX: 0, offsetY: 0, roiNorm: { x: 0, y: 0, w: 1, h: 1 } };
  }
  const scale = Math.max(stageW / videoW, stageH / videoH);
  const renderedW = videoW * scale;
  const renderedH = videoH * scale;
  const offsetX = (renderedW - stageW) / 2;
  const offsetY = (renderedH - stageH) / 2;

  return {
    scale,
    offsetX,
    offsetY,
    renderedW,
    renderedH,
    roiNorm: {
      x: clamp(offsetX / renderedW, 0, 1),
      y: clamp(offsetY / renderedH, 0, 1),
      w: clamp(stageW / renderedW, 0.05, 1),
      h: clamp(stageH / renderedH, 0.05, 1),
    },
  };
}

/**
 * Computes the active format frame (3:4, 4:5, 1:1, 16:9) inside the stage,
 * returning both unzoomed analysis ROI (always original frame) and zoomed capture ROI.
 */
function getAspectFrameLayout(stageW, stageH, videoW, videoH) {
  const format = ASPECT_FORMATS[state.aspectFormat] || ASPECT_FORMATS['3:4'];
  const targetRatio = format.ratio;

  const maxW = stageW * 0.94;
  const maxH = stageH * 0.72;
  let frameW = maxW;
  let frameH = frameW / targetRatio;

  if (frameH > maxH) {
    frameH = maxH;
    frameW = frameH * targetRatio;
  }

  const frameRect = {
    x: Math.round((stageW - frameW) / 2),
    y: Math.round(clamp((stageH - frameH) * 0.36, 54, stageH - frameH - 10)),
    w: Math.round(frameW),
    h: Math.round(frameH),
  };

  if (!videoW || !videoH) {
    const unit = { x: 0, y: 0, w: 1, h: 1 };
    return { frameRect, unzoomedRoiNorm: unit, captureRoiNorm: unit };
  }

  const cover = getCoverMapping(videoW, videoH, stageW, stageH);
  // Original unzoomed video ROI corresponding to the aspect frame
  const unzoomedRoiNorm = {
    x: clamp((cover.offsetX + frameRect.x) / cover.renderedW, 0, 0.98),
    y: clamp((cover.offsetY + frameRect.y) / cover.renderedH, 0, 0.98),
    w: clamp(frameRect.w / cover.renderedW, 0.04, 1),
    h: clamp(frameRect.h / cover.renderedH, 0.04, 1),
  };

  // Capture ROI includes digital zoom if active
  const captureRoiNorm = applyDigitalZoomToRoi(unzoomedRoiNorm, getEffectiveDigitalZoom());

  return { frameRect, unzoomedRoiNorm, captureRoiNorm };
}

function getProFrameLayout(stageW, stageH, videoW, videoH) {
  const baseW = stageW * 0.92;
  const baseH = Math.min(stageH * 0.72, baseW * 1.42);
  const adjustedBaseW = baseH / 1.42;

  const effectiveBaseMm = computeEffectiveBaseFocal(
    state.activeLens?.baseFocalMm || BASE_FOCAL_MM,
    state.zoom
  );
  const { ratio, lensTooLong } = computeProFrameRatio(effectiveBaseMm, state.focalMm);

  const frameW = Math.max(96, adjustedBaseW * ratio);
  const frameH = Math.max(136, baseH * ratio);

  const calib = getActiveCalibration();
  const shiftX = calib.x * stageW;
  const shiftY = calib.y * stageH;

  const x = clamp((stageW - frameW) / 2 + shiftX, 6, Math.max(6, stageW - frameW - 6));
  const y = clamp((stageH - frameH) / 2 + shiftY, 6, Math.max(6, stageH - frameH - 6));
  const frameRect = { x, y, w: frameW, h: frameH };

  const cover = getCoverMapping(videoW, videoH, stageW, stageH);
  if (!videoW || !videoH) {
    return { frameRect, roiNorm: { x: 0, y: 0, w: 1, h: 1 }, lensTooLong };
  }

  const visibleRoi = applyDigitalZoomToRoi(cover.roiNorm, getEffectiveDigitalZoom());
  const roiNorm = {
    x: clamp(visibleRoi.x + (frameRect.x / stageW) * visibleRoi.w, 0, 0.98),
    y: clamp(visibleRoi.y + (frameRect.y / stageH) * visibleRoi.h, 0, 0.98),
    w: clamp((frameRect.w / stageW) * visibleRoi.w, 0.04, 1),
    h: clamp((frameRect.h / stageH) * visibleRoi.h, 0.04, 1),
  };

  return { frameRect, roiNorm, lensTooLong };
}

function updateScoreRing(ringEl, valueEl, score, color) {
  if (score === null || !Number.isFinite(score)) {
    valueEl.textContent = '--';
    ringEl.style.strokeDashoffset = String(RING_CIRCUMFERENCE);
    ringEl.dataset.color = 'neutral';
    return;
  }

  const formatted = score >= 9.95 ? '10' : score.toFixed(1).replace('.', ',');
  valueEl.textContent = formatted;
  const progress = clamp(score / 10, 0, 1);
  ringEl.style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - progress));
  ringEl.dataset.color = color;
}

function renderBreakdown(listEl, noteEl, evaluation) {
  listEl.innerHTML = '';

  for (const key of PART_ORDER) {
    const part = evaluation.parts[key];
    const row = document.createElement('div');
    row.className = 'breakdown-row';

    const pct = part.available ? clamp((part.score / part.max) * 100, 0, 100) : 0;
    const scoreText = part.available
      ? `${part.score.toFixed(1).replace('.', ',')} / ${part.max.toFixed(1).replace('.', ',')}`
      : 'N/D';

    row.innerHTML = `
      <div class="breakdown-head">
        <span class="breakdown-label">${part.label}</span>
        <span class="breakdown-detail">${part.detail}</span>
        <span class="breakdown-score ${part.available ? '' : 'is-na'}">${scoreText}</span>
      </div>
      <div class="breakdown-bar-track">
        <div class="breakdown-bar-fill ${part.available ? '' : 'is-na'}" style="width: ${pct.toFixed(0)}%"></div>
      </div>
    `;
    listEl.appendChild(row);
  }

  if (noteEl) {
    if (evaluation.scaledWithoutHorizon && evaluation.hasSubject) {
      noteEl.textContent = 'Horizonte no medible: nota escalada sobre los 9 pts medidos.';
      noteEl.hidden = false;
    } else if (!evaluation.parts.horizon.available && !evaluation.hasSubject) {
      noteEl.textContent = `Horizonte: ${evaluation.parts.horizon.detail}.`;
      noteEl.hidden = false;
    } else {
      noteEl.hidden = true;
    }
  }
}

function updateHorizonUi(horizonState) {
  const showIosBtn =
    state.screen === 'camera' && horizonState.status === 'needs-permission';
  els.btnIosLevel.hidden = !showIosBtn;

  if (horizonState.status === 'active' && Number.isFinite(horizonState.tiltDeg)) {
    els.camHorizonBadge.textContent = `Nivel ${Math.abs(horizonState.tiltDeg).toFixed(1)}°`;
    els.camHorizonBadge.classList.toggle('is-good', Math.abs(horizonState.tiltDeg) <= 2.0);
  } else {
    els.camHorizonBadge.textContent = horizonState.message;
    els.camHorizonBadge.classList.remove('is-good');
  }
}

function updateDetectorBadge() {
  const status = getDetectorStatus();
  if (status === 'ready') {
    els.camDetectorBadge.textContent = 'IA lista';
    els.camDetectorBadge.className = 'hud-badge is-ready';
  } else if (status === 'error') {
    els.camDetectorBadge.textContent = 'IA error';
    els.camDetectorBadge.className = 'hud-badge is-error';
  } else {
    els.camDetectorBadge.textContent = 'Cargando IA…';
    els.camDetectorBadge.className = 'hud-badge';
  }
}

function updateLensZoomHud() {
  const zoomTxt = formatZoom(state.zoom);
  const isOptical = state.zoomMode === 'optical' && state.zoom <= state.opticalMaxZoom;
  const kindTxt = isOptical ? 'Óptico' : 'Digital';
  els.zoomReadout.textContent = zoomTxt;

  if (isUsingFrontCamera()) {
    els.camLensZoomBadge.textContent = `Frontal · ${zoomTxt} ${kindTxt}`;
    return;
  }

  const lens = state.activeLens || DEFAULT_REAR_LENS;
  const lensText = `${lens.label} (${lens.baseFocalMm} mm)`;
  if (state.cameraMode === 'pro') {
    const effBase = computeEffectiveBaseFocal(lens.baseFocalMm, state.zoom);
    els.camLensZoomBadge.textContent =
      effBase !== lens.baseFocalMm
        ? `${lensText} · ${zoomTxt} ${kindTxt} · Base ${effBase} mm`
        : `${lensText} · ${zoomTxt} ${kindTxt}`;
  } else {
    els.camLensZoomBadge.textContent = `${lensText} · ${zoomTxt} ${kindTxt}`;
  }
}

function renderLensControls() {
  els.lensSelector.innerHTML = '';

  if (isUsingFrontCamera()) {
    els.lensFallbackNote.hidden = true;
    for (const preset of DIGITAL_ZOOM_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lens-btn';
      btn.textContent = preset > 1 ? `${formatZoom(preset)} Dig` : '1x';
      btn.dataset.zoomPreset = String(preset);
      btn.classList.toggle('is-active', Math.abs(state.zoom - preset) < 0.12);
      btn.addEventListener('click', () => {
        invalidateSuggestionIfActive();
        setZoom(preset, true);
      });
      els.lensSelector.appendChild(btn);
    }
    return;
  }

  if (state.canDistinguishLenses && state.rearLenses.length > 1) {
    els.lensFallbackNote.hidden = true;
    for (const lens of state.rearLenses) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lens-btn';
      btn.textContent = lens.label;
      btn.title = `${lens.shortName} (~${lens.baseFocalMm} mm)`;
      btn.dataset.deviceId = lens.deviceId;
      btn.classList.toggle('is-active', lens.deviceId === state.activeLens?.deviceId && state.zoom <= 1.1);
      btn.addEventListener('click', () => {
        invalidateSuggestionIfActive();
        if (lens.deviceId === state.activeLens?.deviceId) {
          setZoom(1.0, true);
          return;
        }
        switchRearLens(lens);
      });
      els.lensSelector.appendChild(btn);
    }
    // Also offer 4x & 8x clearly marked digital
    for (const digPreset of [4, 8]) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lens-btn';
      btn.textContent = `${digPreset}x Dig`;
      btn.dataset.zoomPreset = String(digPreset);
      btn.classList.toggle('is-active', Math.abs(state.zoom - digPreset) < 0.12);
      btn.addEventListener('click', () => {
        invalidateSuggestionIfActive();
        setZoom(digPreset, true);
      });
      els.lensSelector.appendChild(btn);
    }
  } else {
    els.lensFallbackNote.textContent =
      state.lensNotice || 'Este navegador solo expone 1 cámara trasera · usa zoom digital';
    els.lensFallbackNote.hidden = false;

    for (const preset of DIGITAL_ZOOM_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'lens-btn';
      btn.textContent = preset > 1 ? `${formatZoom(preset)} Dig` : '1x';
      btn.dataset.zoomPreset = String(preset);
      btn.classList.toggle('is-active', Math.abs(state.zoom - preset) < 0.12);
      btn.addEventListener('click', () => {
        invalidateSuggestionIfActive();
        setZoom(preset, true);
      });
      els.lensSelector.appendChild(btn);
    }
  }
}

function updatePresetActiveState() {
  for (const btn of els.lensSelector.querySelectorAll('[data-zoom-preset]')) {
    const preset = Number(btn.dataset.zoomPreset);
    btn.classList.toggle('is-active', Math.abs(state.zoom - preset) < 0.12);
  }
  for (const btn of els.lensSelector.querySelectorAll('[data-device-id]')) {
    btn.classList.toggle(
      'is-active',
      btn.dataset.deviceId === state.activeLens?.deviceId && state.zoom <= 1.1
    );
  }
}

function inspectTrackZoom(track) {
  if (!track || typeof track.getCapabilities !== 'function') {
    state.zoomMode = 'digital';
    state.zoomMin = DIGITAL_ZOOM_MIN;
    state.zoomMax = DIGITAL_ZOOM_MAX;
    state.opticalMaxZoom = 1.0;
    return;
  }

  try {
    const caps = track.getCapabilities();
    if (
      caps?.zoom &&
      Number.isFinite(caps.zoom.min) &&
      Number.isFinite(caps.zoom.max) &&
      caps.zoom.min >= 0.5 &&
      caps.zoom.min <= 1.2 &&
      caps.zoom.max >= 1.5 &&
      caps.zoom.max <= 30
    ) {
      state.zoomMode = 'optical';
      state.zoomMin = Math.max(DIGITAL_ZOOM_MIN, caps.zoom.min);
      state.opticalMaxZoom = Math.min(DIGITAL_ZOOM_MAX, caps.zoom.max);
      state.zoomMax = DIGITAL_ZOOM_MAX;
      return;
    }
  } catch (_err) {
    // Fallback to digital zoom
  }

  state.zoomMode = 'digital';
  state.zoomMin = DIGITAL_ZOOM_MIN;
  state.zoomMax = DIGITAL_ZOOM_MAX;
  state.opticalMaxZoom = 1.0;
}

function fallbackToDigitalZoom(targetZoom) {
  state.zoomMode = 'digital';
  state.opticalMaxZoom = 1.0;
  state.zoom = Math.round(clamp(targetZoom, DIGITAL_ZOOM_MIN, DIGITAL_ZOOM_MAX) * 100) / 100;
  els.cameraVideo.style.setProperty('--video-scale', String(state.zoom));
  updateLensZoomHud();
  renderLensControls();
  persistCameraPrefs();
}

async function applyHardwareZoomConstraint(track, value) {
  const tryConstraint = async (constraint) => {
    try {
      await track.applyConstraints(constraint);
      return true;
    } catch (_err) {
      return false;
    }
  };

  let applied = await tryConstraint({ advanced: [{ zoom: value }] });
  if (!applied) applied = await tryConstraint({ zoom: value });
  if (!applied) return false;

  if (typeof track.getSettings === 'function' && value >= 1.25) {
    await new Promise((r) => setTimeout(r, 90));
    const currentZoom = track.getSettings()?.zoom;
    if (typeof currentZoom === 'number' && currentZoom <= 1.08) {
      await tryConstraint({ zoom: value });
      await new Promise((r) => setTimeout(r, 90));
      const retryZoom = track.getSettings()?.zoom;
      if (typeof retryZoom === 'number' && retryZoom <= 1.08) {
        return false;
      }
    }
  }
  return true;
}

function setZoom(targetZoom, persist = true) {
  const clamped = Math.round(clamp(targetZoom, state.zoomMin, state.zoomMax) * 100) / 100;
  state.zoom = clamped;

  if (state.zoomMode === 'optical' && clamped <= state.opticalMaxZoom) {
    els.cameraVideo.style.setProperty('--video-scale', '1');
    const track = state.stream?.getVideoTracks()?.[0];
    const now = Date.now();
    if (track && (persist || now - state.lastOpticalApplyMs > 55)) {
      state.lastOpticalApplyMs = now;
      applyHardwareZoomConstraint(track, clamped).then((ok) => {
        if (!ok && state.zoomMode === 'optical') {
          fallbackToDigitalZoom(clamped);
        }
      });
    }
  } else {
    els.cameraVideo.style.setProperty('--video-scale', String(clamped));
  }

  updateLensZoomHud();
  updatePresetActiveState();
  if (persist) {
    persistCameraPrefs();
  }
}

function stepZoom(deltaSign) {
  invalidateSuggestionIfActive();
  const next = Math.round((state.zoom + deltaSign * DIGITAL_ZOOM_STEP) * 2) / 2;
  setZoom(next, true);
}

function stopCameraTracksOnly() {
  if (state.stream) {
    for (const track of state.stream.getTracks()) {
      track.stop();
    }
    state.stream = null;
  }
  els.cameraVideo.srcObject = null;
}

function stopCameraStream() {
  if (state.analysisTimer !== null) {
    clearInterval(state.analysisTimer);
    state.analysisTimer = null;
  }
  stopCameraTracksOnly();
  horizonSensor.stop();
}

function showCameraError(title, message) {
  els.cameraErrorTitle.textContent = title;
  els.cameraErrorText.textContent = message;
  els.cameraErrorPanel.hidden = false;
}

function hideCameraError() {
  els.cameraErrorPanel.hidden = true;
}

async function refreshRearLenses(activeTrack) {
  const activeDeviceId = activeTrack?.getSettings?.()?.deviceId || null;
  if (!navigator.mediaDevices?.enumerateDevices) {
    state.rearLenses = [];
    state.canDistinguishLenses = false;
    state.lensNotice = 'Este navegador solo expone 1 cámara trasera · usa zoom digital';
    state.activeLens = { ...DEFAULT_REAR_LENS, deviceId: activeDeviceId };
    return null;
  }

  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const classified = classifyVideoDevices(devices, activeDeviceId);
    state.rearLenses = classified.rearLenses;
    state.canDistinguishLenses = classified.canDistinguishLenses;
    state.lensNotice = classified.notice;

    const currentMatched =
      state.rearLenses.find((l) => l.deviceId === activeDeviceId) ||
      state.rearLenses[0] || { ...DEFAULT_REAR_LENS, deviceId: activeDeviceId };

    state.activeLens = currentMatched;
    return activeDeviceId;
  } catch (_err) {
    state.rearLenses = [];
    state.canDistinguishLenses = false;
    state.lensNotice = 'Este navegador solo expone 1 cámara trasera · usa zoom digital';
    state.activeLens = { ...DEFAULT_REAR_LENS, deviceId: activeDeviceId };
    return activeDeviceId;
  }
}

async function openVideoStream(videoConstraints) {
  return navigator.mediaDevices.getUserMedia({
    audio: false,
    video: {
      ...videoConstraints,
      width: { ideal: 1280 },
      height: { ideal: 1920 },
    },
  });
}

async function switchRearLens(lens) {
  state.activeLens = lens;
  persistCameraPrefs();
  await startCameraStream({
    deviceId: lens.deviceId,
    keepLoop: true,
    userSelectedLens: true,
  });
}

async function startCameraStream(options = {}) {
  const keepLoop = Boolean(options.keepLoop && state.analysisTimer !== null);
  if (keepLoop) {
    stopCameraTracksOnly();
  } else {
    stopCameraStream();
  }
  hideCameraError();
  tracker.reset();

  updateScoreRing(els.camRingProgress, els.camScoreValue, null, 'neutral');
  els.perfectBorder.classList.remove('is-active');
  if (!keepLoop) {
    resetFramedSuggestion();
  }

  if (!window.isSecureContext) {
    showCameraError(
      'Conexión segura requerida',
      'El navegador bloquea la cámara fuera de HTTPS o localhost. Ábrela en HTTPS (o usa el Modo prueba).'
    );
    return;
  }

  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    showCameraError(
      'Cámara no compatible',
      'Este navegador no ofrece acceso a getUserMedia. Prueba con Chrome o Safari actualizados, o entra en Modo prueba.'
    );
    return;
  }

  const effectiveFacing = state.cameraMode === 'pro' ? 'environment' : state.facingMode;
  const frontActive = state.cameraMode === 'mobile' && effectiveFacing === 'user';
  els.cameraVideo.classList.toggle('is-mirrored', frontActive);
  els.cameraVideo.style.setProperty('--video-scale', '1');

  try {
    let stream;
    if (!frontActive && options.deviceId) {
      try {
        stream = await openVideoStream({ deviceId: { exact: options.deviceId } });
      } catch (_deviceErr) {
        stream = await openVideoStream({ facingMode: { ideal: effectiveFacing } });
      }
    } else {
      stream = await openVideoStream({ facingMode: { ideal: effectiveFacing } });
    }

    if (state.screen !== 'camera') {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    state.stream = stream;
    els.cameraVideo.srcObject = stream;
    await els.cameraVideo.play();

    const activeTrack = stream.getVideoTracks()[0];

    if (!frontActive) {
      const activeDeviceId = await refreshRearLenses(activeTrack);
      if (!options.userSelectedLens && !options.deviceId && state.rearLenses.length > 1) {
        const preferred = findPreferredLens(
          state.rearLenses,
          state.cameraPrefs,
          activeDeviceId
        );
        if (preferred && preferred.deviceId && preferred.deviceId !== activeDeviceId) {
          state.activeLens = preferred;
          return startCameraStream({
            deviceId: preferred.deviceId,
            keepLoop,
            userSelectedLens: true,
          });
        }
      }
    } else {
      state.lensNotice = null;
    }

    inspectTrackZoom(activeTrack);
    setZoom(1.0, false);
    syncCalibrationInputs();
    renderLensControls();
    updateLensZoomHud();

    if (!keepLoop) {
      horizonSensor.start(updateHorizonUi);
      initFaceDetector()
        .then(updateDetectorBadge)
        .catch(updateDetectorBadge);
      updateDetectorBadge();
      startLiveAnalysisLoop();
    }
  } catch (err) {
    let title = 'No se pudo abrir la cámara';
    let msg =
      'Concede permiso de cámara en tu navegador o verifica que ninguna otra app la esté usando.';

    if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
      title = 'Permiso de cámara denegado';
      msg = 'Activa el permiso de cámara para este sitio en los ajustes del navegador y vuelve a intentarlo.';
    } else if (err?.name === 'NotFoundError' || err?.name === 'DevicesNotFoundError') {
      title = 'Sin cámara detectada';
      msg = 'No se encontró ninguna cámara disponible en este dispositivo. Puedes comprobar el análisis en Modo prueba.';
    } else if (err?.name === 'SecurityError') {
      title = 'Hace falta HTTPS o localhost';
      msg = 'El navegador bloqueó la cámara por seguridad. Sirve Encuadra con HTTPS o en localhost.';
    }

    showCameraError(title, msg);
  }
}

function isInsideTargetWithHysteresis(trackBox, targetBox, wasReady) {
  if (!trackBox || !targetBox) return false;
  const pad = wasReady ? 0.035 : 0.0;
  const inX =
    trackBox.cx >= targetBox.x - pad &&
    trackBox.cx <= targetBox.x + targetBox.w + pad;
  const inY =
    trackBox.cy >= targetBox.y - pad &&
    trackBox.cy <= targetBox.y + targetBox.h + pad;

  const sizeRatio = trackBox.w / Math.max(0.05, targetBox.w);
  const sizeOk = wasReady
    ? sizeRatio >= 0.62 && sizeRatio <= 1.52
    : sizeRatio >= 0.72 && sizeRatio <= 1.38;

  return inX && inY && sizeOk;
}

function handleFramedMobileTick(video, stageW, stageH) {
  const isFrontCamera = state.facingMode === 'user';
  const layout = getAspectFrameLayout(stageW, stageH, video.videoWidth, video.videoHeight);

  // Always analyze on the ORIGINAL unzoomed frame inside the active aspect format!
  const analysis = analyzeSource(video, layout.unzoomedRoiNorm, { mirrorX: isFrontCamera });
  if (!analysis) return;

  updateDetectorBadge();
  const horizonState = horizonSensor.getState();

  // Execute one-shot scan when user tapped ✦
  if (state.framed.pendingScan) {
    state.framed.pendingScan = false;
    const scan = scanScene(analysis, analysis.imageData, horizonState);

    if (!scan.ok) {
      resetFramedSuggestion(scan.reason);
    } else {
      state.framed.scanState = 'tracking';
      state.framed.template = extractTemplate(analysis.imageData, scan.motif);
      state.framed.targetBox = scan.targetBox;
      state.framed.trackedBox = scan.motif;
      state.framed.lastTrack = { cx: scan.motif.cx, cy: scan.motif.cy, scaleRatio: 1 };
      state.framed.label = scan.label;
      state.framed.advice = scan.advice;
      state.framed.readySinceMs = null;
      state.framed.readySoundPlayed = false;
      state.framed.invalidatedMsg = null;

      els.btnDiscardScan.hidden = false;
      els.camInstructionPill.classList.remove('is-lost', 'is-ready-framed');
      els.camInstructionPill.textContent = 'Lleva la cruz al recuadro';
      els.camAdviceSub.textContent = scan.advice;
      els.camAdviceSub.hidden = false;
    }
  } else if (state.framed.scanState === 'tracking' || state.framed.scanState === 'ready') {
    const track = trackTemplate(
      analysis.imageData,
      state.framed.template,
      state.framed.lastTrack
    );

    if (!track.found) {
      // Motif lost -> show message, NEVER pick another photo automatically
      state.framed.scanState = 'lost';
      state.framed.trackedBox = null;
      state.framed.readySinceMs = null;
      state.framed.readySoundPlayed = false;

      els.perfectBorder.classList.remove('is-active');
      els.camInstructionPill.classList.remove('is-ready-framed');
      els.camInstructionPill.classList.add('is-lost');
      els.camInstructionPill.textContent = 'Punto perdido, pulsa ✦';
      els.camAdviceSub.hidden = true;
    } else {
      state.framed.trackedBox = track.box;
      state.framed.lastTrack = {
        cx: track.box.cx,
        cy: track.box.cy,
        scaleRatio: track.scaleRatio,
      };

      const wasReady = state.framed.scanState === 'ready';
      const inside = isInsideTargetWithHysteresis(
        track.box,
        state.framed.targetBox,
        wasReady
      );

      const now = Date.now();
      if (inside) {
        if (state.framed.readySinceMs === null) {
          state.framed.readySinceMs = now;
        }
        if (now - state.framed.readySinceMs >= THRESHOLDS.readyHoldMs) {
          state.framed.scanState = 'ready';
          els.camInstructionPill.classList.remove('is-lost');
          els.camInstructionPill.classList.add('is-ready-framed');
          els.camInstructionPill.textContent = 'Listo';
          els.perfectBorder.classList.add('is-active');

          if (!state.framed.readySoundPlayed) {
            state.framed.readySoundPlayed = true;
            sound.playProReadyChime(); // Soft WebAudio beep, no vibration on iPhone
          }
        }
      } else {
        state.framed.readySinceMs = null;
        state.framed.scanState = 'tracking';
        state.framed.readySoundPlayed = false;
        els.perfectBorder.classList.remove('is-active');
        els.camInstructionPill.classList.remove('is-ready-framed', 'is-lost');
        els.camInstructionPill.textContent = 'Lleva la cruz al recuadro';
      }
    }
  }

  // Real scene evaluation for score ring & optional breakdown drawer
  const evaluation = evaluateFrame(analysis, horizonState, { isFrontCamera });
  const tracked = tracker.update(evaluation, Date.now());
  updateScoreRing(els.camRingProgress, els.camScoreValue, tracked.displayScore, tracked.color);

  if (state.showCameraBreakdown) {
    renderBreakdown(els.camBreakdownList, els.camScaleNote, tracked);
  }

  renderOverlay(els.cameraOverlay, {
    isProMode: false,
    frameRect: layout.frameRect,
    horizon: horizonState,
    isPerfectLocked: state.framed.scanState === 'ready',
    framed: state.framed,
  });
}

function handleProModeTick(video, stageW, stageH) {
  const layout = getProFrameLayout(stageW, stageH, video.videoWidth, video.videoHeight);
  const analysis = analyzeSource(video, layout.roiNorm, { mirrorX: false });
  if (!analysis) return;

  updateDetectorBadge();
  const horizonState = horizonSensor.getState();
  const evaluation = evaluateFrame(analysis, horizonState, { isFrontCamera: false });
  const tracked = tracker.update(evaluation, Date.now());

  updateScoreRing(els.camRingProgress, els.camScoreValue, tracked.displayScore, tracked.color);
  els.camInstructionPill.textContent = tracked.instruction;
  els.camInstructionPill.classList.toggle('is-perfect', tracked.isPerfectLocked);
  els.perfectBorder.classList.toggle('is-active', tracked.isPerfectLocked);

  if (state.showCameraBreakdown) {
    renderBreakdown(els.camBreakdownList, els.camScaleNote, tracked);
  }

  renderOverlay(els.cameraOverlay, {
    isProMode: true,
    focalMm: state.focalMm,
    proLensWarning: layout.lensTooLong,
    frameRect: layout.frameRect,
    subject: tracked.activeSubject || analysis.face,
    ghost: tracked.ghost,
    horizon: horizonState,
    isPerfectLocked: tracked.isPerfectLocked,
  });

  if (tracked.shouldTriggerProAlert) {
    sound.playProReadyChime();
  }
}

function startLiveAnalysisLoop() {
  if (state.analysisTimer !== null) {
    clearInterval(state.analysisTimer);
  }

  state.analysisTimer = window.setInterval(() => {
    if (state.screen !== 'camera') return;
    if (!els.editorModal.hidden) return; // Pause live loop while editing photo
    const video = els.cameraVideo;
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;

    const stageRect = els.cameraStage.getBoundingClientRect();
    const stageW = Math.round(stageRect.width);
    const stageH = Math.round(stageRect.height);
    if (!stageW || !stageH) return;

    if (state.cameraMode === 'pro') {
      handleProModeTick(video, stageW, stageH);
    } else {
      handleFramedMobileTick(video, stageW, stageH);
    }
  }, ANALYSIS_INTERVAL_MS);
}

function canShareFileSupported() {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false;
  if (typeof navigator.canShare !== 'function') return false;
  try {
    const dummy = new File([new Blob(['a'], { type: 'image/jpeg' })], 'test.jpg', {
      type: 'image/jpeg',
    });
    return navigator.canShare({ files: [dummy] });
  } catch (_err) {
    return false;
  }
}

function refreshEditorPreview() {
  renderEditedCanvas(state.editor.sourceCanvas, els.editorCanvas, state.editor);
}

function openEditorWithCapture() {
  const video = els.cameraVideo;
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;

  const stageRect = els.cameraStage.getBoundingClientRect();
  const layout = getAspectFrameLayout(
    stageRect.width,
    stageRect.height,
    video.videoWidth,
    video.videoHeight
  );
  const roi = layout.captureRoiNorm;

  const sx = Math.round(roi.x * video.videoWidth);
  const sy = Math.round(roi.y * video.videoHeight);
  const sw = Math.max(1, Math.round(roi.w * video.videoWidth));
  const sh = Math.max(1, Math.round(roi.h * video.videoHeight));

  const src = state.editor.sourceCanvas;
  src.width = sw;
  src.height = sh;
  const ctx = src.getContext('2d', { willReadFrequently: true });

  if (isUsingFrontCamera()) {
    ctx.translate(sw, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);

  sound.playShutterSound();

  // Reset editor adjustments
  state.editor.look = 'original';
  state.editor.brightness = 0;
  state.editor.contrast = 0;
  state.editor.saturation = 0;

  els.editBrightness.value = '0';
  els.editContrast.value = '0';
  els.editSaturation.value = '0';
  els.editBrightnessVal.textContent = '0';
  els.editContrastVal.textContent = '0';
  els.editSaturationVal.textContent = '0';

  for (const btn of els.editorLooksBar.querySelectorAll('.look-btn')) {
    btn.classList.toggle('is-active', btn.dataset.look === 'original');
  }

  els.editorSaveNote.textContent = canShareFileSupported()
    ? 'Al pulsar Guardar se abrirá Compartir: elige «Guardar imagen» para guardarla en Fotos.'
    : 'Al pulsar Guardar se descargará la foto editada en tu dispositivo.';

  refreshEditorPreview();
  els.editorModal.hidden = false;
}

async function saveEditedPhoto() {
  els.btnEditorSave.disabled = true;
  try {
    const blob = await new Promise((resolve) =>
      els.editorCanvas.toBlob((b) => resolve(b), 'image/jpeg', 0.94)
    );
    if (!blob) return;

    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const filename = `encuadra-${stamp}.jpg`;
    const file = new File([blob], filename, { type: 'image/jpeg' });

    if (canShareFileSupported()) {
      try {
        await navigator.share({ files: [file], title: 'Encuadra' });
      } catch (shareErr) {
        if (shareErr?.name === 'AbortError') {
          els.btnEditorSave.disabled = false;
          return;
        }
        triggerBlobDownload(blob, filename);
      }
    } else {
      triggerBlobDownload(blob, filename);
    }

    // Update thumbnail ONLY when saved
    if (state.thumbBlobUrl) {
      URL.revokeObjectURL(state.thumbBlobUrl);
    }
    state.thumbBlobUrl = URL.createObjectURL(blob);
    els.lastThumbImg.src = state.thumbBlobUrl;
    els.lastThumbImg.hidden = false;

    els.editorModal.hidden = true;
  } finally {
    els.btnEditorSave.disabled = false;
  }
}

function triggerBlobDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function openCameraMode(mode) {
  sound.unlock();
  state.cameraMode = mode;
  state.showCalibration = false;
  els.calibPanel.hidden = true;
  els.btnCalibToggle.setAttribute('aria-expanded', 'false');

  const isPro = mode === 'pro';
  els.camModePill.textContent = isPro ? 'Modo profesional · Zapata' : 'Modo móvil';
  els.mobileControls.hidden = isPro;
  els.proControls.hidden = !isPro;
  els.formatBar.hidden = isPro;
  els.btnSoundToggle.hidden = !isPro;
  els.camBreakdownPanel.hidden = !state.showCameraBreakdown;

  setActiveScreen('camera');
  startCameraStream();
}

function buildFormatButtons() {
  els.formatBar.innerHTML = '';
  for (const key of Object.keys(ASPECT_FORMATS)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'format-btn';
    btn.textContent = ASPECT_FORMATS[key].label;
    btn.dataset.format = key;
    btn.classList.toggle('is-active', key === state.aspectFormat);
    btn.addEventListener('click', () => {
      if (state.aspectFormat === key) return;
      state.aspectFormat = key;
      for (const child of els.formatBar.children) {
        child.classList.toggle('is-active', child.dataset.format === key);
      }
      invalidateSuggestionIfActive();
    });
    els.formatBar.appendChild(btn);
  }
}

function buildLookButtons() {
  els.editorLooksBar.innerHTML = '';
  for (const look of LOOKS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'look-btn';
    btn.textContent = look.label;
    btn.dataset.look = look.id;
    btn.classList.toggle('is-active', look.id === state.editor.look);
    btn.addEventListener('click', () => {
      state.editor.look = look.id;
      for (const child of els.editorLooksBar.children) {
        child.classList.toggle('is-active', child.dataset.look === look.id);
      }
      refreshEditorPreview();
    });
    els.editorLooksBar.appendChild(btn);
  }
}

function buildFocalButtons() {
  els.focalBar.innerHTML = '';
  for (const focal of FOCAL_LENGTHS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'focal-btn';
    btn.textContent = `${focal}`;
    btn.dataset.focal = String(focal);
    btn.classList.toggle('is-active', focal === state.focalMm);
    btn.addEventListener('click', () => {
      state.focalMm = focal;
      for (const child of els.focalBar.children) {
        child.classList.toggle('is-active', Number(child.dataset.focal) === focal);
      }
    });
    els.focalBar.appendChild(btn);
  }
}

function syncCalibrationInputs() {
  const calib = getActiveCalibration();
  const xPct = Math.round(calib.x * 100);
  const yPct = Math.round(calib.y * 100);
  els.calibXInput.value = String(xPct);
  els.calibYInput.value = String(yPct);
  els.calibXVal.textContent = `${xPct > 0 ? '+' : ''}${xPct}%`;
  els.calibYVal.textContent = `${yPct > 0 ? '+' : ''}${yPct}%`;
  if (els.calibLensLabel) {
    const lens = state.activeLens || DEFAULT_REAR_LENS;
    els.calibLensLabel.textContent = `Calibración · ${lens.label} (${lens.baseFocalMm} mm)`;
  }
}

async function runTestEvaluation() {
  const img = els.testImage;
  if (!img.complete || !img.naturalWidth) return;

  els.testInstructionPill.textContent = 'Analizando imagen…';

  try {
    await initFaceDetector();
  } catch (_err) {
    // Evaluation will explicitly disclose unavailable detector
  }

  const analysis = analyzeSource(img, { x: 0, y: 0, w: 1, h: 1 }, { mirrorX: false });
  if (!analysis) return;

  const staticHorizon = {
    status: 'unavailable',
    tiltDeg: null,
    message: 'No medible (foto fija)',
  };

  const evaluation = evaluateFrame(analysis, staticHorizon, { isFrontCamera: false });
  const color = evaluation.hasSubject
    ? evaluation.rawScore < 5
      ? 'red'
      : evaluation.rawScore <= 8
        ? 'yellow'
        : 'green'
    : 'neutral';

  updateScoreRing(els.testRingProgress, els.testScoreValue, evaluation.rawScore, color);
  els.testInstructionPill.textContent = evaluation.instruction;
  els.testInstructionPill.classList.toggle(
    'is-perfect',
    evaluation.hasSubject && evaluation.rawScore >= 9.0
  );

  renderBreakdown(els.testBreakdownList, els.testScaleNote, evaluation);

  const subjectTxt = analysis.face
    ? `Persona ${(analysis.face.w * 100).toFixed(0)}% ancho · conf ${(analysis.face.confidence * 100).toFixed(0)}%`
    : analysis.scene?.hasDetail
      ? `Escena · Equil ${Math.round((1 - analysis.scene.lrImbalance) * 100)}%`
      : 'Escena sin detalles';
  els.testRawStats.textContent =
    `${subjectTxt} · ${analysis.light.direction} · ` +
    `Quem ${analysis.light.blownPct.toFixed(1)}% · Somb ${analysis.light.crushedPct.toFixed(1)}% · ` +
    `Laplaciano ${Math.round(analysis.sharpness.laplacianVar)}`;

  const stageRect = els.testImage.getBoundingClientRect();
  renderOverlay(els.testOverlay, {
    isProMode: false,
    frameRect: { x: 0, y: 0, w: stageRect.width, h: stageRect.height },
    subject: evaluation.activeSubject || analysis.face,
    ghost: evaluation.ghost,
    horizon: staticHorizon,
    isPerfectLocked: evaluation.hasSubject && evaluation.rawScore >= 9.0,
  });

  if (getDetectorStatus() === 'error') {
    els.testRawStats.textContent += ` · ${getDetectorError()}`;
  }
}

function loadTestSample(key) {
  state.testSampleKey = key;
  for (const btn of els.testSampleTabs.querySelectorAll('.sample-tab')) {
    btn.classList.toggle('is-active', btn.dataset.sample === key);
  }
  if (key === 'good' || key === 'offcenter') {
    els.testImage.onload = () => runTestEvaluation();
    els.testImage.src = SAMPLE_IMAGES[key];
  }
}

function openTestMode() {
  stopCameraStream();
  setActiveScreen('test');
  loadTestSample(state.testSampleKey);
}

function setupPinchZoom() {
  let pinchStartDist = null;
  let pinchStartZoom = 1;

  const isInteractiveTarget = (target) =>
    Boolean(
      target?.closest?.(
        'button, input, a, .cam-top-hud, .cam-bottom-hud, .breakdown-panel, .camera-error-panel, .editor-modal'
      )
    );

  const touchDist = (t1, t2) =>
    Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);

  els.cameraStage.addEventListener(
    'touchstart',
    (e) => {
      if (state.screen !== 'camera') return;
      if (e.touches.length === 2 && !isInteractiveTarget(e.target)) {
        invalidateSuggestionIfActive();
        pinchStartDist = touchDist(e.touches[0], e.touches[1]);
        pinchStartZoom = state.zoom;
      }
    },
    { passive: false }
  );

  els.cameraStage.addEventListener(
    'touchmove',
    (e) => {
      if (state.screen !== 'camera' || pinchStartDist === null) return;
      if (e.touches.length === 2) {
        e.preventDefault();
        const dist = touchDist(e.touches[0], e.touches[1]);
        if (pinchStartDist > 10) {
          setZoom(pinchStartZoom * (dist / pinchStartDist), false);
        }
      }
    },
    { passive: false }
  );

  const endPinch = () => {
    if (pinchStartDist !== null) {
      pinchStartDist = null;
      persistCameraPrefs();
    }
  };

  els.cameraStage.addEventListener('touchend', endPinch, { passive: true });
  els.cameraStage.addEventListener('touchcancel', endPinch, { passive: true });

  for (const evtName of ['gesturestart', 'gesturechange']) {
    els.cameraStage.addEventListener(
      evtName,
      (e) => {
        if (state.screen === 'camera' && !isInteractiveTarget(e.target)) {
          e.preventDefault();
        }
      },
      { passive: false }
    );
  }
}

function registerEvents() {
  els.btnModeMobile.addEventListener('click', () => openCameraMode('mobile'));
  els.btnModePro.addEventListener('click', () => openCameraMode('pro'));
  els.btnModeTest.addEventListener('click', openTestMode);

  els.btnCamBack.addEventListener('click', () => {
    stopCameraStream();
    setActiveScreen('home');
  });

  els.btnCameraRetry.addEventListener('click', () => startCameraStream());
  els.btnCameraToTest.addEventListener('click', openTestMode);

  els.btnIosLevel.addEventListener('click', async () => {
    await horizonSensor.requestPermission();
    updateHorizonUi(horizonSensor.getState());
  });

  els.btnSoundToggle.addEventListener('click', () => {
    state.soundEnabled = !state.soundEnabled;
    sound.setEnabled(state.soundEnabled);
    if (state.soundEnabled) sound.unlock();
    els.btnSoundToggle.textContent = state.soundEnabled ? 'Sonido ON' : 'Sonido OFF';
    els.btnSoundToggle.classList.toggle('is-muted', !state.soundEnabled);
  });

  els.camScoreBtn.addEventListener('click', () => {
    state.showCameraBreakdown = !state.showCameraBreakdown;
    els.camBreakdownPanel.hidden = !state.showCameraBreakdown;
  });

  els.btnZoomOut.addEventListener('click', () => stepZoom(-1));
  els.btnZoomIn.addEventListener('click', () => stepZoom(1));

  els.btnFlipCamera.addEventListener('click', () => {
    invalidateSuggestionIfActive();
    state.facingMode = state.facingMode === 'environment' ? 'user' : 'environment';
    startCameraStream();
  });

  els.btnShutter.addEventListener('click', openEditorWithCapture);

  els.btnScanScene.addEventListener('click', () => {
    sound.unlock();
    state.framed.pendingScan = true;
    els.camInstructionPill.textContent = 'Escaneando escena…';
  });

  els.btnDiscardScan.addEventListener('click', () => {
    resetFramedSuggestion();
  });

  // Editor events
  els.editBrightness.addEventListener('input', () => {
    state.editor.brightness = Number(els.editBrightness.value);
    els.editBrightnessVal.textContent = String(state.editor.brightness);
    refreshEditorPreview();
  });

  els.editContrast.addEventListener('input', () => {
    state.editor.contrast = Number(els.editContrast.value);
    els.editContrastVal.textContent = String(state.editor.contrast);
    refreshEditorPreview();
  });

  els.editSaturation.addEventListener('input', () => {
    state.editor.saturation = Number(els.editSaturation.value);
    els.editSaturationVal.textContent = String(state.editor.saturation);
    refreshEditorPreview();
  });

  els.btnEditorDelete.addEventListener('click', () => {
    els.editorModal.hidden = true;
  });

  els.btnEditorSave.addEventListener('click', saveEditedPhoto);

  // Pro calibration events
  els.btnCalibToggle.addEventListener('click', () => {
    state.showCalibration = !state.showCalibration;
    els.calibPanel.hidden = !state.showCalibration;
    els.btnCalibToggle.setAttribute('aria-expanded', String(state.showCalibration));
    syncCalibrationInputs();
  });

  els.calibXInput.addEventListener('input', () => {
    const cur = getActiveCalibration();
    setActiveCalibration(Number(els.calibXInput.value) / 100, cur.y);
    syncCalibrationInputs();
  });

  els.calibYInput.addEventListener('input', () => {
    const cur = getActiveCalibration();
    setActiveCalibration(cur.x, Number(els.calibYInput.value) / 100);
    syncCalibrationInputs();
  });

  els.btnCalibReset.addEventListener('click', () => {
    setActiveCalibration(0, 0);
    syncCalibrationInputs();
  });

  els.btnTestBack.addEventListener('click', () => {
    setActiveScreen('home');
  });

  els.testSampleTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.sample-tab');
    if (!btn) return;
    if (btn.dataset.sample === 'upload') {
      els.testFileInput.click();
      return;
    }
    loadTestSample(btn.dataset.sample);
  });

  els.testFileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (state.testObjectUrl) {
      URL.revokeObjectURL(state.testObjectUrl);
    }
    state.testObjectUrl = URL.createObjectURL(file);
    for (const btn of els.testSampleTabs.querySelectorAll('.sample-tab')) {
      btn.classList.toggle('is-active', btn.dataset.sample === 'upload');
    }
    els.testImage.onload = () => runTestEvaluation();
    els.testImage.src = state.testObjectUrl;
  });

  window.addEventListener('resize', () => {
    if (state.screen === 'test' && els.testImage.complete) {
      runTestEvaluation();
    }
  });

  navigator.mediaDevices?.addEventListener?.('devicechange', async () => {
    if (state.screen === 'camera' && !isUsingFrontCamera() && state.stream) {
      const track = state.stream.getVideoTracks()[0];
      await refreshRearLenses(track);
      renderLensControls();
      updateLensZoomHud();
    }
  });

  const standaloneMq = window.matchMedia?.('(display-mode: standalone)');
  const syncStandaloneMode = () => {
    const isStandalone = Boolean(standaloneMq?.matches || window.navigator.standalone === true);
    document.body.classList.toggle('is-standalone', isStandalone);
    if (isStandalone) {
      els.btnInstallPwa.hidden = true;
      els.installManualHint.hidden = true;
    }
  };
  syncStandaloneMode();
  standaloneMq?.addEventListener?.('change', syncStandaloneMode);

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    els.btnInstallPwa.hidden = false;
    els.installManualHint.hidden = true;
  });

  els.btnInstallPwa.addEventListener('click', async () => {
    if (state.deferredInstallPrompt) {
      state.deferredInstallPrompt.prompt();
      await state.deferredInstallPrompt.userChoice;
      state.deferredInstallPrompt = null;
      els.installManualHint.hidden = true;
      return;
    }

    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    els.installManualHint.innerHTML = isIos
      ? 'Pulsa <strong>Compartir (□↑)</strong> → <strong>Añadir a pantalla de inicio</strong>'
      : 'Abre el <strong>menú del navegador (⋮)</strong> → <strong>Añadir a pantalla de inicio</strong>';
    els.installManualHint.hidden = !els.installManualHint.hidden;
  });

  setupPinchZoom();
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

buildFormatButtons();
buildLookButtons();
buildFocalButtons();
syncCalibrationInputs();
renderLensControls();
updateLensZoomHud();
registerEvents();
registerServiceWorker();
