import {
  ANALYSIS_INTERVAL_MS,
  BASE_FOCAL_MM,
  CALIBRATION_STORAGE_KEY,
  FOCAL_LENGTHS,
  SAMPLE_IMAGES,
} from './config.js';
import { initFaceDetector, getDetectorStatus, getDetectorError } from './faceDetector.js';
import { analyzeSource } from './analyzer.js';
import { evaluateFrame, ScoreTracker, clamp } from './scorer.js';
import { HorizonSensor } from './sensors.js';
import { SoundFeedback } from './audio.js';
import { renderOverlay } from './overlay.js';

const PART_ORDER = ['position', 'headroom', 'size', 'light', 'horizon', 'sharpness'];
const RING_CIRCUMFERENCE = 2 * Math.PI * 26;

const state = {
  screen: 'home', // 'home' | 'camera' | 'test'
  cameraMode: 'mobile', // 'mobile' | 'pro'
  facingMode: 'environment',
  stream: null,
  analysisTimer: null,
  autoShutterEnabled: false,
  lastAutoShutterMs: 0,
  showCameraBreakdown: false,
  showCalibration: false,
  focalMm: 50,
  calibration: loadCalibration(),
  soundEnabled: true,
  deferredInstallPrompt: null,
  testSampleKey: 'good',
  testObjectUrl: null,
  capturedBlobUrl: null,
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

  camBreakdownPanel: document.getElementById('cam-breakdown-panel'),
  camBreakdownList: document.getElementById('cam-breakdown-list'),
  camScaleNote: document.getElementById('cam-scale-note'),
  camInstructionPill: document.getElementById('cam-instruction-pill'),

  mobileControls: document.getElementById('mobile-controls'),
  btnFlipCamera: document.getElementById('btn-flip-camera'),
  btnShutter: document.getElementById('btn-shutter'),
  btnAutoShutter: document.getElementById('btn-auto-shutter'),

  proControls: document.getElementById('pro-controls'),
  focalBar: document.getElementById('focal-bar'),
  btnCalibToggle: document.getElementById('btn-calib-toggle'),
  calibPanel: document.getElementById('calib-panel'),
  calibXInput: document.getElementById('calib-x'),
  calibYInput: document.getElementById('calib-y'),
  calibXVal: document.getElementById('calib-x-val'),
  calibYVal: document.getElementById('calib-y-val'),
  btnCalibReset: document.getElementById('btn-calib-reset'),

  captureModal: document.getElementById('capture-modal'),
  capturePreviewImg: document.getElementById('capture-preview-img'),
  btnCaptureDownload: document.getElementById('btn-capture-download'),
  btnCaptureClose: document.getElementById('btn-capture-close'),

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

function loadCalibration() {
  try {
    const raw = localStorage.getItem(CALIBRATION_STORAGE_KEY);
    if (!raw) return { x: 0, y: 0 };
    const parsed = JSON.parse(raw);
    return {
      x: clamp(Number(parsed.x) || 0, -0.25, 0.25),
      y: clamp(Number(parsed.y) || 0, -0.25, 0.25),
    };
  } catch (_err) {
    return { x: 0, y: 0 };
  }
}

function saveCalibration() {
  try {
    localStorage.setItem(CALIBRATION_STORAGE_KEY, JSON.stringify(state.calibration));
  } catch (_err) {
    // Ignore storage errors
  }
}

function setActiveScreen(name) {
  state.screen = name;
  els.screenHome.classList.toggle('active', name === 'home');
  els.screenCamera.classList.toggle('active', name === 'camera');
  els.screenTest.classList.toggle('active', name === 'test');
}

/**
 * Computes how a video element with object-fit: cover maps its intrinsic pixels onto the CSS stage.
 */
function getCoverMapping(videoW, videoH, stageW, stageH) {
  if (!videoW || !videoH || !stageW || !stageH) {
    return { roiNorm: { x: 0, y: 0, w: 1, h: 1 } };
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
    roiNorm: {
      x: clamp(offsetX / renderedW, 0, 1),
      y: clamp(offsetY / renderedH, 0, 1),
      w: clamp(stageW / renderedW, 0.05, 1),
      h: clamp(stageH / renderedH, 0.05, 1),
    },
  };
}

/**
 * Computes the Pro Mode simulated focal frame in CSS pixels inside the camera stage,
 * and maps it back to normalized intrinsic video coordinates.
 */
function getProFrameLayout(stageW, stageH, videoW, videoH) {
  const baseW = stageW * 0.92;
  const baseH = Math.min(stageH * 0.72, baseW * 1.42);
  const adjustedBaseW = baseH / 1.42;

  const zoomRatio = BASE_FOCAL_MM / state.focalMm;
  const frameW = Math.max(96, adjustedBaseW * zoomRatio);
  const frameH = Math.max(136, baseH * zoomRatio);

  const shiftX = state.calibration.x * stageW;
  const shiftY = state.calibration.y * stageH;

  const x = clamp((stageW - frameW) / 2 + shiftX, 6, Math.max(6, stageW - frameW - 6));
  const y = clamp((stageH - frameH) / 2 + shiftY, 6, Math.max(6, stageH - frameH - 6));
  const frameRect = { x, y, w: frameW, h: frameH };

  const cover = getCoverMapping(videoW, videoH, stageW, stageH);
  if (!videoW || !videoH) {
    return { frameRect, roiNorm: { x: 0, y: 0, w: 1, h: 1 } };
  }

  const renderedW = videoW * cover.scale;
  const renderedH = videoH * cover.scale;

  const roiNorm = {
    x: clamp((cover.offsetX + frameRect.x) / renderedW, 0, 0.98),
    y: clamp((cover.offsetY + frameRect.y) / renderedH, 0, 0.98),
    w: clamp(frameRect.w / renderedW, 0.04, 1),
    h: clamp(frameRect.h / renderedH, 0.04, 1),
  };

  return { frameRect, roiNorm };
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

function stopCameraStream() {
  if (state.analysisTimer !== null) {
    clearInterval(state.analysisTimer);
    state.analysisTimer = null;
  }
  if (state.stream) {
    for (const track of state.stream.getTracks()) {
      track.stop();
    }
    state.stream = null;
  }
  els.cameraVideo.srcObject = null;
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

async function startCameraStream() {
  stopCameraStream();
  hideCameraError();
  tracker.reset();

  updateScoreRing(els.camRingProgress, els.camScoreValue, null, 'neutral');
  els.perfectBorder.classList.remove('is-active');
  els.camInstructionPill.textContent = 'Iniciando cámara…';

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
  els.cameraVideo.classList.toggle(
    'is-mirrored',
    state.cameraMode === 'mobile' && effectiveFacing === 'user'
  );

  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: { ideal: effectiveFacing },
        width: { ideal: 1280 },
        height: { ideal: 1920 },
      },
    });

    if (state.screen !== 'camera') {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }

    state.stream = stream;
    els.cameraVideo.srcObject = stream;
    await els.cameraVideo.play();

    horizonSensor.start(updateHorizonUi);
    initFaceDetector()
      .then(updateDetectorBadge)
      .catch(updateDetectorBadge);
    updateDetectorBadge();

    startLiveAnalysisLoop();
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

function startLiveAnalysisLoop() {
  if (state.analysisTimer !== null) {
    clearInterval(state.analysisTimer);
  }

  state.analysisTimer = window.setInterval(() => {
    if (state.screen !== 'camera') return;
    const video = els.cameraVideo;
    if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;

    const stageRect = els.cameraStage.getBoundingClientRect();
    const stageW = Math.round(stageRect.width);
    const stageH = Math.round(stageRect.height);
    if (!stageW || !stageH) return;

    const isProMode = state.cameraMode === 'pro';
    const isFrontCamera = !isProMode && state.facingMode === 'user';

    let frameRect;
    let roiNorm;

    if (isProMode) {
      const layout = getProFrameLayout(stageW, stageH, video.videoWidth, video.videoHeight);
      frameRect = layout.frameRect;
      roiNorm = layout.roiNorm;
    } else {
      frameRect = { x: 0, y: 0, w: stageW, h: stageH };
      roiNorm = getCoverMapping(video.videoWidth, video.videoHeight, stageW, stageH).roiNorm;
    }

    const analysis = analyzeSource(video, roiNorm, { mirrorX: isFrontCamera });
    if (!analysis) return;

    updateDetectorBadge();
    const horizonState = horizonSensor.getState();
    const evaluation = evaluateFrame(analysis, horizonState, { isFrontCamera });
    const tracked = tracker.update(evaluation, Date.now());

    updateScoreRing(els.camRingProgress, els.camScoreValue, tracked.displayScore, tracked.color);
    els.camInstructionPill.textContent = tracked.instruction;
    els.camInstructionPill.classList.toggle('is-perfect', tracked.isPerfectLocked);
    els.perfectBorder.classList.toggle('is-active', tracked.isPerfectLocked);

    if (state.showCameraBreakdown) {
      renderBreakdown(els.camBreakdownList, els.camScaleNote, tracked);
    }

    renderOverlay(els.cameraOverlay, {
      isProMode,
      focalMm: isProMode ? state.focalMm : null,
      frameRect,
      face: analysis.face,
      ghost: tracked.ghost,
      horizon: horizonState,
      isPerfectLocked: tracked.isPerfectLocked,
    });

    if (tracked.justLockedPerfect) {
      sound.vibrate([45]);
      if (!isProMode && state.autoShutterEnabled) {
        const now = Date.now();
        if (now - state.lastAutoShutterMs > 2500) {
          state.lastAutoShutterMs = now;
          captureMobilePhoto();
        }
      }
    }

    if (isProMode && tracked.shouldTriggerProAlert) {
      sound.playProReadyChime();
      sound.vibrate([70, 50, 110]);
    }
  }, ANALYSIS_INTERVAL_MS);
}

function captureMobilePhoto() {
  const video = els.cameraVideo;
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;

  const stageRect = els.cameraStage.getBoundingClientRect();
  const mapping = getCoverMapping(
    video.videoWidth,
    video.videoHeight,
    stageRect.width,
    stageRect.height
  );

  const sx = Math.round(mapping.roiNorm.x * video.videoWidth);
  const sy = Math.round(mapping.roiNorm.y * video.videoHeight);
  const sw = Math.max(1, Math.round(mapping.roiNorm.w * video.videoWidth));
  const sh = Math.max(1, Math.round(mapping.roiNorm.h * video.videoHeight));

  const outCanvas = document.createElement('canvas');
  outCanvas.width = sw;
  outCanvas.height = sh;
  const ctx = outCanvas.getContext('2d');

  if (state.facingMode === 'user') {
    ctx.translate(sw, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(video, sx, sy, sw, sh, 0, 0, sw, sh);

  sound.playShutterSound();
  sound.vibrate([30]);

  outCanvas.toBlob(
    (blob) => {
      if (!blob) return;
      if (state.capturedBlobUrl) {
        URL.revokeObjectURL(state.capturedBlobUrl);
      }
      state.capturedBlobUrl = URL.createObjectURL(blob);
      els.capturePreviewImg.src = state.capturedBlobUrl;
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      els.btnCaptureDownload.href = state.capturedBlobUrl;
      els.btnCaptureDownload.download = `encuadra-${stamp}.jpg`;
      els.captureModal.hidden = false;
    },
    'image/jpeg',
    0.94
  );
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
  els.btnSoundToggle.hidden = !isPro;
  els.camBreakdownPanel.hidden = !state.showCameraBreakdown;

  setActiveScreen('camera');
  startCameraStream();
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
  const xPct = Math.round(state.calibration.x * 100);
  const yPct = Math.round(state.calibration.y * 100);
  els.calibXInput.value = String(xPct);
  els.calibYInput.value = String(yPct);
  els.calibXVal.textContent = `${xPct > 0 ? '+' : ''}${xPct}%`;
  els.calibYVal.textContent = `${yPct > 0 ? '+' : ''}${yPct}%`;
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

  const faceTxt = analysis.face
    ? `Cara ${(analysis.face.w * 100).toFixed(0)}% ancho · conf ${(analysis.face.confidence * 100).toFixed(0)}%`
    : 'Sin cara detectada';
  els.testRawStats.textContent =
    `${faceTxt} · Luz media ${Math.round(analysis.light.meanLuma)} · ` +
    `Quemados ${analysis.light.blownPct.toFixed(1)}% · Sombras ${analysis.light.crushedPct.toFixed(1)}% · ` +
    `Laplaciano ${Math.round(analysis.sharpness.laplacianVar)}`;

  const stageRect = els.testImage.getBoundingClientRect();
  renderOverlay(els.testOverlay, {
    isProMode: false,
    frameRect: { x: 0, y: 0, w: stageRect.width, h: stageRect.height },
    face: analysis.face,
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

function registerEvents() {
  els.btnModeMobile.addEventListener('click', () => openCameraMode('mobile'));
  els.btnModePro.addEventListener('click', () => openCameraMode('pro'));
  els.btnModeTest.addEventListener('click', openTestMode);

  els.btnCamBack.addEventListener('click', () => {
    stopCameraStream();
    setActiveScreen('home');
  });

  els.btnCameraRetry.addEventListener('click', startCameraStream);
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

  els.btnFlipCamera.addEventListener('click', () => {
    state.facingMode = state.facingMode === 'environment' ? 'user' : 'environment';
    startCameraStream();
  });

  els.btnShutter.addEventListener('click', captureMobilePhoto);

  els.btnAutoShutter.addEventListener('click', () => {
    state.autoShutterEnabled = !state.autoShutterEnabled;
    els.btnAutoShutter.classList.toggle('is-active', state.autoShutterEnabled);
    els.btnAutoShutter.setAttribute('aria-pressed', String(state.autoShutterEnabled));
  });

  els.btnCaptureClose.addEventListener('click', () => {
    els.captureModal.hidden = true;
  });

  els.btnCalibToggle.addEventListener('click', () => {
    state.showCalibration = !state.showCalibration;
    els.calibPanel.hidden = !state.showCalibration;
    els.btnCalibToggle.setAttribute('aria-expanded', String(state.showCalibration));
  });

  els.calibXInput.addEventListener('input', () => {
    state.calibration.x = Number(els.calibXInput.value) / 100;
    syncCalibrationInputs();
    saveCalibration();
  });

  els.calibYInput.addEventListener('input', () => {
    state.calibration.y = Number(els.calibYInput.value) / 100;
    syncCalibrationInputs();
    saveCalibration();
  });

  els.btnCalibReset.addEventListener('click', () => {
    state.calibration = { x: 0, y: 0 };
    syncCalibrationInputs();
    saveCalibration();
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

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    state.deferredInstallPrompt = e;
    els.btnInstallPwa.hidden = false;
  });

  els.btnInstallPwa.addEventListener('click', async () => {
    if (!state.deferredInstallPrompt) return;
    state.deferredInstallPrompt.prompt();
    await state.deferredInstallPrompt.userChoice;
    state.deferredInstallPrompt = null;
    els.btnInstallPwa.hidden = true;
  });
}

function registerServiceWorker() {
  if ('serviceWorker' in navigator && window.isSecureContext) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
}

buildFocalButtons();
syncCalibrationInputs();
registerEvents();
registerServiceWorker();
