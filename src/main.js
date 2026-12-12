import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { Rig, buildPose, lerpPose, DRIVERS, JOINT_TYPES, driverLabel, DEG } from './rig.js';
import { PropSet } from './props.js';
import { PRESETS, PRESET_BY_ID, PRESET_GROUPS } from './presets.js';
import { evaluate, ZONE_INSTANCES, zoneLabel, scoreWord } from './stress.js';
import { hotspotsFrom, paintBody, Nerves, heatCss } from './overlays.js';
import { REGIONS, REGION_BY_ID, EXERCISES, EXERCISE_BY_ID, RED_FLAGS } from './exercises.js';
import { $, h } from './dom.js';
import { initTrack, reportSection, renderPip, onScanCleared, addBlobs, trackState } from './track.js';
import { openCoach, coachModel } from './coach.js';
const pct = (v) => `${Math.round(v * 100)}%`;
const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

// ---------------------------------------------------------------------------
// Scene
// ---------------------------------------------------------------------------
const stage = $('#stage');
const canvas = $('#scene');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.outputColorSpace = THREE.SRGBColorSpace;
const scene = new THREE.Scene();
scene.background = new THREE.Color('#e6ebe7');
scene.fog = new THREE.Fog('#e6ebe7', 7, 16);
const camera = new THREE.PerspectiveCamera(38, 1, 0.05, 50);
camera.position.set(2.2, 1.6, 2.8);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.09;
controls.target.set(0, 0.8, 0);
controls.minDistance = 0.6;
controls.maxDistance = 7;
controls.maxPolarAngle = Math.PI * 0.95;

scene.add(new THREE.HemisphereLight('#ffffff', '#aab8b2', 1.25));
const key = new THREE.DirectionalLight('#fffaf2', 1.7);
key.position.set(2.4, 4.2, 3.0);
key.castShadow = true;
key.shadow.mapSize.set(2048, 2048);
Object.assign(key.shadow.camera, { left: -2.2, right: 2.2, top: 2.6, bottom: -1.6, near: 0.5, far: 12 });
key.shadow.bias = -0.0004;
key.shadow.normalBias = 0.02;
scene.add(key);
const rim = new THREE.DirectionalLight('#dfeee9', 0.55);
rim.position.set(-3, 2.5, -2.5);
scene.add(rim);

const floor = new THREE.Mesh(new THREE.CircleGeometry(6, 64), new THREE.MeshStandardMaterial({ color: '#dde4df', roughness: 1 }));
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);
const grid = new THREE.GridHelper(8, 32, '#c4cec8', '#cfd8d3');
grid.position.y = 0.001;
grid.material.transparent = true;
grid.material.opacity = 0.55;
scene.add(grid);

const rig = new Rig();
scene.add(rig.group);
// Translucent "ghost" of an earlier check-in, drawn over the current figure
const ghost = new Rig();
ghost.setHandles(false);
ghost.skinMat.vertexColors = false;
ghost.skinMat.color.set('#5a78c8');
ghost.skinMat.transparent = true;
ghost.skinMat.opacity = 0.3;
ghost.skinMat.depthWrite = false;
for (const m of ghost.meshes) { m.castShadow = false; m.receiveShadow = false; m.renderOrder = 2; }
ghost.group.visible = false;
scene.add(ghost.group);
const props = new PropSet(scene, rig);
const nerveScene = new THREE.Scene();
const nerves = new Nerves(nerveScene, rig);
const depthOnly = new THREE.MeshBasicMaterial({ colorWrite: false });
// Nerves are visible through the body (x-ray style) but hidden behind furniture:
// draw the scene, then reset depth to furniture-only, then draw nerves.
function renderAll() {
  renderer.render(scene, camera);
  if (!S.layers.nerves) return;
  renderer.autoClear = false;
  renderer.shadowMap.autoUpdate = false;
  renderer.clearDepth();
  rig.group.visible = false;
  const ghostOn = ghost.group.visible;
  ghost.group.visible = false;
  const bg = scene.background, fog = scene.fog;
  scene.background = null; scene.fog = null; scene.overrideMaterial = depthOnly;
  renderer.render(scene, camera);
  scene.overrideMaterial = null; scene.background = bg; scene.fog = fog;
  rig.group.visible = true;
  ghost.group.visible = ghostOn;
  renderer.render(nerveScene, camera);
  renderer.shadowMap.autoUpdate = true;
  renderer.autoClear = true;
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const S = {
  tab: 'postures',
  preset: null,          // preset object
  custom: false,
  ctx: {},
  minutes: null,
  results: null,
  layers: { heat: true, nerves: true, xray: false, labels: true, handles: false },
  selected: null,        // driver key in pose editor
  symmetric: false,
  regions: new Set(),
  painSpots: [],
  openZone: null,
  anim: null,            // pose transition
  ex: null,              // exercise playback
  view: '34',
  dirty: true,
  scan: null,            // photo scan on stage (see track.js)
};

// ---------------------------------------------------------------------------
// Grounding: rest the lowest point of the body on a surface
// ---------------------------------------------------------------------------
const gv = new THREE.Vector3();
function lowestY() {
  let min = Infinity;
  for (const m of rig.meshes) {
    const p = m.geometry.attributes.position;
    const mw = m.matrixWorld;
    for (let i = 0; i < p.count; i += 3) {
      gv.fromBufferAttribute(p, i).applyMatrix4(mw);
      if (gv.y < min) min = gv.y;
    }
  }
  return min;
}
function groundTo(level) {
  rig.group.updateMatrixWorld(true);
  const d = level - lowestY() - 0.004;
  rig.joints.root.position.y += d;
  rig.group.updateMatrixWorld(true);
  rig.pose.root.p = rig.joints.root.position.toArray();
}
// Rest the pelvis on a seat surface
function seatTo(level) {
  rig.group.updateMatrixWorld(true);
  let min = Infinity;
  for (const m of rig.meshes) {
    if (m.userData.joint !== 'root') continue;
    const p = m.geometry.attributes.position;
    for (let i = 0; i < p.count; i += 2) { gv.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); if (gv.y < min) min = gv.y; }
  }
  rig.joints.root.position.y += level - 0.012 - min;
  rig.group.updateMatrixWorld(true);
  rig.pose.root.p = rig.joints.root.position.toArray();
}
// Lowest point of one foot
function footMin(side) {
  let min = Infinity;
  for (const m of rig.meshes) {
    if (m.userData.joint !== `ankle_${side}`) continue;
    const p = m.geometry.attributes.position;
    for (let i = 0; i < p.count; i += 2) { gv.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); if (gv.y < min) min = gv.y; }
  }
  return min;
}
// Bend the knees (and flatten the ankles) so the feet rest on a surface; pelvis stays put
function solveKnee(s, level) {
  const k0 = rig.pose[`knee_${s}`]?.flex || 0;
  let best = k0, bestErr = Infinity;
  for (let d = 0; d <= 80; d += 1) {
    for (const k of d ? [k0 + d, k0 - d] : [k0]) {
      if (k < 0 || k > 150) continue;
      rig.pose[`knee_${s}`] = { ...rig.pose[`knee_${s}`], flex: k };
      rig.applyPose(rig.pose);
      const err = Math.abs(footMin(s) - level);
      if (err < bestErr) { bestErr = err; best = k; }
    }
    if (bestErr < 0.004) break;
  }
  rig.pose[`knee_${s}`] = { ...rig.pose[`knee_${s}`], flex: best };
  rig.applyPose(rig.pose);
}
function flattenFoot(s) {
  let best = 0, bestErr = Infinity;
  for (let a = -35; a <= 25; a += 1) {
    rig.pose[`ankle_${s}`] = { ...rig.pose[`ankle_${s}`], flex: a };
    rig.applyPose(rig.pose);
    const err = Math.abs(rig.worldPos(`ankle_${s}`, [0, -0.076, 0]).y - rig.worldPos(`ankle_${s}`, [0, -0.07, 0.17]).y);
    if (err < bestErr) { bestErr = err; best = a; }
  }
  rig.pose[`ankle_${s}`] = { ...rig.pose[`ankle_${s}`], flex: best };
  rig.applyPose(rig.pose);
}
function feetTo(level, skip = [], flat = true) {
  for (const s of ['l', 'r']) {
    if (skip.includes(s)) continue;
    solveKnee(s, level);
    if (!flat) continue;
    flattenFoot(s);
    solveKnee(s, level);
  }
}
// Resolve a pose so its root height respects the ground or seat (used before tweening)
function resolvePose(pose, ground, seat, feet, feetSkip, feetFlat = true) {
  if (ground == null && seat == null) return pose;
  const prev = rig.pose;
  rig.applyPose(JSON.parse(JSON.stringify(pose)));
  if (seat != null) { seatTo(seat); if (feet != null) feetTo(feet, feetSkip, feetFlat); } else groundTo(ground);
  pose = rig.pose;
  const out = JSON.parse(JSON.stringify(pose));
  out.root.p = rig.joints.root.position.toArray();
  rig.applyPose(prev);
  return out;
}

