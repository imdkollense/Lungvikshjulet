const crypto = require('crypto');
const { CATEGORIES, MODES, DIFFICULTY_KEYS, categoryKeysFor, isMusicCategory, yearRangeFor } = require('./categories');

const DEFAULT_TIMING = {
  totalRounds: 10,
  spinMs: 5500, // hur länge hjulet snurrar
  questionMs: 20000, // tid att svara
  revealMs: 20000, // hur länge facit och ställning visas innan nästa omgång startar av sig själv
};

const MAX_POINTS = 1000;
const MIN_POINTS = 500; // rätt svar precis innan tiden tar slut
const MAX_NAME_LENGTH = 16;
const ANSWER_COLORS = ['red', 'blue', 'yellow', 'green'];

// Hur långt ifrån varandra årtalen ligger i musikfrågorna.
const YEAR_STEP = { latt: 6, medel: 3, svar: 1 };

function cleanName(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_NAME_LENGTH);
}

class Game {
  constructor({ code, bank, onChange = () => {}, timing = {}, random = Math.random, now = Date.now, usable = () => true }) {
    this.usable = usable; // false för frågor vars bild inte går att visa
    this.code = code;
    this.bank = bank;
    this.onChange = onChange;
    this.timing = { ...DEFAULT_TIMING, ...timing };
    this.random = random;
    this.now = now;
    this.hostToken = crypto.randomBytes(16).toString('hex');
    this.players = new Map(); // id -> spelare
    this.timer = null;
    this.lastActivity = now();
    this.mode = 'fragesport';
    // Frågor som redan visats. Nollställs inte vid "Spela igen", så nästa match får nya frågor.
    this.used = new Set();
    this.resetForNewGame();
  }

