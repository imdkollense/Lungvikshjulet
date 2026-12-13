/* Låtlinjen, mobilen: placera låtar i sin tidslinje och utmana de andra. */
(function () {
  const $ = (id) => document.getElementById(id);
  const socket = io();
  const { esc, cardHtml, timelineBefore, tokens } = window.Latlinjen;
  const STORAGE_KEY = 'lungvikshjulet-player'; // samma som frågesporten, så att man går med via /spela

  let state = null;
  let pickedGap = null; // vald plats i min tidslinje
  let pickedChallenge = null; // vald plats när jag utmanar
  let turnKey = null;
  let timerEnd = 0;
  let timerTotal = 1;
  let nextAt = 0;

  function saved() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (e) { return null; }
  }
  function forget() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignorera */ }
  }
  const toJoin = (msg) => {
    if (msg) forget();
    location.replace('/spela');
  };

  socket.on('connect', () => {
    const s = saved();
    if (!s || !s.token) return toJoin();
    socket.emit('player:join', { code: s.code, name: s.name, token: s.token }, (res) => {
      if (!res || res.error || res.game !== 'latlinje') toJoin(true);
    });
  });
  socket.on('disconnect', () => {
    $('connecting').textContent = 'Tappade anslutningen, försöker igen…';
    $('connecting').classList.remove('hidden');
  });
  socket.on('kicked', () => toJoin(true));

  socket.on('state', (s) => {
    if (s.game !== 'latlinje') return;
    if (!s.me) return toJoin(true);
    state = s;
    $('connecting').classList.add('hidden');
    render();
  });

  const player = (id) => state.players.find((p) => p.id === id) || { name: '?', timeline: [], tokens: 0, cards: 0 };
  const me = () => player(state.me.id);
  const show = (id) => {
    for (const sec of document.querySelectorAll('main > section')) sec.classList.toggle('hidden', sec.id !== id);
  };

  function wait(emoji, title, text, extra = '') {
    show('s-wait');
    $('wait-emoji').textContent = emoji;
    $('wait-title').textContent = title;
    $('wait-text').innerHTML = text || '';
    $('wait-extra').innerHTML = extra;
  }

  // Vertikal tidslinje med valbara platser. gapLabel(gap) ger innehållet för varje plats.
  function vline(line, gapHtml) {
    const parts = [];
    for (let gap = 0; gap <= line.length; gap += 1) {
      parts.push(gapHtml(gap));
      if (gap < line.length) parts.push(cardHtml(line[gap], 'v'));
    }
    return parts.join('');
  }

  function myLineHtml(title = 'Din tidslinje') {
    const p = me();
    const atRisk = p.cards - (p.saved == null ? p.cards : p.saved);
    return `<div class="ll-section-title">${title} · ${p.cards - atRisk}/${state.settings.target} kort${atRisk ? ` + ${atRisk} 🎲 osparade` : ''}</div>
      <div class="ll-vline static">${p.timeline.map((c) => cardHtml(c, 'v')).join('')}</div>`;
  }

  function render() {
    const s = state;
    $('me-name').textContent = s.me.name;
    $('me-tokens').classList.toggle('hidden', s.phase === 'lobby');
    $('me-tokens').textContent = `${tokens(s.me.tokens)}`;

    const key = s.turn ? `${s.turnNo}/${s.turn.songNo}` : null;
    if (key !== turnKey) {
      turnKey = key;
      pickedGap = null;
      pickedChallenge = null;
      $('g-artist').value = '';
      $('g-song').value = '';
      $('place-error').textContent = '';
      $('c-error').textContent = '';
      if (s.turn && s.turn.activeId === s.me.id && navigator.vibrate) navigator.vibrate([80, 60, 80]);
    }

    switch (s.phase) {
      case 'lobby':
        wait('👋', `Hej ${s.me.name}!`, 'Du är med i Låtlinjen. Vänta tills spelet startar på tv:n.',
          `<div class="player-chips" style="justify-content:center">${s.players.map((p) => `<span class="chip">${esc(p.name)}</span>`).join('')}</div>`);
        break;
      case 'turn':
        if (s.turn.activeId === s.me.id) renderPlace();
        else wait('🎧', `${player(s.turn.activeId).name}s tur`, 'Lyssna du också! Fundera på var låten hör hemma, snart kan du utmana.', myLineHtml());
        break;
      case 'challenge':
        renderChallenge();
        break;
      case 'reveal':
        renderResult();
        break;
      case 'final':
        renderFinal();
        break;
      default:
        break;
    }
  }

  // ---------- Min tur ----------
  function renderPlace() {
    show('s-place');
    const line = me().timeline;
    const streak = state.turn.streak || 0;
    $('place-risk').classList.toggle('hidden', !streak);
    $('place-risk').textContent = streak ? `🎲 ${streak} ${streak === 1 ? 'osparat kort' : 'osparade kort'} står på spel. Fel nu och ${streak === 1 ? 'det ryker' : 'de ryker'}!` : '';
    $('place-line').innerHTML = vline(line, (gap) =>
      gap === pickedGap
        ? `<button type="button" class="tl-card mystery v picked" data-gap="${gap}"><div class="tl-q">🎵 Här?</div></button>`
        : `<button type="button" class="ll-gap" data-gap="${gap}">${gap === 0 ? '＋ Före' : gap === line.length ? '＋ Efter' : '＋ Mellan'}</button>`,
    );
    $('btn-place').disabled = pickedGap == null;
    $('btn-skip').disabled = state.me.tokens < state.rules.skipCost;
    $('btn-buy').disabled = state.me.tokens < state.rules.buyCost;
    const bought = state.lastBuy && state.lastBuy.playerId === state.me.id ? state.lastBuy.card : null;
    $('place-error').textContent = bought ? `Du köpte ${bought.song} (${bought.year}).` : $('place-error').textContent;
  }

  $('place-line').addEventListener('click', (e) => {
    const b = e.target.closest('[data-gap]');
    if (!b) return;
    pickedGap = Number(b.dataset.gap);
    renderPlace();
  });
  $('btn-place').addEventListener('click', () => {
    if (pickedGap == null) return;
    $('btn-place').disabled = true;
    socket.emit('player:place', { gap: pickedGap, guess: { artist: $('g-artist').value, song: $('g-song').value } }, (res) => {
      if (res && res.error) $('place-error').textContent = res.error;
    });
  });
  $('btn-skip').addEventListener('click', () => socket.emit('player:skipSong', null, (res) => res && res.error && ($('place-error').textContent = res.error)));
  $('btn-buy').addEventListener('click', () => socket.emit('player:buy', null, (res) => res && res.error && ($('place-error').textContent = res.error)));

  // ---------- Utmana ----------
  function renderChallenge() {
    const t = state.turn;
    const active = player(t.activeId);
    if (t.activeId === state.me.id) {
      wait('🤞', 'Håll tummarna!', 'De andra funderar på om de ska utmana dig.', myLineHtml());
      return;
    }
    const mine = t.challenges.find((c) => c.playerId === state.me.id);
    const passed = t.passed.includes(state.me.id);
    if (mine || passed || state.me.tokens < state.rules.challengeCost) {
      const text = mine ? 'Du har utmanat. Nu får vi se!' : passed ? 'Du passade.' : 'Du har inga poletter att utmana med.';
      wait(mine ? '⚔️' : '👀', 'Titta på tv:n!', text, '');
      return;
    }
    show('s-challenge');
    if (timerEnd === 0 || $('s-challenge').dataset.turn !== turnKey) {
      $('s-challenge').dataset.turn = turnKey;
      timerEnd = performance.now() + t.msLeft;
      timerTotal = t.challengeMs;
    }
    $('c-title').textContent = `Utmana ${active.name}?`;
    $('c-text').textContent = 'Tror du låten hör hemma någon annanstans? Välj en ledig plats.';
    const free = new Set(t.freeGaps);
    const owner = new Map(t.challenges.map((c) => [c.gap, player(c.playerId).name]));
    if (pickedChallenge != null && !free.has(pickedChallenge)) pickedChallenge = null;
    $('c-line').innerHTML = vline(active.timeline, (gap) => {
      if (gap === t.placement) return `<div class="tl-card mystery v placed"><div class="tl-q">🎵 ${esc(active.name)}s val</div></div>`;
      if (owner.has(gap)) return `<div class="ll-gap taken">🪙 ${esc(owner.get(gap))}</div>`;
      if (gap === pickedChallenge) return `<button type="button" class="ll-gap picked" data-gap="${gap}">⚔️ Här!</button>`;
      return `<button type="button" class="ll-gap" data-gap="${gap}">＋ Här?</button>`;
    });
    $('btn-challenge').disabled = pickedChallenge == null;
  }

  $('c-line').addEventListener('click', (e) => {
    const b = e.target.closest('[data-gap]');
    if (!b) return;
    pickedChallenge = Number(b.dataset.gap);
    renderChallenge();
  });
  $('btn-challenge').addEventListener('click', () => {
    if (pickedChallenge == null) return;
    socket.emit('player:challenge', { gap: pickedChallenge }, (res) => {
      if (res && res.error) $('c-error').textContent = res.error;
    });
  });
  $('btn-pass').addEventListener('click', () => socket.emit('player:pass'));

  // ---------- Facit ----------
  function renderResult() {
    show('s-result');
    const r = state.result;
    const iAmActive = r.activeId === state.me.id;
    const myChallenge = r.challenges.find((c) => c.playerId === state.me.id);
    const box = $('r-box');
    let emoji;
    let title;
    let text = '';
    const lost = (r.lost || []).length;
    if (r.takenBy === state.me.id) {
      box.className = 'result right';
      emoji = '🎉';
      title = iAmActive ? (r.canContinue ? `Rätt! ${r.streak} kort i potten` : 'Rätt! Kortet är ditt') : 'Utmaningen lyckades!';
      text = iAmActive ? (r.canContinue ? 'Våga en låt till, eller stanna och spara korten? Fel nästa gång och potten ryker.' : '') : `Du snodde kortet från ${esc(player(r.activeId).name)}.`;
    } else if (iAmActive) {
      box.className = 'result wrong';
      emoji = '😬';
      title = 'Fel plats';
      text = r.takenBy ? `${esc(player(r.takenBy).name)} tog kortet.` : 'Kortet åker ut.';
      if (lost) text += ` Du förlorade ${lost === 1 ? 'omgångens kort' : `alla ${lost} kort från omgången`}.`;
    } else if (myChallenge) {
      box.className = 'result wrong';
      emoji = '🙈';
      title = 'Utmaningen misslyckades';
    } else {
      box.className = 'result none';
      emoji = r.activeCorrect ? '👏' : '👀';
      title = r.activeCorrect ? `${player(r.activeId).name} hade rätt` : `${player(r.activeId).name} hade fel`;
      if (r.takenBy) text = `${esc(player(r.takenBy).name)} tog kortet.`;
      if (lost) text += ` ${esc(player(r.activeId).name)} förlorade ${lost} kort från omgången.`;
      if (r.canContinue) text += ` ${esc(player(r.activeId).name)} väljer om hen vågar en låt till.`;
    }
    const decide = iAmActive && r.canContinue;
    $('r-decide').classList.toggle('hidden', !decide);
    if (decide) $('btn-stop').textContent = `💾 Stanna och spara ${r.streak} kort`;
    if (iAmActive && r.guess) text += r.guessOk ? (r.tokenGained ? ' Rätt artist och titel: +1 🪙' : ' Rätt artist och titel!') : ' Gissningen räckte inte för en polett.';
    $('r-emoji').textContent = emoji;
    $('r-title').textContent = title;
    $('r-text').innerHTML = text;
    $('r-card').innerHTML = `<div class="ll-section-title">Låten var</div>${cardHtml(r.card, 'v big')}` + myLineHtml();
    if ($('s-result').dataset.turn !== turnKey) {
      $('s-result').dataset.turn = turnKey;
      nextAt = performance.now() + r.msLeft;
    }
  }

  const decideAct = (event) => () => {
    $('btn-continue').disabled = true;
    $('btn-stop').disabled = true;
    socket.emit(event, null, (res) => {
      $('btn-continue').disabled = false;
      $('btn-stop').disabled = false;
      if (res && res.error) $('r-text').textContent = res.error;
    });
  };
  $('btn-continue').addEventListener('click', decideAct('player:continueTurn'));
  $('btn-stop').addEventListener('click', decideAct('player:stopTurn'));

  function renderFinal() {
    const winner = player(state.winnerId);
    const mine = state.standings.find((x) => x.id === state.me.id);
    if (state.winnerId === state.me.id) wait('🏆', 'Du vann!', `Grattis! ${mine.cards} kort i tidslinjen.`, myLineHtml());
    else wait('🎆', `${winner.name} vann!`, `Du kom på plats ${mine.rank} med ${mine.cards} kort.`, myLineHtml());
  }

  function tick() {
    if (state && state.phase === 'challenge') {
      const left = Math.max(0, timerEnd - performance.now());
      $('c-timer').style.width = `${(left / timerTotal) * 100}%`;
    }
    if (state && state.phase === 'reveal') {
      const secs = Math.ceil(Math.max(0, nextAt - performance.now()) / 1000);
      const r = state.result;
      const text = r.gameOver ? `Vinnaren visas om ${secs} s` : r.canContinue ? (r.activeId === state.me.id ? `Korten sparas automatiskt om ${secs} s` : `Väntar på beslut (${secs} s)`) : `Nästa tur om ${secs} s`;
      if ($('r-next').textContent !== text) $('r-next').textContent = text;
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();
