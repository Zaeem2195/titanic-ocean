import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

import { createTitanic } from './ship.js';
import { Ocean } from './Ocean.js';
import { SkySystem, SUN_IRRADIANCE, skyRadiance } from './atmosphere.js';
import { createStarfield } from './stars.js';
import { ScenePass } from './post.js';
import { FunnelPlume, WIND } from './plume.js';
import { createOceanEffects } from './effects.js';
import { BowSpray } from './bowspray.js';
import { CameraController } from './camera.js';
import { getWaveHeight } from './waves.js';
import { CinematicShader } from './cinematic.js';
import { SinkingController } from './sinking.js';
import { createSinkingAudio } from './audio.js';
import { Helm } from './helm.js';

const WORLD_WRAP = 20000;
const SUN_AZIMUTH_DEG = 310; // Off the starboard quarter, raking the hull with warm light
const FOG_DENSITY = 0.000085;
const MAX_PIXEL_RATIO = Math.min(window.devicePixelRatio, 2);

// DOM elements
const loadingOverlay = document.getElementById('loading-overlay');
const uiLayer = document.getElementById('ui-layer');
const btnCinematic = document.getElementById('btn-cinematic');
const btnFree = document.getElementById('btn-free');
const btnFilm = document.getElementById('btn-film');
const btnSink = document.getElementById('btn-sink');
const btnSound = document.getElementById('btn-sound');
const actionBanner = document.getElementById('action-banner');
const sunSlider = document.getElementById('sun-slider');
const sunValue = document.getElementById('sun-value');
const seaSlider = document.getElementById('sea-slider');
const seaValue = document.getElementById('sea-value');
const shotNameEl = document.getElementById('shot-name');
const shipSpeedEl = document.getElementById('ship-speed');

// Renderer
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(MAX_PIXEL_RATIO);
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.5;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
document.body.appendChild(renderer.domElement);

const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

// Scene & Fog
const scene = new THREE.Scene();
const fogColor = new THREE.Color(0xd9a27e);
scene.fog = new THREE.FogExp2(fogColor.getHex(), FOG_DENSITY);

const camera = new THREE.PerspectiveCamera(40, window.innerWidth / window.innerHeight, 0.5, 65000);

// Post-processing
const drawSize = renderer.getDrawingBufferSize(new THREE.Vector2());
const composer = new EffectComposer(renderer); // follows the renderer's size and pixel ratio
const scenePass = new ScenePass(scene, camera, drawSize.x, drawSize.y);
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.27,
  0.68,
  1.22
);
if (bloomPass.highPassUniforms && bloomPass.highPassUniforms.smoothWidth) {
  bloomPass.highPassUniforms.smoothWidth.value = 0.55;
}
const outputPass = new OutputPass();
const cinematicPass = new ShaderPass(CinematicShader);
cinematicPass.uniforms.tDepth.value = scenePass.depthTexture;
cinematicPass.uniforms.uAspect.value = window.innerWidth / window.innerHeight;
cinematicPass.uniforms.uTexelSize.value.set(1 / window.innerWidth, 1 / window.innerHeight);

composer.addPass(scenePass);
composer.addPass(bloomPass);
composer.addPass(outputPass);
composer.addPass(cinematicPass);

// Sky, atmosphere and volumetric clouds
const sky = new SkySystem(renderer);
scene.add(sky.sky);
scene.add(sky.clouds);
let lastEnvUpdate = -Infinity;

// Lights
const sunLight = new THREE.DirectionalLight(0xffb070, 2.5);
sunLight.castShadow = true;
sunLight.shadow.mapSize.width = 4096;
sunLight.shadow.mapSize.height = 4096;
sunLight.shadow.camera.near = 1;
sunLight.shadow.camera.far = 1000;
sunLight.shadow.camera.left = -170;
sunLight.shadow.camera.right = 170;
sunLight.shadow.camera.top = 170;
sunLight.shadow.camera.bottom = -170;
sunLight.shadow.bias = -0.0005;
sunLight.shadow.normalBias = 0.5;
scene.add(sunLight);
scene.add(sunLight.target);

