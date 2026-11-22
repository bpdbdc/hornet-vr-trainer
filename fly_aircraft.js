// The whole F/A-18C around the pilot: fuselage, canopy, LEX, wings, tails, stores, moving control surfaces,
// plus the cockpit dressing (colours, ejection seat, stick, throttles, live displays).
// Coordinates: metres, origin = design eye point, -z forward, +y up, +x right (same frame as the cockpit model + 0.12 m).
import * as THREE from 'three';
import { buildThrottleQuadrant } from './throttle.js';
import { mergeGeometries } from './BufferGeometryUtils.js';
import { AC, KT, FT } from './fly_physics.js';
import { AIRFIELD, P, N, TEXEL } from './fly_terrain.js';

const V = (x, y, z) => new THREE.Vector3(x, y, z);
const clamp = THREE.MathUtils.clamp, lerp = THREE.MathUtils.lerp, sstep = THREE.MathUtils.smoothstep;
const wrapD = (d) => ((((d + P / 2) % P) + P) % P) - P / 2;
const COL_TOP = new THREE.Color(0x667078), COL_BOT = new THREE.Color(0x8b949b);       // FS 36320 / FS 36375 (sRGB)

// ------------------------------------------------------------------------------------------------ textures
function rng(seed) { let s = seed >>> 0 || 1; return () => (s = (s * 1664525 + 1013904223) >>> 0) / 4294967296; }

