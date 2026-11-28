import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, Group, Mesh, NormalBlending, PerspectiveCamera, Plane,
  PlaneGeometry, Points, Raycaster, Scene, ShaderMaterial, Vector2, Vector3, WebGLRenderer,
} from "three";
import { DUR } from "@starterkit/ui/motion";
import { DAYBREAK, hexToRgb, planDaybreak } from "./daybreak-plan";

/**
 * The sign-in backdrop, full bleed: "Daybreak". A halftone dot floor; the logo's sun stands over it with a soft halo,
 * and a road of warm dots runs from under the sun down the middle of the page, between the headline and the form.
 * Four teams sit on the floor there, each a dotted ring around a small sun. People keep arriving from the page's sides
 * in the sun's colour, take a place on a ring, are linked to its centre (small pulses of activity run along the
 * links), and after a while leave in grey. Every motion is periodic and every person is away where their loop wraps,
 * so the loop has no seam. The floor lifts under the pointer. The text keeps its scrim (`.auth-scrim`).
 *
 * Plain Three.js, loaded on demand by `auth-backdrop.tsx` (never in first-load JS). Decoration only: the people are
 * made up (`daybreak-plan.ts`), no data, no network, no text. The scene's own clock (`DAYBREAK`, the shader constants
 * below) is its timing, not UI motion; the load build-up uses the motion tokens.
 */

export type FieldColors = { ink: string; sun: string; idle: string; dark: boolean };
export type DaybreakField = { setColors: (c: FieldColors) => void; dispose: () => void };
/** Where the logo's own sun is on screen; the scene's sun lifts off it. */
export type SunSource = () => DOMRect | null;
/** Where the scene's sun is drawn, in the canvas's CSS pixels: its centre and diameter. */
export type SunSpot = { x: number; y: number; d: number };

const D = DAYBREAK;
const LEAVE = D.walkIn + D.stay;
const GONE = LEAVE + D.walkOut;
/** Height a person walks at, at the top of their step. */
const STRIDE = 0.45;
/** Where the sun stands on screen (normalised device coordinates) and its drawn diameter in CSS pixels. */
const SUN_DESK = { x: -0.04, y: 0.66, px: 64 };
const SUN_PHONE = { x: 0, y: 0.7, px: 44 };
/** The sun plane's size in world units and the disc's radius as a share of it. */
const SUN_PLANE = 9;
const SUN_DISC = 0.042;
/** On load the sun waits a moment on the logo, then travels to its spot; its road comes up as it arrives (seconds). */
const SUN_WAIT = 0.6;
const SUN_TRAVEL = 2.6;
/** How far along the view ray the sun is drawn: any distance works (no depth test); the scale follows. */
const SUN_DIST = 16;

const GLSL_COMMON = /* glsl */ `
  float smooth01(float x) { x = clamp(x, 0.0, 1.0); return x * x * (3.0 - 2.0 * x); }
  float tauOf(float clock, float offset) { return mod(clock + offset, ${D.cycle.toFixed(1)}); }
`;

const FLOOR_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uRise;
  uniform float uSize;
  uniform vec2 uSunXZ;
  uniform float uArrive;
  uniform vec3 uPointer;
  attribute float aRand;
  varying float vWarm;
  varying float vLift;
  varying float vAlpha;
  void main() {
    vec2 p = position.xz;
    float r = length(p);
    float reveal = clamp(uRise * 2.4 - r / 14.0 - aRand * 0.3, 0.0, 1.0);
    reveal = 1.0 - pow(1.0 - reveal, 3.0);
    // The sun's road: narrow at the sun, widening toward the viewer, and a pool of light under the sun.
    vec2 q = p - uSunXZ;
    float ahead = max(q.y, 0.0);
    float road = exp(-q.x * q.x / (0.25 + 0.07 * ahead)) * exp(-ahead * 0.07) * step(-1.0, q.y);
    float pool = exp(-dot(q, q) * 0.1);
    // The road breathes: a slow swell of light runs down it, periodic, so no seam.
    float swell = 0.82 + 0.18 * sin(ahead * 0.9 - uTime * 0.7);
    float warm = clamp((road * 0.9 * swell + pool * 0.8), 0.0, 1.0) * uArrive;
    float pd = distance(p, uPointer.xy);
    float lift = exp(-pd * pd * 0.5) * uPointer.z;
    float wave = 0.16 * sin(p.x * 0.24 + uTime * 0.3) * cos(p.y * 0.28 - uTime * 0.22);
    float h = wave + lift * 0.6 + (1.0 - reveal) * (1.0 + aRand * 4.0);
    vec4 mv = modelViewMatrix * vec4(p.x, h, p.y, 1.0);
    gl_Position = projectionMatrix * mv;
    vWarm = warm;
    vLift = lift;
    vAlpha = reveal * (0.44 + 0.3 * warm) * smoothstep(30.0, 9.0, r);
    gl_PointSize = uSize * 0.75 * (1.0 + warm * 0.45 + lift * 0.6) * (16.0 / -mv.z);
  }