const hemiLight = new THREE.HemisphereLight(0xffd6a8, 0x0a2030, 0.45);
scene.add(hemiLight);

// Cold North Atlantic starlight/moonlight rim fill (pre-allocated)
const moonLight = new THREE.DirectionalLight(0xa9c0d8, 0);
scene.add(moonLight);
scene.add(moonLight.target);

// Ship
const shipData = createTitanic(maxAnisotropy);
const ship = shipData.group;
scene.add(ship);

// Starfield
const starfield = createStarfield();
scene.add(starfield.mesh);

// Ocean
const ocean = new Ocean(renderer, sky, { anisotropy: maxAnisotropy });
scene.add(ocean);

// Effects (wave-riding foam + 2x2 atlas smoke + sinking impact/rocket bursts)
const effects = createOceanEffects(scene, shipData);
const plume = new FunnelPlume(sky.noise, drawSize.x >> 1, drawSize.y >> 1);
effects.setPlume(plume);
const bowSpray = new BowSpray(ocean, effects.sprayAtlas);
effects.setBowSpray(bowSpray);
scenePass.plume = plume;

// Pre-allocated point lights for distress flares & foreground lifeboat lantern (zero shader recompiles)
const flareLight = new THREE.PointLight(0xeef6ff, 0, 950, 1.35);
scene.add(flareLight);
const lifeboatLight = new THREE.PointLight(0xffb558, 0, 85, 1.6);
scene.add(lifeboatLight);

// The mirror pass carries solid objects only; the ocean reflects the sky analytically
ocean.setReflectionHideList([
  effects.foamPoints,
  ...bowSpray.objects,
  effects.smokePoints,
  effects.steamPoints,
  effects.burstPoints,
  effects.glowPoints,
  sky.sky,
  sky.clouds,
  starfield.mesh,
]);

// Camera controller
const cameraController = new CameraController(camera, renderer.domElement);

// State
const sunVec = new THREE.Vector3();
const currentSunColor = new THREE.Color();
const neutralLight = new THREE.Color(0.72, 0.72, 0.72);
const fogSunColor = new THREE.Color();
const fogAntiSunColor = new THREE.Color();
const fogDir = new THREE.Vector3();

let sunElevationDeg = 3.0;
let seaState = 1.0;
let filmFxEnabled = true;
let currentSunEmissive = 2.0;
let currentNightFactor = 0.0;

function rebuildEnvironment() {
  scene.environment = sky.buildIBL();
  lastEnvUpdate = performance.now();
}

let baseExposure = 0.8;
let eyeAdapt = 1.0;

