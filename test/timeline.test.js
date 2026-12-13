const test = require('node:test');
const assert = require('node:assert/strict');
const { TimelineGame, fitsAt, guessMatches, similar, START_TOKENS, LISTEN_SECONDS } = require('../src/timeline');

const song = (i, year) => ({ id: `s${i}`, difficulty: 'latt', song: `Låt ${i}`, artist: `Artist ${i}`, year, spotifyId: null });

function makeBank(n = 60) {
  const list = Array.from({ length: n }, (_, i) => song(i, 1960 + i));
  return { musik: list, 'musik-pop': [], 'musik-hardrock': [], 'musik-70': [], 'musik-80': [], 'musik-90': [], 'musik-00': [], 'musik-nya': [], 'musik-gamla': [] };
}

const games = [];
test.after(() => games.forEach((g) => g.destroy()));

function setup(names = ['Peter', 'Lisa', 'Olle'], opts = {}) {
  const game = new TimelineGame({ code: 'ABCD', bank: makeBank(), random: () => 0, timing: { challengeMs: 60000, revealMs: 60000 }, ...opts });
  games.push(game);
  const ids = names.map((n) => game.join(n).player.id);
  return { game, ids };
}

// Sätt en känd tidslinje och en känd låt för att testa reglerna.
function rig(game, activeId, timelineYears, cardYear) {
  game.players.get(activeId).timeline = timelineYears.map((y, i) => ({ id: `t${i}`, song: `T${y}`, artist: 'X', year: y }));
  game.current.card = { id: 'c', song: 'Dancing Queen', artist: 'ABBA', year: cardYear, spotifyId: null };
}

test('fitsAt: rätt plats, lika år räknas på båda sidor', () => {
  const line = [{ year: 1970 }, { year: 1985 }, { year: 2000 }];
  assert.ok(fitsAt(line, 1960, 0));
  assert.ok(!fitsAt(line, 1960, 1));
  assert.ok(fitsAt(line, 1990, 2));
  assert.ok(fitsAt(line, 2010, 3));
  assert.ok(fitsAt(line, 1985, 1));
  assert.ok(fitsAt(line, 1985, 2));
  assert.ok(!fitsAt(line, 1985, 3));
});

test('gissning av artist och titel tål stavfel, accenter och feat.', () => {
  const card = { song: "Don't Stop Me Now (2011 Remaster)", artist: 'Queen' };
  assert.ok(guessMatches({ artist: 'queen', song: 'dont stop me now' }, card));
  assert.ok(guessMatches({ artist: 'Quen', song: 'Dont stop me nwo' }, card));
  assert.ok(!guessMatches({ artist: 'Queen', song: '' }, card));
  assert.ok(!guessMatches({ artist: 'ABBA', song: "Don't Stop Me Now" }, card));
  assert.ok(guessMatches({ artist: 'Avicii', song: 'Wake me up' }, { song: 'Wake Me Up', artist: 'Avicii feat. Aloe Blacc' }));
  assert.ok(guessMatches({ artist: 'Hakan Hellstrom', song: 'Kom igen Lena' }, { song: 'Kom igen Lena!', artist: 'Håkan Hellström' }));
  assert.ok(similar('Beatles', 'The Beatles'));
  assert.ok(!similar('Abba', 'Aqua'));
});

test('start: alla får ett startkort och två poletter, och någon har turen', () => {
  const { game, ids } = setup();
  assert.ok(game.start().ok);
  assert.equal(game.phase, 'turn');
  for (const id of ids) {
    assert.equal(game.players.get(id).timeline.length, 1);
    assert.equal(game.players.get(id).tokens, START_TOKENS);
  }
  assert.equal(game.current.activeId, ids[0]);
  // Värdskärmen får låten, mobilerna inte.
  assert.ok(game.hostView().track.song);
  assert.equal(game.playerView(ids[1]).track, undefined);
  assert.equal(JSON.stringify(game.playerView(ids[0])).includes(game.current.card.song), false);
});

