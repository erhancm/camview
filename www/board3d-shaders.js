// Board look constants and the shader patches of the 3D view (board3d.js).
// An ES module imported by board3d.js; bump its ?v= tag there when this file changes.
import * as THREE from './vendor/three-r187.min.js';

export const FR4 = { face: '#b9a36a', edge: '#cfc199', core: '#c4b27a', prepreg: '#ddd2a4' };
export const H_CU = 0.035, H_MASK = 0.02, H_SILK = 0.012; // surface relief in mm (1 oz copper)

// ---------------------------------------------------------------- shaders
// Shared uniforms (values are shared objects, so a colour change needs no
// recompilation): texture placement, look, and the hole grid.
export const U = {
  pcbUvMin: { value: new THREE.Vector2() }, pcbUvSize: { value: new THREE.Vector2(1, 1) },
  pcbTexel: { value: new THREE.Vector2(1 / 4096, 1 / 4096) },
  pcbMaskOnSub: { value: new THREE.Color() }, pcbMaskOnCu: { value: new THREE.Color() },
  pcbMaskRough: { value: 0.4 }, pcbMaskCoat: { value: 0.5 }, pcbHasMask: { value: 1 }, pcbGlare: { value: 0.45 },
  pcbFinish: { value: new THREE.Color() }, pcbFinishRough: { value: 0.25 },
  pcbFr4: { value: new THREE.Color(FR4.face) },
  pcbSilk: { value: new THREE.Color() }, pcbSilkOn: { value: 1 },
  pcbRelief: { value: 1.0 },
  pcbHoles: { value: null }, pcbCells: { value: null }, pcbIndex: { value: null },
  pcbGridO: { value: new THREE.Vector2() }, pcbGridCell: { value: new THREE.Vector2(1, 1) }, pcbGridN: { value: new THREE.Vector2(1, 1) },
  pcbHoleCount: { value: 0 },
  // a panel's V-scores, cut into both faces: (axis: 0 a line x = at, 1 a line y = at; at; from; to), mm
  pcbGrooves: { value: Array.from({ length: 64 }, () => new THREE.Vector4()) }, pcbGrooveN: { value: 0 }, pcbGrooveHalf: { value: 0 },
  pcbDim: { value: 1 }, pcbDecalGlow: { value: 0.45 },
  pcbBoardRot: { value: new THREE.Matrix3() }, // the board's turn (Bottom view): board to scene directions
  // a V-cut panel's substrate beyond the boards: scrap the router cuts off, so it
  // is not drawn (1 in the mask = hide)
  pcbOff: { value: null }, pcbOffOn: { value: 0 }, pcbOffMin: { value: new THREE.Vector2() }, pcbOffSize: { value: new THREE.Vector2(1, 1) },
};
export const GRID_MAX = 48;
export const MAX_GROOVES = 64;
export const TEXW = 2048; // width of the hole data textures