// ---------------------------------------------------------------------------
// Pose control
// ---------------------------------------------------------------------------
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
function tweenTo(target, dur = 1.1, onDone) {
  const from = JSON.parse(JSON.stringify(rig.pose));
  if (reduceMotion || dur <= 0) { rig.applyPose(target); S.dirty = true; onDone && onDone(); return; }
  S.anim = { from, to: target, t: 0, dur, onDone };
}

function loadPreset(id, { instant = false, keepCamera = false } = {}) {
  const p = PRESET_BY_ID[id];
  if (!p) return;
  stopExercise(false);
  clearScan(true);
  S.preset = p;
  S.custom = false;
  S.ctx = { ...(p.ctx || {}) };
  S.minutes = null;
  S.openZone = null;
  props.set(p.props || []);
  const pose = resolvePose(buildPose(p.pose), p.ground, p.seat, p.feet, p.feetSkip, p.feetFlat !== false);
  tweenTo(pose, instant ? 0 : 1.1);
  if (!keepCamera) frameCamera(pose, instant);
  try { history.replaceState(null, '', '#' + id.replace(/_/g, '-')); } catch (e) { /* sandboxed */ }
  renderPresetList();
  renderReport(true);
  S.dirty = true;
}

// ---------------------------------------------------------------------------
// Exercises
// ---------------------------------------------------------------------------
function playExercise(id) {
  const ex = EXERCISE_BY_ID[id];
  if (!ex) return;
  S.anim = null;
  const base = buildPose(ex.base);
  const keys = ex.keys.map((k) => {
    const merged = buildPose(k.pose, base);
    if (k.pose.root) merged.root = { ...base.root, ...k.pose.root };
    return { pose: resolvePose(merged, ex.ground, ex.seat, ex.feet), hold: k.hold ?? 0.8, move: k.move ?? 1.1 };
  });
  props.set(ex.props || []);
  S.ex = { ex, keys, i: 0, phase: 'move', t: 0, from: JSON.parse(JSON.stringify(rig.pose)) };
  S.exReported = false;
  S.ctx = { backSupport: true };
  frameCamera(keys[keys.length - 1].pose, false, ex.view);
  $('#exBanner').hidden = false;
  stage.classList.add('exercising');
  $('#stageHint').hidden = true;
  $('#exName').textContent = ex.name;
  $('#exDose').textContent = ex.dose;
  $('#exCoach').textContent = coachModel(ex, keys.map((k) => k.pose)).mode === 'hold' ? 'Time holds' : 'Count reps';
  renderPain();
  renderReport(true);
}
let coach = null;
function startCoach(opts = {}) {
  if (!S.ex || coach) return null;
  S.coachPause = !opts.source;
  coach = openCoach(S.ex.ex, S.ex.keys.map((k) => k.pose), { ...opts, onClose: () => { coach = null; S.coachPause = false; S.dirty = true; } });
  return coach;
}
function stopExercise(restore = true) {
  if (!S.ex) return;
  S.ex = null;
  $('#exBanner').hidden = true;
  stage.classList.remove('exercising');
  $('#stageHint').hidden = false;
  renderPain();
  if (restore && S.scan) showScan(S.scan);
  else if (restore && S.preset) loadPreset(S.preset.id);
}
function stepExercise(dt) {
  const E = S.ex;
  E.t += dt;
  const k = E.keys[E.i];
  if (E.phase === 'move') {
    const t = Math.min(1, E.t / k.move);
    rig.applyPose(lerpPose(E.from, k.pose, ease(t)));
    if (t >= 1) { E.phase = 'hold'; E.t = 0; }
  } else if (E.t >= k.hold) {
    E.from = JSON.parse(JSON.stringify(k.pose));
    E.i = (E.i + 1) % E.keys.length;
    E.phase = 'move';
    E.t = 0;
  }
  S.dirty = true;
}

