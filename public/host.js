/* Värdskärmen: visas på tv:n och styrs från datorn. */
(function () {
  const $ = (id) => document.getElementById(id);
  const socket = io();
  const { sounds } = window.Effects;
  const spotify = window.SpotifyHost;
  const wheel = window.Effects.createWheel($('wheel'));
  const fireworks = window.Effects.createFireworks($('fireworks'));
  const STORAGE_KEY = 'lungvikshjulet-host';

  let meta = { categories: [], difficulties: [] };
  let state = null;
  let prev = { phase: null, round: 0 };
  let timerEnd = 0;
  let timerTotal = 1;
  let wheelSegments = [];

  const catOf = (key) => (meta.allCategories || meta.categories).find((c) => c.key === key) || { key, name: key, emoji: '', color: '#888' };
  const modeCategories = () => (meta.modes && state && meta.modes[state.mode] ? meta.modes[state.mode].categories : meta.categories);
  // /vard?lage=musik startar direkt i Musikquiz.
  const startMode = new URLSearchParams(location.search).get('lage') === 'musik' ? 'musik' : 'fragesport';
  const diffName = (key) => (meta.difficulties.find((d) => d.key === key) || { name: key || '' }).name;
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

  function saveSession(data) {
    try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch (e) { /* privat läge */ }
  }
  function loadSession() {
    try { return JSON.parse(sessionStorage.getItem(STORAGE_KEY) || 'null'); } catch (e) { return null; }
  }
  function clearSession() {
    try { sessionStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignorera */ }
  }

  function createGame(mode = startMode) {
    socket.emit('host:create', { mode }, (res) => {
      if (res && res.ok) saveSession({ code: res.code, hostToken: res.hostToken });
    });
  }

  socket.on('connect', () => {
    const saved = loadSession();
    if (saved) {
      socket.emit('host:resume', saved, (res) => {
        if (!res || !res.ok) {
          clearSession();
          createGame();
        }
      });
    } else {
      createGame();
    }
  });

  socket.on('disconnect', () => {
    $('connecting').textContent = 'Tappade anslutningen, försöker igen…';
    $('connecting').classList.remove('hidden');
  });

  socket.on('state', (s) => {
    state = s;
    $('connecting').classList.add('hidden');
    render();
    prev = { phase: s.phase, round: s.round };
  });

  function show(id) {
    for (const sec of document.querySelectorAll('main > section')) sec.classList.toggle('hidden', sec.id !== id);
  }

  function setTimer(msLeft, total) {
    timerEnd = performance.now() + msLeft;
    timerTotal = total;
  }

  let nextAt = 0; // när nästa omgång startar av sig själv

  function tickTimer() {
    const left = Math.max(0, timerEnd - performance.now());
    $('q-timer').style.width = `${(left / timerTotal) * 100}%`;
    if (state && state.phase === 'reveal') {
      const secs = Math.ceil(Math.max(0, nextAt - performance.now()) / 1000);
      const label = state.reveal.last ? 'Visa vinnaren 🏆' : 'Nästa omgång';
      const text = `${label} (${secs})`;
      if ($('btn-next').textContent !== text) $('btn-next').textContent = text;
    }
    requestAnimationFrame(tickTimer);
  }
  requestAnimationFrame(tickTimer);

  function render() {
    const s = state;
    const phaseChanged = s.phase !== prev.phase || s.round !== prev.round;

    $('code-badge').classList.toggle('hidden', !s.code);
    $('code-badge').textContent = `Kod: ${s.code}`;
    $('mode-name').textContent = s.mode === 'musik' ? '· Musikquiz' : '';
    $('round-badge').classList.toggle('hidden', s.round < 1 || s.phase === 'final');
    $('round-badge').textContent = `Omgång ${s.round} av ${s.totalRounds}`;
    $('hint').classList.toggle('hidden', ['spinning', 'question'].includes(s.phase));

    switch (s.phase) {
      case 'lobby': renderLobby(); break;
      case 'voting': renderVoting(); break;
      case 'wheel':
      case 'spinning': renderWheel(phaseChanged); break;
      case 'question':
      case 'reveal': renderQuestion(phaseChanged); break;
      case 'final': renderFinal(phaseChanged); break;
      default: break;
    }
  }

  function chips(players, mark) {
    if (!players.length) return '<span class="muted">Inga spelare ännu.</span>';
    return players
      .map((p) => `<span class="chip ${p.connected ? '' : 'off'} ${mark && mark(p) ? 'done' : ''}">${esc(p.name)}</span>`)
      .join('');
  }

  function renderLobby() {
    show('s-lobby');
    for (const b of $('mode-switch').querySelectorAll('[data-mode]')) b.classList.toggle('on', b.dataset.mode === state.mode);
    fireworks.stop();
    const url = `${location.origin}/spela`;
    $('join-url').textContent = url.replace(/^https?:\/\//, '');
    $('join-code').textContent = state.code;
    const qrSrc = `/qr/${state.code}.svg`;
    if ($('qr').getAttribute('src') !== qrSrc) $('qr').src = qrSrc;
    $('lobby-players').innerHTML = chips(state.players);
    $('btn-start-voting').disabled = state.players.length === 0;
  }

  function renderVoting() {
    show('s-voting');
    const t = state.tally;
    const maxCat = Math.max(1, ...Object.values(t.categories));
    $('tally-cats').innerHTML = modeCategories()
      .map((c) => {
        const n = t.categories[c.key] || 0;
        return `<div class="tally-row"><span>${c.emoji}</span><span>${esc(c.name)}</span><b>${n}</b>
          <div class="tally-bar"><div style="width:${(n / maxCat) * 100}%;background:${c.color}"></div></div></div>`;
      })
      .join('');
    $('tally-diff').innerHTML = meta.difficulties
      .map((d) => `<div class="tally-row" style="grid-template-columns:1fr auto"><span>${esc(d.name)}</span><b>${t.difficulties[d.key] || 0}</b></div>`)
      .join('');
    $('voted-line').textContent = `${t.voters} av ${state.players.length} har röstat`;
    $('voting-players').innerHTML = chips(state.players, (p) => p.voted);
  }

  function ensureWheel() {
    const keys = state.activeCategories;
    const segs = [...keys, ...keys].map((k) => catOf(k));
    const sig = segs.map((x) => x.key).join(',');
    if (sig !== wheelSegments.map((x) => x.key).join(',')) {
      wheelSegments = segs;
      wheel.setSegments(segs);
    }
  }

  function renderWheel(phaseChanged) {
    show('s-wheel');
    ensureWheel();
    $('cat-list').innerHTML = state.activeCategories
      .map((k) => {
        const c = catOf(k);
        return `<div class="cat-item"><span class="cat-dot" style="background:${c.color}"></span>${c.emoji} ${esc(c.name)}</div>`;
      })
      .join('');
    $('diff-badge').textContent = `Svårighet: ${diffName(state.difficulty)}`;
    const spinning = state.phase === 'spinning';
    $('btn-spin').classList.toggle('hidden', spinning);
    $('btn-spin').textContent = state.round === 0 ? 'Snurra hjulet' : 'Snurra igen';
    $('wheel-sub').textContent = spinning ? 'Hjulet snurrar…' : 'Kategorier i spelet';

    if (spinning && phaseChanged) {
      spotify.pause();
      $('wheel-result').textContent = '';
      const { category, msLeft, seed } = state.spin;
      const matches = wheelSegments.map((c, i) => (c.key === category ? i : -1)).filter((i) => i >= 0);
      const idx = matches[Math.floor(seed * matches.length)] ?? 0;
      const jitter = (seed * 7.31) % 1;
      const duration = Math.max(300, msLeft - 400);
      wheel.spinTo(idx, duration, {
        jitter,
        onTick: sounds.tick,
        onDone: () => {
          const c = catOf(category);
          $('wheel-result').textContent = `${c.emoji} ${c.name}!`;
          sounds.ding();
        },
      });
    } else if (!spinning) {
      $('wheel-result').textContent = '';
      if (!wheel.isSpinning()) wheel.draw();
    }
  }

  function renderQuestion(phaseChanged) {
    show('s-question');
    const q = state.question;
    const c = catOf(q.category);
    const revealed = state.phase === 'reveal';
    $('q-cat').textContent = `${c.emoji} ${c.name}`;
    $('q-cat').style.background = c.color;
    $('q-diff').textContent = diffName(q.difficulty);
    $('q-text').textContent = q.text;
    $('q-logo-box').classList.toggle('hidden', !q.logo);
    if (q.logo && $('q-logo').getAttribute('src') !== `/logo/${q.logo}.svg`) $('q-logo').src = `/logo/${q.logo}.svg`;
    $('q-portrait-box').classList.toggle('hidden', !q.portrait);
    if (q.portrait && $('q-portrait').getAttribute('src') !== `/person/${q.portrait}.jpg`) $('q-portrait').src = `/person/${q.portrait}.jpg`;
    $('q-music').classList.toggle('hidden', !q.music);
    if (q.music) {
      // Med Spotify hålls låttiteln hemlig tills facit visas.
      const secret = spotify.isReady() && !revealed;
      $('q-music').classList.toggle('listening', secret);
      // Utan Spotify visas bara det som inte är svaret (årtalet visas aldrig före facit).
      const m = q.music;
      let label = `${m.song} – ${m.artist}`;
      if (!revealed && m.ask === 'artist') label = `”${m.song}”`;
      if (!revealed && m.ask === 'song') label = `${m.artist} (${m.year})`;
      if (revealed) label += ` (${m.year})`;
      $('q-music').textContent = secret ? '🎵 Lyssna…' : `🎵 ${label}`;
    }

    const counts = revealed ? state.reveal.counts : null;
    $('q-options').classList.toggle('revealed', revealed);
    $('q-options').innerHTML = q.options
      .map((o, i) => {
        const correct = revealed && i === state.reveal.correct;
        const count = counts ? `<span class="count">${counts[i]}</span>` : '';
        return `<div class="q-option opt-${i} ${correct ? 'correct' : ''}"><span class="shape">${esc(o)}</span>${count}</div>`;
      })
      .join('');

    const answered = state.players.filter((p) => p.answered).length;
    const online = state.players.filter((p) => p.connected).length;
    $('answered-line').textContent = revealed ? '' : `${answered} av ${online} har svarat`;
    $('q-timer-wrap').classList.toggle('hidden', revealed);

    // Under facit visas ställningen bredvid frågan.
    $('q-layout').className = revealed ? 'reveal-grid' : '';
    $('q-side').classList.toggle('hidden', !revealed);
    $('btn-next').classList.toggle('hidden', !revealed);

    if (revealed) renderStandings();

    if (phaseChanged) {
      if (state.phase === 'question') {
        setTimer(q.msLeft, q.questionMs);
        if (q.music) spotify.playSong(q.music);
      }
      if (revealed) {
        sounds.correct();
        nextAt = performance.now() + state.reveal.msLeft;
      }
    }
  }

  function renderStandings() {
    const answers = Object.fromEntries(state.players.map((p) => [p.id, p.answer]));
    $('standings').innerHTML = state.standings
      .map((p, i) => {
        const a = answers[p.id];
        const dot = a == null ? '' : `<span class="who-answer opt-${a}"></span>`;
        const gain = p.lastGain ? `<span class="gain">+${p.lastGain}</span>` : '<span></span>';
        return `<div class="standing ${i === 0 && p.score > 0 ? 'lead' : ''}"><span>${p.rank}.</span>
          <span>${esc(p.name)} ${dot}</span>${gain}<span>${p.score}</span></div>`;
      })
      .join('');
  }

  function renderFinal(phaseChanged) {
    show('s-final');
    const list = state.standings;
    const winners = list.filter((p) => p.rank === 1);
    $('winner-label').textContent = winners.length > 1 ? 'Delad seger!' : 'Och vinnaren är…';
    $('winner-name').textContent = winners.map((w) => w.name).join(' & ') || '–';
    $('winner-score').textContent = winners.length ? `${winners[0].score} poäng` : '';
    const podium = [list[1], list[0], list[2]];
    const cls = ['p2', 'p1', 'p3'];
    $('podium').innerHTML = podium
      .map((p, i) => (p ? `<div class="${cls[i]}">${p.rank}. ${esc(p.name)}<br><span class="muted">${p.score}</span></div>` : ''))
      .join('');
    if (phaseChanged) {
      spotify.pause();
      sounds.fanfare();
      fireworks.start(18000);
    }
  }

  // ---------- Knappar ----------
  const act = (event) => () => socket.emit(event, null, (res) => res && res.error && console.warn(res.error));
  $('btn-start-voting').onclick = act('host:startVoting');
  $('btn-end-voting').onclick = act('host:endVoting');
  $('btn-spin').onclick = act('host:spin');
  $('btn-next').onclick = act('host:next');
  $('btn-again').onclick = () => {
    fireworks.stop();
    act('host:playAgain')();
  };
  $('btn-new').onclick = () => {
    fireworks.stop();
    clearSession();
    createGame(state ? state.mode : startMode);
  };
  $('mode-switch').addEventListener('click', (e) => {
    const b = e.target.closest('[data-mode]');
    if (b) socket.emit('host:setMode', { mode: b.dataset.mode });
  });

  // Mellanslag eller Enter trycker på den knapp som syns.
  document.addEventListener('keydown', (e) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    const order = ['btn-start-voting', 'btn-end-voting', 'btn-spin', 'btn-next', 'btn-again'];
    for (const id of order) {
      const b = $(id);
      if (b.offsetParent !== null && !b.disabled && !b.classList.contains('hidden')) {
        e.preventDefault();
        b.click();
        return;
      }
    }
  });

  // ---------- Spotify ----------
  spotify.onStatus((st) => {
    const configured = st.state !== 'unavailable';
    $('spotify-box').classList.toggle('hidden', !configured);
    $('spotify-badge').classList.toggle('hidden', !configured);
    $('spotify-badge').className = `badge spotify-badge ${st.state} ${configured ? '' : 'hidden'}`;
    const canLogin = ['off', 'error'].includes(st.state);
    $('spotify-badge').textContent = st.state === 'ready' ? `🎵 ${st.text}` : canLogin ? '🎵 Logga in på Spotify' : '🎵 Ansluter…';
    $('spotify-badge').classList.toggle('clickable', canLogin);
    $('spotify-badge').title = canLogin ? st.text : '';
    $('spotify-text').textContent = st.state === 'ready' ? `${st.text}. Låtarna spelas här.` : `${st.text}. Utan Spotify visas låten som text.`;
    const loggedIn = ['ready', 'connecting'].includes(st.state);
    $('btn-spotify').classList.toggle('hidden', loggedIn);
    $('btn-spotify-out').classList.toggle('hidden', !loggedIn);
  });
  $('btn-spotify').onclick = () => spotify.login();
  // Märket uppe till höger loggar också in, så att det går mitt i ett spel. Spelet återupptas efter inloggningen.
  $('spotify-badge').onclick = () => {
    if ($('spotify-badge').classList.contains('clickable')) spotify.login();
  };
  $('btn-spotify-out').onclick = () => spotify.logout();

  fetch('/api/meta')
    .then((r) => r.json())
    .then((m) => {
      meta = m;
      spotify.init(m.spotifyClientId);
      if (state) render();
    });
})();
