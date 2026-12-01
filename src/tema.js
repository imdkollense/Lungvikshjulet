// Röda tråden: tio låtar per tema. Spelarna skriver på mobilen hur varje låt hänger ihop med temat.
// Om temat är djur och låten är Eye of the Tiger är svaret "tiger". Ledtråden kan ligga i titeln, texten eller artistnamnet.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { cleanName } = require('./game');
const { similar, normalize, artistMatches } = require('./timeline');

const THEMES_FILE = path.join(__dirname, '..', 'questions', 'teman.json');

const DEFAULT_TIMING = {
  introMs: 6000, // temat visas innan första låten
  answerMs: 45000, // tid att svara på varje låt
  revealMs: 20000, // facit för en låt innan nästa startar av sig själv
};
const ANSWER_SECONDS = [30, 45, 60, 90];
const SONGS_PER_THEME = 10;
const MAX_ANSWER_LENGTH = 40;
const CLUES = ['titel', 'artist', 'text'];

// ---------- Teman ----------

function validateThemes(list) {
  const errors = [];
  if (!Array.isArray(list)) return ['teman.json måste innehålla en lista'];
  const ids = new Set();
  for (const t of list) {
    const where = `tema ${t && t.id ? t.id : '?'}`;
    if (!t || typeof t !== 'object') {
      errors.push(`${where}: inte ett objekt`);
      continue;
    }
    if (typeof t.id !== 'string' || !t.id) errors.push(`${where}: saknar id`);
    else if (ids.has(t.id)) errors.push(`${where}: id används flera gånger`);
    ids.add(t.id);
    if (typeof t.name !== 'string' || !t.name) errors.push(`${where}: saknar name`);
    if (!Array.isArray(t.songs) || t.songs.length !== SONGS_PER_THEME) {
      errors.push(`${where}: måste ha exakt ${SONGS_PER_THEME} låtar`);
      continue;
    }
    const seen = new Set();
    t.songs.forEach((s, i) => {
      const w = `${where}, låt ${i + 1}`;
      if (!s || typeof s.song !== 'string' || !s.song) errors.push(`${w}: saknar song`);
      if (!s || typeof s.artist !== 'string' || !s.artist) errors.push(`${w}: saknar artist`);
      if (!s || typeof s.answer !== 'string' || !s.answer) errors.push(`${w}: saknar answer`);
      if (s && s.accept != null && (!Array.isArray(s.accept) || s.accept.some((a) => typeof a !== 'string' || !normalize(a)))) {
        errors.push(`${w}: accept måste vara en lista med ord`);
      }
      if (s && !CLUES.includes(s.clue)) errors.push(`${w}: clue måste vara ${CLUES.join(', ')}`);
      if (s && s.spotifyId != null && typeof s.spotifyId !== 'string') errors.push(`${w}: spotifyId måste vara text`);
      const key = s && `${s.artist}|${s.song}`.toLocaleLowerCase('sv');
      if (key && seen.has(key)) errors.push(`${w}: samma låt två gånger`);
      seen.add(key);
    });
  }
  return errors;
}

function loadThemes(file = THEMES_FILE) {
  const list = JSON.parse(fs.readFileSync(file, 'utf8'));
  const errors = validateThemes(list);
  if (errors.length) {
    const err = new Error(`Fel i teman.json:\n  ${errors.join('\n  ')}`);
    err.details = errors;
    throw err;
  }
  return list;
}

// ---------- Rättning ----------

// Svaret räknas som rätt om hela svaret, ett av orden eller två ord i följd liknar något godkänt svar.
// Ändelser förlåts: "tigern" och "hästar" duger för "tiger" och "häst" (minst fyra bokstäver i grundordet).
// Oregelbundna former som "tigrar" läggs i temats accept-lista.
function themeMatches(guess, accepted) {
  const raw = String(guess || '').trim();
  if (!raw) return false;
  const words = raw.split(/[\s,/+&-]+/).filter(Boolean);
  const candidates = [raw, ...words];
  for (let i = 0; i < words.length - 1; i += 1) candidates.push(`${words[i]} ${words[i + 1]}`);
  return accepted.some((a) => {
    const na = normalize(a);
    if (!na) return false;
    return candidates.some((c) => {
      if (similar(c, a)) return true;
      const nc = normalize(c);
      return na.length >= 4 && nc.startsWith(na) && nc.length - na.length <= 3;
    });
  });
}

