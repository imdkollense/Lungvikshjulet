const test = require('node:test');
const assert = require('node:assert/strict');
const { ThemeGame, loadThemes, validateThemes, themeMatches, SONGS_PER_THEME } = require('../src/tema');

const songs = (prefix) =>
  Array.from({ length: SONGS_PER_THEME }, (_, i) => ({ song: `${prefix} låt ${i}`, artist: `Artist ${i}`, answer: i === 0 ? 'tiger' : `svar${i}`, accept: i === 0 ? ['tigrar'] : [], clue: 'titel' }));
const THEMES = [
  { id: 'djur', name: 'Djur', emoji: '🐾', songs: songs('Djur') },
  { id: 'farger', name: 'Färger', emoji: '🎨', songs: songs('Färg') },
];

const games = [];
test.after(() => games.forEach((g) => g.destroy()));

function setup(names = ['Anna', 'Bo'], opts = {}) {
  const game = new ThemeGame({ code: 'ABCD', themes: THEMES, random: () => 0, timing: { introMs: 60000, answerMs: 60000, revealMs: 60000 }, ...opts });
  games.push(game);
  const ids = names.map((n) => game.join(n).player.id);
  return { game, ids };
}

// Spelar fram till första låten i temat "djur". random() = 0 gör att låtordningen blir 1,2,…,9,0.
function toFirstSong(game) {
  assert.ok(game.start().ok);
  assert.ok(game.pickTheme('djur').ok);
  assert.equal(game.phase, 'intro');
  assert.ok(game.next().ok);
  assert.equal(game.phase, 'listen');
}

function rigSong(game, song) {
  game.order[game.songNo - 1] = 0;
  game.theme = { ...game.theme, songs: game.theme.songs.map((s, i) => (i === 0 ? { ...s, ...song } : s)) };
}

test('alla 50 teman i questions/teman.json är giltiga och har tio låtar', () => {
  const themes = loadThemes();
  assert.equal(themes.length, 50);
  for (const t of themes) assert.equal(t.songs.length, SONGS_PER_THEME);
});

test('validateThemes hittar fel', () => {
  assert.ok(validateThemes([{ id: 'x', name: 'X', songs: [] }]).length);
  const bad = { id: 'x', name: 'X', songs: songs('X').map((s, i) => (i === 3 ? { ...s, clue: 'nej' } : s)) };
  assert.ok(validateThemes([bad]).some((e) => e.includes('clue')));
});

test('rättning av kopplingen är förlåtande', () => {
  assert.ok(themeMatches('tiger', ['tiger']));
  assert.ok(themeMatches('Tigern', ['tiger']));
  assert.ok(themeMatches('en tiger!', ['tiger']));
  assert.ok(themeMatches('tigrar', ['tiger', 'tigrar']));
  assert.ok(themeMatches('hästar', ['häst']));
  assert.ok(themeMatches('rod', ['röd']));
  assert.ok(themeMatches('Musse pigg', ['Musse Pigg']));
  assert.ok(themeMatches('krokodill', ['krokodil']));
  assert.ok(!themeMatches('katt', ['tiger']));
  assert.ok(!themeMatches('vind', ['vin']));
  assert.ok(!themeMatches('', ['tiger']));
});

test('ett tema: tio låtar, poäng för rätt koppling, sedan ställning', () => {
  const { game, ids } = setup();
  toFirstSong(game);
  rigSong(game, { answer: 'tiger', accept: ['tigrar'] });
  // Värdskärmen får låten, mobilerna inte.
  assert.ok(game.hostView().track.song);
  assert.equal(game.playerView(ids[0]).track, undefined);
  assert.ok(game.answer(ids[0], { text: 'Tiger' }).ok);
  assert.ok(game.answer(ids[0], { text: 'igen' }).error);
  assert.equal(game.playerView(ids[0]).myAnswer.text, 'Tiger');
  assert.ok(game.answer(ids[1], { text: 'lejon' }).ok);
  // Alla har svarat: facit direkt.
  assert.equal(game.phase, 'reveal');
  assert.equal(game.players.get(ids[0]).score, 1);
  assert.equal(game.players.get(ids[1]).score, 0);
  const view = game.playerView(ids[1]);
  assert.equal(view.result.answer, 'tiger');
  assert.equal(view.result.answers.length, 2);

  for (let i = 2; i <= SONGS_PER_THEME; i += 1) {
    assert.ok(game.next().ok);
    assert.equal(game.songNo, i);
    game.next(); // ingen svarar: facit
  }
  assert.equal(game.phase, 'reveal');
  assert.ok(game.result.last);
  assert.ok(game.next().ok);
  assert.equal(game.phase, 'roundEnd');
  assert.equal(game.standings()[0].name, 'Anna');

  assert.ok(game.newTheme().ok);
  assert.equal(game.phase, 'pick');
  assert.ok(game.hostView().themes.find((t) => t.id === 'djur').used);
  assert.ok(game.finish().ok);
  assert.equal(game.phase, 'final');
  assert.deepEqual(game.winnerIds, [ids[0]]);
});