test('rätt placering ger kortet, fel placering med lyckad utmaning ger utmanaren kortet', () => {
  const { game, ids } = setup();
  game.start();
  const [peter, lisa, olle] = ids;
  rig(game, peter, [1970, 1990], 1980);
  assert.ok(game.place(peter, { gap: 1, guess: { artist: 'Abba', song: 'Dancing queen' } }).ok);
  assert.equal(game.phase, 'challenge');
  assert.ok(game.pass(lisa).ok);
  assert.ok(game.pass(olle).ok);
  assert.equal(game.phase, 'reveal');
  assert.ok(game.result.activeCorrect);
  assert.deepEqual(game.players.get(peter).timeline.map((c) => c.year), [1970, 1980, 1990]);
  assert.equal(game.players.get(peter).tokens, START_TOKENS + 1); // rätt artist och titel

  // Nästa tur: Lisa placerar fel, Olle utmanar rätt, Peter utmanar fel.
  game.next();
  assert.equal(game.current.activeId, lisa);
  rig(game, lisa, [1975], 1965);
  game.place(lisa, { gap: 1 });
  assert.equal(game.challenge(olle, 1).error, 'Den platsen är redan tagen.');
  assert.ok(game.challenge(peter, 1).error);
  assert.ok(game.challenge(olle, 0).ok);
  assert.equal(game.phase, 'challenge');
  assert.equal(game.challenge(peter, 0).error, 'Den platsen är redan tagen.');
  assert.ok(game.pass(peter).ok);
  assert.equal(game.phase, 'reveal');
  assert.equal(game.result.takenBy, olle);
  assert.equal(game.players.get(olle).timeline.length, 2);
  assert.equal(game.players.get(olle).tokens, START_TOKENS - 1);
  assert.equal(game.players.get(lisa).timeline.length, 1);
});

test('fel placering utan utmaning: kortet åker ut', () => {
  const { game, ids } = setup(['Peter']);
  game.start();
  rig(game, ids[0], [2000], 1950);
  game.place(ids[0], { gap: 1 });
  assert.equal(game.phase, 'reveal'); // ingen kan utmana, facit direkt
  assert.equal(game.result.takenBy, null);
  assert.equal(game.players.get(ids[0]).timeline.length, 1);
});

test('poletter: byta låt kostar 1, köpa kort kostar 3, max 5', () => {
  const { game, ids } = setup(['Peter', 'Lisa']);
  game.start();
  const peter = game.players.get(ids[0]);
  const song1 = game.current.card.song;
  assert.ok(game.skipSong(ids[0]).ok);
  assert.notEqual(game.current.card.song, song1);
  assert.equal(peter.tokens, START_TOKENS - 1);
  assert.match(game.buy(ids[0]).error, /3 poletter/);
  peter.tokens = 3;
  assert.ok(game.buy(ids[0]).ok);
  assert.equal(peter.tokens, 0);
  assert.equal(peter.timeline.length, 2);
  assert.equal(game.phase, 'turn'); // turen fortsätter efter köpet
  assert.ok(game.skipSong(ids[0]).error);

  peter.tokens = 5;
  rig(game, ids[0], [1970], 1980);
  game.current.card.song = 'Dancing Queen';
  game.place(ids[0], { gap: 1, guess: { artist: 'ABBA', song: 'Dancing Queen' } });
  game.pass(ids[1]);
  assert.ok(game.result.guessOk);
  assert.equal(peter.tokens, 5);
});

test('värden kan godkänna en gissning som datorn inte förstod', () => {
  const { game, ids } = setup(['Peter']);
  game.start();
  rig(game, ids[0], [1970], 1980);
  game.place(ids[0], { gap: 1, guess: { artist: 'Abba', song: 'Dansdrottningen' } });
  assert.ok(!game.result.guessOk);
  assert.ok(game.approveGuess().ok);
  assert.equal(game.players.get(ids[0]).tokens, START_TOKENS + 1);
  assert.ok(game.approveGuess().error);
});

test('först till målet vinner, även via utmaning', () => {
  const { game, ids } = setup(['Peter', 'Lisa']);
  game.setSettings({ target: 5 });
  game.start();
  const [peter, lisa] = ids;
  game.players.get(lisa).timeline = [1960, 1961, 1962, 1963].map((y) => ({ song: `L${y}`, artist: 'L', year: y }));
  rig(game, peter, [1970], 2000);
  game.place(peter, { gap: 0 });
  game.challenge(lisa, 1);
  assert.equal(game.phase, 'reveal');
  assert.ok(game.result.gameOver);
  assert.equal(game.winnerId, lisa);
  game.next();
  assert.equal(game.phase, 'final');
  assert.equal(game.standings()[0].id, lisa);
  assert.ok(game.playAgain().ok);
  assert.equal(game.phase, 'lobby');
});

