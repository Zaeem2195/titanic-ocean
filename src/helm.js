/** Drives the ship from the keyboard: hold W / S to go faster or slower, A / D to steer (or the arrow keys). */
const CRUISE = 11; // m/s, what she makes when nobody touches the keys
const AHEAD = 20;
const ASTERN = -5;
const TURN = 0.055; // rad/s with the rudder hard over at full speed

const KEYS = {
  KeyW: 'faster', ArrowUp: 'faster',
  KeyS: 'slower', ArrowDown: 'slower',
  KeyA: 'port', ArrowLeft: 'port',
  KeyD: 'starboard', ArrowRight: 'starboard',
};

export class Helm {
  constructor() {
    this.held = new Set();
    this.reset();
    window.addEventListener('keydown', (e) => {
      if (!KEYS[e.code] || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.target?.tagName === 'INPUT' && e.code.startsWith('Arrow')) return; // the sliders use these
      e.preventDefault();
      this.held.add(e.code);
    });
    window.addEventListener('keyup', (e) => this.held.delete(e.code));
    window.addEventListener('blur', () => this.held.clear());
  }

  reset() {
    this.order = CRUISE; // speed asked of the engines
    this.speed = CRUISE;
    this.rudder = 0; // -1 port to 1 starboard
    this.rate = 0;
    this.yaw = 0;
    this.course = 0;
    this.heel = 0;
    this.curve = 0;
    this.wake = 1;
    this.viewYaw = 0;
  }

  _pull(minus, plus) {
    let n = 0;
    for (const k of this.held) n += KEYS[k] === plus ? 1 : KEYS[k] === minus ? -1 : 0;
    return Math.sign(n);
  }

  update(dt, position) {
    const ease = (seconds) => 1 - Math.exp(-dt / seconds);
    this.order = Math.min(AHEAD, Math.max(ASTERN, this.order + this._pull('slower', 'faster') * 5 * dt));
    this.speed += Math.min(1.4, Math.max(-1.8, (this.order - this.speed) * 0.7)) * dt;
    const want = this._pull('port', 'starboard');
    this.rudder += Math.min(dt * 1.25, Math.max(-dt * 1.25, want - this.rudder));

    // Water over the rudder is what turns her: slowly at slow speed, the other way going astern
    const grip = Math.sign(this.speed) * Math.min(1, Math.abs(this.speed) / AHEAD) ** 0.7;
    this.rate += (-this.rudder * TURN * grip - this.rate) * ease(1.7);
    this.yaw += this.rate * dt;
    this.course += (this.yaw - this.course) * ease(2.2); // she skids a little through a turn
    position.x += Math.cos(this.course) * this.speed * dt;
    position.z -= Math.sin(this.course) * this.speed * dt;

    this.heel += (this.rate * 0.9 * Math.min(1, Math.abs(this.speed) / AHEAD) - this.heel) * ease(1.3);
    this.curve += (this.rate / Math.max(6, Math.abs(this.speed)) - this.curve) * ease(5);
    this.wake += (Math.min(1.12, Math.max(0, this.speed / CRUISE)) ** 1.5 - this.wake) * ease(1.1);
    this.viewYaw += (this.yaw - this.viewYaw) * ease(4); // cameras come round after her, so the turn is seen
  }

  get oceanState() {
    return { wakeStrength: this.wake, shipYaw: this.yaw, wakeCurve: this.curve };
  }
}
