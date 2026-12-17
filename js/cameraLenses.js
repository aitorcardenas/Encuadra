const FRONT_OR_AUX_RE =
  /front|user|facetime|selfie|truedepth|delantera|frontal|depth|tof|infrared|\bir\b/i;

const ULTRAWIDE_RE =
  /ultra\s*-?\s*wide|gran\s*angular|super\s*wide|0[.,]5x|0[.,]6x|\b13\s*mm|\b14\s*mm/i;
const TELE5_RE = /5x|periscope|periscopio|10x|\b115\s*mm|\b120\s*mm/i;
const TELE3_RE = /3x|\b70\s*mm|\b75\s*mm|\b77\s*mm|\b85\s*mm/i;
const TELE2_RE = /tele|2x|\b50\s*mm|\b52\s*mm|\b65\s*mm/i;
const WIDE_RE = /main|principal|dual|triple|wide|back|rear|trasera/i;

function clampVal(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function parseExplicitFocalMm(label) {
  if (!label) return null;
  const match = label.match(/\b(\d{2,3})\s*mm\b/i);
  if (!match) return null;
  const mm = Number(match[1]);
  if (!Number.isFinite(mm)) return null;
  return clampVal(mm, 10, 200);
}

function classifySingleLens(device, activeDeviceId, index) {
  const rawLabel = (device.label || '').trim();
  const explicitMm = parseExplicitFocalMm(rawLabel);

  let role = 'wide';
  let label = '1x';
  let shortName = 'Principal';
  let baseFocalMm = 26;
  let sortOrder = 1;

  if (ULTRAWIDE_RE.test(rawLabel)) {
    role = 'ultrawide';
    label = '0,5x';
    shortName = 'Gran angular';
    baseFocalMm = explicitMm ?? 13;
    sortOrder = 0;
  } else if (TELE5_RE.test(rawLabel)) {
    role = 'tele5';
    label = '5x';
    shortName = 'Tele 5x';
    baseFocalMm = explicitMm ?? 120;
    sortOrder = 4;
  } else if (TELE3_RE.test(rawLabel)) {
    role = 'tele3';
    label = '3x';
    shortName = 'Tele 3x';
    baseFocalMm = explicitMm ?? 77;
    sortOrder = 3;
  } else if (TELE2_RE.test(rawLabel)) {
    role = 'tele2';
    label = '2x';
    shortName = 'Tele 2x';
    baseFocalMm = explicitMm ?? 52;
    sortOrder = 2;
  } else if (WIDE_RE.test(rawLabel) || (activeDeviceId && device.deviceId === activeDeviceId)) {
    role = 'wide';
    label = '1x';
    shortName = 'Principal';
    baseFocalMm = explicitMm ?? 26;
    sortOrder = 1;
  } else {
    const n = index + 1;
    role = `extra-${n}`;
    label = `Lente ${n}`;
    shortName = `Lente ${n}`;
    baseFocalMm = explicitMm ?? 26;
    sortOrder = 5 + index;
  }

  return {
    id: device.deviceId,
    deviceId: device.deviceId,
    rawLabel,
    role,
    label,
    shortName,
    baseFocalMm,
    sortOrder,
  };
}

/**
 * Filters rear videoinput devices, classifies lenses (0,5x / 1x / 2x / 3x / 5x),
 * and reports whether the browser exposes multiple rear lenses.
 */
export function classifyVideoDevices(devices = [], activeDeviceId = null) {
  const seen = new Set();
  const rearCandidates = [];

  for (const dev of devices) {
    if (!dev || dev.kind !== 'videoinput' || !dev.deviceId) continue;
    if (seen.has(dev.deviceId)) continue;
    seen.add(dev.deviceId);

    const rawLabel = (dev.label || '').trim();
    const capsFacing =
      typeof dev.getCapabilities === 'function' ? dev.getCapabilities()?.facingMode : null;
    const isExplicitUserFacing =
      Array.isArray(capsFacing) &&
      capsFacing.length > 0 &&
      capsFacing.includes('user') &&
      !capsFacing.includes('environment');

    if (isExplicitUserFacing || FRONT_OR_AUX_RE.test(rawLabel)) {
      continue;
    }

    rearCandidates.push(dev);
  }

  const classified = rearCandidates.map((dev, idx) =>
    classifySingleLens(dev, activeDeviceId, idx)
  );

  classified.sort((a, b) => a.sortOrder - b.sortOrder);

  // Disambiguate duplicate labels cleanly (e.g. multiple opaque Android cameras)
  const labelCounts = new Map();
  for (const item of classified) {
    labelCounts.set(item.label, (labelCounts.get(item.label) || 0) + 1);
  }
  const labelRunning = new Map();
  for (const item of classified) {
    if ((labelCounts.get(item.label) || 0) > 1) {
      const count = (labelRunning.get(item.label) || 0) + 1;
      labelRunning.set(item.label, count);
      if (count > 1) {
        item.label = `${item.label} (${count})`;
        item.shortName = `${item.shortName} ${count}`;
      }
    }
  }

  const canDistinguishLenses = classified.length > 1;
  return {
    rearLenses: classified,
    canDistinguishLenses,
    notice: canDistinguishLenses
      ? null
      : 'Este navegador solo expone 1 cámara trasera · usa zoom digital',
  };
}

/**
 * Center-crops an already normalized ROI by digitalZoom (>= 1).
 */
export function applyDigitalZoomToRoi(roiNorm, digitalZoom = 1) {
  const z = Math.max(1, Number(digitalZoom) || 1);
  if (z <= 1.001) return { ...roiNorm };

  const w = clampVal(roiNorm.w / z, 0.02, roiNorm.w);
  const h = clampVal(roiNorm.h / z, 0.02, roiNorm.h);
  const x = clampVal(roiNorm.x + (roiNorm.w - w) / 2, 0, 1 - w);
  const y = clampVal(roiNorm.y + (roiNorm.h - h) / 2, 0, 1 - h);

  return { x, y, w, h };
}

export function computeEffectiveBaseFocal(baseFocalMm, zoom = 1) {
  const base = Number(baseFocalMm) || 26;
  const z = Math.max(1, Number(zoom) || 1);
  return Math.round(base * z);
}

/**
 * Computes the Pro Mode simulated frame ratio relative to the active lens/zoom focal length.
 */
export function computeProFrameRatio(effectiveBaseFocalMm, targetFocalMm) {
  const base = Math.max(8, Number(effectiveBaseFocalMm) || 26);
  const target = Math.max(10, Number(targetFocalMm) || 50);
  return {
    ratio: clampVal(base / target, 0.12, 1),
    lensTooLong: base > target * 1.05,
  };
}

export function formatZoom(zoom) {
  const z = Number(zoom);
  if (!Number.isFinite(z)) return '1x';
  const rounded = Math.round(z * 10) / 10;
  if (Math.abs(rounded - Math.round(rounded)) < 0.05) {
    return `${Math.round(rounded)}x`;
  }
  return `${rounded.toFixed(1).replace('.', ',')}x`;
}

export function loadCameraPrefs(storageKey) {
  try {
    const raw = localStorage.getItem(storageKey);
    if (!raw) return { deviceId: null, lensRole: null, rawLabel: null, zoom: 1, zoomByLens: {} };
    const parsed = JSON.parse(raw);
    return {
      deviceId: typeof parsed.deviceId === 'string' ? parsed.deviceId : null,
      lensRole: typeof parsed.lensRole === 'string' ? parsed.lensRole : null,
      rawLabel: typeof parsed.rawLabel === 'string' ? parsed.rawLabel : null,
      zoom: Number.isFinite(Number(parsed.zoom)) ? Number(parsed.zoom) : 1,
      zoomByLens: parsed.zoomByLens && typeof parsed.zoomByLens === 'object' ? parsed.zoomByLens : {},
    };
  } catch (_err) {
    return { deviceId: null, lensRole: null, rawLabel: null, zoom: 1, zoomByLens: {} };
  }
}

export function saveCameraPrefs(storageKey, prefs) {
  try {
    localStorage.setItem(storageKey, JSON.stringify(prefs));
  } catch (_err) {
    // Ignore storage errors
  }
}

/**
 * Resolves preferred lens by exact deviceId, then role + rawLabel (iOS session rotation fallback),
 * then currently active deviceId, then main wide lens.
 */
export function findPreferredLens(rearLenses = [], prefs = {}, activeDeviceId = null) {
  if (!rearLenses.length) return null;

  if (prefs?.deviceId) {
    const byId = rearLenses.find((l) => l.deviceId === prefs.deviceId);
    if (byId) return byId;
  }

  if (prefs?.lensRole) {
    const byRoleAndLabel = prefs.rawLabel
      ? rearLenses.find((l) => l.role === prefs.lensRole && l.rawLabel === prefs.rawLabel)
      : null;
    if (byRoleAndLabel) return byRoleAndLabel;

    const byRole = rearLenses.find((l) => l.role === prefs.lensRole);
    if (byRole) return byRole;
  }

  if (activeDeviceId) {
    const byActive = rearLenses.find((l) => l.deviceId === activeDeviceId);
    if (byActive) return byActive;
  }

  return rearLenses.find((l) => l.role === 'wide') || rearLenses[0];
}

export function loadCalibrationMap(mapKey, legacyKey) {
  try {
    const raw = localStorage.getItem(mapKey);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        const sanitized = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (v && typeof v === 'object') {
            sanitized[k] = {
              x: clampVal(Number(v.x) || 0, -0.25, 0.25),
              y: clampVal(Number(v.y) || 0, -0.25, 0.25),
            };
          }
        }
        return sanitized;
      }
    }

    if (legacyKey) {
      const legacyRaw = localStorage.getItem(legacyKey);
      if (legacyRaw) {
        const leg = JSON.parse(legacyRaw);
        return {
          default: {
            x: clampVal(Number(leg.x) || 0, -0.25, 0.25),
            y: clampVal(Number(leg.y) || 0, -0.25, 0.25),
          },
        };
      }
    }
  } catch (_err) {
    // Ignore storage errors
  }
  return {};
}

export function saveCalibrationMap(mapKey, map) {
  try {
    localStorage.setItem(mapKey, JSON.stringify(map));
  } catch (_err) {
    // Ignore storage errors
  }
}
