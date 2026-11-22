// Everything around the terrain: sky, clouds, airfield, tanker with its hose and drogue, probe, canopy frame.
import * as THREE from 'three';
import { SKY_HORIZON, SKY_TOP, SUN_DIR, AIRFIELD, P } from './fly_terrain.js';
import { AC } from './fly_physics.js';
import { liftSurf, lathe, skinTexture } from './fly_aircraft.js';
import { mergeGeometries } from './BufferGeometryUtils.js';
const raw = (hex) => new THREE.Color().setHex(hex, THREE.LinearSRGBColorSpace);     // shader colours = display values

const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
const mat = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7, metalness: 0.1, ...o });
const basic = (c, o = {}) => new THREE.MeshBasicMaterial({ color: c, ...o });
const wrapD = (d, per) => ((((d + per / 2) % per) + per) % per) - per / 2;

function skyMaterial(ground = false) {
  return new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: raw(SKY_TOP) }, hor: { value: raw(SKY_HORIZON) }, sun: { value: SUN_DIR }, gnd: { value: raw(ground ? 0x56604a : SKY_HORIZON) } },
    vertexShader: 'varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }',
    fragmentShader: `uniform vec3 top; uniform vec3 hor; uniform vec3 sun; uniform vec3 gnd; varying vec3 vP;
      void main(){ float h = clamp(vP.y, 0.0, 1.0); vec3 c = mix(hor, top, pow(h, 0.55));
        float s = max(dot(normalize(vP), sun), 0.0); c += vec3(1.0, 0.92, 0.75) * (pow(s, 600.0) * 3.0 + pow(s, 12.0) * 0.18);
        if (vP.y < 0.0) c = mix(hor, gnd, clamp(-vP.y * 6.0, 0.0, 1.0)); gl_FragColor = vec4(c, 1.0); }`,
  });
}
// image-based lighting from the sky (reflections on the canopy, airframe and cockpit)
export function makeSkyEnv(renderer) {
  const sc = new THREE.Scene(); sc.add(new THREE.Mesh(new THREE.SphereGeometry(10, 32, 16), skyMaterial(true)));
  const pm = new THREE.PMREMGenerator(renderer), rt = pm.fromScene(sc, 0, 0.1, 100); pm.dispose();
  return rt.texture;
}
export function buildSky(scene) {
  const m = skyMaterial(false);
  const dome = new THREE.Mesh(new THREE.SphereGeometry(100000, 32, 16), m);
  dome.renderOrder = -10; dome.frustumCulled = false; scene.add(dome);
  return dome;
}

export function buildClouds(scene) {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128;
  const x = c.getContext('2d');
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 46; i++) {
    const px = 30 + rnd() * 196, py = 78 - Math.pow(rnd(), 1.5) * 44 + (rnd() - 0.5) * 8, r = 12 + rnd() * 26;
    const top = Math.max(0, Math.min(1, (96 - py) / 60)), v = 200 + top * 55 | 0;           // lit tops, grey flat bases
    const g = x.createRadialGradient(px - r * 0.2, py - r * 0.3, 0, px, py, r); g.addColorStop(0, `rgba(${v},${v},${Math.min(255, v + 6)},0.9)`); g.addColorStop(0.65, `rgba(${v - 20},${v - 16},${v - 8},0.5)`); g.addColorStop(1, 'rgba(200,206,216,0)');
    x.fillStyle = g; x.beginPath(); x.arc(px, py, r, 0, 7); x.fill();
  }
  const fl = x.createLinearGradient(0, 84, 0, 104); fl.addColorStop(0, 'rgba(0,0,0,0)'); fl.addColorStop(1, 'rgba(0,0,0,1)');
  x.globalCompositeOperation = 'destination-out'; x.fillStyle = fl; x.fillRect(0, 84, 256, 44); x.globalCompositeOperation = 'source-over';
  const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
  const list = [], BOX = 26000, group = new THREE.Group(); scene.add(group);
  let s2 = 99; const r2 = () => (s2 = (s2 * 16807) % 2147483647) / 2147483647;
  for (let i = 0; i < 110; i++) {
    const m = new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false, fog: false, opacity: 1 });
    const sp = new THREE.Sprite(m); const w = 700 + r2() * 1500; sp.scale.set(w, w * 0.5, 1); sp.renderOrder = -5;
    group.add(sp); list.push({ sp, x: r2() * BOX, y: 2200 + r2() * 3300, z: r2() * BOX });
  }
  return {
    group, update(px, py, pz) {
      for (const k of list) {
        const rx = wrapD(k.x - px, BOX), rz = wrapD(k.z - pz, BOX);
        k.sp.position.set(rx, k.y - py, rz);
        const d = Math.hypot(rx, rz); k.sp.material.opacity = 1 - THREE.MathUtils.smoothstep(d, 14000, 25000);
      }
    },
  };
}

