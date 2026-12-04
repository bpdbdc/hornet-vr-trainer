// Controls
//  RIGHT controller = stick: hold trigger or grip, then tilt the controller like a joystick (the right thumbstick
//                     works as a back-up stick when nothing is held). A = in flight, B = tanker.
//  LEFT controller  = throttle on the THUMBSTICK (up = more, down = less, a gate at MIL before the afterburner),
//                     thumbstick click = auto-throttle (holds the speed, the stick then changes the set speed),
//                     trigger held = speed brake. X = runway, Y = re-centre the seat.
// Keyboard: arrows = stick, W / S = throttle, Space = speed brake, T = auto-throttle, 1 2 3 = start, C = re-centre.
import * as THREE from 'three';
import { XRControllerModelFactory } from './XRControllerModelFactory.js';

const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const dead = (v, d) => Math.abs(v) < d ? 0 : Math.sign(v) * (Math.abs(v) - d) / (1 - d);
const KT = 0.514444;
const q = new URLSearchParams(location.search);
const SENS = clamp(parseFloat(q.get('sens') ?? '1') || 1, 0.3, 3);
const MAX_ROLL = 0.55 / SENS, MAX_PITCH = 0.45 / SENS;      // controller tilt for full deflection (rad)
const GATE = 0.79;                                         // raw throttle position of the MIL gate

export function leverFromRaw(r) { return r < 0.75 ? r : r < 0.83 ? 0.75 : 0.75 + (r - 0.83) / 0.17 * 0.25; }   // detent at MIL
export function rawFromLever(l) { return l <= 0.75 ? l : 0.83 + (l - 0.75) / 0.25 * 0.17; }

export class Controls {
  constructor(renderer, rig, holder, sim, hooks) {
    this.renderer = renderer; this.holder = holder; this.sim = sim; this.hooks = hooks;
    this.src = { left: null, right: null }; this.grabR = null; this.raw = rawFromLever(sim.input.lever);
    this.btn = {}; this.keys = {}; this.sp = 0; this.sr = 0; this.kp = 0; this.kr = 0;
    this.gateHold = false; this.lastZone = this.zone(this.raw); this.stickVis = { x: 0, y: 0 }; this.gripping = { stick: false };
    const factory = new XRControllerModelFactory();
    for (let i = 0; i < 2; i++) {
      const grip = renderer.xr.getControllerGrip(i); rig.add(grip);
      grip.add(factory.createControllerModel(grip));
      grip.addEventListener('connected', (e) => { const h = e.data && e.data.handedness; if (h === 'left' || h === 'right') this.src[h] = { src: e.data, grip }; });
      grip.addEventListener('disconnected', () => { for (const h of ['left', 'right']) if (this.src[h] && this.src[h].grip === grip) this.src[h] = null; });
    }
    window.addEventListener('keydown', (e) => {
      if (e.repeat) return; this.keys[e.code] = true;
      if (e.code === 'Digit1') hooks.spawn('air'); if (e.code === 'Digit2') hooks.spawn('tanker'); if (e.code === 'Digit3') hooks.spawn('runway');
      if (e.code === 'KeyC') hooks.recenter(); if (e.code === 'KeyT') this.sim.setAtc(!this.sim.atc.on);
    });
    window.addEventListener('keyup', (e) => { this.keys[e.code] = false; });
  }

  zone(raw) { return raw < 0.75 ? 0 : raw <= 0.83 ? 1 : 2; }
  pulse(hand, v = 0.5, ms = 80) { try { const a = this.src[hand]?.src.gamepad?.hapticActuators?.[0]; if (a && a.pulse) a.pulse(v, ms); } catch (e) { /* no haptics */ } }
  setLever(l) { this.raw = rawFromLever(l); this.lastZone = this.zone(this.raw); }

  quatInHolder(h) { return this.holder.quaternion.clone().invert().multiply(this.src[h].grip.quaternion); }
  edge(name, down) { const was = this.btn[name]; this.btn[name] = !!down; return !!down && !was; }

