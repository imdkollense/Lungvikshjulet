// Porträttbilder till "Kända personer". Bilden hämtas från Wikipedias huvudbild för personen
// (fältet `person` är artikelns titel på engelska Wikipedia) och sparas i minnet.
const API = 'https://en.wikipedia.org/w/api.php';
const USER_AGENT = 'Lungvikshjulet/1.0 (sällskapsspel)';
const SIZE = 500;

function createPortraits({ fetchImpl = globalThis.fetch, log = () => {} } = {}) {
  const cache = new Map(); // titel -> { status: 'pending'|'ok'|'missing', promise, body, type }

  async function download(title) {
    const url = `${API}?action=query&format=json&redirects=1&prop=pageimages&piprop=thumbnail&pithumbsize=${SIZE}&titles=${encodeURIComponent(title)}`;
    const meta = await fetchImpl(url, { headers: { 'User-Agent': USER_AGENT } });
    if (!meta.ok) throw new Error(`Wikipedia svarade ${meta.status}`);
    const data = await meta.json();
    const page = Object.values((data.query && data.query.pages) || {})[0];
    const src = page && page.thumbnail && page.thumbnail.source;
    if (!src) return null;
    const img = await fetchImpl(src, { headers: { 'User-Agent': USER_AGENT } });
    if (!img.ok) throw new Error(`bilden svarade ${img.status}`);
    return { body: Buffer.from(await img.arrayBuffer()), type: img.headers.get('content-type') || 'image/jpeg' };
  }

  function get(title) {
    let entry = cache.get(title);
    if (entry && entry.status !== 'error') return entry.promise;
    entry = { status: 'pending' };
    cache.set(title, entry);
    entry.promise = download(title)
      .then((res) => {
        if (!res) {
          entry.status = 'missing';
          log(`Ingen bild på Wikipedia för ${title}`);
          return null;
        }
        Object.assign(entry, res, { status: 'ok' });
        return entry;
      })
      .catch((err) => {
        entry.status = 'error'; // nytt försök nästa gång
        log(`Kunde inte hämta bild för ${title}: ${err.message}`);
        return null;
      });
    return entry.promise;
  }

  // Hämtar alla bilder i förväg, några åt gången.
  async function prefetch(titles, concurrency = 4) {
    const queue = [...new Set(titles)];
    const worker = async () => {
      while (queue.length) await get(queue.shift());
    };
    await Promise.all(Array.from({ length: concurrency }, worker));
  }

  // En fråga kan användas så länge vi inte vet att bilden saknas.
  const usable = (title) => {
    const e = cache.get(title);
    return !e || e.status !== 'missing';
  };

  const status = () => {
    const out = { ok: 0, pending: 0, missing: [], error: [] };
    for (const [title, e] of cache) {
      if (e.status === 'ok') out.ok += 1;
      else if (e.status === 'pending') out.pending += 1;
      else out[e.status].push(title);
    }
    return out;
  };

  return { get, prefetch, usable, status };
}

module.exports = { createPortraits };
