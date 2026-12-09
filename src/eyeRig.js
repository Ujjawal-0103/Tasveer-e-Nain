const SOURCE_WIDTH = 960;
const SOURCE_HEIGHT = 540;
const CX = SOURCE_WIDTH * 0.5;
const CY = SOURCE_HEIGHT * 0.5;

const DEFAULT_PHOTO_URL = '/default-eyes.png';
const BLACK_BAR_LUMA_THRESHOLD = 14;

export const DEFAULT_EYE_CONFIG = {
  leftEye: { x: 0.258, y: 0.548, r: 0.090 },
  rightEye: { x: 0.825, y: 0.592, r: 0.084 },
  zoom: 1.0,
  offsetY: 0.0,
};

const LEFT_EYE_TILT = -0.05;
const RIGHT_EYE_TILT = 0.06;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep01(t) {
  const c = t < 0 ? 0 : t > 1 ? 1 : t;
  return c * c * (3 - 2 * c);
}

/**
 * Computes the Bezier control-point Y required for a symmetric cubic Bezier
 * between endpoints at (y0, y1) to pass through targetApexY at t = 0.5.
 */
function bezierCtrlYForApex(targetApexY, y0, y1) {
  return (targetApexY - 0.125 * (y0 + y1)) / 0.75;
}

/**
 * Computes the full anatomical almond eye socket geometry from iris center (cx, cy) and radius r.
 * Writes into `out` when provided so callers can reuse pre-allocated objects.
 */
export function computeEyeSocketGeometry(cx, cy, r, isLeftEye, out = {}) {
  const halfW = r * 2.55;
  const outerExtend = r * 2.65;
  const innerExtend = r * 2.45;
  const negX = isLeftEye ? outerExtend : innerExtend;
  const posX = isLeftEye ? innerExtend : outerExtend;

  // Anatomical tilt: leftTilt = -0.05 rad, rightTilt = +0.06 rad.
  // Canvas Y-down rotation uses -tilt so outer eye corners sit naturally higher than inner tear ducts.
  const tilt = isLeftEye ? LEFT_EYE_TILT : RIGHT_EYE_TILT;
  const canvasAngle = -tilt;

  const localLidTopY = -r * 1.45;
  const localOpenUpperY = -r * 0.92;
  const localLowerLidY = r * 0.95;
  const localLidBottomY = r * 1.40;
  const localClosedSeamY = localLowerLidY - r * 0.08;

  // Inner tear duct sits slightly lower than outer corner for natural eye contour
  const leftCornerY = isLeftEye ? r * 0.02 : r * 0.10;
  const rightCornerY = isLeftEye ? r * 0.10 : r * 0.02;

  const c1x = -negX * 0.58;
  const c2x = posX * 0.58;

  out.cx = cx;
  out.cy = cy;
  out.r = r;
  out.isLeftEye = isLeftEye;
  out.halfW = halfW;
  out.outerExtend = outerExtend;
  out.innerExtend = innerExtend;
  out.negX = negX;
  out.posX = posX;
  out.centerX = (posX - negX) * 0.5;
  out.tilt = tilt;
  out.canvasAngle = canvasAngle;

  out.lidTopY = cy + localLidTopY;
  out.openUpperY = cy + localOpenUpperY;
  out.lowerLidY = cy + localLowerLidY;
  out.lidBottomY = cy + localLidBottomY;
  out.closedSeamY = cy + localClosedSeamY;

  out.localLidTopY = localLidTopY;
  out.localOpenUpperY = localOpenUpperY;
  out.localLowerLidY = localLowerLidY;
  out.localLidBottomY = localLidBottomY;
  out.localClosedSeamY = localClosedSeamY;

  out.leftCornerY = leftCornerY;
  out.rightCornerY = rightCornerY;
  out.c1x = c1x;
  out.c2x = c2x;
  out.openUpperCtrlY = bezierCtrlYForApex(localOpenUpperY, leftCornerY, rightCornerY);
  out.lowerLidCtrlY = bezierCtrlYForApex(localLowerLidY, leftCornerY, rightCornerY);
  out.lidTopCtrlY = bezierCtrlYForApex(localLidTopY, leftCornerY, rightCornerY);
  out.lidBottomCtrlY = bezierCtrlYForApex(localLidBottomY, leftCornerY, rightCornerY);

  return out;
}

/**
 * Traces the full calculated almond eye-blink boundary onto ctx (used by Customize Eyes preview).
 */
export function traceEyeBlinkOutline(ctx, geom) {
  ctx.save();
  ctx.translate(geom.cx, geom.cy);
  ctx.rotate(geom.canvasAngle);

  ctx.beginPath();
  ctx.moveTo(-geom.negX, geom.leftCornerY);
  ctx.bezierCurveTo(
    geom.c1x,
    geom.lidTopCtrlY,
    geom.c2x,
    geom.lidTopCtrlY,
    geom.posX,
    geom.rightCornerY
  );
  ctx.bezierCurveTo(
    geom.c2x,
    geom.lidBottomCtrlY,
    geom.c1x,
    geom.lidBottomCtrlY,
    -geom.negX,
    geom.leftCornerY
  );
  ctx.closePath();
  ctx.restore();
}

export function cropAndCoverToCanvas(
  imageElement,
  destCtx,
  destW,
  destH,
  scratchCanvas,
  scratchCtx,
  framing = null
) {
  const rawW = imageElement.naturalWidth || imageElement.videoWidth || imageElement.width;
  const rawH = imageElement.naturalHeight || imageElement.videoHeight || imageElement.height;
  if (!rawW || !rawH) return false;

  // Downscale very large 4K+ photos on scratch canvas for fast black-bar scanning
  const maxDim = Math.max(rawW, rawH);
  const workScale = maxDim > 1920 ? 1920 / maxDim : 1;
  const imgW = Math.max(1, Math.round(rawW * workScale));
  const imgH = Math.max(1, Math.round(rawH * workScale));

  scratchCanvas.width = imgW;
  scratchCanvas.height = imgH;
  scratchCtx.drawImage(imageElement, 0, 0, imgW, imgH);
  const data = scratchCtx.getImageData(0, 0, imgW, imgH).data;

  const maxCropRows = Math.floor(imgH * 0.35);
  const maxCropCols = Math.floor(imgW * 0.35);
  const stride = imgW * 4;

  let topRow = 0;
  while (topRow < maxCropRows) {
    let rowLuma = 0;
    const rowOffset = topRow * stride;
    for (let x = 0; x < stride; x += 4) {
      const p = rowOffset + x;
      rowLuma += 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
    }
    if (rowLuma / imgW >= BLACK_BAR_LUMA_THRESHOLD) break;
    topRow++;
  }

  let bottomRow = imgH - 1;
  const minBottomRow = imgH - 1 - maxCropRows;
  while (bottomRow > minBottomRow && bottomRow - topRow > imgH * 0.25) {
    let rowLuma = 0;
    const rowOffset = bottomRow * stride;
    for (let x = 0; x < stride; x += 4) {
      const p = rowOffset + x;
      rowLuma += 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
    }
    if (rowLuma / imgW >= BLACK_BAR_LUMA_THRESHOLD) break;
    bottomRow--;
  }

  const cropY = topRow;
  const cropH = Math.max(1, bottomRow - topRow + 1);

  let leftCol = 0;
  while (leftCol < maxCropCols) {
    let colLuma = 0;
    const colByte = leftCol * 4;
    for (let y = cropY; y <= bottomRow; y++) {
      const p = y * stride + colByte;
      colLuma += 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
    }
    if (colLuma / cropH >= BLACK_BAR_LUMA_THRESHOLD) break;
    leftCol++;
  }

  let rightCol = imgW - 1;
  const minRightCol = imgW - 1 - maxCropCols;
  while (rightCol > minRightCol && rightCol - leftCol > imgW * 0.25) {
    let colLuma = 0;
    const colByte = rightCol * 4;
    for (let y = cropY; y <= bottomRow; y++) {
      const p = y * stride + colByte;
      colLuma += 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
    }
    if (colLuma / cropH >= BLACK_BAR_LUMA_THRESHOLD) break;
    rightCol--;
  }

  const cropX = leftCol;
  const cropW = Math.max(1, rightCol - leftCol + 1);

  const imgAspect = cropW / cropH;
  const dstAspect = destW / destH;
  let sw = cropW;
  let sh = cropH;

  if (imgAspect > dstAspect) {
    sw = cropH * dstAspect;
  } else {
    sh = cropW / dstAspect;
  }

  const zoom = framing && typeof framing.zoom === 'number' ? clamp(framing.zoom, 1.0, 2.2) : 1.0;
  const offsetY =
    framing && typeof framing.offsetY === 'number' ? clamp(framing.offsetY, -0.3, 0.3) : 0;

  sw /= zoom;
  sh /= zoom;

  const sx = clamp(cropX + (cropW - sw) * 0.5, cropX, Math.max(cropX, cropX + cropW - sw));
  const sy = clamp(
    cropY + (cropH - sh) * 0.5 + offsetY * cropH,
    cropY,
    Math.max(cropY, cropY + cropH - sh)
  );

  destCtx.clearRect(0, 0, destW, destH);
  destCtx.drawImage(scratchCanvas, sx, sy, sw, sh, 0, 0, destW, destH);
  return true;
}