// ---------------------------------------------------------------------------
// Camera
// ---------------------------------------------------------------------------
let camTween = null;
function bodyFrame(pose) {
  const prev = rig.pose;
  rig.applyPose(pose);
  const pts = ['root', 'head', 'ankle_l', 'ankle_r', 'wrist_l', 'wrist_r', 'C0'].map((j) => rig.worldPos(j));
  pts.push(rig.worldPos('head', [0, 0.2, 0]));
  const box = new THREE.Box3().setFromPoints(pts);
  const center = box.getCenter(new THREE.Vector3());
  const radius = Math.max(0.62, box.getSize(new THREE.Vector3()).length() / 2);
  const fwd = rig.worldAxis('T1', 'z'), left = rig.worldAxis('T1', 'x'), up = rig.worldAxis('T1', 'y'), pfwd = rig.worldAxis('root', 'z');
  rig.applyPose(prev);
  return { center, radius, fwd, left, up, pfwd };
}
function viewDir(view, f) {
  const U = new THREE.Vector3(0, 1, 0);
  const fix = (v) => { if (v.y < -0.15) v.y = Math.abs(v.y); return v.normalize(); };
  const lying = Math.abs(f.up.y) < 0.55;
  if (!lying) {
    const fh = f.pfwd.clone().setY(0);
    if (fh.lengthSq() < 0.05) fh.copy(f.fwd).setY(0);
    fh.normalize();
    const lh = new THREE.Vector3().crossVectors(U, fh).normalize();
    const mk = (a, b, c) => fh.clone().multiplyScalar(a).add(lh.clone().multiplyScalar(b)).add(U.clone().multiplyScalar(c)).normalize();
    switch (view) {
      case 'front': return mk(1, 0, 0.18);
      case 'side': return mk(0, 1, 0.12);
      case 'back': return mk(-1, 0, 0.22);
      case 'top': return new THREE.Vector3(0.02, 1, 0.12).normalize();
      default: return mk(0.5, 1, 0.36);
    }
  }
  switch (view) {
    case 'front': return fix(f.fwd.clone().add(U.clone().multiplyScalar(lying ? 0.4 : 0.18)));
    case 'side': return fix(f.left.clone().add(U.clone().multiplyScalar(lying ? 0.35 : 0.12)));
    case 'back': return fix(f.fwd.clone().negate().add(U.clone().multiplyScalar(lying ? 0.5 : 0.22)));
    case 'top': return new THREE.Vector3(0.02, 1, 0.12).normalize();
    default: {
      if (lying) {
        const fh = f.pfwd.clone().setY(0);
        if (fh.lengthSq() < 0.05) fh.set(1, 0, 0);
        const along = f.up.clone().setY(0).normalize();
        return fh.normalize().multiplyScalar(0.85).add(new THREE.Vector3(0, 1.05, 0)).add(along.multiplyScalar(-0.45)).normalize();
      }
      return fix(f.fwd.clone().multiplyScalar(0.5).add(f.left).add(U.clone().multiplyScalar(0.36)));
    }
  }
}
function frameCamera(pose, instant = false, view = null, dirOverride = null) {
  const f = bodyFrame(pose);
  S.view = dirOverride ? 'photo' : view || '34';
  const dir = dirOverride ? dirOverride.clone().normalize() : viewDir(S.view, f);
  const aspect = Math.max(0.5, Math.min(1.6, stage.clientWidth / Math.max(1, stage.clientHeight)));
  const dist = (f.radius / Math.sin((camera.fov * DEG) / 2)) * (aspect < 1 ? 1.35 / aspect : 1.06);
  const target = f.center.clone();
  const pos = target.clone().add(dir.multiplyScalar(dist));
  if (instant || reduceMotion) { camera.position.copy(pos); controls.target.copy(target); controls.update(); camTween = null; }
  else camTween = { p0: camera.position.clone(), t0: controls.target.clone(), p1: pos, t1: target, t: 0 };
  document.querySelectorAll('[data-view]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.view === S.view));
}
function setView(v) {
  S.view = v;
  frameCamera(rig.pose, false, v);
}

// ---------------------------------------------------------------------------
// Evaluation + overlays
// ---------------------------------------------------------------------------
let paintTick = 0;
function refresh(force = false) {
  props.update();
  const ctx = { ...S.ctx };
  if (S.minutes != null) ctx.minutes = S.minutes;
  S.results = evaluate(rig, ctx);
  paintTick++;
  const targetZones = S.ex ? new Set(S.ex.ex.regions.flatMap((r) => REGION_BY_ID[r].zones)) : null;
  if (force || !(S.anim || S.ex) || paintTick % 2 === 0) {
    const heat = S.ex ? [] : hotspotsFrom(rig, S.results.zones);
    const pain = S.painSpots.map((p) => ({ ...p, p: rig.worldPos(p.j, p.off), n: p.nrm ? rig.worldDir(p.j, p.nrm).normalize() : null }));
    let targets = [];
    if (S.ex) {
      for (const inst of ZONE_INSTANCES) {
        if (!targetZones.has(inst.zone.id) || inst.zone.kind === 'nerve') continue;
        for (const a of inst.anchors) targets.push({ p: rig.worldPos(a.j, a.off), n: a.n ? rig.worldDir(a.j, a.n).normalize() : null, r: a.r, v: 0.75 });
      }
    }
    paintBody(rig, heat, pain, S.layers.heat, targets);
  }
  nerves.update(S.results, performance.now() / 1000, targetZones);
  // vertebrae colouring
  for (const v of rig.vertebrae) {
    const z = v.userData.region === 'L' ? S.results.byKey.lumbarDisc : v.userData.region === 'C' ? S.results.byKey.cervical : S.results.byKey.thoracic;
    v.material.color.set(z.v > 0.2 ? heatCss(z.v) : '#efe9da');
  }
}

// ---------------------------------------------------------------------------
// Labels in 3D space
// ---------------------------------------------------------------------------
const labelLayer = $('#labels');
const labelEls = new Map();
const pv = new THREE.Vector3();
function updateLabels() {
  const show = S.layers.labels && S.results && !S.ex;
  const keep = new Set();
  if (show) {
    const W = stage.clientWidth, H = stage.clientHeight;
    const top = S.results.zones.filter((z) => z.v >= 0.36).slice(0, W < 600 ? 3 : 6);
    const placed = [];
    for (const z of top) {
      const a = z.anchors[0];
      pv.copy(rig.worldPos(a.j, a.off)).project(camera);
      if (pv.z > 1) continue;
      let x = (pv.x * 0.5 + 0.5) * W, y = (-pv.y * 0.5 + 0.5) * H;
      let el = labelEls.get(z.key);
      if (!el) {
        el = h('button', { class: 'tag', type: 'button', onclick: () => openZone(z.key) }, h('i'), h('span'));
        labelLayer.append(el);
        labelEls.set(z.key, el);
      }
      el.querySelector('span').textContent = `${zoneLabel(z)} ${pct(z.v)}`;
      el.querySelector('i').style.background = heatCss(z.v);
      // naive de-overlap
      let ly = y;
      for (const p of placed) if (Math.abs(p.x - x) < 170 && Math.abs(p.y - ly) < 26) ly = p.y + 26;
      placed.push({ x, y: ly });
      const right = x < W * 0.55;
      const lw = el.offsetWidth || 150;
      let lx = right ? x + 10 : x - 10 - lw;
      lx = Math.max(4, Math.min(W - lw - 4, lx));
      el.style.transform = `translate(${lx}px, ${ly - 12}px)`;
      el.classList.toggle('left', !right);
      keep.add(z.key);
    }
  }
  for (const [k, el] of labelEls) if (!keep.has(k)) { el.remove(); labelEls.delete(k); }
}

// ---------------------------------------------------------------------------
// Picking & dragging
// ---------------------------------------------------------------------------
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
let drag = null;
function setNdc(e) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  ray.setFromCamera(ndc, camera);
}
function pickHandle(e) {
  if (!S.layers.handles) return null;
  setNdc(e);
  const hits = ray.intersectObjects(rig.handles, false);
  return hits[0] || null;
}
function pickBody(e) {
  setNdc(e);
  const hits = ray.intersectObjects(rig.meshes, false);
  return hits[0] || null;
}
canvas.addEventListener('pointerdown', (e) => {
  const hh = pickHandle(e);
  if (hh) {
    e.preventDefault();
    const hd = hh.object.userData.handle;
    stopExercise(false);
    selectDriver(hd.drives);
    const p = hh.object.getWorldPosition(new THREE.Vector3());
    const plane = new THREE.Plane().setFromNormalAndCoplanarPoint(camera.getWorldDirection(new THREE.Vector3()).negate(), p);
    drag = { driver: hd.drives, plane, y0: e.clientY, pitch0: rig.pose.root.pitch || 0, id: e.pointerId };
    controls.enabled = false;
    canvas.setPointerCapture(e.pointerId);
    return;
  }
  S.down = { x: e.clientX, y: e.clientY, t: performance.now() };
});
canvas.addEventListener('pointermove', (e) => {
  if (drag) {
    setNdc(e);
    if (drag.driver === 'root') {
      rig.pose.root.pitch = THREE.MathUtils.clamp(drag.pitch0 + (e.clientY - drag.y0) * 0.35, -60, 60);
      delete rig.pose.root.q;
    } else {
      const pt = new THREE.Vector3();
      if (!ray.ray.intersectPlane(drag.plane, pt)) return;
      const vals = rig.aimDriver(drag.driver, pt);
      if (!vals) return;
      rig.pose[drag.driver] = vals;
      mirrorIfSymmetric(drag.driver);
    }
    rig.applyPose(rig.pose);
    markCustom();
    S.dirty = true;
    renderEditor();
    return;
  }
  // hover feedback
  if (S.layers.handles) {
    const hh = pickHandle(e);
    for (const m of rig.handles) m.scale.setScalar(m.userData.baseScale * (hh && hh.object === m ? 1.5 : 1));
    canvas.style.cursor = hh ? 'grab' : '';
  }
});
const endDrag = (e) => {
  if (drag) { drag = null; controls.enabled = true; try { canvas.releasePointerCapture(e.pointerId); } catch (err) { /* noop */ } renderReport(); return; }
  if (S.down && Math.hypot(e.clientX - S.down.x, e.clientY - S.down.y) < 5) onBodyClick(e);
  S.down = null;
};
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