function updateSun(deg, immediateEnv = false) {
  sunElevationDeg = THREE.MathUtils.clamp(deg, -6, 20);
  sunSlider.value = sunElevationDeg.toFixed(1);
  sunValue.textContent = `${sunElevationDeg.toFixed(1)}°`;

  const phi = THREE.MathUtils.degToRad(90 - sunElevationDeg);
  const theta = THREE.MathUtils.degToRad(SUN_AZIMUTH_DEG);
  sunVec.setFromSphericalCoords(1, phi, theta).normalize();

  const elevT = THREE.MathUtils.clamp(sunElevationDeg / 15, 0, 1);
  const twilightFactor = THREE.MathUtils.smoothstep(sunElevationDeg, -2.0, 2.5);
  currentNightFactor = THREE.MathUtils.smoothstep(-sunElevationDeg, 0.2, 4.5);

  sky.setSun(sunVec, currentNightFactor, immediateEnv);

  // Direct light is whatever survives the trip through the atmosphere
  const peak = Math.max(sky.sunColor.r, sky.sunColor.g, sky.sunColor.b, 1e-4);
  currentSunColor.copy(sky.sunColor).multiplyScalar(1 / peak);
  // A camera balances for low sun, so white paint reads as warm white rather than orange
  sunLight.color.copy(currentSunColor).lerp(neutralLight, 0.17);
  sunLight.intensity = peak * SUN_IRRADIANCE;
  shipData.hullUniforms.uGlint.value
    .copy(sky.sunColor)
    .multiplyScalar(1.5 * THREE.MathUtils.smoothstep(sunElevationDeg, 0.5, 5));

  // Rails are drawn as unlit lines, so give them the colour lit white paint would have
  shipData.railMat.color
    .copy(sky.sunColor)
    .multiplyScalar(SUN_IRRADIANCE * 0.11)
    .add(sky.ambientColor);

  moonLight.intensity = 0.85 * currentNightFactor;

  hemiLight.intensity = 0.34 * currentNightFactor;
  hemiLight.color.setHex(0x64798f);
  hemiLight.groundColor.setHex(0x081320);

  // Horizon colours toward and away from the sun, for fog on solid objects
  const flat = Math.hypot(sunVec.x, sunVec.z);
  skyRadiance(fogDir.set(sunVec.x / flat, 0.01, sunVec.z / flat), sunVec, fogSunColor);
  skyRadiance(fogDir.set(-sunVec.x / flat, 0.01, -sunVec.z / flat), sunVec, fogAntiSunColor);
  scene.fog.color.copy(fogSunColor).lerp(fogAntiSunColor, 0.6);

  baseExposure = THREE.MathUtils.lerp(
    THREE.MathUtils.lerp(1.0, 0.42, Math.pow(elevT, 0.6)),
    1.5,
    currentNightFactor
  );

  currentSunEmissive = THREE.MathUtils.lerp(1.15, 0.2, elevT) + 2.2 * currentNightFactor;
  shipData.setSunEmissive(currentSunEmissive);

  cinematicPass.uniforms.uSunColor.value.copy(currentSunColor);

  if (immediateEnv) rebuildEnvironment();
}

updateSun(sunElevationDeg, true);

// Procedural Web Audio soundscape & choreographed sinking controller
const audio = createSinkingAudio();
const sinking = new SinkingController({
  scene,
  shipData,
  effects,
  flareLight,
  lifeboatLight,
  audio,
  anisotropy: maxAnisotropy,
  onSunAuto: (deg, immediate) => updateSun(deg, immediate),
});
shipData.passengers.seenBy(camera);
sinking.boats.seenBy(camera);

const helm = new Helm();
ship.rotation.order = 'YZX'; // heading first, then trim, then heel

// UI bindings
function updateActionBanner(caption) {
  if (sinking.active && caption) {
    if (actionBanner.textContent !== caption) {
      actionBanner.textContent = caption;
    }
    actionBanner.classList.remove('hidden');
  } else {
    actionBanner.classList.add('hidden');
  }
}

function syncUI() {
  const isCine = cameraController.mode === 'cinematic';
  btnCinematic.classList.toggle('active', isCine);
  btnFree.classList.toggle('active', !isCine);
  btnFilm.classList.toggle('active', filmFxEnabled);
  btnSound.classList.toggle('active', !audio.isMuted());
  btnSound.textContent = audio.isMuted() ? 'Muted' : 'Audio';
  btnSink.classList.toggle('active', sinking.active);
  btnSink.textContent = sinking.active ? 'Reset Ship' : 'Iceberg / Sink';
  cinematicPass.uniforms.uEnabled.value = filmFxEnabled ? 1.0 : 0.0;
  shotNameEl.textContent =
    sinking.active && isCine ? sinking.phaseName : cameraController.getShotName();
  updateActionBanner(sinking.caption);
}

/** The sinking is worked out for a ship on her first course, so put her back on it before it begins. */
function straighten() {
  if (Math.abs(helm.yaw) > 1e-4 || ship.position.z || Math.abs(helm.speed - 11) > 0.5) {
    effects.clearTransientSmoke();
    ocean.wake.clear();
  }
  helm.reset();
  ship.position.z = 0;
  ship.rotation.set(0, 0, 0);
}

function startSinking() {
  straighten();
  cameraController.setMode('cinematic', ship.position);
  sinking.start(ship.position, sunElevationDeg);
  syncUI();
}