export class EyeRig {
  constructor() {
    // Unified motion & expression targets (webcam)
    this._targetGazeX = 0;
    this._targetGazeY = 0;
    this._targetBlinkLeft = 0;
    this._targetBlinkRight = 0;
    this._targetBrowLift = 0;
    this._targetEyeWide = 0;
    this._targetLidRelax = 0;

    // Emotional acting & music mood modulation targets
    this._emotionModulation = {
      isActive: false,
      isMusicPlaying: false,
      vocalSwell: 0,
    };
    this._emoActive = false;
    this._targetPupilBoost = 0;
    this._targetCatchlightBoost = 0;
    this._targetEmoGazeBiasX = 0;
    this._targetEmoGazeBiasY = 0;
    this._targetEmoLidRelax = 0;
    this._targetEmoEyeSmile = 0;
    this._targetEmoInnerBrowSad = 0;
    this._targetEmoBrowLift = 0;
    this._targetEmoEyeWide = 0;
    this._targetEmoBlinkSpeed = 1.0;
    this._targetHairSway = 0;
    this._pendingMusicalBlink = false;
    this._musicalBlinkRefractory = 0;

    // Cinematic whole-image float/drift state (zero per-frame allocations)
    this._driftBlend = 0;
    this._driftPhase = 0;
    this._panX = 0;
    this._panY = 0;
    this._panScale = 1.0;

    // Smoothed live state
    this.gazeX = 0;
    this.gazeY = 0;
    this.blinkLeft = 0;
    this.blinkRight = 0;
    this.browLift = 0;
    this.eyeWide = 0;
    this.lidRelax = 0;

    this.pupilBoost = 0;
    this.catchlightBoost = 0;
    this.emoGazeBiasX = 0;
    this.emoGazeBiasY = 0;
    this.emoUpperLidRelax = 0;
    this.emoEyeSmile = 0;
    this.emoInnerBrowSad = 0;
    this.emoBrowLift = 0;
    this.emoEyeWide = 0;
    this.emoBlinkSpeed = 1.0;
    this.hairSway = 0;

    // Autonomous idle & pointer fallback state
    this.externalTrackingActive = false;
    this.autonomousBlinkOverride = false;
    this._pointerGazeX = 0;
    this._pointerGazeY = 0;
    this._pointerStillTimer = 999; // > 2.0s starts in idle / music mode

    this._time = 0;
    this._idleGazeX = 0;
    this._idleGazeY = 0;
    this._idleNextSaccade = 1.1;
    this._microOffsetX = 0;
    this._microOffsetY = 0;
    this._microNextShift = 0.35;

    // Autonomous natural blink state machine
    this._autoBlink = 0;
    this._blinkPhase = 'open'; // 'open' | 'closing' | 'opening'
    this._blinkTimer = 2.6;
    this._doubleBlinkPending = false;

    // Photo state & pre-cached real texture patches
    this.customPhotoActive = false;
    this._hasPhoto = false;
    this._defaultPhotoImg = null;
    this._defaultLoading = false;
    this._defaultConfigOverride = DEFAULT_EYE_CONFIG;
    this._activePhotoImg = null;
    this._onDefaultPhotoError = null;
    this._onPhotoLoaded = null;
    this._readyResolve = null;
    this._readyPromise = new Promise((resolve) => {
      this._readyResolve = resolve;
    });

    this._photoBaseCanvas = document.createElement('canvas');
    this._photoBaseCanvas.width = SOURCE_WIDTH;
    this._photoBaseCanvas.height = SOURCE_HEIGHT;
    this._photoBaseCtx = this._photoBaseCanvas.getContext('2d', { willReadFrequently: true });

    // Scratch canvas used during photo load for automatic black-bar detection
    this._cropScratchCanvas = document.createElement('canvas');
    this._cropScratchCtx = this._cropScratchCanvas.getContext('2d', { willReadFrequently: true });

    this._leftIrisPatch = document.createElement('canvas');
    this._rightIrisPatch = document.createElement('canvas');
    this._leftFullUpperLidCanvas = document.createElement('canvas');
    this._rightFullUpperLidCanvas = document.createElement('canvas');
    this._leftFullLowerLidCanvas = document.createElement('canvas');
    this._rightFullLowerLidCanvas = document.createElement('canvas');

    this._leftEyeGeom = computeEyeSocketGeometry(
      DEFAULT_EYE_CONFIG.leftEye.x * SOURCE_WIDTH,
      DEFAULT_EYE_CONFIG.leftEye.y * SOURCE_HEIGHT,
      DEFAULT_EYE_CONFIG.leftEye.r * SOURCE_HEIGHT,
      true
    );
    this._rightEyeGeom = computeEyeSocketGeometry(
      DEFAULT_EYE_CONFIG.rightEye.x * SOURCE_WIDTH,
      DEFAULT_EYE_CONFIG.rightEye.y * SOURCE_HEIGHT,
      DEFAULT_EYE_CONFIG.rightEye.r * SOURCE_HEIGHT,
      false
    );

    this._photoTonesLeft = {
      sclR: 150,
      sclG: 140,
      sclB: 135,
      lashR: 20,
      lashG: 14,
      lashB: 14,
      sclColor: 'rgb(150, 140, 135)',
      lashColor: 'rgb(20, 14, 14)',
      foldColor: 'rgb(75, 50, 46)',
      upperSkinR: 155,
      upperSkinG: 112,
      upperSkinB: 102,
      lowerSkinR: 155,
      lowerSkinG: 112,
      lowerSkinB: 102,
    };
    this._photoTonesRight = {
      sclR: 150,
      sclG: 140,
      sclB: 135,
      lashR: 20,
      lashG: 14,
      lashB: 14,
      sclColor: 'rgb(150, 140, 135)',
      lashColor: 'rgb(20, 14, 14)',
      foldColor: 'rgb(75, 50, 46)',
      upperSkinR: 155,
      upperSkinG: 112,
      upperSkinB: 102,
      lowerSkinR: 155,
      lowerSkinG: 112,
      lowerSkinB: 102,
    };
    this._skinScratch = { r: 155, g: 112, b: 102 };

    // Reusable unit-radius gradient (zero per-frame allocations)
    this._photoPupilGrad = this._photoBaseCtx.createRadialGradient(0, 0, 0, 0, 0, 1);
    this._photoPupilGrad.addColorStop(0.0, 'rgba(0, 0, 0, 0.92)');
    this._photoPupilGrad.addColorStop(0.6, 'rgba(0, 0, 0, 0.78)');
    this._photoPupilGrad.addColorStop(1.0, 'rgba(0, 0, 0, 0)');

    // Load default photograph automatically on startup
    this.loadDefaultPhoto();
  }

