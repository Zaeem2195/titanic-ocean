import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const SHOT_DURATION = 14.0;
const BLEND_DURATION = 3.0;

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export const SHOTS = [
  {
    name: 'Into the Sunset',
    fov: 27,
    eval(shipPos, t) {
      // Off the shaded bow with the sun just ahead of the stem: near silhouette beside the golden road
      const pos = new THREE.Vector3(shipPos.x + 300 - 1.0 * t, 8.5 + 0.1 * t, shipPos.z - 112);
      const lookAt = new THREE.Vector3(shipPos.x + 92, 27, shipPos.z);
      return { pos, lookAt };
    },
  },
  {
    name: 'Wide Sunset Orbit',
    fov: 35,
    eval(shipPos, t) {
      const angle = 0.48 + 0.045 * t;
      const radius = 290;
      const pos = new THREE.Vector3(
        shipPos.x + Math.cos(angle) * radius,
        34,
        shipPos.z + Math.sin(angle) * radius
      );
      const lookAt = new THREE.Vector3(shipPos.x + 8, 16, shipPos.z);
      return { pos, lookAt };
    },
  },
  {
    name: 'Low Bow Approach',
    fov: 32,
    eval(shipPos, t) {
      const f = Math.min(1, t / SHOT_DURATION);
      const pos = new THREE.Vector3(
        shipPos.x + THREE.MathUtils.lerp(200, 160, f),
        THREE.MathUtils.lerp(6.5, 8.5, f),
        shipPos.z + THREE.MathUtils.lerp(52, 72, f)
      );
      const lookAt = new THREE.Vector3(shipPos.x + 40, 18, shipPos.z);
      return { pos, lookAt };
    },
  },
  {
    name: 'Water-Level Tracking',
    fov: 24,
    eval(shipPos, t) {
      const pos = new THREE.Vector3(
        shipPos.x + (-25 + 5 * t),
        4.2,
        shipPos.z + 245
      );
      const lookAt = new THREE.Vector3(shipPos.x, 14, shipPos.z);
      return { pos, lookAt };
    },
  },
  {
    name: 'Aerial Flyover',
    fov: 38,
    eval(shipPos, t) {
      // High off the port bow looking up-sun: long shadows and a sheet of gold beyond the ship
      const angle = 0.02 * t;
      const baseX = 285;
      const baseZ = -108;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const pos = new THREE.Vector3(
        shipPos.x + (baseX * cos - baseZ * sin),
        92,
        shipPos.z + (baseX * sin + baseZ * cos)
      );
      const lookAt = new THREE.Vector3(shipPos.x + 10, 12, shipPos.z);
      return { pos, lookAt };
    },
  },
  {
    name: 'Stern Wake & Horizon',
    fov: 30,
    eval(shipPos, t) {
      const f = Math.min(1, t / SHOT_DURATION);
      const pos = new THREE.Vector3(
        shipPos.x - 350,
        30 + Math.sin(f * Math.PI) * 3.0,
        shipPos.z + 82 - f * 16
      );
      const lookAt = new THREE.Vector3(shipPos.x + 95, 18, shipPos.z - 12);
      return { pos, lookAt };
    },
  },
  {
    name: 'Deck & Funnel Flyby',
    fov: 34,
    eval(shipPos, t) {
      const f = Math.min(1, t / SHOT_DURATION);
      const pos = new THREE.Vector3(
        shipPos.x + THREE.MathUtils.lerp(150, -75, f),
        THREE.MathUtils.lerp(26, 30, f),
        shipPos.z + THREE.MathUtils.lerp(48, 42, f)
      );
      const lookAt = new THREE.Vector3(
        shipPos.x + 25 - 6 * t,
        19,
        shipPos.z
      );
      return { pos, lookAt };
    },
  },
];

