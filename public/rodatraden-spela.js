/* Röda tråden, mobilen: skriv kopplingen mellan låten och temat. */
(function () {
  const $ = (id) => document.getElementById(id);
  const socket = io();
  const STORAGE_KEY = 'lungvikshjulet-player'; // samma som frågesporten, så att man går med via /spela
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

  let state = null;
  let songKey = null;
  let endAt = 0;
  let total = 1;

  function saved() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (e) { return null; }
  }
  function forget() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignorera */ }
  }
  const toJoin = (drop) => {
    if (drop) forget();
    location.replace('/spela');
  };

  socket.on('connect', () => {
    const s = saved();
    if (!s || !s.token) return toJoin();
    socket.emit('player:join', { code: s.code, name: s.name, token: s.token }, (res) => {
      if (!res || res.error || res.game !== 'tema') toJoin(true);
    });
  });
  socket.on('disconnect', () => {
    $('connecting').textContent = 'Tappade anslutningen, försöker igen…';
    $('connecting').classList.remove('hidden');
  });
  socket.on('kicked', () => toJoin(true));

  socket.on('state', (s) => {
    if (s.game !== 'tema') return;
    if (!s.me) return toJoin(true);
    state = s;
    $('connecting').classList.add('hidden');
    render();
  });

  const show = (id) => {
    for (const sec of document.querySelectorAll('main > section')) sec.classList.toggle('hidden', sec.id !== id);
  };
  const themeText = () => (state.theme ? `${state.theme.emoji} ${state.theme.name}` : '');

  function wait(emoji, title, text, extra = '') {
    show('s-wait');
    $('wait-emoji').textContent = emoji;
    $('wait-title').textContent = title;
    $('wait-text').innerHTML = text || '';
    $('wait-extra').innerHTML = extra;
  }

  function standingsHtml() {
    return `<div class="standings rt-m-standings">${state.standings
      .map((p) => `<div class="standing ${p.id === state.me.id ? 'me' : ''}"><span>${p.rank}.</span><span>${esc(p.name)}</span><span></span><span>${p.score} p</span></div>`)
      .join('')}</div>`;
  }

  function render() {
    const s = state;
    $('me-name').textContent = s.me.name;
    $('me-score').classList.toggle('hidden', s.phase === 'lobby');
    $('me-score').textContent = `${s.me.score} p`;
    const key = `${s.roundNo}/${s.songNo}/${s.phase}`;
    const entered = key !== songKey;
    songKey = key;
    if (['listen', 'reveal'].includes(s.phase)) {
      endAt = performance.now() + s.msLeft;
      if (entered) total = s.phase === 'listen' ? s.answerMs : Math.max(1, s.msLeft);
    }

    switch (s.phase) {
      case 'lobby':
        wait('👋', `Hej ${s.me.name}!`, 'Du är med i Röda tråden. Vänta tills värden väljer tema.',
          `<div class="player-chips" style="justify-content:center">${s.players.map((p) => `<span class="chip">${esc(p.name)}</span>`).join('')}</div>`);
        break;
      case 'pick':
        wait('🎲', 'Värden väljer tema', 'Titta på tv:n.', s.roundNo ? standingsHtml() : '');
        break;
      case 'intro':
        wait(s.theme.emoji, s.theme.name, 'Det här är temat. Snart kommer första låten. Lyssna efter kopplingen i titeln, texten eller artistens namn.');
        if (entered && navigator.vibrate) navigator.vibrate([80, 60, 80]);
        break;
      case 'listen':
        renderAnswer(entered);
        break;
      case 'reveal':
        renderResult();
        break;
      case 'roundEnd':
        wait('📊', `${themeText()} är klart`, 'Så här ligger det till.', standingsHtml());
        break;
      case 'final': {
        const mine = s.standings.find((x) => x.id === s.me.id);
        if (s.winnerIds.includes(s.me.id)) wait('🏆', 'Du vann!', `Grattis! ${mine.score} poäng.`, standingsHtml());
        else wait('🎆', `${s.standings[0].name} vann!`, `Du kom på plats ${mine.rank} med ${mine.score} poäng.`, standingsHtml());
        break;
      }
      default:
        break;
    }
  }

  function renderAnswer(entered) {
    if (state.myAnswer) {
      const a = state.myAnswer;
      const parts = [a.text, a.song, a.artist].filter(Boolean).map(esc).join(' · ');
      wait('✅', 'Svar skickat', `Du svarade <b>${parts}</b>. Väntar på de andra.`);
      return;
    }
    show('s-answer');
    $('a-theme').textContent = themeText();
    $('a-songno').textContent = `Låt ${state.songNo} av ${state.songsPerTheme}`;
    $('a-hard').classList.toggle('hidden', !state.settings.hardRule);
    if (entered) {
      $('a-text').value = '';
      $('a-song').value = '';
      $('a-artist').value = '';
      $('a-error').textContent = '';
      $('btn-send').disabled = false;
    }
  }

  $('a-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const payload = { text: $('a-text').value, song: $('a-song').value, artist: $('a-artist').value };
    $('btn-send').disabled = true;
    socket.emit('player:answer', payload, (res) => {
      if (res && res.error) {
        $('a-error').textContent = res.error;
        $('btn-send').disabled = false;
      } else if (document.activeElement) document.activeElement.blur();
    });
  });

  function renderResult() {
    show('s-result');
    const r = state.result;
    const mine = r.answers.find((a) => a.playerId === state.me.id);
    const box = $('r-box');
    if (!mine) {
      box.className = 'result none';
      $('r-emoji').textContent = '🤷';
      $('r-title').textContent = 'Inget svar';
      $('r-text').textContent = '';
    } else {
      box.className = `result ${mine.points ? 'right' : 'wrong'}`;
      $('r-emoji').textContent = mine.themeOk ? '🎉' : mine.points ? '👍' : '😬';
      $('r-title').textContent = mine.points ? `+${mine.points} ${mine.points === 1 ? 'poäng' : 'poäng'}` : 'Inte rätt den här gången';
      const lines = [`${mine.themeOk ? '✓' : '✗'} ${esc(mine.text || '–')}`];
      if (state.settings.hardRule) {
        lines.push(`${mine.songOk ? '✓' : '✗'} ${esc(mine.song || '–')}`);
        lines.push(`${mine.artistOk ? '✓' : '✗'} ${esc(mine.artist || '–')}`);
      }
      $('r-text').innerHTML = lines.join('<br>');
    }
    $('r-facit').innerHTML = `<div class="muted">Rätt svar</div><div class="rt-m-answer">${esc(r.answer)}</div><div><b>${esc(r.song)}</b><br>${esc(r.artist)}</div>`;
  }

  function tick() {
    if (state) {
      const left = Math.max(0, endAt - performance.now());
      if (state.phase === 'listen') $('a-timer').style.width = `${(left / total) * 100}%`;
      if (state.phase === 'reveal') {
        const text = state.result.last ? `Ställningen visas om ${Math.ceil(left / 1000)} s` : `Nästa låt om ${Math.ceil(left / 1000)} s`;
        if ($('r-next').textContent !== text) $('r-next').textContent = text;
      }
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);
})();