// light grey skin with panel lines, rivets, fasteners, light weathering. Used as colour map and bump map.
export function skinTexture() {
  const S = 1024, c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d'), r = rng(42);
  x.fillStyle = '#cfd3d6'; x.fillRect(0, 0, S, S);
  // tonal blotches (repainted panels, weathering)
  for (let i = 0; i < 160; i++) {
    const px = r() * S, py = r() * S, w = 40 + r() * 220, h = 30 + r() * 160, v = 196 + r() * 26 | 0;
    x.fillStyle = `rgba(${v},${v + 2},${v + 4},${0.25 + r() * 0.35})`; x.fillRect(px, py, w, h);
  }
  for (let i = 0; i < 9000; i++) { const v = 170 + r() * 70 | 0; x.fillStyle = `rgba(${v},${v},${v},0.10)`; x.fillRect(r() * S, r() * S, 1 + r() * 3, 1 + r() * 3); }
  // streaks (fluid / exhaust)
  for (let i = 0; i < 60; i++) {
    const px = r() * S, py = r() * S, l = 40 + r() * 180, g = x.createLinearGradient(px, py, px + l, py);
    g.addColorStop(0, 'rgba(90,92,96,0.0)'); g.addColorStop(0.3, 'rgba(90,92,96,0.16)'); g.addColorStop(1, 'rgba(90,92,96,0)');
    x.fillStyle = g; x.fillRect(px, py, l, 2 + r() * 5);
  }
  // panel grid: big panels split into smaller access doors
  x.strokeStyle = 'rgba(78,82,86,0.38)'; x.lineWidth = 1.2;
  const panel = (x0, y0, w, h, depth) => {
    x.strokeRect(x0 + 0.5, y0 + 0.5, w, h);
    if (depth > 0 && w > 90 && h > 70) {
      if (r() < 0.55) { const k = 0.3 + r() * 0.4; panel(x0, y0, w * k, h, depth - 1); panel(x0 + w * k, y0, w * (1 - k), h, depth - 1); }
      else { const k = 0.3 + r() * 0.4; panel(x0, y0, w, h * k, depth - 1); panel(x0, y0 + h * k, w, h * (1 - k), depth - 1); }
    } else if (r() < 0.6) {      // fastener rows around small doors
      x.fillStyle = 'rgba(80,82,86,0.45)';
      for (let t = 6; t < w - 4; t += 9) { x.fillRect(x0 + t, y0 + 4, 2, 2); x.fillRect(x0 + t, y0 + h - 5, 2, 2); }
      for (let t = 6; t < h - 4; t += 9) { x.fillRect(x0 + 4, y0 + t, 2, 2); x.fillRect(x0 + w - 5, y0 + t, 2, 2); }
    }
  };
  for (let gy = 0; gy < S; gy += 256) { const off = (r() * 200) | 0; for (let gx = -256; gx < S; gx += 256) panel(gx + off, gy, 256, 256, 3); }
  // rivet lines along the main grid
  x.fillStyle = 'rgba(90,92,96,0.35)';
  for (let g = 0; g < S; g += 512) for (let t = 0; t < S; t += 7) { x.fillRect(t, g + 3, 1.5, 1.5); }
  const tex = new THREE.CanvasTexture(c); tex.wrapS = tex.wrapT = THREE.RepeatWrapping; tex.anisotropy = 8; tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function decalTexture(draw, w = 512, h = 512) {
  const c = document.createElement('canvas'); c.width = w; c.height = h; const x = c.getContext('2d'); draw(x, w, h);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

// ------------------------------------------------------------------------------------------------ geometry helpers
function catmull(tab, z, col) {          // Catmull-Rom through a table sorted by its first column
  const n = tab.length;
  if (z <= tab[0][0]) return tab[0][col];
  if (z >= tab[n - 1][0]) return tab[n - 1][col];
  let i = 1; while (tab[i][0] < z) i++;
  const p1 = tab[i - 1], p2 = tab[i], p0 = tab[Math.max(0, i - 2)], p3 = tab[Math.min(n - 1, i + 1)];
  const t = (z - p1[0]) / (p2[0] - p1[0]);
  const m1 = (p2[col] - p0[col]) / (p2[0] - p0[0] || 1) * (p2[0] - p1[0]), m2 = (p3[col] - p1[col]) / (p3[0] - p1[0] || 1) * (p2[0] - p1[0]);
  const t2 = t * t, t3 = t2 * t;
  return (2 * t3 - 3 * t2 + 1) * p1[col] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[col] + (t3 - t2) * m2;
}

function finish(geo, pos, col, uv, idx) {
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (col) geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  if (uv) geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setIndex(idx); geo.computeVertexNormals();
  return geo;
}

// closed lifting surface lofted across span: le(s), te(s) give the leading / trailing edge points, `up` the thickness direction
export function liftSurf({ le, te, t = 0.05, c0 = 0, c1 = 1, s0 = 0, s1 = 1, ns = 8, nc = 10, up = V(0, 1, 0), uvScale = 6.5, top = COL_TOP, bot = COL_BOT, twoTone = true }) {
  const yt = (c) => 5 * t * (0.2969 * Math.sqrt(c) - 0.126 * c - 0.3516 * c * c + 0.2843 * c ** 3 - 0.1036 * c ** 4);
  const ring = 2 * (nc + 1), pos = [], col = [], uv = [], idx = [];
  for (let i = 0; i <= ns; i++) {
    const s = lerp(s0, s1, i / ns), L = le(s), T = te(s), chord = L.distanceTo(T);
    for (let side = 0; side < 2; side++) for (let j = 0; j <= nc; j++) {
      const jj = side === 0 ? j : nc - j, c = lerp(c0, c1, jj / nc);
      const p = L.clone().lerp(T, c).addScaledVector(up, (side === 0 ? 1 : -1) * Math.max(yt(c), 0.0015) * chord);
      pos.push(p.x, p.y, p.z); const k = side === 0 || !twoTone ? top : bot; col.push(k.r, k.g, k.b);
      uv.push(p.z / uvScale, (p.x + p.y) / uvScale);
    }
  }
  for (let i = 0; i < ns; i++) for (let j = 0; j < ring; j++) {
    const a = i * ring + j, b = i * ring + (j + 1) % ring, c = a + ring, d = b + ring;
    idx.push(a, c, b, b, c, d);
  }
  for (const [i, flip] of [[0, false], [ns, true]]) {           // end caps
    const base = i * ring, cIdx = pos.length / 3;
    let cx = 0, cy = 0, cz = 0; for (let j = 0; j < ring; j++) { cx += pos[(base + j) * 3]; cy += pos[(base + j) * 3 + 1]; cz += pos[(base + j) * 3 + 2]; }
    pos.push(cx / ring, cy / ring, cz / ring); col.push(top.r, top.g, top.b); uv.push(0, 0);
    for (let j = 0; j < ring; j++) { const a = base + j, b = base + (j + 1) % ring; flip ? idx.push(cIdx, a, b) : idx.push(cIdx, b, a); }
  }
  const geo = finish(new THREE.BufferGeometry(), pos, col, uv, idx);
  // make the winding consistent with outward normals (signed volume test)
  let vol = 0; const P_ = geo.attributes.position.array, I = geo.index.array;
  for (let k = 0; k < I.length; k += 3) {
    const a = I[k] * 3, b = I[k + 1] * 3, c = I[k + 2] * 3;
    vol += P_[a] * (P_[b + 1] * P_[c + 2] - P_[b + 2] * P_[c + 1]) - P_[a + 1] * (P_[b] * P_[c + 2] - P_[b + 2] * P_[c]) + P_[a + 2] * (P_[b] * P_[c + 1] - P_[b + 1] * P_[c]);
  }
  if (vol < 0) { for (let k = 0; k < I.length; k += 3) { const tmp = I[k + 1]; I[k + 1] = I[k + 2]; I[k + 2] = tmp; } geo.computeVertexNormals(); }
  return geo;
}

export function lathe(profile, seg = 16) {      // profile [[r, z], ...] around the z axis
  const g = new THREE.LatheGeometry(profile.map(([r, z]) => new THREE.Vector2(Math.max(r, 0.0005), z)), seg);
  g.rotateX(Math.PI / 2);
  return g;
}

// ------------------------------------------------------------------------------------------------ airframe
// fuselage stations: z, half width, top, chine height, bottom, superellipse exponent
const FUS = [
  [-4.72, 0.02, -1.03, -1.05, -1.07, 2.0], [-4.50, 0.15, -0.91, -1.05, -1.19, 2.0], [-4.05, 0.26, -0.80, -1.05, -1.30, 2.1],
  [-3.40, 0.36, -0.69, -1.03, -1.39, 2.2], [-2.80, 0.44, -0.60, -1.00, -1.47, 2.3], [-2.20, 0.53, -0.50, -0.95, -1.54, 2.5],
  [-1.55, 0.61, -0.28, -0.86, -1.62, 3.0], [-1.00, 0.66, -0.15, -0.80, -1.68, 4.0], [0.00, 0.69, -0.15, -0.80, -1.72, 4.2],
  [1.00, 0.76, -0.14, -0.82, -1.76, 3.6], [2.00, 0.93, -0.13, -0.85, -1.78, 2.9], [3.00, 1.08, -0.26, -0.88, -1.76, 3.0],
  [4.50, 1.15, -0.39, -0.92, -1.70, 3.2], [6.50, 1.12, -0.50, -0.95, -1.62, 3.2], [8.50, 1.06, -0.60, -1.00, -1.56, 3.0],
  [10.50, 1.02, -0.70, -1.08, -1.52, 2.8], [11.80, 0.96, -0.78, -1.12, -1.49, 2.6], [12.15, 0.86, -0.82, -1.13, -1.45, 2.5],
];
// canopy / windscreen footprint (half width of the opening in the fuselage top)
const CUT = [[-1.56, 0], [-1.42, 0.30], [-1.20, 0.47], [-0.90, 0.555], [-0.4, 0.575], [0.6, 0.575], [1.3, 0.55], [1.75, 0.42], [2.02, 0.16], [2.08, 0]];
const GLASS_TOP = [[-1.56, -0.36], [-1.30, -0.06], [-1.00, 0.12], [-0.60, 0.22], [0.0, 0.285], [0.6, 0.275], [1.2, 0.19], [1.70, 0.03], [2.08, -0.13]];
const st = (z) => ({ w: catmull(FUS, z, 1), top: catmull(FUS, z, 2), mid: catmull(FUS, z, 3), bot: catmull(FUS, z, 4), n: catmull(FUS, z, 5) });
function prof(s, th) {
  const sn = Math.sin(th), cs = Math.cos(th), e = 2 / s.n;
  const x = s.w * Math.sign(sn) * Math.pow(Math.abs(sn), e);
  const h = cs >= 0 ? s.top - s.mid : s.mid - s.bot;
  return [x, s.mid + h * Math.sign(cs) * Math.pow(Math.abs(cs), e)];
}
const cutW = (z) => (z <= CUT[0][0] || z >= CUT[CUT.length - 1][0]) ? 0 : Math.max(0, catmull(CUT, z, 1));
function cutAngle(s, w) {
  if (w <= 0.001) return 0;
  let lo = 0, hi = Math.PI / 2;
  for (let i = 0; i < 30; i++) { const m = (lo + hi) / 2; if (prof(s, m)[0] < w) lo = m; else hi = m; }
  return (lo + hi) / 2;
}
export function fuselageSection(z) { const s = st(z); const th = cutAngle(s, cutW(z)); const [x, y] = prof(s, th); return { x, y, s }; }

function buildFuselage(mat) {
  const zs = []; for (let z = FUS[0][0]; z <= FUS[FUS.length - 1][0] + 1e-6; z += (z > -1.8 && z < 2.3) ? 0.08 : 0.22) zs.push(z);
  if (zs[zs.length - 1] < FUS[FUS.length - 1][0]) zs.push(FUS[FUS.length - 1][0]);
  const NA = 64, pos = [], col = [], uv = [], idx = [], rows = zs.length;
  for (const z of zs) {
    const s = st(z), thc = cutAngle(s, cutW(z));
    for (let j = 0; j <= NA; j++) {
      const th = thc + (2 * Math.PI - 2 * thc) * j / NA, [x, y] = prof(s, th);
      pos.push(x, y, z);
      const k = sstep(y, s.mid - 0.15, s.mid + 0.1); col.push(lerp(COL_BOT.r, COL_TOP.r, k), lerp(COL_BOT.g, COL_TOP.g, k), lerp(COL_BOT.b, COL_TOP.b, k));
      uv.push(z / 6.5, th * 0.3);
    }
  }
  for (let i = 0; i < rows - 1; i++) for (let j = 0; j < NA; j++) {
    const a = i * (NA + 1) + j, b = a + 1, c = a + NA + 1, d = c + 1;
    idx.push(a, c, b, b, c, d);                    // outward-facing
  }
  const geo = finish(new THREE.BufferGeometry(), pos, col, uv, idx);
  // weld the normals on the top seam of the closed sections
  const nrm = geo.attributes.normal;
  for (let i = 0; i < rows; i++) {
    const a = i * (NA + 1), b = a + NA;
    if (Math.abs(pos[a * 3] - pos[b * 3]) < 1e-5 && Math.abs(pos[a * 3 + 1] - pos[b * 3 + 1]) < 1e-5) {
      const n = V(nrm.getX(a) + nrm.getX(b), nrm.getY(a) + nrm.getY(b), nrm.getZ(a) + nrm.getZ(b)).normalize();
      nrm.setXYZ(a, n.x, n.y, n.z); nrm.setXYZ(b, n.x, n.y, n.z);
    }
  }
  const m = new THREE.Mesh(geo, mat); m.name = 'fuselage';
  return m;
}

// dark lining of the cockpit tub (the skin is single-sided: without it you would see the ground through the floor)
function buildTub() {
  const zs = []; for (let z = -1.62; z <= 0.66; z += 0.09) zs.push(z);
  const NA = 40, pos = [], idx = [];
  for (const z of zs) {
    const s = st(z), thc = cutAngle(s, cutW(z) - 0.01), si = { ...s, w: s.w - 0.03, bot: s.bot + 0.03 };
    for (let j = 0; j <= NA; j++) { const [x, y] = prof(si, thc + (2 * Math.PI - 2 * thc) * j / NA); pos.push(x, y, z); }
  }
  for (let i = 0; i < zs.length - 1; i++) for (let j = 0; j < NA; j++) { const a = i * (NA + 1) + j, b = a + 1, c = a + NA + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
  const geo = finish(new THREE.BufferGeometry(), pos, null, null, idx);
  return new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x43474b, roughness: 0.85, side: THREE.BackSide }));
}

