// Låtlinjen: varje spelare bygger en egen tidslinje av låtar i rätt årtalsordning.
// En låt spelas, den aktiva spelaren placerar den i sin tidslinje och de andra kan utmana med poletter.
// Våga eller vinn: vid rätt placering väljer spelaren att fortsätta med en ny låt eller stanna och spara.
// Placerar man fel ryker alla kort som lagts under omgången (sparade kort behålls).
const crypto = require('crypto');
const { cleanName } = require('./game');
const { CATEGORIES, MUSIC_CATEGORIES } = require('./categories');

const DEFAULT_TIMING = {
  challengeMs: 15000, // hur länge de andra kan utmana efter att låten placerats
  revealMs: 20000, // hur länge facit visas innan nästa spelare får sin tur
  decideMs: 30000, // hur länge den som placerat rätt får fundera på fortsätt/stanna (sedan sparas korten)
  gameOverMs: 7000, // facit för det vinnande kortet, sedan finalen
};

const START_TOKENS = 2;
const MAX_TOKENS = 5;
const SKIP_COST = 1;
const CHALLENGE_COST = 1;
const BUY_COST = 3;
const TARGET_OPTIONS = [5, 8, 10, 12, 15];
const DEFAULT_TARGET = 10;
const MAX_GUESS_LENGTH = 60;
const LISTEN_SECONDS = 45; // max lyssningstid per uppspelning på värdskärmen

// Låtkällor som kan väljas i lobbyn. "musik" är frågesportens musikkategori.
const musikCat = CATEGORIES.find((c) => c.key === 'musik');
const SONG_SOURCES = [
  { key: 'musik', name: 'Blandade hits', emoji: musikCat ? musikCat.emoji : '🎵' },
  ...MUSIC_CATEGORIES.map(({ key, name, emoji }) => ({ key, name, emoji })),
];
const SOURCE_KEYS = SONG_SOURCES.map((s) => s.key);

// ---------- Gissning av artist och låttitel ----------

function normalize(text) {
  return String(text || '')
    .toLocaleLowerCase('sv')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // å→a, ö→o, é→e
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ') // (Remastered), [Live]
    .replace(/\s+-\s+.*$/, ' ') // "Låt - 2011 Remaster"
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\b(the|a|an)\b/g, ' ')
    .replace(/\s+/g, '')
    .trim();
}

