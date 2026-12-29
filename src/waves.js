/**
 * Long swell that physically moves the ship and boats (evaluated on both CPU and GPU).
 * Everything shorter than ~60 m lives in the spectral wave textures, see spectrum.js.
 */
const RAW_WAVES = [
  { dir: [1.0, 0.35],   wavelength: 180, amplitude: 1.05, steepness: 0.22 },
  { dir: [0.8, -0.6],   wavelength: 110, amplitude: 0.62, steepness: 0.24 },
  { dir: [0.45, 1.0],   wavelength: 73,  amplitude: 0.34, steepness: 0.24 },
  { dir: [0.95, 0.75],  wavelength: 56,  amplitude: 0.22, steepness: 0.22 },
];

const N = RAW_WAVES.length;

export const WAVES = RAW_WAVES.map((w) => {
  const len = Math.hypot(w.dir[0], w.dir[1]);
  const dx = w.dir[0] / len;
  const dz = w.dir[1] / len;
  const k = (Math.PI * 2) / w.wavelength;
  const omega = Math.sqrt(9.81 * k);
  const Q = w.steepness / (k * w.amplitude * N);
  return {
    dx,
    dz,
    wavelength: w.wavelength,
    amplitude: w.amplitude,
    steepness: w.steepness,
    k,
    omega,
    Q,
  };
});

export const MAX_WAVE_AMP = WAVES.reduce((acc, w) => acc + w.amplitude, 0);

/**
 * Evaluate Gerstner wave height y at world (x, z) and time t.
 */
export function getWaveHeight(x, z, t, seaState = 1.0) {
  let y = 0;
  for (let i = 0; i < N; i++) {
    const w = WAVES[i];
    const theta = w.k * (w.dx * x + w.dz * z) - w.omega * t;
    y += w.amplitude * seaState * Math.sin(theta);
  }
  return y;
}

/**
 * How hard the bow is digging in: above 1 as it meets a rising swell, below 1 as the sea falls away.
 */
export function bowSurge(shipX, shipZ, t, seaState = 1.0, speed = 11.0, yaw = 0) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const on = 133 + speed * 0.5;
  const lift = (getWaveHeight(shipX + on * c, shipZ - on * s, t + 0.5, seaState) - getWaveHeight(shipX + 133 * c, shipZ - 133 * s, t, seaState)) / 0.5;
  return 1 + 0.34 * Math.max(-1, Math.min(1.3, lift / 1.3));
}

/**
 * Return GLSL snippet defining uSeaState and vec3 gerstner(vec2 xz, float t, float dist, out vec3 n).
 */
export function wavesGLSL() {
  const lines = [
    'uniform float uSeaState;',
    'vec3 gerstner(vec2 xz, float t, float dist, out vec3 n) {',
    '  vec3 disp = vec3(0.0);',
    '  n = vec3(0.0, 1.0, 0.0);',
    '  float fade; float theta; float s; float c; float aEff; float kA; float qA;',
  ];

  for (let i = 0; i < N; i++) {
    const w = WAVES[i];
    const dStr = `vec2(${w.dx.toFixed(6)}, ${w.dz.toFixed(6)})`;
    const kStr = w.k.toFixed(6);
    const omStr = w.omega.toFixed(6);
    const aStr = w.amplitude.toFixed(6);
    const sOverN = (w.steepness / N).toFixed(6);
    const qaBase = (w.Q * w.amplitude).toFixed(6); // s / (k * N)
    const f0 = (15 * w.wavelength).toFixed(1);
    const f1 = (40 * w.wavelength).toFixed(1);

    lines.push(
      `  fade = 1.0 - smoothstep(${f0}, ${f1}, dist);`,
      `  theta = ${kStr} * dot(${dStr}, xz) - ${omStr} * t;`,
      `  s = sin(theta); c = cos(theta);`,
      `  aEff = ${aStr} * uSeaState * fade;`,
      `  qA = ${qaBase} * uSeaState * fade;`,
      `  kA = ${kStr} * aEff;`,
      `  disp.xz += ${dStr} * (qA * c);`,
      `  disp.y += aEff * s;`,
      `  n.x -= ${w.dx.toFixed(6)} * kA * c;`,
      `  n.z -= ${w.dz.toFixed(6)} * kA * c;`,
      `  n.y -= ${sOverN} * s * uSeaState * fade;`
    );
  }

  lines.push('  n = normalize(n);', '  return disp;', '}');
  return lines.join('\n');
}