function nearestZoneInstance(point, filter = () => true) {
  let best = null, bd = Infinity;
  for (const inst of ZONE_INSTANCES) {
    if (!filter(inst)) continue;
    for (const a of inst.anchors) {
      const d = rig.worldPos(a.j, a.off).distanceTo(point);
      if (d < bd) { bd = d; best = { inst, a }; }
    }
  }
  return best;
}
function onBodyClick(e) {
  const hit = pickBody(e);
  if (!hit) return;
  if (S.tab === 'pose') {
    selectDriver(hit.object.userData.driver);
    return;
  }
  if (S.tab === 'pain') {
    const nz = nearestZoneInstance(hit.point, (i) => i.zone.kind !== 'pressure');
    if (!nz) return;
    const region = nz.inst.zone.region;
    // remember the exact spot (in joint space) for the blue marker
    const j = hit.object.userData.joint;
    const local = rig.joints[j].worldToLocal(hit.point.clone());
    const nrm = hit.face ? hit.face.normal.clone().transformDirection(hit.object.matrixWorld) : null;
    const localN = nrm ? nrm.clone().transformDirection(new THREE.Matrix4().copy(rig.joints[j].matrixWorld).invert()) : null;
    S.painSpots.push({ j, off: local.toArray(), nrm: localN ? localN.toArray() : null, r: 0.06, v: 1, region });
    S.regions.add(region);
    renderPain();
    S.dirty = true;
    return;
  }
  const nz = nearestZoneInstance(hit.point);
  if (nz) openZone(nz.inst.key);
}

function markCustom() {
  if (!S.custom) { S.custom = true; renderPresetList(); }
  settle();
}
function settle() {
  if (S.scan) { groundTo(0); placeStool(); return; }
  if (!S.preset) return;
  if (S.preset.seat != null) seatTo(S.preset.seat);
  else if (S.preset.ground != null) groundTo(S.preset.ground);
}
function mirrorIfSymmetric(driver) {
  if (!S.symmetric) return;
  const d = DRIVERS[driver];
  if (!d.side) return;
  const other = `${d.type}_${d.side === 'l' ? 'r' : 'l'}`;
  rig.pose[other] = { ...rig.pose[driver] };
}

