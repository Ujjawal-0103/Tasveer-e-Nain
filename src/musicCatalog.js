const AUDIUS_BASE = 'https://api.audius.co/v1';
const ITUNES_BASE = 'https://itunes.apple.com/search';
const REQUEST_TIMEOUT_MS = 10000;

async function fetchJsonWithTimeout(url, externalSignal) {
  const timeoutCtrl = new AbortController();
  const timer = setTimeout(() => timeoutCtrl.abort('timeout'), REQUEST_TIMEOUT_MS);

  const onExternalAbort = () => timeoutCtrl.abort('aborted');
  if (externalSignal) {
    if (externalSignal.aborted) {
      clearTimeout(timer);
      return { ok: false, aborted: true, data: null, error: null };
    }
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const res = await fetch(url, { signal: timeoutCtrl.signal });
    if (!res.ok) {
      return {
        ok: false,
        aborted: false,
        data: null,
        error: `Music service returned ${res.status}. Please try again.`,
      };
    }
    const json = await res.json();
    return { ok: true, aborted: false, data: json, error: null };
  } catch (err) {
    if (externalSignal && externalSignal.aborted) {
      return { ok: false, aborted: true, data: null, error: null };
    }
    if (err && err.name === 'AbortError') {
      return {
        ok: false,
        aborted: false,
        data: null,
        error: 'Request timed out — check your connection and try again.',
      };
    }
    return {
      ok: false,
      aborted: false,
      data: null,
      error: 'Could not reach music service — check your connection or use Sync Spotify / YT.',
    };
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function normalizeAudiusTrack(track) {
  const artwork =
    (track.artwork && (track.artwork['150x150'] || track.artwork['480x480'] || track.artwork['1000x1000'])) ||
    '';
  return {
    id: String(track.id),
    source: 'audius',
    title: track.title || 'Untitled Track',
    artist: (track.user && track.user.name) || 'Unknown Artist',
    artwork,
    durationSec: Number.isFinite(track.duration) ? Math.max(0, Math.round(track.duration)) : 0,
    streamUrl: `${AUDIUS_BASE}/tracks/${encodeURIComponent(track.id)}/stream?app_name=AsciiEyes`,
    isPreview: false,
  };
}

export async function fetchTrendingAudius(limit = 15, signal = null) {
  const url = `${AUDIUS_BASE}/tracks/trending?limit=${limit}&app_name=AsciiEyes`;
  const res = await fetchJsonWithTimeout(url, signal);
  if (!res.ok) {
    return { tracks: [], error: res.error, aborted: res.aborted };
  }
  const rawList = Array.isArray(res.data && res.data.data) ? res.data.data : [];
  const tracks = rawList.filter((t) => t && t.id).map(normalizeAudiusTrack);
  return { tracks, error: null, aborted: false };
}

export async function searchAudius(query, limit = 15, signal = null) {
  const trimmed = (query || '').trim();
  if (!trimmed) {
    return fetchTrendingAudius(limit, signal);
  }
  const url = `${AUDIUS_BASE}/tracks/search?query=${encodeURIComponent(trimmed)}&limit=${limit}&app_name=AsciiEyes`;
  const res = await fetchJsonWithTimeout(url, signal);
  if (!res.ok) {
    return { tracks: [], error: res.error, aborted: res.aborted };
  }
  const rawList = Array.isArray(res.data && res.data.data) ? res.data.data : [];
  const tracks = rawList.filter((t) => t && t.id).map(normalizeAudiusTrack);
  return { tracks, error: null, aborted: false };
}

export async function searchItunes(query, limit = 15, signal = null) {
  const trimmed = (query || '').trim() || 'top hits';
  const url = `${ITUNES_BASE}?term=${encodeURIComponent(trimmed)}&media=music&entity=song&limit=${limit}`;
  const res = await fetchJsonWithTimeout(url, signal);
  if (!res.ok) {
    return { tracks: [], error: res.error, aborted: res.aborted };
  }
  const rawList = Array.isArray(res.data && res.data.results) ? res.data.results : [];
  const tracks = rawList
    .filter((item) => item && item.previewUrl)
    .map((item) => ({
      id: String(item.trackId),
      source: 'itunes',
      title: item.trackName || 'Untitled Track',
      artist: item.artistName || 'Unknown Artist',
      artwork: item.artworkUrl100 || item.artworkUrl60 || '',
      durationSec: 30,
      streamUrl: item.previewUrl,
      isPreview: true,
    }));
  return { tracks, error: null, aborted: false };
}
