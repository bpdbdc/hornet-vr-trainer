// Procedural, infinitely repeating terrain (period 32.768 km) shared by the physics (CPU) and the renderer (GPU).
// The heightmap is generated once; the GPU samples the very same data, so what you see is what you hit.
import * as THREE from 'three';

export const P = 32768;               // world period (m)
export const N = 1024;                // heightmap resolution
export const TEXEL = P / N;           // 32 m
export const HMIN = -100, HRANGE = 4300;
export const AIRFIELD = { elev: 28, x: 0, z: 0, halfLen: 1500, halfWid: 30, flatHalfX: 380, flatHalfZ: 2700 };

function hash2(ix, iy, seed) {
  let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
const sm = (t) => t * t * (3 - 2 * t);
const smoothstep = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

// periodic value noise, u,v in [0,1)
function vnoise(u, v, cells, seed) {
  const fx = u * cells, fy = v * cells;
  const ix = Math.floor(fx), iy = Math.floor(fy);
  const tx = sm(fx - ix), ty = sm(fy - iy);
  const x0 = ((ix % cells) + cells) % cells, y0 = ((iy % cells) + cells) % cells;
  const x1 = (x0 + 1) % cells, y1 = (y0 + 1) % cells;
  const a = hash2(x0, y0, seed), b = hash2(x1, y0, seed), c = hash2(x0, y1, seed), d = hash2(x1, y1, seed);
  return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
}
function fbm(u, v, cells, oct, seed) {
  let s = 0, amp = 0.5, norm = 0;
  for (let i = 0; i < oct; i++) { s += amp * vnoise(u, v, cells << i, seed + i * 17); norm += amp; amp *= 0.5; }
  return s / norm;
}

const PEAKS = [ // x, z, height, sigma
  [9500, -10500, 2300, 2300], [-11000, -6000, 1900, 2000], [3500, -15200, 1500, 1800], [13500, 2000, 1700, 2400],
];

const wrapD = (d) => ((((d + P / 2) % P) + P) % P) - P / 2;      // signed distance on the periodic world
export function rawHeight(wx, wz) {
  const u = (((wx % P) + P) % P) / P, v = (((wz % P) + P) % P) / P;
  const cont = fbm(u, v, 4, 5, 11);
  let h = (cont - 0.47) * 900;
  const land = smoothstep(0.50, 0.60, cont);
  const ridged = 1 - Math.abs(2 * fbm(u, v, 8, 5, 23) - 1);
  const mw = smoothstep(0.45, 0.72, fbm(u, v, 3, 3, 31));
  h += land * (140 * fbm(u, v, 16, 4, 41) + 1500 * Math.pow(ridged, 2.4) * mw);
  for (const [px, pz, ph, ps] of PEAKS) {
    const dx = wrapD(wx - px), dz = wrapD(wz - pz);
    h += ph * Math.exp(-(dx * dx + dz * dz) / (2 * ps * ps)) * (0.75 + 0.25 * vnoise(u, v, 64, 5));
  }
  // flat airfield area, blending into the surroundings
  const ex = Math.max(Math.abs(wrapD(wx - AIRFIELD.x)) - AIRFIELD.flatHalfX, 0), ez = Math.max(Math.abs(wrapD(wz - AIRFIELD.z)) - AIRFIELD.flatHalfZ, 0);
  const w = 1 - smoothstep(0, 2600, Math.hypot(ex, ez));
  return h + (AIRFIELD.elev - h) * w;
}

// ---- shared noise atlas (RGBA 512², tileable): R fine fbm, G patches fbm, B field cell id, A field border distance
export const ATLAS = 512;
export const NS = { mid: 3000, field: 4096, d1: 400, macro: 9000 };      // world sizes (m) of one atlas tile per use
export function makeAtlas() {
  const S = ATLAS, d = new Uint8Array(S * S * 4), C = 16;
  const pts = [];
  for (let j = 0; j < C; j++) for (let i = 0; i < C; i++) pts.push([(i + 0.15 + 0.7 * hash2(i, j, 91)) / C, (j + 0.15 + 0.7 * hash2(i, j, 92)) / C, hash2(i, j, 93)]);
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const u = x / S, v = y / S, k = (y * S + x) * 4;
    d[k] = Math.round(255 * fbm(u, v, 8, 6, 101));
    d[k + 1] = Math.round(255 * fbm(u, v, 4, 5, 202));
    const ci = Math.floor(u * C), cj = Math.floor(v * C); let d1 = 9, d2 = 9, id = 0;
    for (let oj = -1; oj <= 1; oj++) for (let oi = -1; oi <= 1; oi++) {
      const ii = ((ci + oi) % C + C) % C, jj = ((cj + oj) % C + C) % C, p_ = pts[jj * C + ii];
      const px = p_[0] + Math.floor((ci + oi) / C), py = p_[1] + Math.floor((cj + oj) / C);
      const dx = u - px, dy = v - py, dd = Math.hypot(dx, dy);
      if (dd < d1) { d2 = d1; d1 = dd; id = p_[2]; } else if (dd < d2) d2 = dd;
    }
    d[k + 2] = Math.round(255 * id);
    d[k + 3] = Math.round(255 * Math.min(1, (d2 - d1) * C * 1.2));
  }
  return d;
}
function sampleAtlas(a, wx, wz, size, ch) {       // bilinear, repeat — matches the GPU's base mip level
  const fx = (wx / size) * ATLAS - 0.5, fz = (wz / size) * ATLAS - 0.5;
  const x0 = Math.floor(fx), z0 = Math.floor(fz), tx = fx - x0, tz = fz - z0;
  const W = (i) => ((i % ATLAS) + ATLAS) % ATLAS, i0 = W(x0), i1 = W(x0 + 1), j0 = W(z0), j1 = W(z0 + 1);
  const g = (i, j) => a[(j * ATLAS + i) * 4 + ch] / 255;
  return (g(i0, j0) * (1 - tx) + g(i1, j0) * tx) * (1 - tz) + (g(i0, j1) * (1 - tx) + g(i1, j1) * tx) * tz;
}