// ---------------------------------------------------------------------------
// Photo scans (Track tab)
// ---------------------------------------------------------------------------
const clonePose = (p) => JSON.parse(JSON.stringify(p));
// Feet on the floor; returns a grounded copy without disturbing the figure on stage
function groundedPose(pose) {
  const prev = rig.pose;
  rig.applyPose(clonePose(pose));
  groundTo(0);
  const out = clonePose(rig.pose);
  rig.applyPose(prev);
  return out;
}
// A backless stool under a seated avatar
function placeStool() {
  if (!S.scan || S.scan.posture !== 'sitting') { props.set([]); return; }
  rig.group.updateMatrixWorld(true);
  let min = Infinity;
  for (const m of rig.meshes) {
    if (m.userData.joint !== 'root') continue;
    const p = m.geometry.attributes.position;
    for (let i = 0; i < p.count; i += 2) { gv.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); if (gv.y < min) min = gv.y; }
  }
  const c = rig.worldPos('root', [0, 0, -0.03]);
  const seatH = Math.round(Math.max(0.12, min + 0.01) * 100) / 100;
  props.set([['barStool', { seatH, footrest: false, pos: [Math.round(c.x * 50) / 50, 0, Math.round(c.z * 50) / 50] }]]);
}
function photoCamDir(cam) {
  const az = (cam ? cam.az : 90) * DEG;
  return new THREE.Vector3(Math.sin(az), 0.1, Math.cos(az));
}
function showScan(scan, { keepCamera = false } = {}) {
  stopExercise(false);
  S.anim = null;
  S.scan = scan;
  S.preset = null;
  S.custom = false;
  S.cameFrom = null;
  S.ctx = { ...(scan.ctx || {}) };
  S.minutes = null;
  S.openZone = null;
  const pose = groundedPose(scan.pose);
  rig.applyPose(pose);
  placeStool();
  if (scan.compare && scan.compare.pose) {
    ghost.applyPose(groundedPose(scan.compare.pose));
    ghost.group.visible = true;
  } else ghost.group.visible = false;
  if (!keepCamera) {
    const first = (scan.cams || []).find((c) => scan.photos && scan.photos[0] && c.photoId === scan.photos[0].id) || (scan.cams || [])[0];
    frameCamera(pose, false, null, photoCamDir(first));
  }
  renderPresetList();
  refresh(true);
  renderReport();
  renderEditor();
  renderPip(scan);
  if (S.tab === 'track') $('#stageHint').textContent = 'Your avatar, posed from the photos.';
  try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { /* sandboxed */ }
  S.dirty = true;
  return S.results;
}
function clearScan(silent = false) {
  if (!S.scan) return;
  S.scan = null;
  ghost.group.visible = false;
  props.set([]);
  renderPip(null);
  if (!silent) loadPreset('stand_neutral', { keepCamera: false });
  if (S.tab === 'track') $('#stageHint').textContent = 'Add photos to build an avatar of your posture.';
  onScanCleared();
}
// Strain results for a pose without changing what's on stage
function evaluatePose(pose, ctx = {}) {
  const prev = clonePose(rig.pose);
  rig.applyPose(groundedPose(pose));
  const r = evaluate(rig, ctx);
  rig.applyPose(prev);
  return r;
}

// ---------------------------------------------------------------------------
// UI: tabs
// ---------------------------------------------------------------------------
function setTab(t) {
  S.tab = t;
  document.querySelectorAll('[role=tab]').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === t));
  document.querySelectorAll('[role=tabpanel]').forEach((p) => { p.hidden = p.id !== `panel-${t}`; });
  stage.classList.toggle('posing', t === 'pose');
  if (t === 'pose') { setLayer('handles', true); if (!S.selected) selectDriver('neck'); }
  else if (S.layers.handles && !S.handlesByUser) setLayer('handles', false);
  $('#stageHint').textContent = t === 'pose' ? 'Drag the dots to move joints, or click a body part to edit it.'
    : t === 'pain' ? 'Click where it hurts. Blue marks your pain; warm colours show strain.'
      : t === 'track' ? (S.scan ? 'Your avatar, posed from the photos.' : 'Add photos to build an avatar of your posture.') : 'Click a glowing area to learn what it is.';
}
document.querySelectorAll('[role=tab]').forEach((b) => b.addEventListener('click', () => setTab(b.dataset.tab)));

// ---------------------------------------------------------------------------
// UI: posture list
// ---------------------------------------------------------------------------
function renderPresetList() {
  const root = $('#presetList');
  root.innerHTML = '';
  for (const g of PRESET_GROUPS) {
    const items = PRESETS.filter((p) => p.group === g);
    root.append(h('h3', { class: 'group' }, g));
    const ul = h('ul', { class: 'presets' });
    for (const p of items) {
      const active = S.preset && S.preset.id === p.id;
      ul.append(h('li', {}, h('button', {
        type: 'button', class: `preset ${p.verdict}${active ? ' active' : ''}`, 'aria-current': active ? 'true' : null,
        onclick: () => loadPreset(p.id),
      }, h('span', { class: 'pname' }, p.name), h('span', { class: 'pblurb' }, p.blurb),
        h('span', { class: `verdict ${p.verdict}` }, p.verdict === 'good' ? 'Better' : 'Strain'))));
    }
    root.append(ul);
  }
}

// ---------------------------------------------------------------------------
// UI: pose editor
// ---------------------------------------------------------------------------
const DRIVER_GROUPS = [
  ['Spine and head', ['root', 'lumbar', 'thoracic', 'neck', 'head']],
  ['Arms', ['clav_l', 'clav_r', 'shoulder_l', 'shoulder_r', 'elbow_l', 'elbow_r', 'wrist_l', 'wrist_r']],
  ['Legs', ['hip_l', 'hip_r', 'knee_l', 'knee_r', 'ankle_l', 'ankle_r']],
];
function selectDriver(key) {
  S.selected = key;
  if (S.tab !== 'pose') setTab('pose');
  for (const m of rig.handles) {
    const sel = m.userData.handle.drives === key;
    m.material.color.set(sel ? '#e2672b' : '#1f6f68');
  }
  renderEditor();
}
function renderEditor() {
  const root = $('#editor');
  if (!root) return;
  const key = S.selected;
  const picker = h('div', { class: 'jpick' });
  for (const [g, keys] of DRIVER_GROUPS) {
    picker.append(h('div', { class: 'jgroup' }, h('span', { class: 'jglabel' }, g),
      h('div', { class: 'jbtns' }, keys.map((k) => h('button', {
        type: 'button', class: 'jbtn', 'aria-pressed': k === key ? 'true' : 'false', onclick: () => selectDriver(k),
      }, shortDriver(k))))));
  }
  const sliders = h('div', { class: 'sliders' });
  if (key) {
    const type = JOINT_TYPES[DRIVERS[key].type];
    const vals = key === 'root' ? rig.pose.root : (rig.pose[key] || {});
    sliders.append(h('h3', { class: 'jtitle' }, driverLabel(key)));
    const dofs = key === 'root' ? type.dofs.filter((d) => d.k === 'pitch' || d.k === 'lean') : type.dofs;
    for (const d of dofs) {
      const v = Math.round(vals[d.k] || 0);
      const id = `dof-${key}-${d.k}`;
      const out = h('output', { for: id }, `${v}°`);
      const input = h('input', {
        type: 'range', id, min: d.min, max: d.max, step: 1, value: v,
        oninput: (e) => {
          const val = +e.target.value;
          stopExercise(false);
          if (key === 'root') { rig.pose.root[d.k] = val; delete rig.pose.root.q; }
          else { rig.pose[key] = { ...(rig.pose[key] || {}), [d.k]: val }; mirrorIfSymmetric(key); }
          out.textContent = `${val}°`;
          markCustom();
          rig.applyPose(rig.pose);
          settle();
          S.dirty = true;
          scheduleReport();
        },
      });
      sliders.append(h('div', { class: 'dof' },
        h('label', { for: id }, d.label, out),
        input,
        h('div', { class: 'ends', 'aria-hidden': 'true' }, h('span', {}, d.neg), h('span', {}, d.pos))));
    }
  }
  root.replaceChildren(sliders, picker);
}
function shortDriver(k) {
  const d = DRIVERS[k];
  const base = { root: 'Pelvis', lumbar: 'Lower back', thoracic: 'Upper back', neck: 'Neck', head: 'Head', clav: 'Blade', shoulder: 'Shoulder', elbow: 'Elbow', wrist: 'Wrist', hip: 'Hip', knee: 'Knee', ankle: 'Ankle' }[d.type];
  return d.side ? `${d.side === 'l' ? 'L' : 'R'} ${base.toLowerCase()}` : base;
}
$('#symToggle').addEventListener('change', (e) => { S.symmetric = e.target.checked; });
$('#resetPose').addEventListener('click', () => {
  if (S.scan) showScan(S.scan, { keepCamera: true });
  else if (S.preset) loadPreset(S.preset.id, { keepCamera: true });
});

