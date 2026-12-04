// 3D scenery near the aircraft: trees where the terrain shader paints forest, villages on the farmland.
// Trees are generated per 256 m tile (a few tiles per frame, cached) and drawn with two instanced meshes.
import * as THREE from 'three';
import { P, AIRFIELD } from './fly_terrain.js';

const TILE = 256, RADIUS = 1150, SPACING = 17, MAX_TREES = 6000, MAX_HOUSES = 2600;
const wrapD = (d) => ((((d + P / 2) % P) + P) % P) - P / 2;
const wrapP = (v) => ((v % P) + P) % P;
function h2(ix, iy, s) { let h = Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(s, 1442695041); h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return (h >>> 0) / 4294967296; }
const nearAirfield = (x, z) => Math.abs(wrapD(x - AIRFIELD.x)) < AIRFIELD.flatHalfX + 250 && Math.abs(wrapD(z - AIRFIELD.z)) < AIRFIELD.flatHalfZ + 250;

// low-poly on purpose (thousands of instances on a mobile GPU): 10 and 8 triangles
function coniferGeo() {
  const parts = [new THREE.ConeGeometry(0.5, 0.66, 5, 1, true), new THREE.ConeGeometry(0.34, 0.52, 5, 1, true)];
  parts[0].translate(0, 0.40, 0); parts[1].translate(0, 0.76, 0);
  return mergeColored([[parts[0], 0x2f4a26], [parts[1], 0x365528]]);
}
function broadleafGeo() {
  const crown = new THREE.OctahedronGeometry(0.5, 0); crown.scale(1, 0.8, 1); crown.translate(0, 0.62, 0);
  return mergeColored([[crown, 0x3f5f2a]]);
}
function houseGeo() {
  const walls = new THREE.BoxGeometry(1, 0.62, 0.7); walls.translate(0, 0.31, 0);
  const roof = new THREE.CylinderGeometry(0.5, 0.5, 1.06, 3, 1); roof.rotateZ(Math.PI / 2); roof.rotateX(Math.PI / 6); roof.scale(1, 0.62, 0.84); roof.translate(0, 0.86, 0);
  return mergeColored([[walls, 0xe8e0d0], [roof, 0xa0442e]]);
}
function mergeColored(list) {
  const pos = [], nrm = [], col = [], idx = []; let off = 0;
  for (const [g0, hex] of list) {
    const g = g0.index ? g0.toNonIndexed() : g0; g.computeVertexNormals();
    const c = new THREE.Color(hex), p = g.attributes.position, n = g.attributes.normal;
    for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); nrm.push(n.getX(i), n.getY(i), n.getZ(i)); col.push(c.r, c.g, c.b); idx.push(off + i); }
    off += p.count;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  return g;
}

