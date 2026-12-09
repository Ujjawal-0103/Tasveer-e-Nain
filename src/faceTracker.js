import { FilesetResolver, FaceLandmarker } from '@mediapipe/tasks-vision';

const WASM_ROOT = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@latest/wasm';
const MODEL_ASSET_PATH =
  'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

const DETECT_INTERVAL_MS = 30;
const NO_FACE_TIMEOUT_MS = 1500;
const DEADZONE = 0.04;
const MIRROR_GAIN = 1.85;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

function applyDeadzone(v, dz) {
  if (v > dz) return v - dz;
  if (v < -dz) return v + dz;
  return 0;
}

function mapCameraError(err) {
  const name = err && err.name ? err.name : '';
  if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
    return 'Webcam permission denied';
  }
  if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
    return 'No webcam detected';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError') {
    return 'Webcam is in use by another app';
  }
  if (err && err.message) {
    return err.message;
  }
  return 'Unable to start webcam tracking';
}

export class FaceTracker {
  constructor() {
    this._mode = 'mirror'; // 'mirror' | 'contact'
    this._running = false;
    this._sessionId = 0;

    this._faceLandmarker = null;
    this._landmarkerPromise = null;

    this._stream = null;
    this._video = document.createElement('video');
    this._video.playsInline = true;
    this._video.muted = true;
    this._video.autoplay = true;

    this._previewEl = null;

    this._status = 'idle';
    this._statusCallback = null;

    this._lastVideoTime = -1;
    this._lastDetectMs = 0;
    this._lastTimestampMs = 0;
    this._lastFaceSeenMs = 0;

    this._rawGazeX = 0;
    this._rawGazeY = 0;
    this._neutralX = 0;
    this._neutralY = 0;

    // Single pre-allocated reusable state object (zero per-frame allocations)
    this._state = {
      hasFace: false,
      gazeX: 0,
      gazeY: 0,
      blinkLeft: 0,
      blinkRight: 0,
      browLift: 0,
      eyeWide: 0,
      useAutonomousBlink: false,
    };
  }

  onStatusChange(callback) {
    this._statusCallback = typeof callback === 'function' ? callback : null;
  }

  _emitStatus(status, message = '') {
    this._status = status;
    if (this._statusCallback) {
      this._statusCallback(status, message);
    }
  }

  setMode(mode) {
    if (mode === 'mirror' || mode === 'contact') {
      this._mode = mode;
    }
  }

  getMode() {
    return this._mode;
  }

  isRunning() {
    return this._running;
  }

  recenter() {
    this._neutralX = this._rawGazeX;
    this._neutralY = this._rawGazeY;
  }

  attachPreview(videoEl) {
    this._previewEl = videoEl || null;
    if (this._previewEl && this._stream) {
      this._previewEl.srcObject = this._stream;
      this._previewEl.play().catch(() => {});
    }
  }

  detachPreview(videoEl) {
    const target = videoEl || this._previewEl;
    if (target) {
      target.srcObject = null;
    }
    if (!videoEl || videoEl === this._previewEl) {
      this._previewEl = null;
    }
  }