// ---------------------------------------------------------------------------
// UI: report
// ---------------------------------------------------------------------------
let reportTimer = null;
function scheduleReport() { clearTimeout(reportTimer); reportTimer = setTimeout(() => renderReport(), 90); }
function openZone(key) {
  S.openZone = key;
  renderReport();
  const el = document.getElementById(`z-${key}`);
  if (el) el.scrollIntoView({ block: 'nearest', behavior: reduceMotion ? 'auto' : 'smooth' });
}
function coachLabel(m) { return m.mode === 'hold' ? 'Time my holds with the camera' : 'Count my reps with the camera'; }
function renderExerciseReport() {
  const ex = S.ex.ex;
  const root = $('#report');
  const m = coachModel(ex, S.ex.keys.map((k) => k.pose));
  const view = m.want === 'side' ? 'side-on to the camera' : 'facing the camera';
  root.replaceChildren(
    h('div', { class: 'rhead' }, h('p', { class: 'rsub' }, 'Exercise'), h('h2', { class: 'rtitle' }, ex.name)),
    h('div', { class: 'exdosebox' }, h('span', {}, 'How much'), h('strong', {}, ex.dose)),
    h('div', { class: 'coachbox' },
      h('button', { type: 'button', class: 'primary', onclick: () => startCoach() }, coachLabel(m)),
      h('p', {}, `Do it ${view}. The camera checks each ${m.mode === 'hold' ? 'hold' : 'rep'} against the demo and only counts the ones done right${m.approx ? '; this movement is small, so counting is approximate' : ''}. Video stays on your device.`)),
    h('p', { class: 'targets' }, h('i', { 'aria-hidden': 'true' }), 'Teal shows the areas it works on: ', ex.regions.map((r) => REGION_BY_ID[r].name.toLowerCase()).join(', '), '.'),
    h('section', { class: 'tips' }, h('h3', {}, 'How to do it'), h('ol', {}, ex.steps.map((x) => h('li', {}, x))), h('p', { class: 'caution' }, ex.caution)),
    h('div', { class: 'fixbox' }, h('button', { type: 'button', class: 'secondary', onclick: () => stopExercise() }, S.preset ? `Back to "${S.preset.name}"` : 'Stop')));
}
function renderReport(pending = false) {
  if (S.ex) { if (!S.exReported) { renderExerciseReport(); S.exReported = true; } return; }
  S.exReported = false;
  const R = S.results;
  const P = S.preset;
  const root = $('#report');
  if (!R) return;
  const SC = S.scan;
  const title = S.ex ? S.ex.ex.name : S.custom ? 'Your adjusted pose' : SC ? SC.title : (P ? P.name : 'Custom pose');
  const sub = S.ex ? 'Exercise demonstration' : S.custom && SC ? `Started from: ${SC.title}` : S.custom && P ? `Started from: ${P.name}` : SC ? SC.sub : P ? P.group : '';
  const scoreCls = R.score >= 78 ? 'low' : R.score >= 58 ? 'mid' : 'high';

  const head = h('div', { class: 'rhead' },
    h('p', { class: 'rsub' }, sub),
    h('h2', { class: 'rtitle' }, title));

  const score = h('div', { class: `score ${scoreCls}` },
    h('div', { class: 'snum' }, String(R.score)),
    h('div', { class: 'sdesc' },
      h('strong', {}, scoreWord(R.score)),
      h('span', {}, 'Posture score out of 100, higher is better.')),
    h('div', { class: 'sbar', 'aria-hidden': 'true' }, h('i', { style: `width:${R.score}%` })));

  const metrics = h('dl', { class: 'metrics' },
    h('div', {}, h('dt', {}, 'Head weight on neck'), h('dd', {}, R.headKg != null ? `${Math.round(R.headKg)} kg` : 'Supported'),
      h('small', {}, R.headKg != null ? 'about 5 kg when balanced' : 'lying down')),
    h('div', {}, h('dt', {}, 'Lower-back disc load'), h('dd', {}, `${R.discPct}%`), h('small', {}, 'of standing')),
    h('div', {}, h('dt', {}, 'Nerves under strain'), h('dd', {}, String(R.nerves)), h('small', {}, R.nerves ? 'see list below' : 'none flagged')));

  // Fix / compare
  let fixBox = null;
  if (P && !S.ex) {
    if (P.verdict === 'bad' && P.fix) {
      fixBox = h('div', { class: 'fixbox' },
        h('button', { type: 'button', class: 'primary', onclick: () => { S.cameFrom = P.id; loadPreset(P.fix, { keepCamera: true }); } }, 'Show the corrected posture'),
        h('span', {}, `Morphs into "${PRESET_BY_ID[P.fix].name}" so you can compare.`));
    } else if (S.cameFrom && PRESET_BY_ID[S.cameFrom]?.fix === P.id) {
      const from = PRESET_BY_ID[S.cameFrom];
      fixBox = h('div', { class: 'fixbox' },
        h('button', { type: 'button', class: 'secondary', onclick: () => { loadPreset(from.id, { keepCamera: true }); S.cameFrom = null; } }, 'Back to the original'),
        h('span', {}, `Compare with "${from.name}".`));
    }
  }

  // time slider
  const minutes = S.minutes ?? R.minutes;
  const steps = [5, 15, 30, 60, 120, 240, 480];
  const idx = steps.reduce((bi, v, i) => (Math.abs(v - minutes) < Math.abs(steps[bi] - minutes) ? i : bi), 0);
  const fmt = (m) => (m < 60 ? `${m} min` : `${m / 60} h`);
  const timeOut = h('output', {}, fmt(steps[idx]));
  const time = h('div', { class: 'time' },
    h('label', { for: 'timeIn' }, 'Time held in this position', timeOut),
    h('input', {
      id: 'timeIn', type: 'range', min: 0, max: steps.length - 1, step: 1, value: idx,
      oninput: (e) => { S.minutes = steps[+e.target.value]; timeOut.textContent = fmt(S.minutes); S.dirty = true; scheduleReport(); },
    }),
    h('p', { class: 'fine' }, 'Short spells in any position are fine. Strain builds when a posture is held without a break.'));

  // zone list
  const zl = R.zones.filter((z) => z.v >= 0.15).slice(0, 10);
  const list = h('ol', { class: 'zones' });
  if (!zl.length) list.append(h('li', { class: 'empty' }, 'No area is under meaningful strain in this position.'));
  for (const z of zl) {
    const open = S.openZone === z.key;
    list.append(h('li', { id: `z-${z.key}`, class: open ? 'open' : '' },
      h('button', { type: 'button', class: 'zrow', 'aria-expanded': open ? 'true' : 'false', onclick: () => { S.openZone = open ? null : z.key; renderReport(); } },
        h('span', { class: 'zname' }, zoneLabel(z)),
        h('span', { class: `kind ${z.zone.kind}` }, { muscle: 'Muscle', joint: 'Joint', nerve: 'Nerve', pressure: 'Pressure' }[z.zone.kind]),
        h('span', { class: 'zbar', 'aria-hidden': 'true' }, h('i', { style: `width:${Math.round(z.v * 100)}%;background:${heatCss(z.v)}` })),
        h('span', { class: 'zval' }, pct(z.v))),
      open ? h('div', { class: 'zdetail' },
        z.why.length ? h('ul', { class: 'why' }, z.why.map((w) => h('li', {}, w))) : null,
        h('p', {}, h('b', {}, 'How it can feel: '), z.zone.feels),
        h('p', {}, h('b', {}, 'What helps: '), z.zone.tip)) : null));
  }

  // tips
  let tips;
  if (S.ex) {
    const ex = S.ex.ex;
    tips = h('section', { class: 'tips' }, h('h3', {}, 'How to do it'), h('ol', {}, ex.steps.map((s) => h('li', {}, s))), h('p', { class: 'caution' }, ex.caution));
  } else if (P && !S.custom) {
    tips = h('section', { class: 'tips' }, h('h3', {}, P.verdict === 'good' ? 'Why this works' : 'How to fix it'), h('ul', {}, P.tips.map((t) => h('li', {}, t))));
  } else {
    const seen = new Set();
    const tt = R.zones.filter((z) => z.v >= 0.35 && !seen.has(z.id) && seen.add(z.id)).slice(0, 4).map((z) => z.zone.tip);
    tips = h('section', { class: 'tips' }, h('h3', {}, 'What would help'), tt.length ? h('ul', {}, tt.map((t) => h('li', {}, t))) : h('p', {}, 'This position looks comfortable. Keep moving between positions through the day.'));
  }

  if (SC && !S.custom) SC.score = R.score;
  const scanBox = SC ? reportSection(SC) : '';
  root.replaceChildren(head, score, metrics, fixBox || '', scanBox, h('h3', { class: 'zh' }, SC ? 'Where the avatar strains' : 'Where it strains'), list, tips, S.ex ? '' : time);
  void pending;
}

