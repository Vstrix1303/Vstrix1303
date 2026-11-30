// The machines of 1957 Kerala, built in code: the roadster bicycle, the jeep, the state transport bus
// with its long bonnet, the lorry, a rounded saloon car and the passenger launch. All original
// designs in the spirit of the period, not any particular maker's.
// Bicycles and jeeps can be ridden: Ride has the same shape as the horse (drive/step/update), so the
// player's riding, camera and dismounting all work with it.
import * as THREE from 'three';
import { G } from './state.js';
import { getHeight } from './heightfield.js';
import { groundAt, resolveCapsule, capsuleVsVehicles } from './physics.js';
import { damp, clamp, angleDiff } from './util.js';
import { makeVallam } from './characters.js';
import * as VM from './vehmat.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const matCache = new Map();
const M = (color, rough = 0.55, metal = 0.15) => {
  const k = color + '|' + rough + '|' + metal;
  if (!matCache.has(k)) matCache.set(k, new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal }));
  return matCache.get(k);
};
const TYRE = () => M(0x161412, 0.9, 0), CHROME = () => M(0xd8d8d0, 0.25, 0.85), GLASS = () => M(0x1a2226, 0.15, 0.4), SEAT = () => M(0x2a1e16, 0.8, 0);
const mesh = (g, geo, mat, x = 0, y = 0, z = 0) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true; g.add(m); return m; };
const box = (g, w, h, d, mat, x, y, z) => mesh(g, new THREE.BoxGeometry(w, h, d), mat, x, y, z);
// a tube between two points
const tube = (g, a, b, r, mat) => {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), len = A.distanceTo(B);
  const m = mesh(g, new THREE.CylinderGeometry(r, r, len, 6), mat);
  m.position.copy(A).add(B).multiplyScalar(0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());
  return m;
};
// a body extruded from its side profile: pts are [z, y] going round the outline
function sideBody(pts, width, mat, bevel = 0.06) {
  const s = new THREE.Shape(); s.moveTo(pts[0][0], pts[0][1]);
  s.splineThru(pts.slice(1).map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth: width - bevel * 2, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 6, steps: 1 });
  g.rotateY(-Math.PI / 2); g.translate((width - bevel * 2) / 2, 0, 0);
  return new THREE.Mesh(g, mat);
}
// a wheel that rolls about x: a rounded tyre, a painted rim and a chrome cap with its lugs (they show the turning)
const tyreGeo = new Map();
function tyreGeometry(r, w) {
  const k = r + '|' + w; if (tyreGeo.has(k)) return tyreGeo.get(k);
  const ri = r * 0.64, h = w / 2, pts = [];
  pts.push(new THREE.Vector2(ri, -h * 0.92));
  for (let i = 0; i <= 8; i++) { const a = -Math.PI / 2 + (i / 8) * Math.PI; pts.push(new THREE.Vector2(r - h * 0.35 + Math.cos(a) * h * 0.35, Math.sin(a) * h)); }
  pts.push(new THREE.Vector2(ri, h * 0.92));
  const g = new THREE.LatheGeometry(pts, 22).rotateZ(Math.PI / 2);
  tyreGeo.set(k, g); return g;
}
function wheel(g, r, w, x, y, z, rim = 0x2a2826, white = false) {
  const piv = new THREE.Group(); piv.position.set(x, y, z); g.add(piv);
  const spin = new THREE.Group(); piv.add(spin);
  const side = x >= 0 ? 1 : -1;
  mesh(spin, tyreGeometry(r, w), VM.rubber());
  if (white) mesh(spin, new THREE.CylinderGeometry(r * 0.86, r * 0.86, w * 0.9, 20).rotateZ(Math.PI / 2), M(0xe8e4d8, 0.6, 0));        // whitewalls
  mesh(spin, new THREE.CylinderGeometry(r * 0.66, r * 0.66, w * 0.82, 18).rotateZ(Math.PI / 2), VM.paint(rim, { dust: 0.7 }));
  const cap = mesh(spin, new THREE.SphereGeometry(r * 0.3, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2).rotateZ(-side * Math.PI / 2), VM.chrome()); cap.position.x = side * w * 0.42; cap.scale.set(0.35, 1, 1);
  for (let i = 0; i < 5; i++) { const a = i / 5 * Math.PI * 2; mesh(spin, new THREE.BoxGeometry(0.03, r * 0.07, r * 0.07), VM.chrome(), side * w * 0.43, Math.cos(a) * r * 0.42, Math.sin(a) * r * 0.42); }
  VM.bake(spin);
  return { piv, spin, r };
}
const rbox = (g, w, h, d, mat, x, y, z, rad = 0.06) => mesh(g, new RoundedBoxGeometry(w, h, d, 2, Math.min(rad, w / 2.01, h / 2.01, d / 2.01)), mat, x, y, z);
const lamp = (g, r, x, y, z, rot = 0) => {        // a headlamp: chrome bowl, glowing lens
  const bowl = mesh(g, new THREE.SphereGeometry(r * 1.1, 14, 10, 0, Math.PI * 2, 0, Math.PI / 2), VM.chrome(), x, y, z); bowl.rotation.x = -Math.PI / 2; bowl.rotation.y = rot;
  const lens = mesh(g, new THREE.CircleGeometry(r, 16), VM.LAMP, x, y, z + 0.012); lens.rotation.y = rot;
};
// a mudguard: half a short tube over the wheel
const guard = (g, r, w, x, y, z, mat) => { const m = mesh(g, new THREE.CylinderGeometry(r, r, w, 18, 1, true, -Math.PI * 0.12, Math.PI * 1.24).rotateZ(Math.PI / 2), mat, x, y, z); m.material.side = THREE.DoubleSide; return m; };
const lettering = (key, text, ml, fg, bg) => VM.label(key, 1024, 128, (c, w, h) => {
  if (bg) { c.fillStyle = bg; c.fillRect(0, 0, w, h); }
  c.fillStyle = fg; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = 'bold 54px Georgia, serif'; c.fillText(text, w / 2, ml ? h * 0.32 : h / 2);
  if (ml) { c.font = 'bold 44px "Nirmala UI", "Noto Sans Malayalam", "Kartika", sans-serif'; c.fillText(ml, w / 2, h * 0.76); }
});
const decal = (g, mat, w, h, x, y, z, ry) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat); m.position.set(x, y, z); m.rotation.y = ry; g.add(m); return m; };

