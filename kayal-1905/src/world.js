// Assembles the whole world and its ambient life.
import * as THREE from 'three';
import { G, QUALITY } from './state.js';
import { initHeights, initRoads, getHeight, LOC, canalZ, ROADS } from './heightfield.js';
import { buildTextures, TEX } from './textures.js';
import { buildStructures, SPOTS } from './structures.js';
import { setupTraffic } from './traffic.js';
import { buildTarRoads } from './tarroad.js';
import { buildTerrain, buildMapImage } from './terrain.js';
import { Env } from './env.js';
import { Water } from './water.js';
import { buildFlora } from './flora.js';
import { NPC } from './npc.js';
import { Horse, Boat } from './entities.js';
import { CAST, Quadruped, Elephant, Bird, makeVallam, makeKettuvallam, SKIN, makeStick } from './characters.js';
import { makeRng, TAU, damp, angleDamp } from './util.js';
import { groundAt, interiorAt, pointInBox, movers, refreshBodies } from './physics.js';
import { lampsFor } from './vehmat.js';
import { Ride } from './vehicles.js';
import { FX } from './fx.js';
import { Combat } from './combat.js';
import { setupActivities } from './activities.js';
import { setupInteriors } from './interiors.js';
import { STAIRS, DOORS } from './houses.js';
import { setupDoors } from './doors.js';
import { setupStanding } from './standing.js';
import { setupEncounters } from './encounters.js';
import { heightTex, GLSL_HUV } from './terrain.js';

class Wanderer {
  constructor(scene, obj, x, z, radius, speed) {
    this.o = obj; this.pos = new THREE.Vector3(x, getHeight(x, z), z); this.home = this.pos.clone();
    this.radius = radius; this.walk = speed; this.yaw = Math.random() * TAU; this.wait = Math.random() * 8; this.t = null;
    obj.root.traverse((o) => o.layers.set(1));
    scene.add(obj.root);
    this.sync();
  }
  sync() { this.o.root.position.copy(this.pos); this.o.root.rotation.y = this.yaw; }
  update(dt, pp) {
    const d = Math.hypot(pp.x - this.pos.x, pp.z - this.pos.z);
    const vis = d < 220;
    this.o.root.visible = vis;
    if (!vis) return;
    this.o.speed = 0;
    if (this.radius > 0) {
      if (this.wait > 0) this.wait -= dt;
      else {
        if (!this.t) { const a = Math.random() * TAU, r = Math.random() * this.radius; this.t = [this.home.x + Math.cos(a) * r, this.home.z + Math.sin(a) * r]; }
        const dx = this.t[0] - this.pos.x, dz = this.t[1] - this.pos.z, l = Math.hypot(dx, dz);
        if (l < 0.6 || getHeight(this.t[0], this.t[1]) < 0.3) { this.t = null; this.wait = 4 + Math.random() * 12; }
        else {
          this.yaw = angleDamp(this.yaw, Math.atan2(dx, dz), 1.5, dt);
          this.pos.x += Math.sin(this.yaw) * this.walk * dt; this.pos.z += Math.cos(this.yaw) * this.walk * dt;
          this.pos.y = damp(this.pos.y, getHeight(this.pos.x, this.pos.z), 8, dt);
          this.o.speed = this.walk;
        }
      }
    }
    this._acc = (this._acc || 0) + dt; this._n = ((this._n || 0) + 1) % (d < 40 ? 1 : d < 90 ? 2 : 4);
    if (!this._n) { this.o.update(Math.min(this._acc, 0.2)); this._acc = 0; }
    if (this.shadowD !== d < (G.shadowPeople || 30)) { this.shadowD = d < (G.shadowPeople || 30); this.o.root.traverse((m) => { if (m.isMesh) m.castShadow = this.shadowD; }); }
    this.sync();
  }
}

