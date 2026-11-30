// Age and weather on the built world, worked out in the shader from where each pixel is: limewash that is never
// quite even, rising damp in a mottled band at the foot of every wall, rain run-off streaking down, a contact
// shadow where a wall meets the ground, clay tiles blackened and mossed by fifty monsoons, wood gone grey.
// No extra textures: world position, the terrain's height map and a little noise.
import { heightTex, GLSL_HUV } from './terrain.js';

const KIND = { wall: 0, laterite: 1, roof: 2, wood: 3, thatch: 4 };

const PARS = /* glsl */`
uniform sampler2D uWHeight; uniform float uWKind;
varying vec3 vWWP; varying vec3 vWWN;
float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float wNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wHash(i), wHash(i + vec2(1.0, 0.0)), f.x), mix(wHash(i + vec2(0.0, 1.0)), wHash(i + vec2(1.0, 1.0)), f.x), f.y); }
float wFbm(vec2 p) { return wNoise(p) * 0.5 + wNoise(p * 2.07 + 3.1) * 0.25 + wNoise(p * 4.13 + 7.7) * 0.125 + wNoise(p * 8.31 + 1.9) * 0.0625; }
`;

const APPLY = /* glsl */`
{
  vec3 wc = diffuseColor.rgb;
  float above = vWWP.y - texture2D(uWHeight, huv(vWWP.xz)).r;
  // a coordinate running along the surface: across a wall whichever way it faces, or over a roof
  float along = abs(vWWN.x) > abs(vWWN.z) ? vWWP.z : vWWP.x;
  vec2 hp = vec2(along, vWWP.y);
  if (uWKind < 1.5) {
    float lat = uWKind > 0.5 ? 0.6 : 1.0;                       // laterite shows it less than whitewash
    float blotch = wFbm(hp * 0.33 + 11.0), mott = wFbm(hp * vec2(1.4, 1.8));
    wc *= mix(1.0, 0.74 + 0.4 * blotch, lat);                   // limewash never goes on even
    // rain run-off: streaks hanging from ledges and sills, fading as they fall
    float st = smoothstep(0.5, 0.82, wNoise(vec2(hp.x * 3.3, hp.y * 0.22 + 7.0))) * (0.45 + 0.55 * wNoise(vec2(hp.x * 11.0, hp.y * 0.7)));
    wc = mix(wc, wc * vec3(0.6, 0.6, 0.54), st * 0.5 * lat);
    // rising damp: a ragged tide-mark a foot or two up, greenish-grey below it
    float top = 0.32 + 0.6 * wFbm(vec2(hp.x * 0.6, 3.1));
    float damp = smoothstep(top + 0.14, top - 0.12, above) * step(-0.4, above);
    wc = mix(wc, wc * vec3(0.46, 0.5, 0.4), damp * (0.62 + 0.3 * mott) * lat);
    wc = mix(wc, wc * vec3(0.4, 0.38, 0.33), smoothstep(top + 0.03, top, above) * smoothstep(top - 0.06, top, above) * 0.35 * lat);
    wc *= mix(0.68, 1.0, smoothstep(-0.05, 0.4, above));          // contact shadow at the foot
    wRough = mix(wRough, min(1.0, wRough + 0.12), damp);
  } else if (uWKind < 2.5) {
    // clay tiles: monsoon black and moss in the low courses and the valleys, some tiles newer than others
    vec2 rp = vWWP.xz;
    float soot = smoothstep(0.3, 0.66, wFbm(rp * 0.42 + 5.0));
    float moss = smoothstep(0.48, 0.74, wFbm(rp * 0.9 + 17.0)) * smoothstep(0.3, -0.2, vWWN.y - 0.75);
    float tile = wHash(floor(rp * vec2(4.2, 2.6)));
    wc *= (0.8 + 0.22 * tile) * 0.88;
    wc = mix(wc, wc * vec3(0.38, 0.34, 0.32), soot * 0.8);
    wc = mix(wc, vec3(0.16, 0.18, 0.09) * (0.7 + 0.6 * wFbm(rp * 3.0)), moss * 0.45);
    wRough = min(1.0, wRough + soot * 0.08);
  } else if (uWKind < 3.5) {
    float grey = wFbm(hp * vec2(0.8, 0.5) + 2.0);
    wc = mix(wc, vec3(dot(wc, vec3(0.33))) * vec3(0.95, 0.93, 0.9), smoothstep(0.4, 0.8, grey) * 0.45);
    wc *= mix(0.72, 1.0, smoothstep(-0.05, 0.35, above));
  } else {
    float old = wFbm(vWWP.xz * 0.5 + 9.0);
    wc = mix(wc, wc * vec3(0.62, 0.6, 0.56), smoothstep(0.4, 0.75, old) * 0.6);
  }
  diffuseColor.rgb = wc;
}
`;

export function weathered(mat, kind) {
  if (!mat || mat.userData.weathered) return mat;
  mat.userData.weathered = true;
  const prev = mat.onBeforeCompile, k = KIND[kind];
  mat.onBeforeCompile = (sh, r) => {
    prev?.call(mat, sh, r);
    sh.uniforms.uWHeight = { value: heightTex };
    sh.uniforms.uWKind = { value: k };
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWWP; varying vec3 vWWN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvWWP = (modelMatrix * vec4(transformed, 1.0)).xyz; vWWN = normalize(mat3(modelMatrix) * objectNormal);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + PARS + GLSL_HUV + '\nfloat wRough = 0.0;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = max(roughnessFactor, wRough);')
      .replace('#include <map_fragment>', '#include <map_fragment>\nwRough = 0.0;\n' + APPLY);
  };
  const key = mat.customProgramCacheKey?.bind(mat);
  mat.customProgramCacheKey = () => (key ? key() : '') + '|weather' + k;
  return mat;
}
