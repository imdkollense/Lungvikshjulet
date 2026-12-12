/* Hjul, ljud och fyrverkerier för värdskärmen. Inga externa beroenden. */
(function () {
  // ---------------- Ljud (Web Audio) ----------------
  let ctx = null;
  function audio() {
    if (!ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC({ latencyHint: 'interactive' }); // kortast möjliga buffert (viktigt för karaokerösten)
    }
    if (ctx.state === 'suspended') ctx.resume();
    return ctx;
  }
  // Webbläsare kräver ett klick innan ljud får spelas.
  window.addEventListener('pointerdown', audio, { once: false });
  window.addEventListener('keydown', audio, { once: false });

  function tone(freq, start, dur, { type = 'sawtooth', gain = 0.12, attack = 0.02 } = {}) {
    const ac = audio();
    if (!ac) return;
    const t = ac.currentTime + start;
    const osc = ac.createOscillator();
    const g = ac.createGain();
    const filter = ac.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 2600;
    osc.type = type;
    osc.frequency.value = freq;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + attack);
    g.gain.setValueAtTime(gain, t + dur * 0.7);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    osc.connect(filter).connect(g).connect(ac.destination);
    osc.start(t);
    osc.stop(t + dur + 0.05);
  }

  const NOTE = { G4: 392, C5: 523.25, E5: 659.25, G5: 783.99, A5: 880, C6: 1046.5, F5: 698.46, D5: 587.33 };

  const sounds = {
    tick() { tone(1400, 0, 0.04, { type: 'square', gain: 0.05, attack: 0.002 }); },
    ding() { tone(NOTE.C6, 0, 0.5, { type: 'triangle', gain: 0.2 }); tone(NOTE.G5, 0.08, 0.6, { type: 'triangle', gain: 0.15 }); },
    correct() { [NOTE.C5, NOTE.E5, NOTE.G5].forEach((f, i) => tone(f, i * 0.09, 0.35, { type: 'triangle', gain: 0.18 })); },
    timeUp() { tone(220, 0, 0.5, { type: 'square', gain: 0.08 }); },
    fanfare() {
      // Ta-ta-ta-taaa, ta-ta-taaaa
      const seq = [
        [NOTE.G4, 0.0, 0.14], [NOTE.G4, 0.16, 0.14], [NOTE.G4, 0.32, 0.14], [NOTE.C5, 0.48, 0.7],
        [NOTE.G4, 1.25, 0.2], [NOTE.C5, 1.5, 0.2], [NOTE.E5, 1.75, 0.2], [NOTE.G5, 2.0, 1.4],
      ];
      for (const [f, s, d] of seq) {
        tone(f, s, d, { gain: 0.13 });
        tone(f * 2, s, d, { gain: 0.04 });
      }
      // Avslutande ackord
      [NOTE.C5, NOTE.E5, NOTE.G5, NOTE.C6].forEach((f) => tone(f, 2.0, 1.8, { type: 'triangle', gain: 0.07 }));
    },
    boom() {
      const ac = audio();
      if (!ac) return;
      const len = ac.sampleRate * 0.6;
      const buf = ac.createBuffer(1, len, ac.sampleRate);
      const data = buf.getChannelData(0);
      for (let i = 0; i < len; i += 1) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3);
      const src = ac.createBufferSource();
      src.buffer = buf;
      const filter = ac.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 500 + Math.random() * 900;
      const g = ac.createGain();
      g.gain.value = 0.25;
      src.connect(filter).connect(g).connect(ac.destination);
      src.start();
    },
  };

  // ---------------- Hjulet ----------------
  function createWheel(canvas) {
    let segments = [];
    let angle = 0; // radianer
    let anim = null;

    function resize() {
      const size = canvas.clientWidth * (window.devicePixelRatio || 1);
      if (canvas.width !== size) {
        canvas.width = size;
        canvas.height = size;
      }
    }

    function draw() {
      resize();
      const c = canvas.getContext('2d');
      const s = canvas.width;
      const r = s / 2;
      c.clearRect(0, 0, s, s);
      if (!segments.length) return;
      const seg = (Math.PI * 2) / segments.length;
      c.save();
      c.translate(r, r);
      for (let i = 0; i < segments.length; i += 1) {
        const a0 = angle + i * seg;
        c.beginPath();
        c.moveTo(0, 0);
        c.arc(0, 0, r * 0.96, a0, a0 + seg);
        c.closePath();
        c.fillStyle = segments[i].color;
        c.fill();
        c.lineWidth = s * 0.006;
        c.strokeStyle = 'rgba(255,255,255,0.85)';
        c.stroke();

        c.save();
        c.rotate(a0 + seg / 2);
        c.textAlign = 'right';
        c.textBaseline = 'middle';
        c.fillStyle = '#fff';
        c.shadowColor = 'rgba(0,0,0,0.45)';
        c.shadowBlur = s * 0.01;
        const label = `${segments[i].name} ${segments[i].emoji}`;
        let fontPx = Math.round(s * 0.045);
        c.font = `900 ${fontPx}px Nunito, system-ui, sans-serif`;
        // Krymp långa namn så att de inte når in i navet.
        const room = r * 0.7;
        const width = c.measureText(label).width;
        if (width > room) {
          fontPx = Math.floor((fontPx * room) / width);
          c.font = `900 ${fontPx}px Nunito, system-ui, sans-serif`;
        }
        c.fillText(label, r * 0.88, 0);
        c.restore();
      }
      // Ytterkant och nav
      c.beginPath();
      c.arc(0, 0, r * 0.96, 0, Math.PI * 2);
      c.lineWidth = s * 0.02;
      c.strokeStyle = '#ffd23f';
      c.stroke();
      c.beginPath();
      c.arc(0, 0, r * 0.12, 0, Math.PI * 2);
      c.fillStyle = '#12082b';
      c.fill();
      c.lineWidth = s * 0.012;
      c.stroke();
      c.restore();
    }

    function setSegments(list) {
      segments = list;
      draw();
    }

    // Vinkeln där segment i hamnar mitt under pilen (pilen pekar uppåt, -90°).
    function angleFor(i) {
      const seg = (Math.PI * 2) / segments.length;
      return -Math.PI / 2 - (i + 0.5) * seg;
    }

    function spinTo(index, durationMs, { onTick, onDone, jitter = 0 } = {}) {
      if (anim) cancelAnimationFrame(anim);
      const seg = (Math.PI * 2) / segments.length;
      const full = Math.PI * 2;
      const start = angle;
      let target = angleFor(index) + (jitter - 0.5) * seg * 0.7;
      // Minst 5 varv framåt
      while (target < start + full * 5) target += full;
      const t0 = performance.now();
      let lastSeg = Math.floor(start / seg);
      const ease = (t) => 1 - Math.pow(1 - t, 4);
      const step = (now) => {
        const t = Math.min(1, (now - t0) / durationMs);
        angle = start + (target - start) * ease(t);
        const cur = Math.floor(angle / seg);
        if (cur !== lastSeg) {
          lastSeg = cur;
          if (onTick) onTick();
        }
        draw();
        if (t < 1) anim = requestAnimationFrame(step);
        else {
          anim = null;
          angle %= full;
          if (onDone) onDone();
        }
      };
      anim = requestAnimationFrame(step);
    }

    function showIndex(index) {
      if (anim) cancelAnimationFrame(anim);
      anim = null;
      angle = angleFor(index);
      draw();
    }

    window.addEventListener('resize', draw);
    return { setSegments, spinTo, showIndex, draw, isSpinning: () => Boolean(anim) };
  }

  // ---------------- Fyrverkerier ----------------
  function createFireworks(canvas) {
    const c = canvas.getContext('2d');
    let rockets = [];
    let sparks = [];
    let running = false;
    let launchUntil = 0;
    let nextLaunch = 0;
    const colors = ['#ffd23f', '#ff5c8a', '#4dd0ff', '#7dff6b', '#c38bff', '#ff9f43', '#ffffff'];

    function resize() {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = window.innerWidth * dpr;
      canvas.height = window.innerHeight * dpr;
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function launch() {
      const w = window.innerWidth;
      const h = window.innerHeight;
      rockets.push({
        x: w * (0.1 + Math.random() * 0.8),
        y: h + 10,
        vx: (Math.random() - 0.5) * 2,
        vy: -(h * 0.016 + Math.random() * h * 0.006),
        color: colors[Math.floor(Math.random() * colors.length)],
        fuse: 40 + Math.random() * 25,
      });
    }

    function explode(r) {
      const n = 70 + Math.floor(Math.random() * 50);
      const power = 3 + Math.random() * 3;
      const second = colors[Math.floor(Math.random() * colors.length)];
      for (let i = 0; i < n; i += 1) {
        const a = (Math.PI * 2 * i) / n;
        const v = power * (0.5 + Math.random() * 0.6);
        sparks.push({ x: r.x, y: r.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: 1, decay: 0.008 + Math.random() * 0.01, color: Math.random() < 0.7 ? r.color : second });
      }
      sounds.boom();
    }

    function frame(now) {
      if (!running) return;
      c.globalCompositeOperation = 'destination-out';
      c.fillStyle = 'rgba(0,0,0,0.22)';
      c.fillRect(0, 0, window.innerWidth, window.innerHeight);
      c.globalCompositeOperation = 'lighter';

      if (now < launchUntil && now > nextLaunch) {
        launch();
        if (Math.random() < 0.35) launch();
        nextLaunch = now + 250 + Math.random() * 450;
      }

      rockets = rockets.filter((r) => {
        r.x += r.vx;
        r.y += r.vy;
        r.vy += 0.12;
        r.fuse -= 1;
        c.fillStyle = r.color;
        c.beginPath();
        c.arc(r.x, r.y, 2.5, 0, Math.PI * 2);
        c.fill();
        if (r.fuse <= 0 || r.vy >= 0) {
          explode(r);
          return false;
        }
        return true;
      });

      sparks = sparks.filter((s) => {
        s.x += s.vx;
        s.y += s.vy;
        s.vx *= 0.985;
        s.vy = s.vy * 0.985 + 0.05;
        s.life -= s.decay;
        if (s.life <= 0) return false;
        c.globalAlpha = Math.max(0, s.life);
        c.fillStyle = s.color;
        c.beginPath();
        c.arc(s.x, s.y, 2.2, 0, Math.PI * 2);
        c.fill();
        c.globalAlpha = 1;
        return true;
      });

      if (now > launchUntil && !rockets.length && !sparks.length) {
        running = false;
        c.clearRect(0, 0, window.innerWidth, window.innerHeight);
        return;
      }
      requestAnimationFrame(frame);
    }

    function start(durationMs = 15000) {
      resize();
      launchUntil = performance.now() + durationMs;
      nextLaunch = 0;
      if (!running) {
        running = true;
        requestAnimationFrame(frame);
      }
    }

    function stop() {
      launchUntil = 0;
    }

    window.addEventListener('resize', resize);
    return { start, stop };
  }

  window.Effects = { sounds, createWheel, createFireworks, unlockAudio: audio };
})();