export class Terrain {
  constructor() { this.h = new Float32Array(N * N); this.ready = false; this.atlas = null; }
  atlasAt(x, z, size, ch) { return sampleAtlas(this.atlas, x, z, size, ch); }
  normalY(x, z) {
    const e = TEXEL, gx = (this.heightAt(x + e, z) - this.heightAt(x - e, z)) / (2 * e), gz = (this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
    return 1 / Math.sqrt(1 + gx * gx + gz * gz);
  }
  // same masks as the terrain shader (forest / farmland), so trees and villages sit where the ground says so
  forestAt(x, z, h = this.heightAt(x, z), slope = 1 - this.normalY(x, z)) {
    const m = this.atlasAt(x, z, NS.mid, 1) + 0.12 * (this.atlasAt(x, z, NS.d1, 0) - 0.5);
    return smoothstep(0.50, 0.60, m) * smoothstep(6, 25, h) * (1 - smoothstep(900, 1300, h)) * (1 - smoothstep(0.35, 0.55, slope));
  }

  // generate in slices so the page stays responsive on the headset
  async generate(onProgress) {
    const rows = 32;
    for (let j0 = 0; j0 < N; j0 += rows) {
      for (let j = j0; j < Math.min(N, j0 + rows); j++) for (let i = 0; i < N; i++) this.h[j * N + i] = rawHeight(i * TEXEL, j * TEXEL);
      if (onProgress) onProgress(Math.min(1, (j0 + rows) / N));
      await new Promise(r => setTimeout(r, 0));
    }
    this.atlas = makeAtlas();
    this.ready = true;
  }
  makeAtlasTexture() {
    const t = new THREE.DataTexture(this.atlas, ATLAS, ATLAS, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true;
    return t;
  }

  // sea-clamped ground height (what you collide with)
  heightAt(x, z) {
    const fx = x / TEXEL, fz = z / TEXEL;
    const i0 = Math.floor(fx), j0 = Math.floor(fz), tx = fx - i0, tz = fz - j0;
    const a = ((i0 % N) + N) % N, b = (a + 1) % N, c = ((j0 % N) + N) % N, d = (c + 1) % N;
    const h = this.h, h00 = h[c * N + a], h10 = h[c * N + b], h01 = h[d * N + a], h11 = h[d * N + b];
    const r = h00 + (h10 - h00) * tx + (h01 - h00) * tz + (h00 - h10 - h01 + h11) * tx * tz;
    return r > 0 ? r : 0;
  }
  slopeAt(x, z) {
    const e = 30;
    const dx = (this.heightAt(x + e, z) - this.heightAt(x - e, z)) / (2 * e), dz = (this.heightAt(x, z + e) - this.heightAt(x, z - e)) / (2 * e);
    return Math.atan(Math.hypot(dx, dz));
  }

  // RGBA8 texture: 16-bit height in R (high) and G (low), nearest filtering, bilinear done in the shader
  makeTexture() {
    const data = new Uint8Array(N * N * 4);
    for (let k = 0; k < N * N; k++) {
      const v = Math.round(Math.min(1, Math.max(0, (this.h[k] - HMIN) / HRANGE)) * 65535);
      data[k * 4] = v >> 8; data[k * 4 + 1] = v & 255; data[k * 4 + 2] = 0; data[k * 4 + 3] = 255;
    }
    const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.minFilter = t.magFilter = THREE.NearestFilter; t.generateMipmaps = false; t.needsUpdate = true;
    return t;
  }
}

// ---------------------------------------------------------------------------------------------- renderer side
export const SKY_HORIZON = 0xbcd4ea, SKY_TOP = 0x3f78c0;
export const SUN_DIR = new THREE.Vector3(-0.45, 0.62, -0.42).normalize();
export const FOG_DEN = 1 / 30000;

const VERT = /* glsl */`
precision highp float; precision highp int;
uniform sampler2D uHeight;
uniform vec2 uCenterW;      // wrapped world coords of this level's grid centre
uniform vec2 uOff;          // grid centre - player (x,z), metres
uniform float uPlayerY;
uniform float uCell;        // metres between vertices of this level
uniform float uHalfQ;       // half number of quads
uniform float uIsOuter;
varying vec3 vLocal; varying vec2 vWorld; varying float vRaw; varying vec3 vN;
const float TEXEL = ${TEXEL.toFixed(1)}, NN = ${N.toFixed(1)}, HMIN = ${HMIN.toFixed(1)}, HRANGE = ${HRANGE.toFixed(1)};
float hAt(vec2 c){ c = mod(c, NN); vec4 t = texelFetch(uHeight, ivec2(c), 0); return ((t.r*255.0*256.0 + t.g*255.0)/65535.0)*HRANGE + HMIN; }
float height(vec2 w){ vec2 f = w/TEXEL; vec2 fl = floor(f); vec2 t = f - fl;
  float a=hAt(fl), b=hAt(fl+vec2(1.,0.)), c=hAt(fl+vec2(0.,1.)), d=hAt(fl+vec2(1.,1.));
  return a + (b-a)*t.x + (c-a)*t.y + (a-b-c+d)*t.x*t.y; }
void main(){
  vec2 g = position.xz / uCell;                       // integer grid index
  vec2 w = uCenterW + position.xz;
  float hh = height(w);
  if (uIsOuter < 0.5) {                               // stitch odd border vertices to the coarser neighbour level
    bool bx = abs(abs(g.x) - uHalfQ) < 0.5, bz = abs(abs(g.y) - uHalfQ) < 0.5;
    if (bx && mod(abs(g.y), 2.0) > 0.5) hh = 0.5*(height(w + vec2(0., uCell)) + height(w - vec2(0., uCell)));
    else if (bz && mod(abs(g.x), 2.0) > 0.5) hh = 0.5*(height(w + vec2(uCell, 0.)) + height(w - vec2(uCell, 0.)));
  }
  vRaw = hh; float h = max(hh, 0.0);
  float e = max(uCell, TEXEL);
  float hl = max(height(w - vec2(e,0.)),0.0), hr = max(height(w + vec2(e,0.)),0.0), hd = max(height(w - vec2(0.,e)),0.0), hu = max(height(w + vec2(0.,e)),0.0);
  vN = normalize(vec3(hl - hr, 2.0*e, hd - hu));
  vWorld = w;
  vLocal = vec3(position.x + uOff.x, h - uPlayerY, position.z + uOff.y);
  gl_Position = projectionMatrix * viewMatrix * vec4(vLocal, 1.0);
}`;

const FRAG = /* glsl */`
precision highp float; precision highp int;
uniform sampler2D uNoise;
uniform vec3 uSun; uniform vec3 uFog; uniform vec3 uSkyTop; uniform float uFogDen; uniform float uTime;
uniform vec2 uHoleC; uniform float uHoleH;
varying vec3 vLocal; varying vec2 vWorld; varying float vRaw; varying vec3 vN;
vec4 nz(vec2 w, float s) { return texture(uNoise, w / s); }
// bump mapping from screen-space derivatives of a height (metres)
vec3 bump(vec3 n, float h) {
  vec3 dpx = dFdx(vLocal), dpy = dFdy(vLocal);
  float dhx = dFdx(h), dhy = dFdy(h);
  vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
  float det = dot(dpx, r1);
  vec3 g = sign(det) * (dhx * r1 + dhy * r2);
  return normalize(abs(det) * n - g);
}
void main() {
  if (uHoleH > 0.0 && abs(vWorld.x - uHoleC.x) < uHoleH && abs(vWorld.y - uHoleC.y) < uHoleH) discard;
  float dist = length(vLocal);
  vec3 n = normalize(vN);
  float h = max(vRaw, 0.0), slope = 1.0 - n.y;
  float near = 1.0 - smoothstep(2500.0, 9000.0, dist), vnear = 1.0 - smoothstep(250.0, 1400.0, dist);
  float d1 = nz(vWorld, ${NS.d1.toFixed(1)}).r, d2 = nz(vWorld, 61.0).r, d3 = nz(vWorld, 9.3).r;
  vec4 nMacro = nz(vWorld, ${NS.macro.toFixed(1)}), nMid = nz(vWorld, ${NS.mid.toFixed(1)}), nField = texture(uNoise, vec2(vWorld.x / 1500.0, vWorld.y / 2500.0) + 0.03 * vec2(d1, d1));
  vec3 Vd = normalize(-vLocal);
  vec3 col; vec3 lit;
  if (vRaw <= 0.25) {
    // ---------------- sea
    float fade = 1.0 - smoothstep(1500.0, 12000.0, dist);
    float wh = texture(uNoise, vWorld / 41.0 + vec2(uTime * 0.012, uTime * 0.007)).r + 0.6 * texture(uNoise, vWorld / 14.0 - vec2(uTime * 0.021, -uTime * 0.013)).r;
    vec3 wn = bump(vec3(0.0, 1.0, 0.0), wh * 0.9 * fade);
    float fres = 0.02 + 0.98 * pow(1.0 - max(dot(wn, Vd), 0.0), 5.0);
    vec3 R = reflect(-Vd, wn);
    vec3 skyR = mix(uFog, uSkyTop, clamp(R.y * 1.8, 0.0, 1.0));
    float sd = max(dot(R, uSun), 0.0);
    float spec = pow(sd, 500.0) * 5.0 + pow(sd, 50.0) * 0.18;
    float depth = clamp(-vRaw / 45.0, 0.0, 1.0);
    vec3 body = mix(vec3(0.12, 0.46, 0.47), vec3(0.025, 0.13, 0.25), depth) * (0.75 + 0.25 * nMid.r);
    lit = mix(body * (0.55 + 0.45 * max(dot(wn, uSun), 0.0)), skyR, fres) + vec3(1.0, 0.95, 0.85) * spec;
    float foam = (1.0 - smoothstep(0.0, 3.5, -vRaw)) * smoothstep(0.42, 0.72, texture(uNoise, vWorld / 23.0 + vec2(uTime * 0.02)).r);
    lit = mix(lit, vec3(0.92, 0.95, 0.96), foam * 0.5);
  } else {
    // ---------------- land
    float forest = smoothstep(0.50, 0.60, nMid.g + 0.12 * (d1 - 0.5)) * smoothstep(6.0, 25.0, h) * (1.0 - smoothstep(900.0, 1300.0, h)) * (1.0 - smoothstep(0.35, 0.55, slope));
    float farm = (1.0 - forest) * smoothstep(4.0, 12.0, h) * (1.0 - smoothstep(260.0, 450.0, h)) * (1.0 - smoothstep(0.05, 0.13, slope)) * smoothstep(0.30, 0.50, nMacro.g);
    vec3 sand = vec3(0.80, 0.74, 0.57) * (0.9 + 0.2 * d2);
    vec3 grass = mix(vec3(0.33, 0.47, 0.18), vec3(0.52, 0.53, 0.28), smoothstep(0.35, 0.7, nMid.r)) * (0.82 + 0.3 * d2);
    col = mix(sand, grass, smoothstep(1.5, 6.0, h + 3.0 * (d2 - 0.5)));
    // farmland: rectangular plots (orientation changes by region), hedges, furrows
    float rang = floor(nMacro.r * 5.0) * 0.55;
    vec2 fw = mat2(cos(rang), -sin(rang), sin(rang), cos(rang)) * vWorld + vec2(30.0 * d1, 0.0);
    vec2 csz = vec2(150.0, 90.0);
    fw.x += mod(floor(fw.y / csz.y), 2.0) * 61.0 + mod(floor(fw.y / csz.y), 3.0) * 23.0;
    vec2 ci = floor(fw / csz), fr = fract(fw / csz);
    float c = fract(sin(dot(ci, vec2(12.9898, 78.233))) * 43758.5453);
    float c2 = fract(c * 7.31 + 0.13);
    if (c2 < 0.3) { ci.x = floor(fw.x / (csz.x * 0.5)); fr.x = fract(fw.x / (csz.x * 0.5)); c = fract(sin(dot(ci, vec2(39.3468, 11.135))) * 43758.5453); }   // split plots
    vec3 fc;
    if (c < 0.17) fc = vec3(0.74, 0.65, 0.37); else if (c < 0.34) fc = vec3(0.37, 0.50, 0.20);
    else if (c < 0.50) fc = vec3(0.47, 0.39, 0.28); else if (c < 0.67) fc = vec3(0.52, 0.60, 0.29);
    else if (c < 0.84) fc = vec3(0.30, 0.43, 0.18); else fc = vec3(0.62, 0.59, 0.43);
    float furrow = sin(fw.x * (c2 < 0.5 ? 1.4 : 0.0) + fw.y * (c2 < 0.5 ? 0.0 : 1.4));
    fc *= (0.9 + 0.18 * d1) * (1.0 + 0.06 * furrow * vnear);
    fc = mix(fc, grass, 0.3 + 0.5 * smoothstep(5000.0, 15000.0, dist));       // muted tones, average out far away (no moire)
    vec2 edge = min(fr, 1.0 - fr) * csz; float bd = min(edge.x, edge.y), pw = fwidth(bd);
    float hedge = (1.0 - smoothstep(1.5, 4.5 + pw, bd)) * (1.0 - smoothstep(2500.0, 7000.0, dist));
    fc = mix(fc, vec3(0.17, 0.27, 0.11), hedge * 0.8);
    col = mix(col, fc, farm);
    // forest: dark canopy with crown speckle
    vec3 fo = mix(vec3(0.12, 0.23, 0.09), vec3(0.21, 0.34, 0.13), d2) * (0.75 + 0.5 * d3 * vnear + 0.25 * (1.0 - vnear));
    fo = mix(fo, vec3(0.13, 0.20, 0.12), smoothstep(500.0, 900.0, h));          // conifers higher up
    col = mix(col, fo, forest);
    // alpine meadow, rock with strata, snow
    vec3 alp = vec3(0.45, 0.47, 0.30) * (0.85 + 0.3 * d2);
    col = mix(col, alp, smoothstep(950.0, 1250.0, h + 150.0 * (d1 - 0.5)) * (1.0 - forest));
    float rockAmt = clamp(smoothstep(0.22, 0.40, slope + 0.1 * (d1 - 0.5)) + smoothstep(1350.0, 1700.0, h + 200.0 * (d1 - 0.5)), 0.0, 1.0);
    vec3 rock = mix(vec3(0.42, 0.40, 0.37), vec3(0.55, 0.50, 0.44), d1) * (0.82 + 0.3 * sin(h * 0.085 + d1 * 7.0) * 0.5 + 0.25 * d2);
    col = mix(col, rock, rockAmt);
    float snow = smoothstep(1780.0, 1980.0, h + 260.0 * (d1 - 0.5)) * (1.0 - smoothstep(0.42, 0.62, slope));
    col = mix(col, vec3(0.93, 0.95, 0.98) * (0.94 + 0.06 * d2), snow);
    // lighting: bumped normal, sun + sky / ground ambient
    float bh = (d2 * 4.0 + d3 * 0.8 * vnear) * near * (1.0 - farm * 0.7) + rockAmt * d1 * 6.0 * near;
    n = bump(n, bh);
    float diff = max(dot(n, uSun), 0.0);
    vec3 amb = mix(vec3(0.30, 0.28, 0.23), vec3(0.52, 0.63, 0.80), 0.5 + 0.5 * n.y);
    float ao = 1.0 - 0.35 * forest * (1.0 - d3) * vnear;
    lit = col * (amb * 0.55 * ao + vec3(1.0, 0.95, 0.86) * diff * 0.95);
  }
  // aerial perspective: denser low, sun-tinted towards the sun
  float sunAmt = max(dot(-Vd, uSun), 0.0);
  vec3 fogC = mix(uFog, vec3(1.0, 0.93, 0.80), pow(sunAmt, 6.0) * 0.45);
  float fd = dist * uFogDen;
  float f = 1.0 - exp(-(fd * fd + fd * 0.25));
  gl_FragColor = vec4(mix(lit, fogC, clamp(f, 0.0, 1.0)), 1.0);
}`;

export function buildTerrainMesh(terrain, scene, quads = 96) {
  const tex = terrain.makeTexture(), noise = terrain.makeAtlasTexture();
  const QUADS = quads, HALFQ = QUADS / 2, LEVELS = 6;
  const group = new THREE.Group(); group.frustumCulled = false; group.name = 'terrain'; scene.add(group);
  const levels = [];
  for (let k = 0; k < LEVELS; k++) {
    const cell = TEXEL * Math.pow(2, k);
    const geo = new THREE.PlaneGeometry(QUADS * cell, QUADS * cell, QUADS, QUADS); geo.rotateX(-Math.PI / 2);
    const mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, side: THREE.FrontSide, polygonOffset: k > 0, polygonOffsetFactor: k * 2, polygonOffsetUnits: k * 8,
      uniforms: {
        uHeight: { value: tex }, uCenterW: { value: new THREE.Vector2() }, uOff: { value: new THREE.Vector2() }, uPlayerY: { value: 0 },
        uCell: { value: cell }, uHalfQ: { value: HALFQ }, uIsOuter: { value: k === LEVELS - 1 ? 1 : 0 },
        uSun: { value: SUN_DIR }, uFog: { value: new THREE.Color().setHex(SKY_HORIZON, THREE.LinearSRGBColorSpace) }, uSkyTop: { value: new THREE.Color().setHex(SKY_TOP, THREE.LinearSRGBColorSpace) }, uFogDen: { value: FOG_DEN }, uTime: { value: 0 }, uNoise: { value: noise },
        uHoleC: { value: new THREE.Vector2() }, uHoleH: { value: 0 }, uPlayerW: { value: new THREE.Vector2() },
      },
    });
    const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.renderOrder = 0;
    group.add(mesh); levels.push({ mesh, cell, mat, cx: 0, cz: 0 });
  }
  const wrapP = (v) => ((v % P) + P) % P;
  function update(px, py, pz, time) {
    for (let k = 0; k < LEVELS; k++) {
      const L = levels[k], snap = L.cell * 2;
      L.cx = Math.round(px / snap) * snap; L.cz = Math.round(pz / snap) * snap;
      const u = L.mat.uniforms;
      u.uCenterW.value.set(wrapP(L.cx), wrapP(L.cz));
      u.uOff.value.set(L.cx - px, L.cz - pz);
      u.uPlayerY.value = py; u.uTime.value = time;
      if (k > 0) { const I = levels[k - 1]; u.uHoleC.value.set(wrapP(L.cx) + (I.cx - L.cx), wrapP(L.cz) + (I.cz - L.cz)); u.uHoleH.value = HALFQ * I.cell - Math.max(4, I.cell * 0.3); }   // overlap (scaled with the cell size): no cracks between rings
    }
  }
  return { group, update, levels, setFog(color, den) { for (const L of levels) { L.mat.uniforms.uFog.value.setHex(color, THREE.LinearSRGBColorSpace); L.mat.uniforms.uFogDen.value = den; } } };
}
