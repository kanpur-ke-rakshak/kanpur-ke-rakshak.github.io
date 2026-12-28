import * as THREE from 'three';
import { mergeGeometries } from '../vendor/BufferGeometryUtils.js'; import { shopPicture, wallPicture } from './pictures.js';
// The city: real roads and footprints from OpenStreetMap, invented houses in between. x = east, z = south, metres.
export const FLOOR = 3.3;
const rnd = s => { const v = Math.sin(s * 127.1 + 311.7) * 43758.5453; return v - Math.floor(v); };

// ---------- solid things ----------
const CELL = 24, grid = new Map(), key = (i, j) => i * 4096 + j;
export function addSolid(q, h, info) { // q: flat outline, any direction
  let a = 0, x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9; const n = q.length;
  for (let i = 0; i < n; i += 2) { const j = (i + 2) % n; a += q[i] * q[j + 1] - q[j] * q[i + 1]; x0 = Math.min(x0, q[i]); x1 = Math.max(x1, q[i]); z0 = Math.min(z0, q[i + 1]); z1 = Math.max(z1, q[i + 1]); }
  const s = { q, h, s: Math.sign(a) || 1, x0, x1, z0, z1, ...info };
  for (let i = Math.floor((x0 - 2) / CELL); i <= Math.floor((x1 + 2) / CELL); i++) for (let j = Math.floor((z0 - 2) / CELL); j <= Math.floor((z1 + 2) / CELL); j++) { const k = key(i, j); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(s); }
  return s;
}
const NONE = [], near = (x, z) => grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL))) || NONE;
export const inPoly = (q, x, z) => { let r = false; for (let i = 0, j = q.length - 2; i < q.length; j = i, i += 2) if ((q[i + 1] > z) !== (q[j + 1] > z) && x < (q[j] - q[i]) * (z - q[i + 1]) / (q[j + 1] - q[i + 1]) + q[i]) r = !r; return r; };
export const solidAt = (x, y, z) => { for (const s of near(x, z)) if (y < s.h && x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1 && inPoly(s.q, x, z)) return s; return null; };
export function floorAt(x, y, z) { let f = 0; for (const s of near(x, z)) if (s.h > f && s.h <= y + .7 && x > s.x0 && x < s.x1 && z > s.z0 && z < s.z1 && inPoly(s.q, x, z)) f = s.h; return f; }
// Push p out of walls. Returns true if something was touched.
export function pushOut(p, r) {
  let hit = false;
  for (let turn = 0; turn < 4; turn++) {
    let moved = false;
    for (const s of near(p.x, p.z)) {
      if (p.y > s.h - .7 || p.x < s.x0 - r || p.x > s.x1 + r || p.z < s.z0 - r || p.z > s.z1 + r) continue;
      let best = 1e9, bx = 0, bz = 0, nx = 0, nz = 0; const q = s.q;
      for (let i = 0, j = q.length - 2; i < q.length; j = i, i += 2) {
        const ax = q[j], az = q[j + 1], ex = q[i] - ax, ez = q[i + 1] - az, l2 = ex * ex + ez * ez || 1, t = Math.min(1, Math.max(0, ((p.x - ax) * ex + (p.z - az) * ez) / l2)), cx = ax + ex * t, cz = az + ez * t, d = Math.hypot(p.x - cx, p.z - cz);
        if (d < best) { best = d; bx = cx; bz = cz; const l = Math.sqrt(l2); nx = ez / l * s.s; nz = -ex / l * s.s; }
      }
      const inn = inPoly(q, p.x, p.z); if (!inn && best >= r) continue;
      if (!inn && best > 1e-4) { nx = (p.x - bx) / best; nz = (p.z - bz) / best; }
      p.x = bx + nx * (r + .001); p.z = bz + nz * (r + .001); moved = hit = true;
    }
    if (!moved) return hit;
  }
  return hit;
}
// How far (0..1) one can see from a to b.
export function reach(a, b, step = .8) { const n = Math.ceil(Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z) / step); for (let i = 1; i <= n; i++) { const k = i / n; if (solidAt(a.x + (b.x - a.x) * k, a.y + (b.y - a.y) * k, a.z + (b.z - a.z) * k)) return (i - 1) / n; } return 1; }

// One small picture of random grey values. Reading it is far cheaper on a phone than working out the same noise for every pixel.
const NS = 128, noiseMap = new THREE.DataTexture(Uint8Array.from({ length: NS * NS }, (_, i) => rnd(i * 1.37 + 11) * 255), NS, NS, THREE.RedFormat); noiseMap.wrapS = noiseMap.wrapT = THREE.RepeatWrapping; noiseMap.minFilter = noiseMap.magFilter = THREE.LinearFilter; noiseMap.needsUpdate = true;
export const uNoise = { value: noiseMap }, NOISE = name => `uniform sampler2D uNoise; float ${name}(vec2 p) { vec2 i = floor(p), f = p - i; f = f * f * (3. - 2. * f); return texture2D(uNoise, (mod(i, 128.) + f + .5) / 128.).r; }`;

