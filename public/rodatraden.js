/* Röda tråden, värdskärmen: tema, låtarna via Spotify, facit och ställning på tv:n. */
(function () {
  const $ = (id) => document.getElementById(id);
  const socket = io();
  const { sounds } = window.Effects;
  const spotify = window.SpotifyHost;
  const fireworks = window.Effects.createFireworks($('fireworks'));
  const STORAGE_KEY = 'lungvikshjulet-rodatraden-host';
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

  let state = null;
  let prev = { phase: null, songNo: 0, roundNo: 0 };
  let endAt = 0;
  let total = 1;
  let playing = { key: null, ok: null };

  function saveSession(data) {
    try { sessionStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch (e) { /* privat läge */ }
  }
  function loadSession() {
    try { return JSON.parse(sessionStorage.getItem(STORAGE_KEY) || 'null'); } catch (e) { return null; }
  }
  function clearSession() {
    try { sessionStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignorera */ }
  }

  function createGame() {
    socket.emit('host:create', { mode: 'tema' }, (res) => {
      if (res && res.ok) saveSession({ code: res.code, hostToken: res.hostToken });
    });
  }

  socket.on('connect', () => {
    const saved = loadSession();
    if (!saved) return createGame();
    socket.emit('host:resume', saved, (res) => {
      if (!res || !res.ok) {
        clearSession();
        createGame();
      }
    });
  });
  socket.on('disconnect', () => {
    $('connecting').textContent = 'Tappade anslutningen, försöker igen…';
    $('connecting').classList.remove('hidden');
  });

  socket.on('state', (s) => {
    state = s;
    $('connecting').classList.add('hidden');
    render();
    prev = { phase: s.phase, songNo: s.songNo, roundNo: s.roundNo };
  });

  const show = (id) => {
    for (const sec of document.querySelectorAll('main > section')) sec.classList.toggle('hidden', sec.id !== id);
  };
  const player = (id) => state.players.find((p) => p.id === id) || { name: '?' };
  const themeChip = () => (state.theme ? `${state.theme.emoji} ${esc(state.theme.name)}` : '');
  const songNoText = () => `Låt ${state.songNo} av ${state.songsPerTheme}`;

  function render() {
    const s = state;
    const entered = s.phase !== prev.phase || s.songNo !== prev.songNo || s.roundNo !== prev.roundNo;
    $('code-badge').classList.toggle('hidden', !s.code);
    $('code-badge').textContent = `Kod: ${s.code}`;
    $('head-theme').textContent = s.theme && !['lobby', 'final', 'pick'].includes(s.phase) ? `· ${s.theme.emoji} ${s.theme.name}` : '';
    $('hint').classList.toggle('hidden', !['lobby', 'intro', 'reveal', 'roundEnd'].includes(s.phase));
    if (['intro', 'listen', 'reveal'].includes(s.phase)) {
      endAt = performance.now() + s.msLeft;
      if (entered) total = s.phase === 'listen' ? s.answerMs : Math.max(1, s.msLeft);
    }
    if (s.phase !== 'final') fireworks.stop();
    switch (s.phase) {
      case 'lobby': renderLobby(); break;
      case 'pick': renderPick(); break;
      case 'intro': renderIntro(entered); break;
      case 'listen': renderListen(entered); break;
      case 'reveal': renderReveal(entered); break;
      case 'roundEnd': renderRound(entered); break;
      case 'final': renderFinal(entered); break;
      default: break;
    }
  }

  // ---------- Lobby ----------
  function renderLobby() {
    show('s-lobby');
    const url = `${location.origin}/spela`;
    $('join-url').textContent = url.replace(/^https?:\/\//, '');
    $('join-code').textContent = state.code;
    const qrSrc = `/qr/${state.code}.svg`;
    if ($('qr').getAttribute('src') !== qrSrc) $('qr').src = qrSrc;
    $('lobby-players').innerHTML = state.players.length
      ? state.players.map((p) => `<span class="chip ${p.connected ? '' : 'off'}">${esc(p.name)}</span>`).join('')
      : '<span class="muted">Inga spelare ännu. Skanna QR-koden med mobilkameran.</span>';
    $('settings').innerHTML = settingsHtml();
    $('btn-start').disabled = state.players.length === 0;
  }

  function settingsHtml() {
    const st = state.settings;
    return `<div class="ll-setting-label">Svår regel</div>
      <div class="ll-toggles">
        <button type="button" class="ll-toggle ${st.hardRule ? '' : 'on'}" data-hard="0">Bara kopplingen</button>
        <button type="button" class="ll-toggle ${st.hardRule ? 'on' : ''}" data-hard="1">🔥 Även låttitel och artist</button>
      </div>
      <div class="ll-setting-label">Tid att svara</div>
      <div class="ll-toggles">${state.answerOptions
        .map((n) => `<button type="button" class="ll-toggle ${st.answerSeconds === n ? 'on' : ''}" data-secs="${n}">${n} s</button>`)
        .join('')}</div>`;
  }

  $('settings').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.hard) socket.emit('host:settings', { hardRule: b.dataset.hard === '1' });
    if (b.dataset.secs) socket.emit('host:settings', { answerSeconds: Number(b.dataset.secs) });
  });

  // ---------- Välj tema ----------
  function renderPick() {
    show('s-pick');
    if (prev.phase !== 'pick') spotify.pause();
    $('pick-title').textContent = state.roundNo ? `Tema ${state.roundNo + 1}: välj ett tema` : 'Välj ett tema';
    $('btn-finish-pick').classList.toggle('hidden', !state.roundNo);
    $('themes').innerHTML = (state.themes || [])
      .map((t) => `<button type="button" class="rt-theme ${t.used ? 'used' : ''}" data-theme="${esc(t.id)}"><span class="e">${t.emoji}</span>${esc(t.name)}</button>`)
      .join('');
  }
  $('themes').addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme]');
    if (b) socket.emit('host:pickTheme', { themeId: b.dataset.theme });
  });

  // ---------- Temat presenteras ----------
  function renderIntro(entered) {
    show('s-intro');
    $('intro-label').textContent = `Tema ${state.roundNo}`;
    $('intro-emoji').textContent = state.theme.emoji;
    $('intro-name').textContent = state.theme.name;
    if (entered) {
      spotify.pause();
      sounds.correct();
    }
  }

  // ---------- Låten spelas ----------
  function renderListen(entered) {
    show('s-listen');
    $('listen-theme').innerHTML = themeChip();
    $('listen-songno').textContent = songNoText();
    const answered = new Set(state.answered || []);
    $('answered').innerHTML = state.players
      .map((p) => `<span class="chip ${answered.has(p.id) ? 'done' : ''} ${p.connected ? '' : 'off'}">${answered.has(p.id) ? '✓ ' : ''}${esc(p.name)}</span>`)
      .join('');
    if (entered) playTrack();
    updateListenText();
  }

  function updateListenText() {
    if (!state || state.phase !== 'listen') return;
    $('listen-text').textContent = 'Lyssna… hur hänger låten ihop med temat?';
    let sub = state.settings.hardRule ? 'Skriv kopplingen, låttiteln och artisten på mobilen.' : 'Skriv kopplingen på mobilen.';
    if (!spotify.isReady()) sub = 'Ingen musik: logga in på Spotify uppe till höger.';
    else if (playing.ok === false) sub = 'Låten gick inte att spela på Spotify. Tryck Visa facit och gå vidare.';
    $('listen-sub').textContent = sub;
  }

  async function playTrack() {
    if (!state.track) return;
    const key = `${state.roundNo}/${state.songNo}`;
    playing = { key, ok: null };
    const ok = await spotify.playSong(state.track);
    if (playing.key === key) {
      playing.ok = spotify.isReady() ? ok : null;
      updateListenText();
    }
  }

  // ---------- Facit ----------
  function renderReveal(entered) {
    show('s-reveal');
    const r = state.result;
    const hard = state.settings.hardRule;
    $('reveal-theme').innerHTML = themeChip();
    $('reveal-songno').textContent = songNoText();
    $('facit-answer').textContent = r.answer;
    $('facit-song').innerHTML = `<b>${esc(r.song)}</b> · ${esc(r.artist)}`;
    const where = { titel: 'Ledtråden finns i låttiteln.', artist: 'Ledtråden finns i artistens namn.', text: 'Ledtråden finns i låttexten.' }[r.clue] || '';
    $('facit-why').textContent = r.why || where;

    const byId = new Map(r.answers.map((a) => [a.playerId, a]));
    $('answers').innerHTML = state.players
      .map((p) => {
        const a = byId.get(p.id);
        if (!a) return `<div class="rt-answer none"><b>${esc(p.name)}</b><span class="muted">svarade inte</span><span></span></div>`;
        const part = (what, ok, text, label) =>
          `<button type="button" class="rt-part ${ok ? 'ok' : 'no'}" data-player="${p.id}" data-what="${what}" title="Klicka för att ändra">${ok ? '✓' : '✗'} ${text ? esc(text) : `<i>${label}</i>`}</button>`;
        const parts = [part('theme', a.themeOk, a.text, 'ingen koppling')];
        if (hard) {
          parts.push(part('song', a.songOk, a.song, 'ingen titel'));
          parts.push(part('artist', a.artistOk, a.artist, 'ingen artist'));
        }
        return `<div class="rt-answer ${a.points ? 'right' : 'wrong'}"><b>${esc(p.name)}</b><span class="rt-parts">${parts.join('')}</span><span class="rt-points">${a.points ? `+${a.points}` : '0'}${a.overridden ? ' ✋' : ''}</span></div>`;
      })
      .join('');
    $('standings').innerHTML = standingsHtml(state.standings, (p) => {
      const a = byId.get(p.id);
      return a && a.points ? `<span class="gain">+${a.points}</span>` : '<span></span>';
    });
    if (entered) {
      if (r.answers.some((a) => a.points)) sounds.correct();
      else sounds.timeUp();
    }
  }

  $('answers').addEventListener('click', (e) => {
    const b = e.target.closest('[data-player]');
    if (b) socket.emit('host:judge', { playerId: b.dataset.player, what: b.dataset.what });
  });

  function standingsHtml(list, extra) {
    return list
      .map((p, i) => `<div class="standing ${i === 0 && p.score > 0 ? 'lead' : ''} ${p.connected === false ? 'off' : ''}"><span>${p.rank}.</span><span>${esc(p.name)}</span>${extra(p)}<span>${p.score} p</span></div>`)
      .join('');
  }

  // ---------- Temat klart ----------
  function renderRound(entered) {
    show('s-round');
    $('round-title').innerHTML = `${themeChip()}`;
    $('round-standings').innerHTML = standingsHtml(state.standings, (p) => `<span class="gain">${p.roundScore ? `+${p.roundScore} i temat` : ''}</span>`);
    if (entered) sounds.correct();
  }

  // ---------- Final ----------
  function renderFinal(entered) {
    show('s-final');
    const winners = state.winnerIds.map((id) => player(id).name);
    const top = state.standings[0];
    $('winner-label').textContent = winners.length > 1 ? 'Delad vinst mellan…' : 'Och vinnaren är…';
    $('winner-name').textContent = winners.join(' & ') || '–';
    $('winner-score').textContent = top ? `${top.score} poäng efter ${state.roundNo} ${state.roundNo === 1 ? 'tema' : 'teman'}` : '';
    $('final-standings').innerHTML = standingsHtml(state.standings, () => '<span></span>');
    if (entered) {
      spotify.pause();
      sounds.fanfare();
      fireworks.start(18000);
    }
  }

  // ---------- Klocka ----------
  function tick() {
    if (state) {
      const left = Math.max(0, endAt - performance.now());
      if (state.phase === 'listen') $('timer').style.width = `${(left / total) * 100}%`;
      if (state.phase === 'intro') $('intro-count').textContent = `Första låten om ${Math.ceil(left / 1000)} s`;
      if (state.phase === 'reveal') {
        const label = state.result.last ? 'Visa ställningen' : 'Nästa låt';
        const text = `${label} (${Math.ceil(left / 1000)})`;
        if ($('btn-next').textContent !== text) $('btn-next').textContent = text;
      }
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  // ---------- Knappar ----------
  const act = (event, payload = null) => () => socket.emit(event, payload, (res) => res && res.error && console.warn(res.error));
  $('btn-start').onclick = act('host:start');
  $('btn-random').onclick = act('host:pickTheme', { themeId: 'slump' });
  $('btn-reveal').onclick = act('host:next');
  $('btn-next').onclick = act('host:next');
  $('btn-new-theme').onclick = act('host:newTheme');
  $('btn-finish').onclick = act('host:finish');
  $('btn-finish-pick').onclick = act('host:finish');
  $('btn-replay').onclick = () => {
    if (state && state.track) spotify.playSong(state.track, { fromStart: true });
  };
  $('btn-again').onclick = () => {
    fireworks.stop();
    act('host:playAgain')();
  };
  $('btn-new').onclick = () => {
    fireworks.stop();
    clearSession();
    createGame();
  };

  document.addEventListener('keydown', (e) => {
    if (e.key !== ' ' && e.key !== 'Enter') return;
    if (e.target.closest && e.target.closest('summary, input')) return;
    if (state && state.phase === 'intro') {
      e.preventDefault();
      act('host:next')();
      return;
    }
    for (const id of ['btn-start', 'btn-next', 'btn-new-theme', 'btn-again']) {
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
    $('spotify-badge').className = `badge spotify-badge ${st.state} ${configured ? '' : 'hidden'}`;
    const canLogin = ['off', 'error'].includes(st.state);
    $('spotify-badge').textContent = st.state === 'ready' ? `🎵 ${st.text}` : canLogin ? '🎵 Logga in på Spotify' : '🎵 Ansluter…';
    $('spotify-badge').classList.toggle('clickable', canLogin);
    $('spotify-text').textContent = st.state === 'ready' ? `${st.text}. Låtarna spelas här.` : `${st.text}. Röda tråden behöver Spotify för musiken.`;
    const loggedIn = ['ready', 'connecting'].includes(st.state);
    $('btn-spotify').classList.toggle('hidden', loggedIn);
    $('btn-spotify-out').classList.toggle('hidden', !loggedIn);
    updateListenText();
  });
  $('btn-spotify').onclick = () => spotify.login();
  $('spotify-badge').onclick = () => {
    if ($('spotify-badge').classList.contains('clickable')) spotify.login();
  };
  $('btn-spotify-out').onclick = () => spotify.logout();

  fetch('/api/meta')
    .then((r) => r.json())
    .then((m) => spotify.init(m.spotifyClientId));
})();
