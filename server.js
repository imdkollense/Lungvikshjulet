const path = require('path');
const http = require('http');
const express = require('express');
const QRCode = require('qrcode');
const { Server } = require('socket.io');
const { loadQuestions } = require('./src/questions');
const { logoSvg } = require('./src/logos');
const { createPortraits } = require('./src/portraits');
const { Game } = require('./src/game');
const { TimelineGame } = require('./src/timeline');
const { ThemeGame, loadThemes } = require('./src/tema');
const { KaraokeGame } = require('./src/karaoke');
const { createYouTube } = require('./src/youtube');
const { createCatalog } = require('./src/catalog');
const { CATEGORIES, DIFFICULTIES, MODES, ALL_CATEGORIES } = require('./src/categories');

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'; // utan I och O som lätt förväxlas
const GAME_MAX_IDLE_MS = 4 * 60 * 60 * 1000;

function createServer({ bank = loadQuestions(), themes = loadThemes(), timing, timelineTiming, themeTiming, portraits = createPortraits({ log: console.warn }), youtube = createYouTube(), catalog = null, karaokeTiming } = {}) {
  if (!catalog) catalog = createCatalog({ youtube });
  const personById = new Map();
  for (const list of Object.values(bank)) for (const q of list) if (q.person) personById.set(q.id, q.person);
  const usable = (q) => !q.person || portraits.usable(q.person);
  const app = express();
  app.set('trust proxy', true);
  const server = http.createServer(app);
  const io = new Server(server);
  const games = new Map();

  const publicDir = path.join(__dirname, 'public');
  app.use(express.static(publicDir, { extensions: ['html'] }));
  app.get('/vard', (req, res) => res.sendFile(path.join(publicDir, 'host.html')));
  app.get('/spela', (req, res) => res.sendFile(path.join(publicDir, 'play.html')));
  app.get('/latlinjen', (req, res) => res.sendFile(path.join(publicDir, 'latlinjen.html')));
  app.get('/latlinjen/spela', (req, res) => res.sendFile(path.join(publicDir, 'latlinjen-spela.html')));
  app.get('/rodatraden', (req, res) => res.sendFile(path.join(publicDir, 'rodatraden.html')));
  app.get('/rodatraden/spela', (req, res) => res.sendFile(path.join(publicDir, 'rodatraden-spela.html')));
  app.get('/karaoke', (req, res) => res.sendFile(path.join(publicDir, 'karaoke.html')));
  app.get('/karaoke/spela', (req, res) => res.sendFile(path.join(publicDir, 'karaoke-spela.html')));
  app.get('/api/karaoke/sok', async (req, res) => res.json(await youtube.search(req.query.q)));
  app.get('/api/karaoke/video', async (req, res) => res.json(await youtube.video(req.query.v)));
  app.get('/api/karaoke/katalog', (req, res) => res.set('Cache-Control', 'public, max-age=300').json(catalog.list()));
  // STUN-servrar för röstens direktuppkoppling, och en TURN-server om en sådan är inställd.
  app.get('/api/karaoke/ice', (req, res) => {
    const iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }];
    if (process.env.TURN_URL) {
      iceServers.push({ urls: process.env.TURN_URL.split(',').map((u) => u.trim()).filter(Boolean), username: process.env.TURN_USERNAME || '', credential: process.env.TURN_CREDENTIAL || '' });
    }
    res.json({ iceServers });
  });
  app.get('/api/karaoke/meta', (req, res) => res.json({ canSearch: youtube.canSearch }));
  app.get('/logo/:slug.svg', (req, res) => {
    const svg = logoSvg(req.params.slug);
    if (!svg) return res.status(404).end();
    res.set('Cache-Control', 'public, max-age=86400').type('image/svg+xml').send(svg);
  });
  app.get('/person/:id.jpg', async (req, res) => {
    const title = personById.get(req.params.id);
    const img = title && (await portraits.get(title));
    if (!img) return res.status(404).end();
    res.set('Cache-Control', 'public, max-age=86400').type(img.type).send(img.body);
  });
  app.get('/api/bilder', (req, res) => res.json(portraits.status()));
  app.get('/healthz', (req, res) => res.json({ ok: true, games: games.size }));
  app.get('/api/meta', (req, res) => {
    const counts = Object.fromEntries(Object.entries(bank).map(([k, list]) => [k, list.length]));
    res.json({
      categories: CATEGORIES,
      allCategories: ALL_CATEGORIES,
      modes: MODES,
      difficulties: DIFFICULTIES,
      questionCounts: counts,
      spotifyClientId: process.env.SPOTIFY_CLIENT_ID || null,
    });
  });
  app.get('/qr/:code.svg', async (req, res) => {
    const code = String(req.params.code).toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
    const url = `${req.protocol}://${req.get('host')}/spela?kod=${code}`;
    const svg = await QRCode.toString(url, { type: 'svg', margin: 1, color: { dark: '#111111', light: '#ffffff' } });
    res.type('image/svg+xml').send(svg);
  });

  function newCode() {
    for (;;) {
      let code = '';
      for (let i = 0; i < 4; i += 1) code += CODE_LETTERS[Math.floor(Math.random() * CODE_LETTERS.length)];
      if (!games.has(code)) return code;
    }
  }

  function broadcast(game) {
    io.to(`host:${game.code}`).emit('state', game.hostView());
    for (const p of game.players.values()) {
      io.to(`player:${p.id}`).emit('state', game.playerView(p.id));
    }
  }

  function createGame(mode) {
    const code = newCode();
    let game;
    if (mode === 'latlinje') game = new TimelineGame({ code, bank, timing: timelineTiming, onChange: broadcast });
    else if (mode === 'karaoke') game = new KaraokeGame({ code, timing: karaokeTiming, onChange: broadcast });
    else if (mode === 'tema') game = new ThemeGame({ code, themes, timing: themeTiming, onChange: broadcast });
    else game = new Game({ code, bank, timing, usable, onChange: broadcast });
    games.set(code, game);
    return game;
  }

  function findGame(code) {
    return games.get(String(code || '').toUpperCase().trim());
  }

  const reply = (ack, payload) => {
    if (typeof ack === 'function') ack(payload);
  };

  io.on('connection', (socket) => {
    // ----- Värdskärmen -----
    const leaveHostRooms = () => {
      for (const room of socket.rooms) if (room.startsWith('host:')) socket.leave(room);
    };

    socket.on('host:create', (opts, ack) => {
      if (typeof opts === 'function') [opts, ack] = [undefined, opts];
      leaveHostRooms();
      const mode = opts && opts.mode;
      const game = createGame(mode);
      if (mode && !['latlinje', 'tema', 'karaoke'].includes(mode)) game.setMode(mode);
      socket.data = { role: 'host', code: game.code };
      socket.join(`host:${game.code}`);
      reply(ack, { ok: true, code: game.code, hostToken: game.hostToken });
      socket.emit('state', game.hostView());
    });

    socket.on('host:resume', ({ code, hostToken } = {}, ack) => {
      const game = findGame(code);
      if (!game || game.hostToken !== hostToken) return reply(ack, { error: 'Spelet finns inte längre.' });
      leaveHostRooms();
      socket.data = { role: 'host', code: game.code };
      socket.join(`host:${game.code}`);
      reply(ack, { ok: true, code: game.code, hostToken: game.hostToken });
      socket.emit('state', game.hostView());
    });

    // Anropar bara metoder som spelet har, så att frågesporten och Låtlinjen kan dela händelser.
    const call = (g, method, ...args) => (typeof g[method] === 'function' ? g[method](...args) : { error: 'Fungerar inte i det här spelläget.' });
    const hostActions = {
      'host:startVoting': (g) => call(g, 'startVoting'),
      'host:endVoting': (g) => call(g, 'endVoting'),
      'host:spin': (g) => call(g, 'spinWheel'),
      'host:next': (g) => call(g, 'next'),
      'host:playAgain': (g) => call(g, 'playAgain'),
      'host:setMode': (g, { mode } = {}) => call(g, 'setMode', mode),
      // Låtlinjen
      'host:start': (g) => call(g, 'start'),
      'host:settings': (g, payload) => call(g, 'setSettings', payload || {}),
      'host:newSong': (g) => call(g, 'newSong'),
      'host:skipTurn': (g) => call(g, 'skipTurn'),
      'host:approveGuess': (g) => call(g, 'approveGuess'),
      'host:continueTurn': (g) => call(g, 'continueTurn', null),
      'host:stopTurn': (g) => call(g, 'stopTurn', null),
      // Röda tråden
      'host:pickTheme': (g, { themeId } = {}) => call(g, 'pickTheme', themeId),
      'host:newTheme': (g) => call(g, 'newTheme'),
      'host:finish': (g) => call(g, 'finish'),
      'host:judge': (g, { playerId, what } = {}) => call(g, 'judge', playerId, what),
      // Karaoke
      'host:addSong': (g, payload = {}) => call(g, 'addSong', null, payload),
      'host:removeSong': (g, payload) => call(g, 'removeSong', payload || {}),
      'host:moveSong': (g, payload) => call(g, 'moveSong', payload || {}),
      'host:startSong': (g, payload) => call(g, 'startSong', payload || {}),
      'host:forceStart': (g) => call(g, 'forceStart'),
      'host:playback': (g, payload) => call(g, 'playback', payload || {}),
      'host:endSong': (g) => call(g, 'endSong'),
      'host:cancelSong': (g, { reason } = {}) => call(g, 'cancelPerformance', reason),
      'host:backToQueue': (g) => call(g, 'backToQueue'),
      'host:micLive': (g, payload) => {
        call(g, 'hostLive', payload || {});
        return { ok: true };
      },
      'host:micFinal': (g, payload) => call(g, 'hostFinal', payload || {}),
      'host:videoError': (g, payload = {}) => {
        const res = call(g, 'videoError', payload);
        if (res.ok) youtube.markBlocked(res.videoId);
        return res;
      },
      'host:kick': (g, { playerId } = {}) => {
        const p = g.players.get(playerId);
        if (p) io.to(`player:${p.id}`).emit('kicked');
        g.removePlayer(playerId);
        return { ok: true };
      },
    };
    for (const [event, action] of Object.entries(hostActions)) {
      socket.on(event, (payload, ack) => {
        if (typeof payload === 'function') [payload, ack] = [undefined, payload];
        const game = socket.data && socket.data.role === 'host' && findGame(socket.data.code);
        if (!game) return reply(ack, { error: 'Ingen värdskärm kopplad.' });
        reply(ack, action(game, payload) || { ok: true });
      });
    }

    // ----- Spelarnas mobiler -----
    socket.on('player:join', ({ code, name, token } = {}, ack) => {
      const game = findGame(code);
      if (!game) return reply(ack, { error: 'Hittar inget spel med den koden.' });
      const result = game.join(name, token);
      if (result.error) return reply(ack, result);
      const { player } = result;
      for (const room of socket.rooms) if (room.startsWith('player:')) socket.leave(room);
      socket.data = { role: 'player', code: game.code, playerId: player.id };
      socket.join(`player:${player.id}`);
      reply(ack, { ok: true, code: game.code, token: player.token, playerId: player.id, name: player.name, game: game.kind || 'fragesport' });
      socket.emit('state', game.playerView(player.id));
    });

    const playerGame = () => {
      const d = socket.data;
      if (!d || d.role !== 'player') return null;
      const game = findGame(d.code);
      return game && game.players.has(d.playerId) ? game : null;
    };

    const playerActions = {
      'player:vote': (g, id, payload) => call(g, 'vote', id, payload),
      'player:answer': (g, id, payload = {}) => call(g, 'answer', id, g.kind === 'tema' ? payload : payload.index),
      // Låtlinjen
      'player:place': (g, id, payload) => call(g, 'place', id, payload || {}),
      'player:challenge': (g, id, { gap } = {}) => call(g, 'challenge', id, gap),
      'player:pass': (g, id) => call(g, 'pass', id),
      'player:skipSong': (g, id) => call(g, 'skipSong', id),
      'player:buy': (g, id) => call(g, 'buy', id),
      'player:continueTurn': (g, id) => call(g, 'continueTurn', id),
      'player:stopTurn': (g, id) => call(g, 'stopTurn', id),
      // Karaoke
      'player:addSong': (g, id, payload = {}) => call(g, 'addSong', id, { video: payload.video, title: payload.title }),
      'player:joinSong': (g, id, payload) => call(g, 'joinSong', id, payload || {}),
      'player:leaveSong': (g, id, payload) => call(g, 'leaveSong', id, payload || {}),
      'player:micReady': (g, id, payload) => call(g, 'micReady', id, payload || {}),
      'player:finalScore': (g, id, payload) => call(g, 'finalScore', id, payload || {}),
    };
    for (const [event, action] of Object.entries(playerActions)) {
      socket.on(event, (payload, ack) => {
        if (typeof payload === 'function') [payload, ack] = [undefined, payload];
        const game = playerGame();
        if (!game) return reply(ack, { error: 'Du är inte med i något spel.' });
        reply(ack, action(game, socket.data.playerId, payload || undefined));
      });
    }

    // Karaoke: löpande poäng och tonhöjd från sångarens mobil, flera gånger per sekund.
    // Skickas direkt till tv:n utan att hela spelläget skickas ut.
    socket.on('player:live', (payload) => {
      const game = playerGame();
      if (!game || game.kind !== 'karaoke') return;
      const live = game.live(socket.data.playerId, payload || {});
      if (live) io.to(`host:${game.code}`).emit('karaoke:live', live);
    });
    // Karaoke: WebRTC-signalering så att sångarens röst kan spelas i tv:ns högtalare.
    // Servern skickar bara vidare erbjudanden och nätverksadresser, ljudet går direkt mellan mobil och tv.
    const rtcOk = (data) => data && typeof data === 'object' && JSON.stringify(data).length < 20000;
    socket.on('player:rtc', (data) => {
      const game = playerGame();
      if (!game || game.kind !== 'karaoke' || !rtcOk(data)) return;
      io.to(`host:${game.code}`).emit('karaoke:rtc', { from: socket.data.playerId, data });
    });
    socket.on('host:rtc', ({ to, data } = {}) => {
      const game = socket.data && socket.data.role === 'host' && findGame(socket.data.code);
      if (!game || game.kind !== 'karaoke' || !game.players.has(to) || !rtcOk(data)) return;
      io.to(`player:${to}`).emit('karaoke:rtc', { data });
    });

    // Reservvägen för rösten: små ljudpaket (16 kHz, 16 bitar) från sångarens mobil till tv:n.
    // volatile: hellre tappa ett paket än att ljudet hamnar efter.
    socket.on('player:pcm', (buf) => {
      const game = playerGame();
      if (!game || game.kind !== 'karaoke' || !game.settings.voice) return;
      if (!game.performance || !game.performance.singers.has(socket.data.playerId)) return;
      if (!(buf instanceof Buffer || buf instanceof ArrayBuffer) || buf.byteLength > 16384 || buf.byteLength % 2) return;
      io.to(`host:${game.code}`).volatile.emit('karaoke:pcm', { from: socket.data.playerId, buf });
    });

    // Tv:n mäter svarstiden mot servern för att kunna uppskatta röstens fördröjning via servern.
    socket.on('karaoke:ping', (_, ack) => reply(ack, { ok: true }));

    // Publiken skickar applåder och hjärtan till tv:n.
    const lastCheer = new Map();
    socket.on('player:cheer', ({ emoji } = {}) => {
      const game = playerGame();
      if (!game || game.kind !== 'karaoke' || !game.performance || !game.cheers || !game.cheers.includes(emoji)) return;
      const t = Date.now();
      if (t - (lastCheer.get(socket.id) || 0) < 300) return;
      lastCheer.set(socket.id, t);
      io.to(`host:${game.code}`).emit('karaoke:cheer', { emoji, name: game.players.get(socket.data.playerId).name });
    });

    // Karaoke: välj en låt ur låtlistan. Videon letas upp först, därför asynkront.
    socket.on('host:addCatalog', async ({ songId, singers } = {}, ack) => {
      const game = socket.data && socket.data.role === 'host' && findGame(socket.data.code);
      if (!game || game.kind !== 'karaoke') return reply(ack, { error: 'Ingen karaoke kopplad.' });
      if (!Array.isArray(singers) || !singers.some((id) => game.players.has(id))) return reply(ack, { error: 'Välj vem som ska sjunga först.' });
      const v = await catalog.resolve(songId);
      if (v.error) return reply(ack, v);
      reply(ack, game.addSong(null, { video: v.videoId, title: v.title, singers }));
    });
    socket.on('player:addCatalog', async ({ songId } = {}, ack) => {
      const game = playerGame();
      if (!game || game.kind !== 'karaoke') return reply(ack, { error: 'Du är inte med i någon karaoke.' });
      const v = await catalog.resolve(songId);
      if (v.error) return reply(ack, v);
      reply(ack, game.addSong(socket.data.playerId, { video: v.videoId, title: v.title }));
    });

    socket.on('player:leave', (_, ack) => {
      const game = playerGame();
      if (game) game.removePlayer(socket.data.playerId);
      socket.data = {};
      reply(ack, { ok: true });
    });

    socket.on('disconnect', async () => {
      const d = socket.data;
      if (!d || d.role !== 'player') return;
      const game = findGame(d.code);
      if (!game) return;
      // Spelaren kan ha flera flikar öppna. Markera bara som frånkopplad om ingen finns kvar.
      const left = await io.in(`player:${d.playerId}`).fetchSockets();
      if (left.length === 0) game.setConnected(d.playerId, false);
    });
  });

  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [code, game] of games) {
      if (now - game.lastActivity > GAME_MAX_IDLE_MS) {
        game.destroy();
        games.delete(code);
      }
    }
  }, 10 * 60 * 1000);
  cleanup.unref();

  const prefetchPortraits = () => portraits.prefetch([...personById.values()]);
  return { app, server, io, games, prefetchPortraits };
}

if (require.main === module) {
  // Valfria miljövariabler för att testa snabbare, t.ex. ROUNDS=3 QUESTION_SECONDS=8
  const timing = {};
  if (process.env.ROUNDS) timing.totalRounds = Number(process.env.ROUNDS);
  if (process.env.QUESTION_SECONDS) timing.questionMs = Number(process.env.QUESTION_SECONDS) * 1000;
  if (process.env.REVEAL_SECONDS) timing.revealMs = Number(process.env.REVEAL_SECONDS) * 1000;
  const { server, prefetchPortraits } = createServer({ timing });
  const port = Number(process.env.PORT) || 3000;
  server.listen(port, () => {
    console.log(`Lungvikshjulet kör på http://localhost:${port}`);
    prefetchPortraits().then(() => console.log('Porträttbilder hämtade'));
  });
}

module.exports = { createServer };
