const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { KaraokeGame, parseVideoId } = require('../src/karaoke');
const { createYouTube } = require('../src/youtube');
const K = require('../public/karaoke-score');
const { createServer } = require('../server');

const VID = 'dQw4w9WgXcQ';
const games = [];
test.after(() => games.forEach((g) => g.destroy()));

function setup(names = ['Anna', 'Bo'], timing = {}) {
  const game = new KaraokeGame({ code: 'ABCD', timing: { countdownMs: 60000, scoringMs: 60000, resultMs: 60000, ...timing } });
  games.push(game);
  const ids = names.map((n) => game.join(n).player.id);
  return { game, ids };
}

// ---------- Länkar ----------

test('parseVideoId känner igen olika YouTube-länkar', () => {
  assert.equal(parseVideoId(VID), VID);
  assert.equal(parseVideoId(`https://www.youtube.com/watch?v=${VID}&t=30s`), VID);
  assert.equal(parseVideoId(`https://youtu.be/${VID}?si=abc`), VID);
  assert.equal(parseVideoId(`youtube.com/shorts/${VID}`), VID);
  assert.equal(parseVideoId(`https://m.youtube.com/watch?v=${VID}`), VID);
  assert.equal(parseVideoId(`https://music.youtube.com/watch?v=${VID}`), VID);
  assert.equal(parseVideoId(`https://www.youtube.com/embed/${VID}`), VID);
  assert.equal(parseVideoId('https://vimeo.com/123'), null);
  assert.equal(parseVideoId('dancing queen'), null);
  assert.equal(parseVideoId(''), null);
});

// ---------- Röstanalys ----------

test('detectPitch hittar rätt frekvens i en ton med övertoner', () => {
  const sr = 48000;
  for (const f of [98, 196, 262, 440, 784]) {
    const buf = new Float32Array(2048);
    for (let i = 0; i < buf.length; i += 1) buf[i] = Math.sin((2 * Math.PI * f * i) / sr) + 0.4 * Math.sin((4 * Math.PI * f * i) / sr) + 0.2 * Math.sin((6 * Math.PI * f * i) / sr);
    const p = K.detectPitch(buf, sr);
    assert.ok(p, `ingen ton för ${f} Hz`);
    assert.ok(Math.abs(K.freqToMidi(p.freq) - K.freqToMidi(f)) < 0.1, `${f} Hz blev ${p.freq}`);
  }
  assert.equal(K.detectPitch(new Float32Array(2048), sr), null);
});

function simulate({ notes, devSd, jitter, voiced = 0.6, seed = 1 }) {
  let r = seed;
  const rnd = () => {
    r = (r * 16807) % 2147483647;
    return r / 2147483647;
  };
  const s = new K.Scorer();
  for (let i = 0; i < 120; i += 1) {
    const m = notes(rnd) + (rnd() - 0.5) * 2 * devSd;
    const len = 4 + Math.floor(rnd() * 8);
    for (let j = 0; j < len; j += 1) s.add({ dt: 50, midi: m + (rnd() - 0.5) * 2 * jitter, aboveDb: 14 });
    const gap = Math.round((len * (1 - voiced)) / voiced);
    for (let j = 0; j < gap; j += 1) s.add({ dt: 50, midi: null });
  }
  return s.result();
}
const C_MAJOR = [60, 62, 64, 65, 67, 69, 71, 72];

test('poängen skiljer på säker sång, falsk sång och tystnad', () => {
  const good = simulate({ notes: (rnd) => C_MAJOR[Math.floor(rnd() * 8)], devSd: 0.08, jitter: 0.04 });
  const off = simulate({ notes: (rnd) => 55 + rnd() * 15, devSd: 0, jitter: 0.25 });
  const few = simulate({ notes: (rnd) => C_MAJOR[Math.floor(rnd() * 8)], devSd: 0.08, jitter: 0.04, voiced: 0.08 });
  assert.equal(good.key, 'C-dur');
  assert.ok(good.score > 750, `bra sång gav ${good.score}`);
  assert.ok(off.score < 450, `falsk sång gav ${off.score}`);
  assert.ok(few.score < good.score / 2, `nästan tyst gav ${few.score}`);
  assert.equal(new K.Scorer().result().score, 0);
  for (const v of Object.values(good.parts)) assert.ok(v >= 0 && v <= 100);
  assert.equal(K.rating(900).text, 'Superstjärna!');
  assert.equal(K.rating(10).text, 'Duschsångare');
});

