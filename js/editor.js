/**
 * Real canvas image editor for Encuadra:
 * - Looks: Original, Estadio, Amanecer, Azul, Contraste
 * - Adjust: Exposición, Contraste, Saturación, Temperatura, Viñeta
 */

function clampByte(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v;
}

const LOOK_PRESETS = {
  original: { contrast: 1.0, sat: 1.0, rMul: 1.0, gMul: 1.0, bMul: 1.0, fade: 0 },
  estadio: { contrast: 1.15, sat: 1.18, rMul: 1.02, gMul: 1.02, bMul: 1.04, fade: 0 },
  amanecer: { contrast: 1.07, sat: 1.14, rMul: 1.12, gMul: 1.03, bMul: 0.87, fade: 5 },
  azul: { contrast: 1.10, sat: 0.92, rMul: 0.93, gMul: 1.00, bMul: 1.12, fade: 4 },
  contraste: { contrast: 1.28, sat: 0.84, rMul: 1.01, gMul: 1.00, bMul: 1.00, fade: 2 },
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
  const exposureOffset = (Number(edits.exposure) || 0) * 1.4; // -50..50
  const adjContrast = 1 + (Number(edits.contrast) || 0) / 100; // 0.5..1.5
  const adjSat = 1 + (Number(edits.saturation) || 0) / 100; // 0.5..1.5
  const tempShift = (Number(edits.temperature) || 0) * 0.7; // -50..50 -> warm(+R/-B) or cool(-R/+B)
  const vignetteAmt = Math.max(0, Number(edits.vignette) || 0) / 100; // 0..1

  const totalContrast = look.contrast * adjContrast;
  const totalSat = look.sat * adjSat;

  const isIdentity =
    edits.look === 'original' &&
    Math.abs(exposureOffset) < 0.5 &&
    Math.abs(adjContrast - 1) < 0.005 &&
    Math.abs(adjSat - 1) < 0.005 &&
    Math.abs(tempShift) < 0.5 &&
    vignetteAmt < 0.01;

  if (isIdentity) {
    dstCtx.drawImage(sourceCanvas, 0, 0);
    return;
  }

  const imgData = srcCtx.getImageData(0, 0, w, h);
  const d = imgData.data;

  const halfW = w * 0.5;
  const halfH = h * 0.5;
  const maxDistSq = halfW * halfW + halfH * halfH;

  for (let y = 0; y < h; y += 1) {
    const dy = y - halfH;
    const dySq = dy * dy;
    const rowOff = y * w;

    for (let x = 0; x < w; x += 1) {
      const i = (rowOff + x) * 4;
      let r = d[i];
      let g = d[i + 1];
      let b = d[i + 2];

      // Look color balance + fade
      r = r * look.rMul + look.fade;
      g = g * look.gMul + look.fade;
      b = b * look.bMul + look.fade;

      // Temperature
      if (tempShift !== 0) {
        r += tempShift;
        b -= tempShift;
      }

      // Exposure + Contrast
      r = (r - 128) * totalContrast + 128 + exposureOffset;
      g = (g - 128) * totalContrast + 128 + exposureOffset;
      b = (b - 128) * totalContrast + 128 + exposureOffset;

      // Saturation
      if (Math.abs(totalSat - 1) > 0.005) {
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = luma + (r - luma) * totalSat;
        g = luma + (g - luma) * totalSat;
        b = luma + (b - luma) * totalSat;
      }

      // Vignette
      if (vignetteAmt > 0.005) {
        const dx = x - halfW;
        const distNorm = (dx * dx + dySq) / maxDistSq; // 0 at center .. 1 at corners
        const vig = 1 - vignetteAmt * 0.85 * distNorm * distNorm;
        r *= vig;
        g *= vig;
        b *= vig;
      }

      d[i] = clampByte(r);
      d[i + 1] = clampByte(g);
      d[i + 2] = clampByte(b);
    }
  }

  dstCtx.putImageData(imgData, 0, 0);
}