// ---------------------------------------------------------------------------
// UI: pain finder
// ---------------------------------------------------------------------------
let presetRankCache = null;
function rankPresetsFor(regionIds) {
  // Evaluate every preset once (off-screen) and cache zone values.
  if (!presetRankCache) {
    const prev = JSON.parse(JSON.stringify(rig.pose));
    presetRankCache = PRESETS.map((p) => {
      const pose = resolvePose(buildPose(p.pose), p.ground, p.seat, p.feet, p.feetSkip, p.feetFlat !== false);
      rig.applyPose(pose);
      const r = evaluate(rig, p.ctx || {});
      return { p, r };
    });
    rig.applyPose(prev);
  }
  const zoneIds = new Set(regionIds.flatMap((id) => REGION_BY_ID[id].zones));
  return presetRankCache.map(({ p, r }) => {
    const v = Math.max(...r.zones.filter((z) => zoneIds.has(z.id)).map((z) => z.v), 0);
    return { p, v };
  }).filter((x) => x.p.verdict === 'bad' && x.v >= 0.3).sort((a, b) => b.v - a.v).slice(0, 5);
}
function renderPain() {
  const chips = $('#regionChips');
  chips.replaceChildren(...REGIONS.map((r) => h('button', {
    type: 'button', class: 'chip', 'aria-pressed': S.regions.has(r.id) ? 'true' : 'false',
    onclick: () => {
      if (S.regions.has(r.id)) { S.regions.delete(r.id); S.painSpots = S.painSpots.filter((p) => p.region !== r.id); }
      else { S.regions.add(r.id); addRegionSpot(r.id); }
      renderPain(); S.dirty = true;
    },
  }, r.name)));
  const out = $('#painResults');
  if (!S.regions.size) {
    out.replaceChildren(h('p', { class: 'empty' }, 'Pick one or more areas to see which postures load them and which exercises can help.'));
    return;
  }
  const regs = [...S.regions];
  const ranked = rankPresetsFor(regs);
  const causes = h('section', {}, h('h3', {}, 'Postures that load this area'),
    ranked.length ? h('ul', { class: 'causes' }, ranked.map(({ p, v }) => h('li', {},
      h('button', { type: 'button', onclick: () => loadPreset(p.id) },
        h('span', {}, p.name),
        h('span', { class: 'zbar', 'aria-hidden': 'true' }, h('i', { style: `width:${Math.round(v * 100)}%;background:${heatCss(v)}` })),
        h('span', { class: 'zval' }, pct(v))))))
      : h('p', { class: 'fine' }, 'None of the sample postures load this area strongly.'));
  const exIds = new Set();
  for (const r of regs) for (const e of EXERCISES) if (e.regions.includes(r)) exIds.add(e.id);
  const exList = EXERCISES.filter((e) => exIds.has(e.id))
    .sort((a, b) => b.regions.filter((r) => S.regions.has(r)).length - a.regions.filter((r) => S.regions.has(r)).length || a.regions.indexOf(regs[0]) - b.regions.indexOf(regs[0]));
  const playing = S.ex && S.ex.ex.id;
  const exs = h('section', {}, h('h3', {}, 'Exercises to try'),
    h('ul', { class: 'exlist' }, exList.slice(0, 7).map((e) => h('li', { class: playing === e.id ? 'playing' : '' },
      h('div', { class: 'exhead' },
        h('div', {}, h('span', { class: 'exname' }, e.name), h('span', { class: 'exdose' }, e.dose)),
        h('button', { type: 'button', class: playing === e.id ? 'secondary' : 'primary small', onclick: () => (playing === e.id ? stopExercise() : playExercise(e.id)) }, playing === e.id ? 'Stop' : 'Show me')),
      playing === e.id ? h('ol', { class: 'exsteps' }, e.steps.map((s) => h('li', {}, s))) : null))));
  const seen = new Set();
  const habits = regs.flatMap((r) => REGION_BY_ID[r].zones).filter((z) => !seen.has(z) && seen.add(z)).slice(0, 4)
    .map((zid) => ZONE_INSTANCES.find((i) => i.zone.id === zid).zone.tip);
  const habit = h('section', {}, h('h3', {}, 'Day-to-day changes'), h('ul', { class: 'plain' }, habits.map((t) => h('li', {}, t))));
  const flags = h('section', { class: 'flags' }, h('h3', {}, 'See a doctor or physio promptly if you have'), h('ul', {}, RED_FLAGS.map((f) => h('li', {}, f))));
  const note = h('p', { class: 'fine' }, 'This is general education, not a diagnosis. Start gently, stop anything that makes symptoms spread or worsen, and ask a physiotherapist for a programme tailored to you.');
  out.replaceChildren(causes, exs, habit, flags, note);
}
function addRegionSpot(regionId) {
  const zid = REGION_BY_ID[regionId].zones[0];
  for (const inst of ZONE_INSTANCES.filter((i) => i.zone.id === zid)) {
    const a = inst.anchors[0];
    S.painSpots.push({ j: a.j, off: a.off, nrm: a.n, r: a.r * 1.1, v: 1, region: regionId });
  }
}
$('#clearPain').addEventListener('click', () => { S.regions.clear(); S.painSpots = []; renderPain(); S.dirty = true; });
$('#exStop').addEventListener('click', () => stopExercise());
$('#exCoach').addEventListener('click', () => startCoach());