// ---------- Spelmotorn ----------

test('kö, duett, mikrofon, sång och resultat', () => {
  const { game, ids } = setup(['Anna', 'Bo', 'Cia']);
  const [anna, bo, cia] = ids;
  assert.equal(game.phase, 'queue');
  assert.match(game.addSong(anna, { video: 'inte en länk' }).error, /YouTube-länk/);
  const add = game.addSong(anna, { video: `https://youtu.be/${VID}`, title: 'ABBA – Dancing Queen (Karaoke)' });
  assert.ok(add.ok);
  assert.ok(game.joinSong(bo, { entryId: add.entryId }).ok);
  game.addSong(cia, { video: VID, title: '<b>Cias låt</b>' });
  assert.equal(game.queue[1].title, 'bCias låt/b');

  assert.ok(game.startSong().ok);
  assert.equal(game.phase, 'ready');
  assert.equal(game.queue.length, 1);
  assert.deepEqual(game.playerView(anna).singing, true);
  assert.deepEqual(game.playerView(cia).singing, false);
  assert.ok(game.micReady(cia).error);
  game.micReady(anna);
  assert.equal(game.phase, 'ready');
  game.micReady(bo);
  assert.equal(game.phase, 'countdown');

  // Nedräkningen klar.
  game.clearTimers();
  game.phase = 'sing';
  assert.ok(game.playback({ playing: true }).ok);
  assert.equal(game.hostView().performance.playing, true);
  const live = game.live(anna, { score: 640, parts: { tonsakerhet: 80, energi: 300 }, level: 0.5, midi: 64.123 });
  assert.equal(live.parts.energi, 100);
  assert.equal(live.midi, 64.12);
  assert.equal(game.live(cia, { score: 999 }), null);
  game.live(bo, { score: 300, parts: {} });

  assert.ok(game.endSong().ok);
  assert.equal(game.phase, 'scoring');
  game.finalScore(anna, { score: 700, parts: { tonsakerhet: 90 }, key: 'C-dur' });
  assert.equal(game.phase, 'scoring');
  game.finalScore(bo, { score: 520, parts: {} });
  assert.equal(game.phase, 'result');
  const view = game.hostView();
  assert.equal(view.result.scores[0].playerId, anna);
  assert.equal(view.result.scores[0].key, 'C-dur');
  assert.equal(view.result.newRecord, false); // första låten
  assert.equal(view.standings[0].id, anna);
  assert.equal(view.top.length, 2);

  // Nästa sångare slår rekordet.
  assert.ok(game.next().ok);
  assert.equal(game.phase, 'queue');
  game.startSong();
  game.forceStart();
  game.clearTimers();
  game.phase = 'sing';
  game.endSong();
  game.finalScore(cia, { score: 810, parts: {} });
  assert.equal(game.hostView().result.newRecord, true);

  game.backToQueue();
  assert.ok(game.finish().ok);
  assert.deepEqual(game.winnerIds, [cia]);
  assert.ok(game.playAgain().ok);
  assert.equal(game.hostView().top.length, 0);
});

test('poängen från live används om slutpoängen aldrig kommer', () => {
  const { game, ids } = setup(['Anna']);
  game.addSong(ids[0], { video: VID });
  game.startSong();
  game.forceStart();
  game.clearTimers();
  game.phase = 'sing';
  game.live(ids[0], { score: 455, parts: { narvaro: 70 } });
  game.endSong();
  game.showResult();
  assert.equal(game.hostView().result.scores[0].score, 455);
});

test('låtlängd: låten avslutas när tiden gått, pauser räknas inte', async () => {
  const { game, ids } = setup(['Anna'], { countdownMs: 5 });
  assert.ok(game.setSettings({ maxSeconds: 60 }).ok);
  assert.ok(game.setSettings({ maxSeconds: 61 }).error);
  game.settings.maxSeconds = 0.05; // 50 ms för testet
  game.addSong(ids[0], { video: VID });
  game.startSong();
  game.micReady(ids[0]);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(game.phase, 'sing');
  game.playback({ playing: true });
  await new Promise((r) => setTimeout(r, 10));
  game.playback({ playing: false });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(game.phase, 'sing'); // pausad, tiden står still
  game.playback({ playing: true });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(game.phase, 'scoring');
});

