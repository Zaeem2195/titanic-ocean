import * as THREE from 'three';

function createRng(seed = 1912) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  return c;
}

function configureTex(canvas, { srgb = false, repeat = true, anisotropy = 8 } = {}) {
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.wrapS = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Sobel filter converting a grayscale height canvas into a tangent-space normal-map canvas.
 */
export function heightToNormal(heightCanvas, strength = 2.0) {
  const w = heightCanvas.width;
  const h = heightCanvas.height;
  const srcCtx = heightCanvas.getContext('2d');
  const src = srcCtx.getImageData(0, 0, w, h).data;

  const outCanvas = makeCanvas(w, h);
  const outCtx = outCanvas.getContext('2d');
  const outImg = outCtx.createImageData(w, h);
  const dst = outImg.data;

  for (let y = 0; y < h; y++) {
    const ym = (y - 1 + h) % h;
    const yp = (y + 1) % h;
    const rowM = ym * w;
    const row0 = y * w;
    const rowP = yp * w;

    for (let x = 0; x < w; x++) {
      const xm = (x - 1 + w) % w;
      const xp = (x + 1) % w;

      const tl = src[(rowM + xm) * 4] / 255;
      const t  = src[(rowM + x)  * 4] / 255;
      const tr = src[(rowM + xp) * 4] / 255;
      const l  = src[(row0 + xm) * 4] / 255;
      const r  = src[(row0 + xp) * 4] / 255;
      const bl = src[(rowP + xm) * 4] / 255;
      const b  = src[(rowP + x)  * 4] / 255;
      const br = src[(rowP + xp) * 4] / 255;

      const dx = (tr + 2 * r + br) - (tl + 2 * l + bl);
      const dy = (bl + 2 * b + br) - (tl + 2 * t + tr);

      let nx = -dx * strength;
      let ny = -dy * strength;
      let nz = 1.0;
      const invLen = 1.0 / Math.sqrt(nx * nx + ny * ny + nz * nz);
      nx *= invLen;
      ny *= invLen;
      nz *= invLen;

      const idx = (row0 + x) * 4;
      dst[idx] = Math.round((nx * 0.5 + 0.5) * 255);
      dst[idx + 1] = Math.round((ny * 0.5 + 0.5) * 255);
      dst[idx + 2] = Math.round((nz * 0.5 + 0.5) * 255);
      dst[idx + 3] = 255;
    }
  }

  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

/**
 * Hull plating albedo, normal (plate seams + rivets), and roughness textures.
 * One tile = 18m (u) x 9m (v).
 */
export function makeHullTextures(anisotropy = 8) {
  const W = 2048;
  const H = 1024;
  const rng = createRng(191204);

  // 1. Albedo (near-white multiplied with vertex colors)
  const albedoC = makeCanvas(W, H);
  const actx = albedoC.getContext('2d');
  actx.fillStyle = '#f3f4f5';
  actx.fillRect(0, 0, W, H);

  // Low-frequency blotches (3-8% variation)
  for (let i = 0; i < 240; i++) {
    const x = rng() * W;
    const y = rng() * H;
    const rad = 40 + rng() * 140;
    const dark = Math.floor(228 + rng() * 20);
    const g = actx.createRadialGradient(x, y, 0, x, y, rad);
    g.addColorStop(0, `rgba(${dark}, ${dark}, ${dark}, 0.14)`);
    g.addColorStop(1, 'rgba(240, 240, 240, 0)');
    actx.fillStyle = g;
    actx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
  }

  // Vertical grime, salt streaks & subtle rust runs
  for (let i = 0; i < 240; i++) {
    const x = rng() * W;
    const y = rng() * H;
    const len = 35 + rng() * 200;
    const w = 1.5 + rng() * 5.5;
    const mode = rng();
    if (mode < 0.24) {
      actx.fillStyle = `rgba(145, 82, 42, ${0.07 + rng() * 0.09})`;
    } else if (mode < 0.5) {
      actx.fillStyle = `rgba(235, 240, 245, ${0.05 + rng() * 0.07})`;
    } else {
      actx.fillStyle = `rgba(190, 196, 202, ${0.08 + rng() * 0.1})`;
    }
    actx.fillRect(x, y, w, len);
  }

  // 2. Height map -> normal map (strakes every 1.8m => 5 rows, butt joints every 9m => 2 cols)
  const heightC = makeCanvas(W, H);
  const hctx = heightC.getContext('2d');
  hctx.fillStyle = '#808080';
  hctx.fillRect(0, 0, W, H);

  const numStrakes = 5;
  const strakeH = H / numStrakes; // ~204.8 px (= 1.8m)
  const buttW = W / 2;            // 1024 px (= 9m)
  const rivetStep = (0.25 / 18) * W; // ~28.44 px

  for (let s = 0; s < numStrakes; s++) {
    const yTop = s * strakeH;
    // Slight alternating lap-strake height step
    const plateVal = s % 2 === 0 ? 136 : 122;
    hctx.fillStyle = `rgb(${plateVal}, ${plateVal}, ${plateVal})`;
    hctx.fillRect(0, yTop + 3, W, strakeH - 3);

    // Horizontal strake seam groove
    hctx.fillStyle = '#525252';
    hctx.fillRect(0, yTop, W, 3);
    hctx.fillStyle = '#a4a4a4';
    hctx.fillRect(0, yTop + 3, W, 2);

    // Subtle shading under horizontal seam on albedo
    actx.fillStyle = 'rgba(120, 120, 120, 0.08)';
    actx.fillRect(0, yTop, W, 3);

    // Staggered vertical butt joints
    const offset = (s % 2) * (buttW * 0.5);
    for (let b = 0; b < 2; b++) {
      const bx = (b * buttW + offset) % W;
      hctx.fillStyle = '#565656';
      hctx.fillRect(bx, yTop, 3, strakeH);
      actx.fillStyle = 'rgba(130, 130, 130, 0.07)';
      actx.fillRect(bx, yTop, 2, strakeH);

      // Vertical rivet rows on both sides of butt joint
      hctx.fillStyle = '#d4d4d4';
      for (let ry = yTop + 14; ry < yTop + strakeH - 10; ry += rivetStep) {
        for (const dx of [-8, 10]) {
          hctx.beginPath();
          hctx.arc((bx + dx + W) % W, ry, 2.0, 0, Math.PI * 2);
          hctx.fill();
        }
      }
    }

    // Horizontal rivet rows above & below strake seam
    hctx.fillStyle = '#d2d2d2';
    for (let rx = 8; rx < W; rx += rivetStep) {
      for (const dy of [10, strakeH - 9]) {
        hctx.beginPath();
        hctx.arc(rx, yTop + dy, 2.0, 0, Math.PI * 2);
        hctx.fill();
      }
    }
  }

  const normalC = heightToNormal(heightC, 2.6);

  // 3. Roughness (0.35 - 0.6 => 90 - 153)
  const roughC = makeCanvas(W, H);
  const rctx = roughC.getContext('2d');
  rctx.fillStyle = 'rgb(118, 118, 118)';
  rctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 400; i++) {
    const v = Math.floor(92 + rng() * 60);
    rctx.fillStyle = `rgba(${v}, ${v}, ${v}, 0.25)`;
    const rx = rng() * W;
    const ry = rng() * H;
    rctx.fillRect(rx, ry, 20 + rng() * 90, 8 + rng() * 36);
  }

  return {
    map: configureTex(albedoC, { srgb: true, anisotropy }),
    normalMap: configureTex(normalC, { srgb: false, anisotropy }),
    roughnessMap: configureTex(roughC, { srgb: false, anisotropy }),
  };
}

/**
 * Lighter plating normal map for white superstructure and funnels (1024x1024).
 */
export function makePlatingNormal(anisotropy = 8) {
  const S = 1024;
  const heightC = makeCanvas(S, S);
  const ctx = heightC.getContext('2d');
  ctx.fillStyle = '#808080';
  ctx.fillRect(0, 0, S, S);

  const rows = 8;
  const rowH = S / rows;
  for (let r = 0; r < rows; r++) {
    const y = r * rowH;
    ctx.fillStyle = '#686868';
    ctx.fillRect(0, y, S, 2);
    const off = (r % 2) * (S / 4);
    for (let c = 0; c < 4; c++) {
      const x = (c * (S / 4) + off) % S;
      ctx.fillStyle = '#6c6c6c';
      ctx.fillRect(x, y, 2, rowH);
    }
  }

  return configureTex(heightToNormal(heightC, 1.3), { srgb: false, anisotropy });
}

/**
 * Holystoned teak planking along x (0.15m wide, one tile = 12m x 6m).
 */
export function makeDeckTextures(anisotropy = 8) {
  const W = 2048;
  const H = 1024;
  const rng = createRng(191208);
  const layer = (fill) => {
    const c = makeCanvas(W, H);
    const x = c.getContext('2d');
    x.fillStyle = fill;
    x.fillRect(0, 0, W, H);
    return [c, x];
  };
  const [albedoC, a] = layer('#cdbb9b');
  const [heightC, h] = layer('#929292');
  const [roughC, r] = layer('rgb(205, 205, 205)');

  const planks = 40; // 6m / 0.15m
  const pH = H / planks;
  const segW = W / 2;

  for (let p = 0; p < planks; p++) {
    const y = p * pH;
    const stagger = (p * 743) % W;
    for (let b = 0; b < 3; b++) {
      const x0 = b * segW - (stagger % segW);
      // Scrubbed teak bleaches to a pale silvery straw, every plank a little different
      const tone = (rng() - 0.5) * 24;
      const grey = rng() * 0.5;
      const mix = (v, g) => Math.round(Math.min(255, v + (g - v) * grey + tone));
      a.fillStyle = `rgb(${mix(212, 200)}, ${mix(190, 191)}, ${mix(154, 174)})`;
      a.fillRect(x0, y, segW, pH);
      const rv = Math.round(188 + rng() * 40);
      r.fillStyle = `rgb(${rv}, ${rv}, ${rv})`;
      r.fillRect(x0, y, segW, pH);
      a.fillStyle = 'rgba(70, 56, 40, 0.55)';
      a.fillRect(x0, y, 2, pH);
      h.fillStyle = '#6c6c6c';
      h.fillRect(x0, y, 2, pH);
    }
    // Long fine grain
    for (let k = 0; k < 26; k++) {
      a.fillStyle = `rgba(${rng() < 0.6 ? '112, 86, 56' : '236, 220, 192'}, ${0.04 + rng() * 0.08})`;
      a.fillRect(rng() * W, y + rng() * pH, 60 + rng() * 420, 0.8 + rng());
    }
    // Pitch caulking, narrow enough to melt into the wood with distance
    a.fillStyle = 'rgba(58, 47, 35, 0.62)';
    a.fillRect(0, y, W, 1.4);
    h.fillStyle = '#686868';
    h.fillRect(0, y, W, 2);
  }

  // Footworn paths, damp patches and old stains break up the grid
  for (let i = 0; i < 70; i++) {
    const x = rng() * W;
    const y = rng() * H;
    const rad = 60 + rng() * 260;
    const dark = rng() < 0.5;
    for (const [ctx, col] of [[a, dark ? '96, 78, 58' : '232, 220, 198'], [r, dark ? '120, 120, 120' : '235, 235, 235']]) {
      const g = ctx.createRadialGradient(x, y, 0, x, y, rad);
      g.addColorStop(0, `rgba(${col}, ${0.10 + rng() * 0.08})`);
      g.addColorStop(1, `rgba(${col}, 0)`);
      ctx.fillStyle = g;
      ctx.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    }
  }

  return {
    map: configureTex(albedoC, { srgb: true, anisotropy: Math.max(anisotropy, 16) }),
    normalMap: configureTex(heightToNormal(heightC, 1.0), { srgb: false, anisotropy }),
    roughnessMap: configureTex(roughC, { srgb: false, anisotropy }),
  };
}

/**
 * Funnel shell: riveted steel strakes under White Star buff, streaked with soot and rain.
 * u runs around the funnel (about 20m), v up its 17.5m of buff paint.
 */
export function makeFunnelTextures(anisotropy = 8) {
  const S = 2048;
  const rng = createRng(191211);
  const c = makeCanvas(S, S);
  const a = c.getContext('2d');
  const hc = makeCanvas(S, S);
  const h = hc.getContext('2d');

  const grad = a.createLinearGradient(0, 0, 0, S);
  grad.addColorStop(0.0, '#a78359');
  grad.addColorStop(0.10, '#c09a69');
  grad.addColorStop(0.45, '#cba574');
  grad.addColorStop(1.0, '#c39c6b');
  a.fillStyle = grad;
  a.fillRect(0, 0, S, S);
  h.fillStyle = '#808080';
  h.fillRect(0, 0, S, S);

  const rows = 9;
  const cols = 8;
  const rh = S / rows;
  const cw = S / cols;
  for (let r = 0; r < rows; r++) {
    const y = r * rh;
    for (let k = -1; k < cols; k++) {
      const x = k * cw + (r % 2) * cw * 0.5;
      const t = Math.round((rng() - 0.5) * 22);
      a.fillStyle = t > 0 ? `rgba(255, 226, 178, ${t / 170})` : `rgba(84, 58, 32, ${-t / 170})`;
      a.fillRect(x, y, cw, rh);
      const v = 122 + Math.round(rng() * 10);
      h.fillStyle = `rgb(${v}, ${v}, ${v})`;
      h.fillRect(x, y, cw, rh);
      h.fillStyle = '#6a6a6a';
      h.fillRect(x, y, 3, rh);
      a.fillStyle = 'rgba(70, 48, 28, 0.16)';
      a.fillRect(x, y, 2, rh);
      h.fillStyle = '#c4c4c4';
      for (let ry = y + 9; ry < y + rh - 4; ry += 13) {
        h.fillRect(x - 9, ry, 4, 4);
        h.fillRect(x + 9, ry, 4, 4);
      }
    }
    h.fillStyle = '#626262';
    h.fillRect(0, y, S, 4);
    a.fillStyle = 'rgba(70, 48, 28, 0.22)';
    a.fillRect(0, y, S, 3);
    h.fillStyle = '#c4c4c4';
    for (let rx = 4; rx < S; rx += 13) {
      h.fillRect(rx, y + 10, 4, 4);
      h.fillRect(rx, y - 10, 4, 4);
    }
  }

  // Soft-edged runs of soot and rainwater, strongest below the black top
  for (let i = 0; i < 260; i++) {
    const x = rng() * S;
    const y = Math.pow(rng(), 1.8) * S * 0.75;
    const len = 160 + rng() * 760;
    const w = 6 + rng() * 34;
    const rust = rng() < 0.16;
    const al = 0.03 + rng() * 0.07;
    const steps = 5;
    for (let k = 0; k < steps; k++) {
      const ww = w * (1 - k / steps);
      const g = a.createLinearGradient(0, y, 0, y + len);
      const col = rust ? '122, 62, 26' : '48, 38, 30';
      g.addColorStop(0, `rgba(${col}, 0)`);
      g.addColorStop(0.12, `rgba(${col}, ${al / 2})`);
      g.addColorStop(1, `rgba(${col}, 0)`);
      a.fillStyle = g;
      a.fillRect(x - ww / 2, y, ww, len);
    }
  }
  const soot = a.createLinearGradient(0, 0, 0, S * 0.24);
  soot.addColorStop(0, 'rgba(30, 24, 20, 0.42)');
  soot.addColorStop(1, 'rgba(30, 24, 20, 0)');
  a.fillStyle = soot;
  a.fillRect(0, 0, S, S * 0.24);

  return {
    map: configureTex(c, { srgb: true, anisotropy }),
    normalMap: configureTex(heightToNormal(hc, 1.6), { srgb: false, anisotropy }),
  };
}

/**
 * What you see through a lit or dark port: glass set back in the shell, shadowed by its rim,
 * with a glimpse of cabin behind. Returns albedo and emissive maps.
 */
export function makePortholeTextures() {
  const S = 128;
  const day = makeCanvas(S, S);
  const d = day.getContext('2d');
  const lit = makeCanvas(S, S);
  const e = lit.getContext('2d');
  const half = S / 2;

  // Glass: sky caught low, ceiling dark, a hard shadow under the upper rim
  let g = d.createLinearGradient(0, 0, 0, S);
  g.addColorStop(0, '#040506');
  g.addColorStop(0.45, '#12181d');
  g.addColorStop(1, '#3a444b');
  d.fillStyle = g;
  d.fillRect(0, 0, S, S);
  d.strokeStyle = 'rgba(214, 222, 228, 0.28)';
  d.lineWidth = 3;
  d.beginPath();
  d.arc(half, half, half * 0.72, 0.35, 1.5);
  d.stroke();

  // Cabin light: lamp glow above, darker bunk line below, curtain at one side
  e.fillStyle = '#000';
  e.fillRect(0, 0, S, S);
  g = e.createRadialGradient(half * 1.1, half * 0.75, 2, half, half, half);
  g.addColorStop(0, '#ffffff');
  g.addColorStop(0.35, '#b4a48c');
  g.addColorStop(0.75, '#5c4e3c');
  g.addColorStop(1, '#0a0806');
  e.fillStyle = g;
  e.beginPath();
  e.arc(half, half, half, 0, Math.PI * 2);
  e.fill();
  e.fillStyle = 'rgba(0, 0, 0, 0.45)';
  e.fillRect(0, S * 0.66, S, S * 0.34);
  e.fillStyle = 'rgba(30, 12, 4, 0.5)';
  e.fillRect(0, 0, S * 0.26, S);
  return {
    map: configureTex(day, { srgb: true, repeat: false }),
    emissiveMap: configureTex(lit, { srgb: true, repeat: false }),
  };
}

/**
 * Tiling weather mask for white paint: R = vertical rain and rust runs, G = broad staining, B = fine speckle.
 */
export function makeWeatherTexture(anisotropy = 8) {
  const S = 1024;
  const rng = createRng(190909);
  const chans = [0, 1, 2].map(() => {
    const c = makeCanvas(S, S);
    const x = c.getContext('2d');
    x.fillStyle = '#000';
    x.fillRect(0, 0, S, S);
    return [c, x];
  });
  const wrap = (x, w, draw) => {
    draw(x);
    if (x + w > S) draw(x - S);
    if (x - w < 0) draw(x + S);
  };
  const [, r] = chans[0];
  for (let i = 0; i < 520; i++) {
    const w = 1.5 + rng() * rng() * 16;
    const y = rng() * S;
    const len = 60 + rng() * 420;
    const al = 0.08 + rng() * 0.26;
    wrap(rng() * S, w, (x) => {
      for (const oy of [0, -S]) {
        const g = r.createLinearGradient(0, y + oy, 0, y + oy + len);
        g.addColorStop(0, `rgba(255,255,255,${al})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        r.fillStyle = g;
        r.fillRect(x, y + oy, w, len);
      }
    });
  }
  const [, s] = chans[1];
  for (let i = 0; i < 260; i++) {
    const rad = 30 + rng() * 170;
    const y = rng() * S;
    const al = 0.05 + rng() * 0.16;
    wrap(rng() * S, rad, (x) => {
      for (const oy of [-S, 0, S]) {
        const g = s.createRadialGradient(x, y + oy, 0, x, y + oy, rad);
        g.addColorStop(0, `rgba(255,255,255,${al})`);
        g.addColorStop(1, 'rgba(255,255,255,0)');
        s.fillStyle = g;
        s.fillRect(x - rad, y + oy - rad, rad * 2, rad * 2);
      }
    });
  }
  const [, b] = chans[2];
  for (let i = 0; i < 2600; i++) {
    b.fillStyle = `rgba(255,255,255,${0.1 + rng() * 0.6})`;
    const z = 0.8 + rng() * rng() * 4;
    b.fillRect(rng() * S, rng() * S, z, z);
  }

  const out = makeCanvas(S, S);
  const ox = out.getContext('2d');
  const img = ox.createImageData(S, S);
  chans.forEach(([, x], k) => {
    const src = x.getImageData(0, 0, S, S).data;
    for (let i = 0; i < src.length; i += 4) img.data[i + k] = src[i];
  });
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
  ox.putImageData(img, 0, 0);
  return configureTex(out, { srgb: false, anisotropy });
}

/**
 * Superstructure cladding (2048x512): framed windows with reflective glass, curtains, teak doors,
 * weathering, and matching emissive, roughness and normal maps.
 */
export function makeWindowTextures(anisotropy = 8) {
  const W = 2048;
  const H = 512;
  const rng = createRng(1912);
  const layer = (fill) => {
    const c = makeCanvas(W, H);
    const x = c.getContext('2d');
    x.fillStyle = fill;
    x.fillRect(0, 0, W, H);
    return [c, x];
  };
  const [diffC, d] = layer('#e9e5db');
  const [emC, e] = layer('#000000');
  const [roughC, r] = layer('#909090');
  const [heightC, h] = layer('#808080');

  // Plating seams, cornice and kick strip
  for (let x = 0; x < W; x += 256) {
    h.fillStyle = '#6e6e6e';
    h.fillRect(x, 0, 2, H);
    d.fillStyle = 'rgba(90,84,74,0.16)';
    d.fillRect(x, 0, 2, H);
  }
  h.fillStyle = '#b8b8b8';
  h.fillRect(0, 0, W, 22);
  h.fillRect(0, H - 26, W, 26);
  d.fillStyle = '#d8d2c5';
  d.fillRect(0, 22, W, 5);
  d.fillStyle = 'rgba(86,72,54,0.22)';
  d.fillRect(0, H - 26, W, 26);

  const box = (x, y, w, hh, rad, ctx, fill) => {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.roundRect(x, y, w, hh, rad);
    ctx.fill();
  };

  // Paired sashes of two sizes with bare plating between, and the occasional teak door
  const bays = ['w', 'n', 'n', 'w', '-', 'n', 'n', 'd', '-', 'w', 'w', 'n', '-', 'n', 'w', 'n', 'n', '-', 'd', 'w', 'n', 'n'];
  const widths = { w: 82, n: 50, d: 62, '-': 58 };
  const gapPx = (W - bays.reduce((sum, b) => sum + widths[b], 0)) / bays.length;
  let cursor = gapPx / 2;
  for (const bay of bays) {
    const w = widths[bay];
    const x = Math.round(cursor);
    cursor += w + gapPx;
    if (bay === '-') {
      // Blank plate with a vent grille or a fire bucket hook
      if (rng() < 0.6) {
        for (let k = 0; k < 6; k++) {
          d.fillStyle = 'rgba(58,54,48,0.7)';
          d.fillRect(x + 12, 160 + k * 9, w - 24, 4);
          h.fillStyle = '#505050';
          h.fillRect(x + 12, 160 + k * 9, w - 24, 4);
        }
      }
      continue;
    }
    const door = bay === 'd';
    const y = door ? 112 : 124;
    const hh = door ? H - 26 - y : 204;

    box(x - 9, y - 9, w + 18, hh + 18, 9, d, '#d3ccbf');
    box(x - 9, y - 9, w + 18, hh + 18, 9, h, '#b8b8b8');
    box(x, y, w, hh, 6, h, '#3a3a3a');

    if (door) {
      box(x, y, w, hh, 6, d, '#55351f');
      d.fillStyle = 'rgba(20,10,4,0.45)';
      d.fillRect(x + 8, y + 116, w - 16, 5);
      d.fillRect(x + 8, y + 196, w - 16, 5);
      box(x + 9, y + 14, w - 18, 88, 4, d, '#10161b');
      box(x + 9, y + 14, w - 18, 88, 4, r, '#121212');
      d.fillStyle = '#b8923c';
      d.fillRect(x + w - 12, y + 150, 5, 12);
      continue;
    }

    // Room behind the glass: dark ceiling, a paler far wall, furniture in silhouette
    const g = d.createLinearGradient(0, y, 0, y + hh);
    g.addColorStop(0, '#07090b');
    g.addColorStop(0.4, '#161a1d');
    g.addColorStop(0.72, '#23262a');
    g.addColorStop(1, '#0d0f11');
    box(x, y, w, hh, 6, d, g);
    box(x, y, w, hh, 6, r, '#0c0c0c');

    const lit = rng() < 0.5;
    if (lit) {
      const base = rng() < 0.5 ? [255, 192, 124] : [255, 168, 92];
      const lv = 0.35 + rng() * 0.65;
      const lx = x + w * (0.25 + rng() * 0.5);
      const ly = y + hh * (0.22 + rng() * 0.2);
      const lg = e.createRadialGradient(lx, ly, 3, lx, ly, hh * 0.85);
      const tone = (f) => `rgb(${base.map((v) => Math.round(v * lv * f)).join(',')})`;
      lg.addColorStop(0, tone(1));
      lg.addColorStop(0.16, tone(0.62));
      lg.addColorStop(1, tone(0.16));
      box(x + 2, y + 2, w - 4, hh - 4, 5, e, lg);
      // Chair backs, a lampshade, someone's shoulder
      e.fillStyle = 'rgba(10,5,2,0.72)';
      for (let k = 0; k < 2; k++) {
        const fw = w * (0.2 + rng() * 0.3);
        const fh = hh * (0.14 + rng() * 0.26);
        e.beginPath();
        e.roundRect(x + rng() * (w - fw), y + hh - fh, fw, fh + 4, 8);
        e.fill();
      }
    }
    // Curtains gathered to the sides, or a blind part way down
    const style = rng();
    if (style < 0.45) {
      for (const cx of [x + 2, x + w - 2 - w * 0.2]) {
        for (let k = 0; k < 4; k++) {
          d.fillStyle = k % 2 ? 'rgba(150,132,102,0.75)' : 'rgba(196,180,150,0.75)';
          d.fillRect(cx + (k * w * 0.2) / 4, y + 2, (w * 0.2) / 4, hh - 4);
        }
        if (lit) {
          e.fillStyle = 'rgba(52,24,8,0.6)';
          e.fillRect(cx, y + 2, w * 0.2, hh - 4);
        }
      }
    } else if (style < 0.72) {
      const ch = hh * (0.15 + rng() * 0.4);
      d.fillStyle = 'rgba(188,174,146,0.72)';
      d.fillRect(x + 2, y + 2, w - 4, ch);
      if (lit) {
        e.fillStyle = 'rgba(40,20,6,0.5)';
        e.fillRect(x + 2, y + 2, w - 4, ch);
      }
    }
    // The frame overhangs the glass, so the head and one jamb lie in shadow
    const sh = d.createLinearGradient(0, y, 0, y + 26);
    sh.addColorStop(0, 'rgba(0,0,0,0.8)');
    sh.addColorStop(1, 'rgba(0,0,0,0)');
    d.fillStyle = sh;
    d.fillRect(x, y, w, 26);
    d.fillStyle = 'rgba(0,0,0,0.45)';
    d.fillRect(x, y, 5, hh);
    // Glazing bars and a proud sill
    for (const [ctx, col] of [[d, '#d8d1c3'], [e, '#000000'], [r, '#909090'], [h, '#8e8e8e']]) {
      ctx.fillStyle = col;
      if (w > 60) ctx.fillRect(x + w / 2 - 2, y, 4, hh);
      ctx.fillRect(x, y + hh * 0.36 - 2, w, 4);
    }
    d.fillStyle = '#e4ded2';
    d.fillRect(x - 12, y + hh + 6, w + 24, 7);
    d.fillStyle = 'rgba(60,50,38,0.4)';
    d.fillRect(x - 12, y + hh + 13, w + 24, 4);
    h.fillStyle = '#d8d8d8';
    h.fillRect(x - 12, y + hh + 6, w + 24, 8);

    // Rain streaks below the sill
    const y0 = y + hh + 17;
    for (let k = 0; k < 3; k++) {
      const st = d.createLinearGradient(0, y0, 0, H - 26);
      const rust = rng() < 0.3;
      st.addColorStop(0, rust ? 'rgba(136,80,38,0.26)' : 'rgba(104,92,72,0.22)');
      st.addColorStop(1, 'rgba(104,92,72,0)');
      d.fillStyle = st;
      d.fillRect(x - 10 + rng() * (w + 14), y0, 2 + rng() * 9, H - 26 - y0);
    }
  }

  return {
    map: configureTex(diffC, { srgb: true, anisotropy }),
    emissiveMap: configureTex(emC, { srgb: true, anisotropy }),
    roughnessMap: configureTex(roughC, { srgb: false, anisotropy }),
    normalMap: configureTex(heightToNormal(heightC, 2.0), { srgb: false, anisotropy }),
  };
}

/**
 * 2x2 atlas of 4 distinct wispy smoke puffs (512x512).
 */
export function makeSmokeSprites() {
  const S = 512;
  const half = S / 2;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(S, S);

  const hash = (x, y, s) => {
    const n = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453;
    return n - Math.floor(n);
  };
  const noise = (x, y, s) => {
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const u = fx * fx * (3 - 2 * fx);
    const v = fy * fy * (3 - 2 * fy);
    const a = hash(ix, iy, s) * (1 - u) + hash(ix + 1, iy, s) * u;
    const b = hash(ix, iy + 1, s) * (1 - u) + hash(ix + 1, iy + 1, s) * u;
    return a * (1 - v) + b * v;
  };
  const fbm = (x, y, s) =>
    noise(x, y, s) * 0.5 + noise(x * 2.1, y * 2.1, s + 1) * 0.26 + noise(x * 4.3, y * 4.3, s + 2) * 0.15 + noise(x * 8.9, y * 8.9, s + 3) * 0.09;

  // Billowing puffs: alpha is density, red is the light caught by the upper lobes
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const tile = (x >= half ? 1 : 0) + (y >= half ? 2 : 0);
      const u = ((x % half) + 0.5) / half - 0.5;
      const v = ((y % half) + 0.5) / half - 0.5;
      const seed = tile * 13 + 3;
      const wx = (fbm(u * 5 + 9, v * 5, seed) - 0.5) * 0.34;
      const wy = (fbm(u * 5, v * 5 + 7, seed + 5) - 0.5) * 0.34;
      const r = Math.hypot(u + wx, v + wy) * 2.25;
      const body = Math.max(0, 1 - r * r);
      const edge = Math.max(0, 1 - Math.hypot(u, v) * 2.02);
      const d = Math.min(1, body * (0.35 + 1.1 * fbm(u * 9, v * 9, seed + 8))) * Math.min(1, edge * 4);
      const lit = 0.62 + 0.75 * (fbm(u * 8 + 0.35, v * 8 - 0.35, seed + 8) - fbm(u * 8 - 0.35, v * 8 + 0.35, seed + 8)) - v * 0.45;
      const i = (y * S + x) * 4;
      const l = Math.round(255 * Math.max(0, Math.min(1, lit)));
      img.data[i] = l;
      img.data[i + 1] = l;
      img.data[i + 2] = l;
      img.data[i + 3] = Math.round(255 * d * 0.8);
    }
  }
  ctx.putImageData(img, 0, 0);

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * 2x2 atlas of torn spray (1024x1024): ligaments breaking into beads along +x, in a trace of fine mist.
 */
export function makeSpraySprites() {
  const S = 1024;
  const half = S / 2;
  const c = makeCanvas(S, S);
  const ctx = c.getContext('2d');
  const rng = createRng(191277);
  const gauss = () => (rng() + rng() + rng() + rng() - 2) / 2;

  for (let tile = 0; tile < 4; tile++) {
    const ox = (tile % 2) * half;
    const oy = Math.floor(tile / 2) * half;
    const cx = ox + half * 0.5;
    const cy = oy + half * 0.5;
    ctx.save();
    ctx.beginPath();
    ctx.rect(ox + 4, oy + 4, half - 8, half - 8);
    ctx.clip();

    // Ragged mist, never a clean disc
    for (let k = 0; k < 150; k++) {
      const px = cx + gauss() * half * 0.38;
      const py = cy + gauss() * half * 0.26;
      const rad = half * (0.02 + rng() * rng() * 0.12);
      const g = ctx.createRadialGradient(px, py, 0, px, py, rad);
      g.addColorStop(0, 'rgba(255, 255, 255, 0.055)');
      g.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = g;
      ctx.fillRect(px - rad, py - rad, rad * 2, rad * 2);
    }

    // A few strings of water that thin out and bead up toward the tips
    for (let k = 0; k < 4; k++) {
      let x = cx - half * (0.30 + rng() * 0.10);
      let y = cy + gauss() * half * 0.22;
      let dir = gauss() * 0.55;
      const len = half * (0.25 + rng() * 0.45);
      const thick = 1.6 + rng() * 3.4;
      for (let t = 0; t < 1; ) {
        const step = 3 + t * 9 + rng() * 4;
        x += Math.cos(dir) * step;
        y += Math.sin(dir) * step;
        dir += gauss() * 0.5;
        t += step / len;
        if (rng() < 0.3 + t * 0.55) continue;
        ctx.fillStyle = `rgba(255, 255, 255, ${(0.75 - 0.5 * t) * (0.5 + rng() * 0.5)})`;
        ctx.beginPath();
        ctx.ellipse(x, y, thick * (1 - t * 0.65) * (1 + rng() * 0.8), thick * (1 - t * 0.7), dir, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // Loose drops thrown in uneven clumps, a few large and very many tiny
    const clumps = Array.from({ length: 9 }, () => [gauss() * half * 0.36, gauss() * half * 0.28, half * (0.03 + rng() * 0.12)]);
    for (let k = 0; k < 1500; k++) {
      const [gx, gy, gr] = clumps[Math.floor(rng() * clumps.length)];
      const loose = rng() < 0.3;
      const dx = loose ? gauss() * half * 0.46 : gx + gauss() * gr * 1.6;
      const dy = loose ? gauss() * half * 0.38 : gy + gauss() * gr * 1.6;
      const fade = Math.max(0, 1 - Math.hypot(dx, dy) / (half * 0.48));
      const rad = 0.6 + Math.pow(rng(), 6) * 5.0;
      ctx.fillStyle = `rgba(255, 255, 255, ${(0.2 + rng() * 0.7) * fade})`;
      ctx.beginPath();
      ctx.arc(cx + dx, cy + dy, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Serif lettering mask painted onto the hull (alpha = letter coverage).
 */
export function makeNameplateTexture(text, anisotropy = 8, second = null) {
  const c = makeCanvas(1024, second ? 256 : 128);
  const ctx = c.getContext('2d');
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  const draw = (t, y, size, spacing) => {
    ctx.font = `700 ${size}px Georgia, 'Times New Roman', serif`;
    ctx.letterSpacing = `${spacing}px`;
    ctx.fillText(t, 512 + spacing / 2, y);
  };
  if (second) {
    draw(text, 76, 104, 30);
    draw(second, 194, 72, 24);
  } else {
    draw(text, 66, 112, 60);
  }
  return configureTex(c, { srgb: false, repeat: false, anisotropy });
}

/** White-painted notice board lettered in black. */
export function makeNoticeTexture(lines, anisotropy = 8) {
  const c = makeCanvas(512, 192);
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#e4dfd0';
  ctx.fillRect(0, 0, 512, 192);
  ctx.strokeStyle = '#15161a';
  ctx.lineWidth = 5;
  ctx.strokeRect(8, 8, 496, 176);
  ctx.fillStyle = '#15161a';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  lines.forEach((t, i) => {
    ctx.font = `700 ${i ? 35 : 42}px Georgia, 'Times New Roman', serif`;
    ctx.fillText(t, 256, 34 + i * 42, 470);
  });
  return configureTex(c, { srgb: true, repeat: false, anisotropy });
}

/**
 * Historical flag texture (256x128): 'whitestar', 'ensign', or 'union'.
 */
export function makeFlagTexture(type, anisotropy = 8) {
  const W = 256;
  const H = 128;
  const c = makeCanvas(W, H);
  const ctx = c.getContext('2d');
  ctx.clearRect(0, 0, W, H);

  const drawUnionJack = (x, y, w, h) => {
    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();

    ctx.fillStyle = '#012169';
    ctx.fillRect(x, y, w, h);

    // White saltire
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = h * 0.22;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + w, y + h);
    ctx.moveTo(x + w, y);
    ctx.lineTo(x, y + h);
    ctx.stroke();

    // Red saltire
    ctx.strokeStyle = '#c8102e';
    ctx.lineWidth = h * 0.1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + w, y + h);
    ctx.moveTo(x + w, y);
    ctx.lineTo(x, y + h);
    ctx.stroke();

    // White cross
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x, y + h * 0.34, w, h * 0.32);
    ctx.fillRect(x + w * 0.38, y, w * 0.24, h);

    // Red St. George cross
    ctx.fillStyle = '#c8102e';
    ctx.fillRect(x, y + h * 0.4, w, h * 0.2);
    ctx.fillRect(x + w * 0.42, y, w * 0.16, h);
    ctx.restore();
  };

  if (type === 'whitestar') {
    // Crimson swallowtail burgee with transparent notch on right
    ctx.fillStyle = '#a61c24';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(W, 0);
    ctx.lineTo(W * 0.72, H * 0.5);
    ctx.lineTo(W, H);
    ctx.lineTo(0, H);
    ctx.closePath();
    ctx.fill();

    // Centered 5-point white star
    const sx = W * 0.42;
    const sy = H * 0.5;
    const outerR = H * 0.28;
    const innerR = outerR * 0.4;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? outerR : innerR;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const px = sx + Math.cos(a) * r;
      const py = sy + Math.sin(a) * r;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fill();
  } else if (type === 'ensign') {
    ctx.fillStyle = '#a81c22';
    ctx.fillRect(0, 0, W, H);
    drawUnionJack(0, 0, W * 0.48, H * 0.52);
  } else {
    drawUnionJack(0, 0, W, H);
  }

  return configureTex(c, { srgb: true, repeat: false, anisotropy });
}

/**
 * Seamless glacial ice albedo, normal (craggy melt striations & fracture facets), and roughness maps.
 */
export function createIceTextures(anisotropy = 8) {
  const S = 512;
  const rng = createRng(191214);

  const albedoC = makeCanvas(S, S);
  const actx = albedoC.getContext('2d');
  const heightC = makeCanvas(S, S);
  const hctx = heightC.getContext('2d');
  const roughC = makeCanvas(S, S);
  const rctx = roughC.getContext('2d');

  const aImg = actx.createImageData(S, S);
  const hImg = hctx.createImageData(S, S);
  const rImg = rctx.createImageData(S, S);
  const aDat = aImg.data;
  const hDat = hImg.data;
  const rDat = rImg.data;

  const TAU = Math.PI * 2;
  // Deterministic 2D seamless tileable value noise (periodic over integer grid size P)
  const hashGrid = (ix, iy, p) => {
    const gx = ((ix % p) + p) % p;
    const gy = ((iy % p) + p) % p;
    const n = Math.sin(gx * 127.1 + gy * 311.7 + 19.12) * 43758.5453;
    return n - Math.floor(n);
  };
  const tileNoise = (u, v, p) => {
    const x = u * p;
    const y = v * p;
    const ix = Math.floor(x);
    const iy = Math.floor(y);
    const fx = x - ix;
    const fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx);
    const uy = fy * fy * (3 - 2 * fy);
    const a = hashGrid(ix, iy, p);
    const b = hashGrid(ix + 1, iy, p);
    const c = hashGrid(ix, iy + 1, p);
    const d = hashGrid(ix + 1, iy + 1, p);
    return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
  };
  const fbmIce = (u, v) =>
    tileNoise(u, v, 4) * 0.5 +
    tileNoise(u, v, 8) * 0.27 +
    tileNoise(u, v, 16) * 0.14 +
    tileNoise(u, v, 32) * 0.09;

  for (let y = 0; y < S; y++) {
    const v = y / S;
    const ay = v * TAU;
    for (let x = 0; x < S; x++) {
      const u = x / S;
      const ax = u * TAU;

      // Organic multi-octave glacial fractures & wind-scoured strata (zero repeating sine tiles)
      const warpU = u + (fbmIce(u + 0.13, v + 0.41) - 0.5) * 0.18;
      const warpV = v + (fbmIce(u + 0.67, v + 0.22) - 0.5) * 0.12;
      const baseN = fbmIce(warpU, warpV);
      const ridgeA = 1.0 - Math.abs(fbmIce(warpU * 2.0 + 0.3, warpV * 1.0) * 2.0 - 1.0);
      const ridgeB = 1.0 - Math.abs(fbmIce(warpU * 1.0, warpV * 2.0 + 0.7) * 2.0 - 1.0);
      const ridge = Math.pow(Math.min(ridgeA, ridgeB), 1.4);
      const micro = tileNoise(u, v, 48) - 0.5;
      const melt = Math.sin(ay * 2.0 + baseN * 4.5 + Math.cos(ax) * 0.3) * 0.12;

      const snowMask = THREE.MathUtils.clamp(baseN * 1.15 - (1.0 - ridge) * 0.32 + melt + micro * 0.12, 0, 1);

      const iceR = 122 + ridge * 56 + micro * 16;
      const iceG = 174 + ridge * 46 + micro * 16;
      const iceB = 208 + ridge * 34 + micro * 12;

      const snowR = 232 + micro * 16;
      const snowG = 240 + micro * 12;
      const snowB = 250 + micro * 6;

      const idx = (y * S + x) * 4;
      aDat[idx] = THREE.MathUtils.clamp(Math.round(THREE.MathUtils.lerp(iceR, snowR, snowMask)), 0, 255);
      aDat[idx + 1] = THREE.MathUtils.clamp(Math.round(THREE.MathUtils.lerp(iceG, snowG, snowMask)), 0, 255);
      aDat[idx + 2] = THREE.MathUtils.clamp(Math.round(THREE.MathUtils.lerp(iceB, snowB, snowMask)), 0, 255);
      aDat[idx + 3] = 255;

      const hVal = THREE.MathUtils.clamp(
        Math.round(92 + baseN * 96 + (ridge - 0.5) * 58 + micro * 26),
        0,
        255
      );
      hDat[idx] = hVal;
      hDat[idx + 1] = hVal;
      hDat[idx + 2] = hVal;
      hDat[idx + 3] = 255;

      const rVal = THREE.MathUtils.clamp(
        Math.round(THREE.MathUtils.lerp(42 + (1.0 - ridge) * 32, 208 + micro * 20, snowMask)),
        25,
        240
      );
      rDat[idx] = rVal;
      rDat[idx + 1] = rVal;
      rDat[idx + 2] = rVal;
      rDat[idx + 3] = 255;
    }
  }

  actx.putImageData(aImg, 0, 0);
  hctx.putImageData(hImg, 0, 0);
  rctx.putImageData(rImg, 0, 0);

  // Subtle vertical melt-water streaks on albedo
  for (let i = 0; i < 65; i++) {
    const sx = rng() * S;
    const sy = rng() * S;
    const len = 30 + rng() * 90;
    actx.fillStyle = 'rgba(110, 172, 206, 0.14)';
    actx.fillRect(sx, sy, 2 + rng() * 4, len);
  }

  return {
    map: configureTex(albedoC, { srgb: true, anisotropy }),
    normalMap: configureTex(heightToNormal(heightC, 2.3), { srgb: false, anisotropy }),
    roughnessMap: configureTex(roughC, { srgb: false, anisotropy }),
  };
}
