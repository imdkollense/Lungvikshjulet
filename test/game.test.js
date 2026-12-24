const test = require('node:test');
const assert = require('node:assert/strict');
const { Game, cleanName } = require('../src/game');
const { loadQuestions } = require('../src/questions');

const bank = loadQuestions();

function makeGame(opts = {}) {
  let t = Date.UTC(2026, 10, 29);
  const clock = { now: () => t, advance: (ms) => (t += ms) };
  const game = new Game({ code: 'TEST', bank, now: clock.now, timing: { spinMs: 10, questionMs: 1000, ...opts.timing } });
  return { game, clock };
}

test('frågebanken läses in och alla kategorier har frågor', () => {
  for (const [cat, list] of Object.entries(bank)) assert.ok(list.length > 0, cat);
});

test('namn tvättas och dubbletter nekas', () => {
  assert.equal(cleanName('  <b>Anna</b>  '), 'bAnna/b');
  const { game } = makeGame();
  assert.ok(game.join('Anna').player);
  assert.match(game.join('anna').error, /upptaget/);
  assert.match(game.join('   ').error, /namn/);
});

test('återanslutning med token ger samma spelare', () => {
  const { game } = makeGame();
  const { player } = game.join('Bo');
  game.setConnected(player.id, false);
  const again = game.join('Vad som helst', player.token);
  assert.equal(again.player.id, player.id);
  assert.equal(again.player.connected, true);
});

test('de fem kategorierna med flest röster aktiveras', () => {
  const { game } = makeGame();
  const a = game.join('A').player;
  const b = game.join('B').player;
  const c = game.join('C').player;
  game.startVoting();
  assert.ok(game.vote(a.id, { categories: ['sport', 'musik', 'historia', 'noje'], difficulty: 'latt' }).ok);
  assert.ok(game.vote(b.id, { categories: ['sport', 'musik', 'historia', 'vetenskap', 'kandisar'], difficulty: 'latt' }).ok);
  assert.ok(game.vote(c.id, { categories: ['sport', 'musik', 'vetenskap', 'kandisar'], difficulty: 'svar' }).ok);
  assert.match(game.vote(c.id, { categories: ['sport', 'musik', 'vetenskap', 'noje', 'kandisar', 'nyheter'], difficulty: 'svar' }).error, /fem/);
  game.endVoting();
  assert.deepEqual([...game.activeCategories].sort(), ['historia', 'kandisar', 'musik', 'sport', 'vetenskap']);
  assert.equal(game.difficulty, 'latt');
  assert.equal(game.phase, 'wheel');
});

test('utan röster blir det fem slumpade kategorier och varierande', () => {
  const { game } = makeGame();
  game.join('A');
  game.startVoting();
  game.endVoting();
  assert.equal(game.activeCategories.length, 5);
  assert.equal(game.difficulty, 'varierande');
});

test('en hel match: tio omgångar, poäng och final', async () => {
  const { game, clock } = makeGame();
  const a = game.join('A').player;
  const b = game.join('B').player;
  game.startVoting();
  game.vote(a.id, { categories: ['historia', 'sport', 'musik', 'noje'], difficulty: 'varierande' });
  game.endVoting();

  for (let round = 1; round <= 10; round += 1) {
    const res = round === 1 ? game.spinWheel() : game.next();
    assert.ok(res.ok, `omgång ${round}`);
    assert.equal(game.phase, 'spinning');
    game.startQuestion(); // hoppa över väntan på hjulet
    assert.equal(game.phase, 'question');
    const view = game.playerView(a.id);
    assert.equal(view.reveal, undefined, 'rätt svar får inte skickas innan facit');
    assert.equal(view.question.options.length, 4);

    clock.advance(100);
    game.answer(a.id, game.current.correct); // A svarar rätt
    assert.equal(game.phase, 'question');
    game.answer(b.id, (game.current.correct + 1) % 4); // B svarar fel
    assert.equal(game.phase, 'reveal', 'facit visas när alla svarat');
    assert.ok(a.lastGain >= 500 && a.lastGain <= 1000);
    assert.equal(b.lastGain, 0);
  }
  assert.match(game.spinWheel().error, /omgångar/);
  game.next();
  assert.equal(game.phase, 'final');
  const standings = game.standings();
  assert.equal(standings[0].name, 'A');
  assert.equal(standings[0].rank, 1);
  assert.equal(game.used.size, 10, 'ingen fråga upprepas');

  game.playAgain();
  assert.equal(game.phase, 'lobby');
  assert.equal(game.players.get(a.id).score, 0);
  game.destroy();
});

test('snabbare rätt svar ger mer poäng', () => {
  const { game, clock } = makeGame();
  const a = game.join('A').player;
  const b = game.join('B').player;
  game.startVoting();
  game.endVoting();
  game.spinWheel();
  game.startQuestion();
  clock.advance(50);
  game.answer(a.id, game.current.correct);
  clock.advance(800);
  game.answer(b.id, game.current.correct);
  assert.ok(a.lastGain > b.lastGain);
  game.destroy();
});