test('värden kan godkänna och underkänna ett svar', () => {
  const { game, ids } = setup();
  toFirstSong(game);
  rigSong(game, { answer: 'tiger', accept: [] });
  game.answer(ids[0], { text: 'tygrr' });
  game.answer(ids[1], { text: 'tiger' });
  assert.equal(game.players.get(ids[0]).score, 0);
  assert.ok(game.judge(ids[0]).ok);
  assert.equal(game.players.get(ids[0]).score, 1);
  assert.ok(game.judge(ids[1]).ok);
  assert.equal(game.players.get(ids[1]).score, 0);
  assert.ok(game.hostView().result.answers.every((a) => a.overridden));
  assert.ok(game.judge(ids[0], 'song').error); // svår regel är av
});

test('svår regel: poäng för titel och artist', () => {
  const { game, ids } = setup();
  game.setSettings({ hardRule: true });
  toFirstSong(game);
  rigSong(game, { song: 'Eye of the Tiger', artist: 'Survivor', answer: 'tiger', accept: [] });
  game.answer(ids[0], { text: 'tiger', song: 'eye of the tigr', artist: 'Survivor' });
  game.answer(ids[1], { text: '', song: 'Eye of the tiger', artist: 'Queen' });
  assert.equal(game.players.get(ids[0]).score, 3);
  assert.equal(game.players.get(ids[1]).score, 1);
  assert.ok(game.judge(ids[1], 'artist').ok);
  assert.equal(game.players.get(ids[1]).score, 2);
});

test('svaret skickas inte om fältet är tomt, och tiden kan ta slut', () => {
  const { game, ids } = setup();
  toFirstSong(game);
  assert.ok(game.answer(ids[0], { text: '   ' }).error);
  assert.ok(game.answer(ids[0], { text: 'x' }).ok);
  assert.equal(game.phase, 'listen');
  game.setConnected(ids[1], false); // den som är kvar har svarat
  assert.equal(game.phase, 'reveal');
});

test('slumpat tema tar ett som inte spelats', () => {
  const { game } = setup();
  game.start();
  game.pickTheme('slump');
  assert.equal(game.theme.id, 'djur');
  for (let i = 0; i < SONGS_PER_THEME; i += 1) {
    game.next();
    game.next();
  }
  game.next();
  game.newTheme();
  game.pickTheme('slump');
  assert.equal(game.theme.id, 'farger');
});

test('Röda tråden via websockets: värd väljer tema, mobiler svarar', async () => {
  const { io: connect } = require('socket.io-client');
  const { createServer } = require('../server');
  const emit = (s, e, p) => new Promise((r) => s.emit(e, p, r));
  const nextState = (s, pred) => new Promise((resolve) => {
    const h = (st) => { if (pred(st)) { s.off('state', h); resolve(st); } };
    s.on('state', h);
  });
  const { server, io } = createServer({ themeTiming: { introMs: 50, answerMs: 5000, revealMs: 5000 } });
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const host = connect(url);
  const a = connect(url);
  try {
    const created = await emit(host, 'host:create', { mode: 'tema' });
    const ja = await emit(a, 'player:join', { code: created.code, name: 'Anna' });
    assert.equal(ja.game, 'tema');
    assert.ok((await emit(host, 'host:settings', { hardRule: true })).ok);
    assert.ok((await emit(host, 'host:start')).ok);
    const listenHost = nextState(host, (s) => s.phase === 'listen');
    assert.ok((await emit(host, 'host:pickTheme', { themeId: 'djur' })).ok);
    const l = await listenHost;
    assert.equal(l.theme.name, 'Djur');
    assert.ok(l.track.song);

    const revealA = nextState(a, (s) => s.phase === 'reveal');
    assert.ok((await emit(a, 'player:answer', { text: 'nåt', song: l.track.song, artist: l.track.artist })).ok);
    const r = await revealA;
    assert.equal(r.result.song, l.track.song);
    assert.equal(r.result.answers[0].songOk, true);
    assert.equal(r.result.answers[0].artistOk, true);

    assert.equal((await fetch(`${url}/rodatraden`)).status, 200);
    assert.equal((await fetch(`${url}/rodatraden/spela`)).status, 200);
  } finally {
    host.close();
    a.close();
    io.close();
    server.close();
  }
});