const HOLE_PARS = /* glsl */`
varying vec2 vPcbXY;
uniform vec2 pcbUvMin, pcbUvSize, pcbTexel;
uniform highp sampler2D pcbHoles, pcbCells, pcbIndex;
uniform vec2 pcbGridO, pcbGridCell, pcbGridN;
uniform float pcbHoleCount;
uniform vec4 pcbGrooves[${MAX_GROOVES}];
uniform float pcbGrooveN, pcbGrooveHalf;
uniform highp sampler2D pcbOff;
uniform vec2 pcbOffMin, pcbOffSize;
uniform float pcbOffOn;
float pcbRough, pcbMetal, pcbCoat;
// a V-cut panel: the substrate outside the boards and rails is scrap the router
// cuts off along the board edges, so it is not drawn (nor are its walls)
bool pcbOffAt(vec2 p) {
  if (pcbOffOn < 0.5) return false;
  vec2 uv = (p - pcbOffMin) / pcbOffSize;
  if (uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return false;
  return texture2D(pcbOff, uv).r > 0.5;
}
vec4 pcbTexel4(highp sampler2D t, int i) { return texelFetch(t, ivec2(i % ${TEXW}, i / ${TEXW}), 0); }
// signed distance (mm) from p to the nearest drill hole, negative inside
// signed distance (mm) from p to the nearest V-score groove's opening on the faces
float pcbGrooveDist(vec2 p) {
  float d = 1e6;
  for (int i = 0; i < ${MAX_GROOVES}; i++) {
    if (float(i) >= pcbGrooveN) break;
    vec4 g = pcbGrooves[i];
    float along = g.x < 0.5 ? p.y : p.x, across = g.x < 0.5 ? p.x : p.y;
    if (along < g.z || along > g.w) continue;
    d = min(d, abs(across - g.y) - pcbGrooveHalf);
  }
  return d;
}
float pcbHoleDist(vec2 p) {
  float gd = pcbGrooveN > 0.5 ? pcbGrooveDist(p) : 1e6;
  if (pcbHoleCount < 0.5) return gd;
  vec2 g = floor((p - pcbGridO) / pcbGridCell);
  if (g.x < 0.0 || g.y < 0.0 || g.x >= pcbGridN.x || g.y >= pcbGridN.y) return gd;
  vec4 cell = pcbTexel4(pcbCells, int(g.y * pcbGridN.x + g.x));
  int start = int(cell.x), count = int(cell.y);
  float d = 1e6;
  for (int k = 0; k < ${GRID_MAX}; k++) {
    if (k >= count) break;
    int h = int(pcbTexel4(pcbIndex, start + k).x);
    vec4 seg = pcbTexel4(pcbHoles, h * 2);
    float r = pcbTexel4(pcbHoles, h * 2 + 1).x;
    vec2 a = seg.xy, ab = seg.zw - seg.xy;
    float t = clamp(dot(p - a, ab) / max(dot(ab, ab), 1e-12), 0.0, 1.0);
    d = min(d, length(p - a - ab * t) - r);
  }
  return min(d, gd);
}
// coverage of this pixel by board material (holes cut, edges anti-aliased)
float pcbHoleAlpha() {
  if (pcbOffAt(vPcbXY)) return 0.0;
  float hd = pcbHoleDist(vPcbXY);
  float px = max(length(fwidth(vPcbXY)) * 0.7, 1e-6);
  return clamp(hd / px + 0.5, 0.0, 1.0);
}
`;

// The layer masks (pcbMask) have their own placement (pcbM*): the whole face
// for the board, a small area at high resolution for the close-up patch.
//
// The surface is made of real steps: flat levels (laminate, soldermask,
// copper, silkscreen ink in their combinations), each drawn where the layers
// put that combination, and walls along the outlines between them. pcbHCu is
// this side's outer copper thickness (mm), from the stackup.
const HEIGHT_PARS = /* glsl */`
uniform sampler2D pcbMask, pcbSoftTex;
uniform vec2 pcbMUvMin, pcbMUvSize, pcbMTexel;
uniform float pcbCuOn, pcbMaskOn, pcbSilkSide, pcbHasMask, pcbSilkOn, pcbHCu, pcbSoft, pcbUseSoftTex;
// how much of copper, soldermask coat and silkscreen ink the layers draw here
vec3 pcbPresence(vec4 m) { return vec3(m.r, 1.0 - m.g, m.b); }
// what is on the surface, with the layers switched on and off; ink goes on the
// coat (or on the bare board when there is no coat)
vec3 pcbClassOf(vec3 p) {
  float mOn = pcbHasMask * pcbMaskOn, mk = mOn * p.y;
  return vec3(p.x * pcbCuOn, mk, pcbSilkOn * pcbSilkSide * p.z * mix(1.0 - mOn, 1.0, mk));
}
// height (mm) above the laminate of a surface made of those
float pcbLevelHeight(vec3 k) { return k.x * pcbHCu + k.y * ${H_MASK} + k.z * ${H_SILK}; }
// shading relief only (the steps themselves are geometry): copper at its usual
// thickness, its edges softened under the coat as the coating levels them
float pcbHeightOf(vec4 m, vec4 mb) {
  float mask = pcbHasMask * pcbMaskOn * (1.0 - m.g);
  float cu = mix(m.r, mb.r, mask) * pcbCuOn;
  float silk = pcbSilkOn * pcbSilkSide * m.b * mix(1.0 - pcbHasMask * pcbMaskOn, 1.0, mask);
  return cu * ${H_CU} + mask * ${H_MASK} + silk * ${H_SILK};
}
`;
export const FACE_PARS = HOLE_PARS + HEIGHT_PARS + /* glsl */`
uniform sampler2D pcbDecal;
uniform mat3 pcbBoardRot;
uniform float pcbSide, pcbDecalOn, pcbDim, pcbDecalGlow, pcbPatch, pcbCutOn;
uniform vec4 pcbCut;
vec3 pcbGlow = vec3(0.0);
uniform vec3 pcbMaskOnSub, pcbMaskOnCu, pcbFinish, pcbFr4, pcbSilk;
uniform float pcbMaskRough, pcbMaskCoat, pcbFinishRough, pcbRelief, pcbGlare;
uniform vec3 pcbLevel;
// the softened copper: a coarser mip of the layer masks, or (close-up patch) a blurred copy
float pcbHeight(vec2 uv) { return pcbHeightOf(texture2D(pcbMask, uv), pcbUseSoftTex > 0.5 ? texture2D(pcbSoftTex, uv) : texture(pcbMask, uv, pcbSoft)); }
`;

