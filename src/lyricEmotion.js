const LRCLIB_SEARCH_URL = 'https://lrclib.net/api/search';
const FETCH_TIMEOUT_MS = 8000;

export const EMOTIONS = ['neutral', 'romantic', 'sad', 'intense', 'dreamy', 'upbeat'];

const LEXICONS = {
  romantic: [
    'love', 'heart', 'kiss', 'hold', 'stay', 'baby', 'close', 'touch',
    'forever', 'eyes', 'darling', 'mine', 'sweet', 'warm', 'embrace',
    'crush', 'adore', 'lover', 'belong', 'cherish',
  ],
  sad: [
    'cry', 'tears', 'tear', 'alone', 'broken', 'pain', 'gone', 'hurt',
    'miss', 'goodbye', 'empty', 'fade', 'rain', 'cold', 'dark', 'sorry',
    'lost', 'drown', 'ache', 'leave', 'fall', 'lonely', 'sorrow',
  ],
  intense: [
    'fire', 'burn', 'need', 'want', 'soul', 'scream', 'wild', 'alive',
    'night', 'run', 'fight', 'power', 'break', 'storm', 'thunder',
    'rise', 'edge', 'rush', 'desire', 'blood', 'fierce',
  ],
  dreamy: [
    'dream', 'sky', 'stars', 'star', 'float', 'breath', 'breathe', 'quiet',
    'sleep', 'drift', 'slow', 'cloud', 'moon', 'soft', 'whisper',
    'ocean', 'waves', 'glow', 'hush', 'silence', 'halo', 'mist',
  ],
  upbeat: [
    'dance', 'shine', 'smile', 'happy', 'bright', 'party', 'move', 'fly',
    'laugh', 'sun', 'gold', 'free', 'high', 'groove', 'magic', 'spark',
    'alive', 'joy', 'celebrate',
  ],
};

const EMOTION_KEYS = ['romantic', 'sad', 'intense', 'dreamy', 'upbeat'];

// Build fast lookup Sets once at startup
const LEXICON_SETS = {};
for (let i = 0; i < EMOTION_KEYS.length; i++) {
  const key = EMOTION_KEYS[i];
  LEXICON_SETS[key] = new Set(LEXICONS[key]);
}

