/* Karaoke, mobilen: välj låtar, och när det är din tur blir mobilen mikrofon och räknar poäng. */
(function () {
  const $ = (id) => document.getElementById(id);
  const socket = io();
  const K = window.KaraokeScore;
  const STORAGE_KEY = 'lungvikshjulet-player'; // samma som frågesporten, så att man går med via /spela
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);
  const thumb = (id) => `https://i.ytimg.com/vi/${id}/mqdefault.jpg`;

  let state = null;
  let canSearch = false;
  let picked = null; // vald video innan den läggs i kön
  let finishedPerf = null; // låten vars slutpoäng redan skickats
  let browsing = false; // låtlistan är öppen
  let catTab = 'alla';
  const catalog = window.KaraokeCatalog;
  catalog.load().then((d) => $('btn-catalog').classList.toggle('hidden', !d.canPlay)).catch(() => {});

  // ---------- Anslutning ----------
  function saved() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch (e) { return null; }
  }
  function forget() {
    try { localStorage.removeItem(STORAGE_KEY); } catch (e) { /* ignorera */ }
  }
  const toJoin = (drop) => {
    if (drop) forget();
    mic.stop();
    location.replace('/spela');
  };

  socket.on('connect', () => {
    const s = saved();
    if (!s || !s.token) return toJoin();
    socket.emit('player:join', { code: s.code, name: s.name, token: s.token }, (res) => {
      if (!res || res.error || res.game !== 'karaoke') toJoin(true);
    });
  });
  socket.on('disconnect', () => {
    $('connecting').textContent = 'Tappade anslutningen, försöker igen…';
    $('connecting').classList.remove('hidden');
  });
  socket.on('kicked', () => toJoin(true));

  fetch('/api/karaoke/meta').then((r) => r.json()).then((m) => {
    canSearch = !!m.canSearch;
    $('add-input').placeholder = canSearch ? 'Sök låt eller klistra in länk' : 'Klistra in YouTube-länk';
    $('add-form').querySelector('button').textContent = canSearch ? 'Sök' : 'Lägg till';
    showHelp();
  }).catch(() => showHelp());

  socket.on('state', (s) => {
    if (s.game !== 'karaoke') return;
    if (!s.me) return toJoin(true);
    state = s;
    $('connecting').classList.add('hidden');
    render();
  });

  const show = (id) => {
    for (const sec of document.querySelectorAll('main > section')) sec.classList.toggle('hidden', sec.id !== id);
  };
  const playerName = (id) => (state.players.find((p) => p.id === id) || { name: '?' }).name;
  const names = (ids) => ids.map(playerName).join(' & ');

  // ---------- Mikrofonen ----------
  const mic = {
    running: false,
    stream: null,
    ctx: null,
    analyser: null,
    buf: null,
    timer: null,
    floor: null,
    last: 0,
    lastSend: 0,
    wake: null,
    scorer: null, // aktiv poängräkning för en låt
    perfId: null,
    level: 0,
    midi: null,

    async start() {
      if (this.running) return;
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        throw new Error(location.protocol === 'https:' ? 'Den här webbläsaren kan inte använda mikrofonen.' : 'Mikrofonen kräver en säker anslutning (https).');
      }
      const AC = window.AudioContext || window.webkitAudioContext;
      this.ctx = new AC();
      // Ljudbehandling stängs av: den förvränger tonhöjden.
      this.stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      if (this.ctx.state === 'suspended') await this.ctx.resume();
      const src = this.ctx.createMediaStreamSource(this.stream);
      this.source = src;
      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 2048;
      src.connect(this.analyser);
      this.buf = new Float32Array(this.analyser.fftSize);
      this.floor = null;
      this.last = performance.now();
      this.running = true;
      this.timer = setInterval(() => this.frame(), 50);
      this.keepAwake();
    },

    async keepAwake() {
      try {
        if (navigator.wakeLock && !this.wake) {
          this.wake = await navigator.wakeLock.request('screen');
          this.wake.addEventListener('release', () => { this.wake = null; });
        }
      } catch (e) { /* inte alla webbläsare */ }
    },

    stop() {
      clearInterval(this.timer);
      this.timer = null;
      voice.close();
      if (this.stream) this.stream.getTracks().forEach((t) => t.stop());
      if (this.ctx) this.ctx.close().catch(() => {});
      if (this.wake) this.wake.release().catch(() => {});
      this.stream = null;
      this.source = null;
      this.ctx = null;
      this.wake = null;
      this.running = false;
      this.level = 0;
      this.midi = null;
    },

    frame() {
      const now = performance.now();
      const dt = now - this.last;
      this.last = now;
      this.analyser.getFloatTimeDomainData(this.buf);
      const r = K.rms(this.buf);
      // Bakgrundsnivån (musiken i rummet) följs långsamt uppåt och snabbt nedåt.
      if (this.floor == null) this.floor = Math.max(r, 0.0005);
      else if (r < this.floor) this.floor = this.floor * 0.8 + r * 0.2;
      else this.floor = this.floor * 0.997 + r * 0.003;
      this.floor = Math.max(this.floor, 0.0005);
      const aboveDb = 20 * Math.log10(Math.max(r, 1e-6) / this.floor);
      let midi = null;
      if (aboveDb > 6 && r > 0.004) {
        const p = K.detectPitch(this.buf, this.ctx.sampleRate);
        if (p && p.clarity > 0.85) midi = K.freqToMidi(p.freq);
      }
      this.level = Math.max(0, Math.min(1, aboveDb / 30));
      this.midi = midi;
      const scoring = this.scorer && state && state.phase === 'sing' && state.performance && state.performance.playing;
      if (scoring) this.scorer.add({ dt, midi, aboveDb: midi != null ? aboveDb : 0 });
      if (now - this.lastSend > 200 && state && state.singing && ['ready', 'countdown', 'sing'].includes(state.phase)) {
        this.lastSend = now;
        const res = this.scorer ? this.scorer.result() : { score: 0, parts: {} };
        socket.emit('player:live', { level: this.level, midi, score: res.score, parts: res.parts });
        updateSingUi(res.score);
      }
      updateLevels();
    },
  };

  // ---------- Rösten till tv:ns högtalare ----------
  // Först försöker mobilen skicka ljudet direkt till tv-datorn (WebRTC, kortast fördröjning).
  // Kommer den uppkopplingen inte igång inom några sekunder (olika nät, nätverk som blockerar,
  // mobildata) skickas rösten i stället via servern som komprimerat ljud. Det fungerar alltid
  // men ger lite längre fördröjning.
  const RELAY_RATE = 16000; // samplingsfrekvens för ljudet via servern
  const DIRECT_TIMEOUT_MS = 5000;
  let iceServers = [{ urls: 'stun:stun.l.google.com:19302' }];
  fetch('/api/karaoke/ice').then((r) => r.json()).then((d) => { if (Array.isArray(d.iceServers)) iceServers = d.iceServers; }).catch(() => {});

  const voice = {
    pc: null,
    sid: null, // id för uppkopplingen, så att svar på en gammal uppkoppling inte blandas ihop
    state: 'av', // av | connecting | direct | server
    relay: null, // { proc, mute } när ljudet går via servern
    timer: null,

    wanted() {
      return !!(mic.running && mic.stream && state && state.singing && state.settings.voice);
    },

    async connect() {
      this.close();
      if (!this.wanted()) return;
      this.state = 'connecting';
      updateVoiceStatus();
      const sid = Math.random().toString(36).slice(2, 10);
      this.sid = sid;
      this.timer = setTimeout(() => {
        if (this.sid === sid && this.state !== 'direct') this.startRelay();
      }, DIRECT_TIMEOUT_MS);
      if (!window.RTCPeerConnection) return this.startRelay();
      const pc = new RTCPeerConnection({ iceServers });
      this.pc = pc;
      for (const t of mic.stream.getAudioTracks()) pc.addTrack(t, mic.stream);
      pc.onicecandidate = (e) => {
        if (e.candidate && this.sid === sid) socket.emit('player:rtc', { sid, candidate: e.candidate.toJSON() });
      };
      pc.onconnectionstatechange = () => {
        if (this.sid !== sid) return;
        if (pc.connectionState === 'connected') {
          this.stopRelay();
          this.state = 'direct';
        } else if (['failed', 'disconnected'].includes(pc.connectionState)) {
          this.startRelay();
        }
        updateVoiceStatus();
      };
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        if (this.sid !== sid) return;
        socket.emit('player:rtc', { sid, sdp: pc.localDescription.toJSON() });
      } catch (e) {
        this.startRelay();
      }
    },

    // Reservvägen: ta ljudet från mikrofonen, sampla ner och skicka små paket via servern.
    startRelay() {
      if (this.relay || !mic.ctx || !mic.source) return;
      const ctx = mic.ctx;
      const proc = ctx.createScriptProcessor(1024, 1, 1); // ca 21 ms per paket
      const mute = ctx.createGain();
      mute.gain.value = 0;
      const ratio = ctx.sampleRate / RELAY_RATE;
      proc.onaudioprocess = (e) => {
        if (this.state !== 'server') return;
        const input = e.inputBuffer.getChannelData(0);
        const n = Math.floor(input.length / ratio);
        const out = new Int16Array(n);
        for (let i = 0; i < n; i += 1) {
          // Medelvärde över ursprungssamplen ger ett enkelt filter mot vikning.
          const a = Math.floor(i * ratio);
          const b = Math.min(input.length, Math.floor((i + 1) * ratio));
          let sum = 0;
          for (let j = a; j < b; j += 1) sum += input[j];
          const v = Math.max(-1, Math.min(1, sum / Math.max(1, b - a)));
          out[i] = v * 32767;
        }
        socket.emit('player:pcm', out.buffer);
      };
      mic.source.connect(proc);
      proc.connect(mute).connect(ctx.destination); // vissa webbläsare kör bara noder som är kopplade till utgången
      this.relay = { proc, mute };
      this.state = 'server';
      updateVoiceStatus();
    },

    stopRelay() {
      if (!this.relay) return;
      try { mic.source && mic.source.disconnect(this.relay.proc); } catch (e) { /* redan frånkopplad */ }
      this.relay.proc.disconnect();
      this.relay.proc.onaudioprocess = null;
      this.relay = null;
    },

    async signal(data) {
      if (data.restart) return this.connect();
      if (!this.pc || data.sid !== this.sid) return;
      try {
        if (data.sdp) await this.pc.setRemoteDescription(data.sdp);
        if (data.candidate) await this.pc.addIceCandidate(data.candidate);
      } catch (e) { /* gammal uppkoppling, ignorera */ }
    },

    // Kopplar upp eller ner när inställningen eller mikrofonen ändras.
    sync() {
      if (this.wanted() && !this.sid) this.connect().catch(() => this.startRelay());
      else if (!this.wanted() && this.sid) this.close();
    },

    close() {
      clearTimeout(this.timer);
      this.stopRelay();
      if (this.pc) this.pc.close();
      this.pc = null;
      this.sid = null;
      this.state = 'av';
      updateVoiceStatus();
    },
  };
  socket.on('karaoke:rtc', ({ data }) => voice.signal(data || {}));

  function updateVoiceStatus() {
    const text = !state || !state.settings.voice ? ''
      : voice.state === 'direct' ? '🔊 Din röst hörs i högtalarna'
        : voice.state === 'server' ? '🔊 Din röst hörs i högtalarna (via servern)'
          : voice.state === 'connecting' ? '🔊 Kopplar rösten till högtalarna…' : '';
    for (const id of ['mic-voice', 'sing-voice']) $(id).textContent = text;
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && mic.running) mic.keepAwake();
  });

  function updateLevels() {
    const w = `${Math.round(mic.level * 100)}%`;
    $('mic-level').firstElementChild.style.width = w;
    $('sing-level').style.width = w;
    $('sing-note').textContent = mic.midi != null ? `♪ ${K.midiToName(mic.midi)}` : '';
  }
  function updateSingUi(score) {
    $('sing-score').textContent = score;
  }

  async function startMic() {
    $('mic-error').textContent = '';
    $('btn-mic').disabled = true;
    try {
      await mic.start();
      socket.emit('player:micReady', { ok: true });
      render();
    } catch (e) {
      const denied = e && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
      $('mic-error').textContent = denied
        ? 'Mikrofonen är blockerad. Tillåt mikrofon för sajten i webbläsarens inställningar och ladda om sidan.'
        : (e && e.message) || 'Mikrofonen gick inte att starta.';
    } finally {
      $('btn-mic').disabled = false;
    }
  }
  $('btn-mic').onclick = startMic;

  // Skickar slutpoängen en gång per låt och stänger mikrofonen.
  function finishScoring() {
    if (mic.scorer && mic.perfId) {
      finishedPerf = mic.perfId;
      const res = mic.scorer.result();
      socket.emit('player:finalScore', { score: res.score, parts: res.parts, key: res.key });
    }
    mic.scorer = null;
    mic.perfId = null;
    mic.stop();
  }

  // ---------- Vyer ----------
  function render() {
    renderView();
    voice.sync();
  }

  function renderView() {
    const s = state;
    $('me-name').textContent = s.me.name;
    $('me-score').classList.toggle('hidden', !s.me.best);
    $('me-score').textContent = `Bäst: ${s.me.best}`;
    const perf = s.performance;

    const phoneMic = s.settings.micSource !== 'dator';
    if (s.singing && perf && phoneMic) {
      // Ny låt: förbered poängräkningen.
      if (mic.perfId !== perf.id && finishedPerf !== perf.id) {
        mic.perfId = perf.id;
        mic.scorer = new K.Scorer();
      }
      if (s.phase === 'scoring') finishScoring();
    } else if (mic.scorer || mic.running) {
      finishScoring();
    }

    if (s.phase === 'final') return renderFinal();
    if (s.phase === 'result' && s.result) return renderResult();
    if (s.singing && perf && !phoneMic && ['ready', 'countdown', 'sing', 'scoring'].includes(s.phase)) return renderPcMic();
    if (s.singing && perf && ['ready', 'countdown', 'sing'].includes(s.phase)) {
      if (!mic.running || s.phase === 'ready') return renderMic();
      return renderSing();
    }
    if (s.singing && perf && s.phase === 'scoring') {
      show('s-sing');
      $('sing-status').textContent = '🎶 Räknar poäng…';
      $('sing-note').textContent = '';
      $('sing-level').style.width = '0';
      return;
    }
    if (browsing) {
      if ($('s-catalog').classList.contains('hidden')) renderCatalog();
      return;
    }
    renderHome();
  }

  // ---------- Låtlistan ----------
  function renderCatalog() {
    show('s-catalog');
    catalog.load().then((data) => {
      $('cat-tabs').innerHTML = [{ id: 'alla', name: 'Alla', emoji: '🎵' }, ...data.categories]
        .map((c) => `<button type="button" class="${catTab === c.id ? 'on' : ''}" data-cat="${c.id}">${c.emoji} ${esc(c.name)}</button>`).join('');
      const list = catalog.songs(catTab, $('cat-filter').value);
      $('cat-songs').innerHTML = list.length
        ? list.map((s) => `<button type="button" class="ko-m-song" data-song="${esc(s.id)}">${esc(s.song)}<small>${esc(s.artist)}</small></button>`).join('')
        : '<div class="muted">Inga låtar matchar.</div>';
    });
  }
  $('btn-catalog').onclick = () => {
    browsing = true;
    $('cat-error').textContent = '';
    render();
    window.scrollTo(0, 0);
  };
  $('btn-catalog-back').onclick = () => {
    browsing = false;
    render();
  };
  $('cat-filter').addEventListener('input', renderCatalog);
  $('cat-tabs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-cat]');
    if (!b) return;
    catTab = b.dataset.cat;
    renderCatalog();
  });
  $('cat-songs').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-song]');
    if (!b || b.classList.contains('busy')) return;
    b.classList.add('busy');
    $('cat-error').textContent = '';
    socket.emit('player:addCatalog', { songId: b.dataset.song }, (res) => {
      b.classList.remove('busy');
      if (!res || res.error) {
        $('cat-error').textContent = (res && res.error) || 'Något gick fel.';
        return;
      }
      browsing = false;
      render();
      window.scrollTo(0, 0);
    });
  });

  function renderMic() {
    show('s-mic');
    const perf = state.performance;
    const others = perf.singers.filter((x) => x.id !== state.me.id).map((x) => x.id);
    $('mic-title').textContent = others.length ? `Duett med ${names(others)}! 🎤` : 'Din tur! 🎤';
    $('mic-song').textContent = perf.title;
    $('btn-mic').classList.toggle('hidden', mic.running);
    $('mic-level').classList.toggle('hidden', !mic.running);
    const waiting = perf.singers.filter((x) => !x.ready).map((x) => x.id);
    $('mic-status').textContent = mic.running
      ? (waiting.length ? `Redo! Sjung lite för att testa. Väntar på ${names(waiting)}…` : 'Redo! Låten startar strax.')
      : state.phase === 'ready' ? 'Tryck för att slå på mikrofonen. Tillåt mikrofon om mobilen frågar.' : 'Låten har börjat! Tryck för att sjunga med poäng.';
  }

  // Mikrofonen sitter i tv-datorn: mobilen behövs inte som mikrofon.
  function renderPcMic() {
    show('s-mic');
    const perf = state.performance;
    const others = perf.singers.filter((x) => x.id !== state.me.id).map((x) => x.id);
    $('mic-title').textContent = others.length ? `Duett med ${names(others)}! 🎙️` : 'Din tur! 🎙️';
    $('mic-song').textContent = perf.title;
    $('btn-mic').classList.add('hidden');
    $('mic-level').classList.add('hidden');
    $('mic-voice').textContent = '';
    $('mic-status').textContent = state.phase === 'ready' ? 'Ta mikrofonen vid tv:n. Låten startar när värden trycker på start.'
      : state.phase === 'scoring' ? '🎶 Räknar poäng…' : 'Sjung i mikrofonen vid tv:n. Poängen räknas där.';
  }

  function renderSing() {
    show('s-sing');
    const perf = state.performance;
    $('sing-song').textContent = perf.title;
    $('sing-status').textContent = state.phase === 'countdown' ? 'Snart börjar låten…'
      : perf.playing ? '🔴 Poängen räknas' : '⏸ Väntar på att videon ska spela';
  }

  function showHelp() {
    const q = $('add-input').value.trim();
    const yt = `https://www.youtube.com/results?search_query=${encodeURIComponent(`${q} karaoke`.trim())}`;
    $('add-help').innerHTML = canSearch
      ? 'Sök på låten, så letas karaokeversioner med text fram.'
      : `Öppna <a href="${yt}" target="_blank" rel="noopener">YouTube</a>, sök på låten och <b>karaoke</b>, tryck <b>Dela → Kopiera länk</b> och klistra in här.`;
  }
  $('add-input').addEventListener('input', () => {
    if (!canSearch) showHelp();
  });

  function renderHome() {
    show('s-home');
    const s = state;
    const perf = s.performance;
    let now = '';
    if (perf) now = `🎤 ${esc(names(perf.singers.map((x) => x.id)))} sjunger <b>${esc(perf.title)}</b>`;
    else if (s.queue[0]) now = `Näst på tur: ${esc(names(s.queue[0].singers))} med <b>${esc(s.queue[0].title)}</b>`;
    if (s.notice) now = `⚠️ ${esc(s.notice)}${now ? `<br>${now}` : ''}`;
    $('now').innerHTML = now;

    const cheering = perf && ['countdown', 'sing'].includes(s.phase);
    $('cheer').classList.toggle('hidden', !cheering);
    if (cheering && !$('cheer').children.length) {
      $('cheer').innerHTML = s.cheers.map((e) => `<button type="button" data-cheer="${e}">${e}</button>`).join('');
    }

    const me = s.me.id;
    $('queue').innerHTML = s.queue.length
      ? s.queue.map((e, i) => {
        const mine = e.singers.includes(me);
        const btn = mine
          ? `<button class="secondary" data-leave="${e.id}">${e.addedBy === me ? 'Ta bort' : 'Hoppa av'}</button>`
          : e.singers.length < 4 ? `<button class="secondary" data-join="${e.id}">Sjung med</button>` : '';
        return `<div class="ko-m-entry ${mine ? 'mine' : ''}"><div class="no">${i + 1}</div>
          <div><div class="t">${esc(e.title)}</div><div class="who">🎤 ${esc(names(e.singers))}</div></div>${btn}</div>`;
      }).join('')
      : '<div class="muted">Kön är tom. Bli först!</div>';
  }

  $('cheer').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-cheer]');
    if (!b) return;
    socket.emit('player:cheer', { emoji: b.dataset.cheer });
    if (navigator.vibrate) navigator.vibrate(20);
  });

  $('queue').addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.join) socket.emit('player:joinSong', { entryId: b.dataset.join }, showError);
    if (b.dataset.leave) socket.emit('player:leaveSong', { entryId: b.dataset.leave }, showError);
  });

  function showError(res) {
    $('add-error').textContent = (res && res.error) || '';
  }

  // ---------- Välj låt ----------
  function showPreview(v) {
    picked = v;
    $('results').innerHTML = '';
    $('preview').classList.remove('hidden');
    $('preview').innerHTML = `<img src="${thumb(v.videoId)}" alt="">
      <div class="t">${esc(v.title || 'YouTube-video')}</div>
      <div class="row"><button type="button" id="btn-add">🎤 Lägg till i kön</button><button type="button" class="secondary" id="btn-cancel">Avbryt</button></div>`;
    $('btn-add').onclick = () => {
      socket.emit('player:addSong', { video: picked.videoId, title: picked.title }, (res) => {
        if (res && res.error) return showError(res);
        picked = null;
        $('preview').classList.add('hidden');
        $('add-input').value = '';
        showError(null);
        if (!canSearch) showHelp();
      });
    };
    $('btn-cancel').onclick = () => {
      picked = null;
      $('preview').classList.add('hidden');
    };
  }

  $('add-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('add-input').value.trim();
    if (!text) return;
    showError(null);
    $('add-input').blur();
    const v = await fetch(`/api/karaoke/video?v=${encodeURIComponent(text)}`).then((r) => r.json()).catch(() => ({ error: 'Nätverksfel.' }));
    if (!v.error) {
      if (v.embeddable === false) return showError({ error: 'Den videon får inte spelas på andra sajter. Välj en annan version.' });
      return showPreview(v);
    }
    if (!canSearch) return showError(v);
    $('results').innerHTML = '<div class="muted">Söker…</div>';
    $('preview').classList.add('hidden');
    const res = await fetch(`/api/karaoke/sok?q=${encodeURIComponent(text)}`).then((r) => r.json()).catch(() => ({ error: 'Nätverksfel.' }));
    if (res.error) {
      $('results').innerHTML = '';
      return showError(res);
    }
    $('results').innerHTML = res.results.length
      ? res.results.map((r) => `<button type="button" class="ko-m-result" data-video="${esc(r.videoId)}" data-title="${esc(r.title)}"><img src="${esc(r.thumb)}" alt=""><span>${esc(r.title)}<small>${esc(r.channel)}</small></span></button>`).join('')
      : '<div class="muted">Inga träffar. Prova att skriva både låt och artist.</div>';
  });

  $('results').addEventListener('click', (e) => {
    const b = e.target.closest('button[data-video]');
    if (b) showPreview({ videoId: b.dataset.video, title: b.dataset.title });
  });

  // ---------- Resultat och final ----------
  function cardHtml(sc) {
    const rt = K.rating(sc.score);
    return `<div class="ko-m-card">
      <div><b>${esc(playerName(sc.playerId))}</b></div>
      <div class="big">${sc.score}</div>
      <div class="big" style="font-size:1.4rem;color:inherit">${rt.emoji} ${rt.text}</div>
      <div class="bars">${Object.entries(K.PART_LABELS).map(([k, label]) => `<div class="bar"><span>${label}</span><i><b style="width:${sc.parts[k]}%"></b></i><span>${sc.parts[k]}</span></div>`).join('')}</div>
    </div>`;
  }

  function renderResult() {
    show('s-result');
    const r = state.result;
    const mine = r.scores.find((x) => x.playerId === state.me.id);
    const others = r.scores.filter((x) => x !== mine);
    $('result').innerHTML = `<div class="muted" style="text-align:center">${esc(r.title)}</div>
      ${r.newRecord ? '<div class="big" style="text-align:center">🏆 Nytt rekord!</div>' : ''}
      ${mine ? cardHtml(mine) : ''}
      ${others.map(cardHtml).join('')}`;
  }

  function renderFinal() {
    show('s-final');
    const winners = state.winnerIds.map(playerName);
    $('final-title').textContent = state.winnerIds.includes(state.me.id) ? 'Du vann! 🎉' : `${winners.join(' & ')} vann!`;
    $('final-standings').innerHTML = state.standings
      .filter((p) => p.songs > 0)
      .map((p) => `<div class="standing ${p.id === state.me.id ? 'me' : ''}"><span>${p.rank}.</span><span>${esc(p.name)}</span><span>${p.score}</span></div>`)
      .join('');
  }
})();