function levenshtein(a, b) {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

// Förlåtande jämförelse: stavfel, accenter, "The", parenteser och skiljetecken spelar ingen roll.
function similar(guess, answer) {
  const g = normalize(guess);
  const a = normalize(answer);
  if (!g || !a) return false;
  if (g === a) return true;
  const allowed = a.length <= 4 ? 0 : a.length <= 8 ? 1 : Math.floor(a.length * 0.2);
  return levenshtein(g, a) <= allowed;
}

// Artisten räknas som rätt om gissningen stämmer med hela namnet eller med någon av huvudartisterna.
function artistMatches(guess, artist) {
  const parts = String(artist).split(/\s+(?:feat\.?|ft\.?|featuring|&|och|and|med|vs\.?|x)\s+|,\s*/i);
  return [artist, ...parts].some((p) => similar(guess, p));
}

function guessMatches(guess, card) {
  if (!guess || !card) return false;
  return artistMatches(guess.artist, card.artist) && similar(guess.song, card.song);
}

// ---------- Tidslinjer ----------

// gap = platsen i tidslinjen: 0 = före första kortet, timeline.length = efter sista.
// Lika årtal räknas som rätt på båda sidor.
function fitsAt(timeline, year, gap) {
  if (!Number.isInteger(gap) || gap < 0 || gap > timeline.length) return false;
  const before = timeline[gap - 1];
  const after = timeline[gap];
  return (!before || before.year <= year) && (!after || year <= after.year);
}

function insertSorted(timeline, card) {
  let i = 0;
  while (i < timeline.length && timeline[i].year <= card.year) i += 1;
  timeline.splice(i, 0, card);
  return i;
}

const songKey = (s) => `${s.artist}|${s.song}`.toLocaleLowerCase('sv');

class TimelineGame {
  constructor({ code, bank, onChange = () => {}, timing = {}, random = Math.random, now = Date.now }) {
    this.kind = 'latlinje';
    this.mode = 'latlinje';
    this.code = code;
    this.bank = bank;
    this.onChange = onChange;
    this.timing = { ...DEFAULT_TIMING, ...timing };
    this.random = random;
    this.now = now;
    this.hostToken = crypto.randomBytes(16).toString('hex');
    this.players = new Map();
    this.timer = null;
    this.lastActivity = now();
    this.settings = { sources: [...SOURCE_KEYS], target: DEFAULT_TARGET };
    // Låtar som redan spelats. Nollställs inte vid "Spela igen", så nästa match får nya låtar.
    this.used = new Set();
    this.resetForNewGame();
  }

  resetForNewGame() {
    this.clearTimer();
    this.phase = 'lobby';
    this.order = [];
    this.turnIndex = 0;
    this.turnNo = 0;
    this.current = null;
    this.result = null;
    this.lastBuy = null;
    this.winnerId = null;
    this.deck = [];
    for (const p of this.players.values()) {
      p.timeline = [];
      p.tokens = 0;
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
      timeline: [],
      tokens: 0,
    };
    this.players.set(player.id, player);
    // Den som kommer in mitt i spelet får ett startkort och hamnar sist i turordningen.
    if (this.phase !== 'lobby') {
      player.timeline = [this.draw()];
      player.tokens = START_TOKENS;
      this.order.push(player.id);
    }
    this.changed();
    return { player };
  }

  setConnected(playerId, connected) {
    const p = this.players.get(playerId);
    if (!p) return;
    p.connected = connected;
    if (this.phase === 'challenge' && this.challengeDone()) {
      this.reveal();
      return;
    }
    this.changed();
  }

  removePlayer(playerId) {
    if (!this.players.has(playerId)) return;
    const wasActive = this.current && this.current.activeId === playerId && ['turn', 'challenge'].includes(this.phase);
    this.players.delete(playerId);
    const idx = this.order.indexOf(playerId);
    if (idx >= 0) {
      this.order.splice(idx, 1);
      if (idx < this.turnIndex) this.turnIndex -= 1;
    }
    if (this.phase !== 'lobby' && this.phase !== 'final' && this.order.length === 0) {
      this.resetForNewGame();
      this.changed();
      return;
    }
    if (this.current) this.current.challenges = this.current.challenges.filter((c) => c.playerId !== playerId);
    if (wasActive) {
      // turnIndex pekar redan på nästa spelare efter borttagningen.
      this.turnIndex %= this.order.length;
      this.startTurn();
      return;
    }
    if (this.order.length) this.turnIndex %= this.order.length;
    if (this.phase === 'challenge' && this.challengeDone()) {
      this.reveal();
      return;
    }
    this.changed();
  }

  // ---------- Inställningar och kortlek ----------

  setSettings({ sources, target } = {}) {
    if (this.phase !== 'lobby') return { error: 'Inställningarna kan bara ändras i lobbyn.' };
    if (sources !== undefined) {
      if (!Array.isArray(sources)) return { error: 'Ogiltiga låtkällor.' };
      const clean = SOURCE_KEYS.filter((k) => sources.includes(k));
      if (!clean.length) return { error: 'Välj minst en låtkälla.' };
      this.settings.sources = clean;
    }
    if (target !== undefined) {
      if (!TARGET_OPTIONS.includes(target)) return { error: 'Ogiltigt antal kort.' };
      this.settings.target = target;
    }
    this.changed();
    return { ok: true };
  }

  buildDeck() {
    const byKey = new Map();
    for (const source of this.settings.sources) {
      for (const q of this.bank[source] || []) {
        if (!Number.isInteger(q.year) || !q.song || !q.artist) continue;
        const key = songKey(q);
        if (!byKey.has(key)) byKey.set(key, { id: q.id, song: q.song, artist: q.artist, year: q.year, spotifyId: q.spotifyId || null });
      }
    }
    return [...byKey.values()];
  }

  inPlay() {
    const keys = new Set();
    for (const p of this.players.values()) for (const c of p.timeline) keys.add(songKey(c));
    if (this.current && this.current.card) keys.add(songKey(this.current.card));
    return keys;
  }

  draw() {
    let pool = this.deck.filter((c) => !this.used.has(songKey(c)));
    if (!pool.length) {
      // Alla låtar har spelats: börja om med de som inte ligger på bordet just nu.
      const busy = this.inPlay();
      for (const c of this.deck) if (!busy.has(songKey(c))) this.used.delete(songKey(c));
      pool = this.deck.filter((c) => !this.used.has(songKey(c)));
    }
    if (!pool.length) pool = this.deck;
    const card = pool[Math.floor(this.random() * pool.length)];
    this.used.add(songKey(card));
    return { ...card };
  }

  // ---------- Spelets gång ----------

  start() {
    if (this.phase !== 'lobby') return { error: 'Spelet är redan igång.' };
    if (this.players.size === 0) return { error: 'Det behövs minst en spelare.' };
    this.deck = this.buildDeck();
    const needed = this.players.size * (this.settings.target + 2);
    if (this.deck.length < Math.min(needed, this.players.size + 10)) return { error: 'För få låtar. Välj fler låtkällor.' };
    const players = [...this.players.values()].sort((a, b) => a.joinedAt - b.joinedAt);
    for (const p of players) {
      p.timeline = [this.draw()];
      p.tokens = START_TOKENS;
    }
    this.order = players.map((p) => p.id);
    this.turnIndex = Math.floor(this.random() * this.order.length);
    this.startTurn();
    return { ok: true };
  }

  startTurn() {
    this.clearTimer();
    this.turnNo += 1;
    this.result = null;
    this.lastBuy = null;
    this.current = {
      activeId: this.order[this.turnIndex],
      card: null,
      songNo: 0,
      placement: null,
      guess: null,
      challenges: [],
      passed: new Set(),
      endsAt: 0,
      streak: 0, // kort som lagts under omgången och ännu inte sparats
    };
    this.current.card = this.draw();
    this.current.songNo = 1;
    this.phase = 'turn';
    this.changed();
  }

  // Sparar omgångens kort så att de inte längre kan förloras.
  saveRisk(player) {
    if (!player) return 0;
    let n = 0;
    for (const c of player.timeline) {
      if (c.risk) {
        delete c.risk;
        n += 1;
      }
    }
    return n;
  }

  // Fel placering: alla osparade kort från omgången ryker.
  loseRisk(player) {
    if (!player) return [];
    const lost = player.timeline.filter((c) => c.risk);
    player.timeline = player.timeline.filter((c) => !c.risk);
    return lost;
  }

  // Den aktiva spelaren vågar en låt till i samma omgång.
  continueTurn(playerId) {
    if (this.phase !== 'reveal' || !this.result.canContinue) return { error: 'Det går inte att fortsätta nu.' };
    if (playerId && !this.isActive(playerId)) return { error: 'Det är inte din tur.' };
    if (!this.activePlayer()) return { error: 'Spelaren är inte kvar.' };
    this.clearTimer();
    Object.assign(this.current, { placement: null, guess: null, challenges: [], passed: new Set(), endsAt: 0 });
    this.current.card = this.draw();
    this.current.songNo += 1;
    this.result = null;
    this.lastBuy = null;
    this.phase = 'turn';
    this.changed();
    return { ok: true };
  }

  // Den aktiva spelaren stannar: korten sparas och turen går vidare.
  stopTurn(playerId) {
    if (this.phase !== 'reveal' || !this.result.canContinue) return { error: 'Det finns inget att spara nu.' };
    if (playerId && !this.isActive(playerId)) return { error: 'Det är inte din tur.' };
    return this.next();
  }

  activePlayer() {
    return this.current ? this.players.get(this.current.activeId) : null;
  }

  isActive(playerId) {
    return this.current && this.current.activeId === playerId;
  }

  // Ny låt i samma tur (används av värden om låten inte går att spela).
  newSong() {
    if (this.phase !== 'turn') return { error: 'Låten kan bara bytas innan den placerats.' };
    this.current.card = this.draw();
    this.current.songNo += 1;
    this.changed();
    return { ok: true };
  }

  skipSong(playerId) {
    if (this.phase !== 'turn' || !this.isActive(playerId)) return { error: 'Det är inte din tur.' };
    const p = this.players.get(playerId);
    if (p.tokens < SKIP_COST) return { error: 'Du har inga poletter kvar.' };
    p.tokens -= SKIP_COST;
    return this.newSong();
  }

  buy(playerId) {
    if (this.phase !== 'turn' || !this.isActive(playerId)) return { error: 'Det är inte din tur.' };
    const p = this.players.get(playerId);
    if (p.tokens < BUY_COST) return { error: `Det kostar ${BUY_COST} poletter.` };
    p.tokens -= BUY_COST;
    const card = this.draw();
    insertSorted(p.timeline, card);
    this.lastBuy = { playerId, card };
    if (p.timeline.length >= this.settings.target) {
      this.winnerId = p.id;
      this.saveRisk(p);
      this.phase = 'final';
      this.clearTimer();
    }
    this.changed();
    return { ok: true, card };
  }

  cleanGuess(guess) {
    if (!guess || typeof guess !== 'object') return null;
    const clip = (v) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, MAX_GUESS_LENGTH) : '');
    const artist = clip(guess.artist);
    const song = clip(guess.song);
    return artist || song ? { artist, song } : null;
  }

  place(playerId, { gap, guess } = {}) {
    if (this.phase !== 'turn' || !this.isActive(playerId)) return { error: 'Det är inte din tur.' };
    const p = this.players.get(playerId);
    if (!Number.isInteger(gap) || gap < 0 || gap > p.timeline.length) return { error: 'Välj en plats i tidslinjen.' };
    this.current.placement = gap;
    this.current.guess = this.cleanGuess(guess);
    if (this.challengers().length === 0) {
      this.reveal();
      return { ok: true };
    }
    this.phase = 'challenge';
    this.current.endsAt = this.now() + this.timing.challengeMs;
    this.schedule(this.timing.challengeMs, () => this.reveal());
    this.changed();
    return { ok: true };
  }

  hasActed(playerId) {
    return this.current.passed.has(playerId) || this.current.challenges.some((c) => c.playerId === playerId);
  }

  // Spelare som fortfarande kan utmana: uppkopplade, inte aktiv, har poletter och har inte bestämt sig.
  challengers() {
    return [...this.players.values()].filter(
      (p) => p.connected && !this.isActive(p.id) && p.tokens >= CHALLENGE_COST && !this.hasActed(p.id),
    );
  }

  challengeDone() {
    return this.challengers().length === 0;
  }

  freeGaps() {
    const active = this.activePlayer();
    if (!active) return [];
    const taken = new Set([this.current.placement, ...this.current.challenges.map((c) => c.gap)]);
    return Array.from({ length: active.timeline.length + 1 }, (_, i) => i).filter((i) => !taken.has(i));
  }

  challenge(playerId, gap) {
    if (this.phase !== 'challenge') return { error: 'Det går inte att utmana just nu.' };
    const p = this.players.get(playerId);
    if (!p || this.isActive(playerId)) return { error: 'Du kan inte utmana dig själv.' };
    if (this.hasActed(playerId)) return { error: 'Du har redan bestämt dig.' };
    if (p.tokens < CHALLENGE_COST) return { error: 'Du har inga poletter kvar.' };
    if (!this.freeGaps().includes(gap)) return { error: 'Den platsen är redan tagen.' };
    p.tokens -= CHALLENGE_COST;
    this.current.challenges.push({ playerId, gap });
    if (this.challengeDone()) this.reveal();
    else this.changed();
    return { ok: true };
  }

  pass(playerId) {
    if (this.phase !== 'challenge') return { error: 'Det går inte att passa just nu.' };
    if (!this.players.has(playerId) || this.isActive(playerId)) return { error: 'Okänd spelare.' };
    if (this.hasActed(playerId)) return { ok: true };
    this.current.passed.add(playerId);
    if (this.challengeDone()) this.reveal();
    else this.changed();
    return { ok: true };
  }

  reveal() {
    if (!['turn', 'challenge'].includes(this.phase) || this.current.placement == null) return;
    this.clearTimer();
    const { card, placement, guess } = this.current;
    const active = this.activePlayer();
    const timeline = active ? active.timeline : [];
    const activeCorrect = !!active && fitsAt(timeline, card.year, placement);
    const challenges = this.current.challenges.map((c) => ({ ...c, correct: fitsAt(timeline, card.year, c.gap) }));
    let takenBy = null;
    if (activeCorrect) takenBy = active.id;
    else {
      const winner = challenges.find((c) => c.correct && this.players.has(c.playerId));
      if (winner) takenBy = winner.playerId;
    }
    const guessOk = guessMatches(guess, card);
    let tokenGained = false;
    if (guessOk && active && active.tokens < MAX_TOKENS) {
      active.tokens += 1;
      tokenGained = true;
    }
    // Tidslinjen som den såg ut vid placeringen, så att facit kan visas på rätt plats.
    const line = timeline.map(({ song, artist, year, risk }) => ({ song, artist, year, risk: !!risk }));
    let lost = [];
    if (activeCorrect) {
      insertSorted(active.timeline, { ...card, risk: true });
      this.current.streak += 1;
    } else {
      lost = this.loseRisk(active);
      this.current.streak = 0;
      if (takenBy) insertSorted(this.players.get(takenBy).timeline, { ...card });
    }
    const taker = takenBy && this.players.get(takenBy);
    const gameOver = !!taker && taker.timeline.length >= this.settings.target;
    if (gameOver) {
      this.winnerId = taker.id;
      this.saveRisk(taker);
    }
    const canContinue = activeCorrect && !gameOver;
    this.result = {
      card, activeId: active ? active.id : null, placement, activeCorrect, challenges, takenBy, guess, guessOk, tokenGained, approved: false, gameOver,
      line, lost: lost.map(({ song, artist, year }) => ({ song, artist, year })), streak: this.current.streak, canContinue,
    };
    this.phase = 'reveal';
    const ms = gameOver ? this.timing.gameOverMs : canContinue ? this.timing.decideMs : this.timing.revealMs;
    this.revealEndsAt = this.now() + ms;
    // Om ingen bestämmer sig sparas korten (stanna är det säkra valet).
    this.schedule(ms, () => this.next());
    this.changed();
  }

  // Värden kan godkänna en gissning som stavats för fel för att datorn ska förstå den.
  approveGuess() {
    if (this.phase !== 'reveal' || !this.result.guess || this.result.guessOk) return { error: 'Inget att godkänna.' };
    const active = this.players.get(this.result.activeId);
    this.result.guessOk = true;
    this.result.approved = true;
    if (active && active.tokens < MAX_TOKENS) {
      active.tokens += 1;
      this.result.tokenGained = true;
    }
    this.changed();
    return { ok: true };
  }

  // Värden hoppar över en spelare som inte är vid mobilen.
  skipTurn() {
    if (this.phase === 'challenge') {
      this.reveal();
      return { ok: true };
    }
    if (this.phase !== 'turn') return { error: 'Ingen tur att hoppa över.' };
    this.saveRisk(this.activePlayer()); // redan vunna kort i omgången sparas
    this.turnIndex = (this.turnIndex + 1) % this.order.length;
    this.startTurn();
    return { ok: true };
  }

  next() {
    if (this.phase !== 'reveal') return { error: 'Inget att gå vidare till.' };
    if (this.result.gameOver) {
      this.phase = 'final';
      this.clearTimer();
      this.changed();
      return { ok: true };
    }
    this.saveRisk(this.activePlayer());
    this.turnIndex = (this.turnIndex + 1) % this.order.length;
    this.startTurn();
    return { ok: true };
  }

  playAgain() {
    if (this.phase !== 'final') return { error: 'Spelet pågår fortfarande.' };
    this.resetForNewGame();
    this.changed();
    return { ok: true };
  }

  // ---------- Vyer ----------

  orderedPlayers() {
    const list = [...this.players.values()];
    if (!this.order.length) return list.sort((a, b) => a.joinedAt - b.joinedAt);
    const pos = (p) => {
      const i = this.order.indexOf(p.id);
      return i < 0 ? Infinity : i;
    };
    return list.sort((a, b) => pos(a) - pos(b));
  }

  publicPlayer(p) {
    return {
      id: p.id,
      name: p.name,
      connected: p.connected,
      tokens: p.tokens,
      cards: p.timeline.length,
      saved: p.timeline.filter((c) => !c.risk).length,
      timeline: p.timeline.map(({ song, artist, year, risk }) => ({ song, artist, year, risk: !!risk })),
    };
  }

  standings() {
    const list = [...this.players.values()]
      .map((p) => ({ id: p.id, name: p.name, cards: p.timeline.length, tokens: p.tokens, joinedAt: p.joinedAt }))
      .sort((a, b) => (b.id === this.winnerId) - (a.id === this.winnerId) || b.cards - a.cards || b.tokens - a.tokens || a.joinedAt - b.joinedAt);
    let rank = 0;
    list.forEach((p, i) => {
      const prev = list[i - 1];
      if (i === 0 || p.id === this.winnerId || prev.id === this.winnerId || p.cards !== prev.cards || p.tokens !== prev.tokens) rank = i + 1;
      p.rank = rank;
      delete p.joinedAt;
    });
    return list;
  }

  baseView() {
    const view = {
      game: 'latlinje',
      code: this.code,
      mode: this.mode,
      phase: this.phase,
      settings: { ...this.settings },
      sources: SONG_SOURCES.map((s) => ({ ...s, count: (this.bank[s.key] || []).length })),
      targetOptions: TARGET_OPTIONS,
      rules: { startTokens: START_TOKENS, maxTokens: MAX_TOKENS, skipCost: SKIP_COST, challengeCost: CHALLENGE_COST, buyCost: BUY_COST, listenSeconds: LISTEN_SECONDS },
      players: this.orderedPlayers().map((p) => this.publicPlayer(p)),
      turnNo: this.turnNo,
      winnerId: this.winnerId,
      lastBuy: this.lastBuy ? { playerId: this.lastBuy.playerId, card: { ...this.lastBuy.card, id: undefined, spotifyId: undefined } } : null,
    };
    if (this.current && ['turn', 'challenge', 'reveal'].includes(this.phase)) {
      view.turn = {
        activeId: this.current.activeId,
        songNo: this.current.songNo,
        placement: this.current.placement,
        challenges: this.current.challenges.map(({ playerId, gap }) => ({ playerId, gap })),
        passed: [...this.current.passed],
        waitingFor: this.phase === 'challenge' ? this.challengers().map((p) => p.id) : [],
        freeGaps: this.phase === 'challenge' ? this.freeGaps() : [],
        msLeft: this.phase === 'challenge' ? Math.max(0, this.current.endsAt - this.now()) : 0,
        challengeMs: this.timing.challengeMs,
        hasGuess: !!this.current.guess,
        streak: this.current.streak,
      };
    }
    if (this.phase === 'reveal') {
      const r = this.result;
      view.result = {
        card: { song: r.card.song, artist: r.card.artist, year: r.card.year },
        activeId: r.activeId,
        placement: r.placement,
        activeCorrect: r.activeCorrect,
        challenges: r.challenges,
        takenBy: r.takenBy,
        guess: r.guess,
        guessOk: r.guessOk,
        tokenGained: r.tokenGained,
        approved: r.approved,
        gameOver: r.gameOver,
        line: r.line,
        lost: r.lost,
        streak: r.streak,
        canContinue: r.canContinue,
        msLeft: Math.max(0, this.revealEndsAt - this.now()),
      };
    }
    if (this.phase === 'final') view.standings = this.standings();
    return view;
  }

  hostView() {
    const view = this.baseView();
    // Bara värdskärmen får veta vilken låt som ska spelas. Den visas inte förrän facit.
    if (view.turn && this.current.card) {
      const { song, artist, spotifyId } = this.current.card;
      view.track = { song, artist, spotifyId };
    }
    return view;
  }

  playerView(playerId) {
    const view = this.baseView();
    const p = this.players.get(playerId);
    view.me = p ? { id: p.id, name: p.name, tokens: p.tokens } : null;
    return view;
  }
}

module.exports = {
  artistMatches,
  TimelineGame,
  DEFAULT_TIMING,
  SONG_SOURCES,
  START_TOKENS,
  MAX_TOKENS,
  BUY_COST,
  LISTEN_SECONDS,
  fitsAt,
  insertSorted,
  guessMatches,
  similar,
  normalize,
};