export const FACE_MAP = /* glsl */`
// the board's face gives way to the close-up patch where that lies
if (pcbCutOn > 0.5 && all(greaterThan(vPcbXY, pcbCut.xy)) && all(lessThan(vPcbXY, pcbCut.zw))) discard;
vec2 pcbUv = (vPcbXY - pcbUvMin) / pcbUvSize;
vec2 pcbMUv = (vPcbXY - pcbMUvMin) / pcbMUvSize;
// PLANE (a level away from its combination is dropped before any other work)
{
  float ha = pcbHoleAlpha();
  if (ha <= 0.0) discard;
  diffuseColor.a = ha;
}
vec4 pcbM = texture2D(pcbMask, pcbMUv);
// the patch's texture carries the board outline in alpha
if (pcbPatch > 0.5 && pcbM.a < 0.5) discard;
float pcbCu = pcbM.r * pcbCuOn;
float pcbMaskA = pcbHasMask * pcbMaskOn * (1.0 - pcbM.g);
// silkscreen is printed on the soldermask: where the mask is open the ink is not applied
float pcbSilkA = pcbSilkOn * pcbSilkSide * pcbM.b * mix(1.0 - pcbHasMask * pcbMaskOn, 1.0, pcbMaskA);
vec3 pcbExposed = mix(pcbFr4, pcbFinish, pcbCu);
vec3 pcbCoated = mix(pcbMaskOnSub, pcbMaskOnCu, pcbCu);
vec3 pcbColor = mix(pcbExposed, pcbCoated, pcbMaskA);
pcbRough = mix(mix(0.65, pcbFinishRough, pcbCu), pcbMaskRough, pcbMaskA);
pcbMetal = (1.0 - pcbMaskA) * pcbCu;
pcbCoat = pcbMaskA * pcbMaskCoat * pcbGlare * 2.0;
pcbColor = mix(pcbColor, pcbSilk, pcbSilkA);
pcbRough = mix(pcbRough, 0.85, pcbSilkA);
pcbMetal *= 1.0 - pcbSilkA;
pcbCoat *= 1.0 - pcbSilkA;
// drawings and the selection, painted over everything; a net highlight dims the rest
pcbColor *= pcbDim;
if (pcbDecalOn > 0.5) {
  vec4 pcbD = texture2D(pcbDecal, pcbUv);
  pcbColor = mix(pcbColor, pcbD.rgb, pcbD.a);
  pcbRough = mix(pcbRough, 0.8, pcbD.a);
  pcbMetal *= 1.0 - pcbD.a;
  pcbCoat *= 1.0 - pcbD.a;
  pcbGlow = pcbD.rgb * pcbD.a * pcbDecalGlow;
}
diffuseColor.rgb *= pcbColor;
`;