// ---------- house fronts, painted in the shader so they stay sharp up close ----------
export const uNight = { value: 0 }, uWet = { value: 0 }; const uShop = { value: null }, uWall = { value: null }, uPlaster = { value: null };
function facade(real) {
  const m = new THREE.MeshStandardMaterial({ roughness: .9 });
  m.onBeforeCompile = s => {
    Object.assign(s.uniforms, { uNoise, uNight, uShop, uWall, uPlaster });
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      ${real ? 'attribute vec4 aFace; attribute vec3 aMeta;' : 'attribute vec2 aSeed;'} varying vec4 vF; varying vec3 vM, vW, vN;`).replace('#include <begin_vertex>', `#include <begin_vertex>
      ${real ? 'vF = aFace; vM = aMeta;' : `vec3 sz = vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)), q = position * sz;
      vM = vec3(aSeed, 0.); if (abs(normal.y) > .5) { vF = vec4(q.xz, sz.xz); vM.z = 2.; } else if (abs(normal.z) > .5) { vF = vec4(q.x + sz.x * .5, q.y, sz.x, sz.y); vM.z = normal.z > 0. ? 1. : 0.; } else vF = vec4(q.z + sz.z * .5, q.y, sz.z, sz.y);`}
      ${real ? 'vW = position; vN = normal;' : 'vW = (instanceMatrix * vec4(position, 1.)).xyz; vN = normalize(mat3(instanceMatrix) * normal);'}`);
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec4 vF; varying vec3 vM, vW, vN; uniform float uNight; uniform sampler2D uShop, uWall, uPlaster; float gGlass = 0.; vec3 gGlow = vec3(0.);
      float h1(float n) { return fract(sin(n * 91.345) * 47453.5453); } float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      ${NOISE('n2')}
      float inside(vec2 p, vec2 a, vec2 b, vec2 w) { vec2 s = smoothstep(a - w, a + w, p) * (1. - smoothstep(b - w, b + w, p)); return s.x * s.y; }
      vec3 brick(vec2 p) { p /= vec2(.24, .085); p.x += .5 * mod(floor(p.y), 2.); vec2 f = fract(p), w = fwidth(p); float far = clamp(max(w.x, w.y) * 1.6, 0., 1.), j = inside(f, vec2(.05, .12), vec2(.95, .9), w * .5 + .01); vec3 c = mix(vec3(.30, .085, .05), vec3(.46, .16, .09), h2(floor(p))); return mix(mix(vec3(.38, .33, .28), c, j), vec3(.38, .13, .08), far); }
      vec3 wall(float s) { float k = floor(h1(s) * 9.); return k < 1. ? vec3(.80, .62, .32) : k < 2. ? vec3(.74, .42, .35) : k < 3. ? vec3(.36, .55, .66) : k < 4. ? vec3(.78, .74, .65) : k < 5. ? vec3(.78, .56, .42) : k < 6. ? vec3(.52, .64, .42) : k < 7. ? vec3(.82, .80, .76) : k < 8. ? vec3(.74, .58, .36) : vec3(.60, .54, .50); }`)
      .replace('#include <map_fragment>', `
      { float seed = vM.x, u = vF.x, v = vF.y, W = vF.z, H = vF.w; vec3 c; float grime = n2(vec2(u * .5 + seed * 40., v * .16)) * .6 + n2(vec2(u * 2.4, v * .7) + seed * 9.) * .4; bool mill = seed > 1.5;
      if (vM.z > 1.5) { c = mix(vec3(.36, .34, .31), vec3(.55, .51, .46), n2(vF.xy * .8) * .6 + n2(vF.xy * 5.) * .4); float rk = h1(seed * 21.7); c *= rk < .2 ? vec3(1.05, .62, .48) : rk < .28 ? vec3(.62, .86, .74) : rk < .4 ? vec3(1.12, 1.1, 1.06) : vec3(.92, .9, .87); }
      else {
        vec3 V = normalize(vW - cameraPosition), Tn = normalize(cross(vec3(0., 1., 0.), vN)), D = vec3(dot(V, Tn), V.y, max(.02, -dot(V, vN))); float flip = dot(dFdx(vW), Tn) * dFdx(u) + dot(dFdy(vW), Tn) * dFdy(u) < 0. ? -1. : 1.; D.x *= flip; float skin = dot(texture2D(uPlaster, vec2(u, v) / 3.4).rgb, vec3(.33));
        float bays = max(1., floor(W / (mill ? 3.6 : 2.7))), bw = W / bays, fh = mill ? 4.4 : 3.3, bay = floor(u / bw), fl = floor(v / fh); vec2 p = vec2(u - bay * bw, v - fl * fh), w = vec2(fwidth(u), fwidth(v)) * .7 + .004; float id = h2(vec2(bay + seed * 57., fl + seed * 13.)), front = vM.z, blind = front < .5 && h1(seed * 3.3) < .55 ? 1. : 0.;
        bool raw = !mill && h1(seed * 7.7) < .2; c = mill || raw ? brick(vec2(u, v)) : wall(seed); if (raw) { float col = 1. - inside(p, vec2(.16, .3), vec2(bw - .16, fh), w); c = mix(c, vec3(.47, .45, .42), col); }
        if (!mill && !raw) { float peel = smoothstep(.66, .7, n2(vec2(u * .7 + seed * 31., v * .9)) * .75 + n2(vec2(u * 5., v * 5.)) * .25) * step(h1(seed * 8.8), .45) * smoothstep(4.5, 1., v); c = mix(c, brick(vec2(u, v)) * .85, peel); c *= .62 + skin * 1.05 + peel * .1; }
        c *= .72 + .4 * grime; c *= 1. - .35 * smoothstep(1.4, 0., v) ; c *= 1. - .22 * smoothstep(.45, .7, n2(vec2(u * 3., v * .12 + seed * 5.))) * smoothstep(H - 5., H, v);
        float ww = mill ? 1.5 : mix(1., 1.5, h1(seed * 5.1)), x0 = (bw - ww) * .5, lo = mill ? .9 : id < .22 && front > .5 ? .12 : .95, hi = mill ? 3.4 : 2.25, open = step(v, H - .5) * (1. - blind);
        if (mill) hi += .35 - pow(abs(p.x - bw * .5) / ww * 2., 2.) * .35;
        float frame = inside(p, vec2(x0 - .1, lo - .1), vec2(x0 + ww + .1, hi + .1), w) * open, glass = inside(p, vec2(x0, lo), vec2(x0 + ww, hi), w) * open;
        c = mix(c, h1(seed * 2.9) < .5 ? vec3(.82, .8, .74) : vec3(.27, .17, .11), frame);
        vec2 sink = D.xy / max(D.z, .22) * .16; vec2 pw = p + sink; float deep = inside(pw, vec2(x0, lo), vec2(x0 + ww, hi), w) * glass; float bars = clamp(1. - abs(fract((p.x - x0) / .14) - .5) * 9. , 0., 1.) * (1. - clamp(fwidth(p.x) * 14., 0., 1.)), mid = 1. - smoothstep(.02, .035 + w.x, abs(pw.x - bw * .5));
        vec3 g = mix(vec3(.045, .06, .075), id > .7 ? vec3(.24, .15, .09) : vec3(.10, .13, .15), smoothstep(lo, hi, pw.y)); { float cur = step(.45, fract(id * 13.7)) * step(abs(abs(pw.x - bw * .5) - ww * .33), ww * .17); g = mix(g, mix(vec3(.32, .10, .08), vec3(.42, .36, .24), fract(id * 5.1)) * (.55 + .25 * sin(pw.x * 70.)), cur * .8); g += vec3(.10, .13, .16) * pow(1. - D.z, 3.); } c = mix(c, c * .42, glass * (1. - deep)); c = mix(c, mix(g, vec3(.16, .12, .1), max(bars * .75, mid)), max(deep, glass * bars * .75)); gGlass = glass * (1. - bars) * (1. - mid);
        gGlow = vec3(1., .66, .3) * step(.52, fract(id * 7.3)) * gGlass * (.5 + fract(id * 31.)) ;
        if (!mill) { c *= 1. - .5 * inside(p, vec2(x0 - .2, hi + .02), vec2(x0 + ww + .2, hi + .2), w) * open; c = mix(c, c * .62 + .1, (1. - smoothstep(.14, .16 + w.y, p.y)) * step(.5, fl)); }
        if (vM.y > .5 && front > .5 && v < 3.3) { // a shop: the picture lies on walls behind the opening, so it moves like a real room when you walk past
          float shut = step(.8, h2(vec2(bay, seed * 91.))), o = inside(vec2(p.x, v), vec2(.18, .12), vec2(bw - .18, 2.5), w), kind = floor(vM.y - .5); vec3 roll = mix(vec3(.34, .40, .44), mix(vec3(.12, .27, .40), vec3(.42, .20, .12), step(.5, h1(seed * 4.4))), step(.4, h1(seed * 6.1))) * (.72 + .3 * sin(v * 52.) * (1. - clamp(fwidth(v) * 16., 0., 1.))) * (.8 + .3 * grime);
          vec3 q0 = vec3(p.x, v, 0.), lo3 = vec3(.18, .12, -1.), hi3 = vec3(bw - .18, 2.62, 2.3), tt = (mix(lo3, hi3, step(0., D)) - q0) / (abs(D) + 1e-4) * sign(D); float t = min(tt.x, min(tt.y, tt.z)); vec3 q = q0 + D * t, room; vec2 gx = vec2(dFdx(u), dFdx(v)) / vec2(6., 10.) * 1.4, gy = vec2(dFdy(u), dFdy(v)) / vec2(6., 10.) * 1.4;
          #define SHOP(a, b) textureGrad(uShop, vec2((a) / 6. + h1(seed * 2.2 + bay), 1. - (kind + 1. - clamp((b) / 2.5, .01, .99)) / 4.), gx, gy).rgb
          if (tt.z <= tt.x && tt.z <= tt.y) room = SHOP(q.x, q.y - .12); else if (tt.x < tt.y) room = SHOP(q.z + 3., q.y - .12) * .72; else room = D.y > 0. ? vec3(.62, .58, .5) * (1. + 2.2 * inside(q.xz, vec2(bw * .5 - .6, .95), vec2(bw * .5 + .6, 1.03), vec2(.02))) : vec3(.30, .25, .20) * (.8 + .2 * step(.5, fract((q.x + floor(q.z * 2.) * .5) * 1.)));
          float ct = .8 / D.z; vec3 k0 = q0 + D * ct; float side = step(bw * .30, h2(vec2(seed * 7., bay)) < .5 ? k0.x : bw - k0.x); if (ct < t && k0.y < .95 && side > .5) { vec3 wood = mix(vec3(.30, .17, .09), vec3(.42, .40, .36), step(.5, h1(seed * 9.9))); room = kind < .5 && k0.y > .38 ? mix(SHOP(k0.x * 1.6, k0.y * .8 + .9), vec3(.5, .56, .58), .22) : wood * (.8 + .2 * step(.04, fract(k0.x * 1.4))); room *= k0.y > .9 ? 1.5 : .85; }
          else { float tp = (.95 - q0.y) / min(D.y, -1e-3); vec3 k1 = q0 + D * tp; if (D.y < 0. && tp > 0. && k1.z > .8 && k1.z < 1.3 && tp < t && side > .5) room = vec3(.46, .36, .26); }
          room *= mix(1.15, .55, clamp(q.z / 2.6, 0., 1.)) * (.7 + .3 * smoothstep(0., 2.4, q.y)); float lip = inside(vec2(p.x, v) + sink * .8, vec2(.18, .12), vec2(bw - .18, 2.5), w); roll *= mix(.45, 1., lip);
          c = mix(vec3(.5, .46, .4) * (.7 + .4 * grime) * (.62 + skin), shut > .5 ? roll : room, o); gGlass = 0.; gGlow = (1. - shut) * o * room * vec3(1.3, 1.1, .85); if (v > 2.5) c = vec3(.2, .19, .18); }
        else if (!mill && v < 4.) { // paper posters in rows, and here and there a painted advert on an empty wall
          float ad = step(.5, blind) * step(7., W) * step(h1(seed * 12.3 + front), .55); vec2 a = (vec2(u, v) - vec2(W * .5 - 2.3, 1.15)) / vec2(4.6, 2.3); if (ad > .5 && a.x > 0. && a.x < 1. && a.y > 0. && a.y < 1.) { if (flip < 0.) a.x = 1. - a.x; float k = floor(h1(seed * 5.7) * 8.); vec4 paintc = texture2D(uWall, vec2(.5 + (mod(k, 2.) + a.x) / 4., 1. - (floor(k / 2.) + 1. - a.y) / 4.)); c = mix(c, paintc.rgb * (.5 + skin * .9), .82 * smoothstep(.25, .45, n2(vec2(u, v) * 2.3) + .25)); }
          else if (front < .5 || vM.y < .5) { float cell = floor(u / .82); vec2 e = vec2(fract(u / .82) * .82 - .41, v - 1.55 - (h1(cell + seed * 70.) - .5) * .35); float ta = (h1(cell * 1.7 + seed) - .5) * .16; e = mat2(cos(ta), -sin(ta), sin(ta), cos(ta)) * e / .68 + .5; if (h1(cell * 3.1 + seed * 50.) < .34 && glass + frame < .01 && e.x > 0. && e.x < 1. && e.y > 0. && e.y < 1. && !(e.y > .8 && n2(e * 6. + cell) > .62)) { if (flip < 0.) e.x = 1. - e.x; float k = floor(h1(cell * 9.1 + seed * 3.) * 16.); c = texture2D(uWall, vec2((mod(k, 4.) + e.x) / 8., 1. - (floor(k / 4.) + 1. - e.y) / 4.)).rgb * (.55 + .4 * grime); } } }
        if (!mill && front < .5) { float pu = u - W * (.12 + .7 * h1(seed * 14.)); float pipe = 1. - smoothstep(.05, .055 + w.x, abs(pu)); c = mix(c, vec3(.34, .33, .30) * (1.25 - abs(pu + .02) * 12.), pipe); c *= 1. - .3 * (1. - pipe) * (1. - smoothstep(.0, .16, pu)) * step(0., pu); }
        c *= 1. - .3 * smoothstep(.25, 0., H - v); }
      diffuseColor.rgb = c; }`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, .12, gGlass);')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += gGlow * (vM.y > .5 && vF.y < 3.3 ? .22 + uNight * .75 : uNight * 1.3);');
  };
  m.customProgramCacheKey = () => 'facade' + real; return m;
}

