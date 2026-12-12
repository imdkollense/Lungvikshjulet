// Karaoke: tv:n spelar en YouTube-video med text, mobilen är mikrofon och räknar poäng på sången.
// Servern håller kön, vem som sjunger, poängen och topplistan. Själva röstanalysen sker i mobilen
// (public/karaoke-score.js) som skickar sin poäng hit löpande.
const crypto = require('crypto');
const { cleanName } = require('./game');

const DEFAULT_TIMING = {
  countdownMs: 3000, // nedräkning när alla sångare är redo
  scoringMs: 2500, // väntan på mobilernas slutpoäng när låten är slut
  resultMs: 25000, // resultatet visas innan tv:n går tillbaka till kön
};
const MAX_SECONDS = [0, 60, 90, 120]; // 0 = hela låten
const MIC_SOURCES = ['mobil', 'dator']; // var sångaren sjunger: i mobilen eller i en mikrofon kopplad till tv-datorn
const MAX_SINGERS = 4;
const MAX_QUEUE = 50;
const MAX_TITLE = 100;
const PART_KEYS = ['tonsakerhet', 'stabilitet', 'tonart', 'narvaro', 'energi'];
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const CHEERS = ['👏', '🔥', '❤️', '🤘', '😂', '🌟'];

// Plockar ut video-id ur en YouTube-länk (watch, youtu.be, shorts, embed, music) eller ett rent id.
function parseVideoId(input) {
  const s = String(input || '').trim();
  if (VIDEO_ID.test(s)) return s;
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
  } catch (e) {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') id = url.pathname.split('/')[1];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    id = url.searchParams.get('v');
    const m = url.pathname.match(/^\/(?:shorts|embed|live|v)\/([^/?#]+)/);
    if (!id && m) id = m[1];
  }
  return id && VIDEO_ID.test(id) ? id : null;
}

const cleanTitle = (t) => (typeof t === 'string' ? t.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_TITLE) : '');
const cleanNotice = (t) => String(t || '').replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 300);
const clampInt = (v, min, max) => Math.max(min, Math.min(max, Math.round(Number(v) || 0)));

function cleanParts(parts) {
  const p = parts && typeof parts === 'object' ? parts : {};
  return Object.fromEntries(PART_KEYS.map((k) => [k, clampInt(p[k], 0, 100)]));
}

class KaraokeGame {
  constructor({ code, onChange = () => {}, timing = {}, now = Date.now }) {
    this.kind = 'karaoke';
    this.mode = 'karaoke';
    this.code = code;
    this.onChange = onChange;
    this.timing = { ...DEFAULT_TIMING, ...timing };
    this.now = now;
    this.hostToken = crypto.randomBytes(16).toString('hex');
    this.players = new Map();
    this.queue = [];
    this.timer = null;
    this.limitTimer = null;
    this.lastActivity = now();
    this.settings = { maxSeconds: 0, voice: true, micSource: 'mobil' }; // voice: sångarnas röst spelas i tv:ns högtalare
    this.cheers = CHEERS;
    this.notice = '';
    this.resetForNewGame();
  }

  resetForNewGame() {
    this.clearTimers();
    this.phase = 'queue';
    this.performance = null;
    this.history = []; // alla insatser: { entryId, title, playerId, score, parts, at }
    this.lastResult = null;
    this.winnerIds = [];
    this.endsAt = 0;
    for (const p of this.players.values()) {
      p.best = 0;
      p.songs = 0;
    }
  }

  touch() {
    this.lastActivity = this.now();
  }

  changed() {
    this.touch();
    this.onChange(this);
  }

  clearTimers() {
    if (this.timer) clearTimeout(this.timer);
    if (this.limitTimer) clearTimeout(this.limitTimer);
    this.timer = null;
    this.limitTimer = null;
  }