function cleanMetadataField(str) {
  return (str || '')
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\b(feat\.?|ft\.?|featuring)\b.*$/i, ' ')
    .replace(/\s+-\s+(remaster(ed)?|radio edit|single|live|acoustic|deluxe|remix).*$/i, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreTextTokens(text, outScores) {
  outScores.romantic = 0;
  outScores.sad = 0;
  outScores.intense = 0;
  outScores.dreamy = 0;
  outScores.upbeat = 0;

  if (!text) return 0;
  const words = text.toLowerCase().match(/[a-z']+/g);
  if (!words) return 0;

  let hits = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    for (let k = 0; k < EMOTION_KEYS.length; k++) {
      const emo = EMOTION_KEYS[k];
      if (LEXICON_SETS[emo].has(w)) {
        outScores[emo] += 1;
        hits++;
      }
    }
  }
  return hits;
}

function parseLrcLines(lrcText, songNormScores, songEmotion) {
  const lines = [];
  const rawLines = lrcText.split(/\r?\n/);
  const tagRe = /\[(\d{1,3}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  const lineScores = { romantic: 0, sad: 0, intense: 0, dreamy: 0, upbeat: 0 };

  for (let i = 0; i < rawLines.length; i++) {
    const raw = rawLines[i];
    tagRe.lastIndex = 0;
    const timestamps = [];
    let match;
    while ((match = tagRe.exec(raw)) !== null) {
      const mins = parseInt(match[1], 10) || 0;
      const secs = parseInt(match[2], 10) || 0;
      const fracStr = match[3] || '0';
      const frac = parseInt(fracStr, 10) / Math.pow(10, fracStr.length);
      timestamps.push(mins * 60 + secs + frac);
    }
    if (timestamps.length === 0) continue;

    const text = raw.replace(tagRe, '').trim();
    scoreTextTokens(text, lineScores);

    // Blend line keyword hits with overall song sentiment so emotions flow naturally
    let bestEmo = songEmotion;
    let bestScore = 0;
    let totalScore = 0;
    for (let k = 0; k < EMOTION_KEYS.length; k++) {
      const emo = EMOTION_KEYS[k];
      const combined = lineScores[emo] + songNormScores[emo] * 0.45;
      totalScore += combined;
      if (combined > bestScore) {
        bestScore = combined;
        bestEmo = emo;
      }
    }

    const confidence = totalScore > 0 ? Math.min(1, bestScore / Math.max(1, totalScore * 0.55)) : 0;

    for (let t = 0; t < timestamps.length; t++) {
      lines.push({
        timeSec: timestamps[t],
        text,
        emotion: bestScore > 0.08 ? bestEmo : songEmotion,
        confidence,
      });
    }
  }

  lines.sort((a, b) => a.timeSec - b.timeSec);
  return lines;
}

export async function fetchLyrics(title, artist, durationSec = 0, externalSignal = null) {
  const cleanTitle = cleanMetadataField(title);
  const cleanArtist = cleanMetadataField(artist);
  if (!cleanTitle) {
    return { syncedLines: [], songEmotion: 'neutral', songConfidence: 0 };
  }

  const url = `${LRCLIB_SEARCH_URL}?track_name=${encodeURIComponent(cleanTitle)}&artist_name=${encodeURIComponent(cleanArtist)}`;
  const timeoutCtrl = new AbortController();
  const timer = setTimeout(() => timeoutCtrl.abort('timeout'), FETCH_TIMEOUT_MS);

  const onAbort = () => timeoutCtrl.abort('aborted');
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      return null;
    }
    externalSignal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const res = await fetch(url, { signal: timeoutCtrl.signal });
    if (!res.ok) {
      return { syncedLines: [], songEmotion: 'neutral', songConfidence: 0 };
    }

    const items = await res.json();
    if (!Array.isArray(items) || items.length === 0) {
      return { syncedLines: [], songEmotion: 'neutral', songConfidence: 0 };
    }

    // Prefer syncedLyrics with closest duration match
    let bestItem = null;
    let bestRank = -Infinity;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item) continue;
      let rank = 0;
      if (item.syncedLyrics) rank += 100;
      else if (item.plainLyrics) rank += 20;
      else continue;

      if (durationSec > 0 && Number.isFinite(item.duration)) {
        const diff = Math.abs(item.duration - durationSec);
        rank -= Math.min(40, diff);
      }
      if (rank > bestRank) {
        bestRank = rank;
        bestItem = item;
      }
    }

    if (!bestItem) {
      return { syncedLines: [], songEmotion: 'neutral', songConfidence: 0 };
    }

    const fullText = bestItem.syncedLyrics
      ? bestItem.syncedLyrics.replace(/\[\d{1,3}:\d{2}(?:\.\d{1,3})?\]/g, ' ')
      : bestItem.plainLyrics || '';

    const rawSongScores = { romantic: 0, sad: 0, intense: 0, dreamy: 0, upbeat: 0 };
    const totalHits = scoreTextTokens(fullText, rawSongScores);

    const songNormScores = { romantic: 0, sad: 0, intense: 0, dreamy: 0, upbeat: 0 };
    let songEmotion = 'neutral';
    let topVal = 0;
    if (totalHits > 0) {
      for (let k = 0; k < EMOTION_KEYS.length; k++) {
        const emo = EMOTION_KEYS[k];
        const norm = rawSongScores[emo] / totalHits;
        songNormScores[emo] = norm;
        if (norm > topVal) {
          topVal = norm;
          songEmotion = emo;
        }
      }
    }

    const syncedLines = bestItem.syncedLyrics
      ? parseLrcLines(bestItem.syncedLyrics, songNormScores, songEmotion)
      : [];

    return {
      syncedLines,
      songEmotion,
      songConfidence: totalHits > 0 ? Math.min(1, topVal * 2.2) : 0,
    };
  } catch {
    return { syncedLines: [], songEmotion: 'neutral', songConfidence: 0 };
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onAbort);
    }
  }
}

