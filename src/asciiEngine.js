const SOURCE_WIDTH = 960;
const SOURCE_HEIGHT = 540;
const SOURCE_ASPECT = SOURCE_WIDTH / SOURCE_HEIGHT;

const CLASSIC_RAMP = ' .:-=+*#%@';
const BRAILLE_RAMP = '⠀⠁⠃⠇⠏⠟⠿⣿';
const MINIMAL_RAMP = ' .oO@';
const TEXT_TIERS = 8;
const MAX_TEXT_UNIQUE_CHARS = 40;
const MAX_TEXT_SEQ_LEN = 512;

export const COLOR_THEMES = {
  midnight: {
    id: 'midnight',
    label: 'Midnight Navy',
    bg: '#050514',
    baseInk: '#F0DCCD',
    bloomColor: 'rgba(240, 220, 205, 0.28)',
    moodPalette: {
      neutral: '#F0DCCD',
      dreamy: '#F0DCCD',
      romantic: '#F6D4C6',
      sad: '#D6E3F3',
      intense: '#FFEBD6',
      upbeat: '#FBF1DF',
    },
  },
  crimson: {
    id: 'crimson',
    label: 'Crimson Velvet',
    bg: '#120408',
    baseInk: '#F5C6CE',
    bloomColor: 'rgba(255, 110, 140, 0.30)',
    moodPalette: {
      neutral: '#F5C6CE',
      dreamy: '#F2B8C6',
      romantic: '#FF9EB5',
      sad: '#D8B4C4',
      intense: '#FFE0E6',
      upbeat: '#FFD0DC',
    },
  },
  moonlit: {
    id: 'moonlit',
    label: 'Moonlit Silver',
    bg: '#070B14',
    baseInk: '#DCE6F5',
    bloomColor: 'rgba(180, 210, 255, 0.28)',
    moodPalette: {
      neutral: '#DCE6F5',
      dreamy: '#CBD8EE',
      romantic: '#E4DCF6',
      sad: '#B6CCF0',
      intense: '#F2F7FF',
      upbeat: '#D8EEFF',
    },
  },
  matrix: {
    id: 'matrix',
    label: 'Emerald Matrix',
    bg: '#020D06',
    baseInk: '#7CFFA8',
    bloomColor: 'rgba(72, 255, 140, 0.30)',
    moodPalette: {
      neutral: '#7CFFA8',
      dreamy: '#66E896',
      romantic: '#9CFFBE',
      sad: '#58C48B',
      intense: '#C6FFDA',
      upbeat: '#9BFF80',
    },
  },
  rosenoir: {
    id: 'rosenoir',
    label: 'Rose Noir',
    bg: '#0D070C',
    baseInk: '#F2C6D8',
    bloomColor: 'rgba(242, 175, 210, 0.28)',
    moodPalette: {
      neutral: '#F2C6D8',
      dreamy: '#E4B8CE',
      romantic: '#FFB8D6',
      sad: '#C9B2CC',
      intense: '#FFE0EC',
      upbeat: '#FFD2B8',
    },
  },
};

export const THEME_ORDER = ['midnight', 'crimson', 'moonlit', 'matrix', 'rosenoir'];

const DEFAULT_CUSTOM_TEXT = 'FOREVER IN YOUR EYES ';
const DEFAULT_LYRIC_FALLBACK = 'LISTEN TO THE EYES ';

const DEFAULT_FONT_SIZE = 11;
const MIN_CELL_SIZE = 7;
const MAX_CELL_SIZE = 15;
const FONT_FAMILY = "'Consolas', 'Menlo', 'DejaVu Sans Mono', 'Courier New', monospace";
const UI_SANS_FAMILY = "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif";

const PARTICLE_COUNT = 56;
const PARTICLE_CHARS = ['.', '·', '*', '|', ':', '+'];
const INTRO_STYLES = new Set(['scatter', 'iris', 'rain', 'scanline']);

const RESIZE_DEBOUNCE_MS = 60;
const ATLAS_REBUILD_THROTTLE_MS = 60;
const BOUNDS_SMOOTH_ALPHA = 0.1;
const HYSTERESIS_DEADBAND = 0.015;