const acceptedFor = (song) => [song.answer, ...(song.accept || [])];

// ---------- Spelet ----------

class ThemeGame {
  constructor({ code, themes, onChange = () => {}, timing = {}, random = Math.random, now = Date.now }) {
    this.kind = 'tema';
    this.mode = 'tema';
    this.code = code;
    this.themes = themes;
    this.onChange = onChange;
    this.timing = { ...DEFAULT_TIMING, ...timing };
    this.random = random;
    this.now = now;
    this.hostToken = crypto.randomBytes(16).toString('hex');
    this.players = new Map();
    this.timer = null;
    this.lastActivity = now();
    this.settings = { hardRule: false, answerSeconds: Math.round(this.timing.answerMs / 1000) };
    // Teman som redan spelats. Nollställs inte vid "Spela igen", så nästa match får nya teman.
    this.usedThemes = new Set();
    this.resetForNewGame();
  }

  resetForNewGame() {
    this.clearTimer();
    this.phase = 'lobby';
    this.theme = null;
    this.order = []; // låtarnas ordning i temat (index i theme.songs)
    this.songNo = 0; // 1–10
    this.roundNo = 0; // antal teman som påbörjats
    this.answers = new Map(); // spelar-id -> svar på aktuell låt
    this.result = null;
    this.endsAt = 0;
    this.winnerIds = [];
    for (const p of this.players.values()) {
      p.score = 0;
      p.roundScore = 0;
    }
  }

  touch() {
    this.lastActivity = this.now();
  }

  changed() {
    this.touch();
    this.onChange(this);
  }

  clearTimer() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  schedule(ms, fn) {
    this.clearTimer();
    this.timer = setTimeout(() => {
      this.timer = null;
      fn();
    }, ms);
  }

  destroy() {
    this.clearTimer();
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
    if (this.phase === 'final') return { error: 'Spelet är redan slut.' };
    const taken = [...this.players.values()].some((p) => p.name.toLocaleLowerCase('sv') === name.toLocaleLowerCase('sv'));
    if (taken) return { error: 'Namnet är upptaget. Välj ett annat.' };
    const player = {
      id: crypto.randomUUID(),
      token: crypto.randomBytes(16).toString('hex'),
      name,
      connected: true,
      joinedAt: this.now(),
      score: 0,
      roundScore: 0,
    };
    this.players.set(player.id, player);
    this.changed();
    return { player };
  }

  setConnected(playerId, connected) {
    const p = this.players.get(playerId);
    if (!p) return;
    p.connected = connected;
    if (this.phase === 'listen' && this.allAnswered()) {
      this.reveal();
      return;
    }
    this.changed();
  }

  removePlayer(playerId) {
    if (!this.players.delete(playerId)) return;
    this.answers.delete(playerId);
    if (this.phase === 'listen' && this.allAnswered()) {
      this.reveal();
      return;
    }
    this.changed();
  }

  // ---------- Inställningar ----------

  setSettings({ hardRule, answerSeconds } = {}) {
    if (!['lobby', 'pick', 'roundEnd'].includes(this.phase)) return { error: 'Inställningarna kan bara ändras mellan temana.' };
    if (hardRule !== undefined) this.settings.hardRule = !!hardRule;
    if (answerSeconds !== undefined) {
      if (!ANSWER_SECONDS.includes(answerSeconds)) return { error: 'Ogiltig svarstid.' };
      this.settings.answerSeconds = answerSeconds;
    }
    this.changed();
    return { ok: true };
  }

  // ---------- Spelets gång ----------

  // Från lobbyn eller efter ett tema: värden väljer nästa tema.
  start() {
    if (this.phase !== 'lobby') return { error: 'Spelet är redan igång.' };
    if (this.players.size === 0) return { error: 'Det behövs minst en spelare.' };
    this.phase = 'pick';
    this.changed();
    return { ok: true };
  }

  newTheme() {
    if (this.phase !== 'roundEnd') return { error: 'Temat är inte klart än.' };
    this.phase = 'pick';
    this.changed();
    return { ok: true };
  }

  randomThemeId() {
    let pool = this.themes.filter((t) => !this.usedThemes.has(t.id));
    if (!pool.length) {
      this.usedThemes.clear();
      pool = this.themes;
    }
    return pool[Math.floor(this.random() * pool.length)].id;
  }