test('turen går vidare när den aktiva spelaren lämnar, och nya spelare får startkort', () => {
  const { game, ids } = setup();
  game.start();
  game.removePlayer(ids[0]);
  assert.equal(game.phase, 'turn');
  assert.equal(game.current.activeId, ids[1]);
  const late = game.join('Sen').player;
  assert.equal(late.timeline.length, 1);
  assert.equal(late.tokens, START_TOKENS);
  assert.equal(game.order.at(-1), late.id);
});

test('frånkopplade och spelare utan poletter väntar man inte på', () => {
  const { game, ids } = setup();
  game.start();
  game.players.get(ids[1]).tokens = 0;
  game.place(ids[0], { gap: 0 });
  assert.equal(game.phase, 'challenge');
  game.setConnected(ids[2], false);
  assert.equal(game.phase, 'reveal');
});

test('låtar dyker inte upp två gånger och inställningar valideras', () => {
  const { game } = setup(['Peter']);
  assert.ok(game.setSettings({ sources: [] }).error);
  assert.ok(game.setSettings({ target: 7 }).error);
  game.start();
  const seen = new Set();
  for (let i = 0; i < 40; i += 1) {
    const c = game.draw();
    assert.ok(!seen.has(c.song), 'samma låt två gånger');
    seen.add(c.song);
  }
});

test('våga eller vinn: rätt ger val att fortsätta, fel tar bort omgångens kort men inte sparade', () => {
  const { game, ids } = setup(['Peter', 'Lisa']);
  game.start();
  const [peter, lisa] = ids;
  assert.equal(game.current.activeId, peter);
  const p = game.players.get(peter);
  rig(game, peter, [1970, 1990], 1980);
  game.place(peter, { gap: 1 });
  game.pass(lisa);
  assert.ok(game.result.activeCorrect);
  assert.ok(game.result.canContinue);
  assert.equal(game.result.streak, 1);
  assert.equal(game.playerView(lisa).players.find((x) => x.id === peter).saved, 2);
  assert.ok(game.continueTurn(lisa).error); // bara den aktiva får välja
  assert.ok(game.continueTurn(peter).ok);
  assert.equal(game.phase, 'turn');
  assert.equal(game.current.activeId, peter);
  assert.equal(game.current.songNo, 2);

  // Andra låten rätt också, fortsätt igen.
  game.current.card = { id: 'c2', song: 'X', artist: 'Y', year: 2000, spotifyId: null };
  game.place(peter, { gap: 3 });
  game.pass(lisa);
  assert.equal(game.result.streak, 2);
  assert.deepEqual(p.timeline.map((c) => [c.year, !!c.risk]), [[1970, false], [1980, true], [1990, false], [2000, true]]);
  game.continueTurn(peter);

  // Tredje fel: båda osparade korten ryker, de sparade blir kvar.
  game.current.card = { id: 'c3', song: 'Z', artist: 'Y', year: 1960, spotifyId: null };
  game.place(peter, { gap: 4 });
  game.pass(lisa);
  assert.ok(!game.result.activeCorrect);
  assert.ok(!game.result.canContinue);
  assert.equal(game.result.lost.length, 2);
  assert.equal(game.result.line.length, 4); // facit visas mot tidslinjen som den såg ut
  assert.deepEqual(p.timeline.map((c) => c.year), [1970, 1990]);
  game.next();
  assert.equal(game.current.activeId, lisa);
});

