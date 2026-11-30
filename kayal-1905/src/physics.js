// Tiny 2.5D collision world: tree trunks are circles, buildings are oriented
// boxes, jetties and bridges are walkable platforms above the terrain.
import { getHeight } from './heightfield.js';

const CELLSZ = 16;
const hash = new Map();
const key = (cx, cz) => cx * 73856093 ^ cz * 19349663;
export const boxes = [];
export const platforms = [];

function insert(obj, x, z, r) {
  const x0 = Math.floor((x - r) / CELLSZ), x1 = Math.floor((x + r) / CELLSZ);
  const z0 = Math.floor((z - r) / CELLSZ), z1 = Math.floor((z + r) / CELLSZ);
  for (let cx = x0; cx <= x1; cx++) for (let cz = z0; cz <= z1; cz++) {
    const k = key(cx, cz);
    let arr = hash.get(k);
    if (!arr) hash.set(k, (arr = []));
    arr.push(obj);
  }
}

export function addCircle(x, z, r) {
  insert({ t: 0, x, z, r }, x, z, r);
}

// Oriented box. rot = rotation about Y (same convention as three.js)
export function addBox(x, z, hw, hd, rot = 0, top = 50, bot = -1e9) {
  const b = { t: 1, x, z, hw, hd, c: Math.cos(rot), s: Math.sin(rot), top, bot };
  boxes.push(b);
  insert(b, x, z, Math.hypot(hw, hd));
  return b;
}

export function addPlatform(x, z, hw, hd, rot, y) {
  platforms.push({ x, z, hw, hd, c: Math.cos(rot), s: Math.sin(rot), y });
}
// a sloping platform (a staircase): y0 at its local -z end rising to y1 at +z
export function addRamp(x, z, hw, hd, rot, y0, y1) {
  platforms.push({ x, z, hw, hd, c: Math.cos(rot), s: Math.sin(rot), y: y0, y1 });
}

// world -> box local (inverse of rotation about Y by rot)
function toLocal(b, x, z) {
  const dx = x - b.x, dz = z - b.z;
  return [dx * b.c - dz * b.s, dx * b.s + dz * b.c];
}

export function groundAt(x, z, curY = 1e9) {
  let h = getHeight(x, z);
  for (let i = 0; i < platforms.length; i++) {
    const p = platforms[i];
    if (Math.abs(x - p.x) > 60 || Math.abs(z - p.z) > 60) continue;
    const [lx, lz] = toLocal(p, x, z);
    if (Math.abs(lx) > p.hw || Math.abs(lz) > p.hd) continue;
    const py = p.y1 == null ? p.y : p.y + (p.y1 - p.y) * (lz + p.hd) / (2 * p.hd);
    if (py > h && curY > py - (p.y1 == null ? 1.2 : 0.6)) h = py;
  }
  return h;
}

export function onPlatform(x, z) {
  for (let i = 0; i < platforms.length; i++) {
    const p = platforms[i];
    const [lx, lz] = toLocal(p, x, z);
    if (Math.abs(lx) <= p.hw && Math.abs(lz) <= p.hd) return p;
  }
  return null;
}

// Push a circle (pos.x,pos.z,r) out of every obstacle
export function resolve(pos, r, y = 0) {
  const cx = Math.floor(pos.x / CELLSZ), cz = Math.floor(pos.z / CELLSZ);
  for (let ix = cx - 1; ix <= cx + 1; ix++) for (let iz = cz - 1; iz <= cz + 1; iz++) {
    const arr = hash.get(key(ix, iz));
    if (!arr) continue;
    for (let i = 0; i < arr.length; i++) {
      const o = arr[i];
      if (o.t === 0) {
        const dx = pos.x - o.x, dz = pos.z - o.z;
        const d2 = dx * dx + dz * dz, rr = r + o.r;
        if (d2 < rr * rr && d2 > 1e-8) {
          const d = Math.sqrt(d2), push = (rr - d) / d;
          pos.x += dx * push; pos.z += dz * push;
        }
      } else {
        if (y > o.top || y < o.bot || o.off) continue;
        const [lx, lz] = toLocal(o, pos.x, pos.z);
        const ex = o.hw + r, ez = o.hd + r;
        if (Math.abs(lx) < ex && Math.abs(lz) < ez) {
          const px = ex - Math.abs(lx), pz = ez - Math.abs(lz);
          let nlx = lx, nlz = lz;
          if (px < pz) nlx = Math.sign(lx || 1) * ex; else nlz = Math.sign(lz || 1) * ez;
          // local -> world
          pos.x = o.x + nlx * o.c + nlz * o.s;
          pos.z = o.z - nlx * o.s + nlz * o.c;
        }
      }
    }
  }
}