  resetForNewGame() {
    this.clearTimer();
    this.phase = 'lobby';
    this.round = 0;
    this.activeCategories = [];
    this.difficulty = null;
    this.votes = new Map(); // playerId -> { categories, difficulty }
    this.current = null;
    this.spin = null;
    this.lastResult = null;
    for (const p of this.players.values()) {
      p.score = 0;
      p.lastGain = 0;
      p.answer = null;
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
    const taken = [...this.players.values()].some(
      (p) => p.name.toLocaleLowerCase('sv') === name.toLocaleLowerCase('sv'),
    );
    if (taken) return { error: 'Namnet är upptaget. Välj ett annat.' };

    const player = {
      id: crypto.randomUUID(),
      token: crypto.randomBytes(16).toString('hex'),
      name,
      score: 0,
      lastGain: 0,
      answer: null,
      connected: true,
      joinedAt: this.now(),
    };
    this.players.set(player.id, player);
    this.changed();
    return { player };
  }

  setConnected(playerId, connected) {
    const p = this.players.get(playerId);
    if (!p) return;
    p.connected = connected;
    // Ett tappat svar ska inte hålla uppe frågan för alla andra.
    if (this.phase === 'question' && this.allAnswered()) {
      this.reveal();
      return;
    }
    this.changed();
  }

  removePlayer(playerId) {
    if (!this.players.delete(playerId)) return;
    this.votes.delete(playerId);
    this.changed();
  }

  // ---------- Spelläge ----------

  setMode(mode) {
    if (this.phase !== 'lobby') return { error: 'Spelläget kan bara ändras i lobbyn.' };
    if (!MODES[mode]) return { error: 'Okänt spelläge.' };
    this.mode = mode;
    this.changed();
    return { ok: true };
  }

  categoryKeys() {
    return categoryKeysFor(this.mode);
  }

  // ---------- Omröstning ----------

  startVoting() {
    if (this.phase !== 'lobby') return { error: 'Omröstningen kan bara startas från lobbyn.' };
    if (this.players.size === 0) return { error: 'Det behövs minst en spelare.' };
    this.phase = 'voting';
    this.votes = new Map();
    this.changed();
    return { ok: true };
  }

  vote(playerId, { categories, difficulty } = {}) {
    if (this.phase !== 'voting') return { error: 'Omröstningen är stängd.' };
    if (!this.players.has(playerId)) return { error: 'Okänd spelare.' };
    if (!Array.isArray(categories)) return { error: 'Välj kategorier.' };
    const unique = [...new Set(categories)].filter((c) => this.categoryKeys().includes(c));
    if (unique.length < 1 || unique.length > 5) return { error: 'Välj mellan en och fem kategorier.' };
    if (!DIFFICULTY_KEYS.includes(difficulty)) return { error: 'Välj svårighetsgrad.' };
    this.votes.set(playerId, { categories: unique, difficulty });
    this.changed();
    return { ok: true };
  }

  tally() {
    const categories = Object.fromEntries(this.categoryKeys().map((k) => [k, 0]));
    const difficulties = Object.fromEntries(DIFFICULTY_KEYS.map((k) => [k, 0]));
    for (const v of this.votes.values()) {
      v.categories.forEach((c) => (categories[c] += 1));
      difficulties[v.difficulty] += 1;
    }
    return { categories, difficulties, voters: this.votes.size };
  }

  // Lika röster avgörs slumpmässigt.
  rankWithRandomTies(counts) {
    return Object.entries(counts)
      .map(([key, n]) => ({ key, n, r: this.random() }))
      .sort((a, b) => b.n - a.n || a.r - b.r)
      .map((x) => x.key);
  }

  endVoting() {
    if (this.phase !== 'voting') return { error: 'Ingen omröstning pågår.' };
    const { categories, difficulties } = this.tally();
    this.activeCategories = this.rankWithRandomTies(categories).slice(0, 5);

    const best = Math.max(...Object.values(difficulties));
    const leaders = DIFFICULTY_KEYS.filter((k) => difficulties[k] === best);
    if (best === 0 || leaders.includes('varierande')) this.difficulty = 'varierande';
    else this.difficulty = leaders[Math.floor(this.random() * leaders.length)];

    this.phase = 'wheel';
    this.changed();
    return { ok: true };
  }

  // ---------- Omgångar ----------

  spinWheel() {
    if (!['wheel', 'reveal'].includes(this.phase)) return { error: 'Hjulet kan inte snurras nu.' };
    if (this.round >= this.timing.totalRounds) return { error: 'Alla omgångar är spelade.' };
    this.round += 1;
    const category = this.activeCategories[Math.floor(this.random() * this.activeCategories.length)];
    this.current = this.buildQuestion(category);
    this.spin = { category, endsAt: this.now() + this.timing.spinMs, seed: this.random() };
    this.lastResult = null;
    for (const p of this.players.values()) {
      p.answer = null;
      p.lastGain = 0;
    }
    this.phase = 'spinning';
    this.schedule(this.timing.spinMs, () => this.startQuestion());
    this.changed();
    return { ok: true };
  }

  // Samma låt kan ligga i flera musikkategorier (t.ex. Pop och 70-tal) men ska bara komma en gång per spel.
  usedKey(category, q) {
    if (isMusicCategory(category)) return `låt/${q.artist}/${q.song}`.toLocaleLowerCase('sv');
    return `${category}/${q.id}`;
  }

  pickFromBank(category) {
    const all = this.bank[category] || [];
    const wanted = this.difficulty && this.difficulty !== 'varierande' ? this.difficulty : null;
    const fresh = (q) => !this.used.has(this.usedKey(category, q)) && this.usable(q);
    let pool = all.filter((q) => fresh(q) && (!wanted || q.difficulty === wanted));
    if (!pool.length) pool = all.filter(fresh);
    if (!pool.length) pool = all.filter((q) => this.usable(q));
    if (!pool.length) pool = all;
    const q = pool[Math.floor(this.random() * pool.length)];
    this.used.add(this.usedKey(category, q));
    return q;
  }

  shuffle(list) {
    const a = [...list];
    for (let i = a.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // Fyra årtal varav ett rätt. range = [första, sista] år som alternativen får ligga inom (t.ex. ett årtionde).
  yearOptions(year, difficulty, range = [null, null]) {
    const thisYear = new Date(this.now()).getFullYear();
    const min = range[0] != null ? range[0] : 1900;
    // Det rätta året ska alltid rymmas, även om frågefilen skulle ha ett år utanför intervallet.
    const max = Math.max(Math.min(range[1] != null ? range[1] : thisYear, thisYear), year);
    const lo = Math.min(min, year);
    let step = YEAR_STEP[difficulty] || YEAR_STEP.medel;
    // I ett årtionde får fyra alternativ med 6 års mellanrum inte plats, så krymp steget vid behov.
    step = Math.max(1, Math.min(step, Math.floor((max - lo) / 3)));
    const fits = (pos) => year - pos * step >= lo && year + (3 - pos) * step <= max;
    let positions = [0, 1, 2, 3].filter(fits);
    if (!positions.length) {
      // Året ligger nära kanten av ett smalt intervall: använd ettårssteg.
      step = 1;
      positions = [0, 1, 2, 3].filter(fits);
    }
    if (!positions.length) positions = [0]; // nödfall, ska inte hända med giltiga frågor
    const pos = positions[Math.floor(this.random() * positions.length)];
    const years = [0, 1, 2, 3].map((i) => year + (i - pos) * step);
    return { options: years.map(String), correct: pos };
  }

  // Huvudartisten, så att "Avicii" och "Avicii feat. Aloe Blacc" räknas som samma.
  static mainArtist(artist) {
    return artist.toLocaleLowerCase('sv').split(/\s+(?:feat\.|&|med|och|vs\.|x)\s+|,\s*/)[0].trim();
  }

  // Tre felaktiga alternativ ur samma kategori, helst låtar från ungefär samma tid.
  musicDistractors(category, q, field) {
    const key = (v) => (field === 'artist' ? Game.mainArtist(v) : v.toLocaleLowerCase('sv'));
    const taken = new Set([key(q[field])]);
    if (field === 'song') taken.add('låt:' + Game.mainArtist(q.artist)); // inte en annan låt av samma artist
    const near = { latt: 25, medel: 10, svar: 5 }[q.difficulty] || 10;
    const candidates = this.shuffle(this.bank[category] || []).sort(
      (a, b) => (Math.abs(a.year - q.year) <= near ? 0 : 1) - (Math.abs(b.year - q.year) <= near ? 0 : 1),
    );
    const out = [];
    for (const c of candidates) {
      const k = key(c[field]);
      if (taken.has(k)) continue;
      if (field === 'song' && taken.has('låt:' + Game.mainArtist(c.artist))) continue;
      if (field === 'artist' && k === Game.mainArtist(q.artist)) continue;
      taken.add(k);
      out.push(c[field]);
      if (out.length === 3) break;
    }
    return out.length === 3 ? out : null;
  }

  buildMusicQuestion(category, q) {
    const kinds = this.shuffle(['year', 'artist', 'song']);
    let kind = 'year';
    let options;
    let correct;
    for (const k of kinds) {
      if (k === 'year') {
        ({ options, correct } = this.yearOptions(q.year, q.difficulty, yearRangeFor(category)));
        kind = k;
        break;
      }
      const wrong = this.musicDistractors(category, q, k);
      if (!wrong) continue;
      options = this.shuffle([q[k], ...wrong]);
      correct = options.indexOf(q[k]);
      kind = k;
      break;
    }
    const text = { year: 'Vilket år släpptes låten?', artist: 'Vem är artisten?', song: 'Vad heter låten?' }[kind];
    return {
      id: q.id,
      category,
      difficulty: q.difficulty,
      text,
      options,
      correct,
      music: { ask: kind, song: q.song, artist: q.artist, year: q.year, spotifyId: q.spotifyId || null },
    };
  }

  buildQuestion(category) {
    const q = this.pickFromBank(category);
    if (isMusicCategory(category)) return this.buildMusicQuestion(category, q);
    const order = this.shuffle([0, 1, 2, 3]);
    return {
      id: q.id,
      category,
      difficulty: q.difficulty,
      text: q.question || (q.person ? 'Vem är det här?' : 'Vilket företag eller varumärke har logotypen?'),
      options: order.map((i) => q.options[i]),
      correct: order.indexOf(q.answer),
      music: null,
      logo: q.logo || null,
      portrait: q.person ? q.id : null,
    };
  }

  startQuestion() {
    if (this.phase !== 'spinning') return;
    this.phase = 'question';
    this.current.startedAt = this.now();
    this.current.endsAt = this.current.startedAt + this.timing.questionMs;
    this.schedule(this.timing.questionMs, () => this.reveal());
    this.changed();
  }

  connectedPlayers() {
    return [...this.players.values()].filter((p) => p.connected);
  }

  allAnswered() {
    const active = this.connectedPlayers();
    return active.length > 0 && active.every((p) => p.answer);
  }

  answer(playerId, index) {
    if (this.phase !== 'question') return { error: 'Det går inte att svara just nu.' };
    const p = this.players.get(playerId);
    if (!p) return { error: 'Okänd spelare.' };
    if (p.answer) return { error: 'Du har redan svarat.' };
    if (!Number.isInteger(index) || index < 0 || index > 3) return { error: 'Ogiltigt svar.' };
    p.answer = { index, at: this.now() };
    if (this.allAnswered()) this.reveal();
    else this.changed();
    return { ok: true };
  }

  points(answeredAt) {
    const { startedAt } = this.current;
    const share = Math.min(1, Math.max(0, (answeredAt - startedAt) / this.timing.questionMs));
    return Math.round(MAX_POINTS - (MAX_POINTS - MIN_POINTS) * share);
  }

  reveal() {
    if (this.phase !== 'question') return;
    this.clearTimer();
    const counts = [0, 0, 0, 0];
    for (const p of this.players.values()) {
      p.lastGain = 0;
      if (!p.answer) continue;
      counts[p.answer.index] += 1;
      if (p.answer.index === this.current.correct) {
        p.lastGain = this.points(p.answer.at);
        p.score += p.lastGain;
      }
    }
    this.lastResult = { counts };
    this.phase = 'reveal';
    this.revealEndsAt = this.now() + this.timing.revealMs;
    this.schedule(this.timing.revealMs, () => this.next());
    this.changed();
  }

  next() {
    if (this.phase !== 'reveal') return { error: 'Inget att gå vidare till.' };
    if (this.round >= this.timing.totalRounds) {
      this.phase = 'final';
      this.clearTimer();
      this.changed();
      return { ok: true };
    }
    return this.spinWheel();
  }

  playAgain() {
    if (this.phase !== 'final') return { error: 'Spelet pågår fortfarande.' };
    this.resetForNewGame();
    this.changed();
    return { ok: true };
  }

  // ---------- Vyer som skickas till skärmarna ----------

  standings() {
    const list = [...this.players.values()]
      .map((p) => ({ id: p.id, name: p.name, score: p.score, lastGain: p.lastGain, connected: p.connected, joinedAt: p.joinedAt }))
      .sort((a, b) => b.score - a.score || a.joinedAt - b.joinedAt);
    let rank = 0;
    list.forEach((p, i) => {
      if (i === 0 || p.score !== list[i - 1].score) rank = i + 1;
      p.rank = rank;
      delete p.joinedAt;
    });
    return list;
  }

  remaining(endsAt) {
    return Math.max(0, endsAt - this.now());
  }

  baseView() {
    const view = {
      code: this.code,
      mode: this.mode,
      phase: this.phase,
      round: this.round,
      totalRounds: this.timing.totalRounds,
      activeCategories: this.activeCategories,
      difficulty: this.difficulty,
      standings: this.standings(),
    };
    if (this.phase === 'spinning') {
      view.spin = { category: this.spin.category, msLeft: this.remaining(this.spin.endsAt), spinMs: this.timing.spinMs, seed: this.spin.seed };
    }
    if (this.current && ['question', 'reveal'].includes(this.phase)) {
      view.question = {
        category: this.current.category,
        difficulty: this.current.difficulty,
        text: this.current.text,
        options: this.current.options,
        music: this.current.music ? { ask: this.current.music.ask } : null,
        logo: this.current.logo || null,
        portrait: this.current.portrait || null,
        msLeft: this.phase === 'question' ? this.remaining(this.current.endsAt) : 0,
        questionMs: this.timing.questionMs,
      };
    }
    if (this.phase === 'reveal') {
      view.reveal = {
        correct: this.current.correct,
        counts: this.lastResult.counts,
        msLeft: this.remaining(this.revealEndsAt),
        last: this.round >= this.timing.totalRounds,
      };
    }
    return view;
  }

  hostView() {
    const view = this.baseView();
    if (view.question && this.current.music) view.question.music = this.current.music;
    view.players = [...this.players.values()].map((p) => ({
      id: p.id,
      name: p.name,
      connected: p.connected,
      voted: this.votes.has(p.id),
      answered: Boolean(p.answer),
      answer: this.phase === 'reveal' && p.answer ? p.answer.index : null,
    }));
    if (this.phase === 'voting') view.tally = this.tally();
    return view;
  }

  playerView(playerId) {
    const p = this.players.get(playerId);
    const view = this.baseView();
    if (!p) return { ...view, me: null };
    const mine = view.standings.find((s) => s.id === p.id);
    view.me = {
      id: p.id,
      name: p.name,
      score: p.score,
      rank: mine ? mine.rank : null,
      lastGain: p.lastGain,
      answer: p.answer ? p.answer.index : null,
      vote: this.votes.get(p.id) || null,
    };
    return view;
  }
}

module.exports = { Game, cleanName, DEFAULT_TIMING, ANSWER_COLORS, CATEGORIES };