export const FACE_NORMAL = /* glsl */`
{
  // height gradient in mm per mm, from central differences on the layer texture
  float hx = pcbHeight(pcbMUv + vec2(pcbMTexel.x, 0.0)) - pcbHeight(pcbMUv - vec2(pcbMTexel.x, 0.0));
  float hy = pcbHeight(pcbMUv + vec2(0.0, pcbMTexel.y)) - pcbHeight(pcbMUv - vec2(0.0, pcbMTexel.y));
  vec2 grad = vec2(hx / (2.0 * pcbMTexel.x * pcbMUvSize.x), hy / (2.0 * pcbMTexel.y * pcbMUvSize.y)) * pcbRelief;
  vec3 nObj = normalize(vec3(-grad, 1.0) * vec3(1.0, 1.0, pcbSide));
  normal = normalize((viewMatrix * vec4(pcbBoardRot * nObj, 0.0)).xyz);
}
`;

// One layer sheet of the exploded board: coverage from one channel of a
// layer texture (or solid), holes cut, one colour and finish.
export const SHEET_PARS = HOLE_PARS + /* glsl */`
uniform sampler2D pcbSheetTex;
uniform vec4 pcbChan;
uniform float pcbInvert, pcbSolid, pcbSheetRough, pcbSheetMetal, pcbSelOn, pcbDim, pcbDecalGlow, pcbFade;
uniform vec3 pcbSheetColor;
uniform sampler2D pcbSel;
vec3 pcbGlow = vec3(0.0);
`;
export const SHEET_MAP = /* glsl */`
vec2 pcbUv = (vPcbXY - pcbUvMin) / pcbUvSize;
{
  float a = pcbSolid > 0.5 ? 1.0 : dot(texture2D(pcbSheetTex, pcbUv), pcbChan);
  if (pcbInvert > 0.5) a = 1.0 - a;
  float cov = min(pcbHoleAlpha(), smoothstep(0.3, 0.7, a));
  if (cov <= 0.02) discard;
  // with nets highlighted, the soldermask and silkscreen sheets thin out so the copper under them shows
  diffuseColor.a = cov * mix(1.0, pcbDim * 0.6, pcbFade);
  vec3 pcbC = pcbSheetColor * pcbDim;
  pcbRough = pcbSheetRough; pcbMetal = pcbSheetMetal; pcbCoat = 0.0;
  // highlighted nets on a copper sheet, as on the board's faces
  if (pcbSelOn > 0.5) {
    vec4 pcbD = texture2D(pcbSel, pcbUv);
    pcbC = mix(pcbC, pcbD.rgb, pcbD.a);
    pcbRough = mix(pcbRough, 0.8, pcbD.a);
    pcbMetal *= 1.0 - pcbD.a;
    pcbGlow = pcbD.rgb * pcbD.a * pcbDecalGlow;
  }
  diffuseColor.rgb *= pcbC;
}
`;

