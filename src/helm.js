/**
 * Drives the ship from the keyboard: hold W / S to go faster or slower, A / D to steer (or the arrow keys).
 * She answers like 50,000 tons: the engines change first, then her speed; the rudder goes over, then
 * she leans, begins to swing, slides a little wide and loses way until the wheel is put back.
 */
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
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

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
    this.revs = CRUISE; // speed the screws are turning for
    this.speed = CRUISE;
    this.accel = 0;
    this.rudder = 0; // -1 port to 1 starboard
    this.rate = 0;
    this.yaw = 0;
    this.course = 0;
    this.heel = 0;
    this.trim = 0;
    this.wake = 1;
    this.stoking = 0; // firemen shovelling for more steam
    this.excess = 0; // steam with nowhere to go
    this.fires = CRUISE; // speed the boilers are fired for
    this.viewYaw = 0;
  }

  _pull(minus, plus) {
    let n = 0;
    for (const k of this.held) n += KEYS[k] === plus ? 1 : KEYS[k] === minus ? -1 : 0;
    return Math.sign(n);
  }

  update(dt, position) {
    const ease = (seconds) => 1 - Math.exp(-dt / seconds);
    this.order = clamp(this.order + this._pull('slower', 'faster') * 5 * dt, ASTERN, AHEAD);
    // Let go near dead slow and she is stopped, not left creeping
    if (!this._pull('slower', 'faster') && Math.abs(this.order) < 0.6) this.order += -this.order * ease(0.4);
    this.revs += clamp(this.order - this.revs, -4 * dt, 4 * dt);

    // Thrust against the water's drag, which grows with the square of her speed; a hard turn costs way too
    const v = this.speed;
    const push = (this.revs * Math.abs(this.revs) - v * Math.abs(v)) / 110 + (this.revs - v) * 0.11 - v * Math.abs(this.rate) * 0.9;
    const accel = clamp(push, -1.6, 1.4);
    this.speed += accel * dt;
    this.accel += (accel - this.accel) * ease(1.6);

    const want = this._pull('port', 'starboard');
    this.rudder += clamp(want - this.rudder, -dt * 1.25, dt * 1.25);

    // Water over the rudder is what turns her: slowly at slow speed, the other way going astern.
    // The race from the screws helps when she is driven ahead, even from a standstill.
    const flow = this.speed + Math.max(0, this.revs - this.speed) * 0.45;
    const grip = Math.sign(flow) * Math.min(1, Math.abs(flow) / AHEAD) ** 0.7;
    this.rate += (-this.rudder * TURN * grip - this.rate) * ease(1.7);
    this.yaw += this.rate * dt;
    this.course += (this.yaw - this.course) * ease(2.2); // she skids a little through a turn
    position.x += Math.cos(this.course) * this.speed * dt;
    position.z -= Math.sin(this.course) * this.speed * dt;

    // The rudder first leans her into the turn, then her weight carries her outward
    const share = Math.abs(this.speed) / AHEAD;
    const lean = this.rate * 1.05 * Math.min(1, share) + this.rudder * 0.010 * share * share;
    this.heel += (lean - this.heel) * ease(1.5);
    // Stern squats at speed; she lifts her head as she gathers way and drops it as she is checked
    this.trim += (0.0032 * share * share + 0.0022 * this.accel - this.trim) * ease(2);

    const ahead = Math.max(0, this.speed / CRUISE);
    this.wake += ((ahead < 1 ? ahead ** 1.5 : 1 + 0.55 * (ahead - 1)) - this.wake) * ease(1.1);

    const asked = this.order - this.revs;
    const short = Math.max(0, this.revs - this.speed) / 9;
    this.stoking += (clamp(Math.max(0, asked) / 4 + short, 0, 1) - this.stoking) * ease(2.4);
    // Ease the engines and the boilers are still making steam for the old speed: it roars off at the funnels
    const load = Math.abs(this.revs);
    this.fires += (load - this.fires) * ease(load > this.fires ? 6 : 16);
    this.excess += (clamp((this.fires - load - 1.2) / 5.5, 0, 1) - this.excess) * ease(1.2);

    this.viewYaw += (this.yaw - this.viewYaw) * ease(4); // cameras come round after her, so the turn is seen
  }

  /** How hard the screws are working the water: 1 at cruising speed. */
  get drive() {
    const revs = Math.abs(this.revs) / CRUISE;
    return clamp(revs ** 1.1 + 0.06 * Math.abs(this.revs - this.speed) * Math.min(1, revs * 2), 0, 1.7);
  }

  /** Water heaped up where the screws and the ship disagree. */
  get churn() {
    const against = this.revs < 0 ? this.speed - this.revs : Math.max(0, this.revs - this.speed);
    return clamp((against / 9) * Math.min(1, Math.abs(this.revs) / 2.5), 0, 1);
  }

  /** Reach of the bow spray, which grows with the square of her speed. */
  get spray() {
    return clamp(Math.max(0, this.speed / CRUISE) ** 2, 0, 1.9);
  }

  /** Coal smoke: a light haze when she is easy, thick and black when the fires are being pushed. */
  get smoke() {
    return 0.62 + 0.38 * Math.min(1.5, Math.abs(this.revs) / CRUISE) + 0.55 * this.stoking - 0.22 * this.excess;
  }

  get oceanState() {
    return {
      wakeStrength: this.wake < 0.004 ? 0 : this.wake,
      shipYaw: this.yaw,
      speed: Math.max(0, this.speed),
      drive: this.drive,
      churn: this.churn,
      push: this.revs < 0 ? -1 : 1,
      laying: 1,
    };
  }
}
