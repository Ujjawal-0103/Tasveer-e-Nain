import { AsciiEngine, THEME_ORDER } from './asciiEngine.js';
import {
  EyeRig,
  DEFAULT_EYE_CONFIG,
  cropAndCoverToCanvas,
  computeEyeSocketGeometry,
  traceEyeBlinkOutline,
} from './eyeRig.js';
import { FaceTracker } from './faceTracker.js';
import { AudioReactive } from './audioReactive.js';
import { fetchTrendingAudius, searchAudius, searchItunes } from './musicCatalog.js';
import { CanvasRecorder, captureSnapshot, isRecordingSupported } from './recorder.js';

const canvas = document.getElementById('ascii-canvas');
const engine = new AsciiEngine(canvas);
const eyeRig = new EyeRig();
const faceTracker = new FaceTracker();
const audioReactive = new AudioReactive();
const recorder = new CanvasRecorder();
const srcCtx = engine.getSourceContext();

// Keep canvas dark until default-eyes.png is decoded, then trigger the 5s scattered draw-in intro
engine.setRevealProgress(0);
eyeRig.whenReady().then((loaded) => {
  if (loaded) {
    const centers = eyeRig.getNormalizedEyeCenters();
    engine.setEyeCenters(centers.leftEye, centers.rightEye);
    engine.startIntro(5.0);
  } else {
    engine.setRevealProgress(1.0);
  }
});

window.__asciiEngine = engine;
window.__eyeRig = eyeRig;
window.__faceTracker = faceTracker;
window.__audioReactive = audioReactive;
window.__recorder = recorder;

// --- Pointer Gaze Fallback (returns to idle after 2.5s stillness inside EyeRig) ---

const modalEl = document.getElementById('customize-modal');

function updatePointerGaze(clientX, clientY) {
  if (eyeRig.externalTrackingActive) return;
  if (!modalEl.hidden) return;

  const vw = window.innerWidth || 1;
  const vh = window.innerHeight || 1;
  const nx = (clientX / vw) * 2 - 1;
  const ny = (clientY / vh) * 2 - 1;
  eyeRig.setPointerGaze(nx, ny);
}

function onMouseMove(e) {
  updatePointerGaze(e.clientX, e.clientY);
  wakeHud();
}

function onTouchStart(e) {
  if (e.touches && e.touches.length > 0 && e.target === canvas) {
    updatePointerGaze(e.touches[0].clientX, e.touches[0].clientY);
  }
  wakeHud();
}

function onTouchMove(e) {
  if (e.touches && e.touches.length > 0) {
    updatePointerGaze(e.touches[0].clientX, e.touches[0].clientY);
  }
  wakeHud();
}

window.addEventListener('mousemove', onMouseMove, { passive: true });
window.addEventListener('touchstart', onTouchStart, { passive: true });
window.addEventListener('touchmove', onTouchMove, { passive: true });

// --- Toast Notification Helper ---

const toastEl = document.getElementById('status-toast');
let toastHideTimer = null;
let toastClearTimer = null;

function showToast(message) {
  if (!message) return;
  if (toastHideTimer !== null) clearTimeout(toastHideTimer);
  if (toastClearTimer !== null) clearTimeout(toastClearTimer);

  toastEl.textContent = message;
  toastEl.classList.remove('fade-out');
  toastEl.hidden = false;

  toastHideTimer = setTimeout(() => {
    toastEl.classList.add('fade-out');
    toastClearTimer = setTimeout(() => {
      toastEl.hidden = true;
      toastClearTimer = null;
    }, 320);
    toastHideTimer = null;
  }, 4000);
}

// --- Music Bar & Song Picker Drawer ---

const hudDockEl = document.getElementById('hud-dock');
const songsDrawerBtn = document.getElementById('songs-drawer-btn');
const songDrawerEl = document.getElementById('song-picker-drawer');
const tabAudiusBtn = document.getElementById('tab-audius-btn');
const tabItunesBtn = document.getElementById('tab-itunes-btn');
const songSearchForm = document.getElementById('song-search-form');
const songSearchInput = document.getElementById('song-search-input');
const songListEl = document.getElementById('song-list');
const replayIntroBtn = document.getElementById('replay-intro-btn');
const snapshotBtn = document.getElementById('snapshot-btn');
const recordBtn = document.getElementById('record-btn');
const recordLabel = document.getElementById('record-label');
const fullscreenBtn = document.getElementById('fullscreen-btn');
const fullscreenLabel = document.getElementById('fullscreen-label');
const diagOverlayEl = document.getElementById('diag-overlay');
const shortcutsModalEl = document.getElementById('shortcuts-modal');
const shortcutsCloseBtn = document.getElementById('shortcuts-close-btn');

const tabSyncBtn = document.getElementById('tab-sync-btn');
const tabSyncDot = document.getElementById('tab-sync-dot');
const tabSyncLabel = document.getElementById('tab-sync-label');

const studioBtn = document.getElementById('studio-btn');
const reelModeBtn = document.getElementById('reel-mode-btn');
const studioPopoverEl = document.getElementById('studio-popover');
const glyphModeGridEl = document.getElementById('glyph-mode-grid');
const studioCustomTextRowEl = document.getElementById('studio-custom-text-row');
const studioCustomTextInput = document.getElementById('studio-custom-text');
const studioDensitySlider = document.getElementById('studio-density-slider');
const studioDensityValue = document.getElementById('studio-density-value');
const introStyleGridEl = document.getElementById('intro-style-grid');
const themeSwatchesEl = document.getElementById('theme-swatches');
const fxBloomBtn = document.getElementById('fx-bloom-btn');
const fxScanlinesBtn = document.getElementById('fx-scanlines-btn');
const ambientParticlesBtn = document.getElementById('ambient-particles-btn');
const photoDissolveBtn = document.getElementById('photo-dissolve-btn');
const autoChorusCheckbox = document.getElementById('auto-chorus-checkbox');
const studioReelBtn = document.getElementById('studio-reel-btn');
const burnInCheckbox = document.getElementById('burn-in-checkbox');

const streamPlayerGroup = document.getElementById('stream-player-group');
const musicPlayBtn = document.getElementById('music-play-btn');
const nowPlayingTitle = document.getElementById('now-playing-title');
const nowPlayingArtist = document.getElementById('now-playing-artist');
const seekGroup = document.getElementById('seek-group');
const musicSeekbar = document.getElementById('music-seekbar');
const musicTimeEl = document.getElementById('music-time');
const musicMuteBtn = document.getElementById('music-mute-btn');
const musicVolumeEl = document.getElementById('music-volume');

const meterBassEl = document.getElementById('meter-bass');
const meterMidEl = document.getElementById('meter-mid');
const meterHighEl = document.getElementById('meter-high');
const moodSelectEl = document.getElementById('mood-select');
const lyricOverlayEl = document.getElementById('lyric-overlay');
const lyricTextEl = document.getElementById('lyric-text');
const lyricEmotionTagEl = document.getElementById('lyric-emotion-tag');

let catalogSource = 'audius'; // 'audius' | 'itunes'
let audiusLoadedOnce = false;
let searchAbortCtrl = null;
let searchDebounceTimer = null;
let displayedTracks = [];

