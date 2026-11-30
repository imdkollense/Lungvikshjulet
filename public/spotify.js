/* Spotify på värdskärmen: inloggning (PKCE, ingen hemlig nyckel behövs) och uppspelning via Web Playback SDK.
   Kräver Spotify Premium. Musiken spelas i webbläsaren på datorn som är kopplad till tv:n. */
(function () {
  const TOKEN_KEY = 'lungvikshjulet-spotify-token';
  const VERIFIER_KEY = 'lungvikshjulet-spotify-verifier';
  // Spotify skickar alltid tillbaka till /vard. Andra sidor (t.ex. Låtlinjen) sparar var de ska tillbaka.
  const RETURN_KEY = 'lungvikshjulet-spotify-return';
  const SCOPES = 'streaming user-read-email user-read-private user-modify-playback-state user-read-playback-state';
  const START_AT_MS = 30000; // hoppa förbi introt

  let clientId = null;
  let token = null; // { access, refresh, expiresAt }
  let player = null;
  let deviceId = null;
  let status = { state: 'off', text: 'Spotify är inte inloggat' };
  let listeners = [];
  const searchCache = new Map();

  const redirectUri = () => `${location.origin}/vard`;

  function setStatus(state, text) {
    status = { state, text };
    listeners.forEach((fn) => fn(status));
  }

  function store(key, value) {
    try {
      if (value == null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch (e) { /* privat läge */ }
  }
  function read(key) {
    try { return JSON.parse(localStorage.getItem(key) || 'null'); } catch (e) { return null; }
  }

  function randomString(len) {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    const bytes = crypto.getRandomValues(new Uint8Array(len));
    return Array.from(bytes, (b) => chars[b % chars.length]).join('');
  }

  async function challengeFor(verifier) {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
    return btoa(String.fromCharCode(...new Uint8Array(digest))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  async function login() {
    if (!clientId) return;
    const verifier = randomString(64);
    store(VERIFIER_KEY, verifier);
    store(RETURN_KEY, location.pathname === '/vard' ? null : location.pathname);
    const params = new URLSearchParams({
      client_id: clientId,
      response_type: 'code',
      redirect_uri: redirectUri(),
      scope: SCOPES,
      code_challenge_method: 'S256',
      code_challenge: await challengeFor(verifier),
    });
    location.href = `https://accounts.spotify.com/authorize?${params}`;
  }

  function logout() {
    store(TOKEN_KEY, null);
    token = null;
    if (player) player.disconnect();
    player = null;
    deviceId = null;
    setStatus('off', 'Spotify är inte inloggat');
  }

  async function tokenRequest(body) {
    const res = await fetch('https://accounts.spotify.com/api/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ client_id: clientId, ...body }),
    });
    if (!res.ok) throw new Error(`Spotify svarade ${res.status}`);
    const data = await res.json();
    token = {
      access: data.access_token,
      refresh: data.refresh_token || (token && token.refresh),
      expiresAt: Date.now() + data.expires_in * 1000,
    };
    store(TOKEN_KEY, token);
    return token;
  }

  // Tar emot ?code=… när Spotify skickar tillbaka användaren efter inloggningen.
  async function handleRedirect() {
    const params = new URLSearchParams(location.search);
    if (!params.has('code') && !params.has('error')) return;
    history.replaceState(null, '', '/vard');
    if (params.has('error')) {
      const back = read(RETURN_KEY);
      store(RETURN_KEY, null);
      if (typeof back === 'string' && back.startsWith('/') && !back.startsWith('//') && back !== '/vard') location.replace(back);
      setStatus('error', 'Spotify-inloggningen avbröts');
      return;
    }
    const verifier = read(VERIFIER_KEY);
    store(VERIFIER_KEY, null);
    await tokenRequest({ grant_type: 'authorization_code', code: params.get('code'), redirect_uri: redirectUri(), code_verifier: verifier });
    const back = read(RETURN_KEY);
    store(RETURN_KEY, null);
    if (typeof back === 'string' && back.startsWith('/') && !back.startsWith('//') && back !== '/vard') {
      location.replace(back);
      throw new Error('Går tillbaka');
    }
  }

  async function accessToken() {
    if (!token) throw new Error('Inte inloggad');
    if (Date.now() > token.expiresAt - 60000) await tokenRequest({ grant_type: 'refresh_token', refresh_token: token.refresh });
    return token.access;
  }

  async function api(path, options = {}) {
    const res = await fetch(`https://api.spotify.com/v1${path}`, {
      ...options,
      headers: { Authorization: `Bearer ${await accessToken()}`, 'Content-Type': 'application/json', ...(options.headers || {}) },
    });
    if (res.status === 204) return null;
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    if (!res.ok) {
      const err = new Error((data && data.error && data.error.message) || `Spotify svarade ${res.status}`);
      err.status = res.status;
      throw err;
    }
    return data;
  }

  function loadSdk() {
    return new Promise((resolve) => {
      if (window.Spotify) return resolve();
      window.onSpotifyWebPlaybackSDKReady = resolve;
      const s = document.createElement('script');
      s.src = 'https://sdk.scdn.co/spotify-player.js';
      document.head.appendChild(s);
    });
  }

  async function connectPlayer() {
    setStatus('connecting', 'Ansluter till Spotify…');
    await loadSdk();
    player = new window.Spotify.Player({
      name: 'Lungvikshjulet',
      getOAuthToken: (cb) => accessToken().then(cb).catch(() => setStatus('error', 'Logga in på Spotify igen')),
      volume: 0.8,
    });
    player.addListener('ready', async ({ device_id: id }) => {
      deviceId = id;
      let who = '';
      try {
        const me = await api('/me');
        who = me.display_name || me.id;
        if (me.product && me.product !== 'premium') {
          setStatus('error', 'Spotify-kontot behöver Premium');
          return;
        }
      } catch (e) { /* namnet är bara kosmetiskt */ }
      setStatus('ready', who ? `Spotify: ${who}` : 'Spotify är redo');
    });
    player.addListener('not_ready', () => setStatus('connecting', 'Spotify tappade anslutningen…'));
    player.addListener('initialization_error', ({ message }) => setStatus('error', `Webbläsaren kan inte spela Spotify (${message})`));
    player.addListener('authentication_error', () => {
      store(TOKEN_KEY, null);
      token = null;
      setStatus('error', 'Logga in på Spotify igen');
    });
    player.addListener('account_error', () => setStatus('error', 'Spotify-kontot behöver Premium'));
    player.addListener('playback_error', ({ message }) => console.warn('Spotify:', message));
    await player.connect();
  }

  // Webbläsare kräver ett klick innan ljud får spelas.
  window.addEventListener('pointerdown', () => { if (player && player.activateElement) player.activateElement(); });

  async function findTrack({ song, artist, spotifyId }) {
    if (spotifyId) return { uri: `spotify:track:${spotifyId}`, durationMs: null };
    const key = `${song}|${artist}`;
    if (searchCache.has(key)) return searchCache.get(key);
    const q = encodeURIComponent(`track:${song} artist:${artist}`);
    const data = await api(`/search?q=${q}&type=track&limit=5&market=from_token`);
    const items = (data && data.tracks && data.tracks.items) || [];
    const norm = (s) => s.toLocaleLowerCase('sv').replace(/[^a-z0-9åäöéü]/g, '');
    // Föredra en träff där artisten stämmer och som inte är en liveversion.
    const best =
      items.find((t) => t.artists.some((a) => norm(a.name) === norm(artist)) && !/live/i.test(t.name)) ||
      items.find((t) => t.artists.some((a) => norm(a.name) === norm(artist))) ||
      items[0];
    const result = best ? { uri: best.uri, durationMs: best.duration_ms } : null;
    searchCache.set(key, result);
    return result;
  }

  async function playSong(music, { fromStart = false } = {}) {
    if (!music || status.state !== 'ready' || !deviceId) return false;
    try {
      const track = await findTrack(music);
      if (!track) {
        console.warn('Hittade inte låten på Spotify:', music);
        return false;
      }
      const position = fromStart || (track.durationMs && track.durationMs < START_AT_MS * 2) ? 0 : START_AT_MS;
      await api(`/me/player/play?device_id=${deviceId}`, { method: 'PUT', body: JSON.stringify({ uris: [track.uri], position_ms: position }) });
      return true;
    } catch (e) {
      console.warn('Kunde inte spela låten:', e);
      return false;
    }
  }

  function pause() {
    if (player) player.pause().catch(() => {});
  }

  async function init(id) {
    clientId = id || null;
    if (!clientId) {
      setStatus('unavailable', 'Spotify är inte konfigurerat');
      return;
    }
    token = read(TOKEN_KEY);
    try {
      await handleRedirect();
    } catch (e) {
      setStatus('error', 'Spotify-inloggningen misslyckades');
      return;
    }
    if (!token) {
      setStatus('off', 'Spotify är inte inloggat');
      return;
    }
    try {
      await connectPlayer();
    } catch (e) {
      setStatus('error', 'Kunde inte ansluta till Spotify');
    }
  }

  window.SpotifyHost = {
    init,
    login,
    logout,
    playSong,
    pause,
    isReady: () => status.state === 'ready',
    status: () => status,
    onStatus: (fn) => { listeners.push(fn); fn(status); },
  };
})();