function buildCanopy(envMap) {
  const g = new THREE.Group();
  const z0 = GLASS_TOP[0][0], z1 = GLASS_TOP[GLASS_TOP.length - 1][0];
  const NZ = 46, NA = 28, pos = [], idx = [];
  const section = (z, inset = 0) => {
    const base = fuselageSection(z), top = catmull(GLASS_TOP, z, 1), pts = [];
    const bx = Math.max(base.x - inset, 0.0005), by = base.y, h = Math.max(top - by, 0.0005) - inset;
    for (let j = 0; j <= NA; j++) {
      const a = Math.PI * j / NA, cs = Math.cos(a), sn = Math.sin(a), e = 2 / 2.6;
      pts.push(V(-bx * Math.sign(cs) * Math.pow(Math.abs(cs), e), by + h * Math.pow(sn, e), z));   // left → right
    }
    return pts;
  };
  for (let i = 0; i <= NZ; i++) for (const p of section(lerp(z0 + 0.001, z1 - 0.001, i / NZ))) pos.push(p.x, p.y, p.z);
  for (let i = 0; i < NZ; i++) for (let j = 0; j < NA; j++) { const a = i * (NA + 1) + j, b = a + 1, c = a + NA + 1, d = c + 1; idx.push(a, c, b, b, c, d); }
  const geo = finish(new THREE.BufferGeometry(), pos, null, null, idx);
  const glass = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    color: 0xb8c4c8, roughness: 0.04, metalness: 0.0, transparent: true, opacity: 0.10, envMap, envMapIntensity: 1.6, side: THREE.DoubleSide, depthWrite: false,
  }));
  glass.renderOrder = 30; g.add(glass);
  // frames: windscreen arch, canopy rails, aft frame
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x23262a, roughness: 0.55, metalness: 0.4 });
  const tube = (pts, r) => { const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.max(12, pts.length * 3), r, 8), frameMat); g.add(m); return m; };
  const arch = section(-0.62, 0.012); tube(arch, 0.018);
  tube(section(-0.68, 0.006), 0.008);
  tube(section(1.96, 0.02).slice(2, NA - 1), 0.03);
  for (const sgn of [-1, 1]) {
    const rail = []; for (let z = -1.45; z <= 2.0; z += 0.15) { const b = fuselageSection(z); rail.push(V(sgn * b.x, b.y + 0.012, z)); }
    tube(rail, 0.022);
  }
  // three rear-view mirrors on the arch
  const mirMat = new THREE.MeshStandardMaterial({ color: 0x5c656b, roughness: 0.08, metalness: 1.0, envMap, envMapIntensity: 0.7 });
  for (const [k, w] of [[NA / 2, 0.12], [NA / 2 - 6, 0.08], [NA / 2 + 6, 0.08]]) {
    const p = arch[Math.round(k)], m = new THREE.Mesh(new THREE.BoxGeometry(w, 0.035, 0.01), mirMat);
    m.position.copy(p).add(V(0, -0.035, 0.03)); m.lookAt(V(0, 0, 0.6)); g.add(m);
    const back = new THREE.Mesh(new THREE.BoxGeometry(w + 0.01, 0.045, 0.01), frameMat); back.position.copy(m.position); back.quaternion.copy(m.quaternion); back.translateZ(-0.009); g.add(back);
  }
  return { group: g, glass };
}

function hinged(parent, geo, mat, h0, h1, sign = 1) {
  const axis = h1.clone().sub(h0).normalize(); if (axis.x * sign < 0 || (Math.abs(axis.x) < 0.3 && axis.y < 0)) axis.negate();
  geo.translate(-h0.x, -h0.y, -h0.z);
  const pivot = new THREE.Group(); pivot.position.copy(h0); parent.add(pivot);
  const m = new THREE.Mesh(geo, mat); pivot.add(m);
  return { pivot, axis, set(a) { pivot.quaternion.setFromAxisAngle(axis, a); } };
}