test('blockerad video: låten hoppas över, samma video tas ur kön och nästa låt startar', () => {
  const { game, ids } = setup(['Anna', 'Bo']);
  game.addSong(ids[0], { video: VID, title: 'Final Countdown' });
  game.addSong(ids[0], { video: VID, title: 'Samma igen' });
  game.addSong(ids[1], { video: 'abcdefghijk', title: 'Bos låt' });
  game.startSong();
  assert.ok(game.videoError({ videoId: 'fel_videoid', reason: 'x' }).error);
  const res = game.videoError({ videoId: VID, reason: 'får inte spelas på andra sajter' });
  assert.equal(res.videoId, VID);
  assert.equal(game.phase, 'ready');
  assert.equal(game.performance.entry.title, 'Bos låt');
  assert.equal(game.queue.length, 0);
  assert.match(game.notice, /Final Countdown gick inte att spela \(får inte spelas på andra sajter\)\. Anna: välj en annan version\./);
  // Tom kö: tillbaka till kön med meddelandet kvar.
  game.videoError({ videoId: 'abcdefghijk' });
  assert.equal(game.phase, 'queue');
  assert.match(game.notice, /Bos låt/);
});

test('sångare som lämnar tas bort ur kön och låten avbryts om ingen är kvar', () => {
  const { game, ids } = setup(['Anna', 'Bo']);
  const a = game.addSong(ids[0], { video: VID });
  game.addSong(ids[1], { video: VID });
  game.joinSong(ids[1], { entryId: a.entryId });
  game.removePlayer(ids[1]);
  assert.equal(game.queue.length, 1);
  assert.deepEqual(game.queue[0].singers, [ids[0]]);
  game.startSong();
  game.removePlayer(ids[0]);
  assert.equal(game.phase, 'queue');
  assert.match(game.notice, /lämnade/);
});

test('max tre låtar per spelare i kön och max fyra sångare per låt', () => {
  const { game, ids } = setup(['A', 'B', 'C', 'D', 'E']);
  for (let i = 0; i < 3; i += 1) assert.ok(game.addSong(ids[0], { video: VID }).ok);
  assert.match(game.addSong(ids[0], { video: VID }).error, /tre låtar/);
  const e = game.queue[0].id;
  for (const id of ids.slice(1, 4)) assert.ok(game.joinSong(id, { entryId: e }).ok);
  assert.match(game.joinSong(ids[4], { entryId: e }).error, /Max 4/);
  // Den som la till låten tar bort hela när den hoppar av.
  assert.ok(game.leaveSong(ids[0], { entryId: e }).ok);
  assert.equal(game.queue.length, 2);
});

// ---------- YouTube ----------

test('youtube: titel via oEmbed, inbäddning avstängd och sökning med nyckel', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    if (url.includes('oembed')) {
      if (url.includes('blockedvid1')) return { ok: false, status: 401 };
      return { ok: true, status: 200, json: async () => ({ title: 'Dancing Queen (Karaoke)', author_name: 'Sing King' }) };
    }
    if (url.includes('/videos?')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ items: [
          { id: VID, status: { embeddable: true, privacyStatus: 'public' }, contentDetails: {} },
          { id: 'notembedabl', status: { embeddable: false, privacyStatus: 'public' }, contentDetails: {} },
          { id: 'blockedinse', status: { embeddable: true, privacyStatus: 'public' }, contentDetails: { regionRestriction: { blocked: ['SE', 'NO'] } } },
          { id: 'onlyinusaaa', status: { embeddable: true, privacyStatus: 'public' }, contentDetails: { regionRestriction: { allowed: ['US'] } } },
          { id: 'agelimit001', status: { embeddable: true, privacyStatus: 'public' }, contentDetails: { contentRating: { ytRating: 'ytAgeRestricted' } } },
          { id: 'reportedbad', status: { embeddable: true, privacyStatus: 'public' }, contentDetails: {} },
        ] }),
      };
    }
    const item = (id, title) => ({ id: { videoId: id }, snippet: { title, channelTitle: 'Kanal', thumbnails: {} } });
    return {
      ok: true,
      status: 200,
      json: async () => ({ items: [item(VID, 'ABBA &amp; friends'), item('notembedabl', 'X'), item('blockedinse', 'X'), item('onlyinusaaa', 'X'), item('agelimit001', 'X'), item('reportedbad', 'Spärrad')] }),
    };
  };
  const yt = createYouTube({ apiKey: 'nyckel', fetchImpl });
  assert.deepEqual(await yt.video(`https://youtu.be/${VID}`), { videoId: VID, title: 'Dancing Queen (Karaoke)', channel: 'Sing King', embeddable: true });
  assert.equal((await yt.video('blockedvid1')).embeddable, false);
  assert.ok((await yt.video('nej')).error);
  const s = await yt.search('dancing queen');
  // Bara videor som går att spela här finns kvar.
  assert.deepEqual(s.results.map((r) => r.videoId), [VID, 'reportedbad']);
  assert.equal(s.results[0].title, 'ABBA & friends');
  const searchUrl = calls.find((u) => u.includes('/search?'));
  assert.ok(searchUrl.includes('dancing+queen+karaoke'));
  assert.ok(searchUrl.includes('videoEmbeddable=true') && searchUrl.includes('videoSyndicated=true') && searchUrl.includes('regionCode=SE'));
  // En video som tv:n inte fick spela döljs i nästa sökning, även från cachen.
  yt.markBlocked('reportedbad');
  assert.deepEqual((await yt.search('dancing queen')).results.map((r) => r.videoId), [VID]);
  assert.equal((await yt.video('reportedbad')).embeddable, false);
  assert.equal(calls.filter((u) => u.includes('googleapis')).length, 2); // sökning + videos, sedan cache
  const noKey = createYouTube({ apiKey: '', fetchImpl });
  assert.ok((await noKey.search('x')).noKey);
});