  // --- Callbacks & Photo Accessors ---

  onDefaultPhotoError(cb) {
    this._onDefaultPhotoError = typeof cb === 'function' ? cb : null;
  }

  onPhotoLoaded(cb) {
    this._onPhotoLoaded = typeof cb === 'function' ? cb : null;
  }

  getBasePhotoCanvas() {
    return this._photoBaseCanvas;
  }

  getDefaultPhotoImage() {
    return this._defaultPhotoImg;
  }

  hasPhoto() {
    return this._hasPhoto;
  }

  whenReady() {
    return this._readyPromise;
  }

  getNormalizedEyeCenters() {
    return {
      leftEye: {
        x: this._leftEyeGeom.cx / SOURCE_WIDTH,
        y: this._leftEyeGeom.cy / SOURCE_HEIGHT,
      },
      rightEye: {
        x: this._rightEyeGeom.cx / SOURCE_WIDTH,
        y: this._rightEyeGeom.cy / SOURCE_HEIGHT,
      },
    };
  }

  loadDefaultPhoto(configOverride = null) {
    this._defaultConfigOverride = configOverride || DEFAULT_EYE_CONFIG;
    if (this._defaultPhotoImg && this._defaultPhotoImg.complete && this._defaultPhotoImg.naturalWidth > 0) {
      this.setCustomPhoto(this._defaultPhotoImg, this._defaultConfigOverride);
      return;
    }
    if (this._defaultLoading) return;
    this._defaultLoading = true;

    const img = new Image();
    img.onload = () => {
      this._defaultLoading = false;
      this._defaultPhotoImg = img;
      // Apply only if another custom photo wasn't explicitly loaded while waiting
      if (!this._activePhotoImg || this._activePhotoImg === img) {
        this.setCustomPhoto(img, this._defaultConfigOverride);
      }
    };
    img.onerror = () => {
      this._defaultLoading = false;
      this._hasPhoto = false;
      this.customPhotoActive = false;
      if (this._readyResolve) {
        this._readyResolve(false);
        this._readyResolve = null;
      }
      if (this._onDefaultPhotoError) {
        this._onDefaultPhotoError('Could not load /default-eyes.png — place default-eyes.png inside public/.');
      }
    };
    img.src = DEFAULT_PHOTO_URL;
  }

  // --- Public Motion, Expression & Mood API ---

  setGazeTarget(x, y) {
    this._targetGazeX = clamp(x, -1, 1);
    this._targetGazeY = clamp(y, -1, 1);
  }

  setPointerGaze(x, y) {
    this._pointerGazeX = clamp(x, -1, 1);
    this._pointerGazeY = clamp(y, -1, 1);
    this._pointerStillTimer = 0;
  }

  setBlinkTarget(left, right) {
    this._targetBlinkLeft = clamp(left, 0, 1);
    this._targetBlinkRight = clamp(right, 0, 1);
  }

  setExpressionTarget(expr) {
    if (!expr) return;
    if (typeof expr.browLift === 'number') this._targetBrowLift = clamp(expr.browLift, 0, 1);
    if (typeof expr.eyeWide === 'number') this._targetEyeWide = clamp(expr.eyeWide, 0, 1);
    if (typeof expr.lidRelax === 'number') this._targetLidRelax = clamp(expr.lidRelax, 0, 1);
  }

  setEmotionModulation(mod) {
    if (!mod) return;
    if (typeof mod.isActive === 'boolean') {
      this._emoActive = mod.isActive;
      this._emotionModulation.isActive = mod.isActive;
    }
    if (typeof mod.isMusicPlaying === 'boolean') {
      this._emotionModulation.isMusicPlaying = mod.isMusicPlaying;
    } else if (typeof mod.isActive === 'boolean') {
      this._emotionModulation.isMusicPlaying = mod.isActive;
    }
    if (typeof mod.vocalSwell === 'number') {
      this._emotionModulation.vocalSwell = clamp(mod.vocalSwell, 0, 1);
    }
    if (typeof mod.gazeBiasX === 'number') this._targetEmoGazeBiasX = clamp(mod.gazeBiasX, -1, 1);
    if (typeof mod.gazeBiasY === 'number') this._targetEmoGazeBiasY = clamp(mod.gazeBiasY, -1, 1);
    if (typeof mod.upperLidRelax === 'number') this._targetEmoLidRelax = clamp(mod.upperLidRelax, 0, 1);
    if (typeof mod.eyeSmile === 'number') this._targetEmoEyeSmile = clamp(mod.eyeSmile, 0, 1);
    if (typeof mod.innerBrowSad === 'number') this._targetEmoInnerBrowSad = clamp(mod.innerBrowSad, 0, 1);
    if (typeof mod.browLift === 'number') this._targetEmoBrowLift = clamp(mod.browLift, 0, 1);
    if (typeof mod.eyeWide === 'number') this._targetEmoEyeWide = clamp(mod.eyeWide, 0, 1);
    if (typeof mod.blinkSpeed === 'number') this._targetEmoBlinkSpeed = clamp(mod.blinkSpeed, 0.4, 1.5);
    if (typeof mod.pupilBoost === 'number') this._targetPupilBoost = clamp(mod.pupilBoost, 0, 1);
    if (typeof mod.catchlightBoost === 'number') {
      this._targetCatchlightBoost = clamp(mod.catchlightBoost, 0, 1);
    }
    if (typeof mod.hairSway === 'number') this._targetHairSway = clamp(mod.hairSway, 0, 1);
    if (mod.musicalBlinkTrigger) {
      this._pendingMusicalBlink = true;
    }
  }

  setAudioModulation(mod) {
    this.setEmotionModulation(mod);
  }

  setExternalTrackingActive(active) {
    this.externalTrackingActive = Boolean(active);
    if (this.externalTrackingActive && !this.autonomousBlinkOverride) {
      this._autoBlink = 0;
      this._blinkPhase = 'open';
    }
  }

  setAutonomousBlinkOverride(enabled) {
    this.autonomousBlinkOverride = Boolean(enabled);
    if (this.autonomousBlinkOverride) {
      this._targetBlinkLeft = 0;
      this._targetBlinkRight = 0;
    }
  }

  // --- Photo Cropping & Real-Texture Patch Extraction ---