test('frånkopplad spelare håller inte uppe frågan', () => {
  const { game } = makeGame();
  const a = game.join('A').player;
  const b = game.join('B').player;
  game.startVoting();
  game.endVoting();
  game.spinWheel();
  game.startQuestion();
  game.answer(a.id, 0);
  game.setConnected(b.id, false);
  assert.equal(game.phase, 'reveal');
  game.destroy();
});

test('tiden tar slut och facit visas automatiskt', async () => {
  const game = new Game({ code: 'TIME', bank, timing: { spinMs: 5, questionMs: 30 } });
  game.join('A');
  game.startVoting();
  game.endVoting();
  game.spinWheel();
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(game.phase, 'reveal');
  game.destroy();
});

test('nästa omgång startar av sig själv efter facit, och sista leder till finalen', async () => {
  const game = new Game({ code: 'AUTO', bank, timing: { spinMs: 5, questionMs: 1000, revealMs: 30, totalRounds: 2 } });
  const a = game.join('A').player;
  game.startVoting();
  game.endVoting();
  game.spinWheel();
  await new Promise((r) => setTimeout(r, 20));
  game.answer(a.id, 0);
  assert.equal(game.phase, 'reveal');
  assert.ok(game.playerView(a.id).reveal.msLeft > 0);
  assert.equal(game.playerView(a.id).reveal.last, false);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(game.round, 2, 'omgång 2 har startat utan att värden tryckt');
  await new Promise((r) => setTimeout(r, 20));
  game.answer(a.id, 0);
  assert.equal(game.playerView(a.id).reveal.last, true);
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(game.phase, 'final');
  game.destroy();
});

test('värden kan gå vidare direkt utan att vänta', () => {
  const { game } = makeGame();
  const a = game.join('A').player;
  game.startVoting();
  game.endVoting();
  game.spinWheel();
  game.startQuestion();
  game.answer(a.id, 0);
  assert.equal(game.phase, 'reveal');
  game.next();
  assert.equal(game.phase, 'spinning');
  assert.equal(game.round, 2);
  game.destroy();
});

test('musikquiz: egna kategorier, musikfrågor och ingen låt två gånger', () => {
  const { game, clock } = makeGame();
  const a = game.join('A').player;
  assert.match(game.setMode('okänt').error, /Okänt/);
  assert.ok(game.setMode('musik').ok);
  assert.equal(game.playerView(a.id).mode, 'musik');
  game.startVoting();
  assert.match(game.setMode('fragesport').error, /lobbyn/);
  assert.match(game.vote(a.id, { categories: ['historia'], difficulty: 'latt' }).error, /kategorier/);
  assert.ok(game.vote(a.id, { categories: ['musik-pop', 'musik-70', 'musik-gamla', 'musik-80', 'musik-hardrock'], difficulty: 'varierande' }).ok);
  game.endVoting();
  assert.deepEqual([...game.activeCategories].sort(), ['musik-70', 'musik-80', 'musik-gamla', 'musik-hardrock', 'musik-pop']);
  const songs = new Set();
  for (let round = 1; round <= 10; round += 1) {
    if (round === 1) game.spinWheel();
    else game.next();
    game.startQuestion();
    const q = game.current;
    assert.ok(q.music, 'alla frågor är musikfrågor');
    assert.ok(!q.text.includes('år släpptes'), `inga årtalsfrågor: ${q.text}`);
    assert.equal(new Set(q.options).size, 4);
    const key = `${q.music.artist}/${q.music.song}`;
    assert.ok(!songs.has(key), `${key} kom två gånger`);
    songs.add(key);
    clock.advance(10);
    game.answer(a.id, q.correct);
  }
  game.destroy();
});

test('frågesport är förvalt läge', () => {
  const { game } = makeGame();
  assert.equal(game.mode, 'fragesport');
  const a = game.join('A').player;
  game.startVoting();
  assert.match(game.vote(a.id, { categories: ['musik-pop'], difficulty: 'latt' }).error, /kategorier/);
  game.destroy();
});

test('årtiondeskategorier: alla låtar är släppta inom årtiondet', () => {
  const { yearRangeFor, MUSIC_CATEGORIES } = require('../src/categories');
  for (const c of MUSIC_CATEGORIES) {
    const [lo, hi] = yearRangeFor(c.key);
    for (const q of bank[c.key]) {
      if (lo != null) assert.ok(q.year >= lo, `${c.key}/${q.id} ${q.song} ${q.year} är före ${lo}`);
      if (hi != null) assert.ok(q.year <= hi, `${c.key}/${q.id} ${q.song} ${q.year} är efter ${hi}`);
    }
  }
});

