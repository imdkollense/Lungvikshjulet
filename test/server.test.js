const test = require('node:test');
const assert = require('node:assert/strict');
const { io: connect } = require('socket.io-client');
const { createServer } = require('../server');

function emit(socket, event, payload) {
  return new Promise((resolve) => socket.emit(event, payload, resolve));
}

function nextState(socket, predicate = () => true) {
  return new Promise((resolve) => {
    const handler = (s) => {
      if (predicate(s)) {
        socket.off('state', handler);
        resolve(s);
      }
    };
    socket.on('state', handler);
  });
}

test('värd och två mobiler spelar igenom en omgång via websockets', async () => {
  const { server, io } = createServer({ timing: { spinMs: 20, questionMs: 2000, totalRounds: 1 } });
  await new Promise((r) => server.listen(0, r));
  const url = `http://localhost:${server.address().port}`;
  const host = connect(url);
  const p1 = connect(url);
  const p2 = connect(url);
  try {
    const created = await emit(host, 'host:create');
    assert.match(created.code, /^[A-Z]{4}$/);

    const j1 = await emit(p1, 'player:join', { code: created.code.toLowerCase(), name: 'Peter' });
    assert.ok(j1.ok);
    const j2 = await emit(p2, 'player:join', { code: created.code, name: 'Lisa' });
    assert.ok(j2.ok);
    const stranger = connect(url);
    assert.match((await emit(stranger, 'player:join', { code: 'ZZZZ', name: 'X' })).error, /Hittar inget/);
    stranger.close();

    assert.ok((await emit(host, 'host:startVoting')).ok);
    assert.ok((await emit(p1, 'player:vote', { categories: ['sport'], difficulty: 'latt' })).ok);
    assert.ok((await emit(host, 'host:endVoting')).ok);

    const questionState = nextState(p1, (s) => s.phase === 'question');
    assert.ok((await emit(host, 'host:spin')).ok);
    const q = await questionState;
    assert.ok(q.activeCategories.includes('sport'));
    assert.equal(q.reveal, undefined);

    const revealHost = nextState(host, (s) => s.phase === 'reveal');
    await emit(p1, 'player:answer', { index: 0 });
    await emit(p2, 'player:answer', { index: 1 });
    const r = await revealHost;
    assert.equal(r.reveal.counts.reduce((a, b) => a + b, 0), 2);
    assert.equal(r.standings.length, 2);

    const finalState = nextState(host, (s) => s.phase === 'final');
    await emit(host, 'host:next');
    assert.equal((await finalState).phase, 'final');

    // Värden kan ta upp spelet igen efter omladdning
    const host2 = connect(url);
    const resumed = await emit(host2, 'host:resume', { code: created.code, hostToken: created.hostToken });
    assert.ok(resumed.ok);
    assert.ok((await emit(host2, 'host:resume', { code: created.code, hostToken: 'fel' })).error);
    host2.close();

    const res = await fetch(`${url}/qr/${created.code}.svg`);
    assert.equal(res.status, 200);
    assert.match(await res.text(), /<svg/);
  } finally {
    host.close();
    p1.close();
    p2.close();
    io.close();
    server.close();
  }
});

test('porträtt hämtas från Wikipedia via servern och saknade bilder ger 404', async () => {
  const { createPortraits } = require('../src/portraits');
  const calls = [];
  const fakeFetch = async (url) => {
    calls.push(url);
    if (url.includes('api.php')) {
      const has = !url.includes('Ingen_Bild');
      return { ok: true, json: async () => ({ query: { pages: { 1: has ? { thumbnail: { source: 'https://upload.example/bild.jpg' } } : {} } } }) };
    }
    return { ok: true, headers: { get: () => 'image/jpeg' }, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer };
  };
  const bank = require('../src/questions').loadQuestions();
  bank.kandisar = [
    { id: 'kand-1', difficulty: 'latt', person: 'Greta_Thunberg', options: ['a', 'b', 'c', 'd'], answer: 0 },
    { id: 'kand-2', difficulty: 'latt', person: 'Ingen_Bild', options: ['a', 'b', 'c', 'd'], answer: 0 },
  ];
  const portraits = createPortraits({ fetchImpl: fakeFetch });
  const { server, io, prefetchPortraits } = createServer({ bank, portraits });
  await new Promise((r) => server.listen(0, r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await prefetchPortraits();
    const ok = await fetch(`${base}/person/kand-1.jpg`);
    assert.equal(ok.status, 200);
    assert.deepEqual([...new Uint8Array(await ok.arrayBuffer())], [1, 2, 3]);
    assert.equal((await fetch(`${base}/person/kand-2.jpg`)).status, 404);
    assert.equal((await fetch(`${base}/person/okand.jpg`)).status, 404);
    const status = await (await fetch(`${base}/api/bilder`)).json();
    assert.equal(status.ok, 1);
    assert.deepEqual(status.missing, ['Ingen_Bild']);
    assert.ok(portraits.usable('Greta_Thunberg'));
    assert.ok(!portraits.usable('Ingen_Bild'));
  } finally {
    io.close();
    server.close();
  }
});