// the boxes near a point come from the same grid as resolve(); a pad over a cell's width falls back to a full scan
export function pointInBox(x, z, pad = 0) {
  if (pad > CELLSZ / 2) {
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      if (Math.abs(x - b.x) > 40 || Math.abs(z - b.z) > 40) continue;
      const [lx, lz] = toLocal(b, x, z);
      if (Math.abs(lx) < b.hw + pad && Math.abs(lz) < b.hd + pad) return b;
    }
    return null;
  }
  const cx = Math.floor(x / CELLSZ), cz = Math.floor(z / CELLSZ);
  for (let ix = cx - 1; ix <= cx + 1; ix++) for (let iz = cz - 1; iz <= cz + 1; iz++) {
    const arr = hash.get(key(ix, iz));
    if (!arr) continue;
    for (let i = 0; i < arr.length; i++) {
      const b = arr[i];
      if (b.t !== 1) continue;
      const [lx, lz] = toLocal(b, x, z);
      if (Math.abs(lx) < b.hw + pad && Math.abs(lz) < b.hd + pad) return b;
    }
  }
  return null;
}

// Line of sight between two points against buildings (2D)
export function segmentBlocked(ax, az, bx, bz) {
  const len = Math.hypot(bx - ax, bz - az);
  const steps = Math.max(2, Math.ceil(len / 0.8));
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (pointInBox(ax + (bx - ax) * t, az + (bz - az) * t)) return true;
  }
  return false;
}

// Roofed interiors: the camera pulls in close and stays under the ceiling.
export const interiors = [];
export function addInterior(x, z, hw, hd, rot, ceil, floor = -1e9) {
  interiors.push({ x, z, hw, hd, c: Math.cos(rot), s: Math.sin(rot), ceil, floor });
}
// y: the height asked about, so an upstairs room and the shop below it are told apart
export function interiorAt(x, z, y = null) {
  for (let i = 0; i < interiors.length; i++) {
    const b = interiors[i];
    if (Math.abs(x - b.x) > 40 || Math.abs(z - b.z) > 40) continue;
    if (y != null && (y < b.floor - 0.6 || y > b.ceil)) continue;
    const [lx, lz] = toLocal(b, x, z);
    if (Math.abs(lx) < b.hw && Math.abs(lz) < b.hd) return b;
  }
  return null;
}

// ---------------------------------------------------------------- vehicles as bodies
// A vehicle is a capsule: a segment along its length, swept by its half-width. Against the static world it is
// tested as a row of circles from nose to tail; against other vehicles and people, segment to segment.
// Moving things register a getter here (rides, traffic) so everything can collide with everything.
export const movers = [];          // functions returning arrays of { pos, yaw, len, r, ref }
let bodyCache = [];
// gathered once a frame (positions are live references, so a frame-old list is only stale in who is in it)
export function refreshBodies() { const out = []; for (const f of movers) for (const b of f()) out.push(b); bodyCache = out; }
export function vehicleBodies() { return bodyCache; }

const _p = { x: 0, z: 0 };
// push a capsule out of buildings, walls, trees and props; returns the push applied
export function resolveCapsule(pos, yaw, len, r, y = 0) {
  const fx = Math.sin(yaw), fz = Math.cos(yaw), half = Math.max(0, len / 2 - r);
  const n = Math.max(1, Math.ceil((2 * half) / (r * 0.9)) + 1);
  let tx = 0, tz = 0;
  for (let it = 0; it < 3; it++) {
    let bx = 0, bz = 0, best = 0;
    for (let i = 0; i < n; i++) {
      const o = n === 1 ? 0 : -half + (2 * half * i) / (n - 1);
      const cx = pos.x + fx * o, cz = pos.z + fz * o;
      _p.x = cx; _p.z = cz; resolve(_p, r, y);
      const px = _p.x - cx, pz = _p.z - cz, m = px * px + pz * pz;
      if (m > best) { best = m; bx = px; bz = pz; }
    }
    if (best < 1e-8) break;
    pos.x += bx; pos.z += bz; tx += bx; tz += bz;
  }
  return { x: tx, z: tz };
}

