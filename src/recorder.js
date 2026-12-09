function pad2(n) {
  return n < 10 ? `0${n}` : String(n);
}

function formatTimestamp(date = new Date()) {
  const y = date.getFullYear();
  const m = pad2(date.getMonth() + 1);
  const d = pad2(date.getDate());
  const hh = pad2(date.getHours());
  const mm = pad2(date.getMinutes());
  const ss = pad2(date.getSeconds());
  return `${y}${m}${d}-${hh}${mm}${ss}`;
}

function triggerDownload(blob, filename) {
  if (!blob) return false;
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return true;
}

export function isRecordingSupported() {
  return (
    typeof MediaRecorder !== 'undefined' &&
    typeof HTMLCanvasElement !== 'undefined' &&
    typeof HTMLCanvasElement.prototype.captureStream === 'function'
  );
}

/**
 * Exports the live ASCII canvas directly to a PNG file download.
 */
export function captureSnapshot(canvas) {
  return new Promise((resolve) => {
    if (!canvas || typeof canvas.toBlob !== 'function') {
      resolve(false);
      return;
    }
    canvas.toBlob((blob) => {
      if (!blob) {
        resolve(false);
        return;
      }
      const ok = triggerDownload(blob, `ascii-eyes-${formatTimestamp()}.png`);
      resolve(ok);
    }, 'image/png');
  });
}

function pickSupportedMimeType(hasAudio) {
  if (typeof MediaRecorder === 'undefined' || typeof MediaRecorder.isTypeSupported !== 'function') {
    return '';
  }
  const candidates = hasAudio
    ? [
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4;codecs=avc1.640028,mp4a.40.2',
        'video/mp4;codecs=h264,aac',
        'video/mp4',
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm',
      ]
    : [
        'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
        'video/mp4;codecs=avc1.640028,mp4a.40.2',
        'video/mp4;codecs=h264,aac',
        'video/mp4',
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
      ];

  for (let i = 0; i < candidates.length; i++) {
    if (MediaRecorder.isTypeSupported(candidates[i])) {
      return candidates[i];
    }
  }
  return '';
}

function getFormatFromMime(mimeType) {
  return typeof mimeType === 'string' && mimeType.toLowerCase().includes('mp4') ? 'mp4' : 'webm';
}

export class CanvasRecorder {
  constructor() {
    this._mediaRecorder = null;
    this._canvasStream = null;
    this._chunks = [];
    this._mimeType = '';
    this._recording = false;
    this._startTimeMs = 0;
    this._onStopCallback = null;
    this._discardOnStop = false;
  }

  isRecording() {
    return this._recording;
  }

  getElapsedSec() {
    if (!this._recording) return 0;
    return Math.max(0, (performance.now() - this._startTimeMs) / 1000);
  }

  start(canvas, audioStream = null, onStopped = null) {
    if (this._recording || !canvas || !isRecordingSupported()) {
      return false;
    }

    let canvasStream = null;
    try {
      canvasStream = canvas.captureStream(60);
    } catch {
      return false;
    }

    const videoTracks = canvasStream.getVideoTracks();
    const audioTracks = audioStream ? audioStream.getAudioTracks() : [];
    const hasAudio = audioTracks.length > 0;
    const combinedTracks = hasAudio ? [...videoTracks, ...audioTracks] : [...videoTracks];
    const recordStream = new MediaStream(combinedTracks);

    const mimeType = pickSupportedMimeType(hasAudio);
    const options = mimeType
      ? { mimeType, videoBitsPerSecond: 10_000_000 }
      : { videoBitsPerSecond: 10_000_000 };

    let recorder = null;
    try {
      recorder = new MediaRecorder(recordStream, options);
    } catch {
      try {
        recorder = new MediaRecorder(recordStream);
      } catch {
        for (let i = 0; i < videoTracks.length; i++) videoTracks[i].stop();
        return false;
      }
    }

    this._chunks = [];
    this._canvasStream = canvasStream;
    this._mediaRecorder = recorder;
    this._mimeType = recorder.mimeType || mimeType || 'video/webm';
    this._format = getFormatFromMime(this._mimeType);
    this._recording = true;
    this._discardOnStop = false;
    this._startTimeMs = performance.now();
    this._onStopCallback = typeof onStopped === 'function' ? onStopped : null;

    recorder.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        this._chunks.push(e.data);
      }
    };

    recorder.onstop = () => {
      const shouldSave = !this._discardOnStop && this._chunks.length > 0;
      const format = this._format || getFormatFromMime(this._mimeType);
      const blob = shouldSave ? new Blob(this._chunks, { type: this._mimeType }) : null;
      this._cleanupStreams();

      let saved = false;
      if (blob) {
        saved = triggerDownload(blob, `ascii-eyes-reel-${formatTimestamp()}.${format}`);
      }

      const cb = this._onStopCallback;
      this._onStopCallback = null;
      if (cb) cb(saved, format);
    };

    recorder.onerror = () => {
      this._discardOnStop = true;
      const format = this._format || getFormatFromMime(this._mimeType);
      this._cleanupStreams();
      const cb = this._onStopCallback;
      this._onStopCallback = null;
      if (cb) cb(false, format);
    };

    try {
      recorder.start(250);
    } catch {
      this._cleanupStreams();
      return false;
    }

    return true;
  }

  stop() {
    if (!this._recording || !this._mediaRecorder) return false;
    this._recording = false;
    try {
      if (this._mediaRecorder.state !== 'inactive') {
        this._mediaRecorder.stop();
      } else {
        this._cleanupStreams();
      }
    } catch {
      this._cleanupStreams();
    }
    return true;
  }

  stopIfRecording() {
    if (!this._recording) return;
    this._discardOnStop = true;
    this.stop();
  }

  _cleanupStreams() {
    this._recording = false;
    if (this._canvasStream) {
      const tracks = this._canvasStream.getTracks();
      for (let i = 0; i < tracks.length; i++) {
        tracks[i].stop();
      }
      this._canvasStream = null;
    }
    this._mediaRecorder = null;
    this._chunks = [];
  }
}