let isSeeking = false;
let isVolumeDragging = false;
let lastCurSec = -1;
let lastDurSec = -1;

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${rem < 10 ? '0' : ''}${rem}`;
}

function renderSongListMessage(msg) {
  songListEl.innerHTML = '';
  const div = document.createElement('div');
  div.className = 'song-list-status';
  div.textContent = msg;
  songListEl.appendChild(div);
}

function renderSongList(tracks) {
  displayedTracks = tracks;
  if (!tracks.length) {
    renderSongListMessage('No matching tracks found.');
    return;
  }

  const current = audioReactive.getCurrentTrack();
  songListEl.innerHTML = '';

  for (let i = 0; i < tracks.length; i++) {
    const track = tracks[i];
    const row = document.createElement('button');
    row.type = 'button';
    row.className = 'song-row';
    if (current && current.id === track.id && current.source === track.source) {
      row.classList.add('active');
    }
    row.setAttribute('role', 'option');

    const img = document.createElement('img');
    img.className = 'song-art';
    img.alt = '';
    img.loading = 'lazy';
    if (track.artwork) {
      img.src = track.artwork;
    }

    const info = document.createElement('div');
    info.className = 'song-info';

    const title = document.createElement('div');
    title.className = 'song-row-title';
    title.textContent = track.title;

    const artist = document.createElement('div');
    artist.className = 'song-row-artist';
    artist.textContent = track.artist;

    info.appendChild(title);
    info.appendChild(artist);

    const badge = document.createElement('span');
    badge.className = track.isPreview ? 'song-badge preview' : 'song-badge';
    badge.textContent = track.isPreview ? '30s' : 'FULL';

    row.appendChild(img);
    row.appendChild(info);
    row.appendChild(badge);

    row.addEventListener('click', () => {
      audioReactive.playTrack(track);
      renderSongList(displayedTracks);
      row.blur();
    });

    songListEl.appendChild(row);
  }
}

async function loadCatalogTracks(query) {
  if (searchAbortCtrl) {
    searchAbortCtrl.abort();
  }
  searchAbortCtrl = new AbortController();
  const signal = searchAbortCtrl.signal;

  renderSongListMessage('Loading tracks...');

  const trimmed = (query || '').trim();
  let result;
  if (catalogSource === 'audius') {
    result = trimmed
      ? await searchAudius(trimmed, 15, signal)
      : await fetchTrendingAudius(15, signal);
    if (!result.aborted && !result.error && !trimmed) {
      audiusLoadedOnce = true;
    }
  } else {
    result = await searchItunes(trimmed || 'top hits', 15, signal);
  }

  if (result.aborted) return;
  if (result.error) {
    renderSongListMessage(result.error);
    return;
  }
  renderSongList(result.tracks);
}

function setCatalogSource(source) {
  catalogSource = source;
  const isAudius = source === 'audius';
  tabAudiusBtn.classList.toggle('active', isAudius);
  tabAudiusBtn.setAttribute('aria-selected', String(isAudius));
  tabItunesBtn.classList.toggle('active', !isAudius);
  tabItunesBtn.setAttribute('aria-selected', String(!isAudius));
  loadCatalogTracks(songSearchInput.value);
}

function positionSongDrawer() {
  if (songDrawerEl.hidden) return;
  const dockRect = hudDockEl.getBoundingClientRect();
  const drawerW = Math.min(360, window.innerWidth - 24);
  const left = Math.max(12, Math.min(window.innerWidth - drawerW - 12, dockRect.left));
  const bottom = Math.max(72, window.innerHeight - dockRect.top + 10);
  songDrawerEl.style.left = `${left}px`;
  songDrawerEl.style.bottom = `${bottom}px`;
}

function openSongDrawer() {
  songDrawerEl.hidden = false;
  songsDrawerBtn.setAttribute('aria-expanded', 'true');
  positionSongDrawer();
  wakeHud();
  if (catalogSource === 'audius' && !audiusLoadedOnce && !songSearchInput.value.trim()) {
    loadCatalogTracks('');
  }
}

function closeSongDrawer() {
  songDrawerEl.hidden = true;
  songsDrawerBtn.setAttribute('aria-expanded', 'false');
  scheduleHudHide();
}

songsDrawerBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (songDrawerEl.hidden) {
    openSongDrawer();
  } else {
    closeSongDrawer();
  }
  songsDrawerBtn.blur();
});

tabAudiusBtn.addEventListener('click', () => {
  setCatalogSource('audius');
  tabAudiusBtn.blur();
});
tabItunesBtn.addEventListener('click', () => {
  setCatalogSource('itunes');
  tabItunesBtn.blur();
});

songSearchInput.addEventListener('input', () => {
  if (searchDebounceTimer !== null) clearTimeout(searchDebounceTimer);
  searchDebounceTimer = setTimeout(() => {
    searchDebounceTimer = null;
    loadCatalogTracks(songSearchInput.value);
  }, 350);
});

songSearchForm.addEventListener('submit', (e) => {
  e.preventDefault();
  if (searchDebounceTimer !== null) {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = null;
  }
  loadCatalogTracks(songSearchInput.value);
});

document.addEventListener('click', (e) => {
  if (
    !songDrawerEl.hidden &&
    !songDrawerEl.contains(e.target) &&
    e.target !== songsDrawerBtn &&
    !songsDrawerBtn.contains(e.target)
  ) {
    closeSongDrawer();
  }
});

// Tab Sync & Stream Controls

function syncMusicUI(mode, track) {
  const isTabSync = mode === 'tab-sync';
  const isStream = mode === 'stream' && track !== null;

  tabSyncBtn.classList.toggle('tab-synced', isTabSync);
  tabSyncBtn.setAttribute('aria-pressed', String(isTabSync));
  tabSyncDot.className = isTabSync ? 'status-dot status-synced' : 'status-dot status-idle';
  tabSyncLabel.textContent = isTabSync ? 'Synced Live · Stop' : 'Sync Spotify / YT';

  streamPlayerGroup.hidden = !isStream;
  seekGroup.hidden = !isStream;
  musicPlayBtn.disabled = !isStream;

  if (isStream && track) {
    nowPlayingTitle.textContent = track.title;
    nowPlayingArtist.textContent = track.artist;
    lastCurSec = -1;
    lastDurSec = -1;
  }

  engine.setLyricSource(lastLyricLine, isStream && track ? track.title : '');
  syncCanvasBurnIn();
  requestAnimationFrame(positionSongDrawer);
}

audioReactive.onModeChange((mode, track) => {
  syncMusicUI(mode, track);
  if (mode === 'tab-sync') {
    showToast('Synced live tab audio');
  }
});

audioReactive.onPlayStateChange((playing) => {
  musicPlayBtn.innerHTML = playing ? '&#10074;&#10074;' : '&#9654;';
});

audioReactive.onError((msg) => {
  showToast(msg);
});

tabSyncBtn.addEventListener('click', async () => {
  if (audioReactive.getMode() === 'tab-sync') {
    audioReactive.stopTabSync();
  } else {
    await audioReactive.startTabSync();
  }
  tabSyncBtn.blur();
});

musicPlayBtn.addEventListener('click', () => {
  audioReactive.togglePlay();
  musicPlayBtn.blur();
});

musicMuteBtn.addEventListener('click', () => {
  const muted = audioReactive.toggleMute();
  musicMuteBtn.setAttribute('aria-pressed', String(muted));
  musicMuteBtn.innerHTML = muted ? '&#128263;' : '&#128266;';
  musicMuteBtn.blur();
});

musicVolumeEl.addEventListener('pointerdown', () => {
  isVolumeDragging = true;
  wakeHud();
});
musicVolumeEl.addEventListener('input', () => {
  audioReactive.setVolume(parseFloat(musicVolumeEl.value));
  wakeHud();
});
musicVolumeEl.addEventListener('change', () => {
  isVolumeDragging = false;
  musicVolumeEl.blur();
  scheduleHudHide();
});
musicVolumeEl.addEventListener('pointerup', () => {
  isVolumeDragging = false;
  scheduleHudHide();
});

moodSelectEl.addEventListener('change', () => {
  audioReactive.setManualMood(moodSelectEl.value);
  moodSelectEl.blur();
  scheduleHudHide();
});

musicSeekbar.addEventListener('pointerdown', () => {
  isSeeking = true;
  wakeHud();
});
musicSeekbar.addEventListener('input', () => {
  const dur = audioReactive.getTimeInfo().duration;
  const targetSec = parseFloat(musicSeekbar.value) * dur;
  musicTimeEl.textContent = `${formatTime(targetSec)} / ${formatTime(dur)}`;
  wakeHud();
});
musicSeekbar.addEventListener('change', () => {
  audioReactive.seek(parseFloat(musicSeekbar.value));
  isSeeking = false;
  musicSeekbar.blur();
  scheduleHudHide();
});
musicSeekbar.addEventListener('pointerup', () => {
  isSeeking = false;
  scheduleHudHide();
});

// --- Webcam Tracking Controls & PiP ---

const webcamToggleBtn = document.getElementById('webcam-toggle-btn');
const webcamToggleLabel = document.getElementById('webcam-toggle-label');
const webcamStatusDot = document.getElementById('webcam-status-dot');
const webcamActiveControls = document.getElementById('webcam-active-controls');
const trackingModeBtn = document.getElementById('tracking-mode-btn');
const recenterBtn = document.getElementById('recenter-btn');
const pipToggleBtn = document.getElementById('pip-toggle-btn');
const pipVideoEl = document.getElementById('webcam-pip');

let webcamEnabled = false;
let pipVisible = false;
let lastNotifiedStatus = 'idle';

function setStatusDot(status) {
  webcamStatusDot.className = `status-dot status-${status}`;
}

function setPipVisible(visible) {
  pipVisible = visible && webcamEnabled;
  pipToggleBtn.setAttribute('aria-pressed', String(pipVisible));
  pipToggleBtn.textContent = pipVisible ? 'PiP: On' : 'PiP: Off';
  pipVideoEl.hidden = !pipVisible;

  if (pipVisible) {
    faceTracker.attachPreview(pipVideoEl);
  } else {
    faceTracker.detachPreview(pipVideoEl);
  }
}

function syncWebcamButtons() {
  webcamToggleBtn.setAttribute('aria-pressed', String(webcamEnabled));
  webcamToggleLabel.textContent = webcamEnabled ? 'Webcam: On' : 'Webcam: Off';
  webcamActiveControls.hidden = !webcamEnabled;
  if (!webcamEnabled) {
    setPipVisible(false);
  }
}

faceTracker.onStatusChange((status, message) => {
  setStatusDot(status);

  if (status === 'error') {
    webcamEnabled = false;
    syncWebcamButtons();
    showToast(message || 'Webcam error');
  } else if (status === 'loading' && lastNotifiedStatus !== 'loading') {
    showToast(message);
  } else if (status === 'tracking' && lastNotifiedStatus !== 'tracking') {
    showToast(message);
  } else if (status === 'no-face' && lastNotifiedStatus !== 'no-face') {
    showToast(message);
  } else if (status === 'idle' && lastNotifiedStatus !== 'idle' && lastNotifiedStatus !== 'error') {
    showToast(message);
  }

  lastNotifiedStatus = status;
});

webcamToggleBtn.addEventListener('click', async () => {
  webcamToggleBtn.blur();
  if (webcamEnabled) {
    webcamEnabled = false;
    syncWebcamButtons();
    faceTracker.stop();
    return;
  }

  webcamEnabled = true;
  syncWebcamButtons();
  const started = await faceTracker.start();
  if (!started && webcamEnabled) {
    webcamEnabled = false;
    syncWebcamButtons();
  }
});

trackingModeBtn.addEventListener('click', () => {
  const nextMode = faceTracker.getMode() === 'mirror' ? 'contact' : 'mirror';
  faceTracker.setMode(nextMode);
  trackingModeBtn.textContent = nextMode === 'mirror' ? 'Mode: Mirror' : 'Mode: Eye Contact';
  showToast(nextMode === 'mirror' ? 'Mirror Mode active' : 'Eye Contact Mode active');
  trackingModeBtn.blur();
});

recenterBtn.addEventListener('click', () => {
  faceTracker.recenter();
  showToast('Neutral gaze recentered');
  recenterBtn.blur();
});

pipToggleBtn.addEventListener('click', () => {
  setPipVisible(!pipVisible);
  pipToggleBtn.blur();
});

// --- Customize Eyes Modal (Default Photo + Alignment Persistence + Custom Upload) ---

const ALIGN_STORAGE_KEY = 'ascii-eyes-default-alignment-v1';

const openModalBtn = document.getElementById('customize-eyes-btn');
const closeModalBtn = document.getElementById('modal-close-btn');

const photoInput = document.getElementById('eye-photo-input');
const alignCanvas = document.getElementById('iris-align-canvas');
const alignCtx = alignCanvas.getContext('2d');
const alignEmptyMsg = document.getElementById('align-empty-msg');
const radiusLabel = document.getElementById('iris-radius-label');
const radiusSlider = document.getElementById('iris-radius-slider');
const radiusValue = document.getElementById('iris-radius-value');
const photoZoomSlider = document.getElementById('photo-zoom-slider');
const photoZoomValue = document.getElementById('photo-zoom-value');
const photoOffsetSlider = document.getElementById('photo-offset-slider');
const photoOffsetValue = document.getElementById('photo-offset-value');
const applyBtn = document.getElementById('align-apply-btn');
const resetBtn = document.getElementById('align-reset-btn');

function cloneEyeConfig(cfg) {
  return {
    leftEye: { x: cfg.leftEye.x, y: cfg.leftEye.y, r: cfg.leftEye.r },
    rightEye: { x: cfg.rightEye.x, y: cfg.rightEye.y, r: cfg.rightEye.r },
    zoom: typeof cfg.zoom === 'number' ? cfg.zoom : 1.0,
    offsetY: typeof cfg.offsetY === 'number' ? cfg.offsetY : 0.0,
  };
}

function loadSavedAlignment() {
  try {
    const raw = localStorage.getItem(ALIGN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      parsed.leftEye &&
      parsed.rightEye &&
      typeof parsed.leftEye.x === 'number' &&
      typeof parsed.leftEye.y === 'number' &&
      typeof parsed.leftEye.r === 'number' &&
      typeof parsed.rightEye.x === 'number' &&
      typeof parsed.rightEye.y === 'number' &&
      typeof parsed.rightEye.r === 'number'
    ) {
      return {
        leftEye: { x: parsed.leftEye.x, y: parsed.leftEye.y, r: parsed.leftEye.r },
        rightEye: { x: parsed.rightEye.x, y: parsed.rightEye.y, r: parsed.rightEye.r },
        zoom: typeof parsed.zoom === 'number' ? Math.min(2.2, Math.max(1.0, parsed.zoom)) : 1.0,
        offsetY: typeof parsed.offsetY === 'number' ? Math.min(0.3, Math.max(-0.3, parsed.offsetY)) : 0.0,
      };
    }
  } catch {
    // Ignore storage errors (private browsing, restricted storage, or malformed JSON)
  }
  return null;
}

function saveDefaultAlignment(cfg) {
  try {
    const lightweight = {
      leftEye: { x: cfg.leftEye.x, y: cfg.leftEye.y, r: cfg.leftEye.r },
      rightEye: { x: cfg.rightEye.x, y: cfg.rightEye.y, r: cfg.rightEye.r },
      zoom: typeof cfg.zoom === 'number' ? cfg.zoom : 1.0,
      offsetY: typeof cfg.offsetY === 'number' ? cfg.offsetY : 0.0,
    };
    localStorage.setItem(ALIGN_STORAGE_KEY, JSON.stringify(lightweight));
  } catch {
    // Ignore QuotaExceededError or private-browsing storage restrictions
  }
}

function clearSavedAlignment() {
  try {
    localStorage.removeItem(ALIGN_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

const savedAlignment = loadSavedAlignment();
let alignConfig = savedAlignment ? cloneEyeConfig(savedAlignment) : cloneEyeConfig(DEFAULT_EYE_CONFIG);
if (savedAlignment) {
  eyeRig.loadDefaultPhoto(savedAlignment);
}

eyeRig.onDefaultPhotoError((msg) => {
  showToast(msg);
  alignEmptyMsg.hidden = false;
  applyBtn.disabled = true;
});

let uploadedImage = null;
let usingDefaultPhoto = true;
let activeDragEye = null; // 'leftEye' | 'rightEye' | null
let selectedEye = 'leftEye';

const previewPhotoCanvas = document.createElement('canvas');
previewPhotoCanvas.width = 480;
previewPhotoCanvas.height = 270;
const previewPhotoCtx = previewPhotoCanvas.getContext('2d');
const previewScratchCanvas = document.createElement('canvas');
const previewScratchCtx = previewScratchCanvas.getContext('2d', { willReadFrequently: true });

let hasPreviewPhoto = false;

function syncRadiusSliderUI() {
  const r = alignConfig[selectedEye].r;
  radiusLabel.textContent = selectedEye === 'leftEye' ? 'Iris Radius (L)' : 'Iris Radius (R)';
  radiusSlider.value = String(r);
  radiusValue.textContent = `${(r * 100).toFixed(1)}%`;
}

function syncFramingSlidersUI() {
  const z = typeof alignConfig.zoom === 'number' ? alignConfig.zoom : 1.0;
  const oy = typeof alignConfig.offsetY === 'number' ? alignConfig.offsetY : 0.0;
  photoZoomSlider.value = String(z);
  photoZoomValue.textContent = `${z.toFixed(2)}x`;
  photoOffsetSlider.value = String(oy);
  photoOffsetValue.textContent = `${Math.round(oy * 100)}%`;
}

function refreshModalPreviewPhoto() {
  const img = !usingDefaultPhoto && uploadedImage ? uploadedImage : eyeRig.getDefaultPhotoImage();
  if (!img) {
    hasPreviewPhoto = false;
    return false;
  }
  hasPreviewPhoto = cropAndCoverToCanvas(
    img,
    previewPhotoCtx,
    previewPhotoCanvas.width,
    previewPhotoCanvas.height,
    previewScratchCanvas,
    previewScratchCtx,
    alignConfig
  );
  return hasPreviewPhoto;
}

const alignEyeGeomScratch = {};

function drawCrosshairRing(ctx, eye, label, isSelected, isLeftEye, w, h) {
  const cx = eye.x * w;
  const cy = eye.y * h;
  const r = eye.r * h;
  const color = isSelected ? '#F0DCCD' : 'rgba(139, 233, 253, 0.85)';
  const blinkOutlineColor = isSelected ? 'rgba(240, 220, 205, 0.55)' : 'rgba(139, 233, 253, 0.45)';

  ctx.save();

  // Subtle dashed almond outline showing full calculated eye-blink boundary (corner to corner)
  computeEyeSocketGeometry(cx, cy, r, isLeftEye, alignEyeGeomScratch);
  traceEyeBlinkOutline(ctx, alignEyeGeomScratch);
  ctx.strokeStyle = blinkOutlineColor;
  ctx.lineWidth = 1.25;
  ctx.setLineDash([4, 3]);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.strokeStyle = color;
  ctx.lineWidth = isSelected ? 2 : 1.5;

  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(cx - 8, cy);
  ctx.lineTo(cx + 8, cy);
  ctx.moveTo(cx, cy - 8);
  ctx.lineTo(cx, cy + 8);
  ctx.stroke();

  ctx.fillStyle = 'rgba(5, 5, 20, 0.78)';
  ctx.fillRect(cx - 10, cy - r - 18, 20, 14);
  ctx.fillStyle = color;
  ctx.font = 'bold 10px monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, cx, cy - r - 11);
  ctx.restore();
}

function renderAlignCanvas() {
  const w = alignCanvas.width;
  const h = alignCanvas.height;
  alignCtx.fillStyle = '#050514';
  alignCtx.fillRect(0, 0, w, h);

  let hasPreview = false;
  if (hasPreviewPhoto) {
    alignCtx.drawImage(previewPhotoCanvas, 0, 0, w, h);
    hasPreview = true;
  } else if (eyeRig.hasPhoto()) {
    alignCtx.drawImage(eyeRig.getBasePhotoCanvas(), 0, 0, w, h);
    hasPreview = true;
  }

  alignEmptyMsg.hidden = hasPreview;
  applyBtn.disabled = !hasPreview;

  if (hasPreview) {
    drawCrosshairRing(alignCtx, alignConfig.leftEye, 'L', selectedEye === 'leftEye', true, w, h);
    drawCrosshairRing(alignCtx, alignConfig.rightEye, 'R', selectedEye === 'rightEye', false, w, h);
  }
}

eyeRig.onPhotoLoaded(() => {
  const centers = eyeRig.getNormalizedEyeCenters();
  engine.setEyeCenters(centers.leftEye, centers.rightEye);
  if (!modalEl.hidden) {
    refreshModalPreviewPhoto();
    renderAlignCanvas();
  }
});

function openModal() {
  modalEl.hidden = false;
  wakeHud();
  syncRadiusSliderUI();
  syncFramingSlidersUI();
  refreshModalPreviewPhoto();
  renderAlignCanvas();
}

function closeModal() {
  modalEl.hidden = true;
  scheduleHudHide();
}

openModalBtn.addEventListener('click', () => {
  openModal();
  openModalBtn.blur();
});
closeModalBtn.addEventListener('click', closeModal);
modalEl.addEventListener('click', (e) => {
  if (e.target === modalEl) closeModal();
});

photoInput.addEventListener('change', (e) => {
  const file = e.target.files && e.target.files[0];
  if (!file) return;

  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    uploadedImage = img;
    usingDefaultPhoto = false;
    refreshModalPreviewPhoto();
    syncRadiusSliderUI();
    syncFramingSlidersUI();
    renderAlignCanvas();
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    showToast('Could not read image file');
  };
  img.src = url;
});

function getCanvasNormPos(e) {
  const rect = alignCanvas.getBoundingClientRect();
  const x = Math.min(0.95, Math.max(0.05, (e.clientX - rect.left) / rect.width));
  const y = Math.min(0.95, Math.max(0.05, (e.clientY - rect.top) / rect.height));
  return { x, y };
}

alignCanvas.addEventListener('pointerdown', (e) => {
  if (applyBtn.disabled) return;
  const pos = getCanvasNormPos(e);
  const w = alignCanvas.width;
  const h = alignCanvas.height;

  const dl = Math.hypot((pos.x - alignConfig.leftEye.x) * w, (pos.y - alignConfig.leftEye.y) * h);
  const dr = Math.hypot((pos.x - alignConfig.rightEye.x) * w, (pos.y - alignConfig.rightEye.y) * h);

  activeDragEye = dl <= dr ? 'leftEye' : 'rightEye';
  selectedEye = activeDragEye;
  alignConfig[activeDragEye].x = pos.x;
  alignConfig[activeDragEye].y = pos.y;
  alignCanvas.setPointerCapture(e.pointerId);
  syncRadiusSliderUI();
  renderAlignCanvas();
});

alignCanvas.addEventListener('pointermove', (e) => {
  if (!activeDragEye) return;
  const pos = getCanvasNormPos(e);
  alignConfig[activeDragEye].x = pos.x;
  alignConfig[activeDragEye].y = pos.y;
  renderAlignCanvas();
});

alignCanvas.addEventListener('pointerup', (e) => {
  if (activeDragEye) {
    alignCanvas.releasePointerCapture(e.pointerId);
    activeDragEye = null;
  }
});

alignCanvas.addEventListener('pointercancel', () => {
  activeDragEye = null;
});

radiusSlider.addEventListener('input', () => {
  const r = parseFloat(radiusSlider.value);
  alignConfig[selectedEye].r = r;
  radiusValue.textContent = `${(r * 100).toFixed(1)}%`;
  renderAlignCanvas();
});

photoZoomSlider.addEventListener('input', () => {
  const z = parseFloat(photoZoomSlider.value);
  alignConfig.zoom = z;
  photoZoomValue.textContent = `${z.toFixed(2)}x`;
  refreshModalPreviewPhoto();
  renderAlignCanvas();
});

photoOffsetSlider.addEventListener('input', () => {
  const oy = parseFloat(photoOffsetSlider.value);
  alignConfig.offsetY = oy;
  photoOffsetValue.textContent = `${Math.round(oy * 100)}%`;
  refreshModalPreviewPhoto();
  renderAlignCanvas();
});

applyBtn.addEventListener('click', () => {
  if (!usingDefaultPhoto && uploadedImage) {
    eyeRig.setCustomPhoto(uploadedImage, alignConfig);
  } else {
    const defImg = eyeRig.getDefaultPhotoImage();
    if (defImg) {
      eyeRig.setCustomPhoto(defImg, alignConfig);
      saveDefaultAlignment(alignConfig);
    }
  }
  closeModal();
});

resetBtn.addEventListener('click', () => {
  clearSavedAlignment();
  uploadedImage = null;
  usingDefaultPhoto = true;
  hasPreviewPhoto = false;
  photoInput.value = '';
  alignConfig = cloneEyeConfig(DEFAULT_EYE_CONFIG);
  selectedEye = 'leftEye';
  syncRadiusSliderUI();
  syncFramingSlidersUI();
  eyeRig.clearCustomPhoto();
  refreshModalPreviewPhoto();
  renderAlignCanvas();
});

// --- Auto-Hiding Glassmorphic Dock, Cinema Cursor & Fullscreen ---

const HUD_IDLE_MS = 3500;
let hudIdleTimer = null;
let isDockHovered = false;
let isDrawerHovered = false;
let isStudioHovered = false;
let isHudVisible = true;

function shouldKeepHudAlive() {
  if (isDockHovered || isDrawerHovered || isStudioHovered) return true;
  if (!songDrawerEl.hidden || !studioPopoverEl.hidden || !modalEl.hidden || !shortcutsModalEl.hidden) {
    return true;
  }
  if (isSeeking || isVolumeDragging) return true;
  const ae = document.activeElement;
  if (ae && hudDockEl.contains(ae) && (ae.tagName === 'INPUT' || ae.tagName === 'SELECT')) {
    return true;
  }
  return false;
}

function setHudVisible(visible) {
  isHudVisible = visible;
  hudDockEl.classList.toggle('hud-hidden', !visible);
  document.body.classList.toggle('hud-is-hidden', !visible);
  const hideCursor =
    !visible && modalEl.hidden && songDrawerEl.hidden && studioPopoverEl.hidden && shortcutsModalEl.hidden;
  document.body.classList.toggle('cursor-hidden', hideCursor);
}

function scheduleHudHide() {
  if (hudIdleTimer !== null) {
    clearTimeout(hudIdleTimer);
  }
  hudIdleTimer = setTimeout(() => {
    hudIdleTimer = null;
    if (shouldKeepHudAlive()) {
      scheduleHudHide();
      return;
    }
    setHudVisible(false);
  }, HUD_IDLE_MS);
}

function wakeHud() {
  if (!isHudVisible) {
    setHudVisible(true);
  }
  scheduleHudHide();
}

function toggleHudManual() {
  if (isHudVisible) {
    if (!modalEl.hidden || !songDrawerEl.hidden || !studioPopoverEl.hidden || !shortcutsModalEl.hidden) return;
    if (hudIdleTimer !== null) {
      clearTimeout(hudIdleTimer);
      hudIdleTimer = null;
    }
    setHudVisible(false);
  } else {
    wakeHud();
  }
}

function onPointerActivity() {
  wakeHud();
}

function onGlobalPointerEnd() {
  if (isSeeking || isVolumeDragging) {
    isSeeking = false;
    isVolumeDragging = false;
    scheduleHudHide();
  }
}

function onDockEnter() {
  isDockHovered = true;
  wakeHud();
}

function onDockLeave() {
  isDockHovered = false;
  scheduleHudHide();
}

function onDrawerEnter() {
  isDrawerHovered = true;
  wakeHud();
}

function onDrawerLeave() {
  isDrawerHovered = false;
  scheduleHudHide();
}

function onStudioEnter() {
  isStudioHovered = true;
  wakeHud();
}

function onStudioLeave() {
  isStudioHovered = false;
  scheduleHudHide();
}

hudDockEl.addEventListener('pointerenter', onDockEnter);
hudDockEl.addEventListener('pointerleave', onDockLeave);
songDrawerEl.addEventListener('pointerenter', onDrawerEnter);
songDrawerEl.addEventListener('pointerleave', onDrawerLeave);
studioPopoverEl.addEventListener('pointerenter', onStudioEnter);
studioPopoverEl.addEventListener('pointerleave', onStudioLeave);

window.addEventListener('pointermove', onPointerActivity, { passive: true });
window.addEventListener('pointerdown', onPointerActivity, { passive: true });
window.addEventListener('touchstart', onPointerActivity, { passive: true });
window.addEventListener('pointerup', onGlobalPointerEnd, { passive: true });
window.addEventListener('pointercancel', onGlobalPointerEnd, { passive: true });
window.addEventListener('resize', positionSongDrawer, { passive: true });
window.addEventListener('resize', positionStudioPopover, { passive: true });

// Start initial 3.5s auto-hide countdown
scheduleHudHide();

// --- Visual Studio Popover (Glyph Modes, Custom Text, Themes, Post-FX, Photo Dissolve) ---

const STUDIO_THEME_KEY = 'ascii-eyes-theme-v1';
const STUDIO_GLYPH_KEY = 'ascii-eyes-glyph-mode-v1';
const STUDIO_CUSTOM_TEXT_KEY = 'ascii-eyes-custom-text-v1';
const STUDIO_DENSITY_KEY = 'ascii-eyes-cell-size-v1';
const STUDIO_INTRO_STYLE_KEY = 'ascii-eyes-intro-style-v1';

let customTextDebounceTimer = null;
let densityDebounceTimer = null;

function positionStudioPopover() {
  if (studioPopoverEl.hidden) return;
  const dockRect = hudDockEl.getBoundingClientRect();
  const btnRect = studioBtn.getBoundingClientRect();
  const popW = Math.min(350, window.innerWidth - 24);
  const centeredLeft = btnRect.left + btnRect.width * 0.5 - popW * 0.5;
  const left = Math.max(12, Math.min(window.innerWidth - popW - 12, centeredLeft));
  const bottom = Math.max(72, window.innerHeight - dockRect.top + 10);
  studioPopoverEl.style.left = `${left}px`;
  studioPopoverEl.style.transform = 'none';
  studioPopoverEl.style.bottom = `${bottom}px`;
}

function openStudioPopover() {
  studioPopoverEl.hidden = false;
  studioBtn.setAttribute('aria-expanded', 'true');
  positionStudioPopover();
  wakeHud();
}

function closeStudioPopover() {
  studioPopoverEl.hidden = true;
  studioBtn.setAttribute('aria-expanded', 'false');
  scheduleHudHide();
}

studioBtn.addEventListener('click', (e) => {
  e.stopPropagation();
  if (studioPopoverEl.hidden) {
    openStudioPopover();
  } else {
    closeStudioPopover();
  }
  studioBtn.blur();
});

document.addEventListener('click', (e) => {
  if (
    !studioPopoverEl.hidden &&
    !studioPopoverEl.contains(e.target) &&
    e.target !== studioBtn &&
    !studioBtn.contains(e.target)
  ) {
    closeStudioPopover();
  }
});

function applyGlyphMode(mode, persist = true) {
  engine.setGlyphMode(mode);
  if (mode === 'lyric') {
    const track = audioReactive.getCurrentTrack();
    engine.setLyricSource(lastLyricLine, track ? track.title : '');
  } else if (mode === 'custom') {
    engine.setCustomText(studioCustomTextInput.value);
  }
  studioCustomTextRowEl.hidden = mode !== 'custom';
  const chips = glyphModeGridEl.querySelectorAll('[data-glyph-mode]');
  for (let i = 0; i < chips.length; i++) {
    chips[i].classList.toggle('active', chips[i].dataset.glyphMode === mode);
  }
  if (persist) {
    try {
      localStorage.setItem(STUDIO_GLYPH_KEY, mode);
    } catch {
      // ignore
    }
  }
}

glyphModeGridEl.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-glyph-mode]');
  if (!btn) return;
  applyGlyphMode(btn.dataset.glyphMode);
  btn.blur();
  wakeHud();
});

studioCustomTextInput.addEventListener('input', () => {
  if (customTextDebounceTimer !== null) clearTimeout(customTextDebounceTimer);
  customTextDebounceTimer = setTimeout(() => {
    customTextDebounceTimer = null;
    const val = studioCustomTextInput.value;
    engine.setCustomText(val);
    try {
      localStorage.setItem(STUDIO_CUSTOM_TEXT_KEY, val);
    } catch {
      // ignore
    }
  }, 150);
});

function applyTheme(themeId, persist = true) {
  const theme = engine.setTheme(themeId);
  audioReactive.setThemePalette(theme.moodPalette);
  document.documentElement.style.setProperty('--bg-color', theme.bg);
  document.documentElement.style.setProperty('--ink-color', theme.baseInk);
  if (engine.getAspectMode() !== 'reel') {
    document.body.style.backgroundColor = theme.bg;
  }

  const swatches = themeSwatchesEl.querySelectorAll('[data-theme-id]');
  for (let i = 0; i < swatches.length; i++) {
    swatches[i].classList.toggle('active', swatches[i].dataset.themeId === theme.id);
  }
  if (persist) {
    try {
      localStorage.setItem(STUDIO_THEME_KEY, theme.id);
    } catch {
      // ignore
    }
  }
  return theme;
}

function cycleTheme() {
  const curId = engine.getTheme().id;
  const idx = THEME_ORDER.indexOf(curId);
  const nextId = THEME_ORDER[(idx + 1) % THEME_ORDER.length];
  const theme = applyTheme(nextId);
  showToast(`Theme: ${theme.label}`);
}

themeSwatchesEl.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-theme-id]');
  if (!btn) return;
  const theme = applyTheme(btn.dataset.themeId);
  showToast(`Theme: ${theme.label}`);
  btn.blur();
  wakeHud();
});

fxBloomBtn.addEventListener('click', () => {
  const next = !engine.bloomEnabled;
  engine.setPostFX({ bloom: next });
  fxBloomBtn.setAttribute('aria-pressed', String(next));
  fxBloomBtn.blur();
  wakeHud();
});

fxScanlinesBtn.addEventListener('click', () => {
  const next = !engine.scanlinesEnabled;
  engine.setPostFX({ scanlines: next });
  fxScanlinesBtn.setAttribute('aria-pressed', String(next));
  fxScanlinesBtn.blur();
  wakeHud();
});

function togglePhotoDissolve() {
  const next = engine.getPhotoDissolveTarget() > 0.5 ? 0 : 1.0;
  engine.setPhotoDissolveTarget(next);
  photoDissolveBtn.setAttribute('aria-pressed', String(next > 0.5));
  showToast(next > 0.5 ? 'Photo Dissolve: Real Portrait' : 'Photo Dissolve: Pure ASCII');
}

photoDissolveBtn.addEventListener('click', () => {
  togglePhotoDissolve();
  photoDissolveBtn.blur();
  wakeHud();
});

autoChorusCheckbox.addEventListener('change', () => {
  engine.setAutoChorusDissolve(autoChorusCheckbox.checked);
  autoChorusCheckbox.blur();
  wakeHud();
});

function syncCanvasBurnIn() {
  const enabled = burnInCheckbox.checked;
  const track = audioReactive.getMode() === 'stream' ? audioReactive.getCurrentTrack() : null;
  engine.setCanvasBurnIn({
    enabled,
    lyricLine: lastLyricLine,
    songTitle: track ? track.title : '',
    songArtist: track ? track.artist : '',
  });
  lyricOverlayEl.classList.toggle('burn-in-hidden', enabled);
}

function applyDensity(px, persist = true) {
  const clamped = Math.max(7, Math.min(15, Math.round(Number(px) || 11)));
  studioDensitySlider.value = String(clamped);
  studioDensityValue.textContent = `${clamped}px`;
  engine.setCellSize(clamped);
  if (persist) {
    try {
      localStorage.setItem(STUDIO_DENSITY_KEY, String(clamped));
    } catch {
      // ignore
    }
  }
}

studioDensitySlider.addEventListener('input', () => {
  const val = Math.max(7, Math.min(15, Math.round(Number(studioDensitySlider.value) || 11)));
  studioDensityValue.textContent = `${val}px`;
  wakeHud();
  if (densityDebounceTimer !== null) clearTimeout(densityDebounceTimer);
  densityDebounceTimer = setTimeout(() => {
    densityDebounceTimer = null;
    applyDensity(val, true);
  }, 40);
});

function applyIntroStyle(style, triggerPreview = false, persist = true) {
  engine.setIntroStyle(style);
  const chips = introStyleGridEl.querySelectorAll('[data-intro-style]');
  for (let i = 0; i < chips.length; i++) {
    chips[i].classList.toggle('active', chips[i].dataset.introStyle === style);
  }
  if (persist) {
    try {
      localStorage.setItem(STUDIO_INTRO_STYLE_KEY, style);
    } catch {
      // ignore
    }
  }
  if (triggerPreview) {
    engine.startIntro(5.0);
  }
}

introStyleGridEl.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-intro-style]');
  if (!btn) return;
  applyIntroStyle(btn.dataset.introStyle, true, true);
  btn.blur();
  wakeHud();
});

ambientParticlesBtn.addEventListener('click', () => {
  const next = !engine.isAmbientParticlesEnabled();
  engine.setAmbientParticles(next);
  ambientParticlesBtn.setAttribute('aria-pressed', String(next));
  ambientParticlesBtn.blur();
  wakeHud();
});

function setReelMode(enabled) {
  const isReel = Boolean(enabled);
  engine.setAspectMode(isReel ? 'reel' : 'fullscreen');
  document.body.classList.toggle('aspect-reel', isReel);
  document.body.style.backgroundColor = isReel ? '#020209' : engine.getTheme().bg;
  reelModeBtn.setAttribute('aria-pressed', String(isReel));
  reelModeBtn.classList.toggle('reel-active', isReel);
  studioReelBtn.setAttribute('aria-pressed', String(isReel));
  requestAnimationFrame(() => {
    positionSongDrawer();
    positionStudioPopover();
  });
}

function toggleReelMode() {
  const next = engine.getAspectMode() !== 'reel';
  setReelMode(next);
  showToast(next ? '9:16 Vertical Reel Mode' : 'Fullscreen Aspect Mode');
}

reelModeBtn.addEventListener('click', () => {
  toggleReelMode();
  reelModeBtn.blur();
  wakeHud();
});

studioReelBtn.addEventListener('click', () => {
  toggleReelMode();
  studioReelBtn.blur();
  wakeHud();
});

burnInCheckbox.addEventListener('change', () => {
  syncCanvasBurnIn();
  burnInCheckbox.blur();
  wakeHud();
});

// Restore saved Studio preferences safely
try {
  const savedText = localStorage.getItem(STUDIO_CUSTOM_TEXT_KEY);
  if (savedText) {
    studioCustomTextInput.value = savedText;
    engine.setCustomText(savedText);
  }
  const savedTheme = localStorage.getItem(STUDIO_THEME_KEY);
  if (savedTheme) applyTheme(savedTheme, false);
  else applyTheme('midnight', false);
  const savedGlyph = localStorage.getItem(STUDIO_GLYPH_KEY);
  if (savedGlyph) applyGlyphMode(savedGlyph, false);
  const savedDensity = localStorage.getItem(STUDIO_DENSITY_KEY);
  if (savedDensity) applyDensity(savedDensity, false);
  const savedIntroStyle = localStorage.getItem(STUDIO_INTRO_STYLE_KEY);
  if (savedIntroStyle) applyIntroStyle(savedIntroStyle, false, false);
} catch {
  applyTheme('midnight', false);
}

// Replay Intro, Snapshot, Record & Fullscreen buttons
replayIntroBtn.addEventListener('click', () => {
  engine.startIntro(5.0);
  replayIntroBtn.blur();
  wakeHud();
});

async function handleSnapshot() {
  const ok = await captureSnapshot(canvas);
  showToast(ok ? 'Snapshot saved' : 'Could not capture snapshot');
}

snapshotBtn.addEventListener('click', () => {
  handleSnapshot();
  snapshotBtn.blur();
  wakeHud();
});

let recordTimerId = null;

function updateRecordButtonUI() {
  const active = recorder.isRecording();
  recordBtn.classList.toggle('recording', active);
  recordBtn.setAttribute('aria-pressed', String(active));
  recordLabel.textContent = active ? formatTime(recorder.getElapsedSec()) : 'Rec';
}

function stopRecordingTimer() {
  if (recordTimerId !== null) {
    clearInterval(recordTimerId);
    recordTimerId = null;
  }
}

if (!isRecordingSupported()) {
  recordBtn.disabled = true;
  recordBtn.title = 'Video recording is unsupported in this browser';
}

recordBtn.addEventListener('click', () => {
  recordBtn.blur();
  wakeHud();

  if (!isRecordingSupported()) {
    showToast('Video recording is not supported in this browser');
    return;
  }

  if (recorder.isRecording()) {
    stopRecordingTimer();
    recorder.stop();
    updateRecordButtonUI();
    return;
  }

  const audioStream = audioReactive.getRecordingAudioStream();
  const started = recorder.start(canvas, audioStream, (saved, format) => {
    stopRecordingTimer();
    updateRecordButtonUI();
    showToast(saved ? `Reel saved (.${format || 'webm'})` : 'Recording failed or empty');
  });

  if (!started) {
    showToast('Video recording is not supported in this browser');
    return;
  }

  updateRecordButtonUI();
  recordTimerId = setInterval(updateRecordButtonUI, 250);
  showToast(audioStream ? 'Recording 60 FPS reel with audio' : 'Recording 60 FPS silent reel');
});

// Shortcuts Cheat Sheet Modal (? key)
function openShortcutsModal() {
  shortcutsModalEl.hidden = false;
  wakeHud();
}

function closeShortcutsModal() {
  shortcutsModalEl.hidden = true;
  scheduleHudHide();
}

shortcutsCloseBtn.addEventListener('click', closeShortcutsModal);
shortcutsModalEl.addEventListener('click', (e) => {
  if (e.target === shortcutsModalEl) closeShortcutsModal();
});

// Hidden Diagnostics Overlay (Shift + D, 250ms DOM refresh)
let diagVisible = false;
let diagTimerId = null;
let smoothFps = 60;
let lastWebcamStatus = 'idle';

faceTracker.onStatusChange((status) => {
  lastWebcamStatus = status;
});

function refreshDiagOverlay() {
  if (!diagVisible) return;
  const fpsStr = Math.round(smoothFps);
  const cols = engine.cols || 0;
  const rows = engine.rows || 0;
  const audioMode = audioReactive.getMode();
  const mood = audioReactive.getManualMood();
  const camStr = webcamEnabled ? lastWebcamStatus : 'off';
  diagOverlayEl.textContent =
    `FPS: ${fpsStr} | Grid: ${cols}x${rows}\n` +
    `Audio: ${audioMode} (${mood}) | Cam: ${camStr}`;
}

function toggleDiagnostics() {
  diagVisible = !diagVisible;
  diagOverlayEl.hidden = !diagVisible;
  if (diagVisible) {
    refreshDiagOverlay();
    if (diagTimerId === null) {
      diagTimerId = setInterval(refreshDiagOverlay, 250);
    }
  } else if (diagTimerId !== null) {
    clearInterval(diagTimerId);
    diagTimerId = null;
  }
}

async function toggleFullscreen() {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  } catch {
    showToast('Fullscreen could not be activated');
  }
}

function syncFullscreenButton() {
  const isFs = Boolean(document.fullscreenElement);
  fullscreenBtn.setAttribute('aria-pressed', String(isFs));
  fullscreenLabel.textContent = isFs ? 'Exit' : 'Fullscreen';
  engine.resizeNow();
  positionSongDrawer();
  positionStudioPopover();
}

fullscreenBtn.addEventListener('click', () => {
  toggleFullscreen();
  fullscreenBtn.blur();
});

document.addEventListener('fullscreenchange', syncFullscreenButton);

// --- Global Keyboard Shortcuts ---

function isTextInputEl(el) {
  if (!el) return false;
  if (el.isContentEditable) return true;
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
  if (el.tagName === 'INPUT') {
    const type = (el.type || 'text').toLowerCase();
    return type !== 'range' && type !== 'checkbox' && type !== 'radio' && type !== 'button' && type !== 'file';
  }
  return false;
}

function isTextInputActive(e) {
  return isTextInputEl(e.target) || isTextInputEl(document.activeElement);
}

function onKeyDown(e) {
  if (e.key === 'Escape') {
    if (!shortcutsModalEl.hidden) {
      closeShortcutsModal();
    } else if (!modalEl.hidden) {
      closeModal();
    } else if (!studioPopoverEl.hidden) {
      closeStudioPopover();
    } else if (!songDrawerEl.hidden) {
      closeSongDrawer();
    } else if (engine.isIntroActive()) {
      engine.skipIntro();
    }
    wakeHud();
    return;
  }

  if (isTextInputActive(e) || !modalEl.hidden) return;

  if (e.key === '?' || (e.shiftKey && e.code === 'Slash')) {
    e.preventDefault();
    if (shortcutsModalEl.hidden) {
      openShortcutsModal();
    } else {
      closeShortcutsModal();
    }
    return;
  }

  if (!shortcutsModalEl.hidden) return;

  if (e.shiftKey && (e.key === 'D' || e.key === 'd')) {
    e.preventDefault();
    toggleDiagnostics();
    return;
  }

  if (e.code === 'Space') {
    e.preventDefault();
    if (audioReactive.getMode() === 'stream') {
      audioReactive.togglePlay();
    }
    wakeHud();
  } else if (e.key === 'm' || e.key === 'M') {
    if (audioReactive.getMode() === 'stream') {
      const muted = audioReactive.toggleMute();
      musicMuteBtn.setAttribute('aria-pressed', String(muted));
      musicMuteBtn.innerHTML = muted ? '&#128263;' : '&#128266;';
    }
    wakeHud();
  } else if (e.key === 'f' || e.key === 'F') {
    toggleFullscreen();
    wakeHud();
  } else if (e.key === 'r' || e.key === 'R') {
    engine.startIntro(5.0);
    wakeHud();
  } else if (e.key === 's' || e.key === 'S') {
    handleSnapshot();
    wakeHud();
  } else if (e.key === 'p' || e.key === 'P') {
    togglePhotoDissolve();
    wakeHud();
  } else if (e.key === 't' || e.key === 'T') {
    cycleTheme();
    wakeHud();
  } else if (e.key === 'v' || e.key === 'V') {
    toggleReelMode();
    wakeHud();
  } else if (e.key === 'h' || e.key === 'H') {
    toggleHudManual();
  } else {
    wakeHud();
  }
}

window.addEventListener('keydown', onKeyDown);

// --- Main 60 FPS Animation Loop ---

let rafId = 0;
let lastTime = 0;
let clampNextDt = false;
let lastLyricLine = '';
let lastLyricEmotion = '';

const exprTarget = { browLift: 0, eyeWide: 0, lidRelax: 0 };
const emoMod = {
  isActive: false,
  isMusicPlaying: false,
  vocalSwell: 0,
  gazeBiasX: 0,
  gazeBiasY: 0,
  upperLidRelax: 0,
  eyeSmile: 0,
  innerBrowSad: 0,
  browLift: 0,
  eyeWide: 0,
  blinkSpeed: 1.0,
  pupilBoost: 0,
  catchlightBoost: 0,
  hairSway: 0,
  musicalBlinkTrigger: false,
};

function tick(now) {
  if (document.hidden) {
    rafId = 0;
    clampNextDt = true;
    return;
  }

  let dt = lastTime ? (now - lastTime) * 0.001 : 1 / 60;
  if (clampNextDt) {
    dt = dt > 0.05 ? 0.05 : dt;
    clampNextDt = false;
  } else if (dt > 0.1) {
    dt = 0.1;
  }
  lastTime = now;

  if (dt > 0.001) {
    const instFps = Math.min(120, 1 / dt);
    smoothFps += (instFps - smoothFps) * 0.08;
  }

  // 1. Webcam Face Tracking
  const trackerState = faceTracker.update(now);
  if (webcamEnabled && trackerState.hasFace) {
    eyeRig.setExternalTrackingActive(true);
    eyeRig.setAutonomousBlinkOverride(trackerState.useAutonomousBlink);
    eyeRig.setGazeTarget(trackerState.gazeX, trackerState.gazeY);

    exprTarget.browLift = trackerState.browLift;
    exprTarget.eyeWide = trackerState.eyeWide;
    exprTarget.lidRelax = 0;
    eyeRig.setExpressionTarget(exprTarget);

    if (!trackerState.useAutonomousBlink) {
      eyeRig.setBlinkTarget(trackerState.blinkLeft, trackerState.blinkRight);
    }
  } else {
    eyeRig.setExternalTrackingActive(false);
    eyeRig.setAutonomousBlinkOverride(false);
  }

  // 2. Smooth Emotional Musical + Lyric Choreography
  const audio = audioReactive.update(dt);
  emoMod.isActive = audio.isActive;
  emoMod.isMusicPlaying = audio.isMusicPlaying;
  emoMod.vocalSwell = audio.vocalSwell;
  emoMod.gazeBiasX = audio.gazeBiasX;
  emoMod.gazeBiasY = audio.gazeBiasY;
  emoMod.upperLidRelax = audio.upperLidRelax;
  emoMod.eyeSmile = audio.eyeSmile;
  emoMod.innerBrowSad = audio.innerBrowSad;
  emoMod.browLift = audio.browLift;
  emoMod.eyeWide = audio.eyeWide;
  emoMod.blinkSpeed = audio.blinkSpeed;
  emoMod.pupilBoost = audio.pupilBoost;
  emoMod.catchlightBoost = audio.catchlightBoost;
  emoMod.hairSway = audio.hairSway;
  emoMod.musicalBlinkTrigger = audio.musicalBlinkTrigger;
  eyeRig.setEmotionModulation(emoMod);

  engine.setInkColor(audio.inkColor);
  engine.setEmotionMood(audio.emotion || 'neutral');
  engine.updateChorusDissolve(audio.rhythmSwell, audio.vocalSwell, audio.isMusicPlaying, dt);

  // Update subtle synced lyric overlay, burn-in canvas overlay, & lyric-drawn ASCII on change
  if (audio.lyricLine !== lastLyricLine || audio.emotion !== lastLyricEmotion) {
    lastLyricLine = audio.lyricLine;
    lastLyricEmotion = audio.emotion;
    const track = audioReactive.getCurrentTrack();
    engine.setLyricSource(audio.lyricLine, track ? track.title : '');
    syncCanvasBurnIn();
    if (audio.lyricLine) {
      lyricTextEl.textContent = audio.lyricLine;
      lyricEmotionTagEl.textContent =
        audio.emotion && audio.emotion !== 'neutral' ? `· ${audio.emotion}` : '';
      lyricOverlayEl.classList.add('visible');
    } else {
      lyricOverlayEl.classList.remove('visible');
    }
  }

  // GPU-composited 3-bar energy meter (zero layout reflows)
  const bScale = 0.12 + audio.bass * 0.88;
  const mScale = 0.12 + audio.mids * 0.88;
  const hScale = 0.12 + audio.highs * 0.88;
  meterBassEl.style.transform = `scaleY(${bScale.toFixed(3)})`;
  meterMidEl.style.transform = `scaleY(${mScale.toFixed(3)})`;
  meterHighEl.style.transform = `scaleY(${hScale.toFixed(3)})`;

  // Update seekbar & mm:ss timer only in stream mode and when integer second changes
  if (audioReactive.getMode() === 'stream') {
    const info = audioReactive.getTimeInfo();
    if (!isSeeking) {
      musicSeekbar.value = String(info.progress);
      const curSec = Math.floor(info.currentTime);
      const durSec = Math.floor(info.duration);
      if (curSec !== lastCurSec || durSec !== lastDurSec) {
        lastCurSec = curSec;
        lastDurSec = durSec;
        musicTimeEl.textContent = `${formatTime(curSec)} / ${formatTime(durSec)}`;
      }
    }
  }

  // 3. Render EyeRig -> AsciiEngine
  eyeRig.update(dt);
  eyeRig.render(srcCtx);
  engine.render(dt);

  rafId = requestAnimationFrame(tick);
}

function onVisibilityChange() {
  if (document.hidden) {
    if (rafId !== 0) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
    clampNextDt = true;
  } else if (rafId === 0) {
    lastTime = 0;
    clampNextDt = true;
    rafId = requestAnimationFrame(tick);
  }
}

function onBeforeUnload() {
  recorder.stopIfRecording();
  faceTracker.destroy();
  audioReactive.destroy();
  engine.destroy();
}

document.addEventListener('visibilitychange', onVisibilityChange);
window.addEventListener('beforeunload', onBeforeUnload);

if (!document.hidden) {
  rafId = requestAnimationFrame(tick);
}

if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    if (rafId !== 0) cancelAnimationFrame(rafId);
    stopRecordingTimer();
    if (diagTimerId !== null) clearInterval(diagTimerId);
    recorder.stopIfRecording();
    window.removeEventListener('mousemove', onMouseMove);
    window.removeEventListener('touchstart', onTouchStart);
    window.removeEventListener('touchmove', onTouchMove);
    window.removeEventListener('pointermove', onPointerActivity);
    window.removeEventListener('pointerdown', onPointerActivity);
    window.removeEventListener('touchstart', onPointerActivity);
    window.removeEventListener('pointerup', onGlobalPointerEnd);
    window.removeEventListener('pointercancel', onGlobalPointerEnd);
    window.removeEventListener('resize', positionSongDrawer);
    window.removeEventListener('resize', positionStudioPopover);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('beforeunload', onBeforeUnload);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    document.removeEventListener('fullscreenchange', syncFullscreenButton);
    hudDockEl.removeEventListener('pointerenter', onDockEnter);
    hudDockEl.removeEventListener('pointerleave', onDockLeave);
    songDrawerEl.removeEventListener('pointerenter', onDrawerEnter);
    songDrawerEl.removeEventListener('pointerleave', onDrawerLeave);
    studioPopoverEl.removeEventListener('pointerenter', onStudioEnter);
    studioPopoverEl.removeEventListener('pointerleave', onStudioLeave);
    if (customTextDebounceTimer !== null) clearTimeout(customTextDebounceTimer);
    if (densityDebounceTimer !== null) clearTimeout(densityDebounceTimer);
    if (hudIdleTimer !== null) clearTimeout(hudIdleTimer);
    if (toastHideTimer !== null) clearTimeout(toastHideTimer);
    if (toastClearTimer !== null) clearTimeout(toastClearTimer);
    if (searchDebounceTimer !== null) clearTimeout(searchDebounceTimer);
    if (searchAbortCtrl) searchAbortCtrl.abort();
    audioReactive.destroy();
    faceTracker.destroy();
    engine.destroy();
  });
}