// ---------- Websockets ----------

function emit(socket, event, payload) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}
const nextState = (socket, pred) => new Promise((resolve) => {
  const h = (s) => {
    if (pred(s)) {
      socket.off('state', h);
      resolve(s);
    }
  };
  socket.on('state', h);
});

test('karaoke via websockets: tv, sångare och publik', async () => {
  const youtube = createYouTube({ apiKey: '', fetchImpl: async () => ({ ok: false, status: 500 }) });
  const { server, io, games: serverGames } = createServer({ youtube, karaokeTiming: { countdownMs: 20, scoringMs: 2000, resultMs: 60000 } });
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const host = connect(url);
  const singer = connect(url);
  const fan = connect(url);
  try {
    const created = await emit(host, 'host:create', { mode: 'karaoke' });
    const j = await emit(singer, 'player:join', { code: created.code, name: 'Peter' });
    assert.equal(j.game, 'karaoke');
    await emit(fan, 'player:join', { code: created.code, name: 'Lisa' });

    const meta = await fetch(`${url}/api/karaoke/meta`).then((r) => r.json());
    assert.equal(meta.canSearch, false);
    assert.equal((await fetch(`${url}/karaoke`)).status, 200);
    assert.equal((await fetch(`${url}/karaoke/spela`)).status, 200);

    assert.ok((await emit(singer, 'player:addSong', { video: `https://www.youtube.com/watch?v=${VID}`, title: 'Dancing Queen' })).ok);
    const ready = nextState(singer, (s) => s.phase === 'ready');
    assert.ok((await emit(host, 'host:startSong', {})).ok);
    assert.equal((await ready).singing, true);

    const sing = nextState(host, (s) => s.phase === 'sing');
    await emit(singer, 'player:micReady', { ok: true });
    await sing;
    await emit(host, 'host:playback', { playing: true });

    const gotLive = new Promise((r) => host.once('karaoke:live', r));
    singer.emit('player:live', { score: 612, parts: { tonsakerhet: 70 }, level: 0.4, midi: 62 });
    assert.equal((await gotLive).score, 612);
    const gotCheer = new Promise((r) => host.once('karaoke:cheer', r));
    fan.emit('player:cheer', { emoji: '👏' });
    assert.deepEqual(await gotCheer, { emoji: '👏', name: 'Lisa' });

    const result = nextState(host, (s) => s.phase === 'result');
    await emit(host, 'host:endSong');
    await emit(singer, 'player:finalScore', { score: 640, parts: {} });
    assert.equal((await result).result.scores[0].score, 640);
  } finally {
    host.close();
    singer.close();
    fan.close();
    for (const g of serverGames.values()) g.destroy();
    io.close();
    server.close();
  }
});

// ---------- Låtlistan ----------

