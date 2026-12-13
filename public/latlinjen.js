/* Låtlinjen, värdskärmen: spelbordet på tv:n. Låtarna spelas här via Spotify. */
(function () {
  const $ = (id) => document.getElementById(id);
  const socket = io();
  const { sounds } = window.Effects;
  const spotify = window.SpotifyHost;
  const fireworks = window.Effects.createFireworks($('fireworks'));
  const { esc, cardHtml, timelineBefore, tokens } = window.Latlinjen;
  const STORAGE_KEY = 'lungvikshjulet-latlinje-host';

  let state = null;
  let prev = { phase: null, turnNo: 0, songNo: 0 };
  let timerEnd = 0;
  let timerTotal = 1;
  let nextAt = 0;
  let playing = { key: null, ok: null };
  // Max lyssningstid per uppspelning: låten pausas när tiden är ute.
  let listen = { id: 0, end: 0 };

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
    socket.emit('host:create', { mode: 'latlinje' }, (res) => {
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
    prev = { phase: s.phase, turnNo: s.turnNo, songNo: s.turn ? s.turn.songNo : 0 };
  });

  const player = (id) => (state.players.find((p) => p.id === id) || { name: '?', timeline: [], tokens: 0 });
  const show = (id) => {
    for (const sec of document.querySelectorAll('main > section')) sec.classList.toggle('hidden', sec.id !== id);
  };

  function render() {
    const s = state;
    $('code-badge').classList.toggle('hidden', !s.code);
    $('code-badge').textContent = `Kod: ${s.code}`;
    $('target-badge').textContent = s.settings.target;
    $('hint').classList.toggle('hidden', !['lobby', 'reveal', 'final'].includes(s.phase));
    if (s.phase === 'lobby') renderLobby();
    else if (s.phase === 'final') renderFinal();
    else renderGame();
  }

  // ---------- Lobby ----------
  function renderLobby() {
    show('s-lobby');
    fireworks.stop();
    const url = `${location.origin}/spela`;
    $('join-url').textContent = url.replace(/^https?:\/\//, '');
    $('join-code').textContent = state.code;
    const qrSrc = `/qr/${state.code}.svg`;
    if ($('qr').getAttribute('src') !== qrSrc) $('qr').src = qrSrc;
    $('lobby-players').innerHTML = state.players.length
      ? state.players.map((p) => `<span class="chip ${p.connected ? '' : 'off'}">${esc(p.name)}</span>`).join('')
      : '<span class="muted">Inga spelare ännu. Skanna QR-koden med mobilkameran.</span>';
    const on = new Set(state.settings.sources);
    $('sources').innerHTML = state.sources
      .map((src) => `<button type="button" class="ll-toggle ${on.has(src.key) ? 'on' : ''}" data-source="${src.key}">${src.emoji} ${esc(src.name)}</button>`)
      .join('');
    $('deck-count').textContent = '';
    $('targets').innerHTML = state.targetOptions
      .map((n) => `<button type="button" class="ll-toggle ${state.settings.target === n ? 'on' : ''}" data-target="${n}">${n}</button>`)
      .join('');
    const r = state.rules;
    $('r-start').textContent = r.startTokens;
    $('r-buy').textContent = r.buyCost;
    $('r-max').textContent = r.maxTokens;
    $('r-target').textContent = state.settings.target;
    $('r-listen').textContent = r.listenSeconds;
    $('btn-start').disabled = state.players.length === 0;
  }

  $('sources').addEventListener('click', (e) => {
    const b = e.target.closest('[data-source]');
    if (!b) return;
    const set = new Set(state.settings.sources);
    if (set.has(b.dataset.source)) set.delete(b.dataset.source);
    else set.add(b.dataset.source);
    socket.emit('host:settings', { sources: [...set] });
  });
  $('targets').addEventListener('click', (e) => {
    const b = e.target.closest('[data-target]');
    if (b) socket.emit('host:settings', { target: Number(b.dataset.target) });
  });

  // ---------- Spelbordet ----------
  function fits(line, year, gap) {
    const before = line[gap - 1];
    const after = line[gap];
    return (!before || before.year <= year) && (!after || year <= after.year);
  }

  function boardHtml() {
    const t = state.turn;
    const r = state.result;
    const line = r ? timelineBefore(state, t.activeId) : player(t.activeId).timeline;
    const byGap = new Map();
    for (const c of (r ? r.challenges : t.challenges)) {
      if (!byGap.has(c.gap)) byGap.set(c.gap, []);
      byGap.get(c.gap).push(c);
    }
    const parts = [];
    for (let gap = 0; gap <= line.length; gap += 1) {
      if (gap === t.placement) {
        if (r) parts.push(cardHtml(r.card, `placed ${r.activeCorrect ? 'right' : 'wrong'}`));
        else parts.push('<div class="tl-card mystery placed"><div class="tl-q">?</div></div>');
      } else {
        const tags = (byGap.get(gap) || [])
          .map((c) => `<span class="tl-tag ${r ? (c.correct ? 'right' : 'wrong') : ''}">🪙 ${esc(player(c.playerId).name)}</span>`)
          .join('');
        const should = r && !r.activeCorrect && fits(line, r.card.year, gap);
        parts.push(`<div class="tl-slot ${tags ? 'has-tag' : ''} ${should ? 'should' : ''}">${tags}${should ? '<span class="tl-should">✓ här</span>' : ''}</div>`);
      }
      if (gap < line.length) parts.push(cardHtml(line[gap], r && !r.activeCorrect && line[gap].risk ? 'lost' : ''));
    }
    if (t.placement == null) parts.push('<div class="tl-card mystery waiting"><div class="tl-q">?</div></div>');
    return `<div class="tl-row" style="--n:${line.length + 1}">${parts.join('')}</div>`;
  }

  function othersHtml() {
    const activeId = state.turn && state.turn.activeId;
    return state.players
      .map((p) => {
        const years = p.timeline.map((c) => `<span class="ll-mini ${c.risk ? 'risk' : ''}" style="--hue:${window.Latlinjen.hue(c.year)}">${c.year}</span>`).join('');
        const waiting = state.turn && state.turn.waitingFor.includes(p.id);
        const atRisk = p.cards - p.saved;
        return `<div class="ll-other ${p.id === activeId ? 'active' : ''} ${p.connected ? '' : 'off'} ${waiting ? 'waiting' : ''}">
          <div class="ll-other-head"><b>${esc(p.name)}</b><span>${p.saved}${atRisk ? ` +${atRisk}🎲` : ''}/${state.settings.target}</span></div>
          <div class="ll-other-tokens">${tokens(p.tokens)}</div>
          <div class="ll-minis">${years}</div>
        </div>`;
      })
      .join('');
  }

  function bannerText() {
    const r = state.result;
    const name = player(r.activeId).name;
    let main;
    const lost = r.lost && r.lost.length;
    const lostText = lost ? ` ${esc(name)} förlorar ${lost === 1 ? 'omgångens kort' : `alla ${lost} kort från omgången`}.` : '';
    if (r.activeCorrect) main = `✅ Rätt! ${r.streak} kort i potten.`;
    else if (r.takenBy) main = `❌ Fel! ${esc(player(r.takenBy).name)} utmanade rätt och tar kortet.${lostText}`;
    else main = `❌ Fel! Kortet åker ut.${lostText}`;
    let guess = '';
    if (r.guess) {
      const what = [r.guess.artist, r.guess.song].filter(Boolean).map(esc).join(' – ');
      guess = r.guessOk
        ? `<div class="ll-guess ok">🎤 ”${what}” ${r.approved ? '(godkänd)' : ''} ${r.tokenGained ? '+1 🪙' : '(max antal poletter)'}</div>`
        : `<div class="ll-guess">🎤 ”${what}” räckte inte för en polett</div>`;
    }
    const over = r.gameOver ? `<div class="ll-win">🏆 ${esc(player(r.takenBy).name)} har ${state.settings.target} kort!</div>` : '';
    const pot = r.canContinue ? `<div class="ll-pot">🎲 ${esc(name)} väljer: våga en låt till eller stanna och spara? Fel nästa gång och potten ryker.</div>` : '';
    return `<div>${main}</div>${pot}${guess}${over}`;
  }

  function renderGame() {
    show('s-game');
    const t = state.turn;
    const active = player(t.activeId);
    const turnChanged = state.turnNo !== prev.turnNo || t.songNo !== prev.songNo;
    const phaseChanged = state.phase !== prev.phase || turnChanged;

    $('turn-name').innerHTML = `${esc(active.name)}s tur <span class="ll-turn-tokens">${tokens(active.tokens)}</span>`;
    let status = '';
    if (state.phase === 'turn') {
      status = `${esc(active.name)} lyssnar och lägger låten i sin tidslinje på mobilen.`;
      if (t.streak > 0) status = `🎲 Låt ${t.streak + 1} i omgången. ${t.streak} ${t.streak === 1 ? 'osparat kort' : 'osparade kort'} står på spel! ` + status;
      if (state.lastBuy && state.lastBuy.playerId === t.activeId) status = `${esc(active.name)} köpte ett kort (${state.lastBuy.card.year}). ` + status;
    } else if (state.phase === 'challenge') {
      const waiting = t.waitingFor.map((id) => esc(player(id).name)).join(', ');
      status = `Utmana ${esc(active.name)}? Välj en annan plats på mobilen för en polett.${waiting ? ` Väntar på ${waiting}.` : ''}`;
    } else if (state.phase === 'reveal') {
      status = '';
    }
    $('turn-status').innerHTML = status;

    // Låten
    const revealed = state.phase === 'reveal';
    $('now-playing').classList.toggle('revealed', revealed);
    if (revealed) {
      const c = state.result.card;
      $('now-title').textContent = `${c.song}`;
      $('now-sub').textContent = `${c.artist} · ${c.year}`;
    } else {
      $('now-title').textContent = 'Lyssna…';
      $('now-sub').textContent = spotify.isReady() ? (playing.ok === false ? 'Låten gick inte att spela. Byt låt.' : 'Vilket år kom låten?') : 'Ingen musik: logga in på Spotify uppe till höger';
    }

    $('board').innerHTML = boardHtml();
    $('others').innerHTML = othersHtml();

    $('challenge-timer-wrap').classList.toggle('hidden', state.phase !== 'challenge');
    $('banner').classList.toggle('hidden', !revealed);
    $('banner').className = `ll-banner ${revealed ? '' : 'hidden'} ${revealed && state.result.activeCorrect ? 'right' : revealed ? 'wrong' : ''}`;
    if (revealed) $('banner').innerHTML = bannerText();

    $('btn-new-song').classList.toggle('hidden', state.phase !== 'turn');
    $('btn-skip-turn').classList.toggle('hidden', !['turn', 'challenge'].includes(state.phase));
    $('btn-skip-turn').textContent = state.phase === 'challenge' ? '⏭️ Visa facit' : `⏭️ Hoppa över ${active.name}`;
    $('btn-approve').classList.toggle('hidden', !(revealed && state.result.guess && !state.result.guessOk));
    $('btn-next').classList.toggle('hidden', !revealed);
    $('btn-continue').classList.toggle('hidden', !(revealed && state.result.canContinue));

    if (phaseChanged) {
      if (state.phase === 'turn' && turnChanged) playTrack();
      if (state.phase === 'turn' && turnChanged && !spotify.isReady()) listen = { id: listen.id + 1, end: 0 };
      if (state.phase === 'challenge') {
        timerEnd = performance.now() + t.msLeft;
        timerTotal = t.challengeMs;
      }
      if (revealed) {
        nextAt = performance.now() + state.result.msLeft;
        if (state.result.activeCorrect || state.result.takenBy) sounds.correct();
        else sounds.timeUp();
      }
    }
  }

  async function playTrack() {
    if (!state.track) return;
    const key = `${state.turnNo}/${state.turn.songNo}`;
    playing = { key, ok: null };
    const ok = await startListening(state.track);
    if (playing.key === key) {
      playing.ok = spotify.isReady() ? ok : null;
      if (state && state.phase !== 'lobby' && state.phase !== 'final') renderGame();
    }
  }

  // Spelar låten från början i högst LISTEN_SECONDS sekunder.
  async function startListening(track) {
    const id = listen.id + 1;
    listen = { id, end: 0 };
    const ok = await spotify.playSong(track, { fromStart: true });
    if (listen.id === id && ok) listen.end = performance.now() + listenSeconds() * 1000;
    return ok;
  }
  const listenSeconds = () => (state && state.rules && state.rules.listenSeconds) || 45;

  function tickListen() {
    const el = $('listen-left');
    if (!listen.end) {
      if (!el.classList.contains('hidden')) el.classList.add('hidden');
      return;
    }
    const left = Math.max(0, listen.end - performance.now());
    if (left <= 0) {
      listen.end = 0;
      spotify.pause();
      el.classList.remove('hidden', 'low');
      el.textContent = '⏹ Tiden är ute';
      return;
    }
    const secs = Math.ceil(left / 1000);
    el.classList.remove('hidden');
    el.classList.toggle('low', secs <= 10);
    const text = `⏱ ${secs} s kvar att lyssna`;
    if (el.textContent !== text) el.textContent = text;
  }

  function tick() {
    tickListen();
    if (state && state.phase === 'challenge') {
      const left = Math.max(0, timerEnd - performance.now());
      $('challenge-timer').style.width = `${(left / timerTotal) * 100}%`;
    }
    if (state && state.phase === 'reveal') {
      const secs = Math.ceil(Math.max(0, nextAt - performance.now()) / 1000);
      const label = state.result.gameOver ? 'Visa vinnaren 🏆' : state.result.canContinue ? '💾 Stanna och spara' : 'Nästa spelare';
      const text = `${label} (${secs})`;
      if ($('btn-next').textContent !== text) $('btn-next').textContent = text;
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  // ---------- Final ----------
  function renderFinal() {
    show('s-final');
    const winner = state.players.find((p) => p.id === state.winnerId);
    $('winner-name').textContent = winner ? winner.name : '–';
    $('winner-score').textContent = winner ? `${winner.cards} kort i tidslinjen` : '';
    $('final-lines').innerHTML = state.standings
      .map((st) => {
        const p = player(st.id);
        const years = p.timeline.map((c) => `<span class="ll-mini" style="--hue:${window.Latlinjen.hue(c.year)}">${c.year}</span>`).join('');
        return `<div class="ll-final-line"><b>${st.rank}. ${esc(st.name)}</b><span class="muted">${st.cards} kort</span><div class="ll-minis">${years}</div></div>`;
      })
      .join('');
    if (prev.phase !== 'final') {
      sounds.fanfare();
      fireworks.start(18000);
    }
  }

  // ---------- Knappar ----------
  const act = (event) => () => socket.emit(event, null, (res) => res && res.error && console.warn(res.error));
  $('btn-start').onclick = act('host:start');
  $('btn-next').onclick = act('host:next');
  $('btn-new-song').onclick = act('host:newSong');
  $('btn-skip-turn').onclick = act('host:skipTurn');
  $('btn-approve').onclick = act('host:approveGuess');
  $('btn-continue').onclick = act('host:continueTurn');
  $('btn-replay').onclick = () => {
    if (state && state.track) startListening(state.track);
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
    for (const id of ['btn-start', 'btn-next', 'btn-again']) {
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
    $('spotify-text').textContent = st.state === 'ready' ? `${st.text}. Låtarna spelas här.` : `${st.text}. Låtlinjen behöver Spotify för musiken.`;
    const loggedIn = ['ready', 'connecting'].includes(st.state);
    $('btn-spotify').classList.toggle('hidden', loggedIn);
    $('btn-spotify-out').classList.toggle('hidden', !loggedIn);
    if (state && ['turn', 'challenge'].includes(state.phase)) renderGame();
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
