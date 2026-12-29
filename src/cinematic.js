import * as THREE from 'three';

/**
 * Display-space post-processing shader applied after OutputPass:
 * chromatic aberration, teal-orange split toning, procedural sun glare + anamorphic streak + ghosts,
 * vignette, and luminance-weighted animated film grain.
 */
export const CinematicShader = {
  uniforms: {
    tDiffuse: { value: null },
    tDepth: { value: null },
    uTime: { value: 0 },
    uAspect: { value: 16 / 9 },
    uSunScreen: { value: new THREE.Vector2(0.5, 0.5) },
    uSunVisible: { value: 0.0 },
    uSunColor: { value: new THREE.Color(0xffc58a) },
    uTexelSize: { value: new THREE.Vector2(1 / 1280, 1 / 720) },
    uEnabled: { value: 1.0 },
  },

  vertexShader: /* glsl */ `
    varying vec2 vUv;
    varying float vSunVis;
    uniform sampler2D tDepth;
    uniform vec2 uSunScreen;
    uniform float uAspect;
    void main() {
      vUv = uv;
      // How much of the sun's surroundings is open sky (funnels and masts block the glare)
      float vis = 0.0;
      for (int i = 0; i < 16; i++) {
        float a = float(i) * 2.39996;
        vec2 p = uSunScreen + vec2(cos(a) / uAspect, sin(a)) * 0.007 * sqrt(float(i) / 16.0);
        p = clamp(p, 0.001, 0.999);
        vis += step(0.9999999, textureLod(tDepth, p, 0.0).r);
      }
      vSunVis = vis / 16.0;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,

  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform float uAspect;
    uniform vec2 uSunScreen;
    uniform float uSunVisible;
    uniform vec3 uSunColor;
    uniform vec2 uTexelSize;
    uniform float uEnabled;

    varying vec2 vUv;
    varying float vSunVis;

    float hash12(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      if (uEnabled < 0.5) {
        gl_FragColor = texture2D(tDiffuse, vUv);
        return;
      }

      // 1. Edge-weighted chromatic aberration
      vec2 offset = vUv - 0.5;
      float r2 = dot(offset, offset);
      vec2 caShift = offset * r2 * 0.0016;
      float red = texture2D(tDiffuse, clamp(vUv + caShift, 0.0, 1.0)).r;
      float green = texture2D(tDiffuse, vUv).g;
      float blue = texture2D(tDiffuse, clamp(vUv - caShift, 0.0, 1.0)).b;
      vec3 col = vec3(red, green, blue);

      // Subtle 4-tap filmic micro-sharpen (rivets, rigging, foam lace)
      vec3 nL = texture2D(tDiffuse, clamp(vUv - vec2(uTexelSize.x, 0.0), 0.0, 1.0)).rgb;
      vec3 nR = texture2D(tDiffuse, clamp(vUv + vec2(uTexelSize.x, 0.0), 0.0, 1.0)).rgb;
      vec3 nU = texture2D(tDiffuse, clamp(vUv + vec2(0.0, uTexelSize.y), 0.0, 1.0)).rgb;
      vec3 nD = texture2D(tDiffuse, clamp(vUv - vec2(0.0, uTexelSize.y), 0.0, 1.0)).rgb;
      vec3 sharpDelta = clamp(col - 0.25 * (nL + nR + nU + nD), -0.06, 0.06);
      col += sharpDelta * 0.18;

      // 2. Procedural sun glare, anamorphic streak & lens ghosts
      float sunVisible = uSunVisible * vSunVis;
      if (sunVisible > 0.001) {
        vec2 aspectScale = vec2(uAspect, 1.0);
        vec2 dSun = (vUv - uSunScreen) * aspectScale;
        float distSun = length(dSun);

        // Soft radial glow
        float glow = exp(-distSun * 5.5) * 0.11 + exp(-distSun * 18.0) * 0.14;

        // Horizontal anamorphic streak
        float dy = abs(vUv.y - uSunScreen.y);
        float dx = abs(vUv.x - uSunScreen.x);
        float streak = exp(-dy * 95.0) * exp(-dx * 2.2) * 0.20;

        // 4 subtle lens flare ghost discs along axis through screen center
        vec2 axis = vec2(0.5) - uSunScreen;
        float ghosts = 0.0;
        float gPos[4];
        gPos[0] = 0.55; gPos[1] = 1.15; gPos[2] = 1.55; gPos[3] = 2.05;
        float gRad[4];
        gRad[0] = 0.032; gRad[1] = 0.055; gRad[2] = 0.025; gRad[3] = 0.072;
        for (int i = 0; i < 4; i++) {
          vec2 gp = uSunScreen + axis * gPos[i];
          float gd = length((vUv - gp) * aspectScale);
          float ring = smoothstep(gRad[i], gRad[i] * 0.65, gd) * 0.035;
          ghosts += ring * (0.6 + 0.4 * smoothstep(gRad[i] * 0.35, gRad[i] * 0.9, gd));
        }

        vec3 flareCol = mix(uSunColor, vec3(1.0, 0.92, 0.8), 0.35);
        col += flareCol * (glow + streak + ghosts) * sunVisible;
      }

      // 3. Teal-orange split toning (16%) & gentle filmic S-curve contrast
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      vec3 shadowTint = vec3(0.11, 0.204, 0.251);    // #1c3440
      vec3 highlightTint = vec3(1.0, 0.773, 0.541);  // #ffc58a
      vec3 splitCol = mix(
        col * mix(vec3(1.0), shadowTint * 2.1, (1.0 - smoothstep(0.0, 0.55, luma))),
        mix(col, col * highlightTint * 1.15, smoothstep(0.45, 1.0, luma)),
        smoothstep(0.25, 0.75, luma)
      );
      col = mix(col, splitCol, 0.16);
      col = mix(col, col * col * (3.0 - 2.0 * col), 0.14);

      // 4. Vignette (0.28)
      float vigDist = length(offset * vec2(1.12, 1.0));
      float vig = 1.0 - smoothstep(0.42, 0.98, vigDist) * 0.28;
      col *= vig;

      // 5. Animated luminance-weighted film grain (0.04)
      float n = hash12(gl_FragCoord.xy + fract(uTime * 17.31) * 917.0) - 0.5;
      float grainWeight = (1.0 - smoothstep(0.55, 1.0, luma)) * 0.04;
      col += n * grainWeight;

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};