test('spela igen ger nya frågor', () => {
  const { game, clock } = makeGame({ timing: { totalRounds: 3 } });
  const a = game.join('A').player;
  const seen = new Set();
  for (let match = 0; match < 2; match += 1) {
    game.startVoting();
    game.vote(a.id, { categories: ['historia', 'sport', 'vetenskap', 'noje'], difficulty: 'varierande' });
    game.endVoting();
    for (let r = 1; r <= 3; r += 1) {
      if (r === 1) game.spinWheel();
      else game.next();
      game.startQuestion();
      const key = `${game.current.category}/${game.current.id}`;
      assert.ok(!seen.has(key), `${key} kom igen`);
      seen.add(key);
      clock.advance(10);
      game.answer(a.id, 0);
    }
    game.next();
    game.playAgain();
  }
  game.destroy();
});

test('logotypfrågor har en bild och inga logotyper saknas', () => {
  const { logoExists } = require('../src/logos');
  for (const q of bank.logotyper) assert.ok(q.logo && logoExists(q.logo), q.id);
});

test('kända personer visas som bild, och personer utan bild hoppas över', () => {
  const missing = new Set(bank.kandisar.slice(1).map((q) => q.person));
  const game = new Game({ code: 'BILD', bank, now: () => Date.UTC(2026, 10, 29), timing: { spinMs: 10 }, usable: (q) => !missing.has(q.person) });
  const a = game.join('A').player;
  game.startVoting();
  game.vote(a.id, { categories: ['kandisar'], difficulty: 'svar' });
  game.endVoting();
  game.activeCategories = ['kandisar'];
  game.spinWheel();
  game.startQuestion();
  assert.equal(game.current.id, bank.kandisar[0].id, 'bara frågan med bild får väljas');
  const view = game.playerView(a.id);
  assert.equal(view.question.text, 'Vem är det här?');
  assert.equal(view.question.portrait, bank.kandisar[0].id);
  assert.ok(!JSON.stringify(view.question).includes(bank.kandisar[0].person), 'Wikipedia-titeln (namnet) skickas inte till mobilerna');
  game.destroy();
});

test('musikfrågor varierar mellan flera sorter, aldrig årtal, och alla svar stämmer', () => {
  const { game } = makeGame();
  const a = game.join('A').player;
  const { loadArtistCountries } = require('../src/artists');
  const countries = loadArtistCountries();
  const byArtist = game.songsByArtist();
  const madeBy = (artist, song) => byArtist.get(Game.mainArtist(artist)).has(song.toLocaleLowerCase('sv'));
  const seen = { artist: 0, song: 0, other: 0, notBy: 0, country: 0 };
  const texts = {
    artist: 'Vem är artisten?',
    song: 'Vad heter låten?',
    other: 'Vilken annan låt har samma artist gjort?',
    notBy: 'Vilken av låtarna har artisten inte gjort?',
    country: 'Vilket land kommer artisten från?',
  };
  for (const cat of ['musik', 'musik-pop', 'musik-70', 'musik-80', 'musik-90', 'musik-00', 'musik-nya', 'musik-gamla', 'musik-hardrock']) {
    for (let i = 0; i < 60; i += 1) {
      const q = game.buildQuestion(cat);
      const src = bank[cat].find((x) => x.id === q.id);
      const kind = q.music.ask;
      seen[kind] += 1;
      assert.equal(q.text, texts[kind]);
      assert.equal(q.options.length, 4);
      assert.equal(new Set(q.options).size, 4, `${kind}: ${q.options}`);
      const right = q.options[q.correct];
      const wrong = q.options.filter((_, j) => j !== q.correct);
      if (kind === 'artist') {
        assert.equal(right, src.artist);
        assert.equal(new Set(q.options.map((o) => Game.mainArtist(o))).size, 4, `samma artist två gånger: ${q.options}`);
      } else if (kind === 'song') {
        assert.equal(right, src.song);
        for (const w of wrong) assert.ok(!madeBy(src.artist, w), `${src.artist} har också gjort ${w}`);
      } else if (kind === 'other') {
        assert.ok(madeBy(src.artist, right) && right !== src.song, `${right} av ${src.artist}`);
        for (const w of wrong) assert.ok(!madeBy(src.artist, w), `${src.artist} har också gjort ${w}`);
      } else if (kind === 'notBy') {
        assert.ok(!madeBy(src.artist, right), `${src.artist} har gjort ${right}`);
        for (const w of wrong) assert.ok(madeBy(src.artist, w) && w !== src.song, w);
      } else {
        assert.equal(right, countries[Game.mainArtist(src.artist)]);
      }
    }
  }
  for (const k of Object.keys(seen)) assert.ok(seen[k] > 5, `för få ${k}-frågor: ${JSON.stringify(seen)}`);

  game.startVoting();
  game.vote(a.id, { categories: ['musik'], difficulty: 'latt' });
  game.endVoting();
  game.activeCategories = ['musik'];
  game.spinWheel();
  game.startQuestion();
  const pm = game.playerView(a.id).question.music;
  assert.deepEqual(Object.keys(pm), ['ask'], 'mobilen får inte låt, artist eller år');
  assert.equal(game.hostView().question.music.song, game.current.music.song, 'tv:n får hela låten');
  game.destroy();
});