  _cropAndCoverPhoto(imageElement, config = null) {
    return cropAndCoverToCanvas(
      imageElement,
      this._photoBaseCtx,
      SOURCE_WIDTH,
      SOURCE_HEIGHT,
      this._cropScratchCanvas,
      this._cropScratchCtx,
      config
    );
  }

  setCustomPhoto(imageElement, config) {
    if (!imageElement || !config || !config.leftEye || !config.rightEye) return;
    if (!this._cropAndCoverPhoto(imageElement, config)) return;

    this._activePhotoImg = imageElement;

    const leftCx = clamp(config.leftEye.x, 0.05, 0.95) * SOURCE_WIDTH;
    const leftCy = clamp(config.leftEye.y, 0.05, 0.95) * SOURCE_HEIGHT;
    const leftR = clamp(config.leftEye.r, 0.02, 0.25) * SOURCE_HEIGHT;

    const rightCx = clamp(config.rightEye.x, 0.05, 0.95) * SOURCE_WIDTH;
    const rightCy = clamp(config.rightEye.y, 0.05, 0.95) * SOURCE_HEIGHT;
    const rightR = clamp(config.rightEye.r, 0.02, 0.25) * SOURCE_HEIGHT;

    computeEyeSocketGeometry(leftCx, leftCy, leftR, true, this._leftEyeGeom);
    computeEyeSocketGeometry(rightCx, rightCy, rightR, false, this._rightEyeGeom);

    this._buildIrisPatch(this._leftIrisPatch, leftCx, leftCy, leftR);
    this._buildIrisPatch(this._rightIrisPatch, rightCx, rightCy, rightR);

    this._samplePhotoEyeTones(leftCx, leftCy, leftR, this._photoTonesLeft);
    this._samplePhotoEyeTones(rightCx, rightCy, rightR, this._photoTonesRight);

    this._sampleCleanSkinStrip(leftCx, leftCy, leftR, -1.85, -1.35, this._skinScratch);
    this._photoTonesLeft.upperSkinR = this._skinScratch.r;
    this._photoTonesLeft.upperSkinG = this._skinScratch.g;
    this._photoTonesLeft.upperSkinB = this._skinScratch.b;
    this._photoTonesLeft.foldColor = `rgb(${Math.round(this._skinScratch.r * 0.62)}, ${Math.round(this._skinScratch.g * 0.56)}, ${Math.round(this._skinScratch.b * 0.55)})`;
    this._buildFullUpperLidCanvas(this._leftFullUpperLidCanvas, this._leftEyeGeom, this._skinScratch);

    this._sampleCleanSkinStrip(rightCx, rightCy, rightR, -1.85, -1.35, this._skinScratch);
    this._photoTonesRight.upperSkinR = this._skinScratch.r;
    this._photoTonesRight.upperSkinG = this._skinScratch.g;
    this._photoTonesRight.upperSkinB = this._skinScratch.b;
    this._photoTonesRight.foldColor = `rgb(${Math.round(this._skinScratch.r * 0.62)}, ${Math.round(this._skinScratch.g * 0.56)}, ${Math.round(this._skinScratch.b * 0.55)})`;
    this._buildFullUpperLidCanvas(this._rightFullUpperLidCanvas, this._rightEyeGeom, this._skinScratch);

    this._sampleCleanSkinStrip(leftCx, leftCy, leftR, 1.20, 1.65, this._skinScratch);
    this._photoTonesLeft.lowerSkinR = this._skinScratch.r;
    this._photoTonesLeft.lowerSkinG = this._skinScratch.g;
    this._photoTonesLeft.lowerSkinB = this._skinScratch.b;
    this._buildFullLowerLidCanvas(this._leftFullLowerLidCanvas, this._leftEyeGeom, this._skinScratch);

    this._sampleCleanSkinStrip(rightCx, rightCy, rightR, 1.20, 1.65, this._skinScratch);
    this._photoTonesRight.lowerSkinR = this._skinScratch.r;
    this._photoTonesRight.lowerSkinG = this._skinScratch.g;
    this._photoTonesRight.lowerSkinB = this._skinScratch.b;
    this._buildFullLowerLidCanvas(this._rightFullLowerLidCanvas, this._rightEyeGeom, this._skinScratch);

    this._hasPhoto = true;
    this.customPhotoActive = true;

    if (this._readyResolve) {
      this._readyResolve(true);
      this._readyResolve = null;
    }

    if (this._onPhotoLoaded) {
      this._onPhotoLoaded(this._photoBaseCanvas);
    }
  }

  clearCustomPhoto() {
    if (this._defaultPhotoImg) {
      this._activePhotoImg = this._defaultPhotoImg;
      this.setCustomPhoto(this._defaultPhotoImg, DEFAULT_EYE_CONFIG);
    } else {
      this.loadDefaultPhoto(DEFAULT_EYE_CONFIG);
    }
  }

