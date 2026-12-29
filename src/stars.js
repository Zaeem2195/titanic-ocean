import * as THREE from 'three';

/**
 * Create a cold clear North Atlantic night starfield dome with subtle Milky Way density & twinkle.
 */
export function createStarfield() {
  const count = 2800;
  const radius = 46000;
  let seed = 19120415;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const positions = new Float32Array(count * 3);
  const colors = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const phases = new Float32Array(count);

  const palette = [
    new THREE.Color(0xdbe8ff),
    new THREE.Color(0xf4f7ff),
    new THREE.Color(0xfff1d6),
    new THREE.Color(0xb8d4ff),
    new THREE.Color(0xffe0b2),
  ];

  let idx = 0;
  while (idx < count) {
    const u = rand() * 2 - 1;
    const theta = rand() * Math.PI * 2;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    const dx = s * Math.cos(theta);
    const dy = Math.abs(u) * 0.985 + 0.015;
    const dz = s * Math.sin(theta);

    // Subtle Milky Way plane preference
    const galacticDist = Math.abs(dx * 0.55 - dy * 0.65 + dz * 0.52);
    if (galacticDist > 0.35 && rand() < 0.35) continue;

    positions[idx * 3] = dx * radius;
    positions[idx * 3 + 1] = dy * radius;
    positions[idx * 3 + 2] = dz * radius;

    const c = palette[Math.floor(rand() * palette.length)];
    const bright = (rand() < 0.08 ? 1.15 : 0.55 + rand() * 0.45) * 1.28;
    colors[idx * 3] = c.r * bright;
    colors[idx * 3 + 1] = c.g * bright;
    colors[idx * 3 + 2] = c.b * bright;

    sizes[idx] = rand() < 0.06 ? 2.6 + rand() * 1.4 : 1.0 + rand() * 1.6;
    phases[idx] = rand() * Math.PI * 2;
    idx++;
  }

  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geom.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geom.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geom.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));

  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) },
    },
    vertexShader: /* glsl */ `
      attribute vec3 aColor;
      attribute float aSize;
      attribute float aPhase;
      varying vec3 vColor;
      varying float vTwinkle;
      varying float vHoriz;
      uniform float uTime;
      uniform float uPixelRatio;
      void main() {
        vec3 dir = normalize(position);
        vHoriz = smoothstep(0.015, 0.16, dir.y);
        vColor = aColor;
        vTwinkle = 0.72 + 0.28 * sin(uTime * 1.9 + aPhase);
        vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * mvPosition;
        gl_PointSize = aSize * uPixelRatio;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying vec3 vColor;
      varying float vTwinkle;
      varying float vHoriz;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        if (d > 1.0) discard;
        float core = exp(-d * d * 4.5);
        float a = core * uOpacity * vTwinkle * vHoriz;
        if (a < 0.005) discard;
        gl_FragColor = vec4(vColor * a, a);
      }
    `,
  });

  const points = new THREE.Points(geom, mat);
  points.frustumCulled = false;
  points.renderOrder = -1.5;
  points.visible = false;

  return {
    mesh: points,
    update(time, camera, nightFactor = 0.0) {
      points.position.copy(camera.position);
      const op = THREE.MathUtils.smoothstep(nightFactor, 0.15, 0.85);
      mat.uniforms.uTime.value = time;
      mat.uniforms.uOpacity.value = op;
      points.visible = op > 0.01;
    },
  };
}
