/* Karaoke: låtlistan, gemensamt för tv:n och mobilen. */
(function () {
  let data = null;
  const norm = (s) => String(s || '').toLocaleLowerCase('sv').normalize('NFD').replace(/[̀-ͯ]/g, '');

  async function load() {
    if (!data) data = await fetch('/api/karaoke/katalog').then((r) => r.json());
    return data;
  }

  // Låtar i en kategori ('alla' för alla), filtrerade på text i titel eller artist. Sorterade på artist.
  function songs(cat, text) {
    if (!data) return [];
    const q = norm(text).trim();
    return data.songs
      .filter((s) => (cat === 'alla' || s.cat === cat) && (!q || norm(`${s.song} ${s.artist}`).includes(q)))
      .sort((a, b) => a.artist.localeCompare(b.artist, 'sv') || a.song.localeCompare(b.song, 'sv'));
  }

  window.KaraokeCatalog = { load, songs };
})();