`;
const FLOOR_FRAGMENT = /* glsl */ `
  uniform vec3 uInk;
  uniform vec3 uSun;
  uniform float uOpacity;
  varying float vWarm;
  varying float vLift;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float edge = 1.0 - smoothstep(0.3, 0.5, d);
    vec3 col = mix(uInk, uSun, clamp(vWarm * 1.4, 0.0, 1.0));
    float a = edge * vAlpha * uOpacity * 0.5 * (1.0 + vWarm * 1.2 + vLift * 0.8);
    if (a < 0.01) discard;
    gl_FragColor = vec4(col, min(a, 1.0));
  }
`;

/** The sun: a solid disc and a soft halo, on a plane facing the camera. */
const SUN_VERTEX = /* glsl */ `
  varying vec2 vUv;
  void main() { vUv = uv - 0.5; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }
`;
const SUN_FRAGMENT = /* glsl */ `
  uniform vec3 uSun;
  uniform float uRise;
  uniform float uOpacity;
  uniform float uHalo;
  uniform float uArrive;
  varying vec2 vUv;
  void main() {
    float d = length(vUv);
    float R = ${SUN_DISC.toFixed(3)};
    float disc = 1.0 - smoothstep(R - 0.003, R + 0.002, d);
    // The halo reaches zero before the plane's edge, so no box shows.
    float halo = (exp(-d * d * 60.0) * 0.5 + exp(-d * d * 9.0) * 0.22) * (1.0 - smoothstep(0.3, 0.5, d));
    float a = (disc + halo * uHalo * uArrive * (1.0 - disc)) * uOpacity;
    if (a < 0.005) discard;
    gl_FragColor = vec4(uSun, min(a, 1.0));
  }
`;

const PERSON_VERTEX = /* glsl */ `
  uniform float uClock;
  uniform float uRise;
  uniform float uSize;
  attribute vec2 aFrom;
  attribute vec2 aSlot;
  attribute vec2 aTo;
  attribute float aOffset;
  varying float vArrive;
  varying float vLeave;
  varying float vFresh;
  varying float vAlpha;
  ${GLSL_COMMON}
  void main() {
    float tau = tauOf(uClock, aOffset);
    float kIn = smooth01(tau / ${D.walkIn.toFixed(1)});
    float kOut = smooth01((tau - ${LEAVE.toFixed(1)}) / ${D.walkOut.toFixed(1)});
    float leaving = step(${LEAVE.toFixed(1)}, tau);
    vec2 p = mix(mix(aFrom, aSlot, kIn), mix(aSlot, aTo, kOut), leaving);
    float walking = mix(sin(3.1416 * kIn), sin(3.1416 * kOut), leaving);
    float y = 0.1 + ${STRIDE.toFixed(2)} * walking + 0.03 * sin(uClock * 1.6 + aOffset);
    vec4 mv = modelViewMatrix * vec4(p.x, y, p.y, 1.0);
    gl_Position = projectionMatrix * mv;
    vArrive = 1.0 - smoothstep(${(D.walkIn - 0.6).toFixed(1)}, ${D.walkIn.toFixed(1)}, tau);
    vLeave = leaving;
    vFresh = step(${D.walkIn.toFixed(1)}, tau) * (1.0 - leaving) * exp(-max(tau - ${D.walkIn.toFixed(1)}, 0.0) * 1.3);
    float present = smoothstep(0.0, 1.0, tau) * (1.0 - smoothstep(${(GONE - 1).toFixed(1)}, ${GONE.toFixed(1)}, tau));
    vAlpha = present * clamp(uRise * 2.0 - 0.6, 0.0, 1.0);
    gl_PointSize = uSize * 2.4 * (1.0 + vFresh * 0.6) * (16.0 / -mv.z);
  }