// ---------------------------------------------------------------- models
export function makeBicycle(color = 0x14130f) {
  const root = new THREE.Group(), paint = M(color, 0.45, 0.3), black = M(0x101010, 0.6, 0.2);
  const ring = (z) => {
    const piv = new THREE.Group(); piv.position.set(0, 0.34, z); root.add(piv); const spin = new THREE.Group(); piv.add(spin);
    mesh(spin, new THREE.TorusGeometry(0.33, 0.016, 6, 28).rotateY(Math.PI / 2), TYRE());
    mesh(spin, new THREE.TorusGeometry(0.31, 0.008, 4, 28).rotateY(Math.PI / 2), CHROME());
    for (let i = 0; i < 9; i++) { const sp = mesh(spin, new THREE.CylinderGeometry(0.0025, 0.0025, 0.62, 3), CHROME()); sp.rotation.x = i / 9 * Math.PI; }
    mesh(spin, new THREE.CylinderGeometry(0.03, 0.03, 0.08, 8).rotateZ(Math.PI / 2), CHROME());
    return { piv, spin, r: 0.34 };
  };
  const rear = ring(-0.53);
  const BB = [0, 0.33, -0.02], SEATP = [0, 0.86, -0.2], HEAD = [0, 0.9, 0.38], HEADL = [0, 0.72, 0.42], RA = [0, 0.34, -0.53];
  tube(root, BB, SEATP, 0.019, paint); tube(root, SEATP, HEAD, 0.018, paint); tube(root, BB, HEADL, 0.02, paint); tube(root, HEADL, HEAD, 0.021, paint);
  for (const sx of [-0.05, 0.05]) { tube(root, [sx, 0.33, -0.02], [sx, 0.34, -0.53], 0.012, paint); tube(root, [sx, 0.85, -0.19], [sx, 0.34, -0.53], 0.011, paint); }
  // front: fork, wheel and handlebar turn together
  const steer = new THREE.Group(); steer.position.set(0, 0.9, 0.38); root.add(steer);
  const front = ring(0); root.remove(front.piv); front.piv.position.set(0, 0.34 - 0.9, 0.55 - 0.38); steer.add(front.piv);
  for (const sx of [-0.045, 0.045]) tube(steer, [sx, 0.02, 0.0], [sx, -0.56, 0.17], 0.012, paint);
  tube(steer, [0, 0, 0], [0, 0.13, -0.02], 0.016, CHROME());
  tube(steer, [-0.3, 0.14, -0.1], [0.3, 0.14, -0.1], 0.012, CHROME());
  for (const sx of [-0.3, 0.3]) tube(steer, [sx * 0.85, 0.14, -0.1], [sx, 0.13, -0.17], 0.016, black);
  mesh(steer, new THREE.SphereGeometry(0.035, 8, 6), CHROME(), 0.2, 0.15, -0.1);       // the bell
  // saddle, chain wheel, pedals, carrier, mudguards
  const saddle = mesh(root, new THREE.SphereGeometry(0.11, 10, 6), SEAT(), 0, 0.9, -0.22); saddle.scale.set(0.8, 0.32, 1.25);
  mesh(root, new THREE.CylinderGeometry(0.09, 0.09, 0.012, 16).rotateZ(Math.PI / 2), black, 0.06, 0.33, -0.02);
  const crank = new THREE.Group(); crank.position.set(0, 0.33, -0.02); root.add(crank);
  for (const s of [-1, 1]) { tube(crank, [s * 0.08, 0, 0], [s * 0.08, -0.17 * s, 0], 0.01, CHROME()); box(crank, 0.09, 0.02, 0.05, black, s * 0.13, -0.17 * s, 0); }
  tube(root, [-0.07, 0.72, -0.28], [-0.07, 0.72, -0.78], 0.008, black); tube(root, [0.07, 0.72, -0.28], [0.07, 0.72, -0.78], 0.008, black); box(root, 0.16, 0.012, 0.42, black, 0, 0.73, -0.55);
  return { root, wheels: [front, rear], steer, crank };
}