export function buildAirframe(holder, envMap) {
  const root = new THREE.Group(); root.name = 'airframe'; holder.add(root);
  const skin = skinTexture();
  skin.repeat.set(1, 1);
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, map: skin, bumpMap: skin, bumpScale: 0.3, roughness: 0.6, metalness: 0.12, envMap, envMapIntensity: 0.7 });
  const dark = new THREE.MeshStandardMaterial({ color: 0x3a3e42, roughness: 0.5, metalness: 0.6, envMap });
  root.add(buildFuselage(mat));
  root.add(buildTub());
  const canopy = buildCanopy(envMap); root.add(canopy.group);
  const surf = {};

  // ---- LEX (both sides)
  const LEX = [[-2.25, 0.50], [-1.8, 0.63], [-1.2, 0.80], [-0.5, 0.99], [0.3, 1.20], [1.2, 1.46], [2.1, 1.75], [3.0, 2.06], [3.25, 2.16]];
  for (const sg of [-1, 1]) {
    const yAt = (z) => catmull(FUS, z, 3) + 0.06;
    const geo = liftSurf({
      le: (s) => { const z = lerp(-2.25, 3.25, s); return V(sg * catmull(LEX, z, 1), yAt(z) - 0.03, z); },
      te: (s) => { const z = lerp(-2.25, 3.25, s); return V(sg * 0.35, yAt(z) + 0.02, z); }, t: 0.07, ns: 22, nc: 6,
    });
    root.add(new THREE.Mesh(geo, mat));
  }
  // ---- wings
  const W = { rootX: 0.95, tipX: 5.70, leRoot: 2.55, leTip: 4.91, teRoot: 7.40, teTip: 6.62, yRoot: -0.90, anh: -0.05 };
  for (const sg of [-1, 1]) {
    const le = (s) => V(sg * lerp(W.rootX, W.tipX, s), W.yRoot + W.anh * s * (W.tipX - W.rootX), lerp(W.leRoot, W.leTip, s));
    const te = (s) => V(sg * lerp(W.rootX, W.tipX, s), W.yRoot + W.anh * s * (W.tipX - W.rootX), lerp(W.teRoot, W.teTip, s));
    const pt = (s, c) => le(s).lerp(te(s), c);
    root.add(new THREE.Mesh(liftSurf({ le, te, t: 0.05, c0: 0.17, c1: 0.74, ns: 10, nc: 10 }), mat));
    const side = sg > 0 ? 'R' : 'L';
    surf['lef' + side] = hinged(root, liftSurf({ le, te, t: 0.05, c0: 0.0, c1: 0.17, ns: 10, nc: 5 }), mat, pt(0, 0.17), pt(1, 0.17));
    surf['tef' + side] = hinged(root, liftSurf({ le, te, t: 0.05, c0: 0.745, c1: 1, s0: 0.02, s1: 0.54, ns: 5, nc: 5 }), mat, pt(0.02, 0.745), pt(0.54, 0.745));
    surf['ail' + side] = hinged(root, liftSurf({ le, te, t: 0.05, c0: 0.745, c1: 1, s0: 0.55, s1: 0.99, ns: 5, nc: 5 }), mat, pt(0.55, 0.745), pt(0.99, 0.745));
    // wingtip launcher + AIM-9
    const tipP = pt(1, 0.0);
    const rail = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.09, 2.3), dark); rail.position.set(sg * (W.tipX + 0.06), tipP.y - 0.02, tipP.z + 1.15); root.add(rail);
    root.add(aim9(sg * (W.tipX + 0.08), tipP.y - 0.11, tipP.z - 0.25));
    // inboard pylon + 330 gal tank
    const py = pt(0.36, 0.3), pylon = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.32, 1.6), mat); pylon.geometry.translate(0, -0.16, 0);
    pylon.position.set(py.x, py.y - 0.06, py.z + 0.5); root.add(pylon);
    const tank = new THREE.Mesh(lathe([[0.0, -1.95], [0.12, -1.85], [0.24, -1.55], [0.32, -1.0], [0.335, -0.2], [0.33, 0.6], [0.27, 1.35], [0.15, 1.8], [0.02, 1.95]], 18), new THREE.MeshStandardMaterial({ color: 0xa6adb3, map: skin, roughness: 0.55, metalness: 0.1, envMap }));
    tank.position.set(py.x, py.y - 0.72, py.z + 0.5); root.add(tank);
  }
  // ---- vertical tails (canted 20 deg outboard) with rudders
  const VT = { h: 2.45, leRoot: 5.55, leTip: 7.35, teRoot: 8.95, teTip: 8.55, baseX: 1.22, baseY: -0.52, cant: 20 * Math.PI / 180 };
  for (const sg of [-1, 1]) {
    const dir = V(sg * Math.sin(VT.cant), Math.cos(VT.cant), 0), nrm = V(Math.cos(VT.cant), -sg * Math.sin(VT.cant), 0);
    const base = V(sg * VT.baseX, VT.baseY, 0);
    const le = (s) => base.clone().addScaledVector(dir, s * VT.h).setZ(lerp(VT.leRoot, VT.leTip, s));
    const te = (s) => base.clone().addScaledVector(dir, s * VT.h).setZ(lerp(VT.teRoot, VT.teTip, s));
    const pt = (s, c) => le(s).lerp(te(s), c);
    root.add(new THREE.Mesh(liftSurf({ le, te, t: 0.045, c0: 0, c1: 0.72, ns: 8, nc: 10, up: nrm, twoTone: false }), mat));
    root.add(new THREE.Mesh(liftSurf({ le, te, t: 0.045, c0: 0.72, c1: 1, s0: 0.62, s1: 1, ns: 4, nc: 4, up: nrm, twoTone: false }), mat));
    surf['rud' + (sg > 0 ? 'R' : 'L')] = hinged(root, liftSurf({ le, te, t: 0.045, c0: 0.72, c1: 1, s0: 0.04, s1: 0.61, ns: 4, nc: 4, up: nrm, twoTone: false }), mat, pt(0.04, 0.72), pt(0.61, 0.72), 0);
    // tail markings (both faces)
    const deco = new THREE.MeshBasicMaterial({ map: tailTexture(), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, toneMapped: true });
    for (const face of [1, -1]) {
      const pl = new THREE.Mesh(new THREE.PlaneGeometry(1.7, 1.2), deco);
      const c = pt(0.48, 0.42).addScaledVector(nrm, face * 0.075);
      pl.position.copy(c);
      const m4 = new THREE.Matrix4().makeBasis(V(0, 0, face * sg > 0 ? -1 : 1).applyAxisAngle(nrm, 0), dir, nrm.clone().multiplyScalar(face));
      pl.quaternion.setFromRotationMatrix(m4); pl.renderOrder = 2; root.add(pl);
    }
  }
  // ---- stabilators (all moving)
  const HT = { rootX: 1.0, tipX: 3.29, leRoot: 9.15, leTip: 11.25, teRoot: 11.95, teTip: 12.12, y: -1.06, anh: -0.035 };
  for (const sg of [-1, 1]) {
    const le = (s) => V(sg * lerp(HT.rootX, HT.tipX, s), HT.y + HT.anh * s * 2.3, lerp(HT.leRoot, HT.leTip, s));
    const te = (s) => V(sg * lerp(HT.rootX, HT.tipX, s), HT.y + HT.anh * s * 2.3, lerp(HT.teRoot, HT.teTip, s));
    const piv = V(sg * HT.rootX, HT.y, HT.leRoot + 1.0);
    surf['stab' + (sg > 0 ? 'R' : 'L')] = hinged(root, liftSurf({ le, te, t: 0.04, ns: 6, nc: 10 }), mat, piv, piv.clone().add(V(sg, 0, 0)));
  }
  // ---- engine nozzles
  const noz = new THREE.MeshStandardMaterial({ color: 0x4d4a47, roughness: 0.45, metalness: 0.85, envMap });
  for (const sg of [-1, 1]) {
    const n = new THREE.Mesh(lathe([[0.47, 11.4], [0.49, 11.9], [0.44, 12.55], [0.41, 12.6], [0.30, 12.4]], 20), noz);
    n.position.set(sg * 0.56, -1.17, 0); root.add(n);
  }
  // ---- dorsal speed brake
  {
    const sbGeo = new THREE.BoxGeometry(0.72, 0.035, 1.3); sbGeo.translate(0, 0.018, 0.65);
    const sb = new THREE.Group(); const s = st(4.6); sb.position.set(0, s.top + 0.0, 4.15); root.add(sb);
    sb.add(new THREE.Mesh(sbGeo, mat)); surf.sb = sb;
  }
  // ---- refuelling probe (right side, ahead of the windscreen)
  const probe = new THREE.Group(); const pivot = V(0.52, -0.40, -1.62); probe.position.copy(pivot); root.add(probe);
  const tipDir = AC.probeTip.clone().sub(pivot), len = tipDir.length(); tipDir.normalize();
  const retDir = V(0.32, -0.74, -3.6).sub(pivot).normalize();
  const pm = new THREE.MeshStandardMaterial({ color: 0x8c9399, roughness: 0.4, metalness: 0.6, envMap });
  const tubeG = new THREE.CylinderGeometry(0.035, 0.05, len, 12); tubeG.translate(0, len / 2, 0); probe.add(new THREE.Mesh(tubeG, pm));
  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.04, 0.16, 12), dark); nozzle.position.y = len - 0.02; probe.add(nozzle);
  const fairing = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.08, 0.55), mat); fairing.position.set(0.5, -0.43, -1.85); root.add(fairing);
  // ---- low-vis markings on the wing tops / nose
  const star = decalTexture((x, w, h) => {
    x.clearRect(0, 0, w, h); x.strokeStyle = 'rgba(70,74,78,0.85)'; x.lineWidth = 9; x.fillStyle = 'rgba(70,74,78,0.85)';
    x.beginPath(); x.arc(w / 2, h / 2, 120, 0, 7); x.stroke();
    x.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + i * Math.PI / 5, rr = i % 2 ? 46 : 118; x.lineTo(w / 2 + Math.cos(a) * rr, h / 2 + Math.sin(a) * rr); } x.closePath(); x.stroke();
    x.strokeRect(w / 2 + 125, h / 2 - 30, 120, 60); x.strokeRect(w / 2 - 245, h / 2 - 30, 120, 60);
  });
  const decal = (tex, w, h, p, rotY = 0) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })); m.rotation.set(-Math.PI / 2, 0, rotY); m.position.copy(p); m.renderOrder = 2; root.add(m); return m; };
  decal(star, 2.0, 2.0, V(-3.9, W.yRoot + W.anh * 2.95 + 0.11, 5.65), 0);
  const modex = decalTexture((x, w, h) => { x.clearRect(0, 0, w, h); x.fillStyle = 'rgba(66,70,74,0.9)'; x.font = 'bold 200px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('201', w / 2, h / 2); }, 512, 256);
  for (const sg of [-1, 1]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.9, 0.45), new THREE.MeshBasicMaterial({ map: modex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    const s = st(-2.9); const [px, py] = prof(s, Math.PI / 2 - 0.25); m.position.set(sg * (px + 0.02), py, -2.9); m.rotation.y = sg * Math.PI / 2; root.add(m);
  }
  // merge the static skin pieces sharing the skin material (fewer draw calls on the headset)
  {
    const stat = root.children.filter(o => o.isMesh && o.material === mat && o.geometry.attributes.color && o.geometry.attributes.uv);
    if (stat.length > 1) {
      const geos = stat.map(o => { o.updateMatrix(); const g = o.geometry.index ? o.geometry : o.geometry; return g.clone().applyMatrix4(o.matrix); });
      const merged = mergeGeometries(geos, false);
      if (merged) { for (const o of stat) { root.remove(o); o.geometry.dispose(); } root.add(new THREE.Mesh(merged, mat)); }
    }
  }
  root.traverse(o => { if (o.isMesh) o.renderOrder = o.renderOrder || 2; });
  canopy.glass.renderOrder = 30;

  const tmpQ = new THREE.Quaternion(), up = V(0, 1, 0);
  return {
    group: root, canopy,
    update(f) {
      const sf = f.surf || { stab: 0, ail: 0, rud: 0 };
      const ail = sf.ail, stab = sf.stab;
      surf.stabR.set(stab - 0.6 * ail); surf.stabL.set(stab + 0.6 * ail);
      const droop = 0.45 * f.flaps;
      surf.ailR.set(-ail + droop); surf.ailL.set(ail + droop);
      surf.tefR.set(0.55 * f.flaps + Math.max(0, -ail) * 0.0); surf.tefL.set(0.55 * f.flaps);
      const lef = -clamp((f.mode === 'air' ? f.alpha : 0) * 1.1 + 0.2 * f.flaps, 0, 0.55);
      surf.lefR.set(lef); surf.lefL.set(lef);
      surf.rudR.set(sf.rud); surf.rudL.set(sf.rud);
      surf.sb.rotation.x = -0.85 * f.sb;
      const d = retDir.clone().lerp(tipDir, sstep(f.probe, 0, 1)).normalize();
      probe.quaternion.copy(tmpQ.setFromUnitVectors(up, d));
      probe.visible = f.probe > 0.01;
    },
  };
}

function aim9(x, y, z) {
  const g = new THREE.Group(); g.position.set(x, y, z);
  const body = new THREE.MeshStandardMaterial({ color: 0xc6cacc, roughness: 0.45, metalness: 0.2 });
  const darkM = new THREE.MeshStandardMaterial({ color: 0x3c3f42, roughness: 0.5 });
  g.add(new THREE.Mesh(lathe([[0.0, -1.47], [0.03, -1.45], [0.06, -1.36], [0.064, -1.2], [0.064, 1.4], [0.058, 1.47]], 14), body));
  const dome = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 8), new THREE.MeshStandardMaterial({ color: 0x223040, roughness: 0.1, metalness: 0.5 })); dome.position.z = -1.46; g.add(dome);
  for (let i = 0; i < 4; i++) {
    const a = i * Math.PI / 2 + Math.PI / 4;
    const can = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.16, 0.18), body); can.position.set(Math.cos(a) * 0.1, Math.sin(a) * 0.1, -1.1); can.rotation.z = a - Math.PI / 2; g.add(can);
    const fin = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.22, 0.32), body); fin.position.set(Math.cos(a) * 0.13, Math.sin(a) * 0.13, 1.2); fin.rotation.z = a - Math.PI / 2; g.add(fin);
  }
  const band = new THREE.Mesh(new THREE.CylinderGeometry(0.066, 0.066, 0.05, 14), darkM); band.rotation.x = Math.PI / 2; band.position.z = -0.95; g.add(band);
  return g;
}