export function patchShader(m, cacheKey, uniforms, pars, map, normal, extra = [], vert = null) {
  m.onBeforeCompile = sh => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vPcbXY;' + (vert ? vert.pars : ''))
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvPcbXY = position.xy;' + (vert ? vert.main : '') +
        // a panel's copies are instances of one copy: the board point is where this instance puts it
        '\n#ifdef USE_INSTANCING\nvPcbXY = (instanceMatrix * vec4(vPcbXY, 0.0, 1.0)).xy;\n#endif')
      .replace('#include <project_vertex>', '#include <project_vertex>\n' + (vert && vert.post || ''));
    // lights_physical_fragment is pulled in by an #include, so expand it before patching the clearcoat line
    const frag = sh.fragmentShader.replace('#include <lights_physical_fragment>', THREE.ShaderChunk.lights_physical_fragment);
    sh.fragmentShader = [
      ['#include <common>', '#include <common>\n' + pars],
      ['#include <map_fragment>', map],
      ['#include <roughnessmap_fragment>', 'float roughnessFactor = pcbRough;'],
      ['#include <metalnessmap_fragment>', 'float metalnessFactor = pcbMetal;'],
      ...(normal ? [['#include <normal_fragment_maps>', normal]] : []),
      ['material.clearcoat = clearcoat;', 'material.clearcoat = clearcoat * pcbCoat;'],
      ...extra,
    ].reduce((src, [from, to]) => {
      if (!src.includes(from)) throw new Error('3D view: three.js shader has no "' + from + '" to patch');
      return src.replace(from, to);
    }, frag);
  };
  m.customProgramCacheKey = () => cacheKey;
  return m;
}

// A level of the surface shows where the layers put its combination, read at
// full resolution as the walls are traced. Neighbouring levels overlap by a
// fraction of a pixel at their outline, under the wall: no ray can pass
// between a level, the wall and the next level.
export const PLANE_CLASS = /* glsl */`
{
  vec3 p = pcbPresence(textureLod(pcbMask, pcbMUv, 0.0));
  vec3 kMin = pcbClassOf(step(vec3(0.85), p)), kMax = pcbClassOf(step(vec3(0.15), p));
  if (any(lessThan(pcbLevel, kMin - 0.5)) || any(greaterThan(pcbLevel, kMax + 0.5))) discard;
}
`;
// Walls along the outlines (board3d's contour tracing): one unit tall, the
// region they bound on the side away from their normal. Each end is lifted to
// the level on its side; the wall is shaded as the region it bounds.
export const WALL_VERT = {
  pars: HEIGHT_PARS + /* glsl */`
uniform float pcbSide;
attribute float pcbStep;
float pcbBehind = 0.0;
vec3 pcbPAt(vec2 xy) { return step(0.5, pcbPresence(textureLod(pcbMask, (xy - pcbMUvMin) / pcbMUvSize, 0.0))); }
`,
  // A wall steps the layer it was traced from (pcbStep 0 copper, 1 coat, 2
  // ink) from absent to present, the other layers as they are half a pixel
  // inside (its top) and outside (its foot): read on the outline itself, a
  // layer whose edge lies there too (a mask opening the size of its pad) would
  // flip from vertex to vertex. A skirt (3) runs from the laminate up to the
  // surface inside it.
  main: /* glsl */`
{
  float e = pcbMTexel.x * pcbMUvSize.x;
  vec2 n = normal.xy;
  vec3 pIn = pcbPAt(position.xy - n * e), pOut = vec3(0.0);
  if (pcbStep < 2.5) {
    vec3 c = vec3(equal(vec3(pcbStep), vec3(0.0, 1.0, 2.0)));
    pIn = max(pcbPAt(position.xy - n * (0.5 * e)), c); pOut = pcbPAt(position.xy + n * (0.5 * e)) * (1.0 - c);
  }
  float hIn = pcbLevelHeight(pcbClassOf(pIn)), hOut = pcbStep > 2.5 ? 0.0 : pcbLevelHeight(pcbClassOf(pOut));
  // the side of a step is the higher region's: where this wall's own region is
  // the lower one (its edge shared with another layer's, as a pad's with its
  // mask opening), it takes the look of the other side, and stands a hair
  // behind the wall of that layer in the same place, which shows instead
  float lookSide = hIn < hOut ? -1.0 : 1.0;
  pcbBehind = 1.0 - step(0.0, lookSide);
  transformed.z = pcbSide * (position.z > 0.5 ? hIn : hOut);
  vPcbXY = position.xy - n * (0.5 * e * lookSide);
}
`,
  post: /* glsl */`gl_Position.z += pcbBehind * 2e-5 * gl_Position.w;`,
};
export const GLOW = [['#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += pcbGlow;']];