export function makeJeep(color = 0x4f5a3c) {
  const root = new THREE.Group(), body = VM.paint(color, { matte: true, rough: 0.7, dust: 0.8 }), dark = VM.darkMetal();
  rbox(root, 1.42, 0.62, 2.1, body, 0, 0.78, -0.45, 0.05);                 // the tub
  rbox(root, 1.08, 0.44, 1.25, body, 0, 0.88, 1.15, 0.05);                 // bonnet
  box(root, 1.1, 0.48, 0.08, dark, 0, 0.84, 1.79);                          // grille
  for (let i = -3; i <= 3; i++) box(root, 0.05, 0.36, 0.02, VM.chrome(), i * 0.13, 0.84, 1.835);
  for (const sx of [-1, 1]) {
    rbox(root, 0.3, 0.05, 1.05, body, sx * 0.64, 0.98, 1.2, 0.02);          // flat front fenders
    rbox(root, 0.3, 0.4, 0.05, body, sx * 0.64, 0.8, 1.7, 0.02);
    lamp(root, 0.07, sx * 0.38, 0.98, 1.83);
    box(root, 0.05, 0.6, 0.04, dark, sx * 0.66, 1.4, 0.55);                 // windscreen frame
    box(root, 0.09, 0.07, 0.03, VM.TAIL, sx * 0.6, 0.86, -1.51);           // tail lamps
    guard(root, 0.42, 0.3, sx * 0.68, 0.36, -1.0, body);
  }
  box(root, 1.36, 0.05, 0.04, dark, 0, 1.7, 0.55); box(root, 1.28, 0.5, 0.02, VM.glass(), 0, 1.42, 0.55);
  // the canvas hood on its hoops
  for (const z of [0.5, -0.4, -1.3]) for (const sx of [-1, 1]) tube(root, [sx * 0.68, 1.08, z], [sx * 0.66, 1.72, z], 0.018, dark);
  rbox(root, 1.42, 0.05, 2.0, VM.canvasM(0x6a6448), 0, 1.74, -0.4, 0.02);
  for (const sx of [-1, 1]) box(root, 0.02, 0.4, 1.4, VM.canvasM(0x6a6448), sx * 0.69, 1.52, -0.75);
  box(root, 0.5, 0.12, 0.5, VM.seat(), -0.35, 0.95, -0.05); box(root, 0.5, 0.5, 0.1, VM.seat(), -0.35, 1.2, -0.3);
  box(root, 0.5, 0.12, 0.5, VM.seat(), 0.35, 0.95, -0.05); box(root, 0.5, 0.5, 0.1, VM.seat(), 0.35, 1.2, -0.3);
  box(root, 1.3, 0.12, 0.5, VM.seat(), 0, 0.95, -1.05);
  const sw = mesh(root, new THREE.TorusGeometry(0.17, 0.018, 6, 20), dark, -0.35, 1.22, 0.32); sw.rotation.x = -0.9;
  box(root, 1.5, 0.1, 0.12, VM.chrome(), 0, 0.5, 1.86); box(root, 1.5, 0.1, 0.12, dark, 0, 0.55, -1.56);
  decal(root, VM.plate('KLK 2741'), 0.36, 0.09, 0, 0.62, 1.93, 0); decal(root, VM.plate('KLK 2741'), 0.36, 0.09, 0, 0.7, -1.63, Math.PI);
  VM.bake(root);
  const spare = wheel(root, 0.33, 0.2, 0, 0.95, -1.62); spare.piv.rotation.y = Math.PI / 2;
  const wheels = [[-0.68, 1.1], [0.68, 1.1], [-0.68, -1.0], [0.68, -1.0]].map(([x, z]) => wheel(root, 0.36, 0.24, x, 0.36, z));
  return { root, wheels, front: wheels.slice(0, 2) };
}