function resetSinking() {
  if (!sinking.active) return;
  sinking.reset(currentSunEmissive);
  helm.reset();
  ocean.wake.clear();
  ship.position.y = 0;
  ship.position.z = 0;
  ship.rotation.set(0, 0, 0);
  smoothedShipY = 0;
  smoothedPitch = 0;
  smoothedRoll = 0;
  cameraController.resetActionCam();
  cameraController.setShot(0);
  syncUI();
}

function setSinkTime(t) {
  if (!sinking.active) {
    straighten();
    cameraController.setMode('cinematic', ship.position);
    sinking.start(ship.position, sunElevationDeg);
  }
  sinking.seek(t);
  syncUI();
}

btnSink.addEventListener('click', () => {
  if (sinking.active) resetSinking();
  else startSinking();
});

btnCinematic.addEventListener('click', () => {
  cameraController.setMode('cinematic', ship.position);
  syncUI();
});

btnFree.addEventListener('click', () => {
  cameraController.setMode('free', ship.position);
  syncUI();
});

btnFilm.addEventListener('click', () => {
  filmFxEnabled = !filmFxEnabled;
  syncUI();
});

btnSound.addEventListener('click', () => {
  audio.setMuted(!audio.isMuted());
  syncUI();
});

sunSlider.addEventListener('input', (e) => {
  sinking.markUserSunOverride();
  updateSun(parseFloat(e.target.value));
});

seaSlider.addEventListener('input', (e) => {
  seaState = THREE.MathUtils.clamp(parseFloat(e.target.value), 0, 2);
  seaValue.textContent = seaState.toFixed(1);
});

const WHISTLE = 2.8; // seconds
let whistleLeft = 0;
let uiVisible = true;
window.addEventListener('keydown', (e) => {
  if (e.target && e.target.tagName === 'INPUT') return;
  const key = e.key.toLowerCase();
  if (key === 'c') {
    cameraController.toggleMode(ship.position);
    syncUI();
  } else if (key === 'g') {
    filmFxEnabled = !filmFxEnabled;
    syncUI();
  } else if (key === 'h') {
    uiVisible = !uiVisible;
    uiLayer.classList.toggle('ui-hidden', !uiVisible);
  } else if (key === 'f') {
    if (!e.repeat && !sinking.active && whistleLeft <= 0) {
      whistleLeft = WHISTLE;
      audio.playWhistle(WHISTLE);
    }
  } else if (key === 'i') {
    if (sinking.active) resetSinking();
    else startSinking();
  } else if (key === 'm') {
    audio.setMuted(!audio.isMuted());
    syncUI();
  } else if (e.code === 'Space') {
    e.preventDefault();
    cameraController.togglePause();
  } else if (key >= '1' && key <= '7') {
    cameraController.setShot(parseInt(key, 10) - 1);
    syncUI();
  }
});

// Resize
function onResize() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  renderer.setSize(w, h);
  composer.setSize(w, h);
  cinematicPass.uniforms.uAspect.value = w / h;
  cinematicPass.uniforms.uTexelSize.value.set(1 / w, 1 / h);
}
window.addEventListener('resize', onResize);

// FPS & test hooks
let fpsFrames = 0;
let fpsLastTime = performance.now();
let currentFps = 60;

window.__app = {
  helm,
  debug: { effects, ship, sunLight, bloomPass, sinking, flareLight, sky, ocean, renderer, scenePass, camera, cameraController, bowSpray },
  setShot(i) {
    cameraController.setShot(i);
    syncUI();
  },
  setSun(deg) {
    updateSun(deg, true);
  },
  setMode(m) {
    cameraController.setMode(m, ship.position);
    syncUI();
  },
  setSea(v) {
    seaState = THREE.MathUtils.clamp(v, 0, 2);
    seaSlider.value = seaState.toFixed(2);
    seaValue.textContent = seaState.toFixed(1);
  },
  setFilm(on) {
    filmFxEnabled = Boolean(on);
    syncUI();
  },
  /** Step the simulation without waiting for the display (used for testing). */
  advance(seconds, step = 1 / 30) {
    for (let t = 0; t < seconds; t += step) frame(step);
  },
  startSinking() {
    startSinking();
  },
  resetSinking() {
    resetSinking();
  },
  setSinkTime(t) {
    setSinkTime(t);
  },
  getState() {
    return {
      fps: Math.round(currentFps),
      mode: cameraController.mode,
      shot: cameraController.currentShot,
      shotName: cameraController.getShotName(),
      sunElevation: sunElevationDeg,
      seaState,
      filmFX: filmFxEnabled,
      shipX: ship.position.x,
      sinkingActive: sinking.active,
      sinkingPhase: sinking.phaseName,
      sinkTime: sinking.t,
    };
  },
};

