/* Karaoke, värdskärmen: kön, YouTube-videon och sångarnas poäng live på tv:n. */
(function () {
  const $ = (id) => document.getElementById(id);
  const socket = io();
  const { sounds } = window.Effects;
  const { rating, midiToName, PART_LABELS } = window.KaraokeScore;
  const fireworks = window.Effects.createFireworks($('fireworks'));
  const STORAGE_KEY = 'lungvikshjulet-karaoke-host';
  const COLORS = ['#36d1dc', '#ff6fb5', '#ffd23f', '#7dff8a'];
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const thumb = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

  let state = null;
  let prev = { phase: null, perfId: null };
  let endAt = 0;
  let canSearch = false;
  let addSingers = new Set();
  const live = new Map(); // spelar-id -> { score, parts, level, midi, trail: [{t, midi}] }

  // ---------- Session ----------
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
    socket.emit('host:create', { mode: 'karaoke' }, (res) => {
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

  fetch('/api/karaoke/meta').then((r) => r.json()).then((m) => {
    canSearch = !!m.canSearch;
    $('add-input').placeholder = canSearch ? 'Sök låt eller klistra in YouTube-länk' : 'Klistra in YouTube-länk';
  }).catch(() => {});

  socket.on('state', (s) => {
    state = s;
    $('connecting').classList.add('hidden');
    render();
    if (!$('catalog').classList.contains('hidden')) {
      if (s.phase === 'queue') renderCatSingers();
      else $('catalog').classList.add('hidden');
    }
    prev = { phase: s.phase, perfId: s.performance ? s.performance.id : null };
  });

  socket.on('karaoke:live', (d) => applyLive(d));
  function applyLive(d) {
    let l = live.get(d.playerId);
    if (!l) {
      l = { trail: [] };
      live.set(d.playerId, l);
    }
    Object.assign(l, { score: d.score, parts: d.parts, level: d.level, midi: d.midi });
    l.trail.push({ t: performance.now(), midi: d.midi });
    if (l.trail.length > 200) l.trail.shift();
    updateSinger(d.playerId);
  }

  socket.on('karaoke:cheer', ({ emoji, name }) => {
    const el = document.createElement('div');
    el.className = 'ko-cheer';
    el.style.left = `${5 + Math.random() * 85}%`;
    el.innerHTML = `${esc(emoji)}<small>${esc(name)}</small>`;
    $('cheers').appendChild(el);
    setTimeout(() => el.remove(), 3300);
  });

  const show = (id) => {
    for (const sec of document.querySelectorAll('main > section')) sec.classList.toggle('hidden', sec.id !== id);
  };
  const playerName = (id) => (state.players.find((p) => p.id === id) || { name: '?' }).name;
  const names = (ids) => ids.map(playerName).join(' & ');
  const colorOf = (i) => COLORS[i % COLORS.length];

  function render() {
    const s = state;
    const perfId = s.performance ? s.performance.id : null;
    const entered = s.phase !== prev.phase || perfId !== prev.perfId;
    $('code-badge').classList.toggle('hidden', !s.code);
    $('code-badge').textContent = `Kod: ${s.code}`;
    $('head-song').textContent = s.performance ? `· ${s.performance.title}` : '';
    $('hint').classList.toggle('hidden', !['queue', 'ready', 'result'].includes(s.phase));
    endAt = s.msLeft ? performance.now() + s.msLeft : 0;
    if (s.phase !== 'final') fireworks.stop();
    if (!['ready', 'countdown', 'sing', 'scoring'].includes(s.phase)) stopVideo();
    syncVoices();
    renderVoiceControls();
    pcMic.sync();
    switch (s.phase) {
      case 'queue': renderQueue(); break;
      case 'ready':
      case 'countdown':
      case 'sing':
      case 'scoring': renderStage(entered); break;
      case 'result': renderResult(entered); break;
      case 'final': renderFinal(entered); break;
      default: break;
    }
  }

  // ---------- Kön ----------
  function renderQueue() {
    show('s-queue');
    const url = `${location.origin}/spela`;
    $('join-url').textContent = url.replace(/^https?:\/\//, '');
    $('join-code').textContent = state.code;
    const qrSrc = `/qr/${state.code}.svg`;
    if ($('qr').getAttribute('src') !== qrSrc) $('qr').src = qrSrc;
    $('notice').classList.toggle('hidden', !state.notice);
    $('notice').textContent = state.notice;

    $('settings').innerHTML = state.maxSecondsOptions
      .map((n) => `<button type="button" class="ko-toggle ${state.settings.maxSeconds === n ? 'on' : ''}" data-secs="${n}">${n ? `${n} s` : 'Hela låten'}</button>`)
      .join('');

    const q = state.queue;
    $('queue-count').textContent = q.length ? `(${q.length})` : '';
    $('queue').innerHTML = q.length
      ? q.map((e, i) => `<div class="ko-entry">
          <div class="no">${i + 1}</div>
          <img src="${thumb(e.videoId)}" alt="">
          <div><div class="t">${esc(e.title)}</div><div class="who">🎤 ${esc(names(e.singers))}</div></div>
          <div class="btns">
            <button data-play="${e.id}" title="Spela nu">▶</button>
            ${i > 0 ? `<button class="secondary" data-first="${e.id}" title="Flytta först">⬆</button>` : ''}
            <button class="secondary" data-remove="${e.id}" title="Ta bort">✕</button>
          </div>
        </div>`).join('')
      : `<div class="ko-empty">${state.players.length
        ? 'Kön är tom. Lägg till en låt från mobilen: sök på låten eller klistra in en länk från YouTube.'
        : 'Skanna QR-koden med mobilen för att gå med. Sedan väljer ni låtar från mobilen.'}</div>`;

    // Sångare för låtar som läggs till från tv:n.
    for (const id of [...addSingers]) if (!state.players.some((p) => p.id === id)) addSingers.delete(id);
    $('add-singers').innerHTML = state.players.length
      ? `<span class="muted">Sångare:</span>${state.players.map((p) => `<button type="button" class="${addSingers.has(p.id) ? 'on' : ''}" data-singer="${p.id}">${esc(p.name)}</button>`).join('')}`
      : '';

    $('top').innerHTML = state.top.length
      ? state.top.map((t, i) => `<div class="standing ${i === 0 ? 'lead' : ''}"><span>${i + 1}.</span><span>${esc(playerName(t.playerId))}</span><span>${t.score}</span><span class="song">${esc(t.title)}</span></div>`).join('')
      : '<div class="muted">Ingen har sjungit än.</div>';

    const nextUp = q[0];
    $('btn-start').disabled = !nextUp;
    $('btn-start').textContent = nextUp ? `▶ Nästa: ${names(nextUp.singers)}` : '▶ Nästa låt';
    $('btn-finish').classList.toggle('hidden', !state.top.length);
  }

  $('settings').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-secs]');
    if (b) socket.emit('host:settings', { maxSeconds: Number(b.dataset.secs) });
  });

  $('queue').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.play) socket.emit('host:startSong', { entryId: b.dataset.play });
    if (b.dataset.first) socket.emit('host:moveSong', { entryId: b.dataset.first, to: 'first' });
    if (b.dataset.remove) socket.emit('host:removeSong', { entryId: b.dataset.remove });
  });

  $('add-singers').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-singer]');
    if (!b) return;
    const id = b.dataset.singer;
    if (addSingers.has(id)) addSingers.delete(id);
    else addSingers.add(id);
    renderQueue();
  });

  function addFromHost(video, title) {
    $('add-error').textContent = '';
    if (!addSingers.size) {
      $('add-error').textContent = 'Välj vem som ska sjunga först.';
      return;
    }
    socket.emit('host:addSong', { video, title, singers: [...addSingers] }, (res) => {
      if (res && res.error) {
        $('add-error').textContent = res.error;
        return;
      }
      $('add-input').value = '';
      $('add-results').innerHTML = '';
    });
  }

  $('add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('add-input').value.trim();
    if (!text) return;
    $('add-error').textContent = '';
    const v = await fetch(`/api/karaoke/video?v=${encodeURIComponent(text)}`).then((r) => r.json()).catch(() => ({ error: 'Nätverksfel.' }));
    if (!v.error) {
      if (v.embeddable === false) {
        $('add-error').textContent = 'Den videon får inte spelas på andra sajter. Välj en annan version.';
        return;
      }
      addFromHost(v.videoId, v.title);
      return;
    }
    if (!canSearch) {
      $('add-error').textContent = v.error;
      return;
    }
    const res = await fetch(`/api/karaoke/sok?q=${encodeURIComponent(text)}`).then((r) => r.json()).catch(() => ({ error: 'Nätverksfel.' }));
    if (res.error) {
      $('add-error').textContent = res.error;
      return;
    }
    $('add-results').innerHTML = res.results.length
      ? res.results.map((r) => `<button type="button" class="ko-result-row" data-video="${esc(r.videoId)}" data-title="${esc(r.title)}"><img src="${esc(r.thumb)}" alt=""><span>${esc(r.title)}<small>${esc(r.channel)}</small></span></button>`).join('')
      : '<div class="muted">Inga träffar.</div>';
  });

  // ---------- Låtlistan ----------
  const catalog = window.KaraokeCatalog;
  let catTab = 'alla';
  catalog.load().then((d) => $('btn-catalog').classList.toggle('hidden', !d.canPlay)).catch(() => {});

  function renderCatalog() {
    if ($('catalog').classList.contains('hidden')) return;
    catalog.load().then((data) => {
      $('cat-tabs').innerHTML = [{ id: 'alla', name: 'Alla', emoji: '🎵' }, ...data.categories]
        .map((c) => `<button type="button" class="${catTab === c.id ? 'on' : ''}" data-cat="${c.id}">${c.emoji} ${esc(c.name)}</button>`).join('');
      const list = catalog.songs(catTab, $('cat-filter').value);
      $('cat-songs').innerHTML = list.length
        ? list.map((s) => `<button type="button" class="ko-cat-song" data-song="${esc(s.id)}"><b>${esc(s.song)}</b><small>${esc(s.artist)}</small></button>`).join('')
        : '<div class="muted">Inga låtar matchar.</div>';
    });
    renderCatSingers();
  }

  function renderCatSingers() {
    if (!state) return;
    $('cat-singers').innerHTML = state.players.length
      ? `<span class="muted">Vem sjunger?</span>${state.players.map((p) => `<button type="button" class="${addSingers.has(p.id) ? 'on' : ''}" data-singer="${p.id}">${esc(p.name)}</button>`).join('')}`
      : '<span class="muted">Ingen har gått med än. Skanna QR-koden med mobilen först.</span>';
  }

  function catStatus(text, err) {
    $('cat-status').textContent = text;
    $('cat-status').classList.toggle('err', !!err);
  }

  $('btn-catalog').onclick = () => {
    $('catalog').classList.remove('hidden');
    catStatus('Välj sångare och klicka på en låt för att lägga den i kön.');
    renderCatalog();
  };
  $('btn-catalog-close').onclick = () => $('catalog').classList.add('hidden');
  $('cat-filter').addEventListener('input', renderCatalog);
  $('cat-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-cat]');
    if (!b) return;
    catTab = b.dataset.cat;
    renderCatalog();
  });
  $('cat-singers').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-singer]');
    if (!b) return;
    if (addSingers.has(b.dataset.singer)) addSingers.delete(b.dataset.singer);
    else addSingers.add(b.dataset.singer);
    renderCatSingers();
    if (state.phase === 'queue') renderQueue();
  });
  $('cat-songs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-song]');
    if (!b || b.classList.contains('busy')) return;
    if (!addSingers.size) return catStatus('Välj vem som ska sjunga först.', true);
    b.classList.add('busy');
    catStatus('Letar upp en karaokeversion…');
    socket.emit('host:addCatalog', { songId: b.dataset.song, singers: [...addSingers] }, (res) => {
      b.classList.remove('busy');
      if (!res || res.error) return catStatus((res && res.error) || 'Något gick fel.', true);
      b.classList.add('added');
      catStatus(`${b.querySelector('b').textContent} ligger nu i kön.`);
    });
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') $('catalog').classList.add('hidden');
  });

  $('add-results').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-video]');
    if (b) addFromHost(b.dataset.video, b.dataset.title);
  });

  // ---------- YouTube ----------
  let yt = null;
  let ytReady = false;
  let ytVideo = null;
  let wantPlay = false;
  let reportedPlaying = null;
  let autoplayTimer = null;

  window.onYouTubeIframeAPIReady = () => {
    yt = new YT.Player('yt', {
      width: '100%',
      height: '100%',
      playerVars: { autoplay: 0, controls: 1, rel: 0, playsinline: 1, iv_load_policy: 3, modestbranding: 1, origin: location.origin },
      events: {
        onReady: () => {
          ytReady = true;
          if (state && state.phase === 'sing' && state.performance) playVideo(state.performance.videoId);
          else if (state) render();
        },
        onStateChange: onYtState,
        onError: onYtError,
      },
    });
  };
  const tag = document.createElement('script');
  tag.src = 'https://www.youtube.com/iframe_api';
  tag.onerror = () => { window.ytLoadFailed = true; };
  document.head.appendChild(tag);

  function reportPlaying(playing) {
    if (reportedPlaying === playing) return;
    reportedPlaying = playing;
    socket.emit('host:playback', { playing });
  }

  function onYtState(ev) {
    if (!state || state.phase !== 'sing') return;
    if (ev.data === YT.PlayerState.PLAYING) {
      clearTimeout(autoplayTimer);
      hideOverlay();
      reportPlaying(true);
    } else if (ev.data === YT.PlayerState.PAUSED || ev.data === YT.PlayerState.BUFFERING) {
      reportPlaying(false);
    } else if (ev.data === YT.PlayerState.ENDED) {
      reportPlaying(false);
      socket.emit('host:endSong');
    }
  }

  function onYtError(ev) {
    if (!state || !state.performance) return;
    const reason = { 100: 'finns inte längre', 101: 'får inte spelas på andra sajter', 150: 'får inte spelas på andra sajter' }[ev.data] || '';
    ytVideo = null;
    socket.emit('host:videoError', { videoId: state.performance.videoId, reason });
  }

  function cueVideo(id) {
    if (!ytReady) return;
    if (ytVideo !== id) {
      yt.cueVideoById(id);
      ytVideo = id;
    }
  }

  function playVideo(id) {
    wantPlay = true;
    reportedPlaying = null;
    if (!ytReady) return;
    if (ytVideo !== id) {
      yt.loadVideoById(id);
      ytVideo = id;
    } else {
      yt.seekTo(0, true);
      yt.playVideo();
    }
    try { yt.unMute(); yt.setVolume(100); } catch (e) { /* ignorera */ }
    // Om webbläsaren stoppar uppspelningen utan klick: visa en knapp.
    clearTimeout(autoplayTimer);
    autoplayTimer = setTimeout(() => {
      if (state && state.phase === 'sing' && yt.getPlayerState() !== YT.PlayerState.PLAYING) {
        overlay('▶', 'Klicka för att starta videon', [], '<button id="btn-play">▶ Spela</button>');
        $('btn-play').onclick = () => { yt.playVideo(); hideOverlay(); };
      }
    }, 4000);
  }

  function stopVideo() {
    clearTimeout(autoplayTimer);
    if (wantPlay && ytReady) {
      try { yt.stopVideo(); } catch (e) { /* ignorera */ }
    }
    wantPlay = false;
    reportedPlaying = null;
  }

  // ---------- Sångarnas röst i högtalarna ----------
  // Rösten kommer antingen direkt från mobilen (WebRTC) eller, om det inte går, som små ljudpaket
  // via servern. Den spelas i datorns ljudutgång, alltså anläggningen.
  const RELAY_RATE = 16000;
  const VOLUME_KEY = 'lungvikshjulet-karaoke-rostvolym';
  const MAX_VOLUME = 500; // procent. Mobilens mikrofon ger ofta svag signal (särskilt iPhone), så det behövs förstärkning.
  const voices = new Map(); // spelar-id -> { pc, sid, audio, connected, analyser }
  const relays = new Map(); // spelar-id -> { next, last, analyser }
  const asked = new Set(); // sångare vi bett koppla upp igen (t.ex. efter omladdning av tv:n)
  let volume = Number(localStorage.getItem(VOLUME_KEY) || 250);
  if (!Number.isFinite(volume)) volume = 250;
  let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
  fetch('/api/karaoke/ice').then((r) => r.json()).then((d) => { if (Array.isArray(d.iceServers)) iceServers = d.iceServers; }).catch(() => {});
  let blocked = false; // webbläsaren stoppade ljudet tills någon klickar

  // Ljudgraf: röst -> master (volym, upp till 500 %) -> kompressor -> högtalarna.
  // Kompressorn tar ner topparna så att den förstärkta rösten inte spricker.
  let master = null;
  function audioCtx() {
    const ctx = window.Effects.unlockAudio();
    if (ctx && !master) {
      master = ctx.createGain();
      master.gain.value = volume / 100;
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -20;
      comp.knee.value = 10;
      comp.ratio.value = 8;
      comp.attack.value = 0.003;
      comp.release.value = 0.15;
      master.connect(comp).connect(ctx.destination);
    }
    return ctx;
  }
  function meter(ctx) {
    const a = ctx.createAnalyser();
    a.fftSize = 512;
    return a;
  }
  function levelOf(analyser) {
    if (!analyser) return 0;
    const buf = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(buf);
    let sum = 0;
    for (let i = 0; i < buf.length; i += 1) sum += buf[i] * buf[i];
    const db = 20 * Math.log10(Math.sqrt(sum / buf.length) + 1e-6);
    return Math.max(0, Math.min(1, (db + 60) / 50));
  }

  // Klick var som helst låser upp ljudet om webbläsaren har stoppat det.
  function unlock() {
    const ctx = audioCtx();
    if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
    for (const v of voices.values()) if (v.audio && v.audio.paused) v.audio.play().then(() => { blocked = false; }).catch(() => {});
    blocked = false;
  }
  window.addEventListener('pointerdown', unlock);
  window.addEventListener('keydown', unlock);

  function closeVoice(id) {
    const v = voices.get(id);
    if (!v) return;
    v.pc.close();
    if (v.audio) {
      v.audio.srcObject = null;
      v.audio.remove();
    }
    if (v.analyser) v.analyser.disconnect();
    if (v.source) v.source.disconnect();
    voices.delete(id);
  }

  socket.on('karaoke:rtc', async ({ from, data }) => {
    if (!data || !state) return;
    if (data.sdp && data.sdp.type === 'offer') {
      closeVoice(from);
      const singing = state.performance && state.performance.singers.some((x) => x.id === from);
      if (!state.settings.voice || !singing) return;
      const pc = new RTCPeerConnection({ iceServers });
      const sid = data.sid;
      const v = { pc, sid, audio: null, connected: false, analyser: null };
      voices.set(from, v);
      pc.onicecandidate = (e) => {
        if (e.candidate) socket.emit('host:rtc', { to: from, data: { sid, candidate: e.candidate.toJSON() } });
      };
      pc.onconnectionstatechange = () => {
        v.connected = pc.connectionState === 'connected';
      };
      pc.ontrack = (e) => {
        // Be webbläsaren spela upp så fort som möjligt i stället för att buffra.
        try { e.receiver.jitterBufferTarget = 0; } catch (err) { /* äldre webbläsare */ }
        try { e.receiver.playoutDelayHint = 0; } catch (err) { /* äldre webbläsare */ }
        const stream = e.streams[0] || new MediaStream([e.track]);
        // Ljudet spelas via Web Audio för att kunna förstärkas. Ett tyst audio-element behövs ändå,
        // annars hämtar Chrome inte ljudet från uppkopplingen.
        const audio = document.createElement('audio');
        audio.autoplay = true;
        audio.muted = true;
        audio.srcObject = stream;
        document.body.appendChild(audio);
        v.audio = audio;
        audio.play().catch(() => {});
        const ctx = audioCtx();
        if (ctx) {
          v.analyser = meter(ctx);
          v.source = ctx.createMediaStreamSource(stream);
          v.source.connect(v.analyser);
          v.analyser.connect(master);
          if (ctx.state !== 'running') blocked = true;
        }
      };
      try {
        await pc.setRemoteDescription(data.sdp);
        const answer = await pc.createAnswer();
        answer.sdp = lowLatencyOpus(answer.sdp);
        await pc.setLocalDescription(answer);
        socket.emit('host:rtc', { to: from, data: { sid, sdp: pc.localDescription.toJSON() } });
      } catch (e) {
        closeVoice(from);
      }
    } else if (data.candidate) {
      const v = voices.get(from);
      if (v && v.sid === data.sid) v.pc.addIceCandidate(data.candidate).catch(() => {});
    }
  });

  // Reservvägen: ljudpaket via servern spelas upp i följd med en liten buffert.
  socket.on('karaoke:pcm', ({ from, buf }) => {
    if (!state || !state.settings.voice) return;
    const ctx = audioCtx();
    if (!ctx) return;
    let r = relays.get(from);
    if (!r) {
      r = { next: 0, last: 0, analyser: meter(ctx) };
      r.analyser.connect(master);
      relays.set(from, r);
    }
    r.last = performance.now();
    if (ctx.state !== 'running') {
      blocked = true;
      return;
    }
    const pcm = new Int16Array(buf);
    const ab = ctx.createBuffer(1, pcm.length, RELAY_RATE);
    const ch = ab.getChannelData(0);
    for (let i = 0; i < pcm.length; i += 1) ch[i] = pcm[i] / 32768;
    const src = ctx.createBufferSource();
    src.buffer = ab;
    src.connect(r.analyser);
    const now = ctx.currentTime;
    // Håll bufferten kort: hamnar vi efter eller för långt fram börjar vi om.
    if (r.next < now + 0.01 || r.next > now + 0.2) r.next = now + 0.05;
    src.start(r.next);
    r.next += ab.duration;
  });

  // Stänger röster som inte ska höras längre och ber sångare som saknar uppkoppling att försöka igen.
  function syncVoices() {
    if (state.settings.micSource === 'dator') {
      for (const id of [...voices.keys()]) closeVoice(id);
      for (const [id, r] of [...relays]) {
        r.analyser.disconnect();
        relays.delete(id);
      }
      return;
    }
    const perf = state.performance;
    const onStage = perf && ['ready', 'countdown', 'sing'].includes(state.phase);
    const singers = onStage ? perf.singers.map((x) => x.id) : [];
    for (const id of [...voices.keys()]) if (!state.settings.voice || !singers.includes(id)) closeVoice(id);
    for (const [id, r] of [...relays]) {
      if (!state.settings.voice || !singers.includes(id)) {
        r.analyser.disconnect();
        relays.delete(id);
      }
    }
    if (!onStage) asked.clear();
    if (!state.settings.voice) return;
    for (const x of onStage ? perf.singers : []) {
      if (x.ready && !voices.has(x.id) && !asked.has(x.id)) {
        // Mobilen kopplar normalt upp själv. Kom ingen uppkoppling (t.ex. för att tv:n laddats om), be om en ny.
        asked.add(x.id);
        setTimeout(() => {
          const still = state && state.settings.voice && state.performance && state.performance.singers.some((y) => y.id === x.id);
          const r = relays.get(x.id);
          if (still && !voices.has(x.id) && !(r && performance.now() - r.last < 1500)) socket.emit('host:rtc', { to: x.id, data: { restart: true } });
        }, 3000);
      }
    }
  }

  // Ber mobilen skicka Opus i 10 ms-paket (i stället för 20) och utan DTX. Sparar några millisekunder.
  function lowLatencyOpus(sdp) {
    const m = sdp.match(/a=rtpmap:(\d+) opus\/48000/i);
    if (!m) return sdp;
    const pt = m[1];
    sdp = sdp.replace(new RegExp(`a=fmtp:${pt} ([^\r\n]*)`), (line, params) => {
      const kept = params.split(';').map((x) => x.trim()).filter((x) => x && !/^(minptime|usedtx)=/.test(x));
      return `a=fmtp:${pt} ${[...kept, 'minptime=10', 'usedtx=0'].join(';')}`;
    });
    if (!/a=ptime:/.test(sdp)) sdp = sdp.replace(/(a=rtpmap:\d+ opus\/48000[^\r\n]*\r?\n)/i, '$1a=ptime:10\r\n');
    return sdp;
  }

  // ---------- Uppmätt fördröjning ----------
  // Direkt: halva tur-och-retur-tiden + mottagarens buffert + ljudpaketet. Via servern: svarstiden mot
  // servern + buffert. Till det kommer datorns ljudutgång (t.ex. HDMI eller Bluetooth), som visas separat.
  let serverRtt = 0;
  setInterval(() => {
    const t = performance.now();
    socket.emit('karaoke:ping', null, () => { serverRtt = performance.now() - t; });
  }, 3000);

  function outputLatencyMs() {
    const ctx = master && master.context;
    if (!ctx) return 0;
    return Math.round(((ctx.outputLatency || 0) + (ctx.baseLatency || 0)) * 1000);
  }

  setInterval(async () => {
    for (const v of voices.values()) {
      if (!v.connected) continue;
      try {
        const stats = await v.pc.getStats();
        let rtt = 0;
        let jb = null;
        stats.forEach((st) => {
          if (st.type === 'candidate-pair' && st.nominated && st.currentRoundTripTime != null) rtt = st.currentRoundTripTime;
          if (st.type === 'inbound-rtp' && st.kind === 'audio') jb = st;
        });
        let buffer = 0;
        if (jb && jb.jitterBufferEmittedCount) {
          const prev = v.lastJb;
          const dDelay = prev ? jb.jitterBufferDelay - prev.delay : jb.jitterBufferDelay;
          const dCount = prev ? jb.jitterBufferEmittedCount - prev.count : jb.jitterBufferEmittedCount;
          if (dCount > 0) buffer = dDelay / dCount;
          v.lastJb = { delay: jb.jitterBufferDelay, count: jb.jitterBufferEmittedCount };
        }
        v.latency = Math.round((rtt / 2 + buffer) * 1000 + 15); // + ljudpaket och kodning
      } catch (e) { /* uppkopplingen stängd */ }
    }
  }, 1000);

  function latencyText(ms) {
    if (!ms) return '';
    const out = outputLatencyMs();
    return out > 15 ? ` · ≈ ${ms} ms + ljudutgång ${out} ms` : ` · ≈ ${ms} ms`;
  }

  // Status och nivåmätare per sångare, så att man ser om rösten kommer fram.
  function voiceStatus(id) {
    if (state.settings.micSource === 'dator') {
      if (!pcMic.running) return { text: '🎙️ Datorns mikrofon är inte igång', level: 0 };
      const out = outputLatencyMs();
      const via = state.settings.voice ? `i högtalarna${out > 15 ? ` · ljudutgång ${out} ms` : ''}` : 'bara poäng';
      return { text: `🎙️ Datorns mikrofon, ${via}`, level: pcMic.level, ok: state.settings.voice };
    }
    if (!state.settings.voice) return { text: '🔇 Rösten är avstängd', level: 0 };
    const r = relays.get(id);
    if (r && performance.now() - r.last < 1500) {
      const ctx = master && master.context;
      const lead = ctx ? Math.max(0, r.next - ctx.currentTime) : 0.05;
      const ms = Math.round(serverRtt + lead * 1000 + 21);
      return { text: `🐢 Via servern${latencyText(ms)}`, level: levelOf(r.analyser), ok: true };
    }
    const v = voices.get(id);
    if (v && v.connected) return { text: `🔊 Direkt via wifi${latencyText(v.latency)}`, level: levelOf(v.analyser), ok: true };
    const singer = state.performance && state.performance.singers.find((x) => x.id === id);
    if (!singer || !singer.ready) return { text: '🎤 Väntar på mikrofonen', level: 0 };
    return { text: '⏳ Kopplar upp rösten…', level: 0 };
  }

  setInterval(() => {
    if (!state || !state.performance) return;
    for (const x of state.performance.singers) {
      const el = $(`singer-${x.id}`);
      if (!el) continue;
      const st = voiceStatus(x.id);
      el.querySelector('.mic-on').textContent = st.ok ? '🔊' : '';
      el.querySelector('.voice-st').textContent = st.text;
      el.querySelector('.voice-lv div').style.width = `${Math.round(st.level * 100)}%`;
    }
    const ctx = window.Effects.unlockAudio && master ? master.context : null;
    const pcMicOn = state.settings.micSource === 'dator';
    const needClick = ((state.settings.voice && ['ready', 'countdown', 'sing'].includes(state.phase)) || pcMicOn)
      && (blocked || (ctx && ctx.state !== 'running'));
    $('sound-unlock').classList.toggle('hidden', !needClick);
  }, 120);

  // ---------- Datorns mikrofon (t.ex. USB-mikrofon) ----------
  // Tv:n räknar poängen själv, precis som mobilen gör, och kan spela rösten i högtalarna
  // via webbläsaren med kort fördröjning.
  const K = window.KaraokeScore;
  const DEVICE_KEY = 'lungvikshjulet-karaoke-mikrofon';
  const pcMic = {
    running: false,
    starting: false,
    error: '',
    stream: null,
    source: null,
    analyser: null,
    monitor: null,
    buf: null,
    timer: null,
    floor: null,
    last: 0,
    lastSend: 0,
    level: 0,
    midi: null,
    scorer: null,
    perfId: null,
    finished: null,
    devices: [],
    deviceId: localStorage.getItem(DEVICE_KEY) || '',

    async start() {
      if (this.running || this.starting) return;
      this.starting = true;
      this.error = '';
      try {
        const ctx = audioCtx();
        const audio = { echoCancellation: false, noiseSuppression: false, autoGainControl: false, latency: 0 };
        if (this.deviceId) audio.deviceId = { exact: this.deviceId };
        try {
          this.stream = await navigator.mediaDevices.getUserMedia({ audio });
        } catch (e) {
          if (!this.deviceId || e.name !== 'OverconstrainedError') throw e;
          delete audio.deviceId; // sparad mikrofon finns inte längre, ta standardmikrofonen
          this.stream = await navigator.mediaDevices.getUserMedia({ audio });
        }
        this.source = ctx.createMediaStreamSource(this.stream);
        this.analyser = ctx.createAnalyser();
        this.analyser.fftSize = 2048;
        this.buf = new Float32Array(this.analyser.fftSize);
        this.monitor = ctx.createGain();
        this.monitor.gain.value = 0;
        this.source.connect(this.analyser);
        this.source.connect(this.monitor);
        this.monitor.connect(master);
        this.floor = null;
        this.last = performance.now();
        this.timer = setInterval(() => this.frame(), 50);
        this.running = true;
        await this.listDevices();
        const track = this.stream.getAudioTracks()[0];
        const settings = track && track.getSettings ? track.getSettings() : {};
        if (settings.deviceId) this.deviceId = settings.deviceId;
      } catch (e) {
        this.error = e && e.name === 'NotAllowedError'
          ? 'Mikrofonen är blockerad. Klicka på låset i adressfältet och tillåt mikrofon.'
          : 'Hittar ingen mikrofon. Kontrollera att den är inkopplad.';
        this.stop();
      } finally {
        this.starting = false;
        if (state) render();
      }
    },

    stop() {
      clearInterval(this.timer);
      this.timer = null;
      if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
      if (this.source) this.source.disconnect();
      if (this.monitor) this.monitor.disconnect();
      this.stream = null;
      this.source = null;
      this.monitor = null;
      this.running = false;
      this.level = 0;
      this.midi = null;
    },

    async listDevices() {
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        this.devices = all.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications');
      } catch (e) {
        this.devices = [];
      }
    },

    frame() {
      const now = performance.now();
      const dt = now - this.last;
      this.last = now;
      const ctx = this.analyser.context;
      this.analyser.getFloatTimeDomainData(this.buf);
      const r = K.rms(this.buf);
      if (this.floor == null) this.floor = Math.max(r, 0.0005);
      else if (r < this.floor) this.floor = this.floor * 0.8 + r * 0.2;
      else this.floor = this.floor * 0.997 + r * 0.003;
      this.floor = Math.max(this.floor, 0.0005);
      const aboveDb = 20 * Math.log10(Math.max(r, 1e-6) / this.floor);
      let midi = null;
      if (aboveDb > 6 && r > 0.004) {
        const p = K.detectPitch(this.buf, ctx.sampleRate);
        if (p && p.clarity > 0.85) midi = K.freqToMidi(p.freq);
      }
      this.level = Math.max(0, Math.min(1, aboveDb / 30));
      this.midi = midi;
      const lv = $('pcmic-level');
      if (lv) lv.style.width = `${Math.round(this.level * 100)}%`;
      if (!state || state.settings.micSource !== 'dator') return;
      const perf = state.performance;
      if (this.scorer && state.phase === 'sing' && perf && perf.playing) this.scorer.add({ dt, midi, aboveDb: midi != null ? aboveDb : 0 });
      if (perf && ['ready', 'countdown', 'sing'].includes(state.phase) && now - this.lastSend > 200) {
        this.lastSend = now;
        const res = this.scorer ? this.scorer.result() : { score: 0, parts: {} };
        const d = { score: res.score, parts: res.parts, level: this.level, midi };
        for (const x of perf.singers) applyLive({ ...d, playerId: x.id });
        socket.emit('host:micLive', d);
      }
    },

    // Startar och stoppar efter inställningen, hanterar poängräkningen per låt och spelar rösten i högtalarna.
    sync() {
      const on = state.settings.micSource === 'dator';
      if (!on) {
        if (this.running) this.stop();
        return;
      }
      if (!this.running && !this.starting && !this.error) this.start();
      const perf = state.performance;
      if (perf && perf.id !== this.perfId && perf.id !== this.finished) {
        this.perfId = perf.id;
        this.scorer = new K.Scorer();
      }
      if (state.phase === 'scoring' && this.scorer && this.perfId) {
        const res = this.scorer.result();
        socket.emit('host:micFinal', { score: res.score, parts: res.parts, key: res.key });
        this.finished = this.perfId;
        this.scorer = null;
        this.perfId = null;
      }
      if (this.monitor) {
        const onStage = perf && ['ready', 'countdown', 'sing'].includes(state.phase);
        this.monitor.gain.value = state.settings.voice && onStage ? 1 : 0;
      }
    },
  };

  function renderMicControls() {
    const src = state.settings.micSource;
    for (const b of document.querySelectorAll('[data-mic]')) b.classList.toggle('on', b.dataset.mic === src);
    $('pcmic').classList.toggle('hidden', src !== 'dator');
    if (src !== 'dator') return;
    const sel = $('pcmic-device');
    const opts = pcMic.devices.map((d, i) => `<option value="${esc(d.deviceId)}" ${d.deviceId === pcMic.deviceId ? 'selected' : ''}>${esc(d.label || `Mikrofon ${i + 1}`)}</option>`).join('');
    if (document.activeElement !== sel && sel.innerHTML !== opts) sel.innerHTML = opts || '<option>Ingen mikrofon hittad</option>';
    $('pcmic-help').textContent = pcMic.error
      || (pcMic.starting ? 'Startar mikrofonen…'
        : 'Använder du Windows "Lyssna på den här enheten": stäng av Röst i högtalarna nedan, annars hörs rösten dubbelt.');
  }

  $('mic-source').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-mic]');
    if (!b) return;
    pcMic.error = '';
    socket.emit('host:settings', { micSource: b.dataset.mic }, (res) => {
      if (res && res.error) $('pcmic-help').textContent = res.error;
    });
  });
  $('pcmic-device').addEventListener('change', (e) => {
    pcMic.deviceId = e.target.value;
    try { localStorage.setItem(DEVICE_KEY, pcMic.deviceId); } catch (err) { /* ignorera */ }
    pcMic.stop();
    pcMic.error = '';
    pcMic.start();
  });
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) {
    navigator.mediaDevices.addEventListener('devicechange', () => pcMic.listDevices().then(() => state && renderMicControls()));
  }

  function renderVoiceControls() {
    renderMicControls();
    const on = state.settings.voice;
    for (const b of document.querySelectorAll('[data-voice]')) {
      b.classList.toggle('on', on);
      b.textContent = on ? '🔊 Röst i högtalarna: på' : '🔇 Röst i högtalarna: av';
    }
    for (const el of document.querySelectorAll('[data-volume-val]')) el.textContent = `${volume} %`;
    for (const r of document.querySelectorAll('[data-volume]')) {
      if (document.activeElement !== r) r.value = volume;
      r.disabled = !on;
    }
  }

  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-voice]');
    if (b && state) socket.emit('host:settings', { voice: !state.settings.voice });
  });
  document.addEventListener('input', (e) => {
    const r = e.target.closest('[data-volume]');
    if (!r) return;
    volume = Number(r.value);
    try { localStorage.setItem(VOLUME_KEY, String(volume)); } catch (err) { /* ignorera */ }
    if (master) master.gain.value = volume / 100;
    for (const other of document.querySelectorAll('[data-volume]')) if (other !== r) other.value = volume;
    for (const el of document.querySelectorAll('[data-volume-val]')) el.textContent = `${volume} %`;
  });

  // ---------- Scenen ----------
  function overlay(title, text, chips = [], actions = '', isCount = false) {
    $('overlay').classList.remove('hidden');
    $('overlay-title').textContent = title;
    $('overlay-title').classList.toggle('count', isCount);
    $('overlay-text').textContent = text;
    $('overlay-chips').innerHTML = chips.map((c) => `<span class="chip ${c.done ? 'done' : ''}">${esc(c.name)}</span>`).join('');
    $('overlay-actions').innerHTML = actions;
  }
  function hideOverlay() {
    $('overlay').classList.add('hidden');
  }

  let lastCount = null;
  function renderStage(entered) {
    show('s-stage');
    const perf = state.performance;
    if (!perf) return;
    $('now-title').textContent = `🎤 ${names(perf.singers.map((x) => x.id))} · ${perf.title}`;
    if (entered && state.phase === 'ready') {
      live.clear();
      buildSingers(perf);
    }
    if (!$('singers').children.length) buildSingers(perf);
    $('btn-end').classList.toggle('hidden', state.phase !== 'sing');
    $('btn-cancel').classList.toggle('hidden', state.phase === 'scoring');

    if (state.phase === 'ready' && state.settings.micSource === 'dator') {
      cueVideo(perf.videoId);
      const skipped = state.notice ? `⚠️ ${state.notice} ` : '';
      overlay('🎙️ Ta mikrofonen!', `${skipped}${names(perf.singers.map((x) => x.id))} sjunger. ${pcMic.running ? 'Sjung lite för att testa.' : 'Mikrofonen är inte igång, välj den i kön.'}`, [],
        '<button id="btn-force">▶ Starta låten</button>');
      $('btn-force').onclick = () => socket.emit('host:forceStart');
    } else if (state.phase === 'ready') {
      cueVideo(perf.videoId);
      const chips = perf.singers.map((x) => ({ name: playerName(x.id), done: x.ready }));
      const skipped = state.notice ? `⚠️ ${state.notice} ` : '';
      overlay('🎤 Gör er redo!', `${skipped}${names(perf.singers.map((x) => x.id))}: tryck på mikrofonknappen i mobilen.`, chips,
        '<button id="btn-force" class="secondary">Starta ändå</button>');
      $('btn-force').onclick = () => socket.emit('host:forceStart');
      if (window.ytLoadFailed) $('overlay-text').textContent += ' (YouTube gick inte att ladda, kontrollera nätverket.)';
    } else if (state.phase === 'countdown') {
      cueVideo(perf.videoId);
      lastCount = null;
      tickCountdown();
    } else if (state.phase === 'sing') {
      if (entered) {
        hideOverlay();
        playVideo(perf.videoId);
      }
    } else if (state.phase === 'scoring') {
      try { yt && ytReady && yt.pauseVideo(); } catch (e) { /* ignorera */ }
      overlay('🎶', 'Räknar poäng…');
    }
    $('limit').classList.toggle('hidden', !(state.phase === 'sing' && state.settings.maxSeconds && perf.playing));
  }

  function tickCountdown() {
    if (!state || state.phase !== 'countdown') return;
    const n = Math.max(1, Math.ceil((endAt - performance.now()) / 1000));
    if (n !== lastCount) {
      lastCount = n;
      overlay(String(n), 'Snart börjar låten', [], '', true);
      sounds.tick();
    }
    requestAnimationFrame(tickCountdown);
  }

  function buildSingers(perf) {
    $('singers').classList.toggle('many', perf.singers.length > 1);
    $('singers').innerHTML = perf.singers.map((x, i) => `<div class="ko-singer" id="singer-${x.id}" style="--c:${colorOf(i)}">
        <div class="name">${esc(playerName(x.id))}<span class="mic-on"></span></div>
        <div class="score">0</div>
        <div class="note">&nbsp;</div>
        <div class="voice-st"></div>
        <div class="ko-level voice-lv" title="Rösten i högtalarna"><div></div></div>
        <div class="ko-level"><div></div></div>
        <canvas></canvas>
        <div class="bars">${Object.entries(PART_LABELS).map(([k, label]) => `<div class="bar"><span>${label}</span><i><b data-part="${k}" style="width:0"></b></i></div>`).join('')}</div>
      </div>`).join('');
  }

  function updateSinger(id) {
    const el = $(`singer-${id}`);
    const l = live.get(id);
    if (!el || !l) return;
    el.querySelector('.score').textContent = l.score;
    el.querySelector('.note').textContent = l.midi ? `♪ ${midiToName(l.midi)}` : ' ';
    el.querySelector('.ko-level div').style.width = `${Math.round(l.level * 100)}%`;
    for (const b of el.querySelectorAll('b[data-part]')) b.style.width = `${(l.parts && l.parts[b.dataset.part]) || 0}%`;
  }

  // Tonkurvan: de senaste åtta sekunderna som en linje som rullar åt vänster.
  const TRAIL_MS = 8000;
  function drawTrails() {
    requestAnimationFrame(drawTrails);
    if (!state || !['sing', 'countdown', 'ready'].includes(state.phase)) return;
    const now = performance.now();
    for (const el of document.querySelectorAll('.ko-singer')) {
      const id = el.id.slice('singer-'.length);
      const l = live.get(id);
      const canvas = el.querySelector('canvas');
      const dpr = window.devicePixelRatio || 1;
      const w = Math.round(canvas.clientWidth * dpr);
      const h = Math.round(canvas.clientHeight * dpr);
      if (!w || !h) continue;
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.lineWidth = 1;
      for (let i = 1; i < 6; i += 1) {
        ctx.beginPath();
        ctx.moveTo(0, (h * i) / 6);
        ctx.lineTo(w, (h * i) / 6);
        ctx.stroke();
      }
      if (!l) continue;
      const pts = l.trail.filter((p) => now - p.t < TRAIL_MS);
      const voiced = pts.filter((p) => p.midi);
      if (!voiced.length) continue;
      const mids = voiced.map((p) => p.midi).sort((a, b) => a - b);
      const center = mids[mids.length >> 1];
      const range = 14; // halvtoner som syns
      const y = (m) => h / 2 - ((m - center) / range) * h;
      ctx.strokeStyle = getComputedStyle(el).getPropertyValue('--c') || '#36d1dc';
      ctx.lineWidth = 4 * dpr;
      ctx.lineCap = 'round';
      ctx.beginPath();
      let drawing = false;
      for (const p of pts) {
        const x = w - ((now - p.t) / TRAIL_MS) * w;
        if (!p.midi) {
          drawing = false;
          continue;
        }
        if (!drawing) ctx.moveTo(x, y(p.midi));
        else ctx.lineTo(x, y(p.midi));
        drawing = true;
      }
      ctx.stroke();
    }
    if (state.phase === 'sing' && state.settings.maxSeconds && state.performance && state.performance.playing && endAt) {
      const left = Math.max(0, Math.ceil((endAt - now) / 1000));
      $('limit').textContent = `⏱ ${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
    }
  }
  requestAnimationFrame(drawTrails);

  $('btn-end').onclick = () => socket.emit('host:endSong');
  $('btn-cancel').onclick = () => socket.emit('host:cancelSong', { reason: '' });

  // ---------- Resultat ----------
  function renderResult(entered) {
    show('s-result');
    const r = state.result;
    if (!r) return;
    if (entered) {
      const perfSingers = r.scores.map((x) => x.playerId);
      $('result-song').textContent = r.title;
      $('record').classList.toggle('hidden', !r.newRecord);
      $('result-cards').innerHTML = r.scores.map((sc, i) => {
        const rt = rating(sc.score);
        return `<div class="ko-card" style="--c:${colorOf(perfSingers.indexOf(sc.playerId))}">
          <div class="name">${esc(playerName(sc.playerId))}</div>
          <div class="big" data-count="${sc.score}">0</div>
          <div class="rating">${rt.emoji} ${rt.text}</div>
          <div class="bars">${Object.entries(PART_LABELS).map(([k, label]) => `<div class="bar"><span>${label}</span><i><b data-w="${sc.parts[k]}"></b></i><span>${sc.parts[k]}</span></div>`).join('')}</div>
          ${sc.key ? `<div class="muted key">Tonart: ${esc(sc.key)}</div>` : ''}
        </div>`;
      }).join('');
      countUp();
      requestAnimationFrame(() => {
        for (const b of $('result-cards').querySelectorAll('b[data-w]')) b.style.width = `${b.dataset.w}%`;
      });
      sounds.correct();
      if (r.newRecord) {
        setTimeout(() => sounds.fanfare(), 1400);
        fireworks.start(6000);
      }
    }
    $('result-auto').textContent = 'Tillbaka till kön om en stund.';
  }

  function countUp() {
    const els = [...$('result-cards').querySelectorAll('[data-count]')];
    const start = performance.now();
    const dur = 1600;
    (function step() {
      const k = Math.min(1, (performance.now() - start) / dur);
      const e = 1 - (1 - k) ** 3;
      for (const el of els) el.textContent = Math.round(Number(el.dataset.count) * e);
      if (k < 1) requestAnimationFrame(step);
    })();
  }

  $('btn-back').onclick = () => socket.emit('host:backToQueue');

  // ---------- Final ----------
  function renderFinal(entered) {
    show('s-final');
    const winners = state.winnerIds.map(playerName);
    const best = state.standings[0] ? state.standings[0].score : 0;
    $('winner-name').textContent = winners.join(' & ') || '–';
    const song = state.top[0] ? ` med ${state.top[0].title}` : '';
    $('winner-score').textContent = `${best} poäng${song}`;
    $('final-standings').innerHTML = state.standings
      .filter((p) => p.songs > 0)
      .map((p) => `<div class="standing ${p.rank === 1 ? 'lead' : ''}"><span>${p.rank}.</span><span>${esc(p.name)}</span><span class="muted">${p.songs} ${p.songs === 1 ? 'låt' : 'låtar'}</span><span>${p.score}</span></div>`)
      .join('');
    if (entered) {
      sounds.fanfare();
      fireworks.start(15000);
    }
  }

  $('btn-start').onclick = () => socket.emit('host:startSong', {});
  $('btn-finish').onclick = () => socket.emit('host:finish');
  $('btn-again').onclick = () => socket.emit('host:playAgain');
  $('btn-new').onclick = () => {
    clearSession();
    createGame();
  };

  document.addEventListener('keydown', (e) => {
    if (e.code !== 'Space' || !state || !$('catalog').classList.contains('hidden')) return;
    if (['INPUT', 'TEXTAREA', 'BUTTON'].includes(document.activeElement && document.activeElement.tagName)) return;
    if (!['queue', 'ready', 'result'].includes(state.phase)) return;
    e.preventDefault();
    socket.emit('host:next');
  });
})();