// the state transport bus: a long bonnet, a body built up on the chassis by a local coachworks, open windows with
// canvas blinds rolled above them, a luggage carrier on the roof and a ladder up the back
export function makeBus() {
  const root = new THREE.Group(), red = VM.paint(0x8e1a14), cream = VM.paint(0xe2d6b8, { rough: 0.5 }), dark = VM.darkMetal();
  const Z0 = -4.1, Z1 = 2.8, L = Z1 - Z0, ZC = (Z0 + Z1) / 2;
  rbox(root, 2.3, 1.0, L, red, 0, 1.1, ZC, 0.09);                                      // lower body
  rbox(root, 2.34, 0.08, L + 0.02, VM.chrome(), 0, 1.6, ZC, 0.03);                     // the brightwork belt
  rbox(root, 2.3, 0.3, L, cream, 0, 2.58, ZC, 0.06);                                   // above the windows
  // the window band: dark inside, cream pillars, a blind rolled above each opening, some let half down
  box(root, 2.2, 0.82, L - 0.2, M(0x16130f, 0.9, 0), 0, 2.03, ZC);
  const n = 7, pw = 0.12, span = L - 1.0;
  for (let i = 0; i <= n; i++) { const z = Z0 + 0.5 + i * span / n; rbox(root, 2.33, 0.86, pw, cream, 0, 2.03, z, 0.03); }
  for (let i = 0; i < n; i++) {
    const z = Z0 + 0.5 + (i + 0.5) * span / n, wz = span / n - pw;
    for (const sx of [-1, 1]) {
      mesh(root, new THREE.CylinderGeometry(0.055, 0.055, wz, 8).rotateX(Math.PI / 2), VM.canvasM(0x9a7e50), sx * 1.17, 2.38, z);
      if ((i * 3 + (sx > 0 ? 1 : 0)) % 4 === 1) box(root, 0.02, 0.42, wz, VM.canvasM(0x9a7e50), sx * 1.165, 2.15, z);
    }
  }
  // seats, seen through the openings
  for (let i = 0; i < 6; i++) for (const sx of [-1, 1]) box(root, 0.82, 0.55, 0.08, VM.seat(), sx * 0.55, 1.88, Z0 + 0.9 + i * 0.95);
  const roof = mesh(root, new THREE.CylinderGeometry(1.2, 1.2, L, 22, 1, false, -Math.PI / 2, Math.PI).rotateX(Math.PI / 2), cream, 0, 2.72, ZC); roof.scale.y = 0.2;
  // the luggage carrier: rails on stanchions, bundles and a trunk under a canvas
  for (const sx of [-1, 1]) { box(root, 0.04, 0.04, 5.0, VM.chrome(), sx * 0.98, 3.12, -1.0); for (let k = 0; k < 6; k++) tube(root, [sx * 0.98, 2.86, -3.4 + k], [sx * 0.98, 3.12, -3.4 + k], 0.015, VM.chrome()); }
  rbox(root, 1.1, 0.38, 0.8, VM.canvasM(0x7a6a48), 0.3, 3.05, -1.8, 0.12); rbox(root, 0.7, 0.32, 0.55, M(0x3a3a34, 0.5, 0.4), -0.45, 3.02, -0.8, 0.03);
  rbox(root, 0.9, 0.3, 0.6, VM.canvasM(0x5a5a40), -0.2, 3.0, -2.8, 0.12);
  // the back: rear window, ladder, lamps, bumper, plate, mud flaps
  box(root, 1.6, 0.5, 0.03, VM.glass(), 0, 2.1, Z0 - 0.005);
  for (const sx of [-0.85, -0.55]) tube(root, [sx, 0.7, Z0 - 0.06], [sx, 3.1, Z0 - 0.06], 0.018, dark);
  for (let k = 0; k < 8; k++) tube(root, [-0.85, 0.9 + k * 0.28, Z0 - 0.06], [-0.55, 0.9 + k * 0.28, Z0 - 0.06], 0.014, dark);
  for (const sx of [-1, 1]) { box(root, 0.14, 0.12, 0.04, VM.TAIL, sx * 0.95, 0.95, Z0 - 0.02); box(root, 0.3, 0.42, 0.02, VM.rubber(), sx * 0.95, 0.38, -3.05); }
  rbox(root, 2.36, 0.14, 0.14, VM.chrome(), 0, 0.62, Z0 - 0.06, 0.05);
  decal(root, VM.plate('KLK 1957'), 0.5, 0.13, 0.35, 0.85, Z0 - 0.02, Math.PI);
  // lettering along both sides
  const side = lettering('bus-side', 'STATE TRANSPORT', 'സംസ്ഥാന ഗതാഗതം', '#efe4c4');
  decal(root, side, 3.6, 0.45, 1.153, 1.18, ZC - 0.4, Math.PI / 2); decal(root, side, 3.6, 0.45, -1.153, 1.18, ZC - 0.4, -Math.PI / 2);
  // the front of the body: split windscreen, destination board, the door on the left
  for (const sx of [-1, 1]) box(root, 0.95, 0.66, 0.04, VM.glass(), sx * 0.52, 2.06, Z1 + 0.01);
  box(root, 0.1, 0.72, 0.06, cream, 0, 2.06, Z1 + 0.02);
  const dest = VM.label('bus-dest', 512, 128, (c, w, h) => { c.fillStyle = '#141210'; c.fillRect(0, 0, w, h); c.fillStyle = '#f2e8c8'; c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = 'bold 56px "Nirmala UI", "Noto Sans Malayalam", "Kartika", sans-serif'; c.fillText('എറണാകുളം', w / 2, h * 0.42); c.font = 'bold 26px Georgia, serif'; c.fillText('ERNAKULAM', w / 2, h * 0.84); });
  decal(root, dest, 1.5, 0.32, 0, 2.55, Z1 + 0.035, 0);
  box(root, 0.04, 1.55, 0.78, M(0x16130f, 0.9, 0), 1.15, 1.42, Z1 - 0.6);
  tube(root, [1.17, 1.0, Z1 - 0.25], [1.17, 2.3, Z1 - 0.25], 0.016, VM.chrome());
  // the bonnet: a rounded nose on its own, mudguards over the front wheels, the grille, lamps, bumper
  const nose = sideBody([[Z1 - 0.05, 0.72], [Z1 - 0.05, 1.56], [Z1 + 0.6, 1.58], [Z1 + 1.25, 1.5], [Z1 + 1.48, 1.3], [Z1 + 1.5, 0.95], [Z1 + 1.42, 0.72], [Z1 - 0.05, 0.72]], 1.4, red, 0.06);
  nose.castShadow = true; root.add(nose);
  for (const sx of [-1, 1]) { guard(root, 0.62, 0.44, sx * 0.95, 0.5, 3.35, red); rbox(root, 0.44, 0.06, 0.5, red, sx * 0.95, 0.82, 2.85, 0.02); lamp(root, 0.11, sx * 0.62, 1.4, Z1 + 1.43); }
  box(root, 1.0, 0.62, 0.04, dark, 0, 1.06, Z1 + 1.5);
  for (let i = -5; i <= 5; i++) box(root, 0.035, 0.56, 0.03, VM.chrome(), i * 0.085, 1.06, Z1 + 1.53);
  rbox(root, 2.1, 0.14, 0.16, VM.chrome(), 0, 0.6, Z1 + 1.6, 0.05);
  decal(root, VM.plate('KLK 1957'), 0.5, 0.13, 0, 0.78, Z1 + 1.69, 0);
  for (const sx of [-1, 1]) box(root, 0.34, 0.58, 0.03, M(0x0e0c0a, 0.9, 0), sx * 1.155, 0.62, -2.6);      // the rear wheel arches
  VM.bake(root);
  const wheels = [[-0.95, 3.35], [0.95, 3.35], [-0.95, -2.6], [0.95, -2.6]].map(([x, z]) => wheel(root, 0.5, 0.32, x, 0.5, z));
  return { root, wheels, front: wheels.slice(0, 2) };
}

