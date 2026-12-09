import { LyricEmotion } from './lyricEmotion.js';

const DEFAULT_INK = '#F0DCCD';
const AGC_MIN_FLOOR = 0.14;

const EMOTION_RGB = {
  neutral: [240, 220, 205],  // #F0DCCD
  dreamy: [240, 220, 205],   // #F0DCCD
  romantic: [246, 212, 198], // #F6D4C6
  sad: [214, 227, 243],      // #D6E3F3
  intense: [255, 235, 214],  // #FFEBD6
  upbeat: [251, 241, 223],   // #FBF1DF
};

const HEX_DIGITS = '0123456789ABCDEF';
function rgbToHex(r, g, b) {
  return (
    '#' +
    HEX_DIGITS[(r >> 4) & 15] +
    HEX_DIGITS[r & 15] +
    HEX_DIGITS[(g >> 4) & 15] +
    HEX_DIGITS[g & 15] +
    HEX_DIGITS[(b >> 4) & 15] +
    HEX_DIGITS[b & 15]
  );
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function parseHexRgbInto(hex, outArr) {
  if (typeof hex !== 'string') return;
  const clean = hex.charAt(0) === '#' ? hex.slice(1) : hex;
  if (clean.length === 3) {
    outArr[0] = parseInt(clean[0] + clean[0], 16) || 0;
    outArr[1] = parseInt(clean[1] + clean[1], 16) || 0;
    outArr[2] = parseInt(clean[2] + clean[2], 16) || 0;
    return;
  }
  const num = parseInt(clean, 16);
  if (!Number.isNaN(num)) {
    outArr[0] = (num >> 16) & 255;
    outArr[1] = (num >> 8) & 255;
    outArr[2] = num & 255;
  }
}

export class AudioReactive {
  constructor() {
    this._mode = 'idle'; // 'idle' | 'stream' | 'tab-sync'
    this._currentTrack = null;

    // Isolated Web Audio graphs:
    //   Stream:   mediaSource -> streamAnalyser -> userGainNode -> destination
    //   Tab-Sync: tabStreamSource -> tabAnalyser -> silentGainNode (0) -> destination
    this._audioCtx = null;
    this._streamAnalyser = null;
    this._tabAnalyser = null;
    this._userGainNode = null;
    this._silentGainNode = null;
    this._mediaSource = null;
    this._tabStreamSource = null;
    this._tabStream = null;
    this._recordingDest = null;
    this._freqData = null;

    this._themePaletteRgb = {
      neutral: [240, 220, 205],
      dreamy: [240, 220, 205],
      romantic: [246, 212, 198],
      sad: [214, 227, 243],
      intense: [255, 235, 214],
      upbeat: [251, 241, 223],
    };

    this._volume = 0.85;
    this._muted = false;

    // Single internal <audio> element for built-in stream playback
    this._audioEl = document.createElement('audio');
    this._audioEl.crossOrigin = 'anonymous';
    this._audioEl.preload = 'none';
    this._audioEl.loop = true;
    this._audioEl.volume = 1.0;
    this._audioEl.muted = false;

    this._lyricEmotion = new LyricEmotion();

    // Callbacks
    this._onModeChange = null;
    this._onPlayStateChange = null;
    this._onTrackStart = null;
    this._onError = null;

    // Adaptive AGC peak envelopes
    this._peakBass = AGC_MIN_FLOOR;
    this._peakMids = AGC_MIN_FLOOR;
    this._peakHighs = AGC_MIN_FLOOR;

    // Rolling baselines & dynamic contrast musical envelopes (0.0 -> 1.0 swing)
    this._energyBase = 0;
    this._vocalBase = 0;
    this._phraseEnergy = 0;
    this._vocalSwell = 0;
    this._highSparkle = 0;
    this._dynamicContrast = 0;

    // Phrase-synced gaze choreography state machine
    this._poseTimer = 0;
    this._poseSide = 1;
    this._poseGazeX = 0;
    this._poseGazeY = 0;
    this._dropLockTimer = 0;
    this._prevPhraseEnergy = 0;
    this._wasActivePhrase = false;
    this._blinkCooldown = 0;

    // Smoothly interpolated color state
    this._curR = 240;
    this._curG = 220;
    this._curB = 205;
    this._lastQuantR = 240;
    this._lastQuantG = 220;
    this._lastQuantB = 205;
    this._cachedInkColor = DEFAULT_INK;

    // CORS zero-FFT guard (stream mode only)
    this._zeroFftTimer = 0;
    this._corsGuardNotified = false;

    // Pre-allocated reusable return objects
    this._timeInfo = { currentTime: 0, duration: 0, progress: 0 };
    this._state = {
      isActive: false,
      isMusicPlaying: false,
      bass: 0,
      mids: 0,
      highs: 0,
      phraseEnergy: 0,
      rhythmSwell: 0,
      vocalSwell: 0,
      highSparkle: 0,
      emotion: 'neutral',
      lyricLine: '',
      gazeBiasX: 0,
      gazeBiasY: 0,
      upperLidRelax: 0,
      eyeSmile: 0,
      innerBrowSad: 0,
      browLift: 0,
      eyeWide: 0,
      pupilBoost: 0,
      catchlightBoost: 0,
      hairSway: 0,
      blinkSpeed: 1.0,
      musicalBlinkTrigger: false,
      inkColor: DEFAULT_INK,
    };

    // Wire <audio> lifecycle events
    this._onAudioPlay = () => {
      if (this._onPlayStateChange) this._onPlayStateChange(true);
    };
    this._onAudioPause = () => {
      if (this._onPlayStateChange) this._onPlayStateChange(false);
    };
    this._onAudioError = () => {
      if (!this._audioEl.getAttribute('src')) return;
      if (this._onPlayStateChange) this._onPlayStateChange(false);
      if (this._onError) {
        this._onError('Could not load this stream—try another track or use Sync Tab Audio.');
      }
    };

    this._audioEl.addEventListener('play', this._onAudioPlay);
    this._audioEl.addEventListener('pause', this._onAudioPause);
    this._audioEl.addEventListener('error', this._onAudioError);
  }

  // --- Event Subscriptions ---

  onModeChange(cb) {
    this._onModeChange = typeof cb === 'function' ? cb : null;
  }

  onPlayStateChange(cb) {
    this._onPlayStateChange = typeof cb === 'function' ? cb : null;
  }

  onTrackStart(cb) {
    this._onTrackStart = typeof cb === 'function' ? cb : null;
  }

  onError(cb) {
    this._onError = typeof cb === 'function' ? cb : null;
  }

  setManualMood(mood) {
    this._lyricEmotion.setManualMood(mood);
    this._poseTimer = 0; // update pose right away when mood changes
  }

  getManualMood() {
    return this._lyricEmotion.getManualMood();
  }

  setThemePalette(moodPalette) {
    if (!moodPalette) return;
    const keys = ['neutral', 'dreamy', 'romantic', 'sad', 'intense', 'upbeat'];
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (moodPalette[k]) {
        parseHexRgbInto(moodPalette[k], this._themePaletteRgb[k]);
      }
    }
    const active = this._themePaletteRgb[this._state.emotion] || this._themePaletteRgb.neutral;
    this._curR = active[0];
    this._curG = active[1];
    this._curB = active[2];
    const qr = Math.round(this._curR);
    const qg = Math.round(this._curG);
    const qb = Math.round(this._curB);
    this._lastQuantR = qr;
    this._lastQuantG = qg;
    this._lastQuantB = qb;
    this._cachedInkColor = rgbToHex(qr, qg, qb);
    this._state.inkColor = this._cachedInkColor;
  }

  _setMode(mode, track = null) {
    this._mode = mode;
    if (this._onModeChange) {
      this._onModeChange(mode, track);
    }
  }

  _resetEnvelopes() {
    this._peakBass = AGC_MIN_FLOOR;
    this._peakMids = AGC_MIN_FLOOR;
    this._peakHighs = AGC_MIN_FLOOR;
    this._energyBase = 0;
    this._vocalBase = 0;
    this._zeroFftTimer = 0;
    this._corsGuardNotified = false;
    this._wasActivePhrase = false;
    this._poseTimer = 0;
    this._dropLockTimer = 0;
  }

  // --- Lazy Isolated Web Audio Graphs ---

  async _ensureAudioContext() {
    if (!this._audioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx();
      this._audioCtx = ctx;

      this._freqData = new Uint8Array(512);

      // 1. Stream Graph: mediaElementSource -> streamAnalyser -> userGainNode -> destination
      this._streamAnalyser = ctx.createAnalyser();
      this._streamAnalyser.fftSize = 1024;
      this._streamAnalyser.smoothingTimeConstant = 0.78;

      this._userGainNode = ctx.createGain();
      this._userGainNode.gain.value = this._muted ? 0 : this._volume;

      this._mediaSource = ctx.createMediaElementSource(this._audioEl);
      this._mediaSource.connect(this._streamAnalyser);
      this._streamAnalyser.connect(this._userGainNode);
      this._userGainNode.connect(ctx.destination);

      // 2. Tab-Sync Graph: tabStreamSource -> tabAnalyser -> silentGainNode (0) -> destination
      this._tabAnalyser = ctx.createAnalyser();
      this._tabAnalyser.fftSize = 1024;
      this._tabAnalyser.smoothingTimeConstant = 0.78;

      this._silentGainNode = ctx.createGain();
      this._silentGainNode.gain.value = 0;

      this._tabAnalyser.connect(this._silentGainNode);
      this._silentGainNode.connect(ctx.destination);
    }

    if (this._audioCtx.state === 'suspended') {
      await this._audioCtx.resume();
    }
  }

  _applyGain() {
    if (!this._userGainNode || !this._audioCtx) return;
    const target = this._muted ? 0 : this._volume;
    this._userGainNode.gain.setTargetAtTime(target, this._audioCtx.currentTime, 0.015);
  }

  // --- Built-In Stream Player ---

  async playTrack(track) {
    if (!track || !track.streamUrl) return false;

    if (this._mode === 'tab-sync') {
      this.stopTabSync();
    }

    await this._ensureAudioContext();
    this._applyGain();
    this._resetEnvelopes();

    this._currentTrack = track;
    this._setMode('stream', track);

    this._lyricEmotion.fetchForTrack(track);

    this._audioEl.src = track.streamUrl;
    try {
      await this._audioEl.play();
      if (this._onTrackStart) {
        this._onTrackStart(track);
      }
      return true;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return false;
      }
      if (this._onError) {
        this._onError('Could not load this stream—try another track or use Sync Tab Audio.');
      }
      return false;
    }
  }

  async togglePlay() {
    if (this._mode !== 'stream' || !this._currentTrack) return false;
    await this._ensureAudioContext();

    if (this._audioEl.paused) {
      try {
        this._zeroFftTimer = 0;
        await this._audioEl.play();
        return true;
      } catch (err) {
        if (err && err.name !== 'AbortError' && this._onError) {
          this._onError('Could not resume playback.');
        }
        return false;
      }
    } else {
      this._audioEl.pause();
      return false;
    }
  }

  pause() {
    if (!this._audioEl.paused) {
      this._audioEl.pause();
    }
  }

  seek(normalized0to1) {
    if (this._mode !== 'stream') return;
    const dur = this._audioEl.duration;
    if (Number.isFinite(dur) && dur > 0) {
      this._audioEl.currentTime = clamp(normalized0to1, 0, 1) * dur;
    }
  }

  setVolume(val) {
    this._volume = clamp(val, 0, 1);
    this._applyGain();
  }

  getVolume() {
    return this._volume;
  }

  toggleMute() {
    this._muted = !this._muted;
    this._applyGain();
    return this._muted;
  }

  isMuted() {
    return this._muted;
  }

  isPlaying() {
    if (this._mode === 'tab-sync') return true;
    if (this._mode === 'stream') return !this._audioEl.paused;
    return false;
  }

  /**
   * Returns a MediaStream containing the active playing music tapped off the analyser
   * nodes (never routed to ctx.destination, keeping Tab-Sync 100% echo-free).
   * Returns null when no music is playing.
   */
  getRecordingAudioStream() {
    if (!this.isPlaying() || !this._audioCtx) return null;

    if (!this._recordingDest) {
      this._recordingDest = this._audioCtx.createMediaStreamDestination();
      if (this._streamAnalyser) {
        this._streamAnalyser.connect(this._recordingDest);
      }
      if (this._tabAnalyser) {
        this._tabAnalyser.connect(this._recordingDest);
      }
    }

    return this._recordingDest.stream;
  }

  // --- Live Spotify / YouTube Music Tab Sync (Zero-Echo) ---

  async startTabSync() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia) {
      if (this._onError) {
        this._onError('Tab audio capture is not supported in this browser.');
      }
      return false;
    }

    await this._ensureAudioContext();

    let displayStream = null;
    try {
      displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: true,
        audio: {
          echoCancellation: false,
          noiseSuppression: false,
          autoGainControl: false,
          suppressLocalAudioPlayback: false,
        },
      });
    } catch (err) {
      if (err && err.name !== 'AbortError' && err.name !== 'NotAllowedError' && this._onError) {
        this._onError('Could not start tab audio capture.');
      }
      return false;
    }

    const audioTracks = displayStream.getAudioTracks();
    if (audioTracks.length === 0) {
      const allTracks = displayStream.getTracks();
      for (let i = 0; i < allTracks.length; i++) {
        allTracks[i].stop();
      }
      if (this._onError) {
        this._onError(
          "No audio shared — choose your Spotify or YouTube Music tab and check 'Share tab audio'."
        );
      }
      return false;
    }

    const videoTracks = displayStream.getVideoTracks();
    for (let i = 0; i < videoTracks.length; i++) {
      videoTracks[i].stop();
    }

    this._disconnectTabSource();

    if (!this._audioEl.paused) {
      this._audioEl.pause();
    }

    this._lyricEmotion.clear();
    this._resetEnvelopes();

    const audioOnlyStream = new MediaStream(audioTracks);
    this._tabStream = audioOnlyStream;

    this._tabStreamSource = this._audioCtx.createMediaStreamSource(audioOnlyStream);
    this._tabStreamSource.connect(this._tabAnalyser);

    for (let i = 0; i < audioTracks.length; i++) {
      audioTracks[i].onended = () => {
        this.stopTabSync();
      };
    }

    this._setMode('tab-sync', null);
    if (this._onPlayStateChange) this._onPlayStateChange(true);
    return true;
  }

  _disconnectTabSource() {
    if (this._tabStreamSource) {
      try {
        this._tabStreamSource.disconnect();
      } catch {
        // Ignore already-disconnected errors
      }
      this._tabStreamSource = null;
    }

    if (this._tabStream) {
      const tracks = this._tabStream.getTracks();
      for (let i = 0; i < tracks.length; i++) {
        tracks[i].onended = null;
        tracks[i].stop();
      }
      this._tabStream = null;
    }
  }

  stopTabSync() {
    this._disconnectTabSource();

    if (this._mode === 'tab-sync') {
      this._resetEnvelopes();
      this._setMode('idle', null);
      if (this._onPlayStateChange) this._onPlayStateChange(false);
    }
  }

  // --- State Getters ---

  getMode() {
    return this._mode;
  }

  getCurrentTrack() {
    return this._currentTrack;
  }

  getTimeInfo() {
    const t = this._timeInfo;
    if (this._mode === 'stream') {
      const cur = Number.isFinite(this._audioEl.currentTime) ? this._audioEl.currentTime : 0;
      const dur =
        Number.isFinite(this._audioEl.duration) && this._audioEl.duration > 0
          ? this._audioEl.duration
          : this._currentTrack && this._currentTrack.durationSec
            ? this._currentTrack.durationSec
            : 0;
      t.currentTime = cur;
      t.duration = dur;
      t.progress = dur > 0 ? clamp(cur / dur, 0, 1) : 0;
    } else {
      t.currentTime = 0;
      t.duration = 0;
      t.progress = 0;
    }
    return t;
  }

  // --- Dynamic Musical Phrase Choreography & Emotion Analysis ---

  update(dt) {
    const safeDt = clamp(dt, 0, 0.1);
    const st = this._state;
    st.musicalBlinkTrigger = false;

    if (this._blinkCooldown > 0) this._blinkCooldown -= safeDt;
    if (this._dropLockTimer > 0) this._dropLockTimer -= safeDt;

    const streamActive = this._mode === 'stream' && !this._audioEl.paused && !this._muted;
    const tabActive = this._mode === 'tab-sync' && this._tabStream !== null;
    const activeAnalyser = this._mode === 'tab-sync' ? this._tabAnalyser : this._streamAnalyser;
    const analyzing = (streamActive || tabActive) && activeAnalyser !== null && this._audioCtx !== null;

    if (!analyzing) {
      this._zeroFftTimer = 0;

      const decay = Math.exp(-4 * safeDt);
      st.bass = st.bass * decay < 0.001 ? 0 : st.bass * decay;
      st.mids = st.mids * decay < 0.001 ? 0 : st.mids * decay;
      st.highs = st.highs * decay < 0.001 ? 0 : st.highs * decay;

      this._energyBase *= decay;
      this._vocalBase *= decay;
      this._phraseEnergy *= decay;
      this._vocalSwell *= decay;
      this._highSparkle *= decay;
      this._dynamicContrast *= decay;

      if (this._phraseEnergy < 0.001) this._phraseEnergy = 0;
      if (this._vocalSwell < 0.001) this._vocalSwell = 0;
      if (this._highSparkle < 0.001) this._highSparkle = 0;
      if (this._dynamicContrast < 0.001) this._dynamicContrast = 0;
      this._prevPhraseEnergy = this._phraseEnergy;
      this._wasActivePhrase = false;
    } else {
      const freq = this._freqData;
      activeAnalyser.getByteFrequencyData(freq);

      const binCount = freq.length;
      const binHz = this._audioCtx.sampleRate / activeAnalyser.fftSize;

      const bassStart = Math.max(1, Math.floor(20 / binHz));
      const bassEnd = Math.min(binCount - 1, Math.ceil(150 / binHz));
      const midStart = Math.min(binCount - 1, bassEnd + 1);
      const midEnd = Math.min(binCount - 1, Math.ceil(2000 / binHz));
      const highStart = Math.min(binCount - 1, midEnd + 1);
      const highEnd = Math.min(binCount - 1, Math.ceil(10000 / binHz));

      let totalSum = 0;
      for (let i = 0; i < binCount; i++) totalSum += freq[i];

      // CORS Zero-FFT Guard (Stream Mode Only)
      if (this._mode === 'stream' && !this._audioEl.paused && this._audioEl.currentTime > 0.8) {
        if (totalSum === 0) {
          this._zeroFftTimer += safeDt;
          if (this._zeroFftTimer > 1.2 && !this._corsGuardNotified) {
            this._corsGuardNotified = true;
            if (this._onError) {
              this._onError(
                'This stream blocks live audio analysis — try another track or use Sync Spotify / YT'
              );
            }
          }
        } else {
          this._zeroFftTimer = 0;
        }
      } else {
        this._zeroFftTimer = 0;
      }

      let bassSum = 0;
      for (let i = bassStart; i <= bassEnd; i++) bassSum += freq[i];
      const rawBass = bassSum / (Math.max(1, bassEnd - bassStart + 1) * 255);

      let midSum = 0;
      for (let i = midStart; i <= midEnd; i++) midSum += freq[i];
      const rawMids = midSum / (Math.max(1, midEnd - midStart + 1) * 255);

      let highSum = 0;
      for (let i = highStart; i <= highEnd; i++) highSum += freq[i];
      const rawHighs = highSum / (Math.max(1, highEnd - highStart + 1) * 255);

      // Adaptive Auto-Gain Control (AGC) per band
      const peakDecay = Math.exp(-0.4 * safeDt);
      this._peakBass = Math.max(AGC_MIN_FLOOR, rawBass, this._peakBass * peakDecay);
      this._peakMids = Math.max(AGC_MIN_FLOOR, rawMids, this._peakMids * peakDecay);
      this._peakHighs = Math.max(AGC_MIN_FLOOR, rawHighs, this._peakHighs * peakDecay);

      const normBass = clamp(rawBass / this._peakBass, 0, 1);
      const normMids = clamp(rawMids / this._peakMids, 0, 1);
      const normHighs = clamp(rawHighs / this._peakHighs, 0, 1);

      // 3-bar energy meter values
      const meterAlpha = 1 - Math.exp(-12 * safeDt);
      st.bass += (normBass - st.bass) * meterAlpha;
      st.mids += (normMids - st.mids) * meterAlpha;
      st.highs += (normHighs - st.highs) * meterAlpha;

      // Dynamic contrast against rolling baseline for full 0.0 -> 1.0 undulating waves
      const rawWave = normBass * 0.55 + normMids * 0.3 + normHighs * 0.15;
      this._energyBase += (rawWave - this._energyBase) * (1 - Math.exp(-safeDt / 2.4));
      this._vocalBase += (normMids - this._vocalBase) * (1 - Math.exp(-safeDt / 2.6));

      const dynPhrase = clamp(rawWave * 0.52 + Math.max(0, rawWave - this._energyBase) * 3.0, 0, 1);
      const dynVocal = clamp(normMids * 0.5 + Math.max(0, normMids - this._vocalBase) * 3.0, 0, 1);

      this._prevPhraseEnergy = this._phraseEnergy;
      const pAlpha =
        dynPhrase > this._phraseEnergy
          ? 1 - Math.exp(-safeDt / 0.15)
          : 1 - Math.exp(-safeDt / 0.45);
      this._phraseEnergy += (dynPhrase - this._phraseEnergy) * pAlpha;

      const vAlpha =
        dynVocal > this._vocalSwell
          ? 1 - Math.exp(-safeDt / 0.2)
          : 1 - Math.exp(-safeDt / 0.6);
      this._vocalSwell += (dynVocal - this._vocalSwell) * vAlpha;

      this._highSparkle += (normHighs - this._highSparkle) * (1 - Math.exp(-6 * safeDt));

      const instContrast = Math.abs(rawWave - this._energyBase) * 2.4;
      this._dynamicContrast += (instContrast - this._dynamicContrast) * (1 - Math.exp(-3 * safeDt));

      // Musical phrase blink trigger on drops into quiet dips/rests
      if (this._phraseEnergy > 0.44 || this._vocalSwell > 0.44) {
        this._wasActivePhrase = true;
      } else if (
        this._wasActivePhrase &&
        this._blinkCooldown <= 0 &&
        this._prevPhraseEnergy >= 0.28 &&
        this._phraseEnergy < 0.28
      ) {
        st.musicalBlinkTrigger = true;
        this._blinkCooldown = 2.0 + Math.random() * 1.5;
        this._wasActivePhrase = false;
      }
    }

    st.phraseEnergy = this._phraseEnergy;
    st.rhythmSwell = Math.max(st.bass, this._phraseEnergy);
    st.vocalSwell = this._vocalSwell;
    st.highSparkle = this._highSparkle;

    // Resolve active lyric + emotion
    const manualMood = this._lyricEmotion.getManualMood();
    let activeEmotion = 'neutral';
    let lyricLine = '';

    if (this._mode === 'stream' && !this._audioEl.paused) {
      const curTime = Number.isFinite(this._audioEl.currentTime) ? this._audioEl.currentTime : 0;
      const lyric = this._lyricEmotion.getActiveLyric(curTime);
      lyricLine = lyric.text;

      if (manualMood !== 'auto') {
        activeEmotion = manualMood;
      } else if (lyric.emotion && lyric.emotion !== 'neutral') {
        activeEmotion = lyric.emotion;
      } else if (analyzing) {
        activeEmotion = this._lyricEmotion.inferMusicalMood(
          st.bass,
          st.mids,
          st.highs,
          this._dynamicContrast,
          safeDt
        );
      }
    } else if (manualMood !== 'auto') {
      activeEmotion = manualMood;
    } else if (analyzing) {
      activeEmotion = this._lyricEmotion.inferMusicalMood(
        st.bass,
        st.mids,
        st.highs,
        this._dynamicContrast,
        safeDt
      );
    }

    st.isActive = analyzing || manualMood !== 'auto';
    st.isMusicPlaying = (this._mode === 'stream' && !this._audioEl.paused) || tabActive;
    st.emotion = activeEmotion;
    st.lyricLine = lyricLine;

    // Phrase-synced gaze state machine (transitions every 1.8s–4.0s or on strong drop/vocal peak)
    const pEnergy = this._phraseEnergy;
    const vSwell = this._vocalSwell;
    const hSparkle = this._highSparkle;

    const strongPeak = analyzing && pEnergy > 0.72 && this._prevPhraseEnergy <= 0.72 && this._dropLockTimer <= 0;
    this._poseTimer -= safeDt;

    if (strongPeak) {
      this._dropLockTimer = 1.2;
      this._poseTimer = 1.8 + Math.random() * 1.6;
      this._poseGazeX = 0;
      this._poseGazeY = -0.05;
    } else if (this._poseTimer <= 0) {
      this._poseTimer = 1.8 + Math.random() * 2.2;
      this._poseSide = -this._poseSide;

      if (activeEmotion === 'intense') {
        this._poseGazeX = Math.random() < 0.7 ? 0 : this._poseSide * 0.18;
        this._poseGazeY = -0.05;
      } else if (activeEmotion === 'romantic') {
        this._poseGazeX = Math.random() < 0.5 ? 0 : this._poseSide * 0.25;
        this._poseGazeY = -0.04;
      } else if (activeEmotion === 'sad') {
        this._poseGazeX = this._poseSide * 0.55;
        this._poseGazeY = 0.35;
      } else if (activeEmotion === 'dreamy') {
        this._poseGazeX = this._poseSide * 0.42;
        this._poseGazeY = -0.26;
      } else if (activeEmotion === 'upbeat') {
        this._poseGazeX = this._poseSide * 0.65;
        this._poseGazeY = -0.15;
      } else {
        // Neutral active music still glides expressively across phrases
        this._poseGazeX = pEnergy > 0.6 ? 0 : this._poseSide * 0.48;
        this._poseGazeY = pEnergy > 0.6 ? -0.05 : 0.1;
      }
    }

    // Build unmistakable facial acting targets from emotion + dynamic phrase envelopes
    let tgtGazeX = st.isActive ? this._poseGazeX : 0;
    let tgtGazeY = st.isActive ? this._poseGazeY : 0;
    let tgtLidRelax = 0;
    let tgtEyeSmile = 0;
    let tgtInnerBrowSad = 0;
    let tgtBrowLift = 0;
    let tgtEyeWide = 0;
    let tgtBlinkSpeed = 1.0;
    let tgtPupilBoost = clamp(pEnergy * 0.9, 0, 1);
    let tgtCatchlightBoost = clamp(hSparkle * 0.9, 0, 1);
    let tgtHairSway = analyzing ? clamp(vSwell * 0.65 + pEnergy * 0.45, 0, 1) : 0;

    if (activeEmotion === 'intense') {
      tgtEyeWide = clamp(0.35 + pEnergy * 0.3, 0, 0.75);
      tgtBrowLift = clamp(0.4 + vSwell * 0.35, 0, 0.85);
      tgtLidRelax = 0;
      tgtBlinkSpeed = 1.05;
      tgtPupilBoost = clamp(0.3 + pEnergy * 0.7, 0, 1);
    } else if (activeEmotion === 'romantic') {
      tgtEyeSmile = clamp(0.45 + vSwell * 0.35, 0, 0.85);
      tgtLidRelax = clamp((0.25 + vSwell * 0.2) * (1 - pEnergy * 0.35), 0, 0.55);
      tgtBrowLift = clamp(vSwell * 0.28, 0, 0.5);
      tgtBlinkSpeed = 0.85;
      tgtPupilBoost = clamp(0.25 + pEnergy * 0.65, 0, 1);
    } else if (activeEmotion === 'sad') {
      tgtLidRelax = clamp((0.45 + (1 - pEnergy) * 0.2) * (1 - pEnergy * 0.2), 0, 0.68);
      tgtInnerBrowSad = clamp(0.55 + vSwell * 0.3, 0, 0.9);
      tgtBlinkSpeed = 0.6;
    } else if (activeEmotion === 'dreamy') {
      tgtLidRelax = clamp(0.42 + (1 - pEnergy) * 0.22, 0, 0.65);
      tgtEyeSmile = clamp(0.15 + vSwell * 0.2, 0, 0.45);
      tgtBrowLift = clamp(0.15 + vSwell * 0.2, 0, 0.45);
      tgtBlinkSpeed = 0.62;
    } else if (activeEmotion === 'upbeat') {
      tgtEyeSmile = clamp(0.4 + vSwell * 0.35, 0, 0.8);
      tgtBrowLift = clamp(0.28 + pEnergy * 0.38, 0, 0.75);
      tgtEyeWide = clamp(pEnergy * 0.45, 0, 0.55);
      tgtBlinkSpeed = 1.18;
    } else if (analyzing) {
      // Neutral active track still expresses peaks, vocal warmth & dreamy dips
      if (pEnergy > 0.62) {
        tgtEyeWide = clamp((pEnergy - 0.5) * 0.9, 0, 0.55);
        tgtBrowLift = clamp(pEnergy * 0.55, 0, 0.65);
      } else {
        tgtLidRelax = clamp(vSwell * 0.42, 0, 0.5);
        tgtEyeSmile = clamp(vSwell * 0.45, 0, 0.55);
      }
    }

    // Smooth responsive transitions (no double-dampening)
    const emoAlpha = st.isActive ? 1 - Math.exp(-5.5 * safeDt) : 1 - Math.exp(-4.0 * safeDt);
    st.gazeBiasX += (tgtGazeX - st.gazeBiasX) * emoAlpha;
    st.gazeBiasY += (tgtGazeY - st.gazeBiasY) * emoAlpha;
    st.upperLidRelax += (tgtLidRelax - st.upperLidRelax) * emoAlpha;
    st.eyeSmile += (tgtEyeSmile - st.eyeSmile) * emoAlpha;
    st.innerBrowSad += (tgtInnerBrowSad - st.innerBrowSad) * emoAlpha;
    st.browLift += (tgtBrowLift - st.browLift) * emoAlpha;
    st.eyeWide += (tgtEyeWide - st.eyeWide) * emoAlpha;
    st.blinkSpeed += (tgtBlinkSpeed - st.blinkSpeed) * emoAlpha;
    st.hairSway += (tgtHairSway - st.hairSway) * emoAlpha;

    const pupilAlpha = 1 - Math.exp(-8.5 * safeDt);
    st.pupilBoost += (tgtPupilBoost - st.pupilBoost) * pupilAlpha;
    st.catchlightBoost += (tgtCatchlightBoost - st.catchlightBoost) * pupilAlpha;

    if (!st.isActive) {
      if (Math.abs(st.gazeBiasX) < 0.001) st.gazeBiasX = 0;
      if (Math.abs(st.gazeBiasY) < 0.001) st.gazeBiasY = 0;
      if (st.upperLidRelax < 0.001) st.upperLidRelax = 0;
      if (st.eyeSmile < 0.001) st.eyeSmile = 0;
      if (st.innerBrowSad < 0.001) st.innerBrowSad = 0;
      if (st.browLift < 0.001) st.browLift = 0;
      if (st.eyeWide < 0.001) st.eyeWide = 0;
      if (st.pupilBoost < 0.001) st.pupilBoost = 0;
      if (st.catchlightBoost < 0.001) st.catchlightBoost = 0;
      if (st.hairSway < 0.001) st.hairSway = 0;
    }

    // Smooth ink color mood transition relative to active theme palette
    const rgb = this._themePaletteRgb[activeEmotion] || this._themePaletteRgb.neutral;
    const colorAlpha = 1 - Math.exp(-2.2 * safeDt);
    this._curR += (rgb[0] - this._curR) * colorAlpha;
    this._curG += (rgb[1] - this._curG) * colorAlpha;
    this._curB += (rgb[2] - this._curB) * colorAlpha;

    const qr = Math.round(this._curR);
    const qg = Math.round(this._curG);
    const qb = Math.round(this._curB);
    if (qr !== this._lastQuantR || qg !== this._lastQuantG || qb !== this._lastQuantB) {
      this._lastQuantR = qr;
      this._lastQuantG = qg;
      this._lastQuantB = qb;
      this._cachedInkColor = rgbToHex(qr, qg, qb);
    }
    st.inkColor = this._cachedInkColor;

    return st;
  }

  destroy() {
    this._lyricEmotion.clear();
    this.stopTabSync();
    this._audioEl.removeEventListener('play', this._onAudioPlay);
    this._audioEl.removeEventListener('pause', this._onAudioPause);
    this._audioEl.removeEventListener('error', this._onAudioError);
    this._audioEl.pause();
    this._audioEl.removeAttribute('src');
    this._audioEl.load();

    if (this._mediaSource) {
      try {
        this._mediaSource.disconnect();
      } catch {
        // ignore
      }
      this._mediaSource = null;
    }
    if (this._streamAnalyser) {
      try {
        this._streamAnalyser.disconnect();
      } catch {
        // ignore
      }
      this._streamAnalyser = null;
    }
    if (this._userGainNode) {
      try {
        this._userGainNode.disconnect();
      } catch {
        // ignore
      }
      this._userGainNode = null;
    }
    if (this._tabAnalyser) {
      try {
        this._tabAnalyser.disconnect();
      } catch {
        // ignore
      }
      this._tabAnalyser = null;
    }
    if (this._silentGainNode) {
      try {
        this._silentGainNode.disconnect();
      } catch {
        // ignore
      }
      this._silentGainNode = null;
    }
    if (this._recordingDest) {
      try {
        this._recordingDest.disconnect();
      } catch {
        // ignore
      }
      this._recordingDest = null;
    }
    if (this._audioCtx) {
      this._audioCtx.close().catch(() => {});
      this._audioCtx = null;
    }
  }
}