function buildLamps(scene, lamps) {
  const pos = new Float32Array(lamps.length * 3);
  lamps.forEach((l, i) => pos.set([l.x, l.y, l.z], i * 3));
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({ map: TEX.glow, size: 2.6, sizeAttenuation: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false; pts.layers.set(1);
  scene.add(pts);
  const strong = lamps.filter((l) => l.light);
  const n = G.quality === 'low' ? 2 : G.integrated ? 2 : G.quality === 'medium' ? 4 : 6;
  const pool = [];
  for (let i = 0; i < n; i++) { const pl = new THREE.PointLight(0xffa350, 0, 26, 1.6); scene.add(pl); pool.push(pl); }
  let timer = 0;
  G.updaters.push((dt, t) => {
    const pq = G.player.worldPos();
    const night = G.env.night, k = Math.max(night, G.env.rain * 0.5, interiorAt(pq.x, pq.z) ? 0.62 : 0);
    const ks = Math.max(night, G.env.rain * 0.5, k > night ? 0.22 : 0);
    mat.color.setRGB(2.4 * ks, 1.5 * ks, 0.55 * ks);
    pts.visible = k > 0.03;
    timer -= dt;
    if (timer <= 0) {
      timer = 0.7;
      const pp = G.player.worldPos();
      strong.forEach((l) => { l.d = (l.x - pp.x) ** 2 + (l.z - pp.z) ** 2; });
      strong.sort((a, b) => a.d - b.d);
      pool.forEach((pl, i) => { const l = strong[i]; if (l) { pl.position.set(l.x, l.y, l.z); pl.userData.on = l.d < 140 * 140; } });
    }
    pool.forEach((pl, i) => { pl.intensity = pl.userData.on ? k * (34 + Math.sin(t * 9 + i * 2.1) * 3 + Math.sin(t * 23 + i) * 2) : 0; });
  });
}

const BARKS = {
  village: [
    'They say the new ministry will give the land to the men who till it. The janmi says over his dead body.',
    'Did you hear it on the radio? The Agrarian Relations Bill. My father would not have believed it.',
    'The ration shop had rice today. Real rice, not that American wheat.',
    'The bus from Alleppey was two hours late again. The driver blamed the ferry, the ferry blamed the driver.',
    'My son writes from Bombay. He wants a transistor radio. I want him home.',
    'Namaskaram, Madhava. Back from the city, and still you walk like a boatman.',
  ],
  tea: ['Chaya? Six naya paisa. For a man home from Bombay, the first glass is free.', 'Sit, sit. The radio says rain by evening. The radio is usually wrong.'],
  well: ['Devaki has started a night class for the women. Reading and writing, and the price of things.', 'The well is sweet again now the rains have come.'],
  paddy: ['The seedlings must be in before the next rain. No time for talk, Madhava.', 'Half the crop goes to the landlord still. Until the bill is law, that is.'],
  port: [
    'Coir, pepper, cashew! The lorries for Cochin are waiting!',
    'The co-operative pays every Saturday now. No more waiting on the merchant\'s mood.',
    'Karimeen, fresh from the kayal this morning!',
    'Mind your purse near the godown. There are smugglers about, and police who look the other way.',
  ],
  priest: ['The temple tank is full to the top step. A good omen.', 'Light a lamp at dusk, Madhava. Ministers come and go; the lamp stays.'],
  bazaar: [
    'Everything costs more this year. Even the salt.',
    'Did you hear? Kunjan\'s girl passed the SSLC. First in the panchayat to do it.',
    'Twenty-five naya paisa for that? With the old coins it was four annas, and still too much.',
    'The post office has a telephone now. One telephone, and a queue from here to Kayamkulam.',
  ],
  market: ['Karimeen, chemmeen, kakka — the kayal\'s best, an hour out of the water!', 'Plantain, yam, drumstick, ash gourd! Fresh from Kuttanad!', 'Coconuts, ten for sixty naya paisa. Feel the weight of that one.', 'Pay what it is worth, not what the middleman says it is worth.'],
  square: ['In my day the Maharaja\'s men collected the tax. Now a man with a red flag tells us the land is ours.', 'The banyan was old when my grandfather was young. It has seen Rajas, Diwans and now ministers.', 'Mark my words: the landlords will not give up the paddy without a fight.'],
  hill: ['The estate workers marched to the Taluk Office for their wages. The manager called the police.', 'Tea in the hills, pepper in the foothills, rice in the low country. Kerala feeds half the country\'s kitchens.'],
};

export async function buildWorld(scene, progress) {
  await progress(0.05, 'Surveying the coast of Kerala…');
  initHeights(); initRoads();
  buildTextures();
  await progress(0.2, 'Raising the Western Ghats…');
  const st = buildStructures(scene);
  await progress(0.38, 'Flooding the paddy fields…');
  buildTerrain(scene, st.yards);
  buildTarRoads(scene);                 // 1957: black-top on the trunk road and the port road
  const env = G.env = new Env(scene);
  const water = G.water = new Water(scene, env);
  await progress(0.55, 'Planting coconut groves…');
  buildFlora(scene, env, st.keepClear, st.bigTrees);
  await progress(0.78, 'Waking the village…');
  buildLamps(scene, st.lamps);
  const fx = G.fx = new FX(scene);
  G.combat = new Combat(scene); G.updaters.push((dt) => G.combat.update(dt));
  const hearth = () => { const h = env.hour; return (h > 5.6 && h < 9.4) || (h > 16.6 && h < 21.5); };
  st.smokes.forEach((p, i) => fx.addEmitter({ pos: p, type: 'smoke', rate: p.y > 40 ? 3.2 : 1.6, cond: p.y > 40 ? null : hearth, o: { size: p.y > 40 ? 0.9 : 0.45, alpha: 0.2 } }));

  const W = G.world = { SPOTS, env, water, fx, animals: [], birds: [], boats: [], riders: [], extraBoats: [], cast: {}, mapMarks: st.marks, boatsUnlocked: false };
  const rng = makeRng(8811);

  // ---- mounts
  W.boat = new Boat(scene, SPOTS.villageBoat.x, SPOTS.villageBoat.z, -Math.PI / 2);
  W.vallams = [W.boat, new Boat(scene, SPOTS.portBoat.x, SPOTS.portBoat.z, 0), new Boat(scene, SPOTS.hamletBoat.x, SPOTS.hamletBoat.z, Math.PI / 2)];
  W.horse = new Horse(scene, SPOTS.stableHorse.x, SPOTS.stableHorse.z, SPOTS.stableFace, { name: 'Sultan' });
  W.horse.usable = false;
  // ---- 1957: a bicycle at the tharavadu gate, and the panchayat's jeep beside its office
  W.rides = [];
  movers.push(() => W.rides.map((r) => r.body()));
  {               // leaning on open ground just outside the gate, not on any step or ledge
    const hg = SPOTS.homeGate;
    let x = hg.x + 3, z = hg.z + 6;
    for (const [dx, dz] of [[3.5, 6], [-3.5, 6], [4.5, 8.5], [-4.5, 8.5], [0, 9.5], [6, 5], [-6, 5]]) {
      const cx = hg.x + dx, cz = hg.z + dz;
      if (!pointInBox(cx, cz, 0.9) && Math.abs(groundAt(cx, cz) - getHeight(cx, cz)) < 0.05 && getHeight(cx, cz) > 0.5) { x = cx; z = cz; break; }
    }
    W.rides.push(new Ride(scene, 'bicycle', x, z, 0.3));
  }
  {
    const s = SPOTS.era57?.panchayat;
    if (s) {
      const fx = Math.sin(s.ry), fz = Math.cos(s.ry), rx = Math.cos(s.ry), rz = -Math.sin(s.ry);
      let x = s.x + fx * 2 + rx * 7.5, z = s.z + fz * 2 + rz * 7.5;
      if (pointInBox(x, z, 1.3) || getHeight(x, z) < 0.5) { x = s.x + fx * 9.5; z = s.z + fz * 9.5; }
      W.rides.push(new Ride(scene, 'jeep', x, z, s.ry + Math.PI / 2));
    }
  }
  for (const r of W.rides) G.interactables.push({ pos: r.pos, r: r.kind === 'jeep' ? 3.2 : 2.4, label: r.spec.on, cond: () => G.player.mode === 'foot' && !G.activity && !r.rider && !r.flooded, action: () => G.player.mountHorse(r) });
  for (const b of W.vallams) G.interactables.push({ pos: b.pos, r: 3.6, label: 'Board the vallam', cond: () => W.boatsUnlocked && G.player.mode === 'foot' && !G.activity, action: () => G.player.mountBoat(b) });
  G.interactables.push({ pos: W.horse.pos, r: 2.8, label: 'Mount the horse', cond: () => W.horse.usable && G.player.mode === 'foot', action: () => G.player.mountHorse(W.horse) });

  // ---- decorative boats
  const moor = (x, z, yaw) => { const v = makeVallam(); v.root.position.set(x, 0.03, z); v.root.rotation.y = yaw; scene.add(v.root); return v; };
  moor(SPOTS.villageBoat.x + 4, SPOTS.villageBoat.z - 5.4, -1.3);
  moor(SPOTS.portBoat.x - 8.2, SPOTS.portBoat.z + 3, -0.15);
  for (let i = 0; i < 3; i++) { const v = moor(LOC.hamlet.x + 20 + i * 2.2, LOC.hamlet.z - 16 + i * 5, 1.2 + i * 0.3); v.root.position.y = getHeight(v.root.position.x, v.root.position.z) + 0.22; v.root.rotation.z = 0.2; }
  for (let i = 0; i < 2; i++) {
    const k = makeKettuvallam(); scene.add(k);
    W.boats.push({ root: k, a: i * Math.PI + 0.6, cx: -400 + i * 20, cz: 60 - i * 30, rx: 120 - i * 35, rz: 230 - i * 50, sp: 0.012 + i * 0.004 });
  }
  const km = makeKettuvallam(); km.position.set(SPOTS.portBoat.x + 12, 0, SPOTS.portBoat.z - 2); km.rotation.y = 0.1; scene.add(km);

  // ---- animals
  const ele = new Elephant({ caparison: true });
  W.animals.push(new Wanderer(scene, ele, SPOTS.elephant.x, SPOTS.elephant.z, 0, 0));
  W.animals[0].yaw = Math.PI / 2; W.animals[0].sync();
  for (let i = 0; i < 3; i++) W.animals.push(new Wanderer(scene, new Elephant({ scale: i === 2 ? 0.6 : 0.95 + i * 0.08 }), 262 + i * 9, 52 + i * 7, 40, 0.8));
  const cowAt = (x, z, r, o) => W.animals.push(new Wanderer(scene, new Quadruped('cow', { graze: true, ...o }), x, z, r, 0.6));
  cowAt(SPOTS.cowShed.x, SPOTS.cowShed.z, 0, { hump: true });
  cowAt(-128, 108, 14, { color: 0x8a6a4a, dark: 0x4a3a2a }); cowAt(-118, 116, 14, {}); cowAt(140, 120, 16, { hump: true });
  cowAt(-56, 18, 0, { hump: true }); cowAt(-386, -376, 0, { hump: true, color: 0xb9b0a0 });
  const sh2 = new Quadruped('horse', { color: 0x8a6a48, dark: 0x3a2a1c });
  W.animals.push(new Wanderer(scene, sh2, SPOTS.stableHorse2.x, SPOTS.stableHorse2.z, 0, 0));
  W.animals[W.animals.length - 1].yaw = SPOTS.stableFace; W.animals[W.animals.length - 1].sync();
  for (let i = 0; i < 14; i++) {
    const b = new Bird(); scene.add(b.root);
    const lake = i >= 8;
    W.birds.push({ b, cx: lake ? -330 : 10 + (i % 3) * 30, cz: lake ? -150 + (i % 3) * 60 : 350 + (i % 2) * 40, r: 35 + rng() * 70, h: 9 + rng() * 16, a: rng() * TAU, sp: (0.1 + rng() * 0.08) * (rng() < 0.5 ? 1 : -1) });
  }

  // ---- named cast
  const C = W.cast;
  const VM_ = CAST.villagerM, VF_ = CAST.villagerF;
  C.ammavan = new NPC(scene, 'Raman Ammavan', CAST.ammavan, SPOTS.ammavan.x, SPOTS.ammavan.z, Math.PI, { facePlayer: true, cane: true, title: 'Ammavan', lines: ['The land remembers who tends it, Madhava. Now the government says it will remember too.', 'I have seen the Maharaja\'s men, the British and now the communists. The rain is the only one that never changes.'] });
  C.devaki = new NPC(scene, 'Devaki', CAST.devaki, SPOTS.devaki.x, SPOTS.devaki.z, Math.PI, { facePlayer: true, lines: ['Numbers do not lie, chetta. Only the men who write them.', 'I teach the night class at the school. Thirty women, and every one of them can sign her name now.'] });
  C.ouseph = new NPC(scene, 'Ouseph', CAST.ouseph, SPOTS.ouseph.x, SPOTS.ouseph.z, Math.PI / 2, { facePlayer: true, lines: ['Forty years on this water and she still surprises me. Now they put engines on the boats. Engines!', 'The kayal gives fish to the patient and trouble to the proud.'] });
  C.moideen = new NPC(scene, 'Moideen Hajji', CAST.moideen, SPOTS.moideen.x, SPOTS.moideen.z, Math.PI / 2, { facePlayer: true, title: 'Moideen Hajji', lines: ['Tellicherry pepper, Alleppey green cardamom. The lorries take it to Cochin now, and the ships take it to the world.', 'An honest scale is the best advertisement. And the new coins make cheating harder.'] });
  C.peishkar = new NPC(scene, 'The Peishkar', CAST.peishkar, SPOTS.peishkar.x, SPOTS.peishkar.z, 0, { y: SPOTS.peishkar.y, facePlayer: true });
  C.finch = new NPC(scene, 'Mr. Finch', CAST.finch, SPOTS.finch.x, SPOTS.finch.z, Math.PI, { facePlayer: true });
  C.finch.setActive(false);
  C.guards = SPOTS.guards.map((g, i) => {
    const p = g.post || g.route[0];
    const n = new NPC(scene, 'Company peon', CAST.guard, p.x, p.z, g.face ?? 0, { guard: true, route: g.route, speed: 1.5 });
    n.setActive(false);
    return n;
  });
  C.toughs = [0, 1].map((i) => { const n = new NPC(scene, 'Company peon', CAST.guard, LOC.pepper.x - 60 - i * 3, LOC.pepper.z + 40, 0, { guard: true, noLantern: true, relentless: true }); n.setActive(false); return n; });
  C.thugs = [0, 1, 2].map((i) => { const n = new NPC(scene, 'Harrow\'s man', CAST.thug, 20 + i * 2, -310, 0, { guard: true, noLantern: true, health: 110, relentless: true }); n.setActive(false); return n; });
  C.estateGuards = SPOTS.estateGuards.map((g) => {
    const p = g.post || g.route[0];
    const n = new NPC(scene, 'Estate watchman', CAST.guard, p.x, p.z, g.face ?? 0, { guard: true, route: g.route, speed: 1.5 });
    n.setActive(false);
    return n;
  });
  C.harrow = new NPC(scene, 'Sir Edmund Harrow', CAST.harrow, SPOTS.cutcherryYard.x - 4, SPOTS.cutcherryYard.z - 6, 1, { facePlayer: true }); C.harrow.setActive(false);
  C.dacre = new NPC(scene, 'Captain Dacre', CAST.dacre, SPOTS.duel.x, SPOTS.duel.z, 0, { guard: true, noLantern: true, facePlayer: true, health: 340, boss: { block: 0.38, heavy: 0.42, dmg: 15, heavyDmg: 34 } }); C.dacre.setActive(false);
  C.carmichael = new NPC(scene, 'Mr. Carmichael', CAST.carmichael, SPOTS.peishkar.x + 2, SPOTS.peishkar.z, 0, { y: SPOTS.peishkar.y, facePlayer: true, cane: 0.98 }); C.carmichael.setActive(false);
  C.velu = new NPC(scene, 'Velu', CAST.velu, SPOTS.veluCell.x, SPOTS.veluCell.z, 0, { facePlayer: true, lines: ['Every name, every anna. I wrote it down because nobody else would.', 'Kannimala tea is the best in the hills. It deserves a better master.'] }); C.velu.setActive(false);
  const FM = [['Kunjipennu', VF_[2]], ['Pathrose', VM_[2]], ['Alikutty', VM_[3]]];
  C.farmers = SPOTS.farms.map((f, i) => new NPC(scene, FM[i][0], FM[i][1], f.x, f.z, Math.atan2(-f.x, -f.z), { facePlayer: true, lines: ['The rain is kind this year. The landlord was not.', 'Come and eat when the hearing is done, mone.'] }));

  // ---- villagers
  const VM = CAST.villagerM, VF = CAST.villagerF;
  const amb = (name, preset, x, z, yaw, o) => new NPC(scene, name, preset, x, z, yaw, o);
  amb('Villager', VM[2], SPOTS.teaShop.x - 2.2, SPOTS.teaShop.z - 2.6, 0.6, { pose: 'talk', lines: BARKS.village });
  amb('Villager', VM[4], SPOTS.teaShop.x - 3.4, SPOTS.teaShop.z - 1.2, 1.4, { lines: BARKS.village });
  amb('Woman at the well', VF[0], -31.6, -6.4, 1.2, { lines: BARKS.well, pose: 'talk' });
  amb('Woman at the well', VF[1], -28.6, -9.4, -2, { lines: BARKS.well });
  amb('Villager', VM[0], -100, 26, 1, { umbrella: true, route: [new THREE.Vector3(-150, 0, 33), new THREE.Vector3(-95, 0, 22), new THREE.Vector3(-42, 0, 11), new THREE.Vector3(18, 0, 1), new THREE.Vector3(-42, 0, 11), new THREE.Vector3(-95, 0, 22)], lines: BARKS.village });
  amb('Villager', VF[2], 30, -2, 1, { umbrella: true, route: [new THREE.Vector3(66, 0, -11), new THREE.Vector3(20, 0, 0), new THREE.Vector3(-38, 0, 9), new THREE.Vector3(-33, 0, 76), new THREE.Vector3(-38, 0, 9), new THREE.Vector3(20, 0, 0)], lines: BARKS.village, speed: 1.2 });
  // people from the cast sheet
  amb('Mariamma', CAST.nasraniWoman, -470.2, -415.4, 0.3, { facePlayer: true, lines: ['My grandfather\'s grandfather was trading pepper here before the Portuguese came with their Latin. We keep the old Syriac prayers still.', 'The vines by the wall are forty years old. Pepper pays for candles and for school slates both.', 'Finch sahib sits in the front pew on Sundays. I notice he does not stay for the sermon on usury.'] });
  amb('Fish-seller', CAST.fisherwoman, -398, -352, 0, { headLoad: true, umbrella: false, route: [new THREE.Vector3(-399, 0, LOC.portJetty.z + 10), new THREE.Vector3(-400, 0, -372), new THREE.Vector3(-384, 0, -388), new THREE.Vector3(-400, 0, -372)], lines: ['Karimeen! Pearl-spot, caught before the sun was up!', 'My man takes the boat out, I take the catch to the quay. That is how a house is kept.'], speed: 1.25 });
  amb('Unni', CAST.child, -28, 18, 0, { wander: 9, slate: true, speed: 2.1, lines: ['I can write my name. And yours, if you tell me the letters.', 'Asan says I must learn fifty-one letters. FIFTY-ONE.', 'Is it true you went on a steamer bigger than the temple?'] });
  amb('Ammu', CAST.childF, -70, 22, 2, { wander: 8, speed: 2.0, lines: ['Devaki chechi taught me sums. I can count all the ducks on the canal.', 'Don\'t tell Amma I was at the well.'] });
  amb('Kuttan', { ...CAST.child, skin: SKIN[3] }, LOC.hamlet.x + 6, LOC.hamlet.z + 8, 1, { wander: 10, speed: 2.2, lines: ['When I am big I will have my own vallam. A red one.', 'The sea took my slate. I told Achan a crab did it.'] });
  // sitting out on the verandah edge, watching the street
  {
    const seat = (hx, hz, ry, lx, lz) => { const c = Math.cos(ry), sn = Math.sin(ry); const x = hx + lx * c + lz * sn, z = hz - lx * sn + lz * c; return [x, z, ry, { y: getHeight(hx, hz) + 0.5 - 0.85, pose: 'bench', lines: BARKS.village }]; };
    amb('Old man', VM[2], ...seat(-152, 17, 0, 2.7, 4.3));
    amb('Villager', VF[2], ...seat(-128, 46, Math.PI, -2.9, 4.3));
    amb('Trader', VM[3], ...seat(-380, -399, 0, -2.2, 3.9));
  }
  // ---- the bazaar: a keeper behind every counter, someone buying at most of them
  {
    const keepers = [VM[3], VM[1], VM[4], { ...VM[2], headgear: 'turban', gearColor: 0xeee4c8 }, { ...VM[3], headgear: 'turban', gearColor: 0xe9d9a8 }, VM[0], VF[1], VM[5], VF[2]];
    const buyers = [VF[0], VM[2], VF[3], VM[4], VF[1], VM[6], VF[2], VM[0], VF[0]];
    const say = {
      provisions: ['Rice, salt, jaggery, coconut oil. Weigh it yourself if you do not trust my scale.', 'Kerosene is dear this month. The ration card gets you two bottles, the black market the rest.'],
      cloth: ['Mundu from Balaramapuram, double-weave. Kasavu border for a wedding, plain for a working man.', 'Bombay mill cloth is cheap, but it falls apart in one monsoon. Ours will bury you.'],
      vessels: ['Bell-metal from Mannar. Ring it — hear that? That is honest metal.', 'An uruli for the payasam, a kindi for the guest. Every house needs both.'],
      vaidyasala: ['Kurumthotti for the joints, ksheerabala for the nerves. The rains bring the aches out.', 'Sit straight, Madhava. Bombay has put a crook in your back.'],
      anchal: ['The mail bus leaves at noon for Quilon. A telegram reaches Madras before you finish your tea.', 'Postcards are five naya paisa. Write to your mother.'],
      pottery: ['Fired yesterday. Tap it — no cracks. The clay comes from the canal bank.', 'A pot for water, a pot for rice, a pot for the toddy. A house is pots.'],
    };
    const SELLS = { provisions: ['provisions', 'Shop — food for the road'], cloth: ['cloth', 'Shop — clothes'], vaidyasala: ['vaidyasala', 'Shop — medicines'], vessels: ['kollan', 'Blacksmith — blades'] };
    const shopOK = () => G.story?.mode === 'free' && G.player.mode === 'foot' && !G.activity;
        (SPOTS.shops || []).forEach((sh, i) => {
      if (sh.town && sh.ti % 2) return;              // town shops: a keeper in every other one keeps the crowd affordable
      const ky = sh.keeper.y + 0.95 - 0.85;
      amb(['Shopkeeper', 'Cloth merchant', 'Blacksmith', 'Vaidyan', 'Anchal clerk', 'Grocer', 'Potter'][['provisions', 'cloth', 'vessels', 'vaidyasala', 'anchal', 'provisions2', 'pottery'].indexOf(sh.kind)] || 'Shopkeeper',
        keepers[i % keepers.length], sh.keeper.x, sh.keeper.z, sh.ry, { y: ky, pose: 'bench', facePlayer: true, lines: say[sh.kind] || BARKS.village,
          ...(SELLS[sh.kind] ? { talkLabel: SELLS[sh.kind][1], onTalk: (n) => (shopOK() ? G.act.shop(SELLS[sh.kind][0], n) : n.speak()) } : {}) });
      if (sh.town ? sh.ti % 6 === 0 : i % 3 !== 2) amb(i % 2 ? 'Customer' : 'Villager', buyers[i % buyers.length], sh.customer.x, sh.customer.z, sh.ry + Math.PI + (i % 2 ? 0.25 : -0.2), { pose: 'talk', lines: BARKS.bazaar });
    });
  }
  // ---- the market: women and men behind the stalls, buyers in front
  if (SPOTS.marketStalls) {
    const ry = SPOTS.marketRy;
    SPOTS.marketStalls.forEach((p, i) => amb(i % 2 ? 'Vegetable-seller' : 'Fish-seller', i % 2 ? VM[i % 6] : VF[i % 4], p.x, p.z, ry, { y: p.y + 0.4, pose: i === 3 ? 'work' : 'talk', facePlayer: true, lines: BARKS.market, ...(i % 2 ? { talkLabel: 'Market stall — fruit and sweets', onTalk: (n) => (G.story?.mode === 'free' && !G.activity ? G.act.shop('market', n) : n.speak()) } : {}) }));
    SPOTS.marketBuyers.forEach((p, i) => amb('Buyer', i % 2 ? VM[(i + 2) % 6] : VF[(i + 1) % 4], p.x, p.z, ry + Math.PI + (i - 1) * 0.3, { y: p.y + 0.4, pose: 'talk', lines: BARKS.bazaar }));
  }
  // ---- the school: the asan on his stool, children on the benches with their slates
  if (SPOTS.asan) {
    const ry = SPOTS.schoolRy;
    amb('Asan', { ...CAST.villagerM[2], shirt: 0xeee6d4 }, SPOTS.asan.x, SPOTS.asan.z, ry, { y: SPOTS.asan.y + 0.76 - 0.85, pose: 'bench', facePlayer: true, lines: ['Fifty-one letters, and every one of them a door. These children will open more doors than their fathers.', 'Ezhuthachan wrote the Ramayanam in our own tongue so that a fisherman\'s son could read it. Remember that.'] });
    SPOTS.pupils.forEach((p, i) => {
      const k = { ...(i % 2 ? CAST.childF : CAST.child), skin: SKIN[i % SKIN.length], scale: 0.54 + (i % 3) * 0.04 };
      amb('Pupil', k, p.x, p.z, ry + Math.PI, { y: p.y + 0.7 - 0.85 * k.scale, pose: 'bench', lines: ['Ka, kha, ga, gha, nga!', 'Asan says if I learn my letters I can be a clerk at Trivandrum.', 'Shh! He is watching.'] });
    });
  }
  // ---- the square under the banyan: two old men settling the affairs of the kingdom
  if (SPOTS.squareTalk) {
    const [a, c] = SPOTS.squareTalk;
    amb('Old man', { ...VM[2], headgear: 'turban', gearColor: 0xf0e8d6 }, a.x, a.z, Math.atan2(c.x - a.x, c.z - a.z), { pose: 'talk', lines: BARKS.square });
    amb('Old man', VM[6], c.x, c.z, Math.atan2(a.x - c.x, a.z - c.z), { pose: 'talk', cane: true, lines: BARKS.square });
  }
  // ---- people going about their business along the lanes
  for (const [k, n] of [['laneE', 1], ['laneS', 2], ['laneW', 1]]) {
    const R = ROADS[k]; if (!R) continue;
    for (let j = 0; j < n; j++) {
      const off = j ? 0.7 : -0.7, step = Math.max(1, Math.floor(R.length / 6));
      const pts = R.filter((_, q) => q % step === 0 || q === R.length - 1).map(([x, z]) => new THREE.Vector3(x + off, 0, z));
      const route = [...pts, ...pts.slice(1, -1).reverse()];
      const st = route[Math.floor(route.length * (j ? 0.6 : 0.2))];
      amb('Villager', (j + n) % 2 ? VF[(j + 1) % 4] : VM[(j + 3) % 6], st.x, st.z, 0, { route, umbrella: true, headLoad: (j + n) % 2 === 1, lines: BARKS.village });
    }
  }
  amb('Villager', VM[3], -20, 6, 1, { umbrella: true, route: [new THREE.Vector3(-46, 0, 14), new THREE.Vector3(-20, 0, 7.4), new THREE.Vector3(14, 0, -1.6), new THREE.Vector3(40, 0, -8), new THREE.Vector3(14, 0, -1.6), new THREE.Vector3(-20, 0, 7.4)], lines: BARKS.bazaar });
  amb('Villager', VF[1], 10, 3, 1, { umbrella: true, headLoad: true, route: [new THREE.Vector3(36, 0, -4.4), new THREE.Vector3(10, 0, 2.6), new THREE.Vector3(-24, 0, 12), new THREE.Vector3(-58, 0, 19), new THREE.Vector3(-24, 0, 12), new THREE.Vector3(10, 0, 2.6)], speed: 1.2, lines: BARKS.bazaar });
  // ---- carts, riders, walkers and boats on every road
  setupTraffic(scene, W, st.mats);
  // ---- the police: one at the bus stand, one walking the bazaar, lathis in hand
  {
    const POL = ['Move along now. The bus will come when it comes.', 'Elections or no elections, there will be order in this bazaar.', 'Your papers? No, no — I am only joking. Go on.'];
    const cop = (x, z, yaw, o) => { const n = amb('Police constable', CAST.police, x, z, yaw, { facePlayer: true, lines: POL, ...o }); n.h.hold(makeStick(1.15, 0x4a3018)); n.h.grip = true; n.police = true; return n; };
    const bs = SPOTS.busStand;
    if (bs) cop(bs.x + Math.cos(SPOTS.busStandRy) * 4, bs.z - Math.sin(SPOTS.busStandRy) * 4, SPOTS.busStandRy + Math.PI);
    cop(-30, 8, 1.4, { route: [new THREE.Vector3(-44, 0, 12.4), new THREE.Vector3(-10, 0, 6.4), new THREE.Vector3(16, 0, 1.4), new THREE.Vector3(-10, 0, 6.4)], speed: 1.1 });
  }
  amb('Priest', CAST.priest, SPOTS.templeGate.x, SPOTS.templeGate.z + 2, Math.PI / 2, { facePlayer: true, lines: BARKS.priest });
  for (let i = 0; i < 6; i++) {
    const x = -100 + i * 34 + rng() * 10, z = 250 + rng() * 60 + (i % 2) * 70;
    amb('Farmhand', i % 2 ? VF[i % 3] : VM[i % 5], x, z, rng() * TAU, { pose: 'work', lines: BARKS.paddy });
  }
  amb('Farmhand', VM[1], LOC.pepper.x - 4, LOC.pepper.z + 9, 2, { pose: 'work', lines: ['The vines are heavy this year. Black gold, the traders call it.'] });
  // port folk
  const pj = LOC.portJetty.z;
  amb('Spice-seller', VM[3], -372, -390.6, 0, { facePlayer: true, lines: BARKS.port });
  amb('Spice-seller', VF[2], -423, -390.2, 0, { facePlayer: true, lines: BARKS.port });
  amb('Fishmonger', VM[1], -391, -372, Math.PI / 2, { facePlayer: true, lines: BARKS.port });
  amb('Porter', VM[0], -400, -360, 0, { umbrella: true, route: [new THREE.Vector3(-400, 0, pj + 8), new THREE.Vector3(-400, 0, -376), new THREE.Vector3(-409, 0, -357), new THREE.Vector3(-400, 0, -376)], lines: BARKS.port, speed: 1.5 });
  amb('Townsman', VM[4], -390, -383, 1, { umbrella: true, route: [new THREE.Vector3(-350, 0, -390), new THREE.Vector3(-400, 0, -382), new THREE.Vector3(-445, 0, -385), new THREE.Vector3(-400, 0, -382)], lines: BARKS.port });
  amb('Townswoman', VF[0], -428.5, -373.2, 0.4, { lines: BARKS.port, pose: 'talk' });
  amb('Boatman', VM[2], -401.2, pj + 14, 0, { facePlayer: true, lines: ['Storm or no storm, the kettuvallams sail for Alleppey at dawn.'] });
  amb('Court clerk', { ...VM[3], headgear: 'turban', gearColor: 0xe9d9a8 }, SPOTS.cutcherryYard.x - 7, SPOTS.cutcherryYard.z - 4, 0.5, { facePlayer: true, lines: BARKS.hill });
  amb('Petitioner', VM[4], SPOTS.cutcherryYard.x + 6, SPOTS.cutcherryYard.z - 2, -0.6, { lines: BARKS.hill });

  // ---- more of the world's people
  const tp = (i) => ({ ...VF[i % 4], dirty: true });
  for (let i = 0; i < 5; i++) amb('Tea-plucker', tp(i), LOC.estate.x - 46 + i * 9 + rng() * 4, LOC.estate.z + 52 + rng() * 14, rng() * TAU, { pose: 'work', lines: ['Two leaves and a bud, two leaves and a bud. The kangani counts every basket.'] });
  amb('Fisherman', VM[1], LOC.hamlet.x + 3, LOC.hamlet.z + 3, 1, { pose: 'work', lines: ['The bar is deep on the ebb and wicked on the flood. Keep to the middle.', 'Mackerel when the monsoon breaks, sardine after. The sea keeps its own calendar.'] });
  amb('Fisherwoman', CAST.fisherwoman, LOC.hamlet.x - 4, LOC.hamlet.z - 6, 2, { lines: ['The light at Azhimukham has saved more boats than all the prayers in Azhikkal.'], headLoad: true });
  amb('Lighthouse keeper', VM[2], SPOTS.lighthouse.x + 2.5, SPOTS.lighthouse.z + 1, 0.4, { facePlayer: true, lines: ['Steamers for Cochin and Colombo stand off here for the pilot. I count their smoke for the Port Officer.', 'A hundred and eleven steps. I have counted them every evening for nineteen years.'] });
  amb('Toddy-tapper', VM[6], SPOTS.toddy.x - 2.4, SPOTS.toddy.z, 1.6, { pose: 'bench', lines: ['Sweet in the morning, strong by evening. Like most things.', 'Sit. The canal is not going anywhere.'] });
  amb('Toddy-tapper', VM[0], SPOTS.toddy.x + 2.2, SPOTS.toddy.z, -1.6, { pose: 'bench', lines: ['They say the minister came by car from Trivandrum. A car! On our road! It got stuck at the culvert.'] });
  amb('Pilgrim', VF[3], SPOTS.kavu.x, SPOTS.kavu.z, Math.PI, { pose: 'pray', lines: ['The serpents kept this grove before there was a village. We only borrow the shade.'] });
  amb('Worshipper', VM[5], SPOTS.templeGate.x - 3, SPOTS.templeGate.z - 2.5, -Math.PI / 2, { pose: 'pray', lines: BARKS.priest });
  amb('Old soldier', { ...VM[4], headgear: 'turban', gearColor: 0x7a3a2a }, SPOTS.fort.x + 3, SPOTS.fort.z + 3, 2, { facePlayer: true, lines: ['The Dutch built it, the Raja took it, the rain is finishing it.', 'My grandfather stood on that bastion with a matchlock. Now goats do.'] });

  // ---- Azhimukham light: a turning beam at night
  {
    const beam = new THREE.Group();
    const gm = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.6, 1.4, 0.9), transparent: true, opacity: 0.05, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, fog: false });
    for (const s of [-1, 1]) { const c = new THREE.Mesh(new THREE.ConeGeometry(5, 150, 12, 1, true), gm); c.rotation.z = s * Math.PI / 2; c.position.x = -s * 75; c.layers.set(1); beam.add(c); }
    beam.position.set(LOC.lighthouse.x, getHeight(LOC.lighthouse.x, LOC.lighthouse.z) + 21.4, LOC.lighthouse.z);
    scene.add(beam);
    G.updaters.push((dt, t) => { beam.rotation.y = t * 0.5; beam.visible = env.night > 0.2; gm.opacity = 0.016 * env.night * (1 + env.rain * 1.5); });
  }
  // ---- Lotus Falls
  {
    const top = SPOTS.fallsTop, H = top.y;
    const g = new THREE.PlaneGeometry(7.5, 1, 6, 14);
    const pos = g.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const u = pos.getX(i), v = 0.5 - pos.getY(i);            // v: 0 at lip, 1 at pool
      const out = v * v * 4.6 + v * 2.4;
      pos.setXYZ(i, top.x - out, H - v * H * (0.25 + 0.75 * v) - 0.2 * v, top.z + u * (1 + v * 0.35));
    }
    g.computeVertexNormals();
    const u = { uTime: env.u.uTime, uNoise: { value: TEX.noise }, uLight: { value: new THREE.Color(1, 1, 1) } };
    const m = new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false,
      vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
      fragmentShader: `uniform sampler2D uNoise; uniform float uTime; uniform vec3 uLight; varying vec2 vUv;
        void main(){ float v = 1.0 - vUv.y;
          float n = texture2D(uNoise, vec2(vUv.x * 1.6, v * 0.9 - uTime * 0.85)).r * 0.6 + texture2D(uNoise, vec2(vUv.x * 4.0 + 0.3, v * 2.2 - uTime * 1.5)).a * 0.4;
          float a = smoothstep(0.3, 0.62, n + v * 0.12) * smoothstep(0.0, 0.14, vUv.x) * smoothstep(1.0, 0.86, vUv.x) * (0.55 + 0.45 * v);
          gl_FragColor = vec4(uLight * (0.8 + 0.5 * n), min(1.0, a * 1.15)); }`,
    });
    const fall = new THREE.Mesh(g, m); fall.layers.set(1); fall.renderOrder = 3; fall.frustumCulled = false;
    scene.add(fall);
    fx.addEmitter({ pos: new THREE.Vector3(SPOTS.falls.x - 0.5, 0.2, SPOTS.falls.z), type: 'mist', rate: 9 });
    G.updaters.push(() => { u.uLight.value.copy(env.u.uAmb.value).multiplyScalar(2.2).add(env.u.uSunCol.value.clone().multiplyScalar(0.8)); });
  }
  // race-course and regatta flags
  W.makeFlag = (x, z, color) => {
    const g = new THREE.Group();
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 9, 6), new THREE.MeshStandardMaterial({ color: 0x8a7a50, roughness: 0.8 })); pole.position.y = 0.5; g.add(pole);
    const fl = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.1), new THREE.MeshStandardMaterial({ color, roughness: 0.8, side: THREE.DoubleSide, emissive: color, emissiveIntensity: 0.25 })); fl.position.set(0.95, 4.3, 0); g.add(fl);
    g.position.set(x, 0, z); g.traverse((o) => o.layers.set(1));
    scene.add(g);
    g.dispose = () => scene.remove(g);
    return g;
  };
  setupActivities(scene, W, amb);
  setupInteriors(); G.stairs = STAIRS; G.doors = DOORS;
  setupDoors(scene, st.mats && st.mats.plank && st.mats.plank.map);
  setupStanding();
  W.encounter = setupEncounters(scene);

  await progress(0.92, 'Inking the survey map…');
  W.mapImage = buildMapImage(st.marks, 1024);

  // ---- per-frame ambient update
  G.updaters.push((dt, t) => {
    const pp = G.player.worldPos();
    for (const a of W.animals) a.update(dt, pp);
    for (const b of W.birds) {
      b.a += b.sp * dt;
      const x = b.cx + Math.cos(b.a) * b.r, z = b.cz + Math.sin(b.a) * b.r * 0.7;
      b.b.root.position.set(x, b.h + Math.sin(b.a * 3) * 1.5, z);
      b.b.root.rotation.y = Math.atan2(-Math.sin(b.a) * Math.sign(b.sp), Math.cos(b.a) * 0.7 * Math.sign(b.sp));
      b.b.root.visible = G.env.night < 0.6;
      b.b.update(dt);
    }
    for (const k of W.boats) {
      k.a += k.sp * dt;
      const x = k.cx + Math.cos(k.a) * k.rx, z = k.cz + Math.sin(k.a) * k.rz;
      k.root.position.set(x, Math.sin(t * 0.8 + k.a) * 0.03, z);
      k.root.rotation.y = Math.atan2(-Math.sin(k.a) * k.rx, Math.cos(k.a) * k.rz);
    }
    for (const b of W.vallams) b.update(dt);
    for (const b of W.extraBoats) b.update(dt);
    W.horse.update(dt);
    refreshBodies();
    lampsFor(G.env.night);                       // vehicle lamps glow after dark
    for (const r of W.rides) r.update(dt);
    fx.update(dt);
    for (const r of W.riders) r.update(dt);
  });
  return W;
}
