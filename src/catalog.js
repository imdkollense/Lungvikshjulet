// Karaoke: färdig låtlista med kategorier (questions/karaoke.json).
// En låt kan ha ett fast `videoId`. Annars letar servern upp en spelbar karaokeversion på YouTube
// första gången låten väljs, och kommer ihåg den så länge servern är igång.
const fs = require('fs');
const path = require('path');

const CATALOG_FILE = path.join(__dirname, '..', 'questions', 'karaoke.json');
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

function validateCatalog(data) {
  const errors = [];
  if (!data || !Array.isArray(data.categories) || !Array.isArray(data.songs)) return ['karaoke.json måste ha categories och songs'];
  const cats = new Set();
  for (const c of data.categories) {
    if (!c || typeof c.id !== 'string' || typeof c.name !== 'string') errors.push(`kategori ${c && c.id}: saknar id eller name`);
    else if (cats.has(c.id)) errors.push(`kategori ${c.id}: finns två gånger`);
    else cats.add(c.id);
  }
  const ids = new Set();
  for (const s of data.songs) {
    const where = `låt ${s && s.id ? s.id : '?'}`;
    if (!s || typeof s.id !== 'string' || !s.id) errors.push(`${where}: saknar id`);
    else if (ids.has(s.id)) errors.push(`${where}: id används flera gånger`);
    ids.add(s && s.id);
    if (!s || typeof s.song !== 'string' || !s.song) errors.push(`${where}: saknar song`);
    if (!s || typeof s.artist !== 'string' || !s.artist) errors.push(`${where}: saknar artist`);
    if (!s || !cats.has(s.cat)) errors.push(`${where}: okänd kategori ${s && s.cat}`);
    if (s && s.videoId != null && !VIDEO_ID.test(s.videoId)) errors.push(`${where}: ogiltigt videoId`);
  }
  return errors;
}

function loadCatalog(file = CATALOG_FILE) {
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  const errors = validateCatalog(data);
  if (errors.length) throw new Error(`Fel i karaoke.json:\n  ${errors.join('\n  ')}`);
  return data;
}

function createCatalog({ data = loadCatalog(), youtube }) {
  const byId = new Map(data.songs.map((s) => [s.id, s]));
  const found = new Map(); // låt-id -> videoId som hittats via sökning
  const pending = new Map();

  const title = (s) => `${s.artist} – ${s.song}`;

  // Listan som visas på tv:n och i mobilen.
  function list() {
    return {
      categories: data.categories,
      songs: data.songs.map((s) => ({ id: s.id, song: s.song, artist: s.artist, cat: s.cat })),
      canPlay: youtube.canSearch || data.songs.every((s) => s.videoId),
    };
  }

  // Ger { videoId, title } för en låt i listan, eller { error }.
  async function resolve(songId) {
    const s = byId.get(songId);
    if (!s) return { error: 'Låten finns inte i låtlistan.' };
    if (s.videoId && !youtube.isBlocked(s.videoId)) return { videoId: s.videoId, title: title(s) };
    const hit = found.get(songId);
    if (hit && !youtube.isBlocked(hit)) return { videoId: hit, title: title(s) };
    if (!youtube.canSearch) return { error: 'Låtlistan behöver YouTube-nyckeln (YOUTUBE_API_KEY) för att hitta videor.' };
    // Två som väljer samma låt samtidigt ska inte ge två sökningar.
    if (!pending.has(songId)) {
      pending.set(songId, (async () => {
        const res = await youtube.search(`${s.artist} ${s.song} karaoke`);
        if (res.error) return res;
        if (!res.results.length) return { error: `Hittade ingen karaokeversion av ${s.song} som får spelas här.` };
        found.set(songId, res.results[0].videoId);
        return { videoId: res.results[0].videoId, title: title(s) };
      })().finally(() => pending.delete(songId)));
    }
    return pending.get(songId);
  }

  return { list, resolve };
}

module.exports = { createCatalog, loadCatalog, validateCatalog };