function parseHexRgb(hex) {
  const clean = hex.charAt(0) === '#' ? hex.slice(1) : hex;
  if (clean.length === 3) {
    return [
      parseInt(clean[0] + clean[0], 16) || 0,
      parseInt(clean[1] + clean[1], 16) || 0,
      parseInt(clean[2] + clean[2], 16) || 0,
    ];
  }
  const num = parseInt(clean, 16);
  if (Number.isNaN(num)) return [240, 220, 205];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

export class AsciiEngine {
  constructor(canvas) {
    if (!canvas) {
      throw new Error('AsciiEngine requires a valid <canvas> element.');
    }

    this.displayCanvas = canvas;
    this.displayCtx = canvas.getContext('2d', { alpha: false });

    // Off-screen 960x540 source canvas where external rigs render frames
    this.sourceCanvas = document.createElement('canvas');
    this.sourceCanvas.width = SOURCE_WIDTH;
    this.sourceCanvas.height = SOURCE_HEIGHT;
    this.sourceCtx = this.sourceCanvas.getContext('2d');

    // Tiny downsampling buffer sized to (cols, rows)
    this.samplingCanvas = document.createElement('canvas');
    this.samplingCtx = this.samplingCanvas.getContext('2d', { willReadFrequently: true });

    // Pre-rendered HiDPI glyph sprite atlas + shaded lyric/custom text atlas
    this.atlasCanvas = document.createElement('canvas');
    this.atlasCtx = this.atlasCanvas.getContext('2d');

    this.textAtlasCanvas = document.createElement('canvas');
    this.textAtlasCtx = this.textAtlasCanvas.getContext('2d');
    this._textCharIndices = new Uint8Array(MAX_TEXT_SEQ_LEN);
    this._textLen = 0;
    this._uniqueChars = [];
    this._activeTextResolved = '';
    this._lyricText = '';
    this._songTitleFallback = '';
    this._customText = DEFAULT_CUSTOM_TEXT;

    // Optional Post-FX canvases & cached scanline pattern (zero per-frame allocations)
    this.bloomCanvas = document.createElement('canvas');
    this.bloomCtx = this.bloomCanvas.getContext('2d');
    this.vignetteCanvas = document.createElement('canvas');
    this.vignetteCtx = this.vignetteCanvas.getContext('2d');
    this._scanlinePattern = this._createScanlinePattern();

    // Reel mode vertical edge feather canvases (zero per-frame allocations)
    this._reelSampleFeatherCanvas = document.createElement('canvas');
    this._reelSampleFeatherCtx = this._reelSampleFeatherCanvas.getContext('2d');
    this._reelPhotoFeatherCanvas = document.createElement('canvas');
    this._reelPhotoFeatherCtx = this._reelPhotoFeatherCanvas.getContext('2d');

    // Aspect & typography parameters
    this.aspectMode = 'fullscreen'; // 'fullscreen' | 'reel'
    this.fontSize = DEFAULT_FONT_SIZE;

    // Measure monospace character cell dimensions
    const { cellW, cellH } = this._measureCell();
    this.cellW = cellW;
    this.cellH = cellH;
    this.charAspect = cellW / cellH;

    // Visual & effect parameters
    this.themeId = 'midnight';
    this.theme = COLOR_THEMES.midnight;
    this.bgColor = this.theme.bg;
    this.inkColor = this.theme.baseInk;
    this.glyphMode = 'classic'; // 'classic' | 'braille' | 'minimal' | 'binary' | 'lyric' | 'custom'
    this.bloomEnabled = false;
    this.scanlinesEnabled = false;

    // Burn-in lyrics & song credit on canvas (zero per-frame wrapping allocations)
    this._burnInEnabled = false;
    this._burnInLyric = '';
    this._burnInSongTitle = '';
    this._burnInSongArtist = '';
    this._burnInCreditText = '';
    this._burnInAlpha = 0;
    this._burnInLyricAlpha = 1;
    this._wrappedLyricLines = ['', ''];
    this._wrappedLyricCount = 0;
    this._burnInLyricFont = `500 17px ${UI_SANS_FAMILY}`;
    this._burnInCreditFont = `500 12px ${UI_SANS_FAMILY}`;
    this._burnInLyricLineH = 22;
    this._burnInCreditOffset = 22;

    // Ambient margin particles (fixed 56-particle typed-array pool + sprite atlas)
    this._ambientParticlesEnabled = false;
    this._emotionMood = 'neutral';
    this._pX = new Float32Array(PARTICLE_COUNT);
    this._pY = new Float32Array(PARTICLE_COUNT);
    this._pVx = new Float32Array(PARTICLE_COUNT);
    this._pVy = new Float32Array(PARTICLE_COUNT);
    this._pPhase = new Float32Array(PARTICLE_COUNT);
    this._pAlpha = new Float32Array(PARTICLE_COUNT);
    this._pGlyphIdx = new Uint8Array(PARTICLE_COUNT);
    this._initParticles();

    this._particleAtlasCanvas = document.createElement('canvas');
    this._particleAtlasCtx = this._particleAtlasCanvas.getContext('2d');
    this._particleCellW = 14;
    this._particleCellH = 16;
    this._particleAtlasInk = '';

    this._photoMix = 0;
    this._manualDissolveTarget = 0;
    this._autoChorusDissolve = false;
    this._chorusHoldTimer = 0;
    this._chorusCooldownTimer = 0;

    this._atlasInkColor = '';
    this._atlasMode = '';
    this._textAtlasInkColor = '';
    this._atlasRgb = parseHexRgb(this.inkColor);
    this._lastAtlasRebuild = 0;

    this.revealProgress = 1.0;
    this.contrastBoost = 0.0;

    // Smoothed global contrast bounds
    this._smoothLow = 0;
    this._smoothHigh = 255;
    this._boundsInitialized = false;

    // Grid & buffer state (allocated on resize, reused every frame)
    this.viewportWidth = 0;
    this.viewportHeight = 0;
    this.dpr = 1;
    this.cols = 0;
    this.rows = 0;
    this.atlasCellW = 0;
    this.atlasCellH = 0;

    this.lumaBuffer = new Uint8Array(0);
    this.histogram = new Uint32Array(256);
    this.revealMatrix = new Float32Array(0);
    this._revealThreshold = this.revealMatrix;
    this._wasRevealed = new Uint8Array(0);
    this._colSeedOffsets = new Float32Array(0);
    this.prevRampIdx = new Uint8Array(0);
    this.prevNormLuma = new Float32Array(0);

    // 5-second draw-in intro state (zero per-frame allocations)
    this._introActive = false;
    this._introElapsed = 0;
    this._introDuration = 5.0;
    this._introStyle = 'scatter'; // 'scatter' | 'iris' | 'rain' | 'scanline'
    this._leftEyeNorm = { x: 0.36, y: 0.5 };
    this._rightEyeNorm = { x: 0.64, y: 0.5 };

    // Pre-computed cover crop / 9:16 portrait band coordinates
    this._cropSx = 0;
    this._cropSy = 0;
    this._cropSw = SOURCE_WIDTH;
    this._cropSh = SOURCE_HEIGHT;
    this._reelBandY = 0;
    this._reelBandH = 0;
    this._reelSampleY = 0;
    this._reelSampleH = 0;
    this._reelRowStart = 0;
    this._reelRowEnd = 0;
    this._forceAtlasRebuild = false;

    this._resizeTimer = null;
    this._onResize = () => {
      if (this._resizeTimer !== null) {
        clearTimeout(this._resizeTimer);
      }
      this._resizeTimer = setTimeout(() => {
        this._resizeTimer = null;
        this._resize();
      }, RESIZE_DEBOUNCE_MS);
    };

    this._dprMediaQuery = null;
    this._onDprChange = () => {
      this._watchDpr();
      this._resize();
    };

    window.addEventListener('resize', this._onResize);
    this._watchDpr();
    this._resize();
    this._syncTextBuffer();
  }

  _createScanlinePattern() {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 4;
    const ctx = c.getContext('2d');
    ctx.clearRect(0, 0, 2, 4);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
    ctx.fillRect(0, 2, 2, 2);
    return this.displayCtx.createPattern(c, 'repeat');
  }

  _watchDpr() {
    if (this._dprMediaQuery) {
      if (this._dprMediaQuery.removeEventListener) {
        this._dprMediaQuery.removeEventListener('change', this._onDprChange);
      } else if (this._dprMediaQuery.removeListener) {
        this._dprMediaQuery.removeListener(this._onDprChange);
      }
      this._dprMediaQuery = null;
    }
    if (typeof window.matchMedia === 'function') {
      const dpr = window.devicePixelRatio || 1;
      const mq = window.matchMedia(`(resolution: ${dpr}dppx)`);
      this._dprMediaQuery = mq;
      if (mq.addEventListener) {
        mq.addEventListener('change', this._onDprChange);
      } else if (mq.addListener) {
        mq.addListener(this._onDprChange);
      }
    }
  }

  _initParticles() {
    for (let i = 0; i < PARTICLE_COUNT; i++) {
      // Distribute across frame; eye sanctuary check filters rendering cleanly
      this._pX[i] = Math.random();
      this._pY[i] = Math.random();
      this._pVx[i] = (Math.random() - 0.5) * 0.016;
      this._pVy[i] = 0.04 + Math.random() * 0.06;
      this._pPhase[i] = Math.random() * Math.PI * 2;
      this._pAlpha[i] = 0.15 + Math.random() * 0.25;
      this._pGlyphIdx[i] = i % 3;
    }
  }

  _measureCell() {
    const scratch = document.createElement('canvas');
    const ctx = scratch.getContext('2d');
    ctx.font = `${this.fontSize}px ${FONT_FAMILY}`;
    const metrics = ctx.measureText('@');
    const cellW = Math.max(1, Math.ceil(metrics.width));
    const cellH = Math.max(1, Math.ceil(this.fontSize * 1.15));
    return { cellW, cellH };
  }

  _rebuildReelFeathers() {
    if (this.aspectMode !== 'reel' || this._reelBandH <= 0) return;

    const h = Math.max(8, this._reelBandH);
    if (this._reelPhotoFeatherCanvas.height !== h) {
      this._reelPhotoFeatherCanvas.width = 4;
      this._reelPhotoFeatherCanvas.height = h;
    }
    const pCtx = this._reelPhotoFeatherCtx;
    pCtx.clearRect(0, 0, 4, h);
    const pGrad = pCtx.createLinearGradient(0, 0, 0, h);
    pGrad.addColorStop(0.0, this.bgColor);
    pGrad.addColorStop(0.18, 'rgba(0, 0, 0, 0)');
    pGrad.addColorStop(0.82, 'rgba(0, 0, 0, 0)');
    pGrad.addColorStop(1.0, this.bgColor);
    pCtx.fillStyle = pGrad;
    pCtx.fillRect(0, 0, 4, h);

    const sh = Math.max(8, Math.ceil(this._reelSampleH));
    if (this._reelSampleFeatherCanvas.height !== sh) {
      this._reelSampleFeatherCanvas.width = 4;
      this._reelSampleFeatherCanvas.height = sh;
    }
    const sCtx = this._reelSampleFeatherCtx;
    sCtx.clearRect(0, 0, 4, sh);
    const sGrad = sCtx.createLinearGradient(0, 0, 0, sh);
    sGrad.addColorStop(0.0, 'rgba(0, 0, 0, 1)');
    sGrad.addColorStop(0.18, 'rgba(0, 0, 0, 0)');
    sGrad.addColorStop(0.82, 'rgba(0, 0, 0, 0)');
    sGrad.addColorStop(1.0, 'rgba(0, 0, 0, 1)');
    sCtx.fillStyle = sGrad;
    sCtx.fillRect(0, 0, 4, sh);
  }

  _resize() {
    const winW = window.innerWidth || document.documentElement.clientWidth || 1;
    const winH = window.innerHeight || document.documentElement.clientHeight || 1;
    const rawDpr = Math.min(window.devicePixelRatio || 1, 2);

    let vw;
    let vh;
    let backingW;
    let backingH;
    let effectiveDpr;

    if (this.aspectMode === 'reel') {
      let cssH = Math.max(160, winH - 24);
      let cssW = Math.floor((cssH * 9) / 16);
      const maxCssW = Math.max(90, winW - 24);
      if (cssW > maxCssW) {
        cssW = maxCssW;
        cssH = Math.floor((cssW * 16) / 9);
      }
      vw = Math.max(2, cssW);
      vh = Math.max(2, cssH);
      this.displayCanvas.style.width = `${vw}px`;
      this.displayCanvas.style.height = `${vh}px`;

      // Crisp 9:16 backing resolution (720x1280 min up to 1080x1920) snapped to even ints for H.264
      backingW = Math.min(1080, Math.max(720, Math.round(vw * rawDpr))) & ~1;
      backingH = Math.min(1920, Math.max(1280, Math.round((backingW * 16) / 9))) & ~1;
      effectiveDpr = backingW / vw;
    } else {
      vw = winW;
      vh = winH;
      this.displayCanvas.style.width = '';
      this.displayCanvas.style.height = '';

      backingW = Math.max(2, Math.round(vw * rawDpr) & ~1);
      backingH = Math.max(2, Math.round(vh * rawDpr) & ~1);
      effectiveDpr = backingW / vw;
    }

    this.viewportWidth = vw;
    this.viewportHeight = vh;

    const dprChanged = Math.abs(effectiveDpr - this.dpr) > 0.01;
    this.dpr = effectiveDpr;

    this.displayCanvas.width = backingW;
    this.displayCanvas.height = backingH;
    this.displayCtx.setTransform(backingW / vw, 0, 0, backingH / vh, 0, 0);

    const cols = Math.max(1, Math.ceil(vw / this.cellW));
    const rows = Math.max(1, Math.ceil(vh / this.cellH));

    const gridChanged = cols !== this.cols || rows !== this.rows;
    if (gridChanged) {
      this.cols = cols;
      this.rows = rows;

      this.samplingCanvas.width = cols;
      this.samplingCanvas.height = rows;
      this.samplingCtx.imageSmoothingEnabled = true;
      this.samplingCtx.imageSmoothingQuality = 'medium';

      const total = cols * rows;
      this.lumaBuffer = new Uint8Array(total);
      this.revealMatrix = new Float32Array(total);
      this._revealThreshold = this.revealMatrix;
      this._wasRevealed = new Uint8Array(total);
      this._colSeedOffsets = new Float32Array(cols);
      this.prevRampIdx = new Uint8Array(total);
      this.prevNormLuma = new Float32Array(total);
      this.prevNormLuma.fill(-1);
      this._boundsInitialized = false;
      this._updateCoverCrop();
      this.regenerateRevealMatrix();
    } else {
      this.prevRampIdx.fill(0);
      this.prevNormLuma.fill(-1);
      this._boundsInitialized = false;
      this._updateCoverCrop();
    }

    if (dprChanged || this._forceAtlasRebuild || this._atlasInkColor === '') {
      this._forceAtlasRebuild = false;
      this._buildAtlas();
      this._buildTextAtlas();
      this._buildParticleAtlas();
    }

    this._rebuildReelFeathers();

    // Update cached burn-in font metrics & wrapped lines (zero per-frame allocations)
    const lyricPx = this.aspectMode === 'reel' ? Math.max(13, Math.round(vw * 0.037)) : 18;
    const creditPx = this.aspectMode === 'reel' ? Math.max(10, Math.round(vw * 0.025)) : 12;
    this._burnInLyricFont = `500 ${lyricPx}px ${UI_SANS_FAMILY}`;
    this._burnInCreditFont = `500 ${creditPx}px ${UI_SANS_FAMILY}`;
    this._burnInLyricLineH = Math.round(lyricPx * 1.32);
    this._burnInCreditOffset = Math.round(creditPx * 1.65);
    this._wrapBurnInLines();

    // Resize 1/4 bloom buffer and pre-baked vignette overlay ONLY on resize
    const bw = Math.max(1, Math.ceil(vw * 0.25));
    const bh = Math.max(1, Math.ceil(vh * 0.25));
    if (this.bloomCanvas.width !== bw || this.bloomCanvas.height !== bh) {
      this.bloomCanvas.width = bw;
      this.bloomCanvas.height = bh;
    }

    if (this.vignetteCanvas.width !== vw || this.vignetteCanvas.height !== vh) {
      this.vignetteCanvas.width = vw;
      this.vignetteCanvas.height = vh;
      const vCtx = this.vignetteCtx;
      vCtx.clearRect(0, 0, vw, vh);
      const rOuter = Math.hypot(vw, vh) * 0.56;
      const grad = vCtx.createRadialGradient(vw * 0.5, vh * 0.5, rOuter * 0.48, vw * 0.5, vh * 0.5, rOuter);
      grad.addColorStop(0.0, 'rgba(0, 0, 0, 0)');
      grad.addColorStop(1.0, 'rgba(0, 0, 0, 0.42)');
      vCtx.fillStyle = grad;
      vCtx.fillRect(0, 0, vw, vh);
    }
  }

  _updateCoverCrop() {
    if (this.aspectMode === 'reel') {
      // Width-first fit (~1.08x fill) centered at 46% height so both eyes stay 100% inside 9:16 frame
      this._cropSw = SOURCE_WIDTH / 1.08;
      this._cropSx = (SOURCE_WIDTH - this._cropSw) * 0.5;
      this._cropSy = 0;
      this._cropSh = SOURCE_HEIGHT;

      const gridW = this.cols * this.cellW;
      const vh = Math.max(1, this.viewportHeight);
      const bandH = Math.max(1, Math.round(gridW * (this._cropSh / this._cropSw)));
      const bandY = Math.round(vh * 0.46 - bandH * 0.5);
      this._reelBandY = bandY;
      this._reelBandH = bandH;
      this._reelSampleY = (bandY / vh) * this.rows;
      this._reelSampleH = (bandH / vh) * this.rows;
      this._reelRowStart = Math.max(0, Math.floor(this._reelSampleY));
      this._reelRowEnd = Math.min(this.rows, Math.ceil(this._reelSampleY + this._reelSampleH));
      return;
    }

    this._reelBandY = 0;
    this._reelBandH = this.rows * this.cellH;
    this._reelSampleY = 0;
    this._reelSampleH = this.rows;
    this._reelRowStart = 0;
    this._reelRowEnd = this.rows;

    // Visual aspect ratio of the character grid as displayed on screen
    const destVisualAspect = (this.cols * this.cellW) / (this.rows * this.cellH);

    if (SOURCE_ASPECT > destVisualAspect) {
      // Source is wider than viewport: keep full height, crop width symmetrically
      this._cropSh = SOURCE_HEIGHT;
      this._cropSw = SOURCE_HEIGHT * destVisualAspect;
      this._cropSx = (SOURCE_WIDTH - this._cropSw) * 0.5;
      this._cropSy = 0;
    } else {
      // Viewport is wider than source: keep full width, crop height symmetrically
      this._cropSw = SOURCE_WIDTH;
      this._cropSh = SOURCE_WIDTH / destVisualAspect;
      this._cropSx = 0;
      this._cropSy = (SOURCE_HEIGHT - this._cropSh) * 0.5;
    }
  }

  _buildAtlas() {
    const aW = Math.ceil(this.cellW * this.dpr);
    const aH = Math.ceil(this.cellH * this.dpr);
    this.atlasCellW = aW;
    this.atlasCellH = aH;

    const mode = this.glyphMode;
    const ctx = this.atlasCtx;

    if (mode === 'binary') {
      this.atlasCanvas.width = TEXT_TIERS * aW;
      this.atlasCanvas.height = 2 * aH;
      ctx.clearRect(0, 0, this.atlasCanvas.width, this.atlasCanvas.height);
      ctx.fillStyle = this.inkColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const baseFontSize = this.fontSize * this.dpr;
      for (let tier = 0; tier < TEXT_TIERS; tier++) {
        const alpha = 0.14 + (tier / (TEXT_TIERS - 1)) * 0.86;
        ctx.font =
          tier >= 6
            ? `bold ${baseFontSize}px ${FONT_FAMILY}`
            : `${baseFontSize}px ${FONT_FAMILY}`;
        ctx.globalAlpha = alpha;

        for (let bit = 0; bit < 2; bit++) {
          const sx = tier * aW;
          const sy = bit * aH;
          ctx.save();
          ctx.beginPath();
          ctx.rect(sx, sy, aW, aH);
          ctx.clip();
          ctx.fillText(bit === 0 ? '0' : '1', sx + aW * 0.5, sy + aH * 0.5);
          ctx.restore();
        }
      }
      ctx.globalAlpha = 1;
    } else {
      const ramp =
        mode === 'braille' ? BRAILLE_RAMP : mode === 'minimal' ? MINIMAL_RAMP : CLASSIC_RAMP;
      const rampLen = ramp.length;

      this.atlasCanvas.width = rampLen * aW;
      this.atlasCanvas.height = aH;
      ctx.clearRect(0, 0, this.atlasCanvas.width, this.atlasCanvas.height);
      ctx.font = `${this.fontSize * this.dpr}px ${FONT_FAMILY}`;
      ctx.fillStyle = this.inkColor;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';

      const centerY = aH * 0.5;
      for (let i = 1; i < rampLen; i++) {
        const slotX = i * aW;
        ctx.save();
        ctx.beginPath();
        ctx.rect(slotX, 0, aW, aH);
        ctx.clip();
        ctx.fillText(ramp[i], slotX + aW * 0.5, centerY);
        ctx.restore();
      }
    }

    this._atlasInkColor = this.inkColor;
    this._atlasMode = mode;
    this._atlasRgb = parseHexRgb(this.inkColor);
    this._lastAtlasRebuild = performance.now();
  }

  _normalizeTextSequence(raw, fallback) {
    const cleaned = (typeof raw === 'string' ? raw : '')
      .replace(/\s+/g, ' ')
      .trim()
      .toUpperCase();
    if (!cleaned) return fallback;
    return cleaned.endsWith(' ') ? cleaned : `${cleaned} `;
  }

  _syncTextBuffer() {
    let resolved = DEFAULT_CUSTOM_TEXT;
    if (this.glyphMode === 'lyric') {
      const raw = this._lyricText || this._songTitleFallback || DEFAULT_LYRIC_FALLBACK;
      resolved = this._normalizeTextSequence(raw, DEFAULT_LYRIC_FALLBACK);
    } else {
      resolved = this._normalizeTextSequence(this._customText, DEFAULT_CUSTOM_TEXT);
    }

    if (resolved === this._activeTextResolved && this._textLen > 0) {
      return;
    }
    this._activeTextResolved = resolved;

    const unique = [];
    const charMap = new Map();
    const limit = Math.min(resolved.length, MAX_TEXT_SEQ_LEN);
    let seqLen = 0;

    for (let i = 0; i < limit; i++) {
      const ch = resolved.charAt(i);
      let idx = charMap.get(ch);
      if (idx === undefined) {
        if (unique.length >= MAX_TEXT_UNIQUE_CHARS) {
          idx = 0;
        } else {
          idx = unique.length;
          unique.push(ch);
          charMap.set(ch, idx);
        }
      }
      this._textCharIndices[seqLen++] = idx;
    }

    if (seqLen === 0) {
      unique.push(' ');
      this._textCharIndices[0] = 0;
      seqLen = 1;
    }

    this._uniqueChars = unique;
    this._textLen = seqLen;
    this._buildTextAtlas();
  }

  _buildTextAtlas() {
    const chars = this._uniqueChars;
    if (!chars || chars.length === 0) return;

    const aW = Math.ceil(this.cellW * this.dpr);
    const aH = Math.ceil(this.cellH * this.dpr);
    this.atlasCellW = aW;
    this.atlasCellH = aH;

    this.textAtlasCanvas.width = chars.length * aW;
    this.textAtlasCanvas.height = TEXT_TIERS * aH;

    const ctx = this.textAtlasCtx;
    ctx.clearRect(0, 0, this.textAtlasCanvas.width, this.textAtlasCanvas.height);
    ctx.fillStyle = this.inkColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const baseFontSize = this.fontSize * this.dpr;
    for (let tier = 0; tier < TEXT_TIERS; tier++) {
      const alpha = 0.14 + (tier / (TEXT_TIERS - 1)) * 0.86;
      ctx.font =
        tier >= 6
          ? `bold ${baseFontSize}px ${FONT_FAMILY}`
          : `${baseFontSize}px ${FONT_FAMILY}`;
      ctx.globalAlpha = alpha;
      const sy = tier * aH;
      const cy = sy + aH * 0.5;

      for (let c = 0; c < chars.length; c++) {
        const ch = chars[c];
        if (ch === ' ') continue;
        const sx = c * aW;
        ctx.save();
        ctx.beginPath();
        ctx.rect(sx, sy, aW, aH);
        ctx.clip();
        ctx.fillText(ch, sx + aW * 0.5, cy);
        ctx.restore();
      }
    }
    ctx.globalAlpha = 1;
    this._textAtlasInkColor = this.inkColor;
  }

  _buildParticleAtlas() {
    const pFontPx = Math.max(10, Math.round(this.fontSize * 1.05));
    const pw = Math.max(10, Math.ceil(pFontPx * 0.95));
    const ph = Math.max(12, Math.ceil(pFontPx * 1.25));
    this._particleCellW = pw;
    this._particleCellH = ph;

    const aW = Math.ceil(pw * this.dpr);
    const aH = Math.ceil(ph * this.dpr);
    this._particleAtlasCanvas.width = PARTICLE_CHARS.length * aW;
    this._particleAtlasCanvas.height = aH;

    const ctx = this._particleAtlasCtx;
    ctx.clearRect(0, 0, this._particleAtlasCanvas.width, this._particleAtlasCanvas.height);
    ctx.font = `${pFontPx * this.dpr}px ${FONT_FAMILY}`;
    ctx.fillStyle = this.theme.baseInk;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';

    const cy = aH * 0.5;
    for (let i = 0; i < PARTICLE_CHARS.length; i++) {
      ctx.fillText(PARTICLE_CHARS[i], i * aW + aW * 0.5, cy);
    }
    this._particleAtlasInk = this.theme.baseInk;
  }

  getSourceCanvas() {
    return this.sourceCanvas;
  }

  getSourceContext() {
    return this.sourceCtx;
  }

  setRevealProgress(value) {
    this.revealProgress = value < 0 ? 0 : value > 1 ? 1 : value;
  }

  regenerateRevealMatrix() {
    const threshold = this._revealThreshold;
    const wasRevealed = this._wasRevealed;
    const cols = this.cols;
    const rows = this.rows;
    if (cols === 0 || rows === 0) return;

    const invCols = 1 / cols;
    const invRows = 1 / rows;
    const style = this._introStyle;

    if (style === 'rain') {
      const colOffsets = this._colSeedOffsets;
      for (let col = 0; col < cols; col++) {
        colOffsets[col] = Math.random();
      }
      let idx = 0;
      for (let row = 0; row < rows; row++) {
        const rowFrac = (row + 0.5) * invRows;
        for (let col = 0; col < cols; col++, idx++) {
          const t = colOffsets[col] * 0.45 + rowFrac * 0.55;
          threshold[idx] = t < 0 ? 0 : t > 0.995 ? 0.995 : t;
          wasRevealed[idx] = 0;
        }
      }
      return;
    }

    if (style === 'scanline') {
      let idx = 0;
      for (let row = 0; row < rows; row++) {
        const rowFrac = (row + 0.5) * invRows;
        for (let col = 0; col < cols; col++, idx++) {
          const t = rowFrac * 0.92 + Math.random() * 0.04;
          threshold[idx] = t < 0 ? 0 : t > 0.995 ? 0.995 : t;
          wasRevealed[idx] = 0;
        }
      }
      return;
    }

    if (style === 'iris') {
      // Map normalized eye centers from source (960x540) into current screen coordinates
      const vh = Math.max(1, this.viewportHeight);
      const cropSw = Math.max(1, this._cropSw);
      const cropSh = Math.max(1, this._cropSh);
      const bandTopNorm = this._reelBandY / vh;
      const bandHeightNorm = (this._reelBandH > 0 ? this._reelBandH : vh) / vh;

      const lx = (this._leftEyeNorm.x * SOURCE_WIDTH - this._cropSx) / cropSw;
      const ly = bandTopNorm + ((this._leftEyeNorm.y * SOURCE_HEIGHT - this._cropSy) / cropSh) * bandHeightNorm;
      const rx = (this._rightEyeNorm.x * SOURCE_WIDTH - this._cropSx) / cropSw;
      const ry = bandTopNorm + ((this._rightEyeNorm.y * SOURCE_HEIGHT - this._cropSy) / cropSh) * bandHeightNorm;

      const aspectY = vh / Math.max(1, this.viewportWidth);
      const maxEyeDist = Math.max(0.35, Math.hypot(0.55, 0.55 * aspectY));

      let idx = 0;
      for (let row = 0; row < rows; row++) {
        const ny = (row + 0.5) * invRows;
        const dyL = (ny - ly) * aspectY;
        const dyR = (ny - ry) * aspectY;
        for (let col = 0; col < cols; col++, idx++) {
          const nx = (col + 0.5) * invCols;
          const dL = Math.hypot(nx - lx, dyL);
          const dR = Math.hypot(nx - rx, dyR);
          const minD = Math.min(dL, dR) / maxEyeDist;
          const noise = (Math.random() - 0.5) * 0.16;
          const t = minD * 0.88 + 0.03 + noise;
          threshold[idx] = t < 0 ? 0 : t > 0.995 ? 0.995 : t;
          wasRevealed[idx] = 0;
        }
      }
      return;
    }

    // Default 'scatter': organic random scatter + focal radial flow
    let idx = 0;
    const centerY = this.aspectMode === 'reel' ? 0.46 : 0.52;
    for (let row = 0; row < rows; row++) {
      const ny = (row + 0.5) * invRows;
      const dy = ny - centerY;
      for (let col = 0; col < cols; col++, idx++) {
        const nx = (col + 0.5) * invCols;
        const dx = nx - 0.5;
        const dist = Math.min(1, Math.hypot(dx, dy) / 0.72);
        const t = Math.random() * 0.72 + dist * 0.28;
        threshold[idx] = t < 0 ? 0 : t > 0.995 ? 0.995 : t;
        wasRevealed[idx] = 0;
      }
    }
  }

  setIntroStyle(style) {
    if (!INTRO_STYLES.has(style)) return;
    this._introStyle = style;
  }

  getIntroStyle() {
    return this._introStyle;
  }

  setEyeCenters(leftEye, rightEye) {
    if (leftEye && typeof leftEye.x === 'number' && typeof leftEye.y === 'number') {
      this._leftEyeNorm.x = leftEye.x;
      this._leftEyeNorm.y = leftEye.y;
    }
    if (rightEye && typeof rightEye.x === 'number' && typeof rightEye.y === 'number') {
      this._rightEyeNorm.x = rightEye.x;
      this._rightEyeNorm.y = rightEye.y;
    }
    if (this._introStyle === 'iris' && this._introActive) {
      this.regenerateRevealMatrix();
    }
  }

  setCellSize(px) {
    const clamped = Math.max(MIN_CELL_SIZE, Math.min(MAX_CELL_SIZE, Math.round(px)));
    if (!Number.isFinite(clamped) || clamped === this.fontSize) return;
    this.fontSize = clamped;
    const { cellW, cellH } = this._measureCell();
    this.cellW = cellW;
    this.cellH = cellH;
    this.charAspect = cellW / cellH;
    this._forceAtlasRebuild = true;
    this._resize();
  }

  getCellSize() {
    return this.fontSize;
  }

  setAspectMode(mode) {
    const next = mode === 'reel' ? 'reel' : 'fullscreen';
    if (next === this.aspectMode) return;
    this.aspectMode = next;
    this._forceAtlasRebuild = true;
    this._resize();
  }

  getAspectMode() {
    return this.aspectMode;
  }

  setAmbientParticles(enabled) {
    this._ambientParticlesEnabled = Boolean(enabled);
  }

  isAmbientParticlesEnabled() {
    return this._ambientParticlesEnabled;
  }

  setEmotionMood(mood) {
    if (typeof mood === 'string' && mood) {
      this._emotionMood = mood;
    }
  }

  setCanvasBurnIn({ enabled, lyricLine, songTitle, songArtist } = {}) {
    if (typeof enabled === 'boolean') {
      this._burnInEnabled = enabled;
    }
    const nextLyric = typeof lyricLine === 'string' ? lyricLine.trim() : '';
    const nextTitle = typeof songTitle === 'string' ? songTitle.trim() : '';
    const nextArtist = typeof songArtist === 'string' ? songArtist.trim() : '';

    if (nextLyric !== this._burnInLyric) {
      this._burnInLyric = nextLyric;
      this._burnInLyricAlpha = 0.08;
      this._wrapBurnInLines();
    }

    if (nextTitle !== this._burnInSongTitle || nextArtist !== this._burnInSongArtist) {
      this._burnInSongTitle = nextTitle;
      this._burnInSongArtist = nextArtist;
      this._burnInCreditText = nextTitle
        ? nextArtist
          ? `♪ ${nextTitle} — ${nextArtist}`
          : `♪ ${nextTitle}`
        : '';
    }
  }

  _wrapBurnInLines() {
    const text = this._burnInLyric;
    if (!text) {
      this._wrappedLyricLines[0] = '';
      this._wrappedLyricLines[1] = '';
      this._wrappedLyricCount = 0;
      return;
    }

    const ctx = this.displayCtx;
    const maxW = Math.max(120, (this.viewportWidth || 360) * 0.84);
    ctx.save();
    ctx.font = this._burnInLyricFont;
    if (ctx.measureText(text).width <= maxW) {
      this._wrappedLyricLines[0] = text;
      this._wrappedLyricLines[1] = '';
      this._wrappedLyricCount = 1;
      ctx.restore();
      return;
    }

    // Balanced two-line split at space nearest midpoint
    const words = text.split(/\s+/);
    let line1 = '';
    let splitIdx = 0;
    for (let i = 0; i < words.length; i++) {
      const candidate = line1 ? `${line1} ${words[i]}` : words[i];
      if (ctx.measureText(candidate).width <= maxW || !line1) {
        line1 = candidate;
        splitIdx = i + 1;
      } else {
        break;
      }
    }
    const line2 = words.slice(splitIdx).join(' ');
    this._wrappedLyricLines[0] = line1;
    this._wrappedLyricLines[1] = line2;
    this._wrappedLyricCount = line2 ? 2 : 1;
    ctx.restore();
  }

  startIntro(durationSec = 5.0) {
    this._introDuration = durationSec > 0.25 ? durationSec : 5.0;
    this._introElapsed = 0;
    this._introActive = true;
    this.revealProgress = 1.0;
    this.regenerateRevealMatrix();
  }

  skipIntro() {
    this._introActive = false;
    this._introElapsed = this._introDuration + 0.2;
    this._wasRevealed.fill(1);
  }

  isIntroActive() {
    return this._introActive;
  }

  resizeNow() {
    if (this._resizeTimer !== null) {
      clearTimeout(this._resizeTimer);
      this._resizeTimer = null;
    }
    this._resize();
  }

  setGlyphMode(mode) {
    const valid =
      mode === 'classic' ||
      mode === 'braille' ||
      mode === 'minimal' ||
      mode === 'binary' ||
      mode === 'lyric' ||
      mode === 'custom';
    if (!valid || mode === this.glyphMode) return;
    this.glyphMode = mode;
    this.prevRampIdx.fill(0);
    this.prevNormLuma.fill(-1);
    if (mode === 'lyric' || mode === 'custom') {
      this._syncTextBuffer();
    } else {
      this._buildAtlas();
    }
  }

  getGlyphMode() {
    return this.glyphMode;
  }

  setCustomText(str) {
    this._customText = typeof str === 'string' && str.trim() ? str : DEFAULT_CUSTOM_TEXT;
    if (this.glyphMode === 'custom') {
      this._syncTextBuffer();
    }
  }

  getCustomText() {
    return this._customText;
  }

  setLyricSource(lyricLine, songTitle = '') {
    const nextLyric = typeof lyricLine === 'string' ? lyricLine : '';
    const nextTitle = typeof songTitle === 'string' ? songTitle : '';
    if (nextLyric === this._lyricText && nextTitle === this._songTitleFallback) return;
    this._lyricText = nextLyric;
    this._songTitleFallback = nextTitle;
    if (this.glyphMode === 'lyric') {
      this._syncTextBuffer();
    }
  }

  setTheme(themeId) {
    const theme = COLOR_THEMES[themeId] || COLOR_THEMES.midnight;
    this.themeId = theme.id;
    this.theme = theme;
    this.bgColor = theme.bg;
    this.inkColor = theme.baseInk;
    this._atlasInkColor = '';
    this._textAtlasInkColor = '';
    this._buildAtlas();
    this._buildTextAtlas();
    this._buildParticleAtlas();
    this._rebuildReelFeathers();
    return theme;
  }

  getTheme() {
    return this.theme;
  }

  setPostFX(opts) {
    if (!opts) return;
    if (typeof opts.bloom === 'boolean') this.bloomEnabled = opts.bloom;
    if (typeof opts.scanlines === 'boolean') this.scanlinesEnabled = opts.scanlines;
  }

  setPhotoDissolveTarget(amount) {
    this._manualDissolveTarget = amount < 0 ? 0 : amount > 1 ? 1 : amount;
  }

  getPhotoDissolveTarget() {
    return this._manualDissolveTarget;
  }

  setAutoChorusDissolve(enabled) {
    this._autoChorusDissolve = Boolean(enabled);
    if (!this._autoChorusDissolve) {
      this._chorusHoldTimer = 0;
    }
  }

  updateChorusDissolve(rhythmSwell, vocalSwell, isMusicPlaying, dt) {
    const safeDt = dt > 0 ? (dt < 0.1 ? dt : 0.1) : 0;
    if (this._chorusCooldownTimer > 0) this._chorusCooldownTimer -= safeDt;
    if (this._chorusHoldTimer > 0) this._chorusHoldTimer -= safeDt;

    if (
      this._autoChorusDissolve &&
      isMusicPlaying &&
      this._chorusHoldTimer <= 0 &&
      this._chorusCooldownTimer <= 0 &&
      rhythmSwell > 0.82 &&
      vocalSwell > 0.72
    ) {
      this._chorusHoldTimer = 2.2;
      this._chorusCooldownTimer = 10.0;
    }
  }

  setInkColor(hex) {
    if (typeof hex !== 'string') return;
    const normalized = hex.trim().toUpperCase();
    if (!normalized) return;

    const isTextMode = this.glyphMode === 'lyric' || this.glyphMode === 'custom';
    const currentInk = isTextMode ? this._textAtlasInkColor : this._atlasInkColor;
    if (normalized === currentInk) return;

    const now = performance.now();
    const [r, g, b] = parseHexRgb(normalized);
    const [ar, ag, ab] = this._atlasRgb;
    const delta = Math.abs(r - ar) + Math.abs(g - ag) + Math.abs(b - ab);

    // Quantize/throttle smooth audio-driven shifts so atlas rebuilds stay 60 FPS safe
    if (now - this._lastAtlasRebuild < ATLAS_REBUILD_THROTTLE_MS && delta < 5) {
      return;
    }

    this.inkColor = normalized;
    if (isTextMode) {
      this._buildTextAtlas();
      this._atlasRgb = parseHexRgb(normalized);
      this._lastAtlasRebuild = now;
    } else {
      this._buildAtlas();
    }
  }

  setContrastBoost(amount) {
    this.contrastBoost = amount < 0 ? 0 : amount > 1 ? 1 : amount;
  }

  render(dt = 1 / 60) {
    const cols = this.cols;
    const rows = this.rows;
    if (cols === 0 || rows === 0) return;

    const safeDt = dt > 0 ? (dt < 0.1 ? dt : 0.1) : 0;
    const dCtx = this.displayCtx;
    const sCtx = this.samplingCtx;
    const vw = this.viewportWidth;
    const vh = this.viewportHeight;

    // 1. Clear display canvas with active theme background
    dCtx.fillStyle = this.bgColor;
    dCtx.fillRect(0, 0, vw, vh);

    // Update smooth Photo-to-ASCII dissolve envelope
    const autoTarget = this._chorusHoldTimer > 0 ? 0.78 : 0;
    const effectiveDissolve =
      this._manualDissolveTarget > autoTarget ? this._manualDissolveTarget : autoTarget;
    this._photoMix += (effectiveDissolve - this._photoMix) * (1 - Math.exp(-3.2 * safeDt));
    if (effectiveDissolve === 0 && this._photoMix < 0.002) {
      this._photoMix = 0;
    }

    const cW = this.cellW;
    const cH = this.cellH;
    const isReel = this.aspectMode === 'reel';
    const gridW = cols * cW;
    const gridH = rows * cH;

    // Draw aligned real EyeRig source layer underneath when photo dissolve is active
    if (this._photoMix > 0.005) {
      dCtx.globalAlpha = this._photoMix;
      if (isReel) {
        dCtx.drawImage(
          this.sourceCanvas,
          this._cropSx,
          this._cropSy,
          this._cropSw,
          this._cropSh,
          0,
          this._reelBandY,
          gridW,
          this._reelBandH
        );
        dCtx.drawImage(this._reelPhotoFeatherCanvas, 0, this._reelBandY, gridW, this._reelBandH);
      } else {
        dCtx.drawImage(
          this.sourceCanvas,
          this._cropSx,
          this._cropSy,
          this._cropSw,
          this._cropSh,
          0,
          0,
          gridW,
          gridH
        );
      }
      dCtx.globalAlpha = 1;
    }

    // 2. Center-crop / 9:16 width-first downsample sourceCanvas into (cols, rows)
    if (isReel) {
      sCtx.fillStyle = '#000000';
      sCtx.fillRect(0, 0, cols, rows);
      sCtx.drawImage(
        this.sourceCanvas,
        this._cropSx,
        this._cropSy,
        this._cropSw,
        this._cropSh,
        0,
        this._reelSampleY,
        cols,
        this._reelSampleH
      );
      sCtx.drawImage(this._reelSampleFeatherCanvas, 0, this._reelSampleY, cols, this._reelSampleH);
    } else {
      sCtx.drawImage(
        this.sourceCanvas,
        this._cropSx,
        this._cropSy,
        this._cropSw,
        this._cropSh,
        0,
        0,
        cols,
        rows
      );
    }
    const data = sCtx.getImageData(0, 0, cols, rows).data;

    // 3. Compute Rec. 709 luminance and populate histogram
    const lumaBuf = this.lumaBuffer;
    const hist = this.histogram;
    hist.fill(0);

    const total = cols * rows;
    if (isReel) {
      const rStart = this._reelRowStart;
      const rEnd = this._reelRowEnd;
      const bandStartIdx = rStart * cols;
      const bandEndIdx = rEnd * cols;
      for (let i = 0, p = 0; i < total; i++, p += 4) {
        const luma = (0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2] + 0.5) | 0;
        lumaBuf[i] = luma;
        if (i >= bandStartIdx && i < bandEndIdx) {
          hist[luma]++;
        }
      }
    } else {
      for (let i = 0, p = 0; i < total; i++, p += 4) {
        const luma = (0.2126 * data[p] + 0.7152 * data[p + 1] + 0.0722 * data[p + 2] + 0.5) | 0;
        lumaBuf[i] = luma;
        hist[luma]++;
      }
    }

    // 4. Find 2nd percentile (pLow) and 98th percentile (pHigh)
    const histTotal = isReel ? Math.max(1, (this._reelRowEnd - this._reelRowStart) * cols) : total;
    const lowTarget = histTotal * 0.02;
    const highTarget = histTotal * 0.98;
    let count = 0;
    let pLow = 0;
    let pHigh = 255;
    let foundLow = false;

    for (let i = 0; i < 256; i++) {
      count += hist[i];
      if (!foundLow && count >= lowTarget) {
        pLow = i;
        foundLow = true;
      }
      if (count >= highTarget) {
        pHigh = i;
        break;
      }
    }

    if (pHigh - pLow < 16) {
      pLow = 0;
      pHigh = 255;
    }

    // Smooth global contrast bounds to prevent whole-frame brightness flicker
    if (!this._boundsInitialized) {
      this._smoothLow = pLow;
      this._smoothHigh = pHigh;
      this._boundsInitialized = true;
    } else {
      this._smoothLow += (pLow - this._smoothLow) * BOUNDS_SMOOTH_ALPHA;
      this._smoothHigh += (pHigh - this._smoothHigh) * BOUNDS_SMOOTH_ALPHA;
    }

    const smoothLow = this._smoothLow;
    const invRange = 1 / Math.max(16, this._smoothHigh - smoothLow);

    // 5. Normalize with per-cell temporal hysteresis and blit glyphs from sprite/text atlas
    const mode = this.glyphMode;
    const isTextMode = mode === 'lyric' || mode === 'custom';
    const isBinary = mode === 'binary';
    const atlas = isTextMode ? this.textAtlasCanvas : this.atlasCanvas;
    const aW = this.atlasCellW;
    const aH = this.atlasCellH;
    const revealThreshold = this._revealThreshold;
    const wasRevealed = this._wasRevealed;
    const revProg = this.revealProgress;
    const cBoost = this.contrastBoost;
    const cFactor = 1 + cBoost * 1.5;
    const prevRamp = this.prevRampIdx;
    const prevNorm = this.prevNormLuma;
    const textIndices = this._textCharIndices;
    const textLen = this._textLen || 1;
    const maxIdx =
      isTextMode || isBinary ? 8 : mode === 'braille' ? 7 : mode === 'minimal' ? 4 : 9;
    const rampScale = maxIdx + 0.999;

    const asciiAlpha = this._photoMix > 0.005 ? 1.0 - this._photoMix * 0.88 : 1.0;
    if (asciiAlpha < 1.0) {
      dCtx.globalAlpha = asciiAlpha;
    }

    const introActive = this._introActive;
    const introStyle = this._introStyle;
    const settleDur = introStyle === 'rain' ? 0.22 : 0.18;
    const isScanlineIntro = introActive && introStyle === 'scanline';
    let introProgress = 1;
    let activeDuration = 1;
    let postRevealElapsed = 0;

    if (introActive) {
      this._introElapsed += safeDt;
      const pause = 0.15;
      activeDuration = Math.max(0.1, this._introDuration - pause);
      const rawElapsed = Math.max(0, this._introElapsed - pause);
      const u = rawElapsed >= activeDuration ? 1 : rawElapsed / activeDuration;
      introProgress = u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2;
      postRevealElapsed = Math.max(0, rawElapsed - activeDuration);
    }

    let idx = 0;
    for (let row = 0; row < rows; row++) {
      const dy = row * cH;
      for (let col = 0; col < cols; col++, idx++) {
        if (introActive) {
          if (introProgress < revealThreshold[idx]) {
            wasRevealed[idx] = 0;
            continue;
          }
        } else if (revealThreshold[idx] > revProg) {
          continue;
        }

        let norm = (lumaBuf[idx] - smoothLow) * invRange;
        if (norm < 0) norm = 0;
        else if (norm > 1) norm = 1;

        if (cBoost > 0) {
          norm = (norm - 0.5) * cFactor + 0.5;
          if (norm < 0) norm = 0;
          else if (norm > 1) norm = 1;
        }

        if (mode === 'braille') {
          norm = Math.pow(norm, 0.88);
        }

        let rampIdx;
        if (introActive && wasRevealed[idx] === 0) {
          // Bypass temporal hysteresis on first reveal frame so glyph materializes immediately
          prevNorm[idx] = norm;
          if (isTextMode || isBinary) {
            rampIdx = norm < 0.08 ? 0 : 1 + Math.min(7, (norm * 8) | 0);
          } else {
            rampIdx = (norm * rampScale) | 0;
          }
          prevRamp[idx] = rampIdx;
          wasRevealed[idx] = 1;
        } else if (Math.abs(norm - prevNorm[idx]) > HYSTERESIS_DEADBAND) {
          prevNorm[idx] = norm;
          if (isTextMode || isBinary) {
            rampIdx = norm < 0.08 ? 0 : 1 + Math.min(7, (norm * 8) | 0);
          } else {
            rampIdx = (norm * rampScale) | 0;
          }
          prevRamp[idx] = rampIdx;
        } else {
          rampIdx = prevRamp[idx];
        }

        if (rampIdx === 0) continue;

        // Brief local settling sparkle as each character condenses from light glyph to target
        if (introActive) {
          const age = (introProgress - revealThreshold[idx]) * activeDuration + postRevealElapsed;
          if (isScanlineIntro && age >= 0 && age < 0.08) {
            // Crisp 2-row bright leading scanline highlight
            const boosted = rampIdx + 3;
            rampIdx = boosted > maxIdx ? maxIdx : boosted;
          } else if (age < settleDur && rampIdx > 1) {
            const settle = age / settleDur;
            const settledIdx = (1 + (rampIdx - 1) * settle + 0.5) | 0;
            rampIdx = settledIdx < 1 ? 1 : settledIdx > rampIdx ? rampIdx : settledIdx;
          }
        }

        if (isTextMode) {
          const tier = rampIdx - 1;
          const charIdx = textIndices[idx % textLen];
          dCtx.drawImage(atlas, charIdx * aW, tier * aH, aW, aH, col * cW, dy, cW, cH);
        } else if (isBinary) {
          const tier = rampIdx - 1;
          const bit = (col + row) & 1;
          dCtx.drawImage(atlas, tier * aW, bit * aH, aW, aH, col * cW, dy, cW, cH);
        } else {
          dCtx.drawImage(atlas, rampIdx * aW, 0, aW, aH, col * cW, dy, cW, cH);
        }
      }
    }

    if (asciiAlpha < 1.0) {
      dCtx.globalAlpha = 1;
    }

    if (introActive && this._introElapsed >= this._introDuration + 0.2) {
      this._introActive = false;
    }

    // 5b. Mood-Matched Ambient Particles (outer dark margins only — Eye Sanctuary protected)
    if (this._ambientParticlesEnabled && !introActive) {
      this._updateAndDrawParticles(
        dCtx,
        safeDt,
        vw,
        vh,
        cols,
        rows,
        cW,
        cH,
        lumaBuf,
        smoothLow,
        invRange,
        isReel
      );
    }

    // 6. Optional Soft Bloom (1/4-res blur screen composite)
    if (this.bloomEnabled) {
      const bCanvas = this.bloomCanvas;
      const bCtx = this.bloomCtx;
      const bw = bCanvas.width;
      const bh = bCanvas.height;
      bCtx.clearRect(0, 0, bw, bh);
      if ('filter' in bCtx) {
        bCtx.filter = 'blur(4px)';
      }
      bCtx.drawImage(this.displayCanvas, 0, 0, bw, bh);
      if ('filter' in bCtx) {
        bCtx.filter = 'none';
      }
      dCtx.save();
      dCtx.globalCompositeOperation = 'screen';
      dCtx.globalAlpha = 0.28;
      dCtx.drawImage(bCanvas, 0, 0, vw, vh);
      dCtx.restore();
    }

    // 7. Optional Subtle CRT Scanlines & Radial Vignette
    if (this.scanlinesEnabled) {
      if (this._scanlinePattern) {
        dCtx.fillStyle = this._scanlinePattern;
        dCtx.fillRect(0, 0, vw, vh);
      }
      dCtx.drawImage(this.vignetteCanvas, 0, 0, vw, vh);
    }

    // 8. Burned-In Synced Lyrics & Song Credit (after Bloom/Scanlines so text stays crisp)
    const hasBurnInContent = this._wrappedLyricCount > 0 || this._burnInCreditText !== '';
    const burnTarget = this._burnInEnabled && hasBurnInContent ? 1 : 0;
    this._burnInAlpha += (burnTarget - this._burnInAlpha) * (1 - Math.exp(-6 * safeDt));
    if (burnTarget === 0 && this._burnInAlpha < 0.005) {
      this._burnInAlpha = 0;
    }
    if (this._burnInLyricAlpha < 1) {
      this._burnInLyricAlpha += (1 - this._burnInLyricAlpha) * (1 - Math.exp(-6 * safeDt));
      if (this._burnInLyricAlpha > 0.995) this._burnInLyricAlpha = 1;
    }
    if (this._burnInAlpha > 0.01 && hasBurnInContent) {
      this._drawBurnIn(dCtx, vw, vh, isReel);
    }
  }

  _updateAndDrawParticles(dCtx, dt, vw, vh, cols, rows, cW, cH, lumaBuf, smoothLow, invRange, isReel) {
    const mood = this._emotionMood;
    const isRain = mood === 'sad';
    const isEmber = mood === 'intense' || mood === 'upbeat';

    const pX = this._pX;
    const pY = this._pY;
    const pVx = this._pVx;
    const pVy = this._pVy;
    const pPhase = this._pPhase;
    const pAlpha = this._pAlpha;
    const pGlyph = this._pGlyphIdx;

    const pAtlas = this._particleAtlasCanvas;
    const pw = this._particleCellW;
    const ph = this._particleCellH;
    const aW = Math.ceil(pw * this.dpr);
    const aH = Math.ceil(ph * this.dpr);

    // Eye Sanctuary ellipse parameters (protects eyes, brows, lashes, and bindi)
    const sancCx = 0.5;
    const sancCy = isReel ? 0.46 : 0.5;
    const sancInvRx = isReel ? 1 / 0.48 : 1 / 0.36;
    const sancInvRy = isReel ? 1 / 0.21 : 1 / 0.3;

    const invCW = 1 / cW;
    const invCH = 1 / cH;

    for (let i = 0; i < PARTICLE_COUNT; i++) {
      pPhase[i] += dt * (isRain ? 2.4 : 1.35);

      let x = pX[i];
      let y = pY[i];

      if (isRain) {
        x += (-0.015 + pVx[i] * 0.25) * dt;
        y += (0.11 + pVy[i] * 0.85) * dt;
        if (y > 1.02) {
          y = -0.02;
          x = Math.random();
        }
        if (x < -0.02) x += 1.04;
      } else if (isEmber) {
        x += (pVx[i] + Math.sin(pPhase[i]) * 0.008) * dt;
        y -= (0.045 + pVy[i] * 0.55) * dt;
        if (y < -0.02) {
          y = 1.02;
          x = Math.random();
        }
        if (x < 0) x += 1;
        else if (x > 1) x -= 1;
      } else {
        // dreamy / romantic / neutral stardust
        x += pVx[i] * 0.5 * dt;
        y += Math.sin(pPhase[i] * 0.7) * 0.008 * dt;
        if (x < 0) x += 1;
        else if (x > 1) x -= 1;
        if (y < 0) y += 1;
        else if (y > 1) y -= 1;
      }

      pX[i] = x;
      pY[i] = y;

      // 1. Eye Sanctuary exclusion check
      const ex = (x - sancCx) * sancInvRx;
      const ey = (y - sancCy) * sancInvRy;
      if (ex * ex + ey * ey < 1.0) continue;

      // 2. Dark background cell check (normalizedLuma < 0.14)
      const px = x * vw;
      const py = y * vh;
      const col = (px * invCW) | 0;
      const row = (py * invCH) | 0;
      if (col < 0 || col >= cols || row < 0 || row >= rows) continue;
      const norm = (lumaBuf[row * cols + col] - smoothLow) * invRange;
      if (norm >= 0.14) continue;

      let glyphSlot;
      if (isRain) {
        glyphSlot = i % 3 === 0 ? 3 : i % 3 === 1 ? 4 : 0; // '|', ':', '.'
      } else if (isEmber) {
        glyphSlot = i % 4 === 0 ? 5 : i % 4 === 1 ? 2 : pGlyph[i] % 2; // '+', '*', '.', '·'
      } else {
        glyphSlot = pGlyph[i] % 3; // '.', '·', '*'
      }

      const pulse = 0.6 + 0.4 * Math.sin(pPhase[i]);
      const alpha = pAlpha[i] * (0.65 + 0.55 * pulse);
      dCtx.globalAlpha = alpha > 0.42 ? 0.42 : alpha < 0.12 ? 0.12 : alpha;
      dCtx.drawImage(pAtlas, glyphSlot * aW, 0, aW, aH, px - pw * 0.5, py - ph * 0.5, pw, ph);
    }
    dCtx.globalAlpha = 1;
  }

  _drawBurnIn(dCtx, vw, vh, isReel) {
    const anchorY = isReel ? vh * 0.78 : vh - 92;
    const cx = vw * 0.5;
    const lineCount = this._wrappedLyricCount;
    const lineH = this._burnInLyricLineH;

    dCtx.save();
    dCtx.textAlign = 'center';
    dCtx.textBaseline = 'middle';
    dCtx.fillStyle = this.theme.baseInk;
    dCtx.shadowColor = 'rgba(0, 0, 0, 0.65)';
    dCtx.shadowBlur = 8;
    dCtx.shadowOffsetX = 0;
    dCtx.shadowOffsetY = 1;

    let creditY = anchorY;
    if (lineCount > 0) {
      dCtx.font = this._burnInLyricFont;
      dCtx.globalAlpha = this._burnInAlpha * this._burnInLyricAlpha;
      const startY = lineCount === 2 ? anchorY - lineH * 0.5 : anchorY;
      dCtx.fillText(this._wrappedLyricLines[0], cx, startY);
      if (lineCount === 2) {
        dCtx.fillText(this._wrappedLyricLines[1], cx, startY + lineH);
        creditY = startY + lineH + this._burnInCreditOffset;
      } else {
        creditY = anchorY + this._burnInCreditOffset;
      }
    }

    if (this._burnInCreditText) {
      dCtx.font = this._burnInCreditFont;
      dCtx.globalAlpha = this._burnInAlpha * 0.52;
      dCtx.fillText(this._burnInCreditText, cx, creditY);
    }

    dCtx.restore();
  }

  destroy() {
    window.removeEventListener('resize', this._onResize);
    if (this._dprMediaQuery) {
      if (this._dprMediaQuery.removeEventListener) {
        this._dprMediaQuery.removeEventListener('change', this._onDprChange);
      } else if (this._dprMediaQuery.removeListener) {
        this._dprMediaQuery.removeListener(this._onDprChange);
      }
      this._dprMediaQuery = null;
    }
    if (this._resizeTimer !== null) {
      clearTimeout(this._resizeTimer);
      this._resizeTimer = null;
    }
  }
}