  // throttle rate input in [-1, 1]
  throttle(dt, y) {
    const sim = this.sim;
    if (sim.atc.on) {                              // the stick moves the auto-throttle set speed
      if (y) sim.atc.target = clamp(sim.atc.target + Math.sign(y) * (4 + 36 * y * y) * KT * dt, 120 * KT, 600 * KT);
      this.raw = rawFromLever(sim.input.lever);
      return;
    }
    if (!y) { this.gateHold = false; return; }
    const rate = Math.sign(y) * (0.08 + 0.52 * y * y);       // fine near the centre, fast at the stop
    let r = clamp(this.raw + rate * dt, 0, 1);
    if (y > 0) {                                              // MIL gate: stop there, release the stick, push again for A/B
      if (this.raw < GATE && r >= GATE) { r = GATE; this.gateHold = true; }
      else if (this.gateHold && Math.abs(this.raw - GATE) < 1e-6) r = GATE;
    }
    this.raw = r;
  }

  update(dt) {
    const sim = this.sim, inp = sim.input; let pitch = 0, roll = 0, thr = 0, brake = false, vr = false;
    const R = this.src.right, L = this.src.left;
    if (R && R.src.gamepad) {
      vr = true; const gp = R.src.gamepad, bt = gp.buttons, ax = gp.axes;
      const grab = (bt[0] && bt[0].pressed) || (bt[1] && bt[1].pressed);
      if (this.edge('Rg', grab)) { this.grabR = { up: new THREE.Vector3(0, 1, 0).applyQuaternion(this.quatInHolder('right').invert()) }; this.pulse('right', 0.3, 40); }
      if (!grab) this.grabR = null;
      if (this.grabR) {
        const a = this.grabR.up.clone().applyQuaternion(this.quatInHolder('right'));
        roll = dead(clamp(Math.atan2(a.x, a.y) / MAX_ROLL, -1, 1), 0.03);
        pitch = dead(clamp(Math.atan2(a.z, a.y) / MAX_PITCH, -1, 1), 0.03);
      } else {
        roll = dead(ax[2] ?? 0, 0.15); pitch = dead(ax[3] ?? 0, 0.15);
      }
      if (this.edge('A', bt[4] && bt[4].pressed)) this.hooks.spawn('air');
      if (this.edge('B', bt[5] && bt[5].pressed)) this.hooks.spawn('tanker');
    }
    if (L && L.src.gamepad) {
      vr = true; const gp = L.src.gamepad, bt = gp.buttons, ax = gp.axes;
      thr = -dead(ax[3] ?? 0, 0.12);
      brake = !!(bt[0] && bt[0].pressed);
      if (this.edge('Lclick', bt[3] && bt[3].pressed)) { sim.setAtc(!sim.atc.on); this.pulse('left', 0.5, 60); }
      if (this.edge('X', bt[4] && bt[4].pressed)) this.hooks.spawn('runway');
      if (this.edge('Y', bt[5] && bt[5].pressed)) this.hooks.recenter();
    }
    // keyboard
    const k = this.keys;
    const kp = (k.ArrowDown ? 1 : 0) - (k.ArrowUp ? 1 : 0), kr = (k.ArrowRight ? 1 : 0) - (k.ArrowLeft ? 1 : 0);
    this.kp += clamp(kp - this.kp, -dt * 2.5, dt * 2.5); this.kr += clamp(kr - this.kr, -dt * 2.5, dt * 2.5);
    if (k.KeyW || k.PageUp) thr = 1; if (k.KeyS || k.PageDown) thr = -1;
    if (k.Space) brake = true;
    if (!vr) { pitch = this.kp; roll = this.kr; }
    this.throttle(dt, thr);
    const z = this.zone(this.raw);
    if (z !== this.lastZone) { this.pulse('left', z === 2 ? 0.9 : 0.4, z === 2 ? 90 : 40); this.lastZone = z; }
    // smoothing (removes hand tremor without noticeable lag)
    const a = 1 - Math.exp(-dt / 0.06);
    this.sp += (pitch - this.sp) * a; this.sr += (roll - this.sr) * a;
    inp.pitch = this.sp; inp.roll = this.sr; inp.brake = brake;
    if (!sim.atc.on) inp.lever = leverFromRaw(this.raw);
    this.stickVis.x = this.sr; this.stickVis.y = this.sp;
    this.gripping = { stick: !!this.grabR };
  }
}
