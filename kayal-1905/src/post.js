// Post-processing: HDR bloom, crepuscular rays, filmic tone-map, colour
// grade, vignette and grain — the "cinematic western" look.
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';
import { N8AOPass } from 'n8ao';
import { G, QUALITY } from './state.js';

// Holds every pixel of the drawn frame to a sane range before bloom can spread it: NaN -> 0,
// infinity and runaway brightness -> 32. min/max (not isnan) because Direct3D's compiler may drop
// isnan, while its min/max are defined to return the non-NaN operand.
const SanitizeShader = {
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ vec4 c = texture2D(tDiffuse, vUv); gl_FragColor = vec4(min(max(c.rgb, vec3(0.0)), vec3(32.0)), 1.0); }',
};
// Motion blur from the camera's own movement: each pixel is put back where last frame's camera saw that point
// (from the depth buffer) and smeared along the way. The player and whatever they ride move with the camera, so
// the area round them is left sharp. Strength is a shutter fraction, so slow frames blur more, as film does.
const MotionBlurShader = {
  uniforms: { tDiffuse: { value: null }, tDepth: { value: null }, uInvVP: { value: new THREE.Matrix4() }, uPrevVP: { value: new THREE.Matrix4() },
    uAmount: { value: 0.5 }, uFocus: { value: new THREE.Vector3() }, uFocusR: { value: 2.0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse, tDepth; uniform mat4 uInvVP, uPrevVP; uniform float uAmount, uFocusR; uniform vec3 uFocus;
    varying vec2 vUv;
    void main(){
      vec4 base = texture2D(tDiffuse, vUv);
      float d = texture2D(tDepth, vUv).x;
      vec4 wp = uInvVP * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); wp /= wp.w;
      vec4 pp = uPrevVP * vec4(wp.xyz, 1.0);
      vec2 vel = (vUv - (pp.xy / pp.w * 0.5 + 0.5)) * uAmount;
      vel *= smoothstep(uFocusR, uFocusR * 1.6, distance(wp.xyz, uFocus));      // the player, the ride: sharp
      float L = length(vel);
      if (L < 0.0006 || pp.w <= 0.0) { gl_FragColor = base; return; }
      if (L > 0.035) vel *= 0.035 / L;
      vec3 acc = base.rgb; float n = 1.0;
      for (int i = 1; i <= 8; i++) {
        float t = float(i) / 8.0 - 0.5; vec2 su = vUv - vel * t;
        // a sample that lands on the player (sharp, moving with the camera) would smear them into a halo: skip it
        vec4 sp = uInvVP * vec4(su * 2.0 - 1.0, texture2D(tDepth, su).x * 2.0 - 1.0, 1.0); sp /= sp.w;
        if (distance(sp.xyz, uFocus) < uFocusR) continue;
        acc += texture2D(tDiffuse, su).rgb; n += 1.0;
      }
      gl_FragColor = vec4(acc / n, 1.0);
    }`,
};
// Atmosphere through the depth of the frame: fog that is thick near the ground and thins with height (integrated
// along each view ray, not a flat distance fade), a low mist layer that lies over paddy and backwater at dawn and
// dusk, and light scattered forward toward the sun (Henyey-Greenstein), so haze glows when you look into the light.
const FogShader = {
  uniforms: { tDiffuse: { value: null }, tDepth: { value: null }, uInvVP: { value: new THREE.Matrix4() }, uCam: { value: new THREE.Vector3() },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) }, uFogCol: { value: new THREE.Color() }, uSunCol: { value: new THREE.Color() },
    uDensity: { value: 0.0012 }, uFall: { value: 0.03 }, uMist: { value: 0 }, uTime: { value: 0 } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse, tDepth; uniform mat4 uInvVP; uniform vec3 uCam, uSunDir, uFogCol, uSunCol;
    uniform float uDensity, uFall, uMist, uTime;
    varying vec2 vUv;
    float fHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
    float fNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(fHash(i), fHash(i + vec2(1, 0)), f.x), mix(fHash(i + vec2(0, 1)), fHash(i + vec2(1, 1)), f.x), f.y); }
    // optical depth of an exponential height layer between the camera and a point dist away along dir
    float layer(float dens, float fall, float base, float dist, float dy) {
      float a = dens * exp(-fall * (uCam.y - base)), k = fall * dy * dist;
      return a * dist * (abs(k) > 1e-4 ? (1.0 - exp(-k)) / k : 1.0);
    }
    void main(){
      vec4 base = texture2D(tDiffuse, vUv);
      float d = texture2D(tDepth, vUv).x;
      vec4 wp = uInvVP * vec4(vUv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0); wp /= wp.w;
      vec3 ray = wp.xyz - uCam; float dist = length(ray); vec3 dir = ray / max(dist, 1e-3);
      bool sky = d > 0.99999;
      if (sky) dist = 2600.0;
      float od = layer(uDensity, uFall, 0.0, dist, dir.y);
      if (uMist > 0.001) {
        // the mist lies in drifting banks, thickest a metre or two above the water and the fields
        vec2 mp = (uCam.xz + dir.xz * min(dist, 400.0) * 0.5) * 0.012 + uTime * 0.01;
        float banks = 0.55 + 0.9 * fNoise(mp) * fNoise(mp * 2.3 + 4.0);
        od += layer(uMist * banks, 0.55, 0.6, min(dist, 900.0), dir.y);
      }
      float T = exp(-od);
      if (sky) T = mix(1.0, T, smoothstep(0.35, 0.0, dir.y));            // the sky keeps its own colour above the haze
      float mu = dot(dir, uSunDir), g = 0.62;
      float hg = (1.0 - g * g) / (12.566 * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
      vec3 inscat = uFogCol + uSunCol * hg * 1.6;
      gl_FragColor = vec4(base.rgb * T + inscat * (1.0 - T), 1.0);
    }`,
};
const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uSun: { value: new THREE.Vector2(0.5, 0.5) },
    uGod: { value: 0 },
    uGodCol: { value: new THREE.Color(1, 0.9, 0.7) },
    uTime: { value: 0 },
    uExposure: { value: 1 },
    uSat: { value: 1.06 },
    uWarm: { value: 0 },
    uNight: { value: 0 },
    uVig: { value: 0.9 },
    uHurt: { value: 0 },
    uAspect: { value: 1.7 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform vec2 uSun; uniform vec3 uGodCol;
    uniform float uGod, uTime, uExposure, uSat, uWarm, uNight, uVig, uHurt, uAspect;
    varying vec2 vUv;
    // ACES filmic: the fitted reference rendering + output transforms (Stephen Hill's fit), in ACEScg-ish primaries
    const mat3 ACESIn = mat3(vec3(0.59719, 0.07600, 0.02840), vec3(0.35458, 0.90834, 0.13383), vec3(0.04823, 0.01566, 0.83777));
    const mat3 ACESOut = mat3(vec3(1.60475, -0.10208, -0.00327), vec3(-0.53108, 1.10813, -0.07276), vec3(-0.07367, -0.00605, 1.07602));
    vec3 rrtOdt(vec3 v){ vec3 a = v * (v + 0.0245786) - 0.000090537; vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081; return a / b; }
    vec3 aces(vec3 x){ return clamp(ACESOut * rrtOdt(ACESIn * (x * 1.25 / 0.6)), 0.0, 1.0); }
    float hash(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
    void main(){
      vec3 c = min(max(texture2D(tDiffuse, vUv).rgb, vec3(0.0)), vec3(64.0));
      if (uGod > 0.003) {
        vec2 d = (uSun - vUv);
        float jitter = hash(vUv * 731.0 + uTime) ;
        vec2 stp = d / 22.0 * 0.92;
        vec2 p = vUv + stp * jitter;
        float illum = 1.0, acc = 0.0;
        for (int i = 0; i < 22; i++) {
          vec3 s = texture2D(tDiffuse, clamp(p, 0.0, 1.0)).rgb;
          float l = max(max(s.r, s.g), s.b);
          acc += smoothstep(1.1, 3.2, l) * illum;
          illum *= 0.94; p += stp;
        }
        float fall = 1.0 - smoothstep(0.0, 1.1, length(d * vec2(uAspect, 1.0)));
        c += uGodCol * acc / 22.0 * uGod * 1.5 * fall;
      }
      c *= uExposure;
      c = aces(c);
      float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
      c = mix(vec3(l), c, uSat);
      // split-tone: cool shadows, warm highlights
      vec3 shadowTint = mix(vec3(1.0, 0.98, 1.02), vec3(0.86, 0.96, 1.16), uNight);
      vec3 hiTint = mix(vec3(1.04, 1.0, 0.94), vec3(1.08, 1.0, 0.88), uWarm);
      c *= mix(shadowTint, hiTint, smoothstep(0.05, 0.65, l));
      c = pow(c, vec3(1.0 / 2.2));
      // the era's look: a warm colour filter over everything, blacks lifted into haze
      // a light period warmth only (it used to lift the blacks into a haze and flatten everything); then a filmic
      // contrast curve that keeps deep shade deep and highlights rolling off
      vec3 filt = mix(vec3(1.0, 0.985, 0.95), vec3(1.0, 0.95, 0.86), uWarm);
      c = mix(c, c * filt + vec3(0.008, 0.006, 0.004), 0.5 * (1.0 - uNight * 0.75));
      c = mix(c, c * c * (3.0 - 2.0 * c), 0.22);
      vec2 q = vUv - 0.5;
      float vig = smoothstep(0.85, 0.2, length(q * vec2(1.0, 0.85)) );
      c *= mix(1.0, vig, uVig * 0.35);
      c = mix(c, vec3(0.5, 0.03, 0.02), uHurt * smoothstep(0.25, 0.75, length(q)) * 0.75);
      c += (hash(vUv * vec2(1920.0, 1080.0) + fract(uTime) * 100.0) - 0.5) * 0.02;
      gl_FragColor = vec4(c, 1.0);
    }`,
};

export class Post {
  constructor(renderer, scene, camera) {
    const q = QUALITY[G.quality];
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: q.msaa, depthTexture: new THREE.DepthTexture(size.x, size.y) });
    this.composer = new EffectComposer(renderer, rt);
    if (q.ao) {
      // ambient occlusion from the real depth of the frame: contact shadow where walls meet the ground,
      // under eaves and verandahs, between leaves — without halos round alpha-cut foliage
      this.ao = new N8AOPass(scene, camera, size.x, size.y);
      Object.assign(this.ao.configuration, { aoRadius: 2.4, distanceFalloff: 0.7, intensity: 2.6, aoSamples: G.quality === 'ultra' ? 16 : 12, denoiseSamples: 8, denoiseRadius: 10, halfRes: G.quality !== 'ultra', gammaCorrection: false });
      this.composer.addPass(this.ao);
    } else this.composer.addPass(new RenderPass(scene, camera));
    // motion blur reads the depth of the frame just drawn: the AO pass keeps its own; otherwise it is the target
    // the scene was rendered into, which is this pass's input
    {
      const fp = this.fog = new ShaderPass(FogShader), ao = this.ao, base = fp.render.bind(fp);
      fp.render = (r, wb, rb, dt, mask) => { this.sceneDepth = ao ? ao.beautyRenderTarget?.depthTexture : rb.depthTexture; fp.uniforms.tDepth.value = this.sceneDepth; if (!this.sceneDepth) { this.fog.skip = true; return; } base(r, wb, rb, dt, mask); };
      this.composer.addPass(fp);
      this.fogVP = new THREE.Matrix4();
    }
    if (q.motionBlur) {
      const mb = this.motion = new ShaderPass(MotionBlurShader), base = mb.render.bind(mb);
      mb.render = (r, wb, rb, dt, mask) => { mb.uniforms.tDepth.value = this.sceneDepth; if (!this.sceneDepth) return; base(r, wb, rb, dt, mask); };
      this.composer.addPass(mb);
      this.prevVP = new THREE.Matrix4(); this.curVP = new THREE.Matrix4(); this.prevCam = new THREE.Vector3(); this.prevQ = new THREE.Quaternion();
    }
    this.composer.addPass(new ShaderPass(SanitizeShader));
    if (q.bloom) {
      this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.36, 0.95, 0.9);
      this.composer.addPass(this.bloom);
    }
    this.grade = new ShaderPass(GradeShader);
    this.composer.addPass(this.grade);
    // the AO path renders without MSAA, so smooth the edges after grading
    if (q.ao) { this.smaa = new SMAAPass(size.x, size.y); this.composer.addPass(this.smaa); }
    // no multisampling (integrated graphics, Low): without this every edge, wire and palm frond is a staircase
    else if (!q.msaa) { this.fxaa = new ShaderPass(FXAAShader); this.composer.addPass(this.fxaa); }
    this.u = this.grade.uniforms;
    this.renderer = renderer; this.scene = scene; this.camera = camera;
  }
  // without screen effects: the scene straight to the screen, tone-mapped by three.js itself
  setSafe(on) {
    this.safe = on;
    const r = this.renderer;
    r.toneMapping = on ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
    r.toneMappingExposure = on ? 1.05 : 1;
    this.scene.traverse((o) => { const m = o.material; if (m) (Array.isArray(m) ? m : [m]).forEach((x) => (x.needsUpdate = true)); });
  }
  setSize(w, h) {
    this.composer.setSize(w, h); this.u.uAspect.value = w / h;
    if (this.fxaa) { const pr = this.renderer.getPixelRatio(); this.fxaa.uniforms.resolution.value.set(1 / (w * pr), 1 / (h * pr)); }
  }
  render(dt) {
    if (this.safe) { this.renderer.setRenderTarget(null); this.renderer.render(this.scene, this.camera); return; }
    // the atmosphere: camera, sun and the weather's fog this frame
    { const F = this.fog.uniforms, cam = this.camera, env = G.env;
      cam.updateMatrixWorld();
      this.fogVP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse); F.uInvVP.value.copy(this.fogVP).invert();
      F.uCam.value.copy(cam.position);
      if (env) {
        F.uSunDir.value.copy(env.lightDir); F.uFogCol.value.copy(env.scene.fog.color);
        F.uSunCol.value.copy(env.sun.color).multiplyScalar(Math.min(1.5, env.sunI * 0.32) * (1 - env.night));
        const h = env.hour, dawn = Math.max(0, 1 - Math.abs(h - 6.6) / 1.8), dusk = Math.max(0, 1 - Math.abs(h - 18.9) / 1.6) * 0.6, night = env.night * 0.35;
        F.uDensity.value = env.fogD * 1.15 + env.rain * 0.004;
        F.uMist.value = (Math.max(dawn, dusk, night) * 0.018 + env.rain * 0.006) * (G.quality === 'low' ? 0.7 : 1);
        F.uTime.value = G.time;
      }
    }
    const mb = this.motion;
    if (mb && mb.enabled) {
      const cam = this.camera, U = mb.uniforms;
      cam.updateMatrixWorld();
      this.curVP.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
      // a cut or a teleport is not motion: start again from here
      if (cam.position.distanceTo(this.prevCam) > 6 || cam.quaternion.angleTo(this.prevQ) > 0.6 || !this.mbInit) this.prevVP.copy(this.curVP);
      U.uInvVP.value.copy(this.curVP).invert(); U.uPrevVP.value.copy(this.prevVP);
      const p = G.player; if (p) { p.worldPos(U.uFocus.value); U.uFocus.value.y += 1; U.uFocusR.value = p.mount ? (p.mount.spec?.len || 3) * 0.6 + 1 : 1.6; }
      this.composer.render(dt);
      this.prevVP.copy(this.curVP); this.prevCam.copy(cam.position); this.prevQ.copy(cam.quaternion); this.mbInit = true;
    } else this.composer.render(dt);
  }
}