// Trade resolution for smoothness on slower GPUs
let pixelRatio = MAX_PIXEL_RATIO;
let slowTime = 0;
let slowFrames = 0;
let ratioCeiling = MAX_PIXEL_RATIO; // highest resolution not yet proven too slow
const pageStart = performance.now();
function adaptResolution(rawDt) {
  if (rawDt > 0.25 || document.hidden) return; // tab was in the background
  if (performance.now() - pageStart < 5000) return; // shaders and textures are still warming up
  slowTime += rawDt;
  slowFrames++;
  if (slowTime < 2) return;
  const avg = slowTime / slowFrames;
  slowTime = 0;
  slowFrames = 0;
  let next = pixelRatio;
  if (avg > 1 / 38 && pixelRatio > 0.7) {
    next = Math.max(0.7, pixelRatio * 0.84);
    // Once running, a level that proved too slow is not tried again; start-up hiccups do not count
    if (performance.now() - pageStart > 20000) ratioCeiling = Math.min(ratioCeiling, next);
  } else if (avg < 1 / 55 && pixelRatio < ratioCeiling) {
    next = Math.min(ratioCeiling, pixelRatio / 0.84);
  }
  if (next !== pixelRatio) {
    pixelRatio = next;
    renderer.setPixelRatio(pixelRatio);
    composer.setPixelRatio(pixelRatio);
  }
}

// Main loop
const clock = new THREE.Clock();
const sunProj = new THREE.Vector3();
const smokeSun = new THREE.Color();
const viewDir = new THREE.Vector3();
const apparentWind = new THREE.Vector3();
const smokeSky = new THREE.Color();
let simTime = 0;
let firstFrameRendered = false;
let smoothedShipY = 0;
let smoothedPitch = 0;
let smoothedRoll = 0;

function animate() {
  requestAnimationFrame(animate);
  const raw = clock.getDelta();
  adaptResolution(raw);
  frame(Math.min(raw, 0.1));
}

