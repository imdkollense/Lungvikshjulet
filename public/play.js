/* Spelarens mobil: gå med, rösta och svara. */
(function () {
  const $ = (id) => document.getElementById(id);
  const socket = io();
  const STORAGE_KEY = 'lungvikshjulet-player';
  const params = new URLSearchParams(location.search);

  let meta = { categories: [], difficulties: [] };
  let state = null;
  let joined = false;
  let pickedCats = new Set();
  let pickedDiff = null;
  let voteDirty = false;
  let timerEnd = 0;
  let timerTotal = 1;
  let lastQuestionKey = null;
  let resultRound = null;
  let nextAt = 0;

  const catOf = (key) => (meta.allCategories || meta.categories).find((c) => c.key === key) || { key, name: key, emoji: '' };
  const modeCategories = () => (meta.modes && state && meta.modes[state.mode] ? meta.modes[state.mode].categories : meta.categories);
  const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

  function saved() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (e) { return null; }
  }
  function save(data) {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(data)); } catch (e) { /* privat läge */ }
  }
  function forget() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignorera */ }
  }

  function show(id) {
    for (const sec of document.querySelectorAll('main > section')) sec.classList.toggle('hidden', sec.id !== id);
  }

  function showJoin(error) {
    joined = false;
    state = null;
    $('me-name').textContent = 'Lungvikshjulet';
    $('me-score').classList.add('hidden');
    const s = saved();
    $('code').value = (params.get('kod') || (s && s.code) || '').toUpperCase();
    if (s && s.name && !$('name').value) $('name').value = s.name;
    $('join-error').textContent = error || '';
    show('s-join');
  }

  function join(code, name, token) {
    socket.emit('player:join', { code, name, token }, (res) => {
      if (!res || res.error) {
        if (token) forget();
        showJoin(token ? '' : res && res.error);
        return;
      }
      save({ code: res.code, token: res.token, name: res.name });
      // Låtlinjen har en egen mobilsida. Sparad token gör att man kommer in direkt där.
      if (res.game === 'latlinje') {
        location.replace('/latlinjen/spela');
        return;
      }
      if (res.game === 'tema') {
        location.replace('/rodatraden/spela');
        return;
      }
      if (res.game === 'karaoke') {
        location.replace('/karaoke/spela');
        return;
      }
      joined = true;
      if (params.has('kod')) history.replaceState(null, '', '/spela');
    });
  }

  socket.on('connect', () => {
    const s = saved();
    const urlCode = (params.get('kod') || '').toUpperCase();
    if (s && s.token && (!urlCode || urlCode === s.code)) join(s.code, s.name, s.token);
    else showJoin();
  });

  socket.on('kicked', () => {
    forget();
    showJoin('Du togs bort från spelet.');
  });

  $('join-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = $('code').value.trim().toUpperCase();
    const name = $('name').value.trim();
    if (!code || !name) return;
    join(code, name, null);
  });

  socket.on('state', (s) => {
    if (!joined) return;
    const prevPhase = state && state.phase;
    state = s;
    if (!s.me) {
      forget();
      showJoin('Du är inte längre med i spelet.');
      return;
    }
    render(prevPhase);
  });

  function wait(emoji, title, text) {
    show('s-wait');
    $('wait-emoji').textContent = emoji;
    $('wait-title').textContent = title;
    $('wait-text').textContent = text || '';
    $('wait-players').innerHTML = '';
  }

  function render(prevPhase) {
    const s = state;
    $('me-name').textContent = s.me.name;
    $('me-score').classList.toggle('hidden', s.phase === 'lobby');
    $('me-score').textContent = `${s.me.score} p`;

    switch (s.phase) {
      case 'lobby':
        wait('👋', `Hej ${s.me.name}!`, 'Du är med. Vänta tills värden startar spelet.');
        $('wait-players').innerHTML = s.standings.map((p) => `<span class="chip">${esc(p.name)}</span>`).join('');
        break;
      case 'voting':
        renderVote(prevPhase !== 'voting');
        break;
      case 'wheel':
        wait('🎡', 'Titta på tv:n!', `Omgång ${s.round + 1} av ${s.totalRounds} börjar snart.`);
        break;
      case 'spinning':
        wait('🎡', 'Hjulet snurrar…', 'Håll tummarna!');
        break;
      case 'question':
        renderAnswer();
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

  // ---------- Omröstning ----------
  function renderVote(fresh) {
    show('s-vote');
    if (fresh) {
      const v = state.me.vote;
      pickedCats = new Set(v ? v.categories : []);
      pickedDiff = v ? v.difficulty : null;
      voteDirty = false;
    }
    $('vote-cats').innerHTML = modeCategories()
      .map((c) => `<button type="button" class="vote-tile ${pickedCats.has(c.key) ? 'on' : ''}" data-cat="${c.key}"><span class="e">${c.emoji}</span>${esc(c.name)}</button>`)
      .join('');
    $('vote-diff').innerHTML = meta.difficulties
      .map((d) => `<button type="button" class="vote-tile ${pickedDiff === d.key ? 'on' : ''}" data-diff="${d.key}">${esc(d.name)}</button>`)
      .join('');
    const ready = pickedCats.size >= 1 && pickedDiff;
    $('btn-vote').disabled = !ready || (state.me.vote && !voteDirty);
    $('btn-vote').textContent = state.me.vote ? 'Ändra min röst' : 'Skicka min röst';
    $('vote-status').textContent = state.me.vote && !voteDirty ? '✅ Din röst är registrerad. Du kan ändra den tills omröstningen stängs.' : `${pickedCats.size} av 5 valda`;
  }

  $('vote-cats').addEventListener('click', (e) => {
    const b = e.target.closest('[data-cat]');
    if (!b) return;
    const k = b.dataset.cat;
    if (pickedCats.has(k)) pickedCats.delete(k);
    else if (pickedCats.size < 5) pickedCats.add(k);
    voteDirty = true;
    renderVote(false);
  });
  $('vote-diff').addEventListener('click', (e) => {
    const b = e.target.closest('[data-diff]');
    if (!b) return;
    pickedDiff = b.dataset.diff;
    voteDirty = true;
    renderVote(false);
  });
  $('btn-vote').addEventListener('click', () => {
    socket.emit('player:vote', { categories: [...pickedCats], difficulty: pickedDiff }, (res) => {
      $('vote-error').textContent = res && res.error ? res.error : '';
      if (res && res.ok) voteDirty = false;
      if (state) renderVote(false);
    });
  });

  // ---------- Svara ----------
  function renderAnswer() {
    show('s-answer');
    const q = state.question;
    const key = `${state.round}`;
    if (key !== lastQuestionKey) {
      lastQuestionKey = key;
      timerEnd = performance.now() + q.msLeft;
      timerTotal = q.questionMs;
      if (navigator.vibrate) navigator.vibrate(60);
    }
    const c = catOf(q.category);
    $('a-cat').textContent = `${c.emoji} ${c.name} · omgång ${state.round} av ${state.totalRounds}`;
    $('a-text').textContent = q.music ? `${q.text} 🎵` : q.logo || q.portrait ? `${q.text} 👀 Titta på tv:n!` : q.text;
    const mine = state.me.answer;
    $('a-grid').classList.toggle('locked', mine != null);
    $('a-grid').innerHTML = q.options
      .map((o, i) => `<button type="button" class="answer-btn opt-${i} ${mine === i ? 'picked' : ''}" data-i="${i}"><span class="shape">${esc(o)}</span></button>`)
      .join('');
    $('a-status').textContent = mine != null ? 'Svar inskickat! Vänta på de andra…' : '';
  }

  $('a-grid').addEventListener('click', (e) => {
    const b = e.target.closest('[data-i]');
    if (!b || !state || state.me.answer != null) return;
    const index = Number(b.dataset.i);
    // Visa valet direkt, servern bekräftar strax.
    state.me.answer = index;
    renderAnswer();
    socket.emit('player:answer', { index }, (res) => {
      if (res && res.error) $('a-status').textContent = res.error;
    });
  });

  function tick() {
    const left = Math.max(0, timerEnd - performance.now());
    $('a-timer').style.width = `${(left / timerTotal) * 100}%`;
    if (state && state.phase === 'reveal') {
      const secs = Math.ceil(Math.max(0, nextAt - performance.now()) / 1000);
      const text = state.reveal.last ? `Vinnaren visas om ${secs} s` : `Nästa omgång om ${secs} s`;
      if ($('r-next').textContent !== text) $('r-next').textContent = text;
    }
    requestAnimationFrame(tick);
  }
  requestAnimationFrame(tick);

  // ---------- Resultat ----------
  function rankText() {
    const n = state.standings.length;
    const r = state.me.rank;
    if (r === 1) return n > 1 ? '🥇 Du leder!' : '🥇 Du är etta';
    return `Du ligger på plats ${r} av ${n}`;
  }

  function renderResult() {
    show('s-result');
    const { me, reveal, question } = state;
    const box = $('r-box');
    if (me.answer == null) {
      box.className = 'result none';
      $('r-emoji').textContent = '⌛';
      $('r-title').textContent = 'Inget svar';
      $('r-text').textContent = `Rätt svar: ${question.options[reveal.correct]}`;
    } else if (me.answer === reveal.correct) {
      box.className = 'result right';
      $('r-emoji').textContent = '🎉';
      $('r-title').textContent = 'Rätt!';
      $('r-text').textContent = `+${me.lastGain} poäng`;
    } else {
      box.className = 'result wrong';
      $('r-emoji').textContent = '😬';
      $('r-title').textContent = 'Fel!';
      $('r-text').textContent = `Rätt svar: ${question.options[reveal.correct]}`;
    }
    $('r-rank').textContent = rankText();
    if (state.round !== resultRound) {
      resultRound = state.round;
      nextAt = performance.now() + reveal.msLeft;
    }
  }

  function renderFinal() {
    const winners = state.standings.filter((p) => p.rank === 1);
    if (state.me.rank === 1) {
      wait('🏆', winners.length > 1 ? 'Delad seger!' : 'Du vann!', `${state.me.score} poäng. Grattis!`);
    } else {
      wait('🎆', `Du kom på plats ${state.me.rank}`, `Vinnare: ${winners.map((w) => w.name).join(' & ')}. Du fick ${state.me.score} poäng.`);
    }
  }

  fetch('/api/meta')
    .then((r) => r.json())
    .then((m) => {
      meta = m;
      if (state) render(state.phase);
    });
})();