  schedule(ms, fn) {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      fn();
    }, ms);
  }

  destroy() {
    this.clearTimers();
  }

  // ---------- Spelare ----------

  join(rawName, token) {
    if (token) {
      const existing = [...this.players.values()].find((p) => p.token === token);
      if (existing) {
        existing.connected = true;
        this.changed();
        return { player: existing };
      }
    }
    const name = cleanName(rawName);
    if (!name) return { error: 'Skriv ditt namn.' };
    const taken = [...this.players.values()].some((p) => p.name.toLocaleLowerCase('sv') === name.toLocaleLowerCase('sv'));
    if (taken) return { error: 'Namnet är upptaget. Välj ett annat.' };
    const player = {
      id: crypto.randomUUID(),
      token: crypto.randomBytes(16).toString('hex'),
      name,
      connected: true,
      joinedAt: this.now(),
      best: 0,
      songs: 0,
    };
    this.players.set(player.id, player);
    this.changed();
    return { player };
  }

  setConnected(playerId, connected) {
    const p = this.players.get(playerId);
    if (!p) return;
    p.connected = connected;
    this.changed();
  }

  removePlayer(playerId) {
    if (!this.players.delete(playerId)) return;
    // Ta bort spelaren ur kön. Låtar utan sångare försvinner.
    for (const e of this.queue) e.singers = e.singers.filter((id) => id !== playerId);
    this.queue = this.queue.filter((e) => e.singers.length > 0);
    const perf = this.performance;
    if (perf && perf.singers.has(playerId)) {
      perf.singers.delete(playerId);
      if (perf.singers.size === 0) {
        this.cancelPerformance('Sångaren lämnade spelet.');
        return;
      }
      if (this.phase === 'ready') this.checkReady();
    }
    this.changed();
  }

  // ---------- Inställningar ----------

  setSettings({ maxSeconds, voice, micSource } = {}) {
    // Rösten i högtalarna kan slås av och på när som helst, t.ex. om det börjar tjuta.
    if (voice !== undefined) this.settings.voice = !!voice;
    const busy = ['ready', 'countdown', 'sing', 'scoring'].includes(this.phase);
    if (micSource !== undefined) {
      if (!MIC_SOURCES.includes(micSource)) return { error: 'Okänd mikrofon.' };
      if (busy && micSource !== this.settings.micSource) return { error: 'Byt mikrofon mellan låtarna.' };
      this.settings.micSource = micSource;
    }
    if (maxSeconds !== undefined && (this.phase === 'sing' || this.phase === 'countdown')) return { error: 'Vänta tills låten är slut.' };
    if (maxSeconds !== undefined) {
      if (!MAX_SECONDS.includes(maxSeconds)) return { error: 'Ogiltig längd.' };
      this.settings.maxSeconds = maxSeconds;
    }
    this.changed();
    return { ok: true };
  }

  // ---------- Kön ----------

  // Mobilen lägger till en låt med sig själv som sångare. Värden kan ange sångare själv.
  addSong(byPlayerId, { video, title, singers } = {}) {
    if (this.phase === 'final') return { error: 'Spelet är slut.' };
    const videoId = parseVideoId(video);
    if (!videoId) return { error: 'Det där ser inte ut som en YouTube-länk.' };
    if (this.queue.length >= MAX_QUEUE) return { error: 'Kön är full.' };
    let ids = byPlayerId ? [byPlayerId] : [];
    if (Array.isArray(singers)) ids = [...new Set([...ids, ...singers])];
    ids = ids.filter((id) => this.players.has(id)).slice(0, MAX_SINGERS);
    if (!ids.length) return { error: 'Välj vem som ska sjunga.' };
    if (byPlayerId && this.queue.filter((e) => e.singers.includes(byPlayerId)).length >= 3) {
      return { error: 'Du har redan tre låtar i kön. Vänta tills du har sjungit.' };
    }
    const entry = {
      id: crypto.randomBytes(6).toString('hex'),
      videoId,
      title: cleanTitle(title) || 'YouTube-video',
      singers: ids,
      addedBy: byPlayerId || null,
      addedAt: this.now(),
    };
    this.queue.push(entry);
    this.changed();
    return { ok: true, entryId: entry.id };
  }

  // Sjung med i någon annans låt (duett).
  joinSong(playerId, { entryId } = {}) {
    const e = this.queue.find((x) => x.id === entryId);
    if (!e) return { error: 'Låten finns inte i kön.' };
    if (e.singers.includes(playerId)) return { ok: true };
    if (e.singers.length >= MAX_SINGERS) return { error: `Max ${MAX_SINGERS} sångare per låt.` };
    e.singers.push(playerId);
    this.changed();
    return { ok: true };
  }

  // En spelare hoppar av en låt. Den som lagt till låten (eller värden) kan ta bort hela.
  leaveSong(playerId, { entryId } = {}) {
    const e = this.queue.find((x) => x.id === entryId);
    if (!e) return { error: 'Låten finns inte i kön.' };
    if (!e.singers.includes(playerId)) return { error: 'Du är inte med i den låten.' };
    e.singers = e.singers.filter((id) => id !== playerId);
    if (!e.singers.length || e.addedBy === playerId) this.queue = this.queue.filter((x) => x !== e);
    this.changed();
    return { ok: true };
  }

  removeSong({ entryId } = {}) {
    const before = this.queue.length;
    this.queue = this.queue.filter((x) => x.id !== entryId);
    if (this.queue.length === before) return { error: 'Låten finns inte i kön.' };
    this.changed();
    return { ok: true };
  }

  moveSong({ entryId, to } = {}) {
    const i = this.queue.findIndex((x) => x.id === entryId);
    if (i < 0) return { error: 'Låten finns inte i kön.' };
    const [e] = this.queue.splice(i, 1);
    const j = to === 'first' ? 0 : clampInt(to, 0, this.queue.length);
    this.queue.splice(j, 0, e);
    this.changed();
    return { ok: true };
  }

  // ---------- En sånginsats ----------

  // Värden startar nästa låt i kön (eller en vald). Sångarnas mobiler ska nu slå på mikrofonen.
  startSong({ entryId } = {}) {
    if (!['queue', 'result'].includes(this.phase)) return { error: 'En låt pågår redan.' };
    const e = entryId ? this.queue.find((x) => x.id === entryId) : this.queue[0];
    if (!e) return { error: 'Kön är tom. Lägg till en låt från mobilen.' };
    this.clearTimers();
    this.queue = this.queue.filter((x) => x !== e);
    this.performance = {
      entry: e,
      singers: new Map(e.singers.filter((id) => this.players.has(id)).map((id) => [id, { ready: false, live: null, final: null }])),
      playing: false,
      startedAt: 0,
      playedMs: 0,
    };
    this.notice = '';
    this.phase = 'ready';
    this.endsAt = 0;
    this.changed();
    return { ok: true };
  }

  // Mobilen har fått tillgång till mikrofonen.
  micReady(playerId, { ok = true } = {}) {
    const perf = this.performance;
    if (this.phase !== 'ready' || !perf || !perf.singers.has(playerId)) return { error: 'Du sjunger inte just nu.' };
    perf.singers.get(playerId).ready = !!ok;
    this.checkReady();
    return { ok: true };
  }

  checkReady() {
    const perf = this.performance;
    if (this.phase !== 'ready' || !perf) return;
    if ([...perf.singers.values()].every((s) => s.ready)) this.countdown();
    else this.changed();
  }

  // Värden kan starta även om inte alla mobiler är redo.
  forceStart() {
    if (this.phase !== 'ready') return { error: 'Inget att starta.' };
    this.countdown();
    return { ok: true };
  }

  countdown() {
    this.phase = 'countdown';
    this.endsAt = this.now() + this.timing.countdownMs;
    this.schedule(this.timing.countdownMs, () => {
      this.phase = 'sing';
      this.endsAt = 0;
      this.changed();
    });
    this.changed();
  }

  // Tv:n meddelar när videon faktiskt spelas eller pausas, så att mobilerna bara lyssnar när det är musik.
  playback({ playing } = {}) {
    const perf = this.performance;
    if (this.phase !== 'sing' || !perf) return { error: 'Ingen låt pågår.' };
    playing = !!playing;
    if (playing === perf.playing) return { ok: true };
    const t = this.now();
    if (playing) {
      perf.startedAt = t;
      const limit = this.settings.maxSeconds * 1000;
      if (limit) {
        const left = Math.max(0, limit - perf.playedMs);
        this.endsAt = t + left;
        if (this.limitTimer) clearTimeout(this.limitTimer);
        this.limitTimer = setTimeout(() => {
          this.limitTimer = null;
          this.endSong();
        }, left);
      }
    } else {
      perf.playedMs += t - perf.startedAt;
      if (this.limitTimer) clearTimeout(this.limitTimer);
      this.limitTimer = null;
      this.endsAt = 0;
    }
    perf.playing = playing;
    this.changed();
    return { ok: true };
  }

  // Löpande poäng från en sångares mobil. Sparas tyst (ingen full uppdatering) och skickas vidare till tv:n.
  live(playerId, data = {}, fromHost = false) {
    if ((this.settings.micSource === 'dator') !== fromHost) return null;
    const perf = this.performance;
    if (!perf || !['sing', 'scoring'].includes(this.phase)) return null;
    const s = perf.singers.get(playerId);
    if (!s) return null;
    const midi = Number(data.midi);
    const clean = {
      playerId,
      score: clampInt(data.score, 0, 1000),
      parts: cleanParts(data.parts),
      level: Math.max(0, Math.min(1, Number(data.level) || 0)),
      midi: Number.isFinite(midi) && midi > 20 && midi < 110 ? Math.round(midi * 100) / 100 : null,
    };
    s.live = clean;
    this.touch();
    return clean;
  }

  // Slutpoäng från mobilen när låten är slut.
  finalScore(playerId, data = {}) {
    if (this.settings.micSource !== 'mobil') return { error: 'Poängen räknas vid tv:n.' };
    return this.setFinal(playerId, data);
  }

  // Mikrofonen sitter i tv-datorn: tv:n räknar poängen och den gäller alla som sjunger låten.
  hostLive(data = {}) {
    const perf = this.performance;
    if (this.settings.micSource !== 'dator' || !perf) return null;
    return [...perf.singers.keys()].map((id) => this.live(id, data, true)).filter(Boolean);
  }

  hostFinal(data = {}) {
    const perf = this.performance;
    if (this.settings.micSource !== 'dator' || !perf) return { error: 'Ingen låt med datorns mikrofon pågår.' };
    for (const id of [...perf.singers.keys()]) this.setFinal(id, data);
    return { ok: true };
  }

  setFinal(playerId, data = {}) {
    const perf = this.performance;
    if (!perf || !['sing', 'scoring'].includes(this.phase)) return { error: 'Ingen låt pågår.' };
    const s = perf.singers.get(playerId);
    if (!s) return { error: 'Du sjunger inte just nu.' };
    s.final = { score: clampInt(data.score, 0, 1000), parts: cleanParts(data.parts), key: cleanTitle(data.key).slice(0, 12) || null };
    if (this.phase === 'scoring' && [...perf.singers.values()].every((x) => x.final)) this.showResult();
    return { ok: true };
  }

  // Låten är slut (videon tog slut, tiden gick ut eller värden avbröt).
  endSong() {
    if (!['sing', 'countdown'].includes(this.phase)) return { error: 'Ingen låt pågår.' };
    this.clearTimers();
    this.phase = 'scoring';
    this.endsAt = this.now() + this.timing.scoringMs;
    this.schedule(this.timing.scoringMs, () => this.showResult());
    this.changed();
    return { ok: true };
  }

  showResult() {
    if (this.phase !== 'scoring') return;
    this.clearTimers();
    const perf = this.performance;
    const t = this.now();
    const scores = [...perf.singers].map(([id, s]) => {
      const got = s.final || s.live || { score: 0, parts: cleanParts({}) };
      return { playerId: id, score: got.score, parts: got.parts, key: (s.final && s.final.key) || null };
    });
    scores.sort((a, b) => b.score - a.score);
    const prevTop = Math.max(0, ...this.history.map((h) => h.score));
    for (const sc of scores) {
      const p = this.players.get(sc.playerId);
      if (p) {
        p.songs += 1;
        p.best = Math.max(p.best, sc.score);
      }
      this.history.push({ entryId: perf.entry.id, title: perf.entry.title, playerId: sc.playerId, score: sc.score, at: t });
    }
    this.lastResult = {
      title: perf.entry.title,
      videoId: perf.entry.videoId,
      scores,
      // Nytt rekord för kvällen (inte vid första låten).
      newRecord: this.history.length > scores.length && scores.length > 0 && scores[0].score > prevTop,
    };
    this.performance = null;
    this.phase = 'result';
    this.endsAt = t + this.timing.resultMs;
    this.schedule(this.timing.resultMs, () => this.backToQueue());
    this.changed();
  }

  backToQueue() {
    if (this.phase !== 'result') return { error: 'Inget resultat visas.' };
    this.clearTimers();
    this.phase = 'queue';
    this.endsAt = 0;
    this.changed();
    return { ok: true };
  }

  // Värden hoppar över låten. Tv:n går tillbaka till kön.
  cancelPerformance(reason = 'Låten avbröts.') {
    if (!this.performance) return { error: 'Ingen låt pågår.' };
    this.clearTimers();
    this.performance = null;
    this.notice = cleanNotice(reason);
    this.phase = 'queue';
    this.endsAt = 0;
    this.changed();
    return { ok: true };
  }

  // Videon gick inte att spela (t.ex. inbäddning avstängd). Låten tas bort, och samma video
  // tas bort ur kön, och nästa låt startar direkt så att festen inte stannar upp.
  videoError({ videoId, reason } = {}) {
    const perf = this.performance;
    if (!perf || (videoId && perf.entry.videoId !== videoId)) return { error: 'Ingen sådan låt pågår.' };
    const blocked = perf.entry.videoId;
    const who = [...perf.singers.keys()].map((id) => (this.players.get(id) || { name: '?' }).name).join(' & ');
    this.queue = this.queue.filter((e) => e.videoId !== blocked);
    this.cancelPerformance(`${perf.entry.title} gick inte att spela${reason ? ` (${reason})` : ''}. ${who}: välj en annan version.`);
    if (this.queue.length) {
      const notice = this.notice;
      this.startSong();
      this.notice = notice; // startSong nollställer meddelandet, men alla ska se varför låten hoppades över
      this.changed();
    }
    return { ok: true, videoId: blocked };
  }

  // Mellanslag på tv:n.
  next() {
    if (this.phase === 'queue') return this.startSong();
    if (this.phase === 'ready') return this.forceStart();
    if (this.phase === 'sing') return this.endSong();
    if (this.phase === 'result') return this.backToQueue();
    return { error: 'Inget att gå vidare till.' };
  }

  finish() {
    if (!['queue', 'result'].includes(this.phase)) return { error: 'Vänta tills låten är slut.' };
    if (!this.history.length) return { error: 'Någon måste sjunga först.' };
    this.clearTimers();
    const top = Math.max(...[...this.players.values()].map((p) => p.best));
    this.winnerIds = [...this.players.values()].filter((p) => p.songs > 0 && p.best === top).map((p) => p.id);
    this.phase = 'final';
    this.changed();
    return { ok: true };
  }

  playAgain() {
    if (this.phase !== 'final') return { error: 'Spelet pågår fortfarande.' };
    this.resetForNewGame();
    this.changed();
    return { ok: true };
  }

  // ---------- Vyer ----------

  // Topplista efter bästa insats.
  standings() {
    const list = [...this.players.values()]
      .map((p) => ({ id: p.id, name: p.name, score: p.best, songs: p.songs, connected: p.connected, joinedAt: p.joinedAt }))
      .sort((a, b) => b.score - a.score || b.songs - a.songs || a.joinedAt - b.joinedAt);
    let rank = 0;
    list.forEach((p, i) => {
      if (i === 0 || p.score !== list[i - 1].score) rank = i + 1;
      p.rank = rank;
      delete p.joinedAt;
    });
    return list;
  }

  baseView() {
    const perf = this.performance;
    const view = {
      game: 'karaoke',
      code: this.code,
      mode: this.mode,
      phase: this.phase,
      settings: { ...this.settings },
      maxSecondsOptions: MAX_SECONDS,
      cheers: CHEERS,
      notice: this.notice,
      players: [...this.players.values()]
        .sort((a, b) => a.joinedAt - b.joinedAt)
        .map((p) => ({ id: p.id, name: p.name, connected: p.connected, best: p.best, songs: p.songs })),
      standings: this.standings(),
      queue: this.queue.map((e) => ({ id: e.id, videoId: e.videoId, title: e.title, singers: e.singers, addedBy: e.addedBy })),
      top: [...this.history].sort((a, b) => b.score - a.score || a.at - b.at).slice(0, 10).map(({ title, playerId, score }) => ({ title, playerId, score })),
      winnerIds: this.winnerIds,
      msLeft: this.endsAt ? Math.max(0, this.endsAt - this.now()) : 0,
    };
    if (perf) {
      view.performance = {
        id: perf.entry.id,
        videoId: perf.entry.videoId,
        title: perf.entry.title,
        singers: [...perf.singers].map(([id, s]) => ({ id, ready: s.ready, score: s.live ? s.live.score : 0 })),
        playing: perf.playing,
      };
    }
    if (this.phase === 'result' && this.lastResult) view.result = this.lastResult;
    return view;
  }

  hostView() {
    return this.baseView();
  }

  playerView(playerId) {
    const view = this.baseView();
    const p = this.players.get(playerId);
    view.me = p ? { id: p.id, name: p.name, best: p.best } : null;
    view.singing = !!(this.performance && this.performance.singers.has(playerId));
    return view;
  }
}

module.exports = { KaraokeGame, parseVideoId, DEFAULT_TIMING, MAX_SECONDS, MAX_SINGERS, CHEERS, MIC_SOURCES };