export class Decor {
  constructor(scene, terrain) {
    this.terrain = terrain; this.tiles = new Map(); this.queue = []; this.anchor = new THREE.Vector3(1e9, 0, 1e9); this.dirty = true;
    const mat = new THREE.MeshLambertMaterial({ vertexColors: true });
    this.group = new THREE.Group(); this.group.name = 'decor'; scene.add(this.group);
    this.con = new THREE.InstancedMesh(coniferGeo(), mat, MAX_TREES); this.brd = new THREE.InstancedMesh(broadleafGeo(), mat, MAX_TREES);
    this.houses = new THREE.InstancedMesh(houseGeo(), mat, MAX_HOUSES);
    for (const m of [this.con, this.brd, this.houses]) { m.count = 0; m.frustumCulled = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.group.add(m); }
    this.con.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TREES * 3), 3);
    this.brd.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_TREES * 3), 3);
    this.houses.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(MAX_HOUSES * 3), 3);
    this.villages = this.findVillages(); this.houseAnchor = new THREE.Vector3(1e9, 0, 1e9);
    this.m4 = new THREE.Matrix4(); this.q = new THREE.Quaternion(); this.s = new THREE.Vector3(); this.p = new THREE.Vector3(); this.c = new THREE.Color();
  }

  // villages: flat lowland farmland, away from the forest and the airfield
  findVillages() {
    const t = this.terrain, out = [];
    for (let j = 0; j < 32; j++) for (let i = 0; i < 32; i++) {
      const x = (i + 0.2 + 0.6 * h2(i, j, 7)) * 1024, z = (j + 0.2 + 0.6 * h2(i, j, 8)) * 1024;
      if (h2(i, j, 9) > 0.55 || nearAirfield(x, z)) continue;
      const h = t.heightAt(x, z), sl = 1 - t.normalY(x, z);
      if (h < 9 || h > 300 || sl > 0.08 || t.forestAt(x, z, h, sl) > 0.2) continue;
      const n = 10 + Math.floor(h2(i, j, 10) * 40), r = 90 + n * 4, houses = [];
      for (let k = 0; k < n * 2 && houses.length < n; k++) {
        const a = h2(k, i * 32 + j, 11) * Math.PI * 2, d = Math.sqrt(h2(k, i * 32 + j, 12)) * r;
        const hx = x + Math.cos(a) * d, hz = z + Math.sin(a) * d, hh = t.heightAt(hx, hz);
        if (hh < 2 || 1 - t.normalY(hx, hz) > 0.15) continue;
        houses.push([hx, hh, hz, h2(k, j, 13) * Math.PI, 8 + h2(k, i, 14) * 9, h2(k, i, 15)]);
      }
      out.push({ x, z, houses });
    }
    return out;
  }

  buildTile(tx, tz) {
    const t = this.terrain, list = [], n = TILE / SPACING;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const gx = tx * n + i, gz = tz * n + j;
      const x = (gx + h2(gx, gz, 1)) * SPACING, z = (gz + h2(gx, gz, 2)) * SPACING;
      if (nearAirfield(x, z)) continue;
      const h = t.heightAt(x, z); if (h < 5) continue;
      const sl = 1 - t.normalY(x, z), f = t.forestAt(x, z, h, sl);
      const lone = h < 400 && sl < 0.15 && h2(gx, gz, 6) < 0.012;          // scattered trees in the fields
      if (h2(gx, gz, 3) > f * 0.95 && !lone) continue;
      const conifer = h > 520 || h2(gx, gz, 4) < 0.25;
      list.push(x, h, z, 8 + h2(gx, gz, 5) * 12, h2(gx, gz, 7) * 6.28, conifer ? 1 : 0, h2(gx, gz, 8));
    }
    return new Float32Array(list);
  }

  update(px, py, pz, agl) {
    const show = agl < 2500; this.group.visible = show;
    if (!show) return;
    const ctx = Math.floor(wrapP(px) / TILE), ctz = Math.floor(wrapP(pz) / TILE), R = Math.ceil(RADIUS / TILE), NT = P / TILE;
    const key = ctx + ',' + ctz;
    if (key !== this.lastKey) {          // which tiles are wanted now
      this.lastKey = key; this.want = [];
      for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) {
        if (Math.hypot(dx, dz) * TILE > RADIUS + TILE) continue;
        const tx = ((ctx + dx) % NT + NT) % NT, tz = ((ctz + dz) % NT + NT) % NT, k = tx + ',' + tz;
        this.want.push({ k, tx, tz, d: Math.hypot(dx, dz) });
      }
      this.want.sort((a, b) => a.d - b.d); this.dirty = true;
      if (this.tiles.size > 600) for (const k of [...this.tiles.keys()]) if (!this.want.find(w => w.k === k)) this.tiles.delete(k);
    }
    let built = 0, pending = 0;
    for (const w of this.want) if (!this.tiles.has(w.k)) { if (built < 2) { this.tiles.set(w.k, this.buildTile(w.tx, w.tz)); built++; this.dirty = true; } else pending++; }
    this.frame = (this.frame || 0) + 1;
    // re-anchor (float precision + wrap) and refill the instance buffers when the tile set changed
    if (this.dirty && (pending === 0 || this.frame % 12 === 0)) {
      this.dirty = false; this.anchor.set(px, 0, pz);
      let nc = 0, nb = 0;
      const MC = this.con.instanceMatrix.array, MB = this.brd.instanceMatrix.array, CC = this.con.instanceColor.array, CB = this.brd.instanceColor.array;
      for (const w of this.want) {
        const d = this.tiles.get(w.k); if (!d) continue;
        for (let i = 0; i < d.length; i += 7) {
          const conifer = d[i + 5] > 0.5, k = conifer ? nc : nb;
          if (k >= MAX_TREES) continue;
          const M = conifer ? MC : MB, C = conifer ? CC : CB, o = k * 16;
          const hgt = d[i + 3] * (conifer ? 1.15 : 0.85), sxz = hgt * (conifer ? 0.45 : 0.75), a = d[i + 4], cs = Math.cos(a), sn = Math.sin(a);
          M[o] = cs * sxz; M[o + 1] = 0; M[o + 2] = -sn * sxz; M[o + 3] = 0;
          M[o + 4] = 0; M[o + 5] = hgt; M[o + 6] = 0; M[o + 7] = 0;
          M[o + 8] = sn * sxz; M[o + 9] = 0; M[o + 10] = cs * sxz; M[o + 11] = 0;
          M[o + 12] = wrapD(d[i] - px); M[o + 13] = d[i + 1] - 0.5; M[o + 14] = wrapD(d[i + 2] - pz); M[o + 15] = 1;
          const v = d[i + 6]; C[k * 3] = 0.78 + 0.4 * v; C[k * 3 + 1] = 0.85 + 0.3 * v; C[k * 3 + 2] = 0.75 + 0.3 * (1 - v);
          if (conifer) nc++; else nb++;
        }
      }
      this.con.count = nc; this.brd.count = nb;
      for (const m of [this.con, this.brd]) { m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; }
    }
    // houses: nearest copy of every village within 9 km
    if (Math.hypot(px - this.houseAnchor.x, pz - this.houseAnchor.z) > 1500) {
      this.houseAnchor.set(px, 0, pz); let nh = 0; const { m4, q, s, p, c } = this, up = new THREE.Vector3(0, 1, 0);
      for (const v of this.villages) {
        if (Math.hypot(wrapD(v.x - px), wrapD(v.z - pz)) > 9000) continue;
        for (const hs of v.houses) {
          if (nh >= MAX_HOUSES) break;
          p.set(wrapD(hs[0] - px) + px, hs[1] - 0.3, wrapD(hs[2] - pz) + pz); q.setFromAxisAngle(up, hs[3]); s.set(hs[4], hs[4] * (0.9 + 0.4 * hs[5]), hs[4] * 0.9);
          m4.compose(p, q, s); this.houses.setMatrixAt(nh, m4);
          const r = hs[5]; c.setRGB(0.85 + 0.15 * r, 0.82 + 0.15 * (1 - r), 0.78 + 0.2 * r); this.houses.setColorAt(nh, c); nh++;
        }
      }
      this.houses.count = nh; this.houses.instanceMatrix.needsUpdate = true; this.houses.instanceColor.needsUpdate = true;
    }
    // trees are stored relative to their anchor, houses in world coordinates
    this.con.position.set(this.anchor.x - px, -py, this.anchor.z - pz); this.brd.position.copy(this.con.position);
    this.houses.position.set(-px, -py, -pz);
  }
}