test('våga eller vinn: stanna sparar korten, och värden kan välja åt spelaren', () => {
  const { game, ids } = setup(['Peter', 'Lisa']);
  game.start();
  const [peter, lisa] = ids;
  rig(game, peter, [1970], 1980);
  game.place(peter, { gap: 1 });
  game.pass(lisa);
  assert.ok(game.stopTurn(peter).ok);
  assert.equal(game.current.activeId, lisa);
  assert.ok(game.players.get(peter).timeline.every((c) => !c.risk));
  assert.ok(game.stopTurn(lisa).error); // inget att spara innan placering

  // Värden (tv:n) väljer fortsätt, och "Nästa" sparar.
  rig(game, lisa, [1970], 1980);
  game.place(lisa, { gap: 1 });
  game.pass(peter);
  assert.ok(game.continueTurn(null).ok);
  assert.equal(game.current.activeId, lisa);
  game.current.card = { id: 'c2', song: 'X', artist: 'Y', year: 1990, spotifyId: null };
  game.place(lisa, { gap: 2 });
  game.pass(peter);
  assert.ok(game.next().ok);
  assert.deepEqual(game.players.get(lisa).timeline.map((c) => [c.year, !!c.risk]), [[1970, false], [1980, false], [1990, false]]);
});

test('våga eller vinn: ingen väljer -> korten sparas automatiskt, och målet nås mitt i en omgång', async () => {
  const { game, ids } = setup(['Peter'], { timing: { challengeMs: 60000, revealMs: 60000, decideMs: 10 } });
  game.start();
  rig(game, ids[0], [1970], 1980);
  game.place(ids[0], { gap: 1 });
  assert.ok(game.result.canContinue);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(game.phase, 'turn');
  assert.equal(game.turnNo, 2);
  assert.ok(game.players.get(ids[0]).timeline.every((c) => !c.risk));

  game.settings.target = 3;
  rig(game, ids[0], [1970, 1990], 2000);
  game.place(ids[0], { gap: 2 });
  assert.ok(game.result.gameOver);
  assert.ok(!game.result.canContinue);
  assert.equal(game.winnerId, ids[0]);
  assert.equal(game.hostView().rules.listenSeconds, LISTEN_SECONDS);
});

test('Låtlinjen via websockets: värd skapar spel, mobiler placerar och utmanar', async () => {
  const { io: connect } = require('socket.io-client');
  const { createServer } = require('../server');
  const emit = (s, e, p) => new Promise((r) => s.emit(e, p, r));
  const nextState = (s, pred) => new Promise((resolve) => {
    const h = (st) => { if (pred(st)) { s.off('state', h); resolve(st); } };
    s.on('state', h);
  });
  const { server, io } = createServer({ timelineTiming: { challengeMs: 5000, revealMs: 5000 } });
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const host = connect(url);
  const a = connect(url);
  const b = connect(url);
  try {
    const created = await emit(host, 'host:create', { mode: 'latlinje' });
    const ja = await emit(a, 'player:join', { code: created.code, name: 'Anna' });
    assert.equal(ja.game, 'latlinje');
    const jb = await emit(b, 'player:join', { code: created.code, name: 'Bo' });
    assert.ok((await emit(host, 'host:startVoting')).error); // finns inte i Låtlinjen
    assert.ok((await emit(host, 'host:settings', { target: 5 })).ok);

    const turnHost = nextState(host, (s) => s.phase === 'turn');
    assert.ok((await emit(host, 'host:start')).ok);
    const t = await turnHost;
    assert.ok(t.track && t.track.song);
    const activeSock = t.turn.activeId === ja.playerId ? a : b;
    const otherSock = activeSock === a ? b : a;

    const challengeState = nextState(otherSock, (s) => s.phase === 'challenge');
    assert.ok((await emit(activeSock, 'player:place', { gap: 0, guess: { artist: 'x', song: 'y' } })).ok);
    const c = await challengeState;
    assert.deepEqual(c.turn.freeGaps, [1]);
    assert.equal(c.track, undefined);

    const revealHost = nextState(host, (s) => s.phase === 'reveal');
    assert.ok((await emit(otherSock, 'player:challenge', { gap: 1 })).ok);
    const r = await revealHost;
    assert.equal(r.result.card.song, t.track.song);
    assert.equal(r.result.challenges.length, 1);
    assert.equal(r.players.reduce((n, p) => n + p.cards, 0), 3);

    const res = await fetch(`${url}/latlinjen`);
    assert.equal(res.status, 200);
    assert.equal((await fetch(`${url}/latlinjen/spela`)).status, 200);
  } finally {
    host.close();
    a.close();
    b.close();
    io.close();
    server.close();
  }
});