export function makeLorry(color = 0x2c4a6a) {
  const root = new THREE.Group(), cab = VM.paint(color), dark = VM.darkMetal(), wood = VM.timber(0x7a5a3a), wood2 = VM.timber(0x5a4028);
  rbox(root, 1.95, 1.25, 1.3, cab, 0, 1.55, 1.05, 0.12);
  for (const sx of [-1, 1]) box(root, 0.82, 0.5, 0.04, VM.glass(), sx * 0.44, 1.85, 1.715);
  box(root, 0.08, 0.56, 0.05, cab, 0, 1.85, 1.72);
  for (const sx of [-1, 1]) box(root, 0.03, 0.42, 0.6, VM.glass(), sx * 0.985, 1.85, 1.2);
  const nose = sideBody([[1.7, 0.78], [1.7, 1.58], [2.4, 1.6], [2.95, 1.5], [3.12, 1.25], [3.12, 0.85], [3.0, 0.78], [1.7, 0.78]], 1.36, cab, 0.06); nose.castShadow = true; root.add(nose);
  box(root, 1.0, 0.6, 0.04, dark, 0, 1.12, 3.13); for (let i = -5; i <= 5; i++) box(root, 0.03, 0.54, 0.03, VM.chrome(), i * 0.085, 1.12, 3.15);
  for (const sx of [-1, 1]) { guard(root, 0.6, 0.42, sx * 0.88, 0.48, 2.35, cab); lamp(root, 0.1, sx * 0.55, 1.42, 3.06); box(root, 0.12, 0.1, 0.04, VM.TAIL, sx * 1.0, 0.95, -3.33); }
  rbox(root, 2.0, 0.14, 0.15, VM.chrome(), 0, 0.6, 3.22, 0.05);
  decal(root, VM.plate('KLE 4271'), 0.46, 0.12, 0, 0.78, 3.3, 0);
  // the wooden body: planked sides with dark battens, the tailboard painted the way lorry painters do
  box(root, 2.2, 0.12, 3.8, wood2, 0, 1.05, -1.4);
  for (const sx of [-1, 1]) { box(root, 0.06, 0.66, 3.8, wood, sx * 1.07, 1.43, -1.4); for (let k = 0; k < 6; k++) box(root, 0.08, 0.7, 0.08, wood2, sx * 1.08, 1.43, -3.2 + k * 0.72); }
  box(root, 2.2, 0.66, 0.06, wood, 0, 1.43, 0.45);
  box(root, 2.2, 0.66, 0.06, wood, 0, 1.43, -3.28);
  decal(root, lettering('lorry-tail', 'SOUND HORN', 'ഹോൺ അടിക്കുക', '#f4d23a', '#6a1c14'), 1.8, 0.36, 0, 1.45, -3.315, Math.PI);
  decal(root, VM.plate('KLE 4271'), 0.46, 0.12, 0.6, 0.85, -3.32, Math.PI);
  // a load of sacks under a lashed tarpaulin
  rbox(root, 2.0, 0.7, 3.2, VM.canvasM(0x4a5a44), 0, 1.55, -1.45, 0.25);
  for (let k = 0; k < 4; k++) box(root, 2.05, 0.03, 0.03, M(0x8a7a5a, 0.9, 0), 0, 1.9, -2.8 + k * 0.9);
  for (const sx of [-1, 1]) box(root, 0.3, 0.42, 0.02, VM.rubber(), sx * 0.95, 0.4, -2.45);
  VM.bake(root);
  const wheels = [[-0.88, 2.35], [0.88, 2.35], [-0.95, -2.0], [0.95, -2.0]].map(([x, z]) => wheel(root, 0.48, 0.3, x, 0.48, z));
  return { root, wheels, front: wheels.slice(0, 2) };
}