// ---------- flat ground, painted in order from the bottom up, so layers never flicker ----------
// Cut one city-wide mesh into squares that share its points, so only the squares in view are drawn.
export function tiles(m, S = 500) {
  const g = m.geometry, p = g.attributes.position, n = m.isLine ? 2 : 3, ix = g.index?.array, N = ix ? ix.length : p.count, by = new Map(), at = i => ix ? ix[i] : i;
  for (let i = 0; i < N; i += n) { const a = at(i), k = Math.floor(p.getX(a) / S) + ',' + Math.floor(p.getZ(a) / S); let l = by.get(k); if (!l) by.set(k, l = []); for (let j = 0; j < n; j++) l.push(at(i + j)); }
  return [...by.values()].map(l => { const o = m.clone(false), q = o.geometry = new THREE.BufferGeometry(), b = new THREE.Box3(), v = new THREE.Vector3(); for (const k in g.attributes) q.setAttribute(k, g.attributes[k]); q.setIndex(l); for (const i of l) b.expandByPoint(v.fromBufferAttribute(p, i)); q.boundingBox = b; q.boundingSphere = b.getBoundingSphere(new THREE.Sphere()); return o; });
}
const flat = (o, order) => { o.renderOrder = order + 40; /* after everything that stands, so hidden ground costs nothing */ o.material.depthWrite = false; o.receiveShadow = true; o.matrixAutoUpdate = false; return o; };
function ribbon(list, y = 0) { // [{q, w, off?}] -> one mesh, uv in metres
  const pos = [], uv = [], ix = [], half = [];
  for (const { q, w, off = 0 } of list) {
    let along = 0; const n = q.length / 2;
    for (let i = 0; i < n; i++) {
      const x = q[i * 2], z = q[i * 2 + 1], a = Math.max(0, i - 1), b = Math.min(n - 1, i + 1); let dx = q[b * 2] - q[a * 2], dz = q[b * 2 + 1] - q[a * 2 + 1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
      if (i) along += Math.hypot(x - q[i * 2 - 2], z - q[i * 2 - 1]); const at = pos.length / 3;
      for (const s of [-1, 1]) { const o = off + s * w / 2; pos.push(x - dz * o, y, z + dx * o); uv.push(s * w / 2, along); half.push(w / 2); }
      if (i) ix.push(at - 2, at, at - 1, at - 1, at, at + 1);
    }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('normal', new THREE.Float32BufferAttribute(pos.map((_, i) => i % 3 === 1 ? 1 : 0), 3)); g.setAttribute('aHalf', new THREE.Float32BufferAttribute(half, 1)); g.setIndex(ix); return g;
}
function pad(q, y = 0) { const pts = []; for (let i = 0; i < q.length; i += 2) pts.push(new THREE.Vector2(q[i], q[i + 1])); const tri = THREE.ShapeUtils.triangulateShape(pts, []), g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts.flatMap(p => [p.x, y, p.y]), 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(pts.flatMap(() => [0, 1, 0]), 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(pts.flatMap(p => [p.x, p.y]), 2)); g.setIndex(tri.flat()); return g; }
const texLoader = new THREE.TextureLoader();
// What years of traffic leave on a road. p.x = metres from the middle, p.y = metres along, h = half the width.
const ROAD = `
vec3 worn(vec3 c, vec2 p, float h, bool big, vec2 at) {
  float n = nn(at * .7) * .6 + nn(at * 3.1) * .4, side = h - abs(p.x); vec2 cell = floor(p / vec2(3.4, 9.)), q = fract(p / vec2(3.4, 9.)) * vec2(3.4, 9.) - vec2(1.7, 4.5); float k = hh(cell + 3.7);
  if (k > .74) { vec2 s = vec2(.5 + hh(cell) * .9, .6 + hh(cell + 9.) * 2.6); float d = boxd(q + (nn(at * 2.) - .5) * .18, s); c = mix(c, c * .62 + .008, smoothstep(.03, -.03, d)); c = mix(c, vec3(.035), smoothstep(.05, .02, abs(d)) * .7); gH += smoothstep(.03, -.05, d) * .006; } // tar patches
  else if (k < .1) { float d = length(q * vec2(1., .8)) - .32 - nn(at * 4.) * .3; c = mix(c, vec3(.20, .165, .125) * (.6 + n * .7), smoothstep(.08, -.08, d)); gH -= smoothstep(.12, -.12, d) * .03; } // potholes with bare earth
  vec2 m = vec2(p.x - (hh(vec2(floor(p.y / 34.), 1.)) > .5 ? 1. : -1.) * h * .45, mod(p.y, 34.) - 17.); float r = length(m); if (r < .42) { float grid = step(.5, fract(m.x * 9.)) * step(.5, fract(m.y * 9.)); c = mix(vec3(.10, .095, .09), vec3(.2, .185, .17), grid) * (r > .36 ? .55 : 1.); gH += grid * .006; } // manholes
  c *= 1. - .35 * smoothstep(.62, .85, nn(at * .9 + 7.)) * smoothstep(.9, .1, abs(abs(p.x) - h * .48)); // oil under the lanes
  c = mix(c, vec3(.33, .27, .19) * (.55 + n * .7), smoothstep(1.3, 0., side + n * .9) * .75); // dust along the edge
  if (big) { float paint = 0., y = mod(p.y, 118.) - 59.; vec2 a = vec2(abs(p.x) - h * .5, (mod(p.y, 59.) - 29.5) * sign(p.x));
    if (abs(y) < 1.7 && side > .5) paint = step(.5, fract(p.x / 1.05)); if (abs(abs(y) - 2.6) < .16 && p.x * y > 0. && side > .5) paint = 1.; // zebra and stop lines
    if (abs(a.x) < .09 && abs(a.y) < 1.2) paint = 1.; if (a.y < -.6 && a.y > -1.6 && abs(a.x) < (a.y + 1.6) * .42) paint = 1.; // arrows
    c = mix(c, vec3(.66, .63, .55), paint * smoothstep(.72, .4, nn(at * 5.) * .55 + nn(at * 1.3) * .45)); }
  else { float y = mod(p.y, 86.) - 43.; if (abs(y) < .55) { c = mix(vec3(.05), vec3(.66, .46, .05), step(.5, fract((p.x + p.y) / .7))) * (.6 + n * .5); gH += cos(y / .55 * 1.57) * .09; } } // speed breakers in the lanes
  return c;
}`;
// Ground pictures repeat by world position; a second, larger sample hides the repeat.
let lite = false; // phones: no reflections of the sky on the ground, a paler ground instead
function ground(name, size, tint, extra = '') {
  const map = texLoader.load(`./assets/tex/${name}_diff.webp`); map.wrapS = map.wrapT = THREE.RepeatWrapping; map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = lite ? 2 : 8;
  const m = new THREE.MeshStandardMaterial({ map, color: tint, roughness: .95, side: THREE.DoubleSide });
  m.onBeforeCompile = s => { s.uniforms.uWet = uWet; s.uniforms.uNoise = uNoise; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vAt, vR; attribute float aHalf; varying float vH;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = position.xz; vR = uv; vH = aHalf;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vAt, vR; varying float vH; uniform float uWet; float gPud = 0., gH = 0.; float hh(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); } ' + NOISE('nn') + ' float boxd(vec2 p, vec2 b) { vec2 d = abs(p) - b; return max(d.x, d.y); }' + ROAD)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n{ float hgt = dot(t1, vec3(.33)) * .035 + gH, nr = smoothstep(16., 3., length(vViewPosition)); vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition), r1 = cross(sy, normal), r2 = cross(normal, sx); float dt = dot(sx, r1); normal = normalize(abs(dt) * normal - nr * clamp(sign(dt) * (dFdx(hgt) * r1 + dFdy(hgt) * r2), -abs(dt) * .6, abs(dt) * .6)); }').replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(roughness, mix(.55, .06, gPud), uWet);').replace('#include <map_fragment>', `vec3 t1 = texture2D(map, vAt / ${size.toFixed(1)}).rgb, t2 = texture2D(map, vAt.yx / ${(size * 5.3).toFixed(1)}).rgb; diffuseColor.rgb *= t1 * mix(vec3(1.), t2 * 2.2, .45); ${extra} gPud = smoothstep(.36, .3, texture2D(map, vAt / 60., 3.).g * 1.3); diffuseColor.rgb *= 1. - uWet * (.32 + gPud * .25);${lite ? ' diffuseColor.rgb = diffuseColor.rgb * 1.25 + vec3(.13, .155, .175);' : ''}`); };
  m.customProgramCacheKey = () => name + size + extra; return m;
}

export async function buildCity(scene, phone) {
  lite = phone;
  const d = await (await fetch('./data/city.json')).json(); d.houses = d.houses.filter(h => Math.hypot(h[0] - 978, h[1] - 1801) > 34 && Math.hypot(h[0] - 1163, h[1] - 66) > 16); // the clock tower and the crossing stand free
  const root = new THREE.Group(); scene.add(root); uShop.value = shopPicture(phone); uWall.value = wallPicture(); uPlaster.value = texLoader.load('./assets/tex/painted_plaster_wall_diff.webp'); uPlaster.value.wrapS = uPlaster.value.wrapT = THREE.RepeatWrapping;
  // ground
  const big = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000).rotateX(-Math.PI / 2), ground('pavement_02', 7, '#fff', 'float lum = dot(t1, vec3(.33)), pa = texture2D(map, vAt / 61.).g, pb = texture2D(map, vAt.yx / 173.).g; diffuseColor.rgb = mix(vec3(.50, .40, .28), vec3(.36, .33, .19), smoothstep(.09, .23, pa * .5 + pb * .5)) * (.62 + lum * 1.5);')); root.add(flat(big, -20));
  const green = new THREE.Mesh(mergeGeometries(d.parks.map(p => pad(p.q))), ground('leafy_grass', 4, '#a9c47c', '{ float l = dot(t1, vec3(.3, .55, .15)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.5, .92, .2) * l * 2.1, .75); }')); root.add(flat(green, -19));
  const water = new THREE.Mesh(mergeGeometries(d.river.map(q => pad(q))), new THREE.MeshStandardMaterial({ color: '#5d7a72', roughness: .16, metalness: .1, side: THREE.DoubleSide })); root.add(flat(water, -18));
  const uTime = { value: 0 }; water.material.onBeforeCompile = s => { s.uniforms.uTime = uTime; s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vAt;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvAt = position.xz;'); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vAt; uniform float uTime;').replace('#include <normal_fragment_maps>', 'vec2 q = vAt * .35; float far = 1. / (1. + length(fwidth(q)) * 2.); normal = normalize(normal + (viewMatrix * vec4(sin(q.x * 1.7 + uTime * 1.3) * .5 + sin(q.y * 2.9 - uTime), 0., cos(q.y * 1.3 + uTime * .9) * .5 + cos(q.x * 3.1 + uTime * 1.2), 0.)).xyz * .07 * far);'); };
  // roads: wide pavements under the big ones, then asphalt, then paint
  const wide = d.roads.filter(r => r.w >= 9), lanes = d.roads.filter(r => r.w < 9), paint = new THREE.MeshStandardMaterial({ color: '#d9d2bd', roughness: .8, side: THREE.DoubleSide });
  root.add(flat(new THREE.Mesh(ribbon(wide.map(r => ({ q: r.q, w: r.w + 6.4 }))), ground('brick_pavement_02', 2.2, '#fff', 'float lm = dot(t1, vec3(.33)); diffuseColor.rgb = mix(vec3(.42, .37, .31), vec3(.46, .27, .20), step(.5, fract(vR.x / 1.6 + .25)) * .55) * (.5 + lm * 3.9) * (.8 + .35 * smoothstep(.1, .3, t2.g));')), -16));
  root.add(flat(new THREE.Mesh(ribbon(lanes), ground('asphalt_02', 5, '#fff', 'diffuseColor.rgb = mix(vec3(dot(t1, vec3(.33))) * 2.6, vec3(.27, .245, .21), .55); diffuseColor.rgb = worn(diffuseColor.rgb, vR, vH, false, vAt);')), -15), flat(new THREE.Mesh(ribbon(wide), ground('asphalt_02', 6, '#fff', 'diffuseColor.rgb = mix(vec3(dot(t1, vec3(.33))) * 2.4, vec3(.15, .152, .158), .6) * (1. - .22 * smoothstep(.5, 0., abs(abs(vR.x) - 2.2))); diffuseColor.rgb = worn(diffuseColor.rgb, vR, vH, true, vAt);')), -14));
  root.add(flat(new THREE.Mesh(ribbon(wide.flatMap(r => [1, -1].map(s => ({ q: r.q, w: .14, off: s * (r.w / 2 - .35) })))), paint), -13));
  root.add(flat(new THREE.Mesh(ribbon(lanes.filter(r => r.w > 4.6).flatMap(r => [1, -1].map(s => ({ q: r.q, w: .3, off: s * (r.w / 2 - .15) })))), new THREE.MeshStandardMaterial({ color: '#2c2a26', roughness: .55, side: THREE.DoubleSide })), -14.6)); // open drains beside the lanes
  { const kerb = new THREE.MeshStandardMaterial({ color: '#fff', roughness: .85, side: THREE.DoubleSide }); kerb.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vK;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvK = uv;'); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vK;').replace('#include <map_fragment>', 'diffuseColor.rgb = mix(vec3(.05, .05, .055), vec3(.62, .43, .06), step(.5, fract(vK.y / 1.6))) * (.75 + .25 * sin(vK.y * 3.7) * sin(vK.y * 1.3)); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.3, .28, .25), .35);'); }; kerb.customProgramCacheKey = () => 'kerb'; root.add(flat(new THREE.Mesh(ribbon(wide.flatMap(r => [1, -1].map(s => ({ q: r.q, w: .3, off: s * (r.w / 2 + .15) })))), kerb), -15.5)); }
  const dash = paint.clone(); dash.onBeforeCompile = s => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying float vL;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvL = uv.y;'); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying float vL;').replace('#include <map_fragment>', 'if (fract(vL / 7.) > .45) discard;'); }; dash.customProgramCacheKey = () => 'dash';
  root.add(flat(new THREE.Mesh(ribbon(wide.map(r => ({ q: r.q, w: .16 }))), dash), -12));
  if (d.rails.length) { root.add(flat(new THREE.Mesh(ribbon(d.rails.map(q => ({ q, w: 4.6 }))), ground('asphalt_02', 2.1, '#fff', 'float lb = dot(t1, vec3(.33)); diffuseColor.rgb = vec3(.36, .31, .27) * (.35 + lb * 3.4); float sl = smoothstep(.2, .26, abs(fract(vR.y / .62) - .5)); sl = (1. - sl) * step(abs(vR.x), 1.25); float fr = clamp(fwidth(vR.y) * 1.6, 0., 1.); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.40, .37, .33) * (.8 + lb), sl * (1. - fr) + .4 * fr * step(abs(vR.x), 1.25)); diffuseColor.rgb *= mix(1., .7, smoothstep(.9, .5, abs(abs(vR.x) - .1)));')), -11)); const steel = new THREE.MeshStandardMaterial({ color: '#8a8480', metalness: .7, roughness: .4, side: THREE.DoubleSide }); root.add(flat(new THREE.Mesh(ribbon(d.rails.flatMap(q => [-.8, .8].map(off => ({ q, w: .12, off })))), steel), -10)); }

  // real footprints
  const pos = [], nor = [], face = [], meta = [], ix = [];
  for (const [n, b] of d.real.entries()) {
    const mill = /Lal Imli/.test(b.n || ''), seed = mill ? 2 + rnd(n) * .4 : rnd(n + 5); if (mill) b.h = 11 + rnd(n) * 5; const q = b.q, h = b.h, s = addSolid(q, h, { real: b.n || 1 });
    for (let i = 0, j = q.length - 2; i < q.length; j = i, i += 2) { const ax = q[j], az = q[j + 1], ex = q[i] - ax, ez = q[i + 1] - az, l = Math.hypot(ex, ez); if (l < .05) continue; const nx = ez / l * s.s, nz = -ex / l * s.s, at = pos.length / 3; for (const [t, y] of [[0, 0], [1, 0], [1, h], [0, h]]) { pos.push(ax + ex * t, y, az + ez * t); nor.push(nx, 0, nz); face.push(t * l, y, l, h); meta.push(seed, 0, l > 5 ? 1 : 0); } s.s > 0 ? ix.push(at, at + 2, at + 1, at, at + 3, at + 2) : ix.push(at, at + 1, at + 2, at, at + 2, at + 3); }
    const pts = []; for (let i = 0; i < q.length; i += 2) pts.push(new THREE.Vector2(q[i], q[i + 1])); const at = pos.length / 3; for (const p of pts) { pos.push(p.x, h, p.y); nor.push(0, 1, 0); face.push(p.x, p.y, 1, 1); meta.push(seed, 0, 2); }
    for (const t of THREE.ShapeUtils.triangulateShape(pts, [])) s.s > 0 ? ix.push(at + t[0], at + t[2], at + t[1]) : ix.push(at + t[0], at + t[1], at + t[2]);
  }
  { const g = new THREE.BufferGeometry(); for (const [k, a, n] of [['position', pos, 3], ['normal', nor, 3], ['aFace', face, 4], ['aMeta', meta, 3]]) g.setAttribute(k, new THREE.Float32BufferAttribute(a, n)); g.setIndex(ix); const mat = facade(true); mat.side = THREE.DoubleSide; const m = new THREE.Mesh(g, mat); m.castShadow = m.receiveShadow = true; root.add(m); }

  // invented houses, drawn in 400 m squares
  const houses = [], unit = new THREE.BoxGeometry(1, 1, 1).translate(0, .5, 0), mat = facade(false), cells = new Map(), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), UP = new THREE.Vector3(0, 1, 0), P = new THREE.Vector3(), S = new THREE.Vector3();
  for (const [n, [x, z, w, dd, a, fl, shop]] of d.houses.entries()) {
    const c = Math.cos(a), s = Math.sin(a), h = fl * FLOOR + .5, q = []; for (const [u, v] of [[-w / 2, -dd / 2], [w / 2, -dd / 2], [w / 2, dd / 2], [-w / 2, dd / 2]]) q.push(x + u * c - v * s, z + u * s + v * c);
    const house = { x, z, w, d: dd, a, h, shop, seed: rnd(n), n, fx: -s, fz: c }; house.kind = Math.floor(rnd(n + .37) * 4); house.front = { x: x - s * (dd / 2 + 1), z: z + c * (dd / 2 + 1) }; addSolid(q, h, { house }); houses.push(house);
    const k = Math.floor(x / 400) + ',' + Math.floor(z / 400); if (!cells.has(k)) cells.set(k, []); cells.get(k).push(house);
  }
  const blocks = [];
  for (const list of cells.values()) {
    const g = new THREE.InstancedBufferGeometry(); for (const k in unit.attributes) g.setAttribute(k, unit.attributes[k]); g.setIndex(unit.index); g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(new Float32Array(list.flatMap(h => [h.seed, h.shop])), 2)); g.instanceCount = Infinity;
    const m = new THREE.InstancedMesh(g, mat, list.length); list.forEach((h, i) => m.setMatrixAt(i, M.compose(P.set(h.x, 0, h.z), Q.setFromAxisAngle(UP, -h.a), S.set(h.w, h.h, h.d)))); m.computeBoundingSphere(); m.castShadow = m.receiveShadow = true; m.matrixAutoUpdate = false; m.userData.list = list; root.add(m); blocks.push(m);
  }
  return { d, root, houses, blocks, uTime, wide, solids: near, inWater: (x, z) => d.river.some(q => inPoly(q, x, z)) };
}