function frame(dt) {
  simTime += dt;

  // Re-centre the world before anything is worked out in the old coordinates
  if (Math.abs(ship.position.x) > WORLD_WRAP) {
    const back = -Math.sign(ship.position.x) * WORLD_WRAP;
    ship.position.x += back;
    cameraController.shiftWorld(back);
    effects.shiftWorld(back);
    sinking.shiftWorld(back);
    ocean.wake.shiftX(back);
  }

  // Ship motion & sinking choreography
  let sinkResult = null;
  if (sinking.active) {
    sinkResult = sinking.update(dt, simTime, seaState, currentSunEmissive, currentNightFactor);
    shipData.update(simTime, sinkResult.propSpeed, true);
  } else {
    helm.update(dt, ship.position);
    whistleLeft = Math.max(0, whistleLeft - dt);
    const cy = Math.cos(helm.yaw);
    const sy = Math.sin(helm.yaw);
    const seaAt = (lx, lz) => getWaveHeight(ship.position.x + lx * cy + lz * sy, ship.position.z - lx * sy + lz * cy, simTime, seaState);

    const hBow = seaAt(120, 0);
    const hStern = seaAt(-120, 0);
    const hPort = seaAt(0, -14);
    const hStbd = seaAt(0, 14);

    const targetY = (hBow + hStern + hPort + hStbd) * 0.25 - 0.45;
    const targetPitch = Math.atan2(hBow - hStern, 240) * 0.8;
    const targetRoll = Math.atan2(hPort - hStbd, 28) * 0.5;

    const lp = 1 - Math.exp(-dt * 1.5);
    smoothedShipY += (targetY - smoothedShipY) * lp;
    smoothedPitch += (targetPitch - smoothedPitch) * lp;
    smoothedRoll += (targetRoll - smoothedRoll) * lp;

    ship.position.y = smoothedShipY;
    ship.rotation.set(smoothedRoll + helm.heel, helm.yaw, smoothedPitch + helm.trim);
    shipData.update(simTime, helm.revs / 11);
    shipData.setRudderAngle(-helm.rudder * 0.6);
    effects.setEffectRates({
      nightFactor: currentNightFactor,
      shipYaw: helm.yaw,
      shipCourse: helm.course,
      shipSpeed: helm.speed,
      foamRate: helm.drive,
      wash: helm.revs < 0 ? -1 : 1,
      smokeIntensity: helm.smoke,
      blowOff: helm.excess,
      whistle: whistleLeft > 0 ? 0.9 : 0,
    });
  }

  // The wind she feels is the true wind less her own way
  apparentWind.copy(WIND).sub(effects.shipVelocity);
  shipData.setWind(apparentWind, dt);
  const way = sinkResult ? effects.shipVelocity.length() : helm.speed;
  audio.underWay({ speed: way, revs: sinkResult ? sinkResult.propSpeed * 11 : helm.revs, wind: apparentWind.length(), vent: sinkResult ? 0 : helm.excess });
  const knots = Math.round(Math.abs(way) * 1.944);
  const readout = knots === 0 ? 'Stopped' : `${knots} kn${way < 0 ? ' astern' : ''}`;
  if (shipSpeedEl.textContent !== readout) shipSpeedEl.textContent = readout;

  // Sun light & cold night starlight/moonlight rim follow ship (illuminating port hull & rising stern propellers)
  const lightTargetY = Math.max(ship.position.y, -5);
  sunLight.target.position.set(ship.position.x, lightTargetY, ship.position.z);
  sunLight.position.copy(sunLight.target.position).addScaledVector(sunVec, 400);
  sunLight.target.updateMatrixWorld();

  const isPlungeRim = sinking.sternUp;
  moonLight.target.position.set(ship.position.x + (isPlungeRim ? -25 : 0), lightTargetY + (isPlungeRim ? 10 : 0), ship.position.z);
  moonLight.position.set(
    ship.position.x + (isPlungeRim ? -180 : -135),
    lightTargetY + (isPlungeRim ? 125 : 145),
    ship.position.z + (isPlungeRim ? -140 : -190)
  );
  moonLight.intensity = 0.85 * currentNightFactor * (1 + 0.5 * sinking.darkness);
  moonLight.target.updateMatrixWorld();

  // Camera update (clamped above waves)
  cameraController.update(
    dt,
    ship.position,
    (x, z) => getWaveHeight(x, z, simTime, seaState),
    sinkResult ? sinkResult.actionCam : null,
    sinkResult ? 0 : helm.viewYaw
  );
  shipData.passengers.draw(simTime);
  if (sinkResult) {
    if (cameraController.mode === 'cinematic') {
      shotNameEl.textContent = sinkResult.phaseName;
    }
    updateActionBanner(sinkResult.caption);
  } else if (cameraController.mode === 'cinematic') {
    shotNameEl.textContent = cameraController.getShotName();
  }

  // The eye opens up when looking down at dark water and stops down when facing a low sun
  camera.getWorldDirection(viewDir);
  const intoSun = Math.pow(Math.max(0, viewDir.dot(sunVec)), 3) * THREE.MathUtils.smoothstep(sunElevationDeg, -2, 1);
  const lookDown = THREE.MathUtils.smoothstep(-viewDir.y, 0.12, 0.6) * (1 - currentNightFactor);
  const adaptTarget = (1 - 0.24 * intoSun) * (1 + 0.55 * lookDown) * (1 + 0.75 * sinking.darkness);
  eyeAdapt += (adaptTarget - eyeAdapt) * (1 - Math.exp(-dt * 2.2));
  renderer.toneMappingExposure = baseExposure * eyeAdapt;

  // Sky, stars, ocean
  sky.update(dt, simTime, camera);
  if (sky.iblDirty && performance.now() - lastEnvUpdate > 200) rebuildEnvironment();
  starfield.update(simTime, camera, currentNightFactor);
  ocean.update(simTime, camera, ship.position, FOG_DENSITY, seaState, sinkResult ? sinkResult.oceanState : helm.oceanState);

  // Effects
  const pixelHeight = window.innerHeight * renderer.getPixelRatio();
  const pointScale = pixelHeight / (2.0 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)));
  effects.update(
    dt,
    simTime,
    ship,
    sunVec,
    currentSunColor,
    pointScale,
    seaState,
    camera,
    flareLight,
    smokeSun.copy(sky.sunColor).multiplyScalar(SUN_IRRADIANCE),
    smokeSky.copy(sky.ambientColor).addScalar(0.004)
  );

  const sprayRate = sinkResult ? effects.foamRate : helm.spray;
  bowSpray.update(
    dt,
    simTime,
    ship,
    ocean.material.uniforms.uShipYaw.value,
    seaState,
    camera,
    pixelHeight,
    sprayRate
  );
  {
    // Where the sea stands against the plating, in the hull's own heights
    const u = shipData.hullUniforms;
    const cosYaw = Math.cos(ocean.material.uniforms.uShipYaw.value);
    const sinYaw = Math.sin(ocean.material.uniforms.uShipYaw.value);
    const level = (lx) =>
      getWaveHeight(ship.position.x + lx * cosYaw, ship.position.z - lx * sinYaw, simTime, seaState) - ship.position.y - Math.sin(ship.rotation.z) * lx;
    u.uWetTex.value = ocean.material.uniforms.uFoamTex.value;
    u.uDrench.value.set(level(132), level(92), bowSpray.drench, sprayRate);
  }

  // Sun position on screen; occlusion is resolved from the depth buffer on the GPU
  sunProj.copy(camera.position).addScaledVector(sunVec, 10000).project(camera);
  let sunOnScreen = 0.0;
  if (sunProj.z < 1.0 && sunElevationDeg > -1.0) {
    const sx = sunProj.x * 0.5 + 0.5;
    const sy = sunProj.y * 0.5 + 0.5;
    cinematicPass.uniforms.uSunScreen.value.set(sx, sy);
    scenePass.sunScreen.set(sx, sy);
    sunOnScreen =
      THREE.MathUtils.smoothstep(sx, -0.3, 0.0) *
      (1 - THREE.MathUtils.smoothstep(sx, 1.0, 1.3)) *
      THREE.MathUtils.smoothstep(sy, -0.3, 0.0) *
      (1 - THREE.MathUtils.smoothstep(sy, 1.0, 1.3)) *
      THREE.MathUtils.smoothstep(sunElevationDeg, -1.0, 0.8);
  }
  scenePass.light.dir.copy(sunVec);
  scenePass.light.sun.copy(smokeSun);
  scenePass.light.ambient.copy(smokeSky);
  scenePass.shared.uShaft.value = sunOnScreen;
  scenePass.shaftColor.copy(sky.sunColor).multiplyScalar(0.7);
  cinematicPass.uniforms.uSunVisible.value = sunOnScreen;
  cinematicPass.uniforms.uTime.value = simTime;

  // Render
  composer.render();

  if (!firstFrameRendered) {
    firstFrameRendered = true;
    loadingOverlay.classList.add('hidden');
  }

  fpsFrames++;
  const now = performance.now();
  if (now - fpsLastTime >= 1000) {
    currentFps = (fpsFrames * 1000) / (now - fpsLastTime);
    fpsFrames = 0;
    fpsLastTime = now;
  }
}

// The graphics card prepares its programs side by side while the title card is up, rather than one after
// another in the middle of the first frame. Anything it has not finished by then is simply waited for.
{
  renderer.setRenderTarget(scenePass.sceneRT);
  const ready = renderer.compileAsync(scene, camera);
  renderer.setRenderTarget(null);
  Promise.race([ready, new Promise((r) => setTimeout(r, 15000))]).catch(() => {}).then(animate);
}