  pickTheme(themeId) {
    if (this.phase !== 'pick') return { error: 'Det går inte att välja tema just nu.' };
    const id = themeId === 'slump' || !themeId ? this.randomThemeId() : themeId;
    const theme = this.themes.find((t) => t.id === id);
    if (!theme) return { error: 'Okänt tema.' };
    this.theme = theme;
    this.usedThemes.add(theme.id);
    this.roundNo += 1;
    // Blanda låtarna så att temat känns nytt även om det spelas igen.
    this.order = theme.songs.map((_, i) => i);
    for (let i = this.order.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.random() * (i + 1));
      [this.order[i], this.order[j]] = [this.order[j], this.order[i]];
    }
    this.songNo = 0;
    for (const p of this.players.values()) p.roundScore = 0;
    this.phase = 'intro';
    this.endsAt = this.now() + this.timing.introMs;
    this.schedule(this.timing.introMs, () => this.startSong());
    this.changed();
    return { ok: true };
  }

  currentSong() {
    return this.theme && this.songNo > 0 ? this.theme.songs[this.order[this.songNo - 1]] : null;
  }

  startSong() {
    this.clearTimer();
    this.songNo += 1;
    this.answers = new Map();
    this.result = null;
    this.phase = 'listen';
    const ms = this.settings.answerSeconds * 1000;
    this.endsAt = this.now() + ms;
    this.schedule(ms, () => this.reveal());
    this.changed();
  }

  activePlayers() {
    return [...this.players.values()].filter((p) => p.connected);
  }

  allAnswered() {
    const active = this.activePlayers();
    return active.length > 0 && active.every((p) => this.answers.has(p.id));
  }

  answer(playerId, payload) {
    if (this.phase !== 'listen') return { error: 'Det går inte att svara just nu.' };
    if (!this.players.has(playerId)) return { error: 'Okänd spelare.' };
    if (this.answers.has(playerId)) return { error: 'Du har redan svarat.' };
    const clip = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_ANSWER_LENGTH) : '');
    const p = payload && typeof payload === 'object' ? payload : {};
    const entry = { text: clip(p.text), song: '', artist: '', at: this.now() };
    if (this.settings.hardRule) {
      entry.song = clip(p.song);
      entry.artist = clip(p.artist);
    }
    if (!entry.text && !entry.song && !entry.artist) return { error: 'Skriv ett svar.' };
    this.answers.set(playerId, entry);
    if (this.allAnswered()) this.reveal();
    else this.changed();
    return { ok: true };
  }

  // Poäng för ett svar: 1 för kopplingen, och med svår regel 1 för titeln och 1 för artisten.
  points(entry) {
    if (!entry) return 0;
    return (entry.themeOk ? 1 : 0) + (entry.songOk ? 1 : 0) + (entry.artistOk ? 1 : 0);
  }

  reveal() {
    if (this.phase !== 'listen') return;
    this.clearTimer();
    const song = this.currentSong();
    const accepted = acceptedFor(song);
    const judged = new Map();
    for (const [id, a] of this.answers) {
      const entry = {
        ...a,
        themeOk: themeMatches(a.text, accepted),
        songOk: this.settings.hardRule && !!a.song && similar(a.song, song.song),
        artistOk: this.settings.hardRule && !!a.artist && artistMatches(a.artist, song.artist),
        overridden: false,
      };
      judged.set(id, entry);
      const p = this.players.get(id);
      if (p) {
        p.score += this.points(entry);
        p.roundScore += this.points(entry);
      }
    }
    this.result = { song, answers: judged, last: this.songNo >= this.order.length };
    this.phase = 'reveal';
    this.scheduleAfterReveal();
    this.changed();
  }

  scheduleAfterReveal() {
    this.endsAt = this.now() + this.timing.revealMs;
    this.schedule(this.timing.revealMs, () => this.next());
  }

  // Värden kan ändra rättningen av ett svar: what = 'theme' | 'song' | 'artist'.
  judge(playerId, what = 'theme') {
    if (this.phase !== 'reveal') return { error: 'Det går bara att ändra rättningen när facit visas.' };
    const entry = this.result.answers.get(playerId);
    if (!entry) return { error: 'Spelaren har inte svarat.' };
    const field = { theme: 'themeOk', song: 'songOk', artist: 'artistOk' }[what];
    if (!field) return { error: 'Okänd rättning.' };
    if (field !== 'themeOk' && !this.settings.hardRule) return { error: 'Svår regel är inte på.' };
    const before = this.points(entry);
    entry[field] = !entry[field];
    entry.overridden = true;
    const diff = this.points(entry) - before;
    const p = this.players.get(playerId);
    if (p) {
      p.score += diff;
      p.roundScore += diff;
    }
    // Ge värden tid att rätta klart innan nästa låt.
    this.scheduleAfterReveal();
    this.changed();
    return { ok: true };
  }

  next() {
    if (this.phase === 'intro') {
      this.startSong();
      return { ok: true };
    }
    if (this.phase === 'listen') {
      this.reveal();
      return { ok: true };
    }
    if (this.phase !== 'reveal') return { error: 'Inget att gå vidare till.' };
    if (this.result.last) {
      this.clearTimer();
      this.phase = 'roundEnd';
      this.changed();
      return { ok: true };
    }
    this.startSong();
    return { ok: true };
  }

  finish() {
    if (!['roundEnd', 'pick'].includes(this.phase) || this.roundNo === 0) return { error: 'Spela minst ett tema först.' };
    this.clearTimer();
    const top = Math.max(0, ...[...this.players.values()].map((p) => p.score));
    this.winnerIds = [...this.players.values()].filter((p) => p.score === top).map((p) => p.id);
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

  standings() {
    const list = [...this.players.values()]
      .map((p) => ({ id: p.id, name: p.name, score: p.score, roundScore: p.roundScore, connected: p.connected, joinedAt: p.joinedAt }))
      .sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt);
    let rank = 0;
    list.forEach((p, i) => {
      if (i === 0 || p.score !== list[i - 1].score) rank = i + 1;
      p.rank = rank;
      delete p.joinedAt;
    });
    return list;
  }

  baseView() {
    const view = {
      game: 'tema',
      code: this.code,
      mode: this.mode,
      phase: this.phase,
      settings: { ...this.settings },
      answerOptions: ANSWER_SECONDS,
      songsPerTheme: SONGS_PER_THEME,
      roundNo: this.roundNo,
      songNo: this.songNo,
      players: [...this.players.values()]
        .sort((a, b) => a.joinedAt - b.joinedAt)
        .map((p) => ({ id: p.id, name: p.name, connected: p.connected, score: p.score, roundScore: p.roundScore })),
      standings: this.standings(),
      winnerIds: this.winnerIds,
      msLeft: ['intro', 'listen', 'reveal'].includes(this.phase) ? Math.max(0, this.endsAt - this.now()) : 0,
      answerMs: this.settings.answerSeconds * 1000,
    };
    if (this.theme && this.phase !== 'lobby') view.theme = { id: this.theme.id, name: this.theme.name, emoji: this.theme.emoji || '🎵', hint: this.theme.hint || '' };
    if (this.phase === 'listen') view.answered = [...this.answers.keys()];
    if (this.phase === 'reveal') {
      const { song } = this.result;
      view.result = {
        song: song.song,
        artist: song.artist,
        answer: song.answer,
        clue: song.clue,
        why: song.why || '',
        last: this.result.last,
        answers: [...this.result.answers].map(([id, a]) => ({
          playerId: id,
          text: a.text,
          song: a.song,
          artist: a.artist,
          themeOk: a.themeOk,
          songOk: a.songOk,
          artistOk: a.artistOk,
          points: this.points(a),
          overridden: a.overridden,
        })),
      };
    }
    return view;
  }

  hostView() {
    const view = this.baseView();
    if (this.phase === 'pick') {
      view.themes = this.themes.map((t) => ({ id: t.id, name: t.name, emoji: t.emoji || '🎵', used: this.usedThemes.has(t.id) }));
    }
    // Bara värdskärmen får veta vilken låt som spelas.
    if (['listen', 'reveal'].includes(this.phase)) {
      const s = this.currentSong();
      view.track = { song: s.song, artist: s.artist, spotifyId: s.spotifyId || null };
    }
    return view;
  }

  playerView(playerId) {
    const view = this.baseView();
    const p = this.players.get(playerId);
    view.me = p ? { id: p.id, name: p.name, score: p.score } : null;
    if (this.phase === 'listen' && this.answers.has(playerId)) {
      const a = this.answers.get(playerId);
      view.myAnswer = { text: a.text, song: a.song, artist: a.artist };
    }
    return view;
  }
}

module.exports = { ThemeGame, loadThemes, validateThemes, themeMatches, DEFAULT_TIMING, SONGS_PER_THEME, ANSWER_SECONDS };