// closest points of two 2D segments (a0-a1, b0-b1): returns [dist, ax, az, bx, bz]
function segSeg(a0x, a0z, a1x, a1z, b0x, b0z, b1x, b1z) {
  const ux = a1x - a0x, uz = a1z - a0z, vx = b1x - b0x, vz = b1z - b0z, wx = a0x - b0x, wz = a0z - b0z;
  const a = ux * ux + uz * uz, b = ux * vx + uz * vz, c = vx * vx + vz * vz, d = ux * wx + uz * wz, e = vx * wx + vz * wz;
  const D = a * c - b * b;
  let s = D > 1e-9 ? Math.min(1, Math.max(0, (b * e - c * d) / D)) : 0;
  let t = c > 1e-9 ? (b * s + e) / c : 0;
  if (t < 0) { t = 0; s = a > 1e-9 ? Math.min(1, Math.max(0, -d / a)) : 0; } else if (t > 1) { t = 1; s = a > 1e-9 ? Math.min(1, Math.max(0, (b - d) / a)) : 0; }
  const ax = a0x + ux * s, az = a0z + uz * s, bx = b0x + vx * t, bz = b0z + vz * t;
  return [Math.hypot(ax - bx, az - bz), ax, az, bx, bz];
}
const ends = (b) => { const h = Math.max(0, b.len / 2 - b.r), fx = Math.sin(b.yaw) * h, fz = Math.cos(b.yaw) * h; return [b.pos.x - fx, b.pos.z - fz, b.pos.x + fx, b.pos.z + fz]; };
// overlap of capsule `me` with every other vehicle: returns the push that separates it (and the body hit)
export function capsuleVsVehicles(me, skip) {
  const [a0x, a0z, a1x, a1z] = ends(me);
  let px = 0, pz = 0, hit = null;
  for (const o of vehicleBodies()) {
    if (o.ref === skip || o.ref === me.ref) continue;
    if (Math.abs(o.pos.x - me.pos.x) > (o.len + me.len) / 2 + 2 || Math.abs(o.pos.z - me.pos.z) > (o.len + me.len) / 2 + 2) continue;
    const [b0x, b0z, b1x, b1z] = ends(o);
    const [d, ax, az, bx, bz] = segSeg(a0x, a0z, a1x, a1z, b0x, b0z, b1x, b1z), rr = me.r + o.r;
    if (d < rr) {
      let nx = ax - bx, nz = az - bz; const l = Math.hypot(nx, nz);
      if (l < 1e-6) { nx = me.pos.x - o.pos.x; nz = me.pos.z - o.pos.z; } 
      const ll = Math.hypot(nx, nz) || 1, k = (rr - d) / ll;
      px += nx * k; pz += nz * k; hit = o;
    }
  }
  return { x: px, z: pz, hit };
}
// a person (circle) pushed out of every vehicle
export function resolveVehicles(pos, r, skip) {
  for (const o of vehicleBodies()) {
    if (o.ref === skip) continue;
    if (Math.abs(o.pos.x - pos.x) > o.len / 2 + r + 1 || Math.abs(o.pos.z - pos.z) > o.len / 2 + r + 1) continue;
    const [b0x, b0z, b1x, b1z] = ends(o);
    const [d, ax, az, bx, bz] = segSeg(pos.x, pos.z, pos.x, pos.z, b0x, b0z, b1x, b1z), rr = r + o.r;
    if (d < rr) { let nx = ax - bx, nz = az - bz; const l = Math.hypot(nx, nz) || 1; if (l < 1e-6) { nx = 1; nz = 0; } pos.x = bx + nx / l * rr; pos.z = bz + nz / l * rr; }
  }
}
