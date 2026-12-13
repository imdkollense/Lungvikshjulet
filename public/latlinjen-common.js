/* Delat mellan värdskärmen och mobilen i Låtlinjen. */
(function () {
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

  // Färg efter årtionde så att tidslinjen blir lätt att läsa av.
  function hue(year) {
    const t = Math.min(1, Math.max(0, (year - 1955) / 70));
    return Math.round(330 - t * 300);
  }

  function cardHtml(card, extra = '') {
    const risk = card.risk && !/\b(placed|lost)\b/.test(extra) ? 'risk' : '';
    return `<div class="tl-card ${extra} ${risk}" style="--hue:${hue(card.year)}">
      <div class="tl-year">${card.year}</div>
      <div class="tl-artist">${esc(card.artist)}</div>
      <div class="tl-song">${esc(card.song)}</div>
    </div>`;
  }

  const sameCard = (a, b) => a && b && a.year === b.year && a.song === b.song && a.artist === b.artist;

  // Tidslinjen som den såg ut när låten placerades (utan det nya kortet).
  function timelineBefore(state, playerId) {
    const r0 = state.result;
    if (r0 && r0.activeId === playerId && Array.isArray(r0.line)) return r0.line;
    const p = state.players.find((x) => x.id === playerId);
    const line = p ? [...p.timeline] : [];
    const r = state.result;
    if (r && r.activeId === playerId && r.activeCorrect) {
      const i = line.findIndex((c) => sameCard(c, r.card));
      if (i >= 0) line.splice(i, 1);
    }
    return line;
  }

  const tokens = (n) => (n > 0 ? '🪙'.repeat(n) : '–');

  window.Latlinjen = { esc, hue, cardHtml, sameCard, timelineBefore, tokens };
})();