export class LyricEmotion {
  constructor() {
    this._syncedLines = [];
    this._songEmotion = 'neutral';
    this._songConfidence = 0;
    this._manualMood = 'auto';

    this._abortCtrl = null;
    this._trackToken = 0;
    this._lastLineIdx = 0;

    // 1.5s rolling musical mood fallback envelopes
    this._rollBass = 0;
    this._rollMids = 0;
    this._rollHighs = 0;
    this._rollContrast = 0;
    this._moodEvalTimer = 1.5; // evaluate immediately on first active frame, then every 1.5s
    this._inferredMood = 'neutral';

    // Pre-allocated zero-allocation return object
    this._activeOut = {
      text: '',
      emotion: 'neutral',
      confidence: 0,
    };
  }

  setManualMood(mood) {
    if (mood === 'auto' || EMOTIONS.includes(mood)) {
      this._manualMood = mood;
    }
  }

  getManualMood() {
    return this._manualMood;
  }

  hasSyncedLyrics() {
    return this._syncedLines.length > 0;
  }

  clear() {
    this._trackToken++;
    if (this._abortCtrl) {
      this._abortCtrl.abort();
      this._abortCtrl = null;
    }
    this._syncedLines = [];
    this._songEmotion = 'neutral';
    this._songConfidence = 0;
    this._lastLineIdx = 0;
    this._activeOut.text = '';
    this._activeOut.emotion = 'neutral';
    this._activeOut.confidence = 0;
  }

  async fetchForTrack(track) {
    this.clear();
    if (!track || !track.title) return;

    const token = this._trackToken;
    this._abortCtrl = new AbortController();
    const res = await fetchLyrics(
      track.title,
      track.artist || '',
      track.durationSec || 0,
      this._abortCtrl.signal
    );

    if (!res || token !== this._trackToken) return;
    this._syncedLines = res.syncedLines;
    this._songEmotion = res.songEmotion;
    this._songConfidence = res.songConfidence;
    this._lastLineIdx = 0;
  }

  getActiveLyric(currentTimeSec) {
    const out = this._activeOut;
    const lines = this._syncedLines;
    const len = lines.length;

    if (len === 0) {
      out.text = '';
      out.emotion = this._songEmotion;
      out.confidence = this._songConfidence;
      return out;
    }

    if (currentTimeSec < lines[0].timeSec) {
      this._lastLineIdx = 0;
      out.text = '';
      out.emotion = this._songEmotion;
      out.confidence = this._songConfidence;
      return out;
    }

    // Fast local pointer scan (handles forward play, loop wrap, and seeking cleanly)
    let idx = this._lastLineIdx;
    if (idx >= len || lines[idx].timeSec > currentTimeSec) {
      idx = 0;
    }
    while (idx + 1 < len && lines[idx + 1].timeSec <= currentTimeSec) {
      idx++;
    }
    this._lastLineIdx = idx;

    const line = lines[idx];
    out.text = line.text;
    out.emotion = line.emotion || this._songEmotion;
    out.confidence = line.confidence;
    return out;
  }

  inferMusicalMood(bass, mids, highs, dynamicContrast, dt) {
    const alpha = 1 - Math.exp(-dt / 1.5);
    this._rollBass += (bass - this._rollBass) * alpha;
    this._rollMids += (mids - this._rollMids) * alpha;
    this._rollHighs += (highs - this._rollHighs) * alpha;
    this._rollContrast += (dynamicContrast - this._rollContrast) * alpha;

    this._moodEvalTimer += dt;
    if (this._moodEvalTimer < 1.5) {
      return this._inferredMood;
    }
    this._moodEvalTimer = 0;

    const b = this._rollBass;
    const m = this._rollMids;
    const h = this._rollHighs;
    const c = this._rollContrast;
    const energy = b * 0.42 + m * 0.38 + h * 0.2;

    if (energy < 0.06) {
      this._inferredMood = 'neutral';
    } else if (energy > 0.46 && b > 0.42 && (h > 0.32 || c > 0.22)) {
      this._inferredMood = 'intense';
    } else if (h > 0.4 && m > 0.34 && h >= b * 0.85) {
      this._inferredMood = 'upbeat';
    } else if (m >= 0.32 && b >= 0.2 && b <= 0.68 && m >= h * 0.95) {
      this._inferredMood = 'romantic';
    } else if (energy < 0.38 && b + m * 0.5 > h * 1.45) {
      this._inferredMood = 'sad';
    } else {
      this._inferredMood = 'dreamy';
    }

    return this._inferredMood;
  }
}
