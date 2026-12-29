/**
 * Procedural Web Audio API soundscape for RMS Titanic sinking sequence.
 * Safe under strict browser autoplay policies; no external audio assets required.
 */
export function createSinkingAudio() {
  let ctx = null;
  let masterGain = null;
  let noiseBuffer = null;
  let windSource = null;
  let windGain = null;
  let ventSource = null;
  let ventGain = null;
  let muted = false;
  let active = false;
  let allowed = false; // browsers keep pages silent until the visitor has touched something
  let sea = null;

  const ensureCtx = () => {
    try {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) return null;
        ctx = new AC();
        masterGain = ctx.createGain();
        masterGain.gain.value = muted ? 0 : 0.42;
        masterGain.connect(ctx.destination);

        // Pre-build 3-second white noise buffer
        const len = ctx.sampleRate * 3;
        noiseBuffer = ctx.createBuffer(1, len, ctx.sampleRate);
        const data = noiseBuffer.getChannelData(0);
        for (let i = 0; i < len; i++) {
          data[i] = Math.random() * 2 - 1;
        }
      }
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }
      return ctx;
    } catch {
      return null;
    }
  };

  const makeNoise = (duration = 1.5, loop = false) => {
    if (!ctx || !noiseBuffer) return null;
    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;
    src.loop = loop;
    if (!loop) src.stop(ctx.currentTime + duration + 0.05);
    return src;
  };

  for (const type of ['keydown', 'pointerdown']) window.addEventListener(type, () => { allowed = true; }, { once: true });

  const loop = (type, freq, q) => {
    const src = makeNoise(3, true);
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.value = 0;
    src.connect(f);
    f.connect(g);
    g.connect(masterGain);
    src.start(0, Math.random() * 2);
    return g;
  };

  /** The sounds of a ship under way, all left running and only made louder or softer. */
  const startSea = () => {
    const s = { wash: loop('lowpass', 420, 0.3), hiss: loop('bandpass', 2300, 0.5), wind: loop('bandpass', 380, 0.8), vent: loop('bandpass', 1350, 0.55) };
    // Reciprocating engines: a deep hum that swells with every stroke
    s.hum = ctx.createOscillator();
    s.hum.type = 'triangle';
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 120;
    s.engine = ctx.createGain();
    s.engine.gain.value = 0;
    const beat = ctx.createGain();
    beat.gain.value = 0.55;
    s.stroke = ctx.createOscillator();
    const depth = ctx.createGain();
    depth.gain.value = 0.45;
    s.stroke.connect(depth);
    depth.connect(beat.gain);
    s.hum.connect(low);
    low.connect(beat);
    beat.connect(s.engine);
    s.engine.connect(masterGain);
    s.hum.start();
    s.stroke.start();
    return s;
  };

  return {
    /** Sea, engines and wind for the way she is going. `vent` is steam blowing off at the funnels. */
    underWay({ speed = 0, revs = 0, wind = 0, vent = 0 }) {
      if (!allowed || (muted && !sea)) return;
      try {
        if (!sea) {
          if (!ensureCtx()) return;
          sea = startSea();
        }
        const t = ctx.currentTime;
        const v = Math.min(2, Math.abs(speed) / 11);
        const r = Math.min(2, Math.abs(revs) / 11);
        const to = (p, value) => p.setTargetAtTime(value, t, 0.35);
        to(sea.wash.gain, 0.05 + 0.20 * v ** 1.4);
        to(sea.hiss.gain, 0.012 + 0.034 * v ** 1.8);
        to(sea.wind.gain, 0.10 * Math.min(1.4, wind / 18) ** 1.5);
        to(sea.vent.gain, 0.17 * vent);
        to(sea.engine.gain, r < 0.03 ? 0 : 0.10 + 0.13 * r);
        to(sea.hum.frequency, 34 + 15 * r);
        to(sea.stroke.frequency, 0.3 + 2.3 * r);
      } catch {}
    },

    /** One long blast of the funnel whistles: three deep notes and the rush of steam behind them. */
    playWhistle(length = 2.8) {
      if (muted || !allowed || !ensureCtx()) return;
      try {
        const t = ctx.currentTime;
        const out = ctx.createGain();
        out.gain.setValueAtTime(0.0001, t);
        out.gain.linearRampToValueAtTime(1, t + 0.28);
        out.gain.setValueAtTime(1, t + length - 0.35);
        out.gain.linearRampToValueAtTime(0.0001, t + length + 0.25);
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(380, t);
        lp.frequency.linearRampToValueAtTime(900, t + 0.4);
        lp.connect(out);
        out.connect(masterGain);
        for (const [freq, level] of [[110, 0.16], [138.6, 0.12], [164.8, 0.11], [220.6, 0.05]]) {
          for (const off of [-0.5, 0.45]) {
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(freq * 0.94 + off, t);
            osc.frequency.linearRampToValueAtTime(freq + off, t + 0.35);
            osc.frequency.setValueAtTime(freq + off, t + length - 0.3);
            osc.frequency.linearRampToValueAtTime(freq * 0.95 + off, t + length + 0.25);
            g.gain.value = level;
            osc.connect(g);
            g.connect(lp);
            osc.start(t);
            osc.stop(t + length + 0.3);
          }
        }
        const n = makeNoise(length + 0.3);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1700;
        bp.Q.value = 0.4;
        const ng = ctx.createGain();
        ng.gain.value = 0.045;
        n.connect(bp);
        bp.connect(ng);
        ng.connect(out);
        n.loop = true;
        n.start(t);
      } catch {}
    },

    isMuted() {
      return muted;
    },

    setMuted(flag) {
      muted = Boolean(flag);
      if (masterGain && ctx) {
        masterGain.gain.setTargetAtTime(muted ? 0 : 0.42, ctx.currentTime, 0.05);
      }
    },

    start() {
      const c = ensureCtx();
      active = true;
      if (!c) return;
      try {
        if (!windSource) {
          windSource = makeNoise(3.0, true);
          const filter = c.createBiquadFilter();
          filter.type = 'bandpass';
          filter.frequency.value = 320;
          filter.Q.value = 0.7;

          windGain = c.createGain();
          windGain.gain.value = 0.001;
          windGain.gain.setTargetAtTime(0.11, c.currentTime, 0.8);

          windSource.connect(filter);
          filter.connect(windGain);
          windGain.connect(masterGain);
          windSource.start();
        }
      } catch {
        // Ignore blocked audio
      }
    },

    stop() {
      active = false;
      if (!ctx) return;
      try {
        if (windGain) {
          windGain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.15);
        }
        if (windSource) {
          const old = windSource;
          windSource = null;
          setTimeout(() => {
            try { old.stop(); } catch {}
          }, 250);
        }
        if (ventGain) {
          ventGain.gain.setTargetAtTime(0.0001, ctx.currentTime, 0.12);
        }
        if (ventSource) {
          const oldV = ventSource;
          ventSource = null;
          ventGain = null;
          setTimeout(() => {
            try { oldV.stop(); } catch {}
          }, 220);
        }
      } catch {}
    },

    playSteamWhistle() {
      if (!active || muted || !ensureCtx()) return;
      try {
        const t = ctx.currentTime;
        for (const freq of [118, 148, 236]) {
          const osc = ctx.createOscillator();
          const g = ctx.createGain();
          osc.type = 'sawtooth';
          osc.frequency.setValueAtTime(freq, t);
          osc.frequency.linearRampToValueAtTime(freq * 0.985, t + 1.15);
          const lp = ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.value = 620;
          g.gain.setValueAtTime(0.001, t);
          g.gain.linearRampToValueAtTime(0.065, t + 0.12);
          g.gain.setValueAtTime(0.06, t + 0.9);
          g.gain.exponentialRampToValueAtTime(0.0008, t + 1.25);
          osc.connect(lp);
          lp.connect(g);
          g.connect(masterGain);
          osc.start(t);
          osc.stop(t + 1.3);
        }
      } catch {}
    },

    setSteamVentLevel(level = 0) {
      if (!active || !ctx) return;
      try {
        const lv = Math.max(0, Math.min(1, level));
        if (lv > 0.01 && !ventSource && ensureCtx()) {
          ventSource = makeNoise(3.0, true);
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.value = 1450;
          bp.Q.value = 0.65;
          ventGain = ctx.createGain();
          ventGain.gain.value = 0.001;
          ventSource.connect(bp);
          bp.connect(ventGain);
          ventGain.connect(masterGain);
          ventSource.start();
        }
        if (ventGain) {
          ventGain.gain.setTargetAtTime(lv * 0.19, ctx.currentTime, 0.25);
        }
      } catch {}
    },

    playRivetSnap() {
      if (!active || muted || !ensureCtx()) return;
      try {
        const t = ctx.currentTime;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'square';
        osc.frequency.setValueAtTime(640 + Math.random() * 240, t);
        osc.frequency.exponentialRampToValueAtTime(140, t + 0.18);
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 920;
        bp.Q.value = 4.0;
        g.gain.setValueAtTime(0.24, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.22);
        osc.connect(bp);
        bp.connect(g);
        g.connect(masterGain);
        osc.start(t);
        osc.stop(t + 0.24);
      } catch {}
    },

    playAirGeyser() {
      if (!active || muted || !ensureCtx()) return;
      try {
        const t = ctx.currentTime;
        const n = makeNoise(2.2);
        if (n) {
          const lp = ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.setValueAtTime(880, t);
          lp.frequency.exponentialRampToValueAtTime(180, t + 2.0);
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.01, t);
          g.gain.linearRampToValueAtTime(0.38, t + 0.22);
          g.gain.exponentialRampToValueAtTime(0.001, t + 2.1);
          n.connect(lp);
          lp.connect(g);
          g.connect(masterGain);
          n.start(t);
        }
      } catch {}
    },

    playTelegraphBell() {
      if (!active || muted || !ensureCtx()) return;
      try {
        const t = ctx.currentTime;
        for (const offset of [0, 0.24]) {
          for (const freq of [980, 1465, 2210]) {
            const osc = ctx.createOscillator();
            const g = ctx.createGain();
            osc.type = 'sine';
            osc.frequency.setValueAtTime(freq, t + offset);
            g.gain.setValueAtTime(0.06, t + offset);
            g.gain.exponentialRampToValueAtTime(0.0008, t + offset + 0.55);
            osc.connect(g);
            g.connect(masterGain);
            osc.start(t + offset);
            osc.stop(t + offset + 0.6);
          }
        }
      } catch {}
    },

    playIceImpact() {
      if (!active || muted || !ensureCtx()) return;
      try {
        const t = ctx.currentTime;
        // Deep hull thud
        const osc = ctx.createOscillator();
        const og = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(95, t);
        osc.frequency.exponentialRampToValueAtTime(28, t + 1.4);
        og.gain.setValueAtTime(0.65, t);
        og.gain.exponentialRampToValueAtTime(0.001, t + 1.5);
        osc.connect(og);
        og.connect(masterGain);
        osc.start(t);
        osc.stop(t + 1.55);

        // Grinding steel & ice screech
        const n = makeNoise(2.6);
        if (n) {
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(720, t);
          bp.frequency.linearRampToValueAtTime(340, t + 2.4);
          bp.Q.value = 3.2;

          const ng = ctx.createGain();
          ng.gain.setValueAtTime(0.01, t);
          ng.gain.linearRampToValueAtTime(0.45, t + 0.15);
          ng.gain.exponentialRampToValueAtTime(0.001, t + 2.5);

          n.connect(bp);
          bp.connect(ng);
          ng.connect(masterGain);
          n.start(t);
        }
      } catch {}
    },

    playRocketLaunch() {
      if (!active || muted || !ensureCtx()) return;
      try {
        const t = ctx.currentTime;
        const n = makeNoise(1.4);
        if (n) {
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(600, t);
          bp.frequency.exponentialRampToValueAtTime(1900, t + 1.2);
          bp.Q.value = 2.6;
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.14, t);
          g.gain.exponentialRampToValueAtTime(0.001, t + 1.35);
          n.connect(bp);
          bp.connect(g);
          g.connect(masterGain);
          n.start(t);
        }

        // Delayed airburst pop at ~1.55s
        const popT = t + 1.55;
        const pop = makeNoise(0.5);
        if (pop) {
          const lp = ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.setValueAtTime(900, popT);
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.32, popT);
          g.gain.exponentialRampToValueAtTime(0.001, popT + 0.45);
          pop.connect(lp);
          lp.connect(g);
          g.connect(masterGain);
          pop.start(popT);
        }
      } catch {}
    },

    playFunnelCollapse() {
      if (!active || muted || !ensureCtx()) return;
      try {
        const t = ctx.currentTime;
        // Metal snap + heavy water splash roar
        const osc = ctx.createOscillator();
        const og = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(125, t);
        osc.frequency.exponentialRampToValueAtTime(36, t + 1.1);
        og.gain.setValueAtTime(0.22, t);
        og.gain.exponentialRampToValueAtTime(0.001, t + 1.2);
        osc.connect(og);
        og.connect(masterGain);
        osc.start(t);
        osc.stop(t + 1.25);

        const splashT = t + 0.9;
        const n = makeNoise(2.0);
        if (n) {
          const lp = ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.setValueAtTime(1200, splashT);
          lp.frequency.exponentialRampToValueAtTime(260, splashT + 1.8);
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(0.4, splashT);
          ng.gain.exponentialRampToValueAtTime(0.001, splashT + 1.9);
          n.connect(lp);
          lp.connect(ng);
          ng.connect(masterGain);
          n.start(splashT);
        }
      } catch {}
    },

    playHullGroan(intensity = 0.7) {
      if (!active || muted || !ensureCtx()) return;
      try {
        const t = ctx.currentTime;
        const osc = ctx.createOscillator();
        const g = ctx.createGain();
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(52, t);
        osc.frequency.linearRampToValueAtTime(38, t + 2.2);

        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 180;

        g.gain.setValueAtTime(0.001, t);
        g.gain.linearRampToValueAtTime(0.18 * intensity, t + 0.6);
        g.gain.exponentialRampToValueAtTime(0.001, t + 2.4);

        osc.connect(lp);
        lp.connect(g);
        g.connect(masterGain);
        osc.start(t);
        osc.stop(t + 2.5);
      } catch {}
    },

    playHullBreak() {
      if (!active || muted || !ensureCtx()) return;
      try {
        const t = ctx.currentTime;
        const osc = ctx.createOscillator();
        const og = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(110, t);
        osc.frequency.exponentialRampToValueAtTime(22, t + 2.2);
        og.gain.setValueAtTime(0.85, t);
        og.gain.exponentialRampToValueAtTime(0.001, t + 2.3);
        osc.connect(og);
        og.connect(masterGain);
        osc.start(t);
        osc.stop(t + 2.35);

        const n = makeNoise(2.8);
        if (n) {
          const bp = ctx.createBiquadFilter();
          bp.type = 'lowpass';
          bp.frequency.setValueAtTime(1800, t);
          bp.frequency.exponentialRampToValueAtTime(160, t + 2.7);
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(0.58, t);
          ng.gain.exponentialRampToValueAtTime(0.001, t + 2.75);
          n.connect(bp);
          bp.connect(ng);
          ng.connect(masterGain);
          n.start(t);
        }
      } catch {}
    },

    playFinalPlunge() {
      if (!active || muted || !ensureCtx()) return;
      try {
        const t = ctx.currentTime;
        const n = makeNoise(2.9);
        if (n) {
          const lp = ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.setValueAtTime(650, t);
          lp.frequency.exponentialRampToValueAtTime(140, t + 2.8);
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.02, t);
          g.gain.linearRampToValueAtTime(0.45, t + 0.5);
          g.gain.exponentialRampToValueAtTime(0.001, t + 2.85);
          n.connect(lp);
          lp.connect(g);
          g.connect(masterGain);
          n.start(t);
        }
      } catch {}
    },
  };
}
