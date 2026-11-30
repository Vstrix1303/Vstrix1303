// What the vehicles are made of: clear-coated enamel that holds the sky's reflection, chrome, glass, rubber,
// lamps that glow after dark, painted lettering and number plates, and the dust of laterite roads settling
// thickest low down on the body.
import * as THREE from 'three';
import { heightTex, GLSL_HUV } from './terrain.js';

const cache = new Map();
const once = (k, f) => { if (!cache.has(k)) cache.set(k, f()); return cache.get(k); };

// road dust: by height above the ground under it (the terrain's height map), and a little everywhere
const DUST_PARS = /* glsl */`
uniform sampler2D uVHeight; varying vec3 vVWP;
float vHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float vNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(vHash(i), vHash(i + vec2(1.0, 0.0)), f.x), mix(vHash(i + vec2(0.0, 1.0)), vHash(i + vec2(1.0, 1.0)), f.x), f.y); }
`;
function dusty(mat, amount) {
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uVHeight = { value: heightTex };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vVWP;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvVWP = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + DUST_PARS + GLSL_HUV + '\nfloat vDust = 0.0;')
      .replace('#include <map_fragment>', `#include <map_fragment>
        {
          float above = vVWP.y - texture2D(uVHeight, huv(vVWP.xz)).r;
          float n = vNoise(vVWP.xz * 3.0 + vVWP.y * 2.0) * 0.6 + vNoise(vVWP.xz * 11.0 + vVWP.y * 7.0) * 0.4;
          vDust = clamp(smoothstep(1.0, 0.25, above) * (0.55 + 0.45 * n) + 0.12 * n, 0.0, 1.0) * ${amount.toFixed(2)};
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.5, 0.36, 0.26), vDust);
        }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.95, vDust);');
  };
  mat.customProgramCacheKey = () => 'veh-dust-' + amount.toFixed(2);
  return mat;
}

// enamel paint with a clear coat: the sky and the street slide across it
export const paint = (color, o = {}) => once('p' + color + JSON.stringify(o), () => dusty(new THREE.MeshPhysicalMaterial({
  color, roughness: o.rough ?? 0.42, metalness: o.metal ?? 0.05, clearcoat: o.matte ? 0 : 0.9, clearcoatRoughness: 0.14, envMapIntensity: 1.1,
}), o.dust ?? 0.55));
export const chrome = () => once('chrome', () => new THREE.MeshStandardMaterial({ color: 0xe4e2dc, roughness: 0.12, metalness: 1, envMapIntensity: 1.4 }));
export const darkMetal = () => once('dmetal', () => dusty(new THREE.MeshStandardMaterial({ color: 0x1c1b19, roughness: 0.6, metalness: 0.5 }), 0.7));
export const rubber = () => once('rubber', () => dusty(new THREE.MeshStandardMaterial({ color: 0x131211, roughness: 0.92, metalness: 0 }), 0.5));
export const glass = () => once('glass', () => new THREE.MeshPhysicalMaterial({
  color: 0x0c1012, roughness: 0.04, metalness: 0, transparent: true, opacity: 0.62, envMapIntensity: 1.8, clearcoat: 1, clearcoatRoughness: 0.02, depthWrite: false,
}));
export const seat = () => once('seat', () => new THREE.MeshStandardMaterial({ color: 0x3a2618, roughness: 0.62, metalness: 0 }));
export const canvasM = (c = 0x8a7a58) => once('cv' + c, () => dusty(new THREE.MeshStandardMaterial({ color: c, roughness: 0.95, metalness: 0, side: THREE.DoubleSide }), 0.4));
export const timber = (c = 0x7a5a3a) => once('tb' + c, () => dusty(new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, metalness: 0 }), 0.5));
// lamps: glass lenses that light up after dark (the world's updater sets the glow)
export const LAMP = new THREE.MeshStandardMaterial({ color: 0xf6f0d8, roughness: 0.1, metalness: 0, emissive: 0xffe2a0, emissiveIntensity: 0 });
export const TAIL = new THREE.MeshStandardMaterial({ color: 0x6a0c08, roughness: 0.2, metalness: 0, emissive: 0xff2010, emissiveIntensity: 0 });
export function lampsFor(night) { LAMP.emissiveIntensity = night * 3.5; TAIL.emissiveIntensity = night * 1.6; }

// painted lettering and plates, drawn once each
export function label(key, w, h, draw) {
  return once('lb' + key, () => {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d'); draw(g, w, h);
    const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return new THREE.MeshStandardMaterial({ map: t, roughness: 0.5, metalness: 0, transparent: true, alphaTest: 0.05 });
  });
}
export function plate(text) {
  return label('plate' + text, 256, 64, (g, w, h) => {
    g.fillStyle = '#1a1a1a'; g.fillRect(0, 0, w, h); g.strokeStyle = '#e8e2d0'; g.lineWidth = 4; g.strokeRect(4, 4, w - 8, h - 8);
    g.fillStyle = '#ece6d4'; g.font = 'bold 38px Georgia, serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, w / 2, h / 2 + 2);
  });
}

// fewer draw calls: every fixed part of a model merged into one mesh per material (wheels, steering and
// cranks keep their own groups so they can still turn)
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
export function bake(group) {
  const byMat = new Map(), drop = [];
  group.updateMatrix();
  for (const ch of group.children) {
    if (!ch.isMesh) continue;
    ch.updateMatrix();
    let g = ch.geometry.index ? ch.geometry.toNonIndexed() : ch.geometry.clone();
    for (const k of Object.keys(g.attributes)) if (!['position', 'normal', 'uv'].includes(k)) g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.applyMatrix4(ch.matrix);
    (byMat.get(ch.material) || byMat.set(ch.material, []).get(ch.material)).push(g);
    drop.push(ch);
  }
  for (const ch of drop) { group.remove(ch); ch.geometry.dispose(); }
  for (const [mat, list] of byMat) {
    const m = new THREE.Mesh(mergeGeometries(list), mat); m.castShadow = true; m.receiveShadow = true;
    if (mat === glass() || mat.transparent) m.castShadow = false;
    group.add(m); for (const g of list) g.dispose();
  }
  return group;
}
