/* Karaoke: tonhöjdsanalys och poäng. Körs i mobilen (window.KaraokeScore) och i testerna (require).
 *
 * Mobilen vet inte vilka toner låten har, så poängen bygger på hur sången låter i sig:
 *  - Tonsäkerhet: hur nära varje hållen ton ligger en riktig halvton.
 *  - Stabilitet: hur stilla rösten ligger på tonen (inget fladder).
 *  - Tonart: hur väl tonerna passar i en och samma dur- eller mollskala.
 *  - Närvaro: hur stor del av låten du faktiskt sjunger.
 *  - Energi: hur tydligt rösten hörs över bakgrunden.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.KaraokeScore = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const clamp01 = (x) => Math.max(0, Math.min(1, x));

  const freqToMidi = (f) => 69 + 12 * Math.log2(f / 440);
  const midiToName = (m) => {
    const n = Math.round(m);
    return `${NOTE_NAMES[((n % 12) + 12) % 12]}${Math.floor(n / 12) - 1}`;
  };

  // McLeods tonhöjdsmetod (NSDF). Returnerar { freq, clarity } eller null.
  function detectPitch(buf, sampleRate, { minFreq = 70, maxFreq = 1100 } = {}) {
    const n = buf.length;
    const minLag = Math.max(2, Math.floor(sampleRate / maxFreq));
    const maxLag = Math.min(n - 2, Math.ceil(sampleRate / minFreq));
    if (maxLag <= minLag) return null;
    let mean = 0;
    for (let i = 0; i < n; i += 1) mean += buf[i];
    mean /= n;
    const x = new Float32Array(n);
    for (let i = 0; i < n; i += 1) x[i] = buf[i] - mean;
    const nsdf = new Float32Array(maxLag + 1);
    for (let tau = 0; tau <= maxLag; tau += 1) {
      let acf = 0;
      let m = 0;
      for (let i = 0; i < n - tau; i += 1) {
        acf += x[i] * x[i + tau];
        m += x[i] * x[i] + x[i + tau] * x[i + tau];
      }
      nsdf[tau] = m > 0 ? (2 * acf) / m : 0;
    }
    // Hitta topparna efter första nollgenomgången.
    const peaks = [];
    let tau = 1;
    while (tau < maxLag && nsdf[tau] > 0) tau += 1;
    while (tau < maxLag) {
      while (tau < maxLag && nsdf[tau] <= 0) tau += 1;
      let best = -1;
      let bestTau = -1;
      while (tau < maxLag && nsdf[tau] > 0) {
        if (nsdf[tau] > best) {
          best = nsdf[tau];
          bestTau = tau;
        }
        tau += 1;
      }
      if (bestTau > 0) peaks.push(bestTau);
    }
    if (!peaks.length) return null;
    const top = Math.max(...peaks.map((p) => nsdf[p]));
    const pick = peaks.find((p) => p >= minLag && nsdf[p] >= 0.9 * top);
    if (!pick) return null;
    // Parabelinterpolation runt toppen.
    const a = nsdf[pick - 1];
    const b = nsdf[pick];
    const c = nsdf[pick + 1] || 0;
    const denom = a - 2 * b + c;
    const shift = denom !== 0 ? (0.5 * (a - c)) / denom : 0;
    const period = pick + Math.max(-1, Math.min(1, shift));
    const freq = sampleRate / period;
    if (freq < minFreq || freq > maxFreq) return null;
    return { freq, clarity: b };
  }

  function rms(buf) {
    let s = 0;
    for (let i = 0; i < buf.length; i += 1) s += buf[i] * buf[i];
    return Math.sqrt(s / buf.length);
  }

  // Krumhansl–Kesslers tonartsprofiler.
  const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
  const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

  function correlation(a, b) {
    const n = a.length;
    const ma = a.reduce((s, v) => s + v, 0) / n;
    const mb = b.reduce((s, v) => s + v, 0) / n;
    let num = 0;
    let da = 0;
    let db = 0;
    for (let i = 0; i < n; i += 1) {
      num += (a[i] - ma) * (b[i] - mb);
      da += (a[i] - ma) ** 2;
      db += (b[i] - mb) ** 2;
    }
    return da > 0 && db > 0 ? num / Math.sqrt(da * db) : 0;
  }

  function bestKey(hist) {
    let best = { r: -1, key: null };
    for (let k = 0; k < 12; k += 1) {
      for (const [profile, kind] of [[MAJOR, 'dur'], [MINOR, 'moll']]) {
        const rotated = profile.map((_, i) => profile[(i - k + 12) % 12]);
        const r = correlation(hist, rotated);
        if (r > best.r) best = { r, key: `${NOTE_NAMES[k]}-${kind}` };
      }
    }
    return best;
  }

  const MIN_NOTE_FRAMES = 3;
  const NOTE_TOLERANCE = 0.6; // halvtoner från tonens median innan en ny ton börjar

  // Samlar ljudrutor och räknar fram poäng. Ett objekt per sånginsats.
  class Scorer {
    constructor() {
      this.notes = []; // färdiga toner: { midi, frames, jitter }
      this.current = null; // pågående ton
      this.playedMs = 0; // tid då låten spelats
      this.voicedMs = 0; // tid med sång
      this.energySum = 0; // summa av hur många dB rösten ligger över golvet
      this.energyFrames = 0;
    }

    // frame: { dt (ms sedan förra rutan), midi (null om ingen ton), aboveDb (rösten över bakgrunden) }
    add({ dt, midi, aboveDb = 0 }) {
      const ms = Math.max(0, Math.min(200, dt || 0));
      this.playedMs += ms;
      if (midi == null || !Number.isFinite(midi)) {
        this.closeNote();
        return;
      }
      this.voicedMs += ms;
      this.energySum += aboveDb;
      this.energyFrames += 1;
      const c = this.current;
      if (c && Math.abs(midi - median(c.values)) <= NOTE_TOLERANCE) {
        c.jitter += Math.abs(midi - c.values[c.values.length - 1]);
        c.values.push(midi);
      } else {
        this.closeNote();
        this.current = { values: [midi], jitter: 0 };
      }
    }

    closeNote() {
      const c = this.current;
      this.current = null;
      if (!c || c.values.length < MIN_NOTE_FRAMES) return;
      this.notes.push({ midi: median(c.values), frames: c.values.length, jitter: c.jitter / (c.values.length - 1) });
    }

    // Poäng 0–1000 och delbetyg 0–100.
    result() {
      const notes = this.current && this.current.values.length >= MIN_NOTE_FRAMES
        ? [...this.notes, { midi: median(this.current.values), frames: this.current.values.length, jitter: this.current.jitter / (this.current.values.length - 1) }]
        : this.notes;
      const totalFrames = notes.reduce((s, n) => s + n.frames, 0);

      // Tonsäkerhet. Hela rösten får ligga lite förskjuten (gemensam stämning), men varje ton ska sitta.
      let intonation = 0;
      let key = null;
      let keyFit = 0;
      let stability = 0;
      if (totalFrames > 0) {
        let sx = 0;
        let sy = 0;
        for (const n of notes) {
          const angle = 2 * Math.PI * (n.midi - Math.round(n.midi));
          sx += Math.cos(angle) * n.frames;
          sy += Math.sin(angle) * n.frames;
        }
        const offset = Math.atan2(sy, sx) / (2 * Math.PI);
        let raw = 0;
        let jitter = 0;
        const hist = new Array(12).fill(0);
        for (const n of notes) {
          const m = n.midi - offset;
          const dev = Math.abs(m - Math.round(m));
          raw += Math.exp(-((dev / 0.25) ** 2)) * n.frames;
          jitter += n.jitter * n.frames;
          hist[((Math.round(m) % 12) + 12) % 12] += n.frames;
        }
        raw /= totalFrames;
        jitter /= totalFrames;
        // Slumpmässiga toner ger runt 0,44. Riktigt säker sång ligger över 0,85.
        intonation = clamp01((raw - 0.44) / 0.41);
        stability = clamp01(1 - (jitter - 0.06) / 0.3);
        const k = bestKey(hist);
        key = k.key;
        // Få toner säger lite om tonarten. Väg mot mitten tills det finns ett tiotal.
        const certainty = clamp01(notes.length / 12);
        keyFit = clamp01((k.r - 0.35) / 0.45) * certainty + 0.5 * (1 - certainty);
        // Tonarten betyder bara något om tonerna sitter. Falska toner kan råka likna en skala.
        keyFit *= 0.5 + 0.5 * intonation;
      }
      const presenceRatio = this.playedMs > 0 ? this.voicedMs / this.playedMs : 0;
      const presence = clamp01(presenceRatio / 0.35);
      const energy = this.energyFrames ? clamp01((this.energySum / this.energyFrames - 3) / 15) : 0;
      // Tonsäkerhet och tonart väger tyngst: en stadig men falsk röst ska inte nå toppen.
      const quality = 0.4 * intonation + 0.3 * keyFit + 0.15 * stability + 0.15 * energy;
      const score = Math.round(1000 * presence * quality);
      const pct = (x) => Math.round(100 * x);
      return {
        score,
        parts: { tonsakerhet: pct(intonation), stabilitet: pct(stability), tonart: pct(keyFit), narvaro: pct(presence), energi: pct(energy) },
        key,
        notes: notes.length,
        seconds: Math.round(this.playedMs / 1000),
      };
    }
  }

  function median(values) {
    const s = [...values].sort((a, b) => a - b);
    const mid = s.length >> 1;
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
  }

  const RATINGS = [
    [850, '🌟', 'Superstjärna!'],
    [700, '🔥', 'Lysande!'],
    [550, '🎤', 'Riktigt bra!'],
    [400, '👍', 'Godkänt!'],
    [250, '💪', 'Modigt!'],
    [0, '🚿', 'Duschsångare'],
  ];
  const rating = (score) => {
    const [, emoji, text] = RATINGS.find(([min]) => score >= min);
    return { emoji, text };
  };

  const PART_LABELS = { tonsakerhet: 'Tonsäkerhet', stabilitet: 'Stabilitet', tonart: 'Tonart', narvaro: 'Närvaro', energi: 'Energi' };

  return { detectPitch, rms, freqToMidi, midiToName, Scorer, rating, PART_LABELS, bestKey };
});
