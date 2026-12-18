/**
 * Real canvas image editor: applies Looks (Original, CINE, HONEY, SIENNA, ARCO)
 * and Adjust (brightness, contrast, saturation) directly to canvas pixels.
 */

function clampByte(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

const LOOK_PRESETS = {
  original: { contrast: 1.0, sat: 1.0, rMul: 1.0, gMul: 1.0, bMul: 1.0, fade: 0 },
  cine: { contrast: 1.14, sat: 0.86, rMul: 0.96, gMul: 1.01, bMul: 1.08, fade: 8 },
  honey: { contrast: 1.08, sat: 1.12, rMul: 1.11, gMul: 1.03, bMul: 0.86, fade: 4 },
  sienna: { contrast: 1.12, sat: 0.80, rMul: 1.12, gMul: 0.97, bMul: 0.84, fade: 10 },
  arco: { contrast: 1.18, sat: 1.24, rMul: 1.03, gMul: 1.01, bMul: 1.04, fade: 0 },
};

/**
 * Renders sourceCanvas onto targetCanvas with real Look + Adjust pixel processing.
 */
export function renderEditedCanvas(sourceCanvas, targetCanvas, edits) {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  if (!w || !h) return;

  if (targetCanvas.width !== w || targetCanvas.height !== h) {
    targetCanvas.width = w;
    targetCanvas.height = h;
  }

  const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  const dstCtx = targetCanvas.getContext('2d');

  const look = LOOK_PRESETS[edits.look] || LOOK_PRESETS.original;
  const brightOffset = (Number(edits.brightness) || 0) * 1.4; // -50..50 -> -70..+70
  const adjContrast = 1 + (Number(edits.contrast) || 0) / 100; // -50..50 -> 0.5..1.5
  const adjSat = 1 + (Number(edits.saturation) || 0) / 100; // -50..50 -> 0.5..1.5

  const totalContrast = look.contrast * adjContrast;
  const totalSat = look.sat * adjSat;

  const isIdentity =
    edits.look === 'original' &&
    Math.abs(brightOffset) < 0.5 &&
    Math.abs(adjContrast - 1) < 0.005 &&
    Math.abs(adjSat - 1) < 0.005;

  if (isIdentity) {
    dstCtx.drawImage(sourceCanvas, 0, 0);
    return;
  }

  const imgData = srcCtx.getImageData(0, 0, w, h);
  const d = imgData.data;

  for (let i = 0; i < d.length; i += 4) {
    let r = d[i];
    let g = d[i + 1];
    let b = d[i + 2];

    // Look color balance + fade
    r = r * look.rMul + look.fade;
    g = g * look.gMul + look.fade;
    b = b * look.bMul + look.fade;

    // Brightness + Contrast
    r = (r - 128) * totalContrast + 128 + brightOffset;
    g = (g - 128) * totalContrast + 128 + brightOffset;
    b = (b - 128) * totalContrast + 128 + brightOffset;

    // Saturation
    if (Math.abs(totalSat - 1) > 0.005) {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      r = luma + (r - luma) * totalSat;
      g = luma + (g - luma) * totalSat;
      b = luma + (b - luma) * totalSat;
    }

    d[i] = clampByte(r);
    d[i + 1] = clampByte(g);
    d[i + 2] = clampByte(b);
  }

  dstCtx.putImageData(imgData, 0, 0);
}