export function makeCar(color = 0x1a1a1c) {
  const root = new THREE.Group(), paint = VM.paint(color, { rough: 0.32 });
  const prof = [[-2.1, 0.32], [-2.18, 0.6], [-2.0, 0.88], [-1.4, 0.96], [-1.05, 1.02], [-0.82, 1.42], [0.36, 1.47], [0.85, 1.04], [1.6, 0.98], [2.12, 0.86], [2.16, 0.55], [2.05, 0.32], [1.6, 0.3], [-1.6, 0.3], [-2.1, 0.32]];
  const shell = sideBody(prof, 1.62, paint, 0.08); shell.castShadow = true; root.add(shell);
  root.add(sideBody([[-1.0, 1.03], [-0.79, 1.38], [0.34, 1.43], [0.8, 1.05], [-1.0, 1.03]], 1.66, VM.glass(), 0.02));
  // the cabin behind the glass
  for (const z of [0.2, -0.65]) { box(root, 1.3, 0.4, 0.5, VM.seat(), 0, 0.72, z); box(root, 1.3, 0.5, 0.1, VM.seat(), 0, 1.0, z - 0.25); }
  const sw = mesh(root, new THREE.TorusGeometry(0.16, 0.015, 6, 20), M(0x14120e, 0.4, 0.2), -0.38, 1.05, 0.62); sw.rotation.x = -1.1;
  // chrome: rounded bumpers, a grille, a strip along each flank, door handles; lamps front and back
  for (const z of [-2.24, 2.22]) rbox(root, 1.7, 0.14, 0.14, VM.chrome(), 0, 0.42, z, 0.06);
  box(root, 0.62, 0.3, 0.04, M(0x14120e, 0.5, 0.4), 0, 0.64, 2.16); for (let i = -4; i <= 4; i++) box(root, 0.025, 0.26, 0.03, VM.chrome(), i * 0.065, 0.64, 2.18);
  for (const sx of [-1, 1]) {
    box(root, 0.012, 0.03, 3.4, VM.chrome(), sx * 0.815, 0.78, 0.0);
    box(root, 0.01, 0.62, 0.012, M(0x0c0b0a, 0.8, 0), sx * 0.812, 0.68, 0.86);
    box(root, 0.01, 0.62, 0.012, M(0x0c0b0a, 0.8, 0), sx * 0.812, 0.68, -0.38);
    box(root, 0.02, 0.025, 0.12, VM.chrome(), sx * 0.82, 0.86, 0.72); box(root, 0.02, 0.025, 0.12, VM.chrome(), sx * 0.82, 0.86, -0.52);
    lamp(root, 0.085, sx * 0.58, 0.78, 2.12, 0);
    box(root, 0.08, 0.14, 0.04, VM.TAIL, sx * 0.62, 0.72, -2.17);
    tube(root, [sx * 0.8, 1.05, 0.88], [sx * 0.92, 1.12, 0.86], 0.012, VM.chrome()); mesh(root, new THREE.SphereGeometry(0.05, 10, 8), VM.chrome(), sx * 0.94, 1.13, 0.86);
  }
  decal(root, VM.plate('KLK 3108'), 0.36, 0.09, 0, 0.56, 2.3, 0); decal(root, VM.plate('KLK 3108'), 0.36, 0.09, 0, 0.6, -2.32, Math.PI);
  VM.bake(root);
  const wheels = [[-0.72, 1.32], [0.72, 1.32], [-0.72, -1.32], [0.72, -1.32]].map(([x, z]) => wheel(root, 0.32, 0.2, x, 0.32, z, color, true));
  return { root, wheels, front: wheels.slice(0, 2) };
}

// the passenger launch of the backwaters: a long hull under a canopy, an engine thumping at the stern
export function makeLaunch() {
  const v = makeVallam({ L: 10, B: 1.15, D: 0.75, sheer: 0.4 });
  const root = v.root, wood = M(0x5a4030, 0.8, 0), roofM = M(0x2a4a6a, 0.6, 0.1);
  for (const z of [-3.2, -1.2, 0.8, 2.8]) for (const sx of [-1, 1]) { const p = mesh(root, new THREE.CylinderGeometry(0.04, 0.04, 1.6, 6), wood, sx * 0.85, 0.65, z); p.castShadow = true; }
  box(root, 2.0, 0.08, 7.0, roofM, 0, 1.48, -0.2);
  box(root, 2.02, 0.22, 7.02, M(0xe6dcc0, 0.6, 0.1), 0, 1.36, -0.2);
  for (const z of [-2.6, -0.6, 1.4]) box(root, 1.5, 0.08, 0.35, wood, 0, 0.32, z);
  box(root, 0.6, 0.5, 0.7, M(0x2a2a2a, 0.5, 0.5), 0, 0.3, -4.2);
  return { root, wheels: [] };
}

// ---------------------------------------------------------------- engine sound (only for what the player drives)
class Engine {
  constructor() { this.on = false; }
  ensure() {
    const a = G.audio; if (this.osc || !a || !a.ctx) return !!this.osc;
    const c = a.ctx;
    this.osc = c.createOscillator(); this.osc.type = 'sawtooth';
    this.osc2 = c.createOscillator(); this.osc2.type = 'square';
    this.f = c.createBiquadFilter(); this.f.type = 'lowpass'; this.f.frequency.value = 420;
    this.g = c.createGain(); this.g.gain.value = 0;
    this.osc.connect(this.f); this.osc2.connect(this.f); this.f.connect(this.g); this.g.connect(a.master);
    this.osc.start(); this.osc2.start();
    return true;
  }
  set(speed, on) {
    if (!this.ensure()) return;
    const t = G.audio.ctx.currentTime, rpm = 28 + Math.abs(speed) * 4.5;
    this.osc.frequency.setTargetAtTime(rpm, t, 0.1); this.osc2.frequency.setTargetAtTime(rpm * 0.5, t, 0.1);
    this.g.gain.setTargetAtTime(on && G.audio.enabled !== false ? 0.05 + Math.min(0.06, Math.abs(speed) * 0.004) : 0, t, 0.15);
  }
}