test('låtlistan i questions/karaoke.json är giltig och har alla kategorier fyllda', () => {
  const { loadCatalog, validateCatalog } = require('../src/catalog');
  const data = loadCatalog();
  assert.ok(data.songs.length >= 150);
  for (const c of data.categories) assert.ok(data.songs.filter((s) => s.cat === c.id).length >= 10, c.id);
  assert.ok(validateCatalog({ categories: [{ id: 'a', name: 'A' }], songs: [{ id: 'x', song: 'S', artist: 'A', cat: 'b' }] }).some((e) => e.includes('okänd kategori')));
});

test('låtlistan letar upp en spelbar video en gång och byter om den blockeras', async () => {
  const { createCatalog } = require('../src/catalog');
  const data = {
    categories: [{ id: 'pop', name: 'Pop', emoji: '🎵' }],
    songs: [
      { id: 'abba', song: 'Dancing Queen', artist: 'ABBA', cat: 'pop' },
      { id: 'fast', song: 'Fast', artist: 'X', cat: 'pop', videoId: 'fastvideo01' },
    ],
  };
  let searches = 0;
  const blocked = new Set();
  const youtube = {
    canSearch: true,
    isBlocked: (id) => blocked.has(id),
    search: async (q) => {
      searches += 1;
      assert.equal(q, 'ABBA Dancing Queen karaoke');
      return { results: [{ videoId: blocked.has('first000001') ? 'second00002' : 'first000001' }] };
    },
  };
  const cat = createCatalog({ data, youtube });
  assert.deepEqual(await cat.resolve('fast'), { videoId: 'fastvideo01', title: 'X – Fast' });
  const [a, b] = await Promise.all([cat.resolve('abba'), cat.resolve('abba')]);
  assert.deepEqual(a, { videoId: 'first000001', title: 'ABBA – Dancing Queen' });
  assert.deepEqual(b, a);
  assert.equal(searches, 1);
  blocked.add('first000001');
  assert.equal((await cat.resolve('abba')).videoId, 'second00002');
  assert.ok((await cat.resolve('finns-inte')).error);
  const noKey = createCatalog({ data, youtube: { ...youtube, canSearch: false } });
  assert.match((await noKey.resolve('abba')).error, /YOUTUBE_API_KEY/);
  assert.equal(noKey.list().canPlay, false);
});

test('låtlistan via websockets: mobilen och tv:n lägger till låtar', async () => {
  const youtube = {
    canSearch: true,
    isBlocked: () => false,
    markBlocked: () => {},
    search: async () => ({ results: [{ videoId: VID }] }),
    video: async () => ({ error: 'x' }),
  };
  const { server, io, games: serverGames } = createServer({ youtube });
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const host = connect(url);
  const p = connect(url);
  try {
    const created = await emit(host, 'host:create', { mode: 'karaoke' });
    const j = await emit(p, 'player:join', { code: created.code, name: 'Peter' });
    const list = await fetch(`${url}/api/karaoke/katalog`).then((r) => r.json());
    assert.ok(list.canPlay);
    const song = list.songs.find((s) => s.song === 'The Final Countdown');
    assert.ok((await emit(p, 'player:addCatalog', { songId: song.id })).ok);
    assert.match((await emit(host, 'host:addCatalog', { songId: song.id, singers: [] })).error, /Välj vem/);
    assert.ok((await emit(host, 'host:addCatalog', { songId: song.id, singers: [j.playerId] })).ok);
    const g = serverGames.get(created.code);
    assert.equal(g.queue.length, 2);
    assert.equal(g.queue[0].title, 'Europe – The Final Countdown');
    assert.equal(g.queue[0].videoId, VID);
  } finally {
    host.close();
    p.close();
    for (const g of serverGames.values()) g.destroy();
    io.close();
    server.close();
  }
});

// ---------- Rösten i högtalarna ----------

test('rösten i högtalarna kan slås av och på även mitt i en låt', () => {
  const { game, ids } = setup(['Anna']);
  assert.equal(game.hostView().settings.voice, true);
  game.addSong(ids[0], { video: VID });
  game.startSong();
  game.forceStart();
  game.clearTimers();
  game.phase = 'sing';
  assert.ok(game.setSettings({ voice: false }).ok);
  assert.equal(game.playerView(ids[0]).settings.voice, false);
  assert.ok(game.setSettings({ maxSeconds: 60 }).error);
});