function tailTexture() {
  return decalTexture((x, w, h) => {
    x.clearRect(0, 0, w, h);
    x.fillStyle = 'rgba(64,68,72,0.85)';
    x.save(); x.translate(w * 0.5, h * 0.5); x.rotate(-0.12);
    x.font = 'bold 120px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('AJ', 0, -40);
    x.font = 'bold 40px sans-serif'; x.fillText('NAVY', 0, 60);
    x.beginPath(); x.moveTo(-200, 110); x.lineTo(200, 90); x.lineTo(200, 100); x.lineTo(-200, 120); x.fill();
    x.restore();
  }, 512, 360);
}

// ------------------------------------------------------------------------------------------------ cockpit dressing
export function dressCockpit(model) {
  model.traverse(o => {
    if (!o.isMesh) return;
    const m = o.material; if (!m || !m.color) return;
    const n = m.name || '';
    if (n === 'metal') { m.color.set(0x5a5f63); m.roughness = 0.72; m.metalness = 0.15; }       // FS 36231 dark gull grey
    else if (n === 'panel') { m.color.set(0x1d1f21); m.roughness = 0.8; m.metalness = 0.05; }   // flat black panels
    else if (n === 'dark' || n === 'black') { m.roughness = 0.6; }
    if (m.map && /^leg_/.test(n)) { m.emissive = new THREE.Color(0xffffff); m.emissiveMap = m.map; m.emissiveIntensity = 0.08; }
  });
}