// ---------------------------------------------------------------- what the player can ride
const SPEC = {
  bicycle: { make: makeBicycle, max: 5.2, sprint: 7.6, acc: 2.6, brake: 6, rev: 0, turn: 2.4, radius: 0.4, camDist: 4.4, camHead: 1.75, pose: 'cycle', seat: [0, 0.05, -0.16], wid: 0.3, len: 1.8, drown: 0.75, icon: 'bike', on: 'Ride the bicycle', off: 'Get off the bicycle', bell: true },
  car: { make: makeCar, max: 13, sprint: 19, acc: 5, brake: 10, rev: 4, turn: 1.5, radius: 1.0, wid: 0.82, len: 4.4, drown: 0.9, camDist: 7.4, camHead: 2.0, pose: 'drive', seat: [-0.38, -0.25, 0.0], icon: 'jeep', on: 'Drive the car', off: 'Get out of the car', engine: true },
  lorry: { make: makeLorry, max: 10, sprint: 13.5, acc: 2.8, brake: 7, rev: 3, turn: 1.0, radius: 1.5, wid: 1.15, len: 6.6, drown: 1.3, camDist: 11, camHead: 3.3, pose: 'drive', seat: [-0.45, 0.4, 1.0], icon: 'jeep', on: 'Drive the lorry', off: 'Get out of the lorry', engine: true },
  bus: { make: makeBus, max: 9, sprint: 12, acc: 2.2, brake: 6, rev: 2.5, turn: 0.85, radius: 1.8, wid: 1.16, len: 8.4, drown: 1.5, camDist: 13.5, camHead: 3.8, pose: 'drive', seat: [-0.6, 0.5, 2.4], icon: 'jeep', on: 'Drive the bus', off: 'Get out of the bus', engine: true },
  jeep: { make: makeJeep, len: 3.6, wid: 0.8, drown: 1.0, max: 11, sprint: 16, acc: 4.5, brake: 9, rev: 3.5, turn: 1.6, radius: 1.05, camDist: 7.2, camHead: 2.1, pose: 'drive', seat: [-0.35, 0.14, -0.08], icon: 'jeep', on: 'Drive the jeep', off: 'Get out of the jeep', engine: true },
};
// the driven vehicle's headlights after dark: a single spot light, moved to whichever vehicle has a driver
let beam = null;
function beams(r) {
  const night = G.env?.night || 0;
  if (!beam) { beam = new THREE.SpotLight(0xffe6b0, 0, 55, 0.55, 0.6, 1.4); beam.layers.enableAll(); r.root.parent.add(beam); r.root.parent.add(beam.target); }
  const on = night > 0.3 && !r.flooded;
  beam.intensity = on ? 90 * night : 0; beam.visible = on;
  if (!on) return;
  const fx = Math.sin(r.yaw), fz = Math.cos(r.yaw), f = (r.spec.len || 3) / 2;
  beam.position.set(r.pos.x + fx * f, r.pos.y + 1.0, r.pos.z + fz * f);
  beam.target.position.set(r.pos.x + fx * (f + 14), r.pos.y, r.pos.z + fz * (f + 14));
}
export class Ride {
  constructor(scene, kind, x, z, yaw, o = {}) {
    const S = this.spec = SPEC[kind], m = S.make(o.color);
    this.kind = kind; this.model = m; this.root = m.root; this.seatNode = m.root;
    this.pos = new THREE.Vector3(x, groundAt(x, z), z); this.yaw = yaw; this.speed = 0; this.pitch = 0; this.roll = 0; this.yawRate = 0; this.rider = null;
    this.camDist = S.camDist; this.camHead = S.camHead; this.pose = S.pose; this.seat = S.seat; this.icon = S.icon; this.offLabel = S.off;
    this.engine = S.engine ? new Engine() : null;
    this.root.traverse((ob) => ob.layers.set(1));
    scene.add(this.root);
    this.sync();
  }
  body() { return { pos: this.pos, yaw: this.yaw, len: this.spec.len || 1.8, r: this.spec.wid ?? this.spec.radius, ref: this }; }
  drive(dt, wx, wz, sprint) {
    const S = this.spec;
    if (this.flooded) { wx = wz = 0; }                // a drowned engine goes nowhere
    const wl = Math.hypot(wx, wz);
    let target = 0; this.yawRate = 0;
    if (wl > 0.1) {
      const want = Math.atan2(wx, wz), diff = angleDiff(this.yaw, want);
      if (S.rev && Math.abs(diff) > 2.3 && this.speed < 1.2) {          // asking to go back the way you face: reverse
        target = -S.rev * wl;
        const rd = angleDiff(this.yaw, want + Math.PI); this.yawRate = clamp(rd, -1, 1) * S.turn * 0.6 * Math.min(1, Math.abs(this.speed) / 1.5); this.yaw -= this.yawRate * dt;
      } else {
        const grip = Math.min(1, Math.abs(this.speed) / 2.2) * (1 - Math.min(0.55, Math.abs(this.speed) / 40));
        this.yawRate = clamp(diff, -1, 1) * S.turn * grip; this.yaw += this.yawRate * dt;
        target = (sprint ? S.sprint : S.max) * Math.min(1, wl) * clamp(1.25 - Math.abs(diff) / 1.6, 0.25, 1);
      }
    }
    const a = Math.sign(target - this.speed) === Math.sign(this.speed) || this.speed === 0 ? S.acc : S.brake;
    this.speed += clamp(target - this.speed, -a * dt, a * dt);
  }
  step(dt) {
    const S = this.spec, len = S.len || 1.8, r = S.wid ?? S.radius;
    // water: wading drags; past its depth the engine floods, the rider swims out, and it settles on the bottom
    const depth = -getHeight(this.pos.x, this.pos.z);
    if (depth > 0.2) {
      const drag = clamp(1 - (depth - 0.2) / Math.max(0.2, S.drown - 0.2), 0.12, 1);
      const cap = S.max * drag; if (Math.abs(this.speed) > cap) this.speed = damp(this.speed, Math.sign(this.speed) * cap, 3, dt);
      if (Math.abs(this.speed) > 1 && Math.random() < dt * 10) G.fx?.splash(this.pos, 2, 0.8);
      if (Math.abs(this.speed) > 0.5 && Math.random() < dt * 1.5) G.audio?.sfx('wade', 0.5);
    }
    if (depth > S.drown && !this.flooded) {
      this.flooded = true; this.sinkT = 0; G.audio?.sfx('splash');
      if (this.engine) this.engine.set(0, false);
    }
    if (this.flooded) {
      this.sinkT += dt; this.speed = damp(this.speed, 0, 2.5, dt);
      if (this.rider && this.sinkT > 0.7 && this.rider.dismount) {
        const pl = this.rider, side = new THREE.Vector3(this.pos.x - Math.cos(this.yaw) * (r + 0.8), 0, this.pos.z + Math.sin(this.yaw) * (r + 0.8));
        pl.dismount(true, side); pl.pos.y = Math.max(pl.pos.y, -0.25); pl.grounded = false; pl.vy = 0;
        G.ui?.toast?.('The engine has drowned.');
      }
    }
    if (Math.abs(this.speed) > 0.01) {
      const fx = Math.sin(this.yaw), fz = Math.cos(this.yaw);
      const nx = this.pos.x + fx * this.speed * dt, nz = this.pos.z + fz * this.speed * dt;
      if (Math.abs(nx) > 745 || Math.abs(nz) > 745) this.speed *= 0.5;
      else {
        const ox = this.pos.x, oz = this.pos.z;
        this.pos.x = nx; this.pos.z = nz;
        // the whole body, nose to tail, against walls, trees and props; then against other vehicles
        resolveCapsule(this.pos, this.yaw, len, r, this.pos.y + 0.5);
        const v = capsuleVsVehicles(this.body());
        if (v.hit) {
          const o = v.hit.ref;
          if (o.spec && !o.rider) {                       // a parked ride is shoved, the mover gives up most of it
            o.pos.x -= v.x * 0.45; o.pos.z -= v.z * 0.45; o.speed = (o.speed || 0) + this.speed * 0.2; o.yaw += (Math.random() - 0.5) * 0.08;
            this.pos.x += v.x * 0.55; this.pos.z += v.z * 0.55;
          } else { this.pos.x += v.x; this.pos.z += v.z; if (o.speed != null && !o.spec) { o.speed = 0; o.scareT = Math.max(o.scareT || 0, 3); } }
          resolveCapsule(this.pos, this.yaw, len, r, this.pos.y + 0.5);
        }
        // how much of the step went where it was pointed: a wall head-on stops it, a glancing one slows it
        const step = this.speed * dt, along = ((this.pos.x - ox) * fx + (this.pos.z - oz) * fz) / (Math.abs(step) > 1e-5 ? step : 1e-5);
        if (along < 0.85) {
          const hard = Math.abs(this.speed) * (1 - Math.max(0, along));
          if (hard > 3.5) { G.audio?.sfx('thud', Math.min(1, hard / 10)); if (this.rider) this.rider.shake = Math.max(this.rider.shake || 0, Math.min(0.6, hard / 18)); }
          this.speed *= Math.max(0, Math.min(1, along)) * 0.9;
        }
        // run someone down at speed and they go flying: anywhere along the body, not just its middle
        if (this.rider && Math.abs(this.speed) > 3) {
          const h = Math.max(0, len / 2 - r);
          for (const n of G.npcs) {
            if (!n.active || n.ko || n.attached || n.noHit) continue;
            const dx = n.pos.x - this.pos.x, dz = n.pos.z - this.pos.z;
            if (Math.abs(dx) > len || Math.abs(dz) > len) continue;
            const t = clamp(dx * fx + dz * fz, -h, h), px = dx - fx * t, pz = dz - fz * t;
            if (px * px + pz * pz < (r + 0.45) * (r + 0.45)) { n.takeHit(Math.abs(this.speed) * 9, this.pos.x, this.pos.z); n.kx = fx * this.speed; n.kz = fz * this.speed; G.audio?.sfx('thud'); }
          }
        }
      }
    }
    this.pos.y = damp(this.pos.y, groundAt(this.pos.x, this.pos.z, this.pos.y + 0.6), 14, dt);
    const f = this.spec.len ? this.spec.len * 0.3 : 0.5, sx = Math.sin(this.yaw), cz = Math.cos(this.yaw);
    const hf = getHeight(this.pos.x + sx * f, this.pos.z + cz * f), hb = getHeight(this.pos.x - sx * f, this.pos.z - cz * f);
    this.pitch = damp(this.pitch, clamp(-Math.atan2(hf - hb, 2 * f), -0.35, 0.35), 6, dt);
    this.roll = damp(this.roll, this.kind === 'bicycle' ? clamp(-this.yawRate * Math.abs(this.speed) * 0.06, -0.35, 0.35) : 0, 5, dt);
    const m = this.model, ds = this.speed * dt;
    for (const w of m.wheels) w.spin.rotation.x += ds / w.r;
    if (m.crank) m.crank.rotation.x += ds / 0.34 * 0.55;
    const steer = clamp(this.yawRate * 0.5, -0.5, 0.5);
    if (m.steer) m.steer.rotation.y = steer; if (m.front) for (const w of m.front) w.piv.rotation.y = steer;
  }
  sync() { this.root.position.copy(this.pos); this.root.rotation.set(this.pitch, this.yaw, this.roll, 'YXZ'); }
  horn() {
    G.audio?.sfx(this.spec.bell ? 'cycbell' : 'horn');
    for (const n of G.npcs) if (n.active && !n.hostile && Math.hypot(n.pos.x - this.pos.x, n.pos.z - this.pos.z) < 8) n.talkT = Math.max(n.talkT || 0, 1);
  }
  update(dt) {
    if (!this.rider) { this.speed = damp(this.speed, 0, 3, dt); this.yawRate = 0; }
    if (this.rider && this.engine) beams(this);
    this.step(dt);
    this.sync();
    if (this.engine) this.engine.set(this.flooded ? 0 : this.speed, !!this.rider && !this.flooded);
    if (Math.abs(this.speed) > 8 && Math.random() < dt * 6) G.fx?.dust(this.pos, 1, 1.0);
  }
}