// ---------------------------------------------------------------------------
// Toolbar
// ---------------------------------------------------------------------------
document.querySelectorAll('[data-view]').forEach((b) => b.addEventListener('click', () => setView(b.dataset.view)));
function setLayer(k, on) {
  S.layers[k] = on;
  const b = document.querySelector(`[data-layer=${k}]`);
  if (b) b.setAttribute('aria-pressed', on ? 'true' : 'false');
  if (k === 'xray') rig.setXray(on);
  if (k === 'handles') rig.setHandles(on);
  if (k === 'nerves') nerves.setVisible(on);
  S.dirty = true;
}
document.querySelectorAll('[data-layer]').forEach((b) => b.addEventListener('click', () => {
  const k = b.dataset.layer;
  if (k === 'handles') S.handlesByUser = !S.layers.handles;
  setLayer(k, !S.layers[k]);
}));

// ---------------------------------------------------------------------------
// Loop
// ---------------------------------------------------------------------------
function resize() {
  const w = stage.clientWidth, hgt = stage.clientHeight;
  renderer.setSize(w, hgt, false);
  camera.aspect = w / Math.max(1, hgt);
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(stage);
resize();

let last = performance.now();
let reportClock = 0;
function frame(now) {
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  // the camera rep counter covers the scene: leave the GPU to the body tracker
  if (S.coachPause) { requestAnimationFrame(frame); return; }
  if (S.anim) {
    const A = S.anim;
    A.t += dt;
    const t = Math.min(1, A.t / A.dur);
    rig.applyPose(lerpPose(A.from, A.to, ease(t)));
    S.dirty = true;
    if (t >= 1) { rig.applyPose(A.to); S.anim = null; A.onDone && A.onDone(); renderReport(); renderEditor(); }
  } else if (S.ex) stepExercise(dt);
  if (camTween) {
    camTween.t = Math.min(1, camTween.t + dt / 0.9);
    const k = ease(camTween.t);
    camera.position.lerpVectors(camTween.p0, camTween.p1, k);
    controls.target.lerpVectors(camTween.t0, camTween.t1, k);
    if (camTween.t >= 1) camTween = null;
  }
  if (S.dirty) {
    refresh();
    S.dirty = false;
    reportClock += dt;
    if ((S.anim || S.ex) && reportClock > 0.25) { reportClock = 0; renderReport(); }
  } else if (S.layers.nerves) nerves.colorize(now / 1000);
  controls.update();
  renderAll();
  updateLabels();
  requestAnimationFrame(frame);
}

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
rig.setHandles(false);
renderPresetList();
renderPain();
setTab('postures');
let startId = 'sit_slouch';
try {
  const hsh = (location.hash || '').slice(1).replace(/-/g, '_');
  if (PRESET_BY_ID[hsh]) startId = hsh;
} catch (e) { /* noop */ }
loadPreset(startId, { instant: true });
window.addEventListener('hashchange', () => {
  const id = (location.hash || '').slice(1).replace(/-/g, '_');
  if (PRESET_BY_ID[id] && (!S.preset || S.preset.id !== id)) loadPreset(id);
});
refresh(true);
renderReport();
renderEditor();
requestAnimationFrame(frame);
initTrack({
  PRESETS, PRESET_BY_ID,
  showScan, clearScan, evaluatePose,
  scanActive: () => !!S.scan,
  lookFrom: (cam) => frameCamera(rig.pose, false, null, photoCamDir(cam)),
  openPreset: (id) => { loadPreset(id); },
}).catch((e) => console.error('Track init failed', e));

// Small API for automated checks
window.__app = {
  S, rig, camera, PRESETS, EXERCISES, buildPose, groundTo,
  loadPreset: (id) => { loadPreset(id, { instant: true }); refresh(true); renderReport(); },
  showKey: (exId, k) => {
    playExercise(exId);
    const E = S.ex; E.i = k; rig.applyPose(E.keys[k].pose); E.phase = 'hold'; E.t = -1e9; refresh(true);
    frameCamera(E.keys[k].pose, true, E.ex.view);
  },
  setView: (v) => { frameCamera(rig.pose, true, v); },
  setLayer,
  setTab,
  results: () => S.results,
  showScan, clearScan,
  addPhotos: (blobs) => addBlobs(blobs),
  track: trackState,
  playExercise,
  // rep counter; `source` = { el: canvas, frame: () => frameId } replaces the camera (tests)
  coach: (opts) => startCoach(opts),
  coachSession: () => coach,
  canvas,
};