const M_FAKE = new Proxy({ hit: new THREE.MeshBasicMaterial({ visible: false }) }, { get: (t, k) => t[k] || (t[k] = new THREE.MeshStandardMaterial({ color: 0x202224, roughness: 0.6 })) });

export function buildCockpitParts(croot) {
  // croot = cockpit model root (cockpit-model coordinates, i.e. eye at y = +0.12)
  const out = {};
  // throttle quadrant from the trainer, driven by a tiny fake simulator
  const fsim = { thrAxis: { L: 0, R: 0 }, t: 0, sw: {}, log() {} };
  const fake = { root: croot, sim: fsim, addHit() {}, register() {}, controls: new Map(), updaters: [], commit() {}, k: null };
  try { const lv = buildThrottleQuadrant(fake, M_FAKE); for (const s of ['L', 'R']) if (lv[s]) lv[s].ctl.state = 0; } catch (e) { console.warn('throttle quadrant', e); }
  out.setLever = (lever) => {
    const ax = lever <= 0.75 ? lever / 0.75 : 1 + (lever - 0.75) / 0.25 * 0.3;
    fsim.thrAxis.L = fsim.thrAxis.R = ax; for (const u of fake.updaters) u(0);
  };
  // control stick
  const grip = new THREE.MeshStandardMaterial({ color: 0x2a2c2e, roughness: 0.65, metalness: 0.2 }), metal = new THREE.MeshStandardMaterial({ color: 0x6d7378, roughness: 0.4, metalness: 0.8 });
  const boot = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.075, 0.10, 14), new THREE.MeshStandardMaterial({ color: 0x111213, roughness: 0.9 }));
  boot.position.set(0, -0.98, -0.33); croot.add(boot);
  const stick = new THREE.Group(); stick.position.set(0, -0.97, -0.33); stick.rotation.order = 'XZY'; croot.add(stick);
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.018, 0.30, 10), metal); shaft.position.y = 0.15; stick.add(shaft);
  const gg = new THREE.Group(); gg.position.set(0, 0.30, -0.012); gg.rotation.x = 0.28; stick.add(gg);
  const gb = new THREE.Mesh(new THREE.CapsuleGeometry(0.024, 0.09, 6, 12), grip); gb.position.y = 0.055; gg.add(gb);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.04, 0.055), grip); head.position.set(0, 0.125, -0.006); gg.add(head);
  const trig = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.03, 0.012), metal); trig.position.set(0, 0.085, -0.03); gg.add(trig);
  const btn = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.006, 8), new THREE.MeshStandardMaterial({ color: 0xa01010 })); btn.position.set(0.012, 0.148, 0.006); gg.add(btn);
  out.setStick = (x, y) => { stick.rotation.x = y * 0.30; stick.rotation.z = -x * 0.30; };
  // NACES ejection seat (rounded cushions, headbox, side beams, pull handle)
  const cush = new THREE.MeshStandardMaterial({ color: 0x3b3e34, roughness: 0.95 }), frame = new THREE.MeshStandardMaterial({ color: 0x1e2022, roughness: 0.6, metalness: 0.3 });
  const headM = new THREE.MeshStandardMaterial({ color: 0x2a2c2b, roughness: 0.8 });
  const seat = new THREE.Group(); croot.add(seat);
  const rbox = (w, h, d, r, m, x, y, z, rx = 0) => {
    const sh = new THREE.Shape(), hw = w / 2 - r, hh = h / 2 - r;
    sh.moveTo(-hw, -h / 2); sh.lineTo(hw, -h / 2); sh.absarc(hw, -hh, r, -Math.PI / 2, 0); sh.lineTo(w / 2, hh); sh.absarc(hw, hh, r, 0, Math.PI / 2);
    sh.lineTo(-hw, h / 2); sh.absarc(-hw, hh, r, Math.PI / 2, Math.PI); sh.lineTo(-w / 2, -hh); sh.absarc(-hw, -hh, r, Math.PI, Math.PI * 1.5);
    const g = new THREE.ExtrudeGeometry(sh, { depth: Math.max(0.001, d - 2 * r * 0.6), bevelEnabled: true, bevelThickness: r * 0.6, bevelSize: r * 0.6, bevelSegments: 3, curveSegments: 4 });
    g.translate(0, 0, -(d - 2 * r * 0.6) / 2); const b = new THREE.Mesh(g, m); b.position.set(x, y, z); b.rotation.x = rx; seat.add(b); return b;
  };
  rbox(0.42, 0.42, 0.09, 0.035, cush, 0, -0.70, 0.02, -Math.PI / 2);          // seat pan
  rbox(0.40, 0.60, 0.08, 0.035, cush, 0, -0.33, 0.30, -0.18);                  // back cushion
  rbox(0.34, 0.28, 0.20, 0.04, headM, 0, 0.13, 0.41, -0.18);                   // headbox
  rbox(0.26, 0.15, 0.045, 0.02, cush, 0, 0.06, 0.29, -0.18);                   // headrest pad
  for (const sx of [-0.24, 0.24]) rbox(0.045, 1.05, 0.08, 0.012, frame, sx, -0.25, 0.37, -0.18);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.05, 0.009, 6, 16, Math.PI), new THREE.MeshStandardMaterial({ color: 0xe0b020, roughness: 0.5 }));
  handle.position.set(0, -0.62, -0.20); handle.rotation.x = -0.4; seat.add(handle);
  // aft bulkhead + avionics deck behind the seat (closes the tub)
  const bulk = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.3), new THREE.MeshStandardMaterial({ color: 0x2a2d30, roughness: 0.85 })); bulk.position.set(0, -0.75, 0.58); bulk.rotation.y = Math.PI; croot.add(bulk);
  const deck = new THREE.Mesh(new THREE.PlaneGeometry(1.15, 1.6), new THREE.MeshStandardMaterial({ color: 0x33373b, roughness: 0.8 })); deck.rotation.x = -Math.PI / 2; deck.position.set(0, -0.14, 1.36); croot.add(deck);
  for (const [w, h, d, x, z] of [[0.3, 0.12, 0.35, -0.18, 0.95], [0.25, 0.09, 0.3, 0.2, 1.1], [0.5, 0.06, 0.3, 0, 1.6]]) { const b = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), frame); b.position.set(x, -0.14 + h / 2, z); croot.add(b); }
  return out;
}