  _buildIrisPatch(targetCanvas, ex, ey, ir) {
    const size = Math.ceil(ir * 2.35);
    const half = size * 0.5;
    targetCanvas.width = size;
    targetCanvas.height = size;
    const ctx = targetCanvas.getContext('2d');

    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(
      this._photoBaseCanvas,
      ex - half,
      ey - half,
      size,
      size,
      0,
      0,
      size,
      size
    );

    // Soft radial alpha feather at the outer rim of the iris
    ctx.globalCompositeOperation = 'destination-in';
    const maskGrad = ctx.createRadialGradient(half, half, ir * 0.72, half, half, ir * 1.06);
    maskGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1)');
    maskGrad.addColorStop(0.65, 'rgba(255, 255, 255, 0.92)');
    maskGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
    ctx.fillStyle = maskGrad;
    ctx.fillRect(0, 0, size, size);
    ctx.globalCompositeOperation = 'source-over';
  }

  /**
   * Samples clean skin pixels in a strip [y0Offset*r .. y1Offset*r] relative to cy,
   * discarding the bottom 25% dark hair/lash pixels and top 15% specular outliers.
   */
  _sampleCleanSkinStrip(cx, cy, r, y0Offset, y1Offset, out) {
    const x0 = clamp(Math.floor(cx - r * 1.8), 0, SOURCE_WIDTH - 1);
    const x1 = clamp(Math.ceil(cx + r * 1.8), x0 + 1, SOURCE_WIDTH - 1);
    const y0 = clamp(Math.floor(cy + y0Offset * r), 0, SOURCE_HEIGHT - 1);
    const y1 = clamp(Math.ceil(cy + y1Offset * r), y0 + 1, SOURCE_HEIGHT - 1);

    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    const data = this._photoBaseCtx.getImageData(x0, y0, w, h).data;
    const pixelCount = w * h;
    const lumas = new Float32Array(pixelCount);

    for (let i = 0; i < pixelCount; i++) {
      const p = i * 4;
      lumas[i] = 0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2];
    }

    const sorted = Float32Array.from(lumas).sort();
    const p25 = sorted[Math.floor(pixelCount * 0.25)];
    const p50 = sorted[Math.floor(pixelCount * 0.50)];
    const p70 = sorted[Math.floor(pixelCount * 0.70)];
    const p85 = sorted[Math.floor(pixelCount * 0.85)];

    // Discard bottom 25% hair/lashes and top 15% specular highlights; if bottom is dark hair, shift core band upward
    const minLuma = p25 < 45 && p70 > 55 ? Math.max(p50, p70 * 0.88) : p25;
    const maxLuma = Math.max(minLuma + 1, p85);

    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    let count = 0;
    for (let i = 0; i < pixelCount; i++) {
      const l = lumas[i];
      if (l >= minLuma && l <= maxLuma) {
        const p = i * 4;
        rSum += data[p];
        gSum += data[p + 1];
        bSum += data[p + 2];
        count++;
      }
    }

    if (count > 0) {
      out.r = clamp(Math.round(rSum / count), 25, 245);
      out.g = clamp(Math.round(gSum / count), 20, 238);
      out.b = clamp(Math.round(bSum / count), 18, 232);
    } else {
      out.r = 155;
      out.g = 112;
      out.b = 102;
    }
  }

  /**
   * Pre-renders a lash-free, 3D-shaded upper eyelid skin patch sized to (halfW * 2.3) x (r * 3.0)
   * with soft feathered alpha along the top, left, and right perimeter so there is zero hard seam.
   */
  _buildFullUpperLidCanvas(targetCanvas, geom, skinRgb) {
    const pw = Math.max(32, Math.ceil(geom.halfW * 2.3));
    const ph = Math.max(32, Math.ceil(geom.r * 3.0));
    targetCanvas.width = pw;
    targetCanvas.height = ph;
    const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
    const imgData = ctx.createImageData(pw, ph);
    const data = imgData.data;

    const br = skinRgb.r;
    const bg = skinRgb.g;
    const bb = skinRgb.b;
    const invW = 1 / Math.max(1, pw - 1);
    const invH = 1 / Math.max(1, ph - 1);

    for (let y = 0; y < ph; y++) {
      const ny = y * invH;
      const browShadow = Math.max(0, 1 - ny * 2.8) * 0.14;
      const domeY = (ny - 0.62) * (ny - 0.62) * 3.4;
      const topDy = Math.max(0, 0.56 - ny) / 0.54;
      const topDistSq = topDy * topDy;

      for (let x = 0; x < pw; x++) {
        const nx = x * invW * 2 - 1;
        const nxSq = nx * nx;

        // Subtle 3D orbital dome highlight + brow-crease & corner shadow
        const dome = Math.exp(-(nxSq * 2.0 + domeY));
        const cornerShadow = nxSq * 0.10;
        const shade = 1.04 + 0.12 * dome - browShadow - cornerShadow;

        // Keep eyelid interior 100% opaque while feathering top, left, and right outer perimeter
        const exDist = nxSq / (0.96 * 0.96) + topDistSq;
        let aEnv = 1;
        if (exDist >= 1.04) {
          aEnv = 0;
        } else if (exDist > 0.48) {
          aEnv = smoothstep01((1.04 - exDist) / 0.56);
        }
        const aSide = smoothstep01((1 - Math.abs(nx)) / 0.14);
        const alpha = Math.round(255 * aEnv * aSide);

        const p = (y * pw + x) * 4;
        data[p] = clamp(Math.round(br * shade), 0, 255);
        data[p + 1] = clamp(Math.round(bg * shade), 0, 255);
        data[p + 2] = clamp(Math.round(bb * shade), 0, 255);
        data[p + 3] = alpha;
      }
    }

    ctx.putImageData(imgData, 0, 0);
  }

  /**
   * Pre-renders a clean, soft-feathered lower-eyelid skin patch for eyeSmile and blink closure.
   */
  _buildFullLowerLidCanvas(targetCanvas, geom, skinRgb) {
    const pw = Math.max(32, Math.ceil(geom.halfW * 2.3));
    const ph = Math.max(24, Math.ceil(geom.r * 2.2));
    targetCanvas.width = pw;
    targetCanvas.height = ph;
    const ctx = targetCanvas.getContext('2d', { willReadFrequently: true });
    const imgData = ctx.createImageData(pw, ph);
    const data = imgData.data;

    const br = skinRgb.r;
    const bg = skinRgb.g;
    const bb = skinRgb.b;
    const invW = 1 / Math.max(1, pw - 1);
    const invH = 1 / Math.max(1, ph - 1);

    for (let y = 0; y < ph; y++) {
      const ny = y * invH;
      const domeY = (ny - 0.25) * (ny - 0.25) * 3.8;
      const botDy = Math.max(0, ny - 0.14) / 0.78;
      const botDistSq = botDy * botDy;

      for (let x = 0; x < pw; x++) {
        const nx = x * invW * 2 - 1;
        const nxSq = nx * nx;

        const dome = Math.exp(-(nxSq * 2.2 + domeY));
        const shade = 1.02 + 0.06 * dome - nxSq * 0.08;

        const exDist = nxSq / (0.94 * 0.94) + botDistSq;
        let aEnv = 1;
        if (exDist >= 1.0) {
          aEnv = 0;
        } else if (exDist > 0.36) {
          aEnv = smoothstep01((1.0 - exDist) / 0.64);
        }
        const aSide = smoothstep01((1 - Math.abs(nx)) / 0.14);
        const alpha = Math.round(255 * aEnv * aSide);

        const p = (y * pw + x) * 4;
        data[p] = clamp(Math.round(br * shade), 0, 255);
        data[p + 1] = clamp(Math.round(bg * shade), 0, 255);
        data[p + 2] = clamp(Math.round(bb * shade), 0, 255);
        data[p + 3] = alpha;
      }
    }

    ctx.putImageData(imgData, 0, 0);
  }

  _samplePhotoEyeTones(ex, ey, ir, out) {
    // Sample real sclera brightness/color directly left and right of the iris
    const sclLeftX = clamp(Math.round(ex - ir * 1.42), 0, SOURCE_WIDTH - 7);
    const sclRightX = clamp(Math.round(ex + ir * 1.16), 0, SOURCE_WIDTH - 7);
    const sclY = clamp(Math.round(ey - 3), 0, SOURCE_HEIGHT - 7);

    const dL = this._photoBaseCtx.getImageData(sclLeftX, sclY, 6, 6).data;
    const dR = this._photoBaseCtx.getImageData(sclRightX, sclY, 6, 6).data;

    let srSum = 0;
    let sgSum = 0;
    let sbSum = 0;
    let sCount = 0;
    // Average the brighter half of samples to exclude stray dark lashes while staying natural
    for (let i = 0; i < dL.length; i += 4) {
      const l1 = 0.2126 * dL[i] + 0.7152 * dL[i + 1] + 0.0722 * dL[i + 2];
      if (l1 > 65) {
        srSum += dL[i];
        sgSum += dL[i + 1];
        sbSum += dL[i + 2];
        sCount++;
      }
      const l2 = 0.2126 * dR[i] + 0.7152 * dR[i + 1] + 0.0722 * dR[i + 2];
      if (l2 > 65) {
        srSum += dR[i];
        sgSum += dR[i + 1];
        sbSum += dR[i + 2];
        sCount++;
      }
    }

    if (sCount > 0) {
      out.sclR = Math.round(srSum / sCount);
      out.sclG = Math.round(sgSum / sCount);
      out.sclB = Math.round(sbSum / sCount);
    } else {
      out.sclR = 165;
      out.sclG = 152;
      out.sclB = 148;
    }

    // Sample dark iris luminance & lash-line curve proportionally to the photo's real contrast
    const ix0 = clamp(Math.round(ex - ir * 0.55), 0, SOURCE_WIDTH - 1);
    const iy0 = clamp(Math.round(ey - ir * 0.55), 0, SOURCE_HEIGHT - 1);
    const iw = clamp(Math.round(ir * 1.1), 1, SOURCE_WIDTH - ix0);
    const ih = clamp(Math.round(ir * 1.1), 1, SOURCE_HEIGHT - iy0);
    const iData = this._photoBaseCtx.getImageData(ix0, iy0, iw, ih).data;
    const iCount = iw * ih;
    const iLumas = new Float32Array(iCount);
    for (let i = 0; i < iCount; i++) {
      const p = i * 4;
      iLumas[i] = 0.2126 * iData[p] + 0.7152 * iData[p + 1] + 0.0722 * iData[p + 2];
    }
    const iSorted = Float32Array.from(iLumas).sort();
    const irisDarkLuma = iSorted[Math.floor(iCount * 0.18)];

    const lx = clamp(Math.round(ex - ir * 0.75), 0, SOURCE_WIDTH - 1);
    const ly = clamp(Math.round(ey - ir * 0.62), 0, SOURCE_HEIGHT - 1);
    const lw = clamp(Math.round(ir * 1.5), 1, SOURCE_WIDTH - lx);
    const lh = clamp(Math.round(ir * 0.36), 1, SOURCE_HEIGHT - ly);
    const lData = this._photoBaseCtx.getImageData(lx, ly, lw, lh).data;

    let darkestLuma = 999;
    let lr = 24;
    let lg = 18;
    let lb = 18;
    for (let i = 0; i < lData.length; i += 4) {
      const l = 0.2126 * lData[i] + 0.7152 * lData[i + 1] + 0.0722 * lData[i + 2];
      if (l < darkestLuma) {
        darkestLuma = l;
        lr = lData[i];
        lg = lData[i + 1];
        lb = lData[i + 2];
      }
    }

    // Match lash-line shadow darkness proportionally to photo's actual dark iris luminance
    const targetLashLuma = clamp((irisDarkLuma * 0.6 + darkestLuma * 0.4), 10, 110);
    const currentLashLuma = Math.max(1, 0.2126 * lr + 0.7152 * lg + 0.0722 * lb);
    const lumaScale = clamp(targetLashLuma / currentLashLuma, 0.7, 1.35);
    out.lashR = clamp(Math.round(lr * lumaScale), 8, 120);
    out.lashG = clamp(Math.round(lg * lumaScale), 6, 112);
    out.lashB = clamp(Math.round(lb * lumaScale), 6, 110);
    out.sclColor = `rgb(${out.sclR}, ${out.sclG}, ${out.sclB})`;
    out.lashColor = `rgb(${out.lashR}, ${out.lashG}, ${out.lashB})`;
  }

  // --- Frame-Rate-Independent Update ---

  _updateAutoBlink(safeDt) {
    const speed = this.emoBlinkSpeed;
    if (this._blinkPhase === 'open') {
      this._blinkTimer -= safeDt * speed;
      if (this._blinkTimer <= 0) {
        this._blinkPhase = 'closing';
        this._doubleBlinkPending = !this._doubleBlinkPending && Math.random() < 0.2;
      }
    } else if (this._blinkPhase === 'closing') {
      this._autoBlink += safeDt * 13.5 * speed;
      if (this._autoBlink >= 1) {
        this._autoBlink = 1;
        this._blinkPhase = 'opening';
      }
    } else {
      this._autoBlink -= safeDt * 7.2 * speed;
      if (this._autoBlink <= 0) {
        this._autoBlink = 0;
        this._blinkPhase = 'open';
        if (this._doubleBlinkPending) {
          this._doubleBlinkPending = false;
          this._blinkTimer = 0.14 + Math.random() * 0.08;
        } else {
          this._blinkTimer = 2.6 + Math.random() * 3.0;
        }
      }
    }
    return this._autoBlink;
  }

  update(dt) {
    const safeDt = clamp(dt, 0, 0.1);
    this._time += safeDt;

    const emoAlpha = 1 - Math.exp(-6.5 * safeDt);
    this.emoGazeBiasX += (this._targetEmoGazeBiasX - this.emoGazeBiasX) * emoAlpha;
    this.emoGazeBiasY += (this._targetEmoGazeBiasY - this.emoGazeBiasY) * emoAlpha;
    this.emoUpperLidRelax += (this._targetEmoLidRelax - this.emoUpperLidRelax) * emoAlpha;
    this.emoEyeSmile += (this._targetEmoEyeSmile - this.emoEyeSmile) * emoAlpha;
    this.emoInnerBrowSad += (this._targetEmoInnerBrowSad - this.emoInnerBrowSad) * emoAlpha;
    this.emoBrowLift += (this._targetEmoBrowLift - this.emoBrowLift) * emoAlpha;
    this.emoEyeWide += (this._targetEmoEyeWide - this.emoEyeWide) * emoAlpha;
    this.emoBlinkSpeed += (this._targetEmoBlinkSpeed - this.emoBlinkSpeed) * emoAlpha;

    const pupilAlpha = 1 - Math.exp(-8.5 * safeDt);
    this.pupilBoost += (this._targetPupilBoost - this.pupilBoost) * pupilAlpha;
    this.catchlightBoost += (this._targetCatchlightBoost - this.catchlightBoost) * pupilAlpha;
    this.hairSway += (this._targetHairSway - this.hairSway) * (1 - Math.exp(-4.5 * safeDt));

    if (this._musicalBlinkRefractory > 0) {
      this._musicalBlinkRefractory -= safeDt;
    }

    let desiredGazeX = this._targetGazeX;
    let desiredGazeY = this._targetGazeY;
    let desiredBlinkL = this._targetBlinkLeft;
    let desiredBlinkR = this._targetBlinkRight;
    let gazeSpeed = 12.0;

    if (!this.externalTrackingActive) {
      this._pointerStillTimer += safeDt;

      this._microNextShift -= safeDt;
      if (this._microNextShift <= 0) {
        this._microNextShift = 0.45 + Math.random() * 0.85;
        this._microOffsetX = (Math.random() - 0.5) * 0.04;
        this._microOffsetY = (Math.random() - 0.5) * 0.03;
      }

      if (this._pointerStillTimer < 2.0) {
        desiredGazeX = clamp(this._pointerGazeX + this._microOffsetX * 0.35, -1, 1);
        desiredGazeY = clamp(this._pointerGazeY + this._microOffsetY * 0.35, -1, 1);
        gazeSpeed = 9.0;
      } else if (this._emoActive) {
        desiredGazeX = clamp(this.emoGazeBiasX + this._microOffsetX * 0.45, -1, 1);
        desiredGazeY = clamp(this.emoGazeBiasY + this._microOffsetY * 0.45, -1, 1);
        gazeSpeed = 5.2;
      } else {
        this._idleNextSaccade -= safeDt;
        if (this._idleNextSaccade <= 0) {
          this._idleNextSaccade = 2.0 + Math.random() * 3.0;
          if (Math.random() < 0.6) {
            this._idleGazeX = (Math.random() - 0.5) * 0.16;
            this._idleGazeY = (Math.random() - 0.5) * 0.1;
          } else {
            this._idleGazeX = (Math.random() - 0.5) * 0.54;
            this._idleGazeY = (Math.random() - 0.5) * 0.28;
          }
        }
        desiredGazeX = clamp(this._idleGazeX + this._microOffsetX, -1, 1);
        desiredGazeY = clamp(this._idleGazeY + this._microOffsetY, -1, 1);
        gazeSpeed = 3.6;
      }

      if (this._pendingMusicalBlink) {
        this._pendingMusicalBlink = false;
        if (this._blinkPhase === 'open' && this._musicalBlinkRefractory <= 0) {
          this._blinkPhase = 'closing';
          this._musicalBlinkRefractory = 2.0;
        }
      }

      const autoBlink = this._updateAutoBlink(safeDt);
      desiredBlinkL = Math.max(desiredBlinkL, autoBlink);
      desiredBlinkR = Math.max(desiredBlinkR, autoBlink);
    } else if (this.autonomousBlinkOverride) {
      if (this._pendingMusicalBlink) {
        this._pendingMusicalBlink = false;
        if (this._blinkPhase === 'open' && this._musicalBlinkRefractory <= 0) {
          this._blinkPhase = 'closing';
          this._musicalBlinkRefractory = 2.0;
        }
      }
      const autoBlink = this._updateAutoBlink(safeDt);
      desiredBlinkL = autoBlink;
      desiredBlinkR = autoBlink;
    } else {
      this._pendingMusicalBlink = false;
    }

    const gazeAlpha = 1 - Math.exp(-gazeSpeed * safeDt);
    this.gazeX += (desiredGazeX - this.gazeX) * gazeAlpha;
    this.gazeY += (desiredGazeY - this.gazeY) * gazeAlpha;

    const blinkMult = this.externalTrackingActive && !this.autonomousBlinkOverride ? 1 : this.emoBlinkSpeed;
    const blinkSpeedL = (desiredBlinkL > this.blinkLeft ? 32 : 18) * blinkMult;
    const blinkSpeedR = (desiredBlinkR > this.blinkRight ? 32 : 18) * blinkMult;
    this.blinkLeft += (desiredBlinkL - this.blinkLeft) * (1 - Math.exp(-blinkSpeedL * safeDt));
    this.blinkRight += (desiredBlinkR - this.blinkRight) * (1 - Math.exp(-blinkSpeedR * safeDt));

    const exprAlpha = 1 - Math.exp(-8.5 * safeDt);
    this.browLift += (this._targetBrowLift - this.browLift) * exprAlpha;
    this.eyeWide += (this._targetEyeWide - this.eyeWide) * exprAlpha;
    this.lidRelax += (this._targetLidRelax - this.lidRelax) * exprAlpha;

    // Smooth cinematic whole-image drift (active only while music is playing)
    const musicActive = Boolean(this._emotionModulation.isMusicPlaying);
    const driftBlendAlpha = 1 - Math.exp(-1.4 * safeDt);
    this._driftBlend += ((musicActive ? 1.0 : 0.0) - this._driftBlend) * driftBlendAlpha;

    if (!musicActive && this._driftBlend < 0.001) {
      this._driftBlend = 0;
      this._panX = 0;
      this._panY = 0;
      this._panScale = 1.0;
    } else {
      const swell = clamp(this._emotionModulation.vocalSwell || 0, 0, 1);
      let targetPanX = 0;
      let targetPanY = 0;

      if (this._driftBlend > 0.001) {
        const pace = 0.72 + swell * 0.45;
        this._driftPhase += safeDt * pace;

        const rawX =
          Math.sin(this._driftPhase * 0.62) * 0.72 +
          Math.sin(this._driftPhase * 0.29 + 1.4) * 0.28;
        const rawY =
          Math.sin(this._driftPhase * 0.47 + 0.8) * 0.70 +
          Math.cos(this._driftPhase * 0.23) * 0.30;

        const amp = 0.80 + swell * 0.25;
        targetPanX = rawX * 26 * this._driftBlend * amp;
        targetPanY = rawY * 15 * this._driftBlend * amp;
      }

      const panAlpha = 1 - Math.exp(-3.5 * safeDt);
      this._panX += (targetPanX - this._panX) * panAlpha;
      this._panY += (targetPanY - this._panY) * panAlpha;
      this._panScale = 1.0 + 0.075 * this._driftBlend;
    }
  }

  // --- Photo-Faithful Render Pipeline (Cinematic Music Drift + 1:1 Neutral Fidelity) ---

  render(ctx) {
    if (!this._hasPhoto) {
      ctx.fillStyle = '#050514';
      ctx.fillRect(0, 0, SOURCE_WIDTH, SOURCE_HEIGHT);
      return;
    }

    ctx.save();
    if (this._driftBlend > 0.001) {
      ctx.translate(CX + this._panX, CY + this._panY);
      ctx.scale(this._panScale, this._panScale);
      ctx.translate(-CX, -CY);
    }

    // 100% untouched base photograph (zero tinting, zero beat-shake)
    ctx.drawImage(this._photoBaseCanvas, 0, 0);

    this._renderPhotoEye(
      ctx,
      this._leftEyeGeom,
      this._leftIrisPatch,
      this._leftFullUpperLidCanvas,
      this._leftFullLowerLidCanvas,
      this._photoTonesLeft,
      this.blinkLeft
    );
    this._renderPhotoEye(
      ctx,
      this._rightEyeGeom,
      this._rightIrisPatch,
      this._rightFullUpperLidCanvas,
      this._rightFullLowerLidCanvas,
      this._photoTonesRight,
      this.blinkRight
    );

    ctx.restore();
  }

  _traceFullAlmondOpening(ctx, geom) {
    ctx.beginPath();
    ctx.moveTo(-geom.negX, geom.leftCornerY);
    ctx.bezierCurveTo(
      geom.c1x,
      geom.openUpperCtrlY,
      geom.c2x,
      geom.openUpperCtrlY,
      geom.posX,
      geom.rightCornerY
    );
    ctx.bezierCurveTo(
      geom.c2x,
      geom.lowerLidCtrlY,
      geom.c1x,
      geom.lowerLidCtrlY,
      -geom.negX,
      geom.leftCornerY
    );
    ctx.closePath();
  }

  _renderPhotoEye(
    ctx,
    geom,
    irisPatch,
    fullUpperLidCanvas,
    fullLowerLidCanvas,
    tones,
    blink
  ) {
    const cx = geom.cx;
    const cy = geom.cy;
    const r = geom.r;

    const dx = this.gazeX * r * 0.42;
    const dy = this.gazeY * r * 0.22;
    const gazeDist = Math.hypot(dx, dy);

    const totalRelax = clamp(this.lidRelax + this.emoUpperLidRelax, 0, 1);
    const totalEyeWide = clamp(this.eyeWide + this.emoEyeWide, 0, 1);
    const closure = clamp(blink + totalRelax * 0.55 * (1 - totalEyeWide * 0.75), 0, 1);
    const eyeSmile = clamp(this.emoEyeSmile * (1 - blink * 0.35), 0, 1);

    // 1. Real Iris Gaze Movement clipped cleanly to the full almond eye opening
    if (gazeDist > 0.5 && closure < 0.96) {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(geom.canvasAngle);
      this._traceFullAlmondOpening(ctx, geom);
      ctx.clip();
      ctx.rotate(-geom.canvasAngle);

      // Seamless real sclera infill over vacated original iris position
      ctx.globalAlpha = clamp(gazeDist / (r * 0.16), 0.4, 1);
      ctx.fillStyle = tones.sclColor;
      ctx.beginPath();
      ctx.ellipse(0, 0, r * 1.15, r * 0.92, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.globalAlpha = 1;

      // Shifted real iris pixels
      const patchHalf = irisPatch.width * 0.5;
      ctx.drawImage(irisPatch, dx - patchHalf, dy - patchHalf);

      // Subtle organic pupil boost & corneal glint if active
      if (this.pupilBoost > 0.05) {
        const pupilR = r * 0.34 * (1 + this.pupilBoost * 0.32);
        ctx.save();
        ctx.translate(dx, dy);
        ctx.scale(pupilR, pupilR);
        ctx.globalAlpha = clamp(this.pupilBoost * 0.65, 0, 0.65);
        ctx.fillStyle = this._photoPupilGrad;
        ctx.beginPath();
        ctx.arc(0, 0, 1, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      if (this.catchlightBoost > 0.06) {
        ctx.globalAlpha = clamp(this.catchlightBoost * 0.42, 0, 0.45);
        ctx.fillStyle = '#FFFFFF';
        ctx.beginPath();
        ctx.arc(dx - r * 0.26, dy - r * 0.24, r * 0.075, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 1;
      }

      ctx.restore();
    }

    // 2. 100% Untouched Resting Frame when closure <= 0.01 and eyeSmile <= 0.01
    if (closure <= 0.01 && eyeSmile <= 0.01) {
      return;
    }

    const negX = geom.negX;
    const posX = geom.posX;
    const leftCornerY = geom.leftCornerY;
    const rightCornerY = geom.rightCornerY;
    const c1x = geom.c1x;
    const c2x = geom.c2x;
    const patchDrawX = geom.centerX - fullUpperLidCanvas.width * 0.5;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(geom.canvasAngle);

    // 3. Full-Width Lower-Lid eyeSmile & Seamless Bottom Blink Closure
    const lowerRise = clamp(Math.max(closure, eyeSmile * 0.6), 0, 1);
    if (lowerRise > 0.01) {
      const restLowerApexY = geom.localLowerLidY + r * 0.18;
      const targetLowerApexY = geom.localClosedSeamY - eyeSmile * r * 0.36;
      const lowerApexY = lerp(restLowerApexY, targetLowerApexY, lowerRise);
      const lowerCtrlY = bezierCtrlYForApex(lowerApexY, leftCornerY, rightCornerY);

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(-negX * 1.18, leftCornerY);
      ctx.bezierCurveTo(c1x, lowerCtrlY, c2x, lowerCtrlY, posX * 1.18, rightCornerY);
      ctx.lineTo(posX * 1.18, geom.localLidBottomY + r * 1.4);
      ctx.lineTo(-negX * 1.18, geom.localLidBottomY + r * 1.4);
      ctx.closePath();
      ctx.clip();

      ctx.drawImage(fullLowerLidCanvas, patchDrawX, r * 0.20);
      ctx.restore();

      if (eyeSmile > 0.08 && closure < 0.75) {
        ctx.save();
        ctx.globalAlpha = eyeSmile * 0.22;
        ctx.strokeStyle = tones.foldColor;
        ctx.lineWidth = Math.max(1.4, r * 0.045);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-negX * 0.88, leftCornerY + r * 0.04);
        ctx.bezierCurveTo(
          c1x * 0.88,
          lowerCtrlY + r * 0.04,
          c2x * 0.88,
          lowerCtrlY + r * 0.04,
          posX * 0.88,
          rightCornerY + r * 0.04
        );
        ctx.stroke();
        ctx.restore();
      }
    }

    // 4. Descending Full-Socket Upper Eyelid Curtain & Tapered Moving Eyelash Seam
    if (closure > 0.01) {
      const lashApexY = lerp(geom.localOpenUpperY, geom.localClosedSeamY, closure);
      const lashCtrlY = bezierCtrlYForApex(lashApexY, leftCornerY, rightCornerY);

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(-negX * 1.22, geom.localLidTopY - r * 1.0);
      ctx.lineTo(posX * 1.22, geom.localLidTopY - r * 1.0);
      ctx.lineTo(posX * 1.22, rightCornerY);
      ctx.bezierCurveTo(c2x, lashCtrlY, c1x, lashCtrlY, -negX * 1.22, leftCornerY);
      ctx.closePath();
      ctx.clip();

      ctx.drawImage(fullUpperLidCanvas, patchDrawX, -r * 1.90);
      ctx.restore();

      // Subtle soft shadow crease (lidFold) following ~r * 0.55 above the descending lash line
      if (closure > 0.14) {
        const foldApexY = Math.max(-r * 1.32, lashApexY - r * 0.55);
        const foldCtrlY = bezierCtrlYForApex(foldApexY, leftCornerY, rightCornerY);
        ctx.save();
        ctx.globalAlpha = clamp((closure - 0.14) * 0.40, 0, 0.34);
        ctx.strokeStyle = tones.foldColor;
        ctx.lineWidth = Math.max(1.2, r * 0.04);
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-negX * 0.86, leftCornerY);
        ctx.bezierCurveTo(c1x * 0.85, foldCtrlY, c2x * 0.85, foldCtrlY, posX * 0.86, rightCornerY);
        ctx.stroke();
        ctx.restore();
      }

      // Single moving tapered eyelash seam: thinner at inner corner, thicker & softly flared at outer corner
      const innerHalf = r * 0.016;
      const outerHalf = r * 0.042;
      const innerMidHalf = r * 0.046;
      const outerMidHalf = r * 0.068;

      const leftHalf = geom.isLeftEye ? outerHalf : innerHalf;
      const rightHalf = geom.isLeftEye ? innerHalf : outerHalf;
      const c1Half = geom.isLeftEye ? outerMidHalf : innerMidHalf;
      const c2Half = geom.isLeftEye ? innerMidHalf : outerMidHalf;

      const xL = -negX * 1.03;
      const xR = posX * 1.03;
      const outerFlareX = geom.isLeftEye ? xL - r * 0.10 : xR + r * 0.10;
      const outerFlareY = (geom.isLeftEye ? leftCornerY : rightCornerY) - r * 0.04;

      ctx.save();
      ctx.globalAlpha = 0.55 + closure * 0.38;
      ctx.fillStyle = tones.lashColor;
      ctx.beginPath();
      if (geom.isLeftEye) {
        ctx.moveTo(outerFlareX, outerFlareY);
        ctx.quadraticCurveTo(xL, leftCornerY - leftHalf * 0.7, xL, leftCornerY - leftHalf * 0.5);
      } else {
        ctx.moveTo(xL, leftCornerY - leftHalf * 0.4);
      }
      ctx.bezierCurveTo(c1x, lashCtrlY - c1Half, c2x, lashCtrlY - c2Half, xR, rightCornerY - rightHalf * 0.5);
      if (!geom.isLeftEye) {
        ctx.quadraticCurveTo(xR, rightCornerY - rightHalf * 0.7, outerFlareX, outerFlareY);
        ctx.quadraticCurveTo(xR, rightCornerY + rightHalf * 0.4, xR, rightCornerY + rightHalf * 0.5);
      } else {
        ctx.lineTo(xR, rightCornerY + rightHalf * 0.4);
      }
      ctx.bezierCurveTo(c2x, lashCtrlY + c2Half, c1x, lashCtrlY + c1Half, xL, leftCornerY + leftHalf * 0.5);
      if (geom.isLeftEye) {
        ctx.quadraticCurveTo(xL, leftCornerY + leftHalf * 0.4, outerFlareX, outerFlareY);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }
}
