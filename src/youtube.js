// YouTube för karaoke: titel via oEmbed (ingen nyckel behövs) och sökning via YouTube Data API
// om miljövariabeln YOUTUBE_API_KEY finns. Utan nyckel klistrar man in länkar från YouTube-appen.
const { parseVideoId } = require('./karaoke');

const CACHE_MS = 6 * 60 * 60 * 1000;

const REGION = 'SE';

function createYouTube({ apiKey = process.env.YOUTUBE_API_KEY, fetchImpl = globalThis.fetch, now = Date.now, region = REGION } = {}) {
  const cache = new Map();
  // Videor som tv:n inte fick spela. Visas inte i sökningen igen så länge servern är igång.
  const blocked = new Set();
  const markBlocked = (id) => {
    if (id) blocked.add(id);
  };
  const cached = async (key, fn) => {
    const hit = cache.get(key);
    if (hit && now() - hit.at < CACHE_MS) return hit.value;
    const value = await fn();
    cache.set(key, { at: now(), value });
    if (cache.size > 500) cache.delete(cache.keys().next().value);
    return value;
  };

  // Titel och kanal för en video. embeddable = false om videon inte får spelas på andra sajter.
  function video(input) {
    const id = parseVideoId(input);
    if (!id) return Promise.resolve({ error: 'Det där ser inte ut som en YouTube-länk.' });
    if (blocked.has(id)) return Promise.resolve({ videoId: id, title: '', embeddable: false });
    return cached(`v:${id}`, async () => {
      const url = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(`https://www.youtube.com/watch?v=${id}`)}`;
      try {
        const res = await fetchImpl(url, { signal: AbortSignal.timeout(6000) });
        if (res.status === 401 || res.status === 403) return { videoId: id, title: '', embeddable: false };
        if (res.status === 404 || res.status === 400) return { error: 'Hittar ingen video med den länken.' };
        if (!res.ok) return { videoId: id, title: '', embeddable: null };
        const data = await res.json();
        return { videoId: id, title: String(data.title || ''), channel: String(data.author_name || ''), embeddable: true };
      } catch (e) {
        // Nätverksfel: släpp igenom länken utan titel.
        return { videoId: id, title: '', embeddable: null };
      }
    });
  }

  async function search(q) {
    const query = String(q || '').trim().slice(0, 80);
    if (!apiKey) return { error: 'Sökning är inte påslagen. Klistra in en länk från YouTube i stället.', noKey: true };
    if (!query) return { results: [] };
    const full = /karaoke|lyrics|text/i.test(query) ? query : `${query} karaoke`;
    const found = await cached(`s:${full.toLowerCase()}`, async () => {
      const params = new URLSearchParams({
        part: 'snippet',
        type: 'video',
        videoEmbeddable: 'true',
        videoSyndicated: 'true',
        regionCode: region,
        maxResults: '20',
        safeSearch: 'moderate',
        q: full,
        key: apiKey,
      });
      try {
        const res = await fetchImpl(`https://www.googleapis.com/youtube/v3/search?${params}`, { signal: AbortSignal.timeout(8000) });
        if (!res.ok) return { error: res.status === 403 ? 'YouTube-sökningen har nått dagens gräns. Klistra in en länk i stället.' : 'Sökningen misslyckades.' };
        const data = await res.json();
        const results = (data.items || [])
          .filter((it) => it.id && it.id.videoId)
          .map((it) => ({
            videoId: it.id.videoId,
            title: decodeEntities(it.snippet.title || ''),
            channel: decodeEntities(it.snippet.channelTitle || ''),
            thumb: (it.snippet.thumbnails && it.snippet.thumbnails.default && it.snippet.thumbnails.default.url) || `https://i.ytimg.com/vi/${it.id.videoId}/default.jpg`,
          }));
        return { results: await playable(results) };
      } catch (e) {
        return { error: 'Sökningen misslyckades.' };
      }
    });
    if (found.error) return found;
    return { results: found.results.filter((r) => !blocked.has(r.videoId)).slice(0, 10) };
  }

  // Sökningens filter räcker inte alltid. Fråga YouTube om varje video (kostar bara 1 enhet av kvoten)
  // och släng de som inte får bäddas in, är spärrade i Sverige eller åldersbegränsade (de går inte att bädda in).
  async function playable(results) {
    if (!results.length) return results;
    const params = new URLSearchParams({ part: 'status,contentDetails', id: results.map((r) => r.videoId).join(','), key: apiKey });
    let items;
    try {
      const res = await fetchImpl(`https://www.googleapis.com/youtube/v3/videos?${params}`, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return results;
      items = (await res.json()).items || [];
    } catch (e) {
      return results;
    }
    const ok = new Set(items.filter((it) => {
      const st = it.status || {};
      const cd = it.contentDetails || {};
      const rr = cd.regionRestriction || {};
      if (st.embeddable === false || (st.privacyStatus && st.privacyStatus !== 'public')) return false;
      if (Array.isArray(rr.blocked) && rr.blocked.includes(region)) return false;
      if (Array.isArray(rr.allowed) && !rr.allowed.includes(region)) return false;
      if (cd.contentRating && cd.contentRating.ytRating === 'ytAgeRestricted') return false;
      return true;
    }).map((it) => it.id));
    return results.filter((r) => ok.has(r.videoId));
  }

  return { video, search, markBlocked, isBlocked: (id) => blocked.has(id), canSearch: !!apiKey };
}

function decodeEntities(s) {
  return s.replace(/&(amp|lt|gt|quot|#39|#x27);/g, (m, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", '#x27': "'" })[e]);
}

module.exports = { createYouTube };