function textTex(text, w = 256, h = 256, size = 200, bg = '#3a3b3e') {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d');
  x.fillStyle = bg; x.fillRect(0, 0, w, h); x.fillStyle = '#eee'; x.font = `bold ${size}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, w / 2, h / 2 + 8);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// merge plain meshes that share the same look (dozens of runway markings → a handful of draw calls)
function mergeStatic(group) {
  const buckets = new Map();
  for (const o of [...group.children]) {
    if (!o.isMesh || o.isInstancedMesh) continue;
    const m = o.material, key = [m.type, m.color && m.color.getHex(), m.map ? m.map.uuid : '', m.transparent, m.polygonOffsetUnits, m.roughness].join('|');
    if (!buckets.has(key)) buckets.set(key, []); buckets.get(key).push(o);
  }
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const geos = list.map(o => { o.updateMatrix(); const g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone(); return g.applyMatrix4(o.matrix); });
    const keep = new Set(Object.keys(geos[0].attributes));
    for (const g of geos) for (const k of Object.keys(g.attributes)) if (!keep.has(k)) g.deleteAttribute(k);
    for (const g of geos) for (const k of [...keep]) if (!g.attributes[k]) keep.delete(k);
    for (const g of geos) for (const k of Object.keys(g.attributes)) if (!keep.has(k)) g.deleteAttribute(k);
    const merged = mergeGeometries(geos, false); if (!merged) continue;
    const mesh = new THREE.Mesh(merged, list[0].material); mesh.renderOrder = list[0].renderOrder;
    for (const o of list) group.remove(o); group.add(mesh);
  }
}

export function buildAirfield(scene) {
  const g = new THREE.Group(); scene.add(g);
  const flat = (w, l, color, x, z, y = 0.06, units = -4, map = null) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), new THREE.MeshBasicMaterial({ color, map, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: units }));
    m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); g.add(m); return m;
  };
  const hl = AIRFIELD.halfLen, hw = AIRFIELD.halfWid;
  // asphalt (runway + taxiway + apron)
  const c = document.createElement('canvas'); c.width = 256; c.height = 1024; const x = c.getContext('2d');
  let sd = 3; const R = () => (sd = (sd * 16807) % 2147483647) / 2147483647;
  x.fillStyle = '#4c4d50'; x.fillRect(0, 0, 256, 1024);
  for (let i = 0; i < 40; i++) { const v = 66 + R() * 22 | 0; x.fillStyle = `rgba(${v},${v},${v + 3},0.35)`; x.fillRect(0, R() * 1024, 256, 20 + R() * 120); }   // resurfacing patches
  for (let i = 0; i < 14000; i++) { const v = 50 + R() * 50 | 0; x.fillStyle = `rgba(${v},${v},${v + 2},0.5)`; x.fillRect(R() * 256, R() * 1024, 1 + R() * 2, 1 + R() * 2); }
  x.strokeStyle = 'rgba(30,30,32,0.5)'; x.lineWidth = 1.5; for (let y = 0; y < 1024; y += 128) { x.beginPath(); x.moveTo(0, y); x.lineTo(256, y); x.stroke(); }
  for (let i = 0; i < 25; i++) { x.strokeStyle = 'rgba(25,25,26,0.35)'; x.lineWidth = 1; x.beginPath(); let px = R() * 256, py = R() * 1024; x.moveTo(px, py); for (let k = 0; k < 6; k++) { px += (R() - 0.5) * 30; py += R() * 25; x.lineTo(px, py); } x.stroke(); }   // cracks
  const at = new THREE.CanvasTexture(c); at.wrapS = at.wrapT = THREE.RepeatWrapping; at.repeat.set(3, 40); at.colorSpace = THREE.SRGBColorSpace; at.anisotropy = 8;
  flat(2 * hw + 16, 2 * hl + 400, 0xffffff, 0, 0, 0.06, -3, at);
  flat(24, 2 * hl, 0x55565a, 110, 0, 0.055, -2);                    // parallel taxiway
  for (const z of [-1000, -500, 0, 500, 1000]) flat(100, 24, 0x55565a, 55, z, 0.055, -2);
  flat(120, 700, 0x5a5b5f, 190, 0, 0.05, -2);                      // apron
  flat(0.4, 2 * hl, 0xd8b030, 110, 0, 0.065, -6);
  for (const z of [-1000, -500, 0, 500, 1000]) flat(70, 0.4, 0xd8b030, 70, z, 0.065, -6);
  const white = basic(0xf0f0ea, { polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -8 });
  const mark = (w, l, px, pz) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, l), white); m.rotation.x = -Math.PI / 2; m.position.set(px, 0.07, pz); g.add(m); };
  for (let z = -hl + 40; z < hl - 40; z += 50) mark(0.9, 30, 0, z);
  mark(0.5, 2 * hl, -hw + 1.2, 0); mark(0.5, 2 * hl, hw - 1.2, 0);
  for (const s of [1, -1]) {
    for (let i = -4; i <= 4; i++) if (i !== 0) mark(1.6, 28, i * 3.4 - Math.sign(i) * 0.6 + 0, s * (hl - 20));
    for (const d of [150, 300, 450, 600]) { const w = d === 300 ? 2.2 : 1.6; for (const sx of [-1, 1]) mark(w, d === 300 ? 22 : 30, sx * 9, s * (hl - 160 - (d - 150) * 0.9 * 1)); }
    for (const sx of [-1, 1]) mark(3.5, 45, sx * 8.5, s * (hl - 390));
  }
  const num = (text, z, rot) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(14, 14), new THREE.MeshBasicMaterial({ map: textTex(text, 128, 128, 90, '#4a4b4f'), polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -8 })); m.rotation.x = -Math.PI / 2; m.rotation.z = rot; m.position.set(0, 0.075, z); g.add(m); };
  num('36', hl - 75, 0); num('18', -hl + 75, Math.PI);
  // rubber deposits in the touchdown zones
  const tm = document.createElement('canvas'); tm.width = 128; tm.height = 512; const tx = tm.getContext('2d');
  for (let i = 0; i < 260; i++) { const cx = 64 + (Math.random() - 0.5) * 70 * (Math.random() < 0.5 ? 0.5 : 1), y0 = Math.random() * 512; tx.strokeStyle = `rgba(10,10,10,${0.05 + Math.random() * 0.12})`; tx.lineWidth = 2 + Math.random() * 6; tx.beginPath(); tx.moveTo(cx, y0); tx.lineTo(cx + (Math.random() - 0.5) * 6, y0 + 60 + Math.random() * 200); tx.stroke(); }
  const tmt = new THREE.CanvasTexture(tm); tmt.colorSpace = THREE.SRGBColorSpace;
  for (const sgn of [1, -1]) { const m = new THREE.Mesh(new THREE.PlaneGeometry(26, 700), new THREE.MeshBasicMaterial({ map: tmt, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -6 })); m.rotation.x = -Math.PI / 2; m.position.set(0, 0.068, sgn * (hl - 520)); g.add(m); }
  // edge lights + approach lights
  const lamp = new THREE.InstancedMesh(new THREE.BoxGeometry(0.6, 0.45, 0.6), new THREE.MeshBasicMaterial({ color: 0xfff2c0 }), 260); let nl = 0;
  const m4 = new THREE.Matrix4();
  for (let z = -hl; z <= hl; z += 60) for (const sx of [-1, 1]) { m4.makeTranslation(sx * (hw + 2), 0.3, z); lamp.setMatrixAt(nl++, m4); }
  for (let k = 1; k <= 10; k++) for (let i = -3; i <= 3; i++) { m4.makeTranslation(i * 2.5, 0.6, hl + k * 30); lamp.setMatrixAt(nl++, m4); }
  lamp.count = nl; g.add(lamp);
  // buildings
  const wall = mat(0x9a9384, { roughness: 0.9 }), roof = mat(0x6d7a82);
  const tower = new THREE.Mesh(new THREE.BoxGeometry(7, 24, 7), wall); tower.position.set(150, 12, 200); g.add(tower);
  const cab = new THREE.Mesh(new THREE.BoxGeometry(10, 4, 10), mat(0x3a5068, { metalness: 0.5, roughness: 0.2 })); cab.position.set(150, 26, 200); g.add(cab);
  for (let i = 0; i < 4; i++) {
    const h = new THREE.Mesh(new THREE.CylinderGeometry(15, 15, 40, 20, 1, false, 0, Math.PI), roof);
    h.rotation.z = Math.PI / 2; h.rotation.y = Math.PI / 2; h.position.set(220, 0.05, -140 + i * 110); g.add(h);
  }
  for (let i = 0; i < 5; i++) { const t = new THREE.Mesh(new THREE.CylinderGeometry(9, 9, 14, 20), mat(0xdddddd)); t.position.set(-150, 7, 300 + i * 25); g.add(t); }
  // PAPI: 4 lights left of the runway abeam the touchdown zone, 3 deg glide path
  const papi = [], PZ = hl - 280, PX = -(hw + 14);
  for (let i = 0; i < 4; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(2.6, 1.6, 2.6), new THREE.MeshBasicMaterial({ color: 0xff2200 })); m.position.set(PX - i * 7, 0.9, PZ); g.add(m); papi.push(m); }
  const PAPI_ANG = [2.5, 2.83, 3.17, 3.5].map(a => a * Math.PI / 180);
  for (const m of papi) g.remove(m);
  if (!location.search.includes('nomerge')) mergeStatic(g);
  for (const m of papi) g.add(m);
  return {
    group: g,
    update(px, py, pz) {
      const rx = wrapD(AIRFIELD.x - px, P), rz = wrapD(AIRFIELD.z - pz, P);
      g.visible = Math.hypot(rx, rz) < 30000;
      g.position.set(rx, AIRFIELD.elev - py, rz);
      // PAPI
      const dx = px - (AIRFIELD.x + PX), dz = pz - (AIRFIELD.z + PZ), horiz = Math.hypot(dx, dz), el = Math.atan2(py - AC.eyeH - AIRFIELD.elev, horiz);
      for (let i = 0; i < 4; i++) papi[i].material.color.setHex(el > PAPI_ANG[i] ? 0xffffff : 0xff2200);
    },
  };
}

export function buildTankerModel(tk) {
  const g = new THREE.Group();
  const skin = skinTexture();
  const body = new THREE.MeshStandardMaterial({ color: 0xaeb4ba, map: skin, bumpMap: skin, bumpScale: 0.5, roughness: 0.55, metalness: 0.25 });
  const dark = mat(0x3f454c, { roughness: 0.5, metalness: 0.5 }), nose = mat(0x30353a, { roughness: 0.4 });
  // fuselage (KC-135-like), radome
  const fus = new THREE.Mesh(lathe([[0.05, -22.5], [0.9, -21.8], [1.6, -20.2], [1.95, -18], [2.0, -10], [2.0, 10], [1.85, 14], [1.3, 18.5], [0.6, 21.5], [0.2, 22.5]], 28), body);
  fus.geometry.scale(1, 1.08, 1); g.add(fus);
  const radome = new THREE.Mesh(lathe([[0.02, -22.6], [0.88, -21.85], [1.38, -20.6]], 20), nose); radome.geometry.scale(1, 1.08, 1); g.add(radome);
  const win = new THREE.MeshStandardMaterial({ color: 0x1a222b, roughness: 0.1, metalness: 0.6 });
  for (const sx of [-1, 1]) { const w = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.38, 1.6), win); w.position.set(sx * 1.32, 1.1, -19.6); w.rotation.z = -sx * 0.6; g.add(w); }
  // swept wing with dihedral, four engines on pylons
  for (const s_ of [-1, 1]) {
    const le = (t) => V3(s_ * (1.6 + 18.5 * t), -0.9 + 1.2 * t, -6.0 + 12.0 * t), te = (t) => V3(s_ * (1.6 + 18.5 * t), -0.9 + 1.2 * t, 1.8 + 6.9 * t);
    g.add(new THREE.Mesh(liftSurf({ le, te, t: 0.11, ns: 10, nc: 10, top: new THREE.Color(0xffffff), bot: new THREE.Color(0xe6e8ea) }), body));
    for (const t of [0.30, 0.62]) {
      const p = le(t), e = new THREE.Mesh(lathe([[0.62, -2.6], [0.78, -2.3], [0.82, -1.2], [0.72, 1.4], [0.45, 2.0]], 18), body); e.position.set(p.x, p.y - 1.55, p.z - 1.2); g.add(e);
      const intake = new THREE.Mesh(new THREE.CircleGeometry(0.62, 18), dark); intake.position.set(p.x, p.y - 1.55, p.z - 3.79); intake.rotation.y = Math.PI; g.add(intake);
      const py = new THREE.Mesh(new THREE.BoxGeometry(0.25, 1.1, 2.6), body); py.position.set(p.x, p.y - 0.75, p.z + 0.2); g.add(py);
    }
  }
  {
    const le = (t) => V3(0, 1.6 + 7.2 * t, 14.0 + 5.4 * t), te = (t) => V3(0, 1.6 + 7.2 * t, 20.6 + 1.6 * t);
    g.add(new THREE.Mesh(liftSurf({ le, te, t: 0.1, ns: 6, nc: 8, up: V3(1, 0, 0), twoTone: false, top: new THREE.Color(0xffffff) }), body));
    for (const s_ of [-1, 1]) {
      const le2 = (t) => V3(s_ * (0.8 + 6.6 * t), 0.6, 16.4 + 4.0 * t), te2 = (t) => V3(s_ * (0.8 + 6.6 * t), 0.6, 20.6 + 1.6 * t);
      g.add(new THREE.Mesh(liftSurf({ le: le2, te: te2, t: 0.09, ns: 5, nc: 8, top: new THREE.Color(0xffffff), bot: new THREE.Color(0xe6e8ea) }), body));
    }
  }
  const boom = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.12, 9, 10), dark); boom.rotation.x = Math.PI / 2 + 0.35; boom.position.set(0, -2.6, 20.5); g.add(boom);
  // label above the tanker: its speed in knots, constant apparent size
  const lc = document.createElement('canvas'); lc.width = 512; lc.height = 128; const lx = lc.getContext('2d');
  const ltex = new THREE.CanvasTexture(lc); ltex.colorSpace = THREE.SRGBColorSpace;
  const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: ltex, transparent: true, depthTest: false, depthWrite: false, fog: false })); label.renderOrder = 25; g.add(label);
  let lastLbl = '';
  const drawLabel = (txt) => {
    if (txt === lastLbl) return; lastLbl = txt;
    lx.clearRect(0, 0, 512, 128); lx.fillStyle = 'rgba(8,14,20,0.62)'; lx.beginPath(); lx.roundRect(8, 14, 496, 100, 22); lx.fill();
    lx.strokeStyle = 'rgba(127,216,255,0.9)'; lx.lineWidth = 4; lx.stroke();
    lx.fillStyle = '#e8f6ff'; lx.font = 'bold 54px sans-serif'; lx.textAlign = 'center'; lx.textBaseline = 'middle'; lx.fillText(txt, 256, 66); ltex.needsUpdate = true;
  };
  // refuelling pod under the right wing
  const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.55, 4.8, 12), mat(0x8d949a)); pod.rotation.x = Math.PI / 2; pod.position.set(tk.pod.x, tk.pod.y + 0.2, tk.pod.z - 1.8); g.add(pod);
  const pylon = new THREE.Mesh(new THREE.BoxGeometry(0.3, 1.9, 2.4), body); pylon.position.set(tk.pod.x, tk.pod.y + 1.5, tk.pod.z - 2.2); g.add(pylon);
  const lights = [];
  for (const c of [0xff2200, 0xffb000, 0x22ff44]) { const l = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 6), basic(c)); l.position.set(tk.pod.x - 0.45 + lights.length * 0.45, tk.pod.y + 0.25, tk.pod.z + 0.7); l.visible = false; g.add(l); lights.push(l); }
  // hose + drogue
  const hose = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 1, 6), mat(0x222222)); g.add(hose);
  const drogue = new THREE.Group(); g.add(drogue);
  const cn = new THREE.Mesh(new THREE.ConeGeometry(0.62, 1.2, 16, 1, true), new THREE.MeshStandardMaterial({ color: 0xd8d8d0, side: THREE.DoubleSide, roughness: 0.6 }));
  cn.rotation.x = -Math.PI / 2; cn.position.z = 0.6; drogue.add(cn);
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.62, 0.07, 8, 24), basic(0xff7a1a)); ring.position.z = 1.2; drogue.add(ring);
  const lamps = [];
  for (let i = 0; i < 8; i++) { const a = i / 8 * Math.PI * 2; const l = new THREE.Mesh(new THREE.SphereGeometry(0.07, 6, 4), basic(0xffd040)); l.position.set(Math.cos(a) * 0.62, Math.sin(a) * 0.62, 1.2); drogue.add(l); lamps.push(l); }
  const glowTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d'); const gr = x.createRadialGradient(32, 32, 0, 32, 32, 32); gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,0.5)'); gr.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = gr; x.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, color: 0xffa040, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })); drogue.add(glow);
  const up = new THREE.Vector3(0, 1, 0), tmp = new THREE.Vector3();
  const anchor = new THREE.Vector3(tk.pod.x, tk.pod.y, tk.pod.z + 0.6);
  return {
    group: g,
    update(playerDist) {
      label.visible = playerDist > 140;
      if (label.visible) { const k = playerDist * 0.075; label.scale.set(k, k / 4, 1); label.position.set(0, 8 + playerDist * 0.03, 0); drawLabel('RAVITO  ' + Math.round(tk.ias * 1.943844) + ' kt'); }
      drogue.position.copy(tk.basket);
      // hose from the pod to the drogue
      tmp.copy(tk.basket).sub(anchor); const len = tmp.length();
      hose.position.copy(anchor).addScaledVector(tmp, 0.5); hose.scale.set(1, len, 1); hose.quaternion.setFromUnitVectors(up, tmp.normalize());
      const gl = THREE.MathUtils.clamp(playerDist * 0.012, 1.5, 40); glow.scale.set(gl, gl, 1);
      const col = tk.state === 'connected' ? 0x30ff60 : tk.state === 'ready' ? 0xffb000 : 0xff3010;
      glow.material.color.setHex(tk.state === 'idle' ? 0xff8040 : col);
      lights.forEach((l, i) => l.visible = (tk.state === 'connected' ? 2 : tk.state === 'ready' ? 1 : 0) === i);
      for (const l of lamps) l.material.color.setHex(col);
    },
  };
}