export class CameraController {
  constructor(camera, domElement) {
    this.camera = camera;
    this.mode = 'cinematic';
    this.paused = false;

    this.currentShot = 0;
    this.prevShot = 0;
    this.shotTime = 0;
    this.blendTime = BLEND_DURATION;
    this.swayTime = 0;

    this.controls = new OrbitControls(camera, domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.06;
    this.controls.maxPolarAngle = Math.PI * 0.492;
    this.controls.minDistance = 40;
    this.controls.maxDistance = 1200;
    this.controls.enabled = false;

    this.lastShipPos = new THREE.Vector3();
    this.initialized = false;
    this.actionPos = new THREE.Vector3();
    this.actionLook = new THREE.Vector3();
    this.actionInit = false;
  }

  getShotName() {
    if (this.mode === 'free') return 'Free Orbit';
    return SHOTS[this.currentShot].name;
  }

  setShot(index) {
    const i = ((index % SHOTS.length) + SHOTS.length) % SHOTS.length;
    this.currentShot = i;
    this.prevShot = i;
    this.shotTime = 0;
    this.blendTime = BLEND_DURATION;
    if (this.mode !== 'cinematic') {
      this.setMode('cinematic');
    }
  }

  setMode(mode, shipPos = null) {
    if (mode !== 'cinematic' && mode !== 'free') return;
    if (this.mode === mode) return;

    this.mode = mode;
    if (mode === 'free') {
      this.controls.enabled = true;
      const targetPos = shipPos
        ? new THREE.Vector3(shipPos.x, 15, shipPos.z)
        : this.lastShipPos.clone().add(new THREE.Vector3(0, 15, 0));
      this.controls.target.copy(targetPos);
      this.camera.position.y = Math.max(2.5, this.camera.position.y);
      this.camera.fov = 40;
      this.camera.updateProjectionMatrix();
      this.controls.update();
    } else {
      this.controls.enabled = false;
    }
  }

  toggleMode(shipPos) {
    this.setMode(this.mode === 'cinematic' ? 'free' : 'cinematic', shipPos);
    return this.mode;
  }

  togglePause() {
    this.paused = !this.paused;
    return this.paused;
  }

  shiftWorld(dx) {
    this.camera.position.x += dx;
    this.controls.target.x += dx;
    this.lastShipPos.x += dx;
    this.actionPos.x += dx;
    this.actionLook.x += dx;
  }

  resetActionCam() {
    this.actionInit = false;
  }

  /** `heading` is how far the ship has turned from her first course; the shots turn with her. */
  update(dt, shipPos, waveHeightFn = null, actionCam = null, heading = 0) {
    if (!this.initialized) {
      this.lastShipPos.copy(shipPos);
      this.initialized = true;
    }

    const deltaX = shipPos.x - this.lastShipPos.x;
    const deltaZ = shipPos.z - this.lastShipPos.z;
    this.lastShipPos.copy(shipPos);

    if (this.mode === 'free') {
      this.camera.position.x += deltaX;
      this.camera.position.z += deltaZ;
      this.controls.target.x += deltaX;
      this.controls.target.z += deltaZ;
      this.controls.update();
      if (waveHeightFn) {
        const minY = waveHeightFn(this.camera.position.x, this.camera.position.z) + 2.0;
        if (this.camera.position.y < minY) {
          this.camera.position.y = minY;
        }
      }
      return;
    }

    this.swayTime += dt;

    if (actionCam) {
      if (!this.actionInit || actionCam.snap) {
        this.actionPos.copy(actionCam.pos);
        this.actionLook.copy(actionCam.lookAt);
        this.actionInit = true;
      } else {
        const k = 1 - Math.exp(-dt * 2.8);
        this.actionPos.lerp(actionCam.pos, k);
        this.actionLook.lerp(actionCam.lookAt, k);
      }

      const pos = this.actionPos.clone();
      const look = this.actionLook.clone();

      const shake = actionCam.shake || 0;
      if (shake > 0.001) {
        const st = this.swayTime;
        pos.x += Math.sin(st * 37.0) * shake * 0.65;
        pos.y += Math.cos(st * 43.0) * shake * 0.85;
        pos.z += Math.sin(st * 29.0 + 1.1) * shake * 0.65;
        look.y += Math.sin(st * 41.0) * shake * 0.45;
      }

      if (waveHeightFn) {
        const minY = waveHeightFn(pos.x, pos.z) + 2.0;
        if (pos.y < minY) pos.y = minY;
      }

      const targetFov = actionCam.fov ?? 36;
      if (Math.abs(this.camera.fov - targetFov) > 0.01) {
        this.camera.fov = THREE.MathUtils.lerp(this.camera.fov, targetFov, actionCam.snap ? 1 : 1 - Math.exp(-dt * 3));
        this.camera.updateProjectionMatrix();
      }

      this.camera.position.copy(pos);
      this.camera.lookAt(look);
      return;
    }

    this.actionInit = false;

    if (!this.paused) {
      this.shotTime += dt;
      if (this.blendTime < BLEND_DURATION) {
        this.blendTime += dt;
      }
      if (this.shotTime >= SHOT_DURATION) {
        this.prevShot = this.currentShot;
        this.currentShot = (this.currentShot + 1) % SHOTS.length;
        this.shotTime = 0;
        this.blendTime = 0;
      }
    }

    const curShot = SHOTS[this.currentShot];
    const cur = curShot.eval(shipPos, this.shotTime);
    let pos = cur.pos;
    let look = cur.lookAt;
    let targetFov = curShot.fov;

    if (this.blendTime < BLEND_DURATION) {
      const alpha = smoothstep(0, BLEND_DURATION, this.blendTime);
      const prevShot = SHOTS[this.prevShot];
      const prev = prevShot.eval(shipPos, SHOT_DURATION + this.blendTime);
      pos = prev.pos.lerp(cur.pos, alpha);
      look = prev.lookAt.lerp(cur.lookAt, alpha);
      targetFov = THREE.MathUtils.lerp(prevShot.fov, curShot.fov, alpha);
    }

    // Subtle drone/handheld sway (±0.4m pos, ±0.15 deg look)
    const st = this.swayTime;
    const sx = (Math.sin(st * 0.73) * 0.5 + Math.sin(st * 1.31) * 0.3 + Math.sin(st * 2.17) * 0.2) * 0.4;
    const sy = (Math.cos(st * 0.61) * 0.5 + Math.sin(st * 1.13) * 0.3 + Math.cos(st * 1.89) * 0.2) * 0.4;
    const sz = (Math.sin(st * 0.83 + 1.2) * 0.5 + Math.cos(st * 1.47) * 0.3 + Math.sin(st * 2.33) * 0.2) * 0.4;
    pos.x += sx;
    pos.y += sy;
    pos.z += sz;

    const viewDist = pos.distanceTo(look);
    const angScale = viewDist * 0.0026; // tan(0.15 deg) ~ 0.002618
    look.x += Math.sin(st * 0.53) * angScale;
    look.y += Math.cos(st * 0.67 + 0.7) * angScale;
    look.z += Math.sin(st * 0.41 + 2.1) * angScale;

    if (heading) {
      const c = Math.cos(heading);
      const s = Math.sin(heading);
      for (const v of [pos, look]) {
        const x = v.x - shipPos.x;
        const z = v.z - shipPos.z;
        v.x = shipPos.x + x * c + z * s;
        v.z = shipPos.z - x * s + z * c;
      }
    }

    if (waveHeightFn) {
      const minY = waveHeightFn(pos.x, pos.z) + 2.0;
      if (pos.y < minY) pos.y = minY;
    }

    if (Math.abs(this.camera.fov - targetFov) > 0.01) {
      this.camera.fov = targetFov;
      this.camera.updateProjectionMatrix();
    }

    this.camera.position.copy(pos);
    this.camera.lookAt(look);
  }
}