test('webrtc-signalering skickas mellan sångarens mobil och tv:n', async () => {
  const youtube = { canSearch: false, isBlocked: () => false, markBlocked: () => {}, search: async () => ({}), video: async () => ({}) };
  const { server, io, games: serverGames } = createServer({ youtube });
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const host = connect(url);
  const p = connect(url);
  const other = connect(url);
  try {
    const created = await emit(host, 'host:create', { mode: 'karaoke' });
    const j = await emit(p, 'player:join', { code: created.code, name: 'Peter' });
    const toHost = new Promise((r) => host.once('karaoke:rtc', r));
    p.emit('player:rtc', { sid: 'a', sdp: { type: 'offer', sdp: 'v=0' } });
    assert.deepEqual(await toHost, { from: j.playerId, data: { sid: 'a', sdp: { type: 'offer', sdp: 'v=0' } } });
    const toPlayer = new Promise((r) => p.once('karaoke:rtc', r));
    host.emit('host:rtc', { to: j.playerId, data: { sid: 'a', sdp: { type: 'answer', sdp: 'v=0' } } });
    assert.equal((await toPlayer).data.sdp.type, 'answer');
    // En mobil kan inte låtsas vara tv:n, och för stora meddelanden släpps inte igenom.
    let leaked = false;
    p.once('karaoke:rtc', () => { leaked = true; });
    other.emit('host:rtc', { to: j.playerId, data: { restart: true } });
    p.emit('player:rtc', { big: 'x'.repeat(30000) });
    host.emit('host:rtc', { to: j.playerId, data: { big: 'x'.repeat(30000) } });
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(leaked, false);
  } finally {
    host.close();
    p.close();
    other.close();
    for (const g of serverGames.values()) g.destroy();
    io.close();
    server.close();
  }
});

test('reservvägen: ljudpaket från sångaren går via servern till tv:n, bara under låten', async () => {
  const youtube = { canSearch: false, isBlocked: () => false, markBlocked: () => {}, search: async () => ({}), video: async () => ({}) };
  const { server, io, games: serverGames } = createServer({ youtube });
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const host = connect(url);
  const p = connect(url);
  try {
    const created = await emit(host, 'host:create', { mode: 'karaoke' });
    const j = await emit(p, 'player:join', { code: created.code, name: 'Peter' });
    const ice = await fetch(`${url}/api/karaoke/ice`).then((r) => r.json());
    assert.ok(ice.iceServers[0].urls.length >= 1);
    let got = 0;
    host.on('karaoke:pcm', ({ from, buf }) => {
      assert.equal(from, j.playerId);
      assert.equal(buf.byteLength, 1364);
      got += 1;
    });
    const chunk = new Int16Array(682).buffer;
    p.emit('player:pcm', chunk); // ingen låt pågår: släpps inte igenom
    await emit(p, 'player:addSong', { video: VID });
    await emit(host, 'host:startSong', {});
    p.emit('player:pcm', chunk);
    p.emit('player:pcm', new Int16Array(10000).buffer); // för stort
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(got, 1);
  } finally {
    host.close();
    p.close();
    for (const g of serverGames.values()) g.destroy();
    io.close();
    server.close();
  }
});

// ---------- Datorns mikrofon ----------

test('datorns mikrofon: tv:n räknar poängen för alla sångare, mobilens poäng gäller inte', () => {
  const { game, ids } = setup(['Anna', 'Bo']);
  assert.ok(game.setSettings({ micSource: 'nej' }).error);
  assert.ok(game.setSettings({ micSource: 'dator' }).ok);
  const e = game.addSong(ids[0], { video: VID });
  game.joinSong(ids[1], { entryId: e.entryId });
  game.startSong();
  assert.match(game.setSettings({ micSource: 'mobil' }).error, /mellan låtarna/);
  assert.ok(game.forceStart().ok);
  game.clearTimers();
  game.phase = 'sing';
  assert.equal(game.live(ids[0], { score: 999 }), null); // mobilen
  assert.equal(game.hostLive({ score: 420, parts: { tonsakerhet: 50 } }).length, 2);
  assert.equal(game.performance.singers.get(ids[1]).live.score, 420);
  game.endSong();
  assert.ok(game.finalScore(ids[0], { score: 999 }).error);
  assert.ok(game.hostFinal({ score: 610, parts: {}, key: 'A-moll' }).ok);
  assert.equal(game.phase, 'result');
  assert.deepEqual(game.hostView().result.scores.map((s) => s.score), [610, 610]);
  // Tillbaka till mobilen: tv:ns poäng gäller inte längre.
  game.backToQueue();
  assert.ok(game.setSettings({ micSource: 'mobil' }).ok);
  assert.ok(game.hostFinal({ score: 1 }).error);
});