// ------------------------------------------------------------------------------------------------ live displays
export class Displays {
  constructor(croot, meta, terrain) {
    this.terrain = terrain; this.list = []; this.t = 0; this.k = 0;
    const sc = meta.screens, pair = [sc.ddiL, sc.ddiR].sort((a, b) => a.center[0] - b.center[0]);
    const nA = V(0, 0.225, 0.9744).normalize(), eyA = V(0, 0.9744, -0.225).normalize();
    const cA = V(0, -0.3914, -0.7568).addScaledVector(eyA, -0.01625).addScaledVector(nA, -0.0101);
    const defs = [['L', pair[0], this.drawEng], ['R', pair[1], this.drawHsi], ['A', { center: cA.toArray(), ex: [1, 0, 0], ey: eyA.toArray(), n: nA.toArray(), w: 0.104, h: 0.104 }, this.drawMap]];
    for (const [id, s, fn] of defs) {
      const c = document.createElement('canvas'); c.width = c.height = 384;
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(s.w, s.h), new THREE.MeshBasicMaterial({ map: tex, toneMapped: false }));
      plane.position.fromArray(s.center).addScaledVector(V(...s.n), 0.0008);
      plane.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(V(...s.ex), V(...s.ey), V(...s.n)));
      croot.add(plane);
      this.list.push({ id, c, x: c.getContext('2d'), tex, fn: fn.bind(this) });
    }
    this.map = this.makeMap();
  }

  makeMap() {        // shaded relief of the whole (periodic) world, 1 px = 64 m
    const S = 512, c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d'), img = x.createImageData(S, S);
    const step = P / S, t = this.terrain;
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const wx = i * step, wz = j * step, h = t.heightAt(wx, wz), hx = t.heightAt(wx + step, wz), hz = t.heightAt(wx, wz + step);
      const shade = clamp(0.75 + ((h - hx) - (h - hz) * 0.6) * 0.004, 0.35, 1.25);
      let r, g, b;
      if (h <= 0.5) { r = 18; g = 52; b = 92; }
      else if (h < 8) { r = 170; g = 160; b = 110; }
      else if (h < 400) { r = 52; g = 98; b = 46; }
      else if (h < 1100) { r = 104; g = 112; b = 64; }
      else if (h < 1800) { r = 120; g = 100; b = 80; }
      else { r = 210; g = 210; b = 215; }
      const k = (j * S + i) * 4; img.data[k] = r * shade; img.data[k + 1] = g * shade; img.data[k + 2] = b * shade; img.data[k + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    const big = document.createElement('canvas'); big.width = big.height = S * 3; const bx = big.getContext('2d');     // 3x3 tiled once: one drawImage per update
    for (let j = 0; j < 3; j++) for (let i = 0; i < 3; i++) bx.drawImage(c, i * S, j * S);
    return big;
  }

  update(dt, sim) {
    this.t += dt; if (this.t < 1 / 24) return; this.t = 0;
    const d = this.list[this.k]; this.k = (this.k + 1) % this.list.length;       // one display per frame (8 Hz each)
    d.fn(d.x, sim); d.tex.needsUpdate = true;
  }

  frame(x, title, osb) {
    x.fillStyle = '#020403'; x.fillRect(0, 0, 384, 384);
    x.strokeStyle = '#1e3a22'; x.lineWidth = 2; x.strokeRect(4, 4, 376, 376);
    x.fillStyle = '#62f07e'; x.font = 'bold 17px monospace'; x.textAlign = 'center'; x.textBaseline = 'middle';
    osb.forEach((s, i) => { if (s) x.fillText(s, 72 + i * 60, 18); });
    x.font = 'bold 15px monospace'; x.fillText(title, 192, 368);
  }

  drawEng(x, sim) {
    const f = sim.fl, e = f.eng, alive = f.mode !== 'crashed' && !f.flameout;
    this.frame(x, 'ENG', ['FUEL', 'ENG', 'HSI', 'SA', 'FCS']);
    const G = '#62f07e', A = '#ffbf3c';
    const rpm = alive ? 64 + 36 * e.mil + 2 * e.ab : 0, egt = alive ? 420 + 330 * e.mil + 120 * e.ab : 40;
    const ff = alive ? (f.fuelFlow || 0) * 3600 / 2 : 0, noz = alive ? Math.round(78 - 60 * e.mil + 80 * e.ab) : 0;
    x.font = 'bold 20px monospace'; x.textAlign = 'center';
    const rows = [['RPM', rpm.toFixed(0), rpm.toFixed(0)], ['EGT', egt.toFixed(0), egt.toFixed(0)], ['FF', (ff / 100 | 0) * 100 + '', (ff / 100 | 0) * 100 + ''], ['NOZ', noz + '', noz + ''], ['OIL', alive ? '82' : '0', alive ? '84' : '0']];
    rows.forEach(([n, l, r], i) => { const y = 72 + i * 36; x.fillStyle = G; x.fillText(l, 100, y); x.fillText(n, 192, y); x.fillText(r, 284, y); });
    x.strokeStyle = G; x.lineWidth = 2;
    for (const [bx, v] of [[60, rpm / 105], [306, rpm / 105]]) { x.strokeRect(bx, 60, 18, 170); x.fillStyle = e.ab > 0.05 ? A : G; x.fillRect(bx + 3, 227 - 164 * clamp(v, 0, 1), 12, 164 * clamp(v, 0, 1)); }
    if (e.ab > 0.05 && alive) { x.fillStyle = A; x.fillText('A/B', 192, 245); }
    x.fillStyle = f.fuel < 700 ? A : G; x.font = 'bold 30px monospace'; x.fillText(Math.round(f.fuel) + ' KG', 192, 290);
    x.font = 'bold 16px monospace'; x.fillStyle = G;
    x.fillText(`G ${f.nz.toFixed(1)}   AOA ${(f.alpha * 57.3).toFixed(1)}   M ${f.mach.toFixed(2)}`, 192, 325);
    const st_ = [f.gear > 0.9 ? 'GEAR DN' : f.gear > 0.05 ? 'GEAR TRANS' : 'GEAR UP', f.flaps > 0.5 ? 'FLAPS HALF' : 'FLAPS AUTO', f.probe > 0.5 ? 'PROBE' : '', f.sb > 0.2 ? 'SPD BRK' : ''].filter(Boolean).join('  ');
    x.fillText(st_, 192, 346);
  }

  drawHsi(x, sim) {
    const f = sim.fl, tk = sim.tk;
    this.frame(x, 'HSI', ['DATA', 'MAP', 'HSI', 'SA', 'TCN']);
    const G = '#62f07e', C = '#7fd8ff', A = '#ffbf3c', cx = 192, cy = 200, R = 120, hdg = f.heading;
    x.save(); x.translate(cx, cy); x.rotate(-hdg);
    x.strokeStyle = G; x.fillStyle = G; x.lineWidth = 2; x.font = 'bold 16px monospace'; x.textAlign = 'center'; x.textBaseline = 'middle';
    for (let a = 0; a < 360; a += 5) {
      const r0 = a % 30 === 0 ? R - 14 : a % 10 === 0 ? R - 9 : R - 5, ar = a * Math.PI / 180;
      x.beginPath(); x.moveTo(Math.sin(ar) * r0, -Math.cos(ar) * r0); x.lineTo(Math.sin(ar) * R, -Math.cos(ar) * R); x.stroke();
      if (a % 30 === 0) { x.save(); x.translate(Math.sin(ar) * (R - 28), -Math.cos(ar) * (R - 28)); x.rotate(ar); x.fillText({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[a] || String(a / 10), 0, 0); x.restore(); }
    }
    const brg = (wx, wz) => Math.atan2(wrapD(wx - f.pos.x), -wrapD(wz - f.pos.z));
    const pointer = (b, col, label) => {
      x.save(); x.rotate(b); x.strokeStyle = col; x.fillStyle = col; x.lineWidth = 3;
      x.beginPath(); x.moveTo(0, -R + 18); x.lineTo(0, -R + 60); x.stroke(); x.beginPath(); x.moveTo(0, -R + 10); x.lineTo(-8, -R + 24); x.lineTo(8, -R + 24); x.closePath(); x.fill();
      x.beginPath(); x.moveTo(0, R - 18); x.lineTo(0, R - 50); x.stroke(); x.restore();
    };
    pointer(brg(AIRFIELD.x, AIRFIELD.z + AIRFIELD.halfLen), G);
    pointer(brg(tk.pos.x, tk.pos.z), C);
    x.restore();
    x.strokeStyle = G; x.lineWidth = 3; x.beginPath(); x.moveTo(cx, cy - 16); x.lineTo(cx, cy + 16); x.moveTo(cx - 16, cy - 2); x.lineTo(cx + 16, cy - 2); x.moveTo(cx - 7, cy + 12); x.lineTo(cx + 7, cy + 12); x.stroke();
    x.fillStyle = G; x.font = 'bold 20px monospace'; x.textAlign = 'center'; x.fillText(String(Math.round(hdg * 57.3) % 360).padStart(3, '0'), cx, 52);
    x.strokeRect(cx - 32, 40, 64, 26);
    const dR = Math.hypot(wrapD(AIRFIELD.x - f.pos.x), wrapD(AIRFIELD.z + AIRFIELD.halfLen - f.pos.z)) / 1852, dT = sim.tankerDist / 1852;
    x.font = 'bold 15px monospace'; x.textAlign = 'left'; x.fillStyle = G; x.fillText('TCN 36X', 14, 60); x.fillText(dR.toFixed(1) + ' NM', 14, 80);
    x.textAlign = 'right'; x.fillStyle = C; x.fillText('TKR', 370, 60); x.fillText(dT.toFixed(1) + ' NM', 370, 80); x.fillText(Math.round(tk.ias * KT) + ' KT', 370, 100);
    x.textAlign = 'left'; x.fillStyle = G; x.fillText('GS ' + Math.round(Math.hypot(f.vel.x, f.vel.z) * KT), 14, 340);
    x.textAlign = 'right'; x.fillText(Math.round(f.pos.y * FT) + ' FT', 370, 340);
  }

  drawMap(x, sim) {
    const f = sim.fl, tk = sim.tk;
    x.fillStyle = '#000'; x.fillRect(0, 0, 384, 384);
    const S = 512, mpp = P / S, scale = 384 / (24000 / mpp);       // 24 km across
    const px = (((f.pos.x % P) + P) % P) / mpp, pz = (((f.pos.z % P) + P) % P) / mpp;
    x.save(); x.translate(192, 230); x.rotate(-f.heading); x.scale(scale, scale);
    x.imageSmoothingEnabled = true;
    x.drawImage(this.map, -px - S, -pz - S);
    // tanker orbit + runway
    x.lineWidth = 2 / scale; x.strokeStyle = '#7fd8ff';
    const rel = (wx, wz) => [wrapD(wx - f.pos.x) / mpp, wrapD(wz - f.pos.z) / mpp];
    const [ox_, oz_] = rel(tk.center.x, tk.center.z); x.setLineDash([6 / scale, 6 / scale]); x.beginPath(); x.arc(ox_, oz_, tk.R / mpp, 0, 7); x.stroke(); x.setLineDash([]);
    const [rx, rz] = rel(AIRFIELD.x, AIRFIELD.z); x.strokeStyle = '#ffffff'; x.lineWidth = 4 / scale; x.beginPath(); x.moveTo(rx, rz - AIRFIELD.halfLen / mpp); x.lineTo(rx, rz + AIRFIELD.halfLen / mpp); x.stroke();
    const [tx, tz] = rel(tk.pos.x, tk.pos.z); x.fillStyle = '#7fd8ff'; x.beginPath(); x.arc(tx, tz, 5 / scale, 0, 7); x.fill();
    x.restore();
    x.strokeStyle = '#ffffff'; x.lineWidth = 3; x.beginPath(); x.moveTo(192, 218); x.lineTo(192, 246); x.moveTo(180, 228); x.lineTo(204, 228); x.moveTo(186, 242); x.lineTo(198, 242); x.stroke();
    x.fillStyle = '#62f07e'; x.font = 'bold 15px monospace'; x.textAlign = 'left'; x.textBaseline = 'middle'; x.fillText('MAP  24 KM', 12, 18);
    x.textAlign = 'right'; x.fillText('HDG UP', 372, 18);
  }
}