`;
const PERSON_FRAGMENT = /* glsl */ `
  uniform vec3 uInk;
  uniform vec3 uSun;
  uniform vec3 uIdle;
  uniform float uOpacity;
  varying float vArrive;
  varying float vLeave;
  varying float vFresh;
  varying float vAlpha;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float edge = 1.0 - smoothstep(0.32, 0.5, d);
    // Arriving in the sun's colour, ink while they stay, grey on the way out.
    vec3 col = mix(uInk, uSun, clamp(vArrive + vFresh, 0.0, 1.0));
    col = mix(col, uIdle, vLeave);
    float a = edge * vAlpha * uOpacity * (1.0 - vLeave * 0.35);
    if (a < 0.01) discard;
    gl_FragColor = vec4(col, min(a, 1.0));
  }
`;

/**
 * Links (aKind 0) and team rings (aKind 1), drawn as round beads (WebGL lines are 1 px). aT runs 0→1 along the line;
 * a link follows its person's loop (aOffset): drawn on arrival, gone as they leave, with a pulse running along it.
 */
const BEAD_VERTEX = /* glsl */ `
  uniform float uClock;
  uniform float uRise;
  uniform float uSize;
  attribute float aT;
  attribute float aKind;
  attribute float aOffset;
  attribute float aPulse;
  varying float vA;
  varying float vHot;
  ${GLSL_COMMON}
  void main() {
    float tau = tauOf(uClock, aOffset);
    float drawn = clamp((tau - ${D.walkIn.toFixed(1)}) / 0.6, 0.0, 1.0);
    float gone = clamp((tau - ${LEAVE.toFixed(1)}) / 0.5, 0.0, 1.0);
    float link = step(aT, drawn) * (1.0 - gone);
    vA = mix(link, 1.0, aKind) * clamp(uRise * 2.0 - 0.6, 0.0, 1.0);
    float phase = fract((tau - ${D.walkIn.toFixed(1)}) / 3.4 + aPulse);
    float run = (aT - phase) * 7.0;
    vHot = exp(-run * run) * step(1.0, drawn) * (1.0 - gone) * (1.0 - aKind);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSize * (0.75 + vHot * 0.9) * (16.0 / -mv.z);
  }
`;
const BEAD_FRAGMENT = /* glsl */ `
  uniform vec3 uInk;
  uniform vec3 uSun;
  uniform float uOpacity;
  varying float vA;
  varying float vHot;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float a = (1.0 - smoothstep(0.3, 0.5, d)) * vA * uOpacity * (0.32 + vHot * 0.68);
    if (a < 0.01) discard;
    gl_FragColor = vec4(mix(uInk, uSun, clamp(vHot * 1.5, 0.0, 1.0)), min(a, 1.0));
  }
`;

/** A team's centre: a small sun-coloured dot with a soft halo. */
const HUB_VERTEX = /* glsl */ `
  uniform float uTime;
  uniform float uRise;
  uniform float uSize;
  varying float vA;
  void main() {
    vA = clamp(uRise * 2.0 - 0.6, 0.0, 1.0);
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mv;
    gl_PointSize = uSize * 3.4 * (1.0 + 0.06 * sin(uTime * 1.8 + position.x * 3.0)) * (16.0 / -mv.z);
  }
`;
const HUB_FRAGMENT = /* glsl */ `
  uniform vec3 uSun;
  uniform float uOpacity;
  varying float vA;
  void main() {
    float d = length(gl_PointCoord - 0.5);
    float core = 1.0 - smoothstep(0.22, 0.3, d);
    float halo = exp(-d * d * 30.0) * 0.45;
    float a = (core + halo) * vA * uOpacity;
    if (a < 0.01) discard;
    gl_FragColor = vec4(uSun, min(a, 1.0));
  }
