import * as THREE from 'three';
import { getWaveHeight } from './waves.js';
import { makeSmokeSprites, makeSpraySprites } from './textures.js';

function createSoftSpriteTexture(size = 128) {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const half = size / 2;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  grad.addColorStop(0.35, 'rgba(255, 255, 255, 0.6)');
  grad.addColorStop(0.75, 'rgba(255, 255, 255, 0.15)');
  grad.addColorStop(1.0, 'rgba(255, 255, 255, 0.0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.needsUpdate = true;
  return tex;
}

class FoamPool {
  constructor(maxCount, atlasTexture) {
    this.maxCount = maxCount;
    this.cursor = 0;

    this.positions = new Float32Array(maxCount * 3);
    this.velocities = new Float32Array(maxCount * 3);
    this.ages = new Float32Array(maxCount);
    this.lifetimes = new Float32Array(maxCount);
    this.sizes = new Float32Array(maxCount);
    this.alphas = new Float32Array(maxCount);
    this.rots = new Float32Array(maxCount);
    this.rotSpeeds = new Float32Array(maxCount);
    this.tiles = new Float32Array(maxCount);
    this.startSizes = new Float32Array(maxCount);
    this.endSizes = new Float32Array(maxCount);
    this.baseAlphas = new Float32Array(maxCount);

    for (let i = 0; i < maxCount; i++) {
      this.ages[i] = 1;
      this.lifetimes[i] = 1;
    }

    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage);
    this.rotAttr = new THREE.BufferAttribute(this.rots, 1).setUsage(THREE.DynamicDrawUsage);
    this.tileAttr = new THREE.BufferAttribute(this.tiles, 1).setUsage(THREE.DynamicDrawUsage);

    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('aSize', this.sizeAttr);
    this.geometry.setAttribute('aAlpha', this.alphaAttr);
    this.geometry.setAttribute('aRot', this.rotAttr);
    this.geometry.setAttribute('aTile', this.tileAttr);
    this.velAttr = new THREE.BufferAttribute(this.velocities, 3).setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('aVel', this.velAttr);

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uAtlas: { value: atlasTexture },
        uColor: { value: new THREE.Color(0xeef6fa) },
        uSunColor: { value: new THREE.Color(0xffc896) },
        uSunDir: { value: new THREE.Vector3(0.8, 0.05, -0.3) },
        uEye: { value: new THREE.Vector3() },
        uShip: { value: new THREE.Vector2() },
        uPointScale: { value: 600.0 },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        attribute float aRot;
        attribute float aTile;
        attribute vec3 aVel;
        uniform vec2 uShip;

        varying float vAlpha;
        varying float vRot;
        varying float vTile;
        varying float vBacklit;
        varying float vStretch;

        uniform float uPointScale;
        uniform vec3 uSunDir;
        uniform vec3 uEye;

        void main() {
          vAlpha = aAlpha;
          vRot = aRot;
          vTile = aTile;

          vec3 toCam = normalize(uEye - position);
          vBacklit = pow(max(dot(-toCam, uSunDir), 1e-4), 3.0);
          // No sun reaches spray in the lee of the hull
          vec2 rel = position.xz - uShip;
          float reach = -rel.y / (abs(uSunDir.z) < 1e-3 ? 1e-3 : uSunDir.z);
          float over = position.y + reach * uSunDir.y;
          if (reach > 0.0 && abs(rel.x + uSunDir.x * reach) < 132.0) vBacklit *= smoothstep(11.0, 15.0, over);

          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          // Thrown water is drawn out along its flight, slow mist just turns
          vec4 ahead = projectionMatrix * viewMatrix * vec4(position + aVel * 0.04, 1.0);
          vec2 step_ = (ahead.xy / ahead.w - gl_Position.xy / gl_Position.w) * vec2(projectionMatrix[1][1] / projectionMatrix[0][0], 1.0);
          float speed = length(aVel);
          vStretch = clamp((speed - 1.2) * 0.08, 0.0, 0.4);
          if (vStretch > 0.02) vRot = atan(step_.y, step_.x) + (mod(aTile, 2.0) < 0.5 ? 0.0 : 3.14159);
          gl_PointSize = clamp(aSize * (1.0 + vStretch * 0.35) * (uPointScale / max(1.0, -mvPosition.z)), 0.0, 320.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uAtlas;
        uniform vec3 uColor;
        uniform vec3 uSunColor;

        varying float vAlpha;
        varying float vRot;
        varying float vTile;
        varying float vBacklit;
        varying float vStretch;

        void main() {
          if (vAlpha <= 0.004) discard;

          vec2 centered = gl_PointCoord - 0.5;
          float c = cos(vRot);
          float s = sin(vRot);
          vec2 rotated = vec2(
            centered.x * c - centered.y * s,
            centered.x * s + centered.y * c
          );
          rotated.y *= 1.0 + vStretch;
          rotated += 0.5;
          if (rotated.x < 0.0 || rotated.x > 1.0 || rotated.y < 0.0 || rotated.y > 1.0) discard;

          float colIdx = mod(floor(vTile + 0.5), 2.0);
          float rowIdx = floor((vTile + 0.5) / 2.0);
          vec2 atlasUv = (vec2(colIdx, rowIdx) + clamp(rotated, 0.02, 0.98)) * 0.5;

          vec4 tex = texture2D(uAtlas, atlasUv);
          float a = tex.a * vAlpha;
          if (a <= 0.004) discard;

          vec3 col = mix(uColor, uSunColor * 1.15, vBacklit * 0.45);
          gl_FragColor = vec4(col * tex.rgb, a);
        }
      `,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 4;
  }

  spawn(x, y, z, vx, vy, vz, lifetime, startSize, endSize, baseAlpha) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.maxCount;
    const i3 = i * 3;
    this.positions[i3] = x;
    this.positions[i3 + 1] = y;
    this.positions[i3 + 2] = z;
    this.velocities[i3] = vx;
    this.velocities[i3 + 1] = vy;
    this.velocities[i3 + 2] = vz;
    this.ages[i] = 0;
    this.lifetimes[i] = lifetime;
    this.startSizes[i] = startSize;
    this.endSizes[i] = endSize;
    this.baseAlphas[i] = baseAlpha;
    this.sizes[i] = startSize;
    this.alphas[i] = 0;
    this.rots[i] = Math.random() * Math.PI * 2;
    this.rotSpeeds[i] = (Math.random() - 0.5) * 0.8;
    this.tiles[i] = Math.floor(Math.random() * 4);
  }

  shiftX(dx) {
    for (let i = 0; i < this.maxCount; i++) this.positions[i * 3] += dx;
    this.posAttr.needsUpdate = true;
  }
}

function createAdditiveStarTexture(size = 128) {
  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const d = img.data;
  const half = size * 0.5;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const dx = (x - half) / half;
      const dy = (y - half) / half;
      const r2 = dx * dx + dy * dy;
      const edgeMask = Math.max(0, 1.0 - r2);
      const radialFade = edgeMask * edgeMask;
      const core = Math.exp(-r2 * 18.0);
      const halo = Math.exp(-r2 * 5.2) * 0.32;
      const glint =
        (Math.exp(-Math.abs(dx) * 18.0) * Math.exp(-Math.abs(dy) * 4.5) +
          Math.exp(-Math.abs(dy) * 18.0) * Math.exp(-Math.abs(dx) * 4.5)) *
        0.5;
      const v = Math.min(1, (core + halo + glint) * radialFade);
      const idx = (y * size + x) * 4;
      d[idx] = 255;
      d[idx + 1] = 255;
      d[idx + 2] = 255;
      d[idx + 3] = Math.round(v * 255);
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.needsUpdate = true;
  return tex;
}

class AdditiveGlowPool {
  constructor(maxCount, spriteTexture) {
    this.maxCount = maxCount;
    this.cursor = 0;

    this.positions = new Float32Array(maxCount * 3);
    this.velocities = new Float32Array(maxCount * 3);
    this.colors = new Float32Array(maxCount * 3);
    this.gravities = new Float32Array(maxCount);
    this.drags = new Float32Array(maxCount);
    this.ages = new Float32Array(maxCount);
    this.lifetimes = new Float32Array(maxCount);
    this.sizes = new Float32Array(maxCount);
    this.alphas = new Float32Array(maxCount);
    this.startSizes = new Float32Array(maxCount);
    this.endSizes = new Float32Array(maxCount);
    this.baseAlphas = new Float32Array(maxCount);

    for (let i = 0; i < maxCount; i++) {
      this.ages[i] = 1;
      this.lifetimes[i] = 1;
    }

    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage);

    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('aColor', this.colAttr);
    this.geometry.setAttribute('aSize', this.sizeAttr);
    this.geometry.setAttribute('aAlpha', this.alphaAttr);

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uSprite: { value: spriteTexture },
        uPointScale: { value: 600.0 },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        varying vec3 vColor;
        varying float vAlpha;
        uniform float uPointScale;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          gl_PointSize = clamp(aSize * (uPointScale / max(1.0, -mvPosition.z)), 0.0, 140.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uSprite;
        varying vec3 vColor;
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.004) discard;
          vec4 tex = texture2D(uSprite, gl_PointCoord);
          float a = tex.a * vAlpha;
          if (a <= 0.003) discard;
          gl_FragColor = vec4(vColor * tex.rgb * a, a);
        }
      `,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 8;
  }

  spawn(x, y, z, vx, vy, vz, r, g, b, lifetime, startSize, endSize, baseAlpha, gravity = -4.0, drag = 0.4) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.maxCount;
    const i3 = i * 3;
    this.positions[i3] = x;
    this.positions[i3 + 1] = y;
    this.positions[i3 + 2] = z;
    this.velocities[i3] = vx;
    this.velocities[i3 + 1] = vy;
    this.velocities[i3 + 2] = vz;
    this.colors[i3] = r;
    this.colors[i3 + 1] = g;
    this.colors[i3 + 2] = b;
    this.gravities[i] = gravity;
    this.drags[i] = drag;
    this.ages[i] = 0;
    this.lifetimes[i] = lifetime;
    this.startSizes[i] = startSize;
    this.endSizes[i] = endSize;
    this.baseAlphas[i] = baseAlpha;
    this.sizes[i] = startSize;
    this.alphas[i] = baseAlpha;
  }

  clear() {
    for (let i = 0; i < this.maxCount; i++) {
      this.ages[i] = this.lifetimes[i];
      this.alphas[i] = 0;
    }
    this.alphaAttr.needsUpdate = true;
  }

  shiftX(dx) {
    for (let i = 0; i < this.maxCount; i++) this.positions[i * 3] += dx;
    this.posAttr.needsUpdate = true;
  }
}

class SmokePool {
  constructor(maxCount, atlasTexture) {
    this.maxCount = maxCount;
    this.cursor = 0;

    this.positions = new Float32Array(maxCount * 3);
    this.velocities = new Float32Array(maxCount * 3);
    this.ages = new Float32Array(maxCount);
    this.lifetimes = new Float32Array(maxCount);
    this.sizes = new Float32Array(maxCount);
    this.alphas = new Float32Array(maxCount);
    this.rots = new Float32Array(maxCount);
    this.rotSpeeds = new Float32Array(maxCount);
    this.tiles = new Float32Array(maxCount);
    this.mixes = new Float32Array(maxCount);
    this.startSizes = new Float32Array(maxCount);
    this.endSizes = new Float32Array(maxCount);
    this.baseAlphas = new Float32Array(maxCount);

    for (let i = 0; i < maxCount; i++) {
      this.ages[i] = 1;
      this.lifetimes[i] = 1;
    }

    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage);
    this.rotAttr = new THREE.BufferAttribute(this.rots, 1).setUsage(THREE.DynamicDrawUsage);
    this.tileAttr = new THREE.BufferAttribute(this.tiles, 1).setUsage(THREE.DynamicDrawUsage);
    this.mixAttr = new THREE.BufferAttribute(this.mixes, 1).setUsage(THREE.DynamicDrawUsage);

    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('aSize', this.sizeAttr);
    this.geometry.setAttribute('aAlpha', this.alphaAttr);
    this.geometry.setAttribute('aRot', this.rotAttr);
    this.geometry.setAttribute('aTile', this.tileAttr);
    this.geometry.setAttribute('aMix', this.mixAttr);

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uAtlas: { value: atlasTexture },
        uDark: { value: new THREE.Color(0x1d1a18) },
        uLight: { value: new THREE.Color(0x6e675f) },
        uSunColor: { value: new THREE.Color(0xffc896) },
        uAmbient: { value: new THREE.Color(0.3, 0.3, 0.3) },
        uSunDir: { value: new THREE.Vector3(0.8, 0.05, -0.3) },
        uPointScale: { value: 600.0 },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        attribute float aRot;
        attribute float aTile;
        attribute float aMix;

        varying float vAlpha;
        varying float vRot;
        varying float vTile;
        varying float vMix;
        varying float vBacklit;

        uniform float uPointScale;
        uniform vec3 uSunDir;
        void main() {
          vAlpha = aAlpha;
          vRot = aRot;
          vTile = aTile;
          vMix = aMix;
          vec4 worldPos = modelMatrix * vec4(position, 1.0);
          vec3 toCam = normalize(cameraPosition - worldPos.xyz);
          vBacklit = clamp(dot(-toCam, uSunDir) * 0.5 + 0.5, 0.0, 1.0);
          vec4 mvPosition = viewMatrix * worldPos;
          gl_Position = projectionMatrix * mvPosition;
          gl_PointSize = clamp(aSize * (uPointScale / max(1.0, -mvPosition.z)), 0.0, 700.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uAtlas;
        uniform vec3 uDark;
        uniform vec3 uLight;
        uniform vec3 uSunColor;
        uniform vec3 uAmbient;

        varying float vAlpha;
        varying float vRot;
        varying float vTile;
        varying float vMix;
        varying float vBacklit;

        void main() {
          if (vAlpha <= 0.004) discard;

          vec2 centered = gl_PointCoord - 0.5;
          float c = cos(vRot);
          float s = sin(vRot);
          vec2 rotated = vec2(
            centered.x * c - centered.y * s,
            centered.x * s + centered.y * c
          ) + 0.5;
          if (rotated.x < 0.0 || rotated.x > 1.0 || rotated.y < 0.0 || rotated.y > 1.0) discard;

          float colIdx = mod(floor(vTile + 0.5), 2.0);
          float rowIdx = floor((vTile + 0.5) / 2.0);
          vec2 atlasUv = (vec2(colIdx, rowIdx) + clamp(rotated, 0.02, 0.98)) * 0.5;

          vec4 tex = texture2D(uAtlas, atlasUv);
          float a = tex.a * vAlpha;
          if (a <= 0.004) discard;

          vec3 baseCol = mix(uDark, uLight, vMix);
          // uSunColor is sun irradiance here, uAmbient the average sky
          vec3 col = baseCol * (uAmbient * 1.1 + uSunColor * tex.r * tex.r * 0.34);
          float edgeLit = smoothstep(0.55, 0.05, tex.a) * pow(vBacklit, 5.0);
          col += baseCol * uSunColor * edgeLit * 0.9;
          gl_FragColor = vec4(col, a);
        }
      `,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 5;
  }

  spawn(x, y, z, vx, vy, vz, lifetime, startSize, endSize, baseAlpha) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.maxCount;
    const i3 = i * 3;
    this.positions[i3] = x;
    this.positions[i3 + 1] = y;
    this.positions[i3 + 2] = z;
    this.velocities[i3] = vx;
    this.velocities[i3 + 1] = vy;
    this.velocities[i3 + 2] = vz;
    this.ages[i] = 0;
    this.lifetimes[i] = lifetime;
    this.startSizes[i] = startSize;
    this.endSizes[i] = endSize;
    this.baseAlphas[i] = baseAlpha;
    this.sizes[i] = startSize;
    this.alphas[i] = 0;
    this.rots[i] = Math.random() * Math.PI * 2;
    this.rotSpeeds[i] = (Math.random() - 0.5) * 0.35;
    this.tiles[i] = Math.floor(Math.random() * 4);
    this.mixes[i] = 0;
  }

  shiftX(dx) {
    for (let i = 0; i < this.maxCount; i++) this.positions[i * 3] += dx;
    this.posAttr.needsUpdate = true;
  }
}

class SteamPool {
  constructor(maxCount, spriteTexture) {
    this.maxCount = maxCount;
    this.cursor = 0;

    this.positions = new Float32Array(maxCount * 3);
    this.velocities = new Float32Array(maxCount * 3);
    this.ages = new Float32Array(maxCount);
    this.lifetimes = new Float32Array(maxCount);
    this.sizes = new Float32Array(maxCount);
    this.alphas = new Float32Array(maxCount);
    this.startSizes = new Float32Array(maxCount);
    this.endSizes = new Float32Array(maxCount);
    this.baseAlphas = new Float32Array(maxCount);

    for (let i = 0; i < maxCount; i++) {
      this.ages[i] = 1;
      this.lifetimes[i] = 1;
    }

    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage);

    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('aSize', this.sizeAttr);
    this.geometry.setAttribute('aAlpha', this.alphaAttr);

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uSprite: { value: spriteTexture },
        uColor: { value: new THREE.Color(0xf2ece4) },
        uPointScale: { value: 600.0 },
      },
      vertexShader: /* glsl */ `
        attribute float aSize;
        attribute float aAlpha;
        varying float vAlpha;
        uniform float uPointScale;
        void main() {
          vAlpha = aAlpha;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          gl_PointSize = clamp(aSize * (uPointScale / max(1.0, -mvPosition.z)), 0.0, 120.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uSprite;
        uniform vec3 uColor;
        varying float vAlpha;
        void main() {
          if (vAlpha <= 0.004) discard;
          vec4 tex = texture2D(uSprite, gl_PointCoord);
          float a = tex.a * vAlpha;
          if (a <= 0.004) discard;
          gl_FragColor = vec4(uColor * tex.rgb, a);
        }
      `,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 6;
  }

  spawn(x, y, z, vx, vy, vz, lifetime, startSize, endSize, baseAlpha) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.maxCount;
    const i3 = i * 3;
    this.positions[i3] = x;
    this.positions[i3 + 1] = y;
    this.positions[i3 + 2] = z;
    this.velocities[i3] = vx;
    this.velocities[i3 + 1] = vy;
    this.velocities[i3 + 2] = vz;
    this.ages[i] = 0;
    this.lifetimes[i] = lifetime;
    this.startSizes[i] = startSize;
    this.endSizes[i] = endSize;
    this.baseAlphas[i] = baseAlpha;
    this.sizes[i] = startSize;
    this.alphas[i] = 0;
  }

  shiftX(dx) {
    for (let i = 0; i < this.maxCount; i++) this.positions[i * 3] += dx;
    this.posAttr.needsUpdate = true;
  }
}

class BurstPool {
  constructor(maxCount, atlasTexture) {
    this.maxCount = maxCount;
    this.cursor = 0;

    this.positions = new Float32Array(maxCount * 3);
    this.velocities = new Float32Array(maxCount * 3);
    this.colors = new Float32Array(maxCount * 3);
    this.gravities = new Float32Array(maxCount);
    this.drags = new Float32Array(maxCount);
    this.ages = new Float32Array(maxCount);
    this.lifetimes = new Float32Array(maxCount);
    this.sizes = new Float32Array(maxCount);
    this.alphas = new Float32Array(maxCount);
    this.rots = new Float32Array(maxCount);
    this.rotSpeeds = new Float32Array(maxCount);
    this.tiles = new Float32Array(maxCount);
    this.startSizes = new Float32Array(maxCount);
    this.endSizes = new Float32Array(maxCount);
    this.baseAlphas = new Float32Array(maxCount);

    for (let i = 0; i < maxCount; i++) {
      this.ages[i] = 1;
      this.lifetimes[i] = 1;
    }

    this.geometry = new THREE.BufferGeometry();
    this.posAttr = new THREE.BufferAttribute(this.positions, 3).setUsage(THREE.DynamicDrawUsage);
    this.colAttr = new THREE.BufferAttribute(this.colors, 3).setUsage(THREE.DynamicDrawUsage);
    this.sizeAttr = new THREE.BufferAttribute(this.sizes, 1).setUsage(THREE.DynamicDrawUsage);
    this.alphaAttr = new THREE.BufferAttribute(this.alphas, 1).setUsage(THREE.DynamicDrawUsage);
    this.rotAttr = new THREE.BufferAttribute(this.rots, 1).setUsage(THREE.DynamicDrawUsage);
    this.tileAttr = new THREE.BufferAttribute(this.tiles, 1).setUsage(THREE.DynamicDrawUsage);

    this.geometry.setAttribute('position', this.posAttr);
    this.geometry.setAttribute('aColor', this.colAttr);
    this.geometry.setAttribute('aSize', this.sizeAttr);
    this.geometry.setAttribute('aAlpha', this.alphaAttr);
    this.geometry.setAttribute('aRot', this.rotAttr);
    this.geometry.setAttribute('aTile', this.tileAttr);

    this.material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      uniforms: {
        uAtlas: { value: atlasTexture },
        uPointScale: { value: 600.0 },
        uLight: { value: new THREE.Color(1, 1, 1) },
      },
      vertexShader: /* glsl */ `
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aAlpha;
        attribute float aRot;
        attribute float aTile;

        varying vec3 vColor;
        varying float vAlpha;
        varying float vRot;
        varying float vTile;

        uniform float uPointScale;
        void main() {
          vColor = aColor;
          vAlpha = aAlpha;
          vRot = aRot;
          vTile = aTile;
          vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
          gl_Position = projectionMatrix * mvPosition;
          gl_PointSize = clamp(aSize * (uPointScale / max(1.0, -mvPosition.z)), 0.0, 220.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform sampler2D uAtlas;
        uniform vec3 uLight;
        varying vec3 vColor;
        varying float vAlpha;
        varying float vRot;
        varying float vTile;

        void main() {
          if (vAlpha <= 0.004) discard;
          vec2 centered = gl_PointCoord - 0.5;
          float c = cos(vRot);
          float s = sin(vRot);
          vec2 rotated = vec2(
            centered.x * c - centered.y * s,
            centered.x * s + centered.y * c
          ) + 0.5;
          if (rotated.x < 0.0 || rotated.x > 1.0 || rotated.y < 0.0 || rotated.y > 1.0) discard;

          float colIdx = mod(floor(vTile + 0.5), 2.0);
          float rowIdx = floor((vTile + 0.5) / 2.0);
          vec2 atlasUv = (vec2(colIdx, rowIdx) + clamp(rotated, 0.02, 0.98)) * 0.5;

          vec4 tex = texture2D(uAtlas, atlasUv);
          float a = tex.a * vAlpha;
          if (a <= 0.004) discard;

          gl_FragColor = vec4(vColor * uLight * tex.rgb, a);
        }
      `,
    });

    this.points = new THREE.Points(this.geometry, this.material);
    this.points.frustumCulled = false;
    this.points.renderOrder = 7;
  }

  spawn(x, y, z, vx, vy, vz, r, g, b, lifetime, startSize, endSize, baseAlpha, gravity = -9.8, drag = 0.2) {
    const i = this.cursor;
    this.cursor = (this.cursor + 1) % this.maxCount;
    const i3 = i * 3;
    this.positions[i3] = x;
    this.positions[i3 + 1] = y;
    this.positions[i3 + 2] = z;
    this.velocities[i3] = vx;
    this.velocities[i3 + 1] = vy;
    this.velocities[i3 + 2] = vz;
    this.colors[i3] = r;
    this.colors[i3 + 1] = g;
    this.colors[i3 + 2] = b;
    this.gravities[i] = gravity;
    this.drags[i] = drag;
    this.ages[i] = 0;
    this.lifetimes[i] = lifetime;
    this.startSizes[i] = startSize;
    this.endSizes[i] = endSize;
    this.baseAlphas[i] = baseAlpha;
    this.sizes[i] = startSize;
    this.alphas[i] = baseAlpha;
    this.rots[i] = Math.random() * Math.PI * 2;
    this.rotSpeeds[i] = (Math.random() - 0.5) * 2.2;
    this.tiles[i] = Math.floor(Math.random() * 4);
  }

  clear() {
    for (let i = 0; i < this.maxCount; i++) {
      this.ages[i] = this.lifetimes[i];
      this.alphas[i] = 0;
    }
    this.alphaAttr.needsUpdate = true;
  }

  shiftX(dx) {
    for (let i = 0; i < this.maxCount; i++) this.positions[i * 3] += dx;
    this.posAttr.needsUpdate = true;
  }
}

/**
 * Create 8 lightweight animated ocean gulls gliding around the stern and quarters.
 */
function createSeabirds() {
  const group = new THREE.Group();

  const wingGeom = new THREE.BufferGeometry();
  // 2 triangles forming a swept gull wing extending along +z (0..0.95m)
  const verts = new Float32Array([
    0.18, 0.0, 0.0,
    -0.18, 0.0, 0.0,
    0.04, 0.06, 0.55,
    0.04, 0.06, 0.55,
    -0.18, 0.0, 0.0,
    -0.24, -0.02, 0.98,
  ]);
  wingGeom.setAttribute('position', new THREE.BufferAttribute(verts, 3));
  wingGeom.computeVertexNormals();

  const birdMat = new THREE.MeshStandardMaterial({
    color: 0xe8e4dc,
    roughness: 0.7,
    side: THREE.DoubleSide,
  });

  const birds = [];
  for (let i = 0; i < 8; i++) {
    const bird = new THREE.Group();
    const leftWing = new THREE.Mesh(wingGeom, birdMat);
    leftWing.scale.z = -1;
    const rightWing = new THREE.Mesh(wingGeom, birdMat);
    bird.add(leftWing, rightWing);
    group.add(bird);

    birds.push({
      bird,
      leftWing,
      rightWing,
      phase: i * 1.17,
      speed: 0.22 + (i % 3) * 0.06,
      radiusX: 70 + (i % 4) * 32,
      radiusZ: 45 + (i % 3) * 25,
      centerX: -95 - (i % 3) * 45,
      baseY: 16 + (i % 4) * 7.5,
    });
  }

  return {
    group,
    update(time, shipPos) {
      for (const b of birds) {
        const ang = time * b.speed + b.phase;
        const x = shipPos.x + b.centerX + Math.cos(ang) * b.radiusX;
        const z = shipPos.z + Math.sin(ang) * b.radiusZ;
        const y = b.baseY + Math.sin(time * 0.8 + b.phase) * 3.2;

        const nextAng = ang + 0.05;
        const nx = shipPos.x + b.centerX + Math.cos(nextAng) * b.radiusX;
        const nz = shipPos.z + Math.sin(nextAng) * b.radiusZ;

        b.bird.position.set(x, y, z);
        b.bird.rotation.y = Math.atan2(-(nz - z), nx - x);

        const flap = Math.sin(time * 5.5 + b.phase) * 0.35 * (0.5 + 0.5 * Math.sin(time * 0.7 + b.phase));
        b.leftWing.rotation.x = -flap;
        b.rightWing.rotation.x = flap;
      }
    },
  };
}

/**
 * Create and manage frothy sea spray, 2x2-atlas funnel smoke, funnel steam wisps, and seabirds.
 */
export function createOceanEffects(scene, shipData) {
  const tmpLight = new THREE.Color();
  let plume = null;
  let bowSpray = null;
  const plumeAnchors = [0, 1, 2].map(() => new THREE.Vector3());
  const plumeStrength = [0, 0, 0];
  const sprayAtlas = makeSpraySprites();
  const smokeAtlas = makeSmokeSprites();
  const steamTex = createSoftSpriteTexture(128);
  const starTex = createAdditiveStarTexture(128);

  const foamPool = new FoamPool(3200, sprayAtlas);
  scene.add(foamPool.points);

  const smokePool = new SmokePool(420, smokeAtlas);
  scene.add(smokePool.points);

  const steamPool = new SteamPool(240, steamTex);
  scene.add(steamPool.points);

  const burstPool = new BurstPool(3600, sprayAtlas);
  scene.add(burstPool.points);

  const glowPool = new AdditiveGlowPool(900, starTex);
  scene.add(glowPool.points);

  const seabirds = createSeabirds();
  scene.add(seabirds.group);

  const tmpVec = new THREE.Vector3();
  let foamAccum = 0;
  let smokeAccum = 0;
  let steamAccum = 0;
  let churnAccum = 0;

  const activeRockets = [];
  const activeFlares = [];
  let flareFlash = { intensity: 0, currentIntensity: 0, age: 0, duration: 4.6, pos: new THREE.Vector3() };

  const rates = {
    foamRate: 1.0,
    smokeIntensity: 1.0,
    steamBoost: 1.0,
    funnel1Active: true,
    funnelActive: [true, true, true],
    brokenShafts: [false, false, false, false],
    bowSmokeActive: true,
    nightFactor: 0.0,
    shipSpeed: 11.0,
    shipYaw: 0,
    churnOrigin: new THREE.Vector3(),
    churnRX: 10,
    churnRZ: 10,
    churnYaw: 0,
    churnRate: 0.0,
  };

  const spawnRocketStars = (burstPos, flareLight) => {
    // Blinding magnesium ignition flash
    glowPool.spawn(
      burstPos.x, burstPos.y, burstPos.z,
      0, 0, 0,
      3.8, 3.9, 4.2,
      0.52,
      19.0, 3.2, 1.0,
      0.0, 0.0
    );

    // 18 persistent parachute star-shell entities leaving glowing smoke-spark trails
    for (let p = 0; p < 18; p++) {
      const th = (p / 18) * Math.PI * 2 + Math.random() * 0.35;
      const ph = 0.45 + Math.random() * 1.4;
      const spd = 10 + Math.random() * 12;
      activeFlares.push({
        pos: burstPos.clone(),
        vel: new THREE.Vector3(
          Math.sin(ph) * Math.cos(th) * spd,
          Math.cos(ph) * spd + 5.5,
          Math.sin(ph) * Math.sin(th) * spd
        ),
        age: 0,
        life: 3.8 + Math.random() * 1.0,
        trailAccum: 0,
        warm: p % 3 === 0,
      });
    }

    // 95 crisp radiant magnesium burst stars
    for (let k = 0; k < 95; k++) {
      const th = Math.random() * Math.PI * 2;
      const ph = Math.acos(2 * Math.random() - 1);
      const spd = 9 + Math.random() * 18;
      const vx = Math.sin(ph) * Math.cos(th) * spd;
      const vy = Math.cos(ph) * spd + 3.5;
      const vz = Math.sin(ph) * Math.sin(th) * spd;
      const warm = Math.random() < 0.28;
      glowPool.spawn(
        burstPos.x,
        burstPos.y,
        burstPos.z,
        vx,
        vy,
        vz,
        warm ? 2.8 : 2.5,
        warm ? 2.2 : 2.65,
        warm ? 1.35 : 3.0,
        2.6 + Math.random() * 1.4,
        2.1 + Math.random() * 0.9,
        0.35,
        0.96,
        -4.5,
        0.65
      );
    }

    // Light wispy gunsmoke veil (not a dense blob)
    for (let s = 0; s < 26; s++) {
      const ang = Math.random() * Math.PI * 2;
      const spd = 1.5 + Math.random() * 4.0;
      burstPool.spawn(
        burstPos.x + (Math.random() - 0.5) * 3,
        burstPos.y + (Math.random() - 0.5) * 3,
        burstPos.z + (Math.random() - 0.5) * 3,
        Math.cos(ang) * spd,
        (Math.random() - 0.3) * 2.5,
        Math.sin(ang) * spd,
        0.55, 0.62, 0.72,
        2.4 + Math.random() * 1.4,
        3.0, 11.5, 0.18,
        -0.3, 0.85
      );
    }

    if (flareLight) {
      flareFlash.pos.copy(burstPos);
      flareFlash.intensity = 1700;
      flareFlash.currentIntensity = 1700;
      flareFlash.age = 0;
      flareLight.position.copy(burstPos);
      flareLight.intensity = flareFlash.intensity;
    }
  };

  return {
    sprayAtlas,
    get foamRate() {
      return rates.foamRate;
    },
    foamPoints: foamPool.points,
    smokePoints: smokePool.points,
    steamPoints: steamPool.points,
    burstPoints: burstPool.points,
    glowPoints: glowPool.points,
    birdGroup: seabirds.group,

    setEffectRates(next) {
      Object.assign(rates, next);
      if (typeof next.funnel1Active === 'boolean' && !next.funnelActive) {
        rates.funnelActive[0] = next.funnel1Active;
      }
    },

    /** Water thrown up by the stem. */
    setBowSpray(b) {
      bowSpray = b;
      for (const o of b.objects) scene.add(o);
    },

    /** Volumetric funnel smoke, driven from here and drawn by the scene pass. */
    setPlume(p) {
      plume = p;
    },

    clearTransientSmoke() {
      if (plume) plume.clear();
      for (let i = 0; i < smokePool.maxCount; i++) {
        smokePool.ages[i] = smokePool.lifetimes[i];
        smokePool.alphas[i] = 0;
      }
      smokePool.alphaAttr.needsUpdate = true;
      for (let i = 0; i < steamPool.maxCount; i++) {
        steamPool.ages[i] = steamPool.lifetimes[i];
        steamPool.alphas[i] = 0;
      }
      steamPool.alphaAttr.needsUpdate = true;
    },

    getFlareState() {
      return {
        pos: flareFlash.pos,
        intensity: flareFlash.currentIntensity / 2800.0,
      };
    },

    spawnIceImpact(worldPos) {
      for (let k = 0; k < 180; k++) {
        const isMist = k > 125;
        const sideSign = Math.random() < 0.4 ? -1 : 1; // spray onto forecastle deck & into sea
        burstPool.spawn(
          worldPos.x + (Math.random() - 0.5) * 14,
          worldPos.y + Math.random() * 6,
          worldPos.z + (Math.random() - 0.5) * 4,
          -4 - Math.random() * 10,
          isMist ? 4 + Math.random() * 8 : 3 + Math.random() * 12,
          sideSign * (2 + Math.random() * 9),
          isMist ? 0.78 : 0.88,
          isMist ? 0.92 : 0.96,
          1.0,
          isMist ? 2.4 + Math.random() * 1.6 : 1.8 + Math.random() * 1.4,
          isMist ? 2.6 : 1.3,
          isMist ? 10.0 : 2.4,
          isMist ? 0.5 : 0.9,
          isMist ? -3.5 : -11.5,
          isMist ? 0.75 : 0.15
        );
      }
    },

    /**
     * Something heavy hitting the sea. `height` is how high the water is thrown, in metres; everything
     * follows from that under ordinary gravity. (`rx`, `rz`) is the half-size of what hit, along `yaw`.
     */
    spawnSplash(worldPos, height = 6, rx = 2, rz = 2, yaw = 0) {
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      const vTop = Math.sqrt(2 * 9.81 * height);
      const size = 0.45 + Math.sqrt(height) * 0.62;
      const n = Math.round(Math.min(340, 26 + height * 16 + (rx + rz) * 5));
      for (let k = 0; k < n; k++) {
        const ang = Math.random() * Math.PI * 2;
        const ex = Math.cos(ang) * rx;
        const ez = Math.sin(ang) * rz;
        const kind = k / n; // jets, then the outward curtain, then hanging mist
        const up = kind < 0.4 ? 0.55 + 0.45 * Math.random() : kind < 0.8 ? 0.25 + 0.4 * Math.random() : 0.12 + 0.25 * Math.random();
        const vy = vTop * up;
        const out = vTop * (kind < 0.4 ? 0.06 + 0.16 * Math.random() : 0.2 + 0.32 * Math.random());
        const mist = kind >= 0.8;
        burstPool.spawn(
          worldPos.x + ex * cy + ez * sy,
          Math.max(0.1, worldPos.y + Math.random() * 0.4),
          worldPos.z - ex * sy + ez * cy,
          (Math.cos(ang) * cy + Math.sin(ang) * sy) * out,
          vy,
          (-Math.cos(ang) * sy + Math.sin(ang) * cy) * out,
          0.88, 0.93, 0.97,
          mist ? 2.2 + Math.random() * 1.6 : (2 * vy) / 9.81 + 0.25,
          size * (mist ? 1.3 : 0.55 + Math.random() * 0.4),
          size * (mist ? 4.6 : 2.3 + Math.random() * 1.1),
          mist ? 0.14 : 0.3 + Math.random() * 0.2,
          mist ? -1.6 : -9.81,
          mist ? 0.9 : 0.12
        );
      }
    },

    /** Air driven out through the surface: low domes of white water that collapse where they rise. */
    spawnBoil(worldPos, rx, rz, yaw, count, power = 1) {
      const cy = Math.cos(yaw);
      const sy = Math.sin(yaw);
      for (let k = 0; k < count; k++) {
        // Each dome is a clump of overlapping puffs, never a lone ball
        const ang = Math.random() * Math.PI * 2;
        const r = Math.sqrt(Math.random());
        const ex = Math.cos(ang) * rx * r;
        const ez = Math.sin(ang) * rz * r;
        const top = (0.3 + Math.random() * 2.4) * power;
        const wide = 0.8 + Math.random() * 1.6;
        for (let j = 0; j < 4; j++) {
          const mist = j === 3;
          const vy = Math.sqrt(2 * 9.81 * top) * (0.45 + 0.55 * Math.random());
          const ox = (Math.random() - 0.5) * wide * 2;
          const oz = (Math.random() - 0.5) * wide * 2;
          burstPool.spawn(
            worldPos.x + ex * cy + ez * sy + ox,
            worldPos.y - 0.2,
            worldPos.z - ex * sy + ez * cy + oz,
            ox * 0.9,
            vy,
            oz * 0.9,
            0.88, 0.93, 0.97,
            mist ? 1.8 + Math.random() : (2 * vy) / 9.81 + 0.5,
            (mist ? 1.8 : 1.3) + Math.random() * power,
            (mist ? 6.5 : 4.0) + Math.random() * 2.5 * power,
            mist ? 0.08 : 0.17 + Math.random() * 0.12,
            mist ? -2.2 : -9.81,
            mist ? 0.8 : 0.25
          );
        }
      }
    },

    spawnFunnelSootBurst(worldPos) {
      for (let k = 0; k < 55; k++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 2 + Math.random() * 8;
        const isSteam = k > 32;
        burstPool.spawn(
          worldPos.x + (Math.random() - 0.5) * 4,
          worldPos.y + Math.random() * 3,
          worldPos.z + (Math.random() - 0.5) * 4,
          Math.cos(ang) * spd,
          3 + Math.random() * 8,
          Math.sin(ang) * spd,
          isSteam ? 0.85 : 0.14,
          isSteam ? 0.88 : 0.14,
          isSteam ? 0.92 : 0.16,
          2.6 + Math.random() * 1.8,
          3.2, 12.5,
          isSteam ? 0.45 : 0.62,
          -1.2, 0.65
        );
      }
    },

    spawnDeckFloodSpray(worldPos, halfW = 10) {
      for (let k = 0; k < 6; k++) {
        const side = Math.random() < 0.5 ? -1 : 1;
        burstPool.spawn(
          worldPos.x + (Math.random() - 0.5) * 14,
          worldPos.y + 0.4 + Math.random() * 1.2,
          worldPos.z + side * (halfW * (0.4 + Math.random() * 0.65)),
          -1.5 + (Math.random() - 0.5) * 3,
          2.0 + Math.random() * 3.8,
          side * (1.8 + Math.random() * 3.5),
          0.82, 0.9, 0.96,
          1.2 + Math.random() * 0.9,
          1.6, 5.2, 0.34,
          -9.5, 0.45
        );
      }
    },

    spawnBreakSparks(worldPos) {
      for (let k = 0; k < 75; k++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 5 + Math.random() * 18;
        glowPool.spawn(
          worldPos.x + (Math.random() - 0.5) * 3,
          worldPos.y + Math.random() * 8,
          worldPos.z + (Math.random() - 0.5) * 16,
          Math.cos(ang) * spd * 0.6,
          5 + Math.random() * 15,
          Math.sin(ang) * spd,
          3.2,
          1.6 + Math.random() * 0.9,
          0.45,
          0.8 + Math.random() * 1.1,
          1.2,
          0.25,
          0.98,
          -14.5,
          0.12
        );
      }
      // Soot burst from snapping boiler uptakes
      for (let s = 0; s < 30; s++) {
        const ang = Math.random() * Math.PI * 2;
        burstPool.spawn(
          worldPos.x + (Math.random() - 0.5) * 5,
          worldPos.y + 4 + Math.random() * 6,
          worldPos.z + (Math.random() - 0.5) * 14,
          Math.cos(ang) * 4,
          3 + Math.random() * 7,
          Math.sin(ang) * 4,
          0.22, 0.22, 0.24,
          2.2 + Math.random() * 1.4,
          2.8, 10.0, 0.45,
          -1.5, 0.6
        );
      }
    },

    spawnWhistleSteam(worldPos) {
      for (let k = 0; k < 28; k++) {
        steamPool.spawn(
          worldPos.x + (Math.random() - 0.5) * 0.35,
          worldPos.y + Math.random() * 0.4,
          worldPos.z + (Math.random() - 0.5) * 0.35,
          -1.2 + (Math.random() - 0.5) * 1.6,
          6.5 + Math.random() * 6.5,
          (Math.random() - 0.5) * 1.6,
          1.4 + Math.random() * 0.9,
          0.6, 5.2, 0.34
        );
      }
    },

    spawnScrapeSpray(worldPos, sideSign = 1) {
      for (let k = 0; k < 22; k++) {
        const isMist = k > 12;
        burstPool.spawn(
          worldPos.x + (Math.random() - 0.5) * 4.5,
          worldPos.y + Math.random() * 2.2,
          worldPos.z + (Math.random() - 0.5) * 1.8,
          -3.5 - Math.random() * 6.5,
          isMist ? 3.0 + Math.random() * 5.0 : 2.0 + Math.random() * 7.5,
          sideSign * (1.5 + Math.random() * 5.5) + (Math.random() < 0.35 ? -6.0 * sideSign : 0),
          0.86, 0.94, 1.0,
          isMist ? 1.8 + Math.random() * 1.2 : 1.1 + Math.random() * 0.9,
          isMist ? 1.8 : 0.9,
          isMist ? 6.8 : 2.4,
          isMist ? 0.38 : 0.72,
          isMist ? -3.5 : -11.0,
          isMist ? 0.7 : 0.25
        );
      }
    },

    spawnGuyWireSnap(worldPos) {
      for (let k = 0; k < 26; k++) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 4 + Math.random() * 12;
        glowPool.spawn(
          worldPos.x + (Math.random() - 0.5) * 2.5,
          worldPos.y + (Math.random() - 0.5) * 4.0,
          worldPos.z + (Math.random() - 0.5) * 3.0,
          Math.cos(ang) * spd,
          2 + Math.random() * 10,
          Math.sin(ang) * spd,
          3.4, 2.2 + Math.random() * 0.8, 0.65,
          0.55 + Math.random() * 0.55,
          1.1, 0.2, 0.96,
          -14.0, 0.2
        );
      }
    },

    launchDistressRocket(originWorldPos, flareLight = null) {
      activeRockets.push({
        pos: originWorldPos.clone(),
        vel: new THREE.Vector3(2.5 + (Math.random() - 0.5) * 3, 36, 4.0 + (Math.random() - 0.5) * 4),
        age: 0,
        fuse: 1.55,
        trailAccum: 0,
        flareLight,
      });
    },

    spawnRocketBurstAt(burstPos, flareLight = null) {
      spawnRocketStars(burstPos, flareLight);
    },

    resetSinkingEffects(flareLight = null) {
      activeRockets.length = 0;
      activeFlares.length = 0;
      burstPool.clear();
      glowPool.clear();
      this.clearTransientSmoke();
      flareFlash.intensity = 0;
      flareFlash.currentIntensity = 0;
      if (flareLight) flareLight.intensity = 0;
      Object.assign(rates, {
        foamRate: 1.0,
        smokeIntensity: 1.0,
        steamBoost: 1.0,
        funnel1Active: true,
        funnelActive: [true, true, true],
        brokenShafts: [false, false, false, false],
        bowSmokeActive: true,
        nightFactor: 0.0,
        churnRate: 0.0,
      });
    },

    update(dt, time, shipGroup, sunDir, sunColor, pointScale, seaState = 1.0, camera = null, flareLight = null, sunIrradiance = null, ambient = null) {
      foamPool.material.uniforms.uPointScale.value = pointScale;
      smokePool.material.uniforms.uPointScale.value = pointScale;
      steamPool.material.uniforms.uPointScale.value = pointScale;
      burstPool.material.uniforms.uPointScale.value = pointScale;
      glowPool.material.uniforms.uPointScale.value = pointScale;

      if (sunDir) {
        foamPool.material.uniforms.uSunDir.value.copy(sunDir).normalize();
        smokePool.material.uniforms.uSunDir.value.copy(sunDir).normalize();
      }
      if (camera) foamPool.material.uniforms.uEye.value.copy(camera.position);
      foamPool.material.uniforms.uShip.value.set(shipGroup.position.x, shipGroup.position.z);

      if (sunColor) {
        // White water and steam take the colour of whatever is lighting them
        const irr = sunIrradiance || sunColor;
        const amb = ambient || sunColor;
        // Droplets scatter all colours alike, so spray stays whiter than the sky that lights it
        const foamCol = foamPool.material.uniforms.uColor.value.copy(amb).multiplyScalar(1.35).add(tmpLight.copy(irr).multiplyScalar(0.10));
        const foamLum = foamCol.r * 0.2126 + foamCol.g * 0.7152 + foamCol.b * 0.0722;
        foamCol.lerp(tmpLight.setScalar(foamLum * 1.08), 0.5);
        foamPool.material.uniforms.uSunColor.value.copy(irr).multiplyScalar(0.30);
        smokePool.material.uniforms.uSunColor.value.copy(sunIrradiance || sunColor);
        if (ambient) smokePool.material.uniforms.uAmbient.value.copy(ambient);
        burstPool.material.uniforms.uLight.value
          .copy(amb)
          .multiplyScalar(1.3)
          .add(tmpLight.copy(irr).multiplyScalar(0.12))
          .addScalar(0.24 * (rates.nightFactor || 0));
        steamPool.material.uniforms.uColor.value.copy(amb).multiplyScalar(1.25).add(tmpLight.copy(irr).multiplyScalar(0.12));
      }

      seabirds.group.visible = (rates.nightFactor || 0) < 0.45;
      if (seabirds.group.visible) {
        seabirds.update(time, shipGroup.position);
      }

      // Update falling parachute flare stars leaving long sparkling smoke tails
      for (let f = activeFlares.length - 1; f >= 0; f--) {
        const fl = activeFlares[f];
        fl.age += dt;
        if (fl.age >= fl.life) {
          activeFlares.splice(f, 1);
          continue;
        }
        const dragMul = Math.max(0, 1 - 1.35 * dt);
        fl.vel.x *= dragMul;
        fl.vel.z *= dragMul;
        fl.vel.y = fl.vel.y * Math.max(0, 1 - 0.85 * dt) - 2.4 * dt;
        fl.pos.addScaledVector(fl.vel, dt);

        fl.trailAccum += dt * 36;
        while (fl.trailAccum >= 1) {
          fl.trailAccum -= 1;
          const fade = 1.0 - fl.age / fl.life;
          glowPool.spawn(
            fl.pos.x + (Math.random() - 0.5) * 0.3,
            fl.pos.y + (Math.random() - 0.5) * 0.3,
            fl.pos.z + (Math.random() - 0.5) * 0.3,
            (Math.random() - 0.5) * 0.8,
            0.3 + Math.random() * 0.6,
            (Math.random() - 0.5) * 0.8,
            fl.warm ? 2.9 : 2.6,
            fl.warm ? 2.3 : 2.75,
            fl.warm ? 1.45 : 3.2,
            0.55 + Math.random() * 0.45,
            2.4 * fade + 0.5,
            0.35,
            0.88 * fade,
            -0.6,
            0.4
          );
          if (Math.random() < 0.25) {
            burstPool.spawn(
              fl.pos.x, fl.pos.y, fl.pos.z,
              0, 0.35, 0,
              0.68, 0.72, 0.78,
              1.4, 0.85, 2.8, 0.14 * fade,
              0.0, 0.8
            );
          }
        }
      }

      // Update climbing distress rockets & flare light decay
      for (let r = activeRockets.length - 1; r >= 0; r--) {
        const rk = activeRockets[r];
        rk.age += dt;
        rk.vel.y -= 6.0 * dt;
        rk.pos.addScaledVector(rk.vel, dt);
        rk.trailAccum += dt * 75;
        while (rk.trailAccum >= 1) {
          rk.trailAccum -= 1;
          glowPool.spawn(
            rk.pos.x + (Math.random() - 0.5) * 0.25,
            rk.pos.y,
            rk.pos.z + (Math.random() - 0.5) * 0.25,
            (Math.random() - 0.5) * 1.5,
            -3.0,
            (Math.random() - 0.5) * 1.5,
            2.9, 2.2, 1.3,
            0.42,
            1.4, 0.2, 0.92,
            -2.0, 0.3
          );
          if (Math.random() < 0.35) {
            burstPool.spawn(
              rk.pos.x, rk.pos.y, rk.pos.z,
              (Math.random() - 0.5) * 0.8, -0.8, (Math.random() - 0.5) * 0.8,
              0.55, 0.6, 0.68,
              0.9, 1.0, 3.0, 0.18,
              -0.4, 0.6
            );
          }
        }
        if (rk.age >= rk.fuse) {
          spawnRocketStars(rk.pos, rk.flareLight || flareLight);
          activeRockets.splice(r, 1);
        }
      }

      if (flareLight && flareFlash.intensity > 1) {
        flareFlash.age += dt;
        const fT = Math.min(1, flareFlash.age / flareFlash.duration);
        const flicker = 0.88 + 0.12 * Math.sin(time * 28.0);
        flareLight.position.copy(flareFlash.pos);
        flareLight.position.y -= flareFlash.age * 2.5;
        flareFlash.currentIntensity = flareFlash.intensity * Math.pow(1 - fT, 1.35) * flicker;
        flareLight.intensity = flareFlash.currentIntensity;
        if (fT >= 1) {
          flareFlash.intensity = 0;
          flareFlash.currentIntensity = 0;
          flareLight.intensity = 0;
        }
      }

      // Froth kicked up by the screws (the bow has its own spray, see bowspray.js)
      foamAccum += dt * 230 * rates.foamRate;
      const foamSpawns = Math.min(80, Math.floor(foamAccum));
      foamAccum -= foamSpawns;

      // Sinking cauldron surface bubbles
      if (rates.churnRate > 0.01) {
        churnAccum += dt * 260 * rates.churnRate;
        const cSpawns = Math.min(35, Math.floor(churnAccum));
        churnAccum -= cSpawns;
        for (let c = 0; c < cSpawns; c++) {
          // Round the edge of whatever is going down
          const ang = Math.random() * Math.PI * 2;
          const rim = 0.9 + Math.random() * 0.5;
          const ex = Math.cos(ang) * (rates.churnRX + 2) * rim;
          const ez = Math.sin(ang) * (rates.churnRZ + 2) * rim;
          const cyw = Math.cos(rates.churnYaw);
          const syw = Math.sin(rates.churnYaw);
          const cx = rates.churnOrigin.x + ex * cyw + ez * syw;
          const cz = rates.churnOrigin.z - ex * syw + ez * cyw;
          const wh = getWaveHeight(cx, cz, time, seaState);
          foamPool.spawn(
            cx,
            wh + 0.18 + Math.random() * 0.5,
            cz,
            Math.cos(ang) * (0.4 + Math.random() * 1.4),
            0.6 + Math.random() * 1.8,
            Math.sin(ang) * (0.4 + Math.random() * 1.4),
            2.5 + Math.random() * 2.5,
            1.4,
            4.8,
            0.24 * rates.churnRate
          );
        }
      }

      const sx = shipGroup.position.x;
      const sz = shipGroup.position.z;

      for (let s = 0; s < foamSpawns; s++) {
        const spreadZ = (Math.random() - 0.5) * 11;
        const aft = -132 + (Math.random() - 0.5) * 7;
        const cyw = Math.cos(rates.shipYaw);
        const syw = Math.sin(rates.shipYaw);
        const fx = sx + aft * cyw + spreadZ * syw;
        const fz = sz - aft * syw + spreadZ * cyw;
        const va = -1.0 - Math.random() * 1.4;
        const vs = spreadZ * 0.22 + (Math.random() - 0.5) * 1.1;
        const wh = getWaveHeight(fx, fz, time, seaState);
        foamPool.spawn(
          fx,
          wh + 0.14 + Math.random() * 0.18,
          fz,
          va * cyw + vs * syw,
          0.2 + Math.random() * 0.45,
          -va * syw + vs * cyw,
          4.0 + Math.random() * 4.0,
          1.1 + Math.random() * 0.8,
          3.0 + Math.random() * 2.0,
          0.14 + Math.random() * 0.08
        );
      }

      // Update foam particles
      for (let i = 0; i < foamPool.maxCount; i++) {
        const life = foamPool.lifetimes[i];
        let age = foamPool.ages[i];
        if (age >= life) {
          foamPool.alphas[i] = 0;
          continue;
        }
        age += dt;
        foamPool.ages[i] = age;

        const i3 = i * 3;
        const px = foamPool.positions[i3] + foamPool.velocities[i3] * dt;
        const pz = foamPool.positions[i3 + 2] + foamPool.velocities[i3 + 2] * dt;
        const floorY = getWaveHeight(px, pz, time, seaState) + 0.14;

        if (foamPool.positions[i3 + 1] > floorY + 0.02) {
          foamPool.velocities[i3 + 1] -= 9.8 * dt;
        }
        foamPool.velocities[i3] *= Math.max(0, 1 - 0.55 * dt);
        foamPool.velocities[i3 + 2] *= Math.max(0, 1 - 0.45 * dt);

        let py = foamPool.positions[i3 + 1] + foamPool.velocities[i3 + 1] * dt;
        if (py < floorY) {
          py = floorY;
          foamPool.velocities[i3 + 1] = 0;
        }

        foamPool.positions[i3] = px;
        foamPool.positions[i3 + 1] = py;
        foamPool.positions[i3 + 2] = pz;
        foamPool.rots[i] += foamPool.rotSpeeds[i] * dt;

        const t = Math.min(1, age / life);
        const fadeIn = Math.min(1, age / 0.2);
        foamPool.sizes[i] = foamPool.startSizes[i] + (foamPool.endSizes[i] - foamPool.startSizes[i]) * t;
        foamPool.alphas[i] = foamPool.baseAlphas[i] * fadeIn * Math.pow(1 - t, 1.35);
      }
      foamPool.posAttr.needsUpdate = true;
      foamPool.velAttr.needsUpdate = true;
      foamPool.sizeAttr.needsUpdate = true;
      foamPool.alphaAttr.needsUpdate = true;
      foamPool.rotAttr.needsUpdate = true;
      foamPool.tileAttr.needsUpdate = true;

      // Spawn smoke at funnels 1-3 & steam wisps at forward steam pipes using dynamic world anchors
      smokeAccum += dt * 26 * rates.smokeIntensity;
      const smokeSpawns = Math.min(4, Math.floor(smokeAccum));
      smokeAccum -= smokeSpawns;

      steamAccum += dt * 18 * rates.steamBoost;
      const steamSpawns = Math.min(8, Math.floor(steamAccum));
      steamAccum -= steamSpawns;

      if (smokeSpawns > 0 || steamSpawns > 0) {
        shipGroup.updateMatrixWorld(true);
      }

      // Funnel smoke is volumetric: hand the plume each funnel mouth and how hard it is smoking
      if (plume) {
        shipGroup.updateMatrixWorld(true);
        const anchors = shipData.funnelSmokeAnchors || [];
        for (let idx = 0; idx < 3; idx++) {
          if (!anchors[idx]) continue;
          anchors[idx].getWorldPosition(plumeAnchors[idx]);
          const on = rates.bowSmokeActive && plumeAnchors[idx].y > 1.5 && (!rates.funnelActive || rates.funnelActive[idx]);
          plumeStrength[idx] = on ? rates.smokeIntensity * [1.0, 0.9, 0.72][idx] : 0;
        }
        if (!plume.ready) plume.prewarm(plumeAnchors, rates.shipSpeed, plumeStrength);
        plume.update(dt, plumeAnchors, plumeStrength);
      }

      if (smokeSpawns > 0 && rates.brokenShafts && shipData.funnelCasingAnchors) {
        for (let idx = 0; idx < shipData.funnelCasingAnchors.length; idx++) {
          if (!rates.brokenShafts[idx]) continue;
          shipData.funnelCasingAnchors[idx].getWorldPosition(tmpVec);
          if (tmpVec.y < 0.6) continue;
          for (let s = 0; s < Math.min(2, smokeSpawns); s++) {
            smokePool.spawn(
              tmpVec.x + (Math.random() - 0.5) * 2.8,
              tmpVec.y + Math.random() * 0.5,
              tmpVec.z + (Math.random() - 0.5) * 2.2,
              (Math.random() - 0.5) * 2.4,
              2.6 + Math.random() * 2.2,
              (Math.random() - 0.5) * 2.0,
              5.5 + Math.random() * 2.5,
              3.0, 14.0, 0.16
            );
          }
        }
      }

      if (steamSpawns > 0 && shipData.steamVentAnchors && rates.bowSmokeActive) {
        const vAnchors = shipData.steamVentAnchors;
        for (let idx = 0; idx < vAnchors.length; idx++) {
          const activeFlag = rates.funnelActive ? rates.funnelActive[idx] : idx !== 0 || rates.funnel1Active;
          if (!activeFlag) continue;
          vAnchors[idx].getWorldPosition(tmpVec);
          if (tmpVec.y < 1.5) continue;
          for (let s = 0; s < steamSpawns; s++) {
            steamPool.spawn(
              tmpVec.x + (Math.random() - 0.5) * 0.4,
              tmpVec.y + Math.random() * 0.3,
              tmpVec.z + (Math.random() - 0.5) * 0.4,
              -0.8 + (Math.random() - 0.5) * 1.2,
              2.2 + Math.random() * 2.4 * Math.min(2.2, rates.steamBoost * 0.5),
              0.6 + (Math.random() - 0.5) * 0.8,
              2.2 + Math.random() * 1.4,
              0.8,
              4.5 + Math.min(4.0, rates.steamBoost * 0.6),
              Math.min(0.26, (0.12 + Math.random() * 0.04) * Math.min(2.0, rates.steamBoost * 0.4))
            );
          }
        }
      }

      // Update smoke
      for (let i = 0; i < smokePool.maxCount; i++) {
        const life = smokePool.lifetimes[i];
        let age = smokePool.ages[i];
        if (age >= life) {
          smokePool.alphas[i] = 0;
          continue;
        }
        age += dt;
        smokePool.ages[i] = age;

        const i3 = i * 3;
        smokePool.velocities[i3 + 1] *= Math.max(0, 1 - 0.10 * dt);
        smokePool.velocities[i3 + 2] += (0.55 - smokePool.velocities[i3 + 2] * 0.03) * dt;

        const curl = Math.sin(time * 0.45 + i * 0.7) * 0.9;
        smokePool.positions[i3] += smokePool.velocities[i3] * dt;
        smokePool.positions[i3 + 1] += (smokePool.velocities[i3 + 1] + curl * 0.25) * dt;
        smokePool.positions[i3 + 2] += (smokePool.velocities[i3 + 2] + curl) * dt;
        smokePool.rots[i] += smokePool.rotSpeeds[i] * dt;

        const t = Math.min(1, age / life);
        const fadeIn = Math.min(1, age / 0.45);
        smokePool.mixes[i] = t;
        smokePool.sizes[i] = smokePool.startSizes[i] + (smokePool.endSizes[i] - smokePool.startSizes[i]) * Math.pow(t, 0.78);
        smokePool.alphas[i] = smokePool.baseAlphas[i] * fadeIn * Math.pow(1 - t, 1.7);
      }
      smokePool.posAttr.needsUpdate = true;
      smokePool.sizeAttr.needsUpdate = true;
      smokePool.alphaAttr.needsUpdate = true;
      smokePool.rotAttr.needsUpdate = true;
      smokePool.tileAttr.needsUpdate = true;
      smokePool.mixAttr.needsUpdate = true;

      // Update steam wisps
      for (let i = 0; i < steamPool.maxCount; i++) {
        const life = steamPool.lifetimes[i];
        let age = steamPool.ages[i];
        if (age >= life) {
          steamPool.alphas[i] = 0;
          continue;
        }
        age += dt;
        steamPool.ages[i] = age;

        const i3 = i * 3;
        steamPool.positions[i3] += steamPool.velocities[i3] * dt;
        steamPool.positions[i3 + 1] += steamPool.velocities[i3 + 1] * dt;
        steamPool.positions[i3 + 2] += steamPool.velocities[i3 + 2] * dt;

        const t = Math.min(1, age / life);
        const fadeIn = Math.min(1, age / 0.25);
        steamPool.sizes[i] = steamPool.startSizes[i] + (steamPool.endSizes[i] - steamPool.startSizes[i]) * t;
        steamPool.alphas[i] = steamPool.baseAlphas[i] * fadeIn * Math.pow(1 - t, 1.6);
      }
      steamPool.posAttr.needsUpdate = true;
      steamPool.sizeAttr.needsUpdate = true;
      steamPool.alphaAttr.needsUpdate = true;

      // Update BurstPool (ice chunks, splashes, break sparks, rocket stars)
      for (let i = 0; i < burstPool.maxCount; i++) {
        const life = burstPool.lifetimes[i];
        let age = burstPool.ages[i];
        if (age >= life) {
          burstPool.alphas[i] = 0;
          continue;
        }
        age += dt;
        burstPool.ages[i] = age;

        const i3 = i * 3;
        const drag = burstPool.drags[i];
        burstPool.velocities[i3] *= Math.max(0, 1 - drag * dt);
        burstPool.velocities[i3 + 2] *= Math.max(0, 1 - drag * dt);
        burstPool.velocities[i3 + 1] += burstPool.gravities[i] * dt;

        burstPool.positions[i3] += burstPool.velocities[i3] * dt;
        burstPool.positions[i3 + 1] += burstPool.velocities[i3 + 1] * dt;
        burstPool.positions[i3 + 2] += burstPool.velocities[i3 + 2] * dt;
        burstPool.rots[i] += burstPool.rotSpeeds[i] * dt;

        const t = Math.min(1, age / life);
        const fadeIn = Math.min(1, age / 0.08);
        burstPool.sizes[i] = burstPool.startSizes[i] + (burstPool.endSizes[i] - burstPool.startSizes[i]) * t;
        burstPool.alphas[i] = burstPool.baseAlphas[i] * fadeIn * Math.pow(1 - t, 1.35);
      }
      burstPool.posAttr.needsUpdate = true;
      burstPool.colAttr.needsUpdate = true;
      burstPool.sizeAttr.needsUpdate = true;
      burstPool.alphaAttr.needsUpdate = true;
      burstPool.rotAttr.needsUpdate = true;
      burstPool.tileAttr.needsUpdate = true;

      // Update AdditiveGlowPool (rocket trails, star shells, electrical break-up sparks)
      for (let i = 0; i < glowPool.maxCount; i++) {
        const life = glowPool.lifetimes[i];
        let age = glowPool.ages[i];
        if (age >= life) {
          glowPool.alphas[i] = 0;
          continue;
        }
        age += dt;
        glowPool.ages[i] = age;

        const i3 = i * 3;
        const drag = glowPool.drags[i];
        glowPool.velocities[i3] *= Math.max(0, 1 - drag * dt);
        glowPool.velocities[i3 + 2] *= Math.max(0, 1 - drag * dt);
        glowPool.velocities[i3 + 1] += glowPool.gravities[i] * dt;

        glowPool.positions[i3] += glowPool.velocities[i3] * dt;
        glowPool.positions[i3 + 1] += glowPool.velocities[i3 + 1] * dt;
        glowPool.positions[i3 + 2] += glowPool.velocities[i3 + 2] * dt;

        const t = Math.min(1, age / life);
        const fadeIn = Math.min(1, age / 0.04);
        glowPool.sizes[i] = glowPool.startSizes[i] + (glowPool.endSizes[i] - glowPool.startSizes[i]) * t;
        glowPool.alphas[i] = glowPool.baseAlphas[i] * fadeIn * Math.pow(1 - t, 1.4);
      }
      glowPool.posAttr.needsUpdate = true;
      glowPool.colAttr.needsUpdate = true;
      glowPool.sizeAttr.needsUpdate = true;
      glowPool.alphaAttr.needsUpdate = true;
    },

    shiftWorld(dx) {
      foamPool.shiftX(dx);
      smokePool.shiftX(dx);
      if (plume) plume.shiftX(dx);
      if (bowSpray) bowSpray.shiftX(dx);
      steamPool.shiftX(dx);
      burstPool.shiftX(dx);
      glowPool.shiftX(dx);
      for (const rk of activeRockets) rk.pos.x += dx;
      for (const fl of activeFlares) fl.pos.x += dx;
      flareFlash.pos.x += dx;
      rates.churnOrigin.x += dx;
    },
  };
}