  async _ensureLandmarker() {
    if (this._faceLandmarker) return this._faceLandmarker;
    if (this._landmarkerPromise) return this._landmarkerPromise;

    this._landmarkerPromise = (async () => {
      const vision = await FilesetResolver.forVisionTasks(WASM_ROOT);
      let landmarker = null;
      try {
        landmarker = await FaceLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: MODEL_ASSET_PATH,
            delegate: 'GPU',
          },
          runningMode: 'VIDEO',
          numFaces: 1,
          outputFaceBlendshapes: true,
        });
      } catch {
        landmarker = await FaceLandmarker.createFromOptions(vision, {
          baseOptions: {
            modelAssetPath: MODEL_ASSET_PATH,
            delegate: 'CPU',
          },
          runningMode: 'VIDEO',
          numFaces: 1,
          outputFaceBlendshapes: true,
        });
      }
      this._faceLandmarker = landmarker;
      return landmarker;
    })();

    try {
      return await this._landmarkerPromise;
    } catch (err) {
      this._landmarkerPromise = null;
      throw err;
    }
  }

  async _waitForVideoReady(video, sessionId) {
    if (video.videoWidth > 0 && video.readyState >= 2) return;
    await new Promise((resolve, reject) => {
      let done = false;
      const cleanup = () => {
        video.removeEventListener('loadeddata', onReady);
        video.removeEventListener('loadedmetadata', onReady);
        video.removeEventListener('error', onError);
      };
      const onReady = () => {
        if (done) return;
        if (video.videoWidth > 0) {
          done = true;
          cleanup();
          resolve();
        }
      };
      const onError = () => {
        if (done) return;
        done = true;
        cleanup();
        reject(new Error('Webcam video stream failed to initialize'));
      };
      video.addEventListener('loadeddata', onReady);
      video.addEventListener('loadedmetadata', onReady);
      video.addEventListener('error', onError);

      // Guard if metadata already loaded before listener registration
      if (sessionId !== this._sessionId || video.videoWidth > 0) {
        done = true;
        cleanup();
        resolve();
      }
    });
  }

  async start() {
    const sessionId = ++this._sessionId;
    this._emitStatus('loading', 'Starting webcam & loading face tracker...');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      this._emitStatus('error', 'Webcam API is unavailable in this browser');
      return false;
    }

    let stream = null;
    try {
      const [landmarker, mediaStream] = await Promise.all([
        this._ensureLandmarker(),
        navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 640 },
            height: { ideal: 480 },
            facingMode: 'user',
          },
          audio: false,
        }),
      ]);
      stream = mediaStream;
      void landmarker;

      // Session abort guard: stop() was called while awaiting camera or WASM
      if (sessionId !== this._sessionId) {
        const tracks = stream.getTracks();
        for (let i = 0; i < tracks.length; i++) {
          tracks[i].stop();
        }
        return false;
      }

      this._stream = stream;
      this._video.srcObject = stream;
      await this._video.play();
      await this._waitForVideoReady(this._video, sessionId);

      if (sessionId !== this._sessionId) {
        const tracks = stream.getTracks();
        for (let i = 0; i < tracks.length; i++) {
          tracks[i].stop();
        }
        this._video.srcObject = null;
        this._stream = null;
        return false;
      }

      if (this._previewEl) {
        this._previewEl.srcObject = stream;
        this._previewEl.play().catch(() => {});
      }

      this._lastVideoTime = -1;
      this._lastDetectMs = 0;
      this._lastFaceSeenMs = performance.now();
      this._state.hasFace = false;
      this._running = true;
      this._emitStatus('loading', 'Looking for face...');
      return true;
    } catch (err) {
      if (stream) {
        const tracks = stream.getTracks();
        for (let i = 0; i < tracks.length; i++) {
          tracks[i].stop();
        }
      }
      if (sessionId === this._sessionId) {
        this._running = false;
        this._stream = null;
        this._video.srcObject = null;
        this._emitStatus('error', mapCameraError(err));
      }
      return false;
    }
  }

  stop() {
    this._sessionId++;
    this._running = false;

    if (this._stream) {
      const tracks = this._stream.getTracks();
      for (let i = 0; i < tracks.length; i++) {
        tracks[i].stop();
      }
      this._stream = null;
    }

    this._video.srcObject = null;
    if (this._previewEl) {
      this._previewEl.srcObject = null;
    }

    this._lastVideoTime = -1;
    this._lastDetectMs = 0;
    this._lastFaceSeenMs = 0;

    const st = this._state;
    st.hasFace = false;
    st.gazeX = 0;
    st.gazeY = 0;
    st.blinkLeft = 0;
    st.blinkRight = 0;
    st.browLift = 0;
    st.eyeWide = 0;
    st.useAutonomousBlink = false;

    this._emitStatus('idle', 'Webcam off');
  }

  update(nowMs) {
    const st = this._state;
    if (
      !this._running ||
      !this._faceLandmarker ||
      this._video.readyState < 2 ||
      this._video.videoWidth === 0
    ) {
      return st;
    }

    const currentTime = this._video.currentTime;
    if (currentTime === this._lastVideoTime || nowMs - this._lastDetectMs < DETECT_INTERVAL_MS) {
      return st;
    }

    this._lastVideoTime = currentTime;
    this._lastDetectMs = nowMs;

    const ts = Math.max(Math.floor(nowMs), this._lastTimestampMs + 1);
    this._lastTimestampMs = ts;

    let results = null;
    try {
      results = this._faceLandmarker.detectForVideo(this._video, ts);
    } catch {
      return st;
    }

    const hasBlendshapes =
      results && results.faceBlendshapes && results.faceBlendshapes.length > 0;
    const hasLandmarks =
      results && results.faceLandmarks && results.faceLandmarks.length > 0;

    if (!hasBlendshapes || !hasLandmarks) {
      if (nowMs - this._lastFaceSeenMs > NO_FACE_TIMEOUT_MS) {
        st.hasFace = false;
        if (this._status !== 'no-face') {
          this._emitStatus('no-face', 'No face detected');
        }
      }
      return st;
    }

    this._lastFaceSeenMs = nowMs;
    st.hasFace = true;
    if (this._status !== 'tracking') {
      this._emitStatus('tracking', 'Tracking live face');
    }

    // Parse required blendshapes in a single lightweight loop (zero allocations)
    const cats = results.faceBlendshapes[0].categories;
    let eyeLookInLeft = 0;
    let eyeLookOutLeft = 0;
    let eyeLookInRight = 0;
    let eyeLookOutRight = 0;
    let eyeLookUpLeft = 0;
    let eyeLookUpRight = 0;
    let eyeLookDownLeft = 0;
    let eyeLookDownRight = 0;
    let eyeBlinkLeft = 0;
    let eyeBlinkRight = 0;
    let browInnerUp = 0;
    let eyeWideLeft = 0;
    let eyeWideRight = 0;

    for (let i = 0, len = cats.length; i < len; i++) {
      const c = cats[i];
      const name = c.categoryName;
      const score = c.score;
      if (name === 'eyeLookInLeft') eyeLookInLeft = score;
      else if (name === 'eyeLookOutLeft') eyeLookOutLeft = score;
      else if (name === 'eyeLookInRight') eyeLookInRight = score;
      else if (name === 'eyeLookOutRight') eyeLookOutRight = score;
      else if (name === 'eyeLookUpLeft') eyeLookUpLeft = score;
      else if (name === 'eyeLookUpRight') eyeLookUpRight = score;
      else if (name === 'eyeLookDownLeft') eyeLookDownLeft = score;
      else if (name === 'eyeLookDownRight') eyeLookDownRight = score;
      else if (name === 'eyeBlinkLeft') eyeBlinkLeft = score;
      else if (name === 'eyeBlinkRight') eyeBlinkRight = score;
      else if (name === 'browInnerUp') browInnerUp = score;
      else if (name === 'eyeWideLeft') eyeWideLeft = score;
      else if (name === 'eyeWideRight') eyeWideRight = score;
    }

    const rawX = (eyeLookInLeft + eyeLookOutRight - (eyeLookOutLeft + eyeLookInRight)) * 0.5;
    const rawY = (eyeLookDownLeft + eyeLookDownRight - (eyeLookUpLeft + eyeLookUpRight)) * 0.5;
    this._rawGazeX = rawX;
    this._rawGazeY = rawY;

    if (this._mode === 'mirror') {
      const dx = applyDeadzone(rawX - this._neutralX, DEADZONE);
      const dy = applyDeadzone(rawY - this._neutralY, DEADZONE);

      st.gazeX = clamp(dx * MIRROR_GAIN, -1, 1);
      st.gazeY = clamp(dy * MIRROR_GAIN, -1, 1);

      st.blinkLeft = clamp((eyeBlinkLeft - 0.12) / 0.5, 0, 1);
      st.blinkRight = clamp((eyeBlinkRight - 0.12) / 0.5, 0, 1);

      st.browLift = clamp(browInnerUp * 1.3, 0, 1);
      st.eyeWide = clamp(Math.max(eyeWideLeft, eyeWideRight) * 1.4, 0, 1);
      st.useAutonomousBlink = false;
    } else {
      const noseTip = results.faceLandmarks[0][1];
      const faceX = noseTip ? noseTip.x : 0.5;
      const faceY = noseTip ? noseTip.y : 0.5;

      st.gazeX = clamp((0.5 - faceX) * 2.4, -1, 1);
      st.gazeY = clamp((faceY - 0.5) * 2.2, -1, 1);

      st.browLift = clamp(browInnerUp * 1.15, 0, 1);
      st.eyeWide = clamp(Math.max(eyeWideLeft, eyeWideRight) * 1.2, 0, 1);
      st.useAutonomousBlink = true;
    }

    return st;
  }

  destroy() {
    this.stop();
    if (this._faceLandmarker) {
      this._faceLandmarker.close();
      this._faceLandmarker = null;
    }
    this._landmarkerPromise = null;
  }
}