`;

const rise01 = (x: number) => 1 - (1 - x) ** 3;

export function createDaybreakField(canvas: HTMLCanvasElement, { reduced, colors, sunFrom, onSun }: { reduced: boolean; colors: FieldColors; sunFrom?: SunSource; onSun?: (s: SunSpot) => void }): DaybreakField {
  const renderer = new WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
  renderer.setClearColor(0x000000, 0);
  const scene = new Scene();
  const camera = new PerspectiveCamera(34, 1, 0.1, 120);
  const field = new Group();
  scene.add(field);
  const people = planDaybreak();

  const sunXZ = new Vector2(0, -5);
  const pointer = new Vector3();
  const shared = {
    uTime: { value: 0 },
    uClock: { value: 0 },
    uRise: { value: reduced ? 1 : 0 },
    uSize: { value: 3 },
    uSunXZ: { value: sunXZ },
    uPointer: { value: pointer },
    uHalo: { value: 1 },
    uArrive: { value: reduced ? 1 : 0 },
    uInk: { value: new Color() },
    uSun: { value: new Color() },
    uIdle: { value: new Color() },
    uOpacity: { value: 1 },
  };
  const material = (vertexShader: string, fragmentShader: string) =>
    new ShaderMaterial({ uniforms: shared, vertexShader, fragmentShader, transparent: true, depthWrite: false, depthTest: false });
  const geometry = (attrs: Record<string, [Float32Array, number]>) => {
    const g = new BufferGeometry();
    for (const [name, [data, size]] of Object.entries(attrs)) g.setAttribute(name, new BufferAttribute(data, size));
    return g;
  };
  const points = (g: BufferGeometry, m: ShaderMaterial, order: number) => {
    const p = new Points(g, m);
    p.frustumCulled = false;
    p.renderOrder = order;
    return p;
  };
  const rand = (() => { let s = 71; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();

  // The sun first, so the floor's dots pass in front of its halo.
  const sunGeo = new PlaneGeometry(SUN_PLANE, SUN_PLANE);
  const sunMat = material(SUN_VERTEX, SUN_FRAGMENT);
  const sun = new Mesh(sunGeo, sunMat);
  sun.renderOrder = -1;
  sun.frustumCulled = false;
  scene.add(sun);

  // The halftone floor over the whole page.
  const GAP = canvas.clientWidth < 768 ? 0.5 : 0.4;
  const floorPts: number[] = [];
  for (let x = -30; x <= 30; x += GAP) for (let z = -20; z <= 20; z += GAP) floorPts.push(x + GAP / 2, 0, z + GAP / 2);
  const floorGeo = geometry({ position: [new Float32Array(floorPts), 3], aRand: [Float32Array.from({ length: floorPts.length / 3 }, rand), 1] });
  const floorMat = material(FLOOR_VERTEX, FLOOR_FRAGMENT);
  field.add(points(floorGeo, floorMat, 0));

  // Links from each member to their team's centre, and each team's ring, as beads.
  const beadPos: number[] = [], beadT: number[] = [], beadKind: number[] = [], beadOffset: number[] = [], beadPulse: number[] = [];
  const bead = (x: number, z: number, t: number, kind: number, offset: number, pulse: number) => {
    beadPos.push(x, 0.12, z); beadT.push(t); beadKind.push(kind); beadOffset.push(offset); beadPulse.push(pulse);
  };
  for (const p of people) {
    const [hx, hz] = D.hubs[p.team]!;
    const n = 7;
    for (let k = 1; k < n; k++) bead(hx + (p.slot[0] - hx) * (k / n), hz + (p.slot[1] - hz) * (k / n), k / n, 0, p.offset, p.pulse);
  }
  D.hubs.forEach(([hx, hz]) => {
    const n = 44;
    const r = D.ring * 1.55;
    for (let k = 0; k < n; k++) bead(hx + Math.cos((k / n) * Math.PI * 2) * r, hz + Math.sin((k / n) * Math.PI * 2) * r, k / n, 1, 0, 0);
  });
  const beadGeo = geometry({
    position: [new Float32Array(beadPos), 3],
    aT: [new Float32Array(beadT), 1],
    aKind: [new Float32Array(beadKind), 1],
    aOffset: [new Float32Array(beadOffset), 1],
    aPulse: [new Float32Array(beadPulse), 1],
  });
  const beadMat = material(BEAD_VERTEX, BEAD_FRAGMENT);
  field.add(points(beadGeo, beadMat, 1));

  const hubGeo = geometry({ position: [Float32Array.from(D.hubs.flatMap(([x, z]) => [x, 0.14, z])), 3] });
  const hubMat = material(HUB_VERTEX, HUB_FRAGMENT);
  field.add(points(hubGeo, hubMat, 2));

  // People: every position is worked out in the shader from the plan.
  const at = (pick: (p: (typeof people)[number]) => readonly number[], size: number): [Float32Array, number] =>
    [Float32Array.from(people.flatMap((p) => [...pick(p)])), size];
  const personGeo = geometry({
    position: [new Float32Array(people.length * 3), 3],
    aFrom: at((p) => p.from, 2),
    aSlot: at((p) => p.slot, 2),
    aTo: at((p) => p.to, 2),
    aOffset: at((p) => [p.offset], 1),
  });
  const personMat = material(PERSON_VERTEX, PERSON_FRAGMENT);
  field.add(points(personGeo, personMat, 3));

  const materials = [sunMat, floorMat, beadMat, hubMat, personMat];
  const tint = (c: Color, value: string) => { const rgb = hexToRgb(value); if (rgb) c.setRGB(...rgb); };
  let dark = false;
  let narrow = false;
  /** On a light page, and over a phone's header, a smaller halo keeps the sheet white around the text. */
  function setHalo() {
    shared.uHalo.value = (dark ? 1 : 0.7) * (narrow ? 0.7 : 1);
  }
  function setColors(c: FieldColors) {
    // Raw token values: these shaders write their colour as given, so the screen shows the token itself.
    tint(shared.uInk.value, c.ink);
    tint(shared.uSun.value, c.sun);
    tint(shared.uIdle.value, c.idle);
    shared.uOpacity.value = c.dark ? 0.9 : 1;
    dark = c.dark;
    setHalo();
    for (const m of materials) {
      m.blending = c.dark ? AdditiveBlending : NormalBlending;
      m.needsUpdate = true;
    }
    if (reduced) draw();
  }

  // The sun's spot on the floor: the ground under the sun's screen position, so its road starts under it.
  const ray = new Raycaster();
  const ground = new Plane(new Vector3(0, 1, 0), 0);
  const ndc = new Vector2();
  const sunHit = new Vector3();
  const local = new Vector3();
  const from = { x: 0, y: 0, px: 0 };
  const to = { x: 0, y: 0, px: 0 };
  let viewH = 1;
  let viewW = 1;
  let travel = reduced ? 1 : 0;
  const inOut = (k: number) => (k < 0.5 ? 4 * k * k * k : 1 - (-2 * k + 2) ** 3 / 2);

  /** The sun at k of its trip from the logo (0) to its spot (1): along a shallow arc, growing as it goes. */
  function placeSun(k: number) {
    const e = inOut(k);
    const arc = Math.sin(Math.PI * e) * 0.06;
    ndc.set(from.x + (to.x - from.x) * e, from.y + (to.y - from.y) * e + arc);
    ray.setFromCamera(ndc, camera);
    sun.position.copy(ray.ray.origin).addScaledVector(ray.ray.direction, SUN_DIST);
    sun.quaternion.copy(camera.quaternion);
    // Scale the plane so the disc is px across on screen at its distance.
    const px = from.px + (to.px - from.px) * e;
    const worldPerPx = (2 * SUN_DIST * Math.tan((camera.fov * Math.PI) / 360)) / viewH;
    sun.scale.setScalar((px * worldPerPx) / (2 * SUN_DISC * SUN_PLANE));
    shared.uArrive.value = e;
    onSun?.({ x: ((ndc.x + 1) / 2) * viewW, y: ((1 - ndc.y) / 2) * viewH, d: px });
  }

  /** The teams sit between the headline and the form; on a phone, in the space under the form. */
  function resize() {
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (!w || !h) return;
    narrow = w < 768;
    setHalo();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, narrow ? 1.5 : 2));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    const back = camera.aspect < 1 ? Math.max(1.3, 0.9 / camera.aspect) : w < 1280 ? 1.15 : 1;
    camera.position.set(0, 8.5 * back, 10.5 * back);
    camera.lookAt(0, 0, 0.4);
    // The gap between the headline and the form sits a little left of the page's middle.
    const cx = narrow ? w * 0.5 : w * 0.48;
    const cy = narrow ? h * 0.8 : h * 0.56;
    camera.setViewOffset(w, h, w / 2 - cx, h / 2 - cy, w, h);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    shared.uSize.value = 3.2 * renderer.getPixelRatio() * (narrow ? 1.1 : 1);
    const spot = narrow ? SUN_PHONE : SUN_DESK;
    to.x = spot.x; to.y = spot.y; to.px = spot.px;
    ray.setFromCamera(ndc.set(spot.x, spot.y), camera);
    if (!ray.ray.intersectPlane(ground, sunHit)) sunHit.set(0, 0, -5);
    // Where the logo's sun is, in the same coordinates; without it the sun starts where it ends.
    const r = sunFrom?.();
    const box = canvas.getBoundingClientRect();
    if (r && r.width) {
      from.x = ((r.left + r.width / 2 - box.left) / w) * 2 - 1;
      from.y = -((r.top + r.height / 2 - box.top) / h) * 2 + 1;
      from.px = r.width;
    } else Object.assign(from, to);
    viewH = h;
    viewW = w;
    placeSun(travel);
    placeSunOnFloor();
    if (reduced) draw();
  }

  /** The floor turns a little with the pointer: keep the road's start under the sun in the floor's own frame. */
  function placeSunOnFloor() {
    local.copy(sunHit);
    field.worldToLocal(local);
    sunXZ.set(local.x, local.z);
  }

  // The pointer, on the ground plane in the field's own frame.
  const pointerNdc = new Vector2();
  const hit = new Vector3();
  const target = new Vector3();
  let pointerSeen = 0;
  function onPointer(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    pointerNdc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    ray.setFromCamera(pointerNdc, camera);
    if (ray.ray.intersectPlane(ground, hit)) {
      field.worldToLocal(hit);
      target.set(hit.x, hit.z, 1);
    }
    pointerSeen = performance.now();
  }

  function draw() {
    renderer.render(scene, camera);
  }

  let frame = 0;
  let start = 0;
  let hiddenAt = 0;
  let turn = 0;
  // The build-up uses motion tokens: one flash plus two tweens.
  const riseSeconds = DUR.flash + DUR.tween + DUR.tween;
  function tick(now: number) {
    if (!start) start = now;
    const t = (now - start) / 1000;
    shared.uTime.value = t;
    shared.uClock.value = t % D.cycle;
    shared.uRise.value = rise01(Math.min(1, t / riseSeconds));
    if (travel < 1) {
      travel = Math.min(1, Math.max(0, (t - SUN_WAIT) / SUN_TRAVEL));
      placeSun(travel);
    }
    if (now - pointerSeen > 2500) target.z = 0;
    pointer.x += (target.x - pointer.x) * 0.1;
    pointer.y += (target.y - pointer.y) * 0.1;
    pointer.z += (target.z - pointer.z) * 0.06;
    turn += (pointerNdc.x * 0.08 - turn) * 0.03;
    field.rotation.y = Math.sin(t * 0.06) * 0.05 + turn;
    field.rotation.x = -pointerNdc.y * 0.025;
    field.updateMatrixWorld();
    placeSunOnFloor();
    draw();
    frame = requestAnimationFrame(tick);
  }
  // A hidden tab stops the loop; the clock resumes where it stopped.
  function onVisibility() {
    if (document.hidden) {
      cancelAnimationFrame(frame);
      frame = 0;
      hiddenAt = performance.now();
    } else if (!frame) {
      if (start) start += performance.now() - hiddenAt;
      frame = requestAnimationFrame(tick);
    }
  }

  setColors(colors);
  const ro = new ResizeObserver(resize);
  ro.observe(canvas);
  resize();
  if (reduced) {
    // One still frame: most places filled.
    shared.uTime.value = 4;
    shared.uClock.value = 12;
    draw();
  } else {
    window.addEventListener("pointermove", onPointer, { passive: true });
    document.addEventListener("visibilitychange", onVisibility);
    if (!document.hidden) frame = requestAnimationFrame(tick);
    else hiddenAt = performance.now();
  }

  return {
    setColors,
    dispose() {
      cancelAnimationFrame(frame);
      ro.disconnect();
      window.removeEventListener("pointermove", onPointer);
      document.removeEventListener("visibilitychange", onVisibility);
      for (const g of [sunGeo, floorGeo, beadGeo, hubGeo, personGeo]) g.dispose();
      for (const m of materials) m.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
    },
  };
}
