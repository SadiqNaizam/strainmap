// Procedural, posable human figure.
// Coordinate system: Y up, figure faces +Z, figure's left = +X. Units: metres.
import * as THREE from 'three';

export const DEG = Math.PI / 180;
const AX = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

// ---------------------------------------------------------------------------
// Joint types: degrees of freedom, listed outer -> inner (composition order).
// sign is for the LEFT side; mirror:true flips it for the right side.
// ---------------------------------------------------------------------------
const spine = (flex, lat, rot) => [
  { k: 'flex', axis: 'x', sign: 1, min: flex[0], max: flex[1], label: 'Bend', neg: 'backward', pos: 'forward' },
  { k: 'lat', axis: 'z', sign: 1, min: -lat, max: lat, label: 'Side bend', neg: 'left', pos: 'right' },
  { k: 'rot', axis: 'y', sign: -1, min: -rot, max: rot, label: 'Turn', neg: 'left', pos: 'right' },
];

export const JOINT_TYPES = {
  root: {
    label: 'Whole body', dofs: [
      { k: 'yaw', axis: 'y', sign: 1, min: -180, max: 180, label: 'Face direction', neg: '', pos: '' },
      { k: 'pitch', axis: 'x', sign: 1, min: -100, max: 100, label: 'Pelvis tilt', neg: 'tuck back', pos: 'tip forward' },
      { k: 'lean', axis: 'z', sign: 1, min: -30, max: 30, label: 'Pelvis drop', neg: 'left low', pos: 'right low' },
      { k: 'roll', axis: 'y', sign: 1, min: -180, max: 180, label: 'Roll', neg: '', pos: '' },
    ]
  },
  lumbar: { label: 'Lower back', dofs: spine([-30, 60], 30, 20) },
  thoracic: { label: 'Upper back', dofs: spine([-25, 50], 30, 35) },
  neck: { label: 'Neck', dofs: spine([-50, 60], 45, 85) },
  head: { label: 'Head nod', dofs: [{ k: 'flex', axis: 'x', sign: 1, min: -30, max: 30, label: 'Nod', neg: 'chin up', pos: 'chin down' }] },
  clav: {
    label: 'Shoulder blade', dofs: [
      { k: 'prot', axis: 'y', sign: -1, mirror: true, min: -20, max: 30, label: 'Round', neg: 'squeeze back', pos: 'roll forward' },
      { k: 'elev', axis: 'z', sign: 1, mirror: true, min: -10, max: 30, label: 'Shrug', neg: 'down', pos: 'up' },
    ]
  },
  shoulder: {
    label: 'Shoulder', dofs: [
      { k: 'horiz', axis: 'y', sign: -1, mirror: true, min: -45, max: 130, label: 'Swing across', neg: 'open back', pos: 'across chest' },
      { k: 'flex', axis: 'x', sign: -1, min: -50, max: 180, label: 'Raise forward', neg: 'behind', pos: 'forward/up' },
      { k: 'abd', axis: 'z', sign: 1, mirror: true, min: -20, max: 175, label: 'Raise sideways', neg: 'in', pos: 'out/up' },
      { k: 'rot', axis: 'y', sign: -1, mirror: true, min: -90, max: 90, label: 'Rotate', neg: 'outward', pos: 'inward' },
    ]
  },
  elbow: {
    label: 'Elbow', dofs: [
      { k: 'flex', axis: 'x', sign: -1, min: 0, max: 150, label: 'Bend', neg: 'straight', pos: 'bent' },
      { k: 'pron', axis: 'y', sign: -1, mirror: true, min: -80, max: 90, label: 'Forearm turn', neg: 'palm up', pos: 'palm down' },
    ]
  },
  wrist: {
    label: 'Wrist', dofs: [
      { k: 'flex', axis: 'z', sign: -1, mirror: true, min: -70, max: 80, label: 'Bend', neg: 'back (extend)', pos: 'down (flex)' },
      { k: 'dev', axis: 'x', sign: 1, min: -25, max: 35, label: 'Tilt', neg: 'thumb side', pos: 'little-finger side' },
    ]
  },
  hip: {
    label: 'Hip', dofs: [
      { k: 'flex', axis: 'x', sign: -1, min: -25, max: 140, label: 'Lift thigh', neg: 'behind', pos: 'forward' },
      { k: 'abd', axis: 'z', sign: 1, mirror: true, min: -35, max: 60, label: 'Spread', neg: 'across', pos: 'out' },
      { k: 'rot', axis: 'y', sign: -1, mirror: true, min: -60, max: 50, label: 'Rotate', neg: 'knee out', pos: 'knee in' },
    ]
  },
  knee: { label: 'Knee', dofs: [{ k: 'flex', axis: 'x', sign: 1, min: -5, max: 150, label: 'Bend', neg: 'straight', pos: 'bent' }] },
  ankle: { label: 'Ankle', dofs: [{ k: 'flex', axis: 'x', sign: -1, min: -50, max: 30, label: 'Bend', neg: 'toes point', pos: 'toes up' }] },
};

// Pose keys ("drivers") -> type and side
export const DRIVERS = {
  root: { type: 'root' },
  lumbar: { type: 'lumbar' }, thoracic: { type: 'thoracic' }, neck: { type: 'neck' }, head: { type: 'head' },
};
for (const s of ['l', 'r']) for (const t of ['clav', 'shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle']) DRIVERS[`${t}_${s}`] = { type: t, side: s };

export function driverLabel(key) {
  const d = DRIVERS[key];
  const base = JOINT_TYPES[d.type].label;
  return d.side ? `${d.side === 'l' ? 'Left' : 'Right'} ${base.toLowerCase()}` : base;
}

// ---------------------------------------------------------------------------
// Skeleton: joint objects with rest offsets, rest rotation and driver share.
// ---------------------------------------------------------------------------
const LS = 0.06, TS = 0.095, CS = 0.062;
export const SKELETON = [
  { id: 'root', parent: null, off: [0, 0, 0], drive: 'root' },
  { id: 'L0', parent: 'root', off: [0, 0.07, -0.035], rest: [-4, 0, 0], drive: 'lumbar', share: 1 / 3 },
  { id: 'L1', parent: 'L0', off: [0, LS, 0], rest: [-4, 0, 0], drive: 'lumbar', share: 1 / 3 },
  { id: 'L2', parent: 'L1', off: [0, LS, 0], rest: [-4, 0, 0], drive: 'lumbar', share: 1 / 3 },
  { id: 'T0', parent: 'L2', off: [0, LS, 0], rest: [6, 0, 0], drive: 'thoracic', share: 1 / 3 },
  { id: 'T1', parent: 'T0', off: [0, TS, 0], rest: [6, 0, 0], drive: 'thoracic', share: 1 / 3 },
  { id: 'T2', parent: 'T1', off: [0, TS, 0], rest: [4, 0, 0], drive: 'thoracic', share: 1 / 3 },
  { id: 'C0', parent: 'T2', off: [0, TS, 0.005], rest: [-7, 0, 0], drive: 'neck', share: 1 / 2 },
  { id: 'C1', parent: 'C0', off: [0, CS, 0], rest: [-7, 0, 0], drive: 'neck', share: 1 / 2 },
  { id: 'head', parent: 'C1', off: [0, CS, 0], rest: [8, 0, 0], drive: 'head', share: 1 },
];
for (const s of ['l', 'r']) {
  const m = s === 'l' ? 1 : -1;
  SKELETON.push(
    { id: `clav_${s}`, parent: 'T2', off: [0.02 * m, 0.065, 0.035], drive: `clav_${s}`, side: s },
    { id: `shoulder_${s}`, parent: `clav_${s}`, off: [0.155 * m, -0.005, -0.045], drive: `shoulder_${s}`, side: s },
    { id: `elbow_${s}`, parent: `shoulder_${s}`, off: [0, -0.29, 0], drive: `elbow_${s}`, side: s },
    { id: `wrist_${s}`, parent: `elbow_${s}`, off: [0, -0.25, 0], drive: `wrist_${s}`, side: s },
    { id: `hip_${s}`, parent: 'root', off: [0.088 * m, -0.005, 0.0], drive: `hip_${s}`, side: s },
    { id: `knee_${s}`, parent: `hip_${s}`, off: [0, -0.43, 0], drive: `knee_${s}`, side: s },
    { id: `ankle_${s}`, parent: `knee_${s}`, off: [0, -0.44, 0], drive: `ankle_${s}`, side: s },
  );
}

// Handles: grab point -> which driver it rotates, and the segment direction (in the
// driver's local frame) that should aim at the cursor.
export const HANDLES = [
  { id: 'h_pelvis', at: 'root', atOff: [0, -0.02, 0.12], drives: 'root' },
  { id: 'h_lumbar', at: 'T0', drives: 'lumbar' },
  { id: 'h_thoracic', at: 'C0', drives: 'thoracic' },
  { id: 'h_neck', at: 'head', drives: 'neck' },
  { id: 'h_head', at: 'head', atOff: [0, 0.2, 0.02], drives: 'head' },
];
for (const s of ['l', 'r']) {
  const m = s === 'l' ? 1 : -1;
  HANDLES.push(
    { id: `h_shoulder_${s}`, at: `shoulder_${s}`, drives: `clav_${s}`, side: s },
    { id: `h_elbow_${s}`, at: `elbow_${s}`, drives: `shoulder_${s}`, side: s },
    { id: `h_wrist_${s}`, at: `wrist_${s}`, drives: `elbow_${s}`, side: s },
    { id: `h_hand_${s}`, at: `wrist_${s}`, atOff: [0, -0.17, 0.0], drives: `wrist_${s}`, side: s },
    { id: `h_knee_${s}`, at: `knee_${s}`, drives: `hip_${s}`, side: s },
    { id: `h_ankle_${s}`, at: `ankle_${s}`, drives: `knee_${s}`, side: s },
    { id: `h_toe_${s}`, at: `ankle_${s}`, atOff: [0, -0.05, 0.18], drives: `ankle_${s}`, side: s },
  );
}

// ---------------------------------------------------------------------------
// Geometry helpers
// ---------------------------------------------------------------------------
function ellipsoid(sx, sy, sz, ws = 28, hs = 20) {
  const g = new THREE.SphereGeometry(1, ws, hs);
  g.scale(sx, sy, sz);
  return g;
}
// Tapered capsule hanging along -Y from the origin (or +Y with up=true).
function limb(r1, r2, len, { bulge = 0, peak = 0.35, up = false, seg = 22 } = {}) {
  const pts = [];
  const capN = 6;
  // bottom cap (r2) from tip upward
  for (let i = 0; i <= capN; i++) {
    const t = (i / capN) * (Math.PI / 2);
    pts.push(new THREE.Vector2(r2 * Math.sin(t), -len - r2 * Math.cos(t)));
  }
  const bodyN = 10;
  for (let i = 1; i < bodyN; i++) {
    const f = 1 - i / bodyN; // from bottom (f=1) to top (f=0)
    const fy = 1 - f;
    const r = r1 + (r2 - r1) * f + bulge * Math.sin(Math.PI * Math.pow(1 - f, Math.log(0.5) / Math.log(1 - peak) || 1));
    pts.push(new THREE.Vector2(r, -len * f));
    void fy;
  }
  for (let i = capN; i >= 0; i--) {
    const t = (i / capN) * (Math.PI / 2);
    pts.push(new THREE.Vector2(r1 * Math.sin(t), r1 * Math.cos(t)));
  }
  const g = new THREE.LatheGeometry(pts, seg);
  if (up) g.rotateX(Math.PI);
  return g;
}

// Body parts: [joint id, geometry, position, rotation(deg)]
function bodyParts() {
  const P = [];
  const add = (joint, geom, pos = [0, 0, 0], rot = null, name = '') => P.push({ joint, geom, pos, rot, name });
  // Pelvis & torso
  add('root', ellipsoid(0.158, 0.105, 0.112), [0, 0.035, -0.012], null, 'pelvis');
  add('root', ellipsoid(0.085, 0.092, 0.082), [0.072, -0.03, -0.055], null, 'glute');
  add('root', ellipsoid(0.085, 0.092, 0.082), [-0.072, -0.03, -0.055], null, 'glute');
  add('L1', ellipsoid(0.135, 0.11, 0.1), [0, 0.02, 0.045], null, 'abdomen');
  add('T0', ellipsoid(0.145, 0.105, 0.11), [0, 0.04, 0.06], null, 'lower ribs');
  add('T1', ellipsoid(0.16, 0.125, 0.115), [0, 0.05, 0.06], null, 'chest');
  add('T2', ellipsoid(0.155, 0.075, 0.09), [0, 0.045, 0.035], null, 'upper chest');
  add('C0', limb(0.052, 0.046, 0.12, { up: true }), [0, -0.01, 0.0], null, 'neck');
  // Head
  add('head', ellipsoid(0.086, 0.108, 0.1), [0, 0.1, 0.02], null, 'skull');
  add('head', ellipsoid(0.066, 0.055, 0.072), [0, 0.04, 0.045], null, 'jaw');
  add('head', ellipsoid(0.014, 0.022, 0.02), [0, 0.085, 0.118], null, 'nose');
  for (const s of ['l', 'r']) {
    const m = s === 'l' ? 1 : -1;
    add(`clav_${s}`, limb(0.03, 0.035, 0.12, { seg: 14 }), [0.0, 0, -0.015], [0, 0, 90 * m], 'collar');
    add(`shoulder_${s}`, ellipsoid(0.056, 0.064, 0.058), [0.008 * m, -0.025, 0], null, 'deltoid');
    add(`shoulder_${s}`, limb(0.044, 0.035, 0.29, { bulge: 0.004 }), [0, 0, 0], null, 'upper arm');
    add(`elbow_${s}`, limb(0.036, 0.026, 0.25, { bulge: 0.005, peak: 0.25 }), [0, 0, 0], null, 'forearm');
    add(`wrist_${s}`, ellipsoid(0.019, 0.088, 0.043), [0, -0.085, 0.0], null, 'hand');
    add(`wrist_${s}`, ellipsoid(0.014, 0.034, 0.014), [-0.008 * m, -0.045, 0.042], [-25, 0, 0], 'thumb');
    add(`hip_${s}`, limb(0.078, 0.05, 0.43, { bulge: 0.006, peak: 0.3 }), [0, 0, 0], null, 'thigh');
    add(`knee_${s}`, limb(0.051, 0.034, 0.44, { bulge: 0.012, peak: 0.28 }), [0, 0, 0], null, 'shin');
    add(`knee_${s}`, ellipsoid(0.032, 0.036, 0.022), [0, -0.005, 0.042], null, 'kneecap');
    add(`ankle_${s}`, ellipsoid(0.043, 0.035, 0.125), [0, -0.041, 0.058], null, 'foot');
  }
  return P;
}

// Vertebrae (shown in X-ray mode)
function vertebrae() {
  const V = [];
  const per = { L0: 2, L1: 2, L2: 2, T0: 4, T1: 4, T2: 4, C0: 3, C1: 3 };
  const len = { L0: LS, L1: LS, L2: LS, T0: TS, T1: TS, T2: TS, C0: CS, C1: CS };
  const rad = { L: 0.026, T: 0.021, C: 0.017 };
  for (const [j, n] of Object.entries(per)) {
    for (let i = 0; i < n; i++) {
      V.push({ joint: j, y: len[j] * (i + 0.5) / n, r: rad[j[0]], h: len[j] / n * 0.62, region: j[0] });
    }
  }
  return V;
}

// ---------------------------------------------------------------------------
// Rig
// ---------------------------------------------------------------------------
export const SKIN_BASE = new THREE.Color('#dfe4df');

export class Rig {
  constructor() {
    this.group = new THREE.Group();
    this.joints = {};
    this.defs = {};
    for (const d of SKELETON) {
      const o = new THREE.Group();
      o.name = d.id;
      o.position.set(...d.off);
      o.userData.def = d;
      d.restQ = new THREE.Quaternion().setFromEuler(new THREE.Euler(...(d.rest || [0, 0, 0]).map(v => v * DEG), 'XYZ'));
      this.joints[d.id] = o;
      this.defs[d.id] = d;
      (d.parent ? this.joints[d.parent] : this.group).add(o);
    }
    this.skinMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.0 });
    this.meshes = [];
    for (const p of bodyParts()) {
      const g = p.geom;
      const n = g.attributes.position.count;
      const col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { col[i * 3] = SKIN_BASE.r; col[i * 3 + 1] = SKIN_BASE.g; col[i * 3 + 2] = SKIN_BASE.b; }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      g.computeBoundingSphere();
      const m = new THREE.Mesh(g, this.skinMat);
      m.position.set(...p.pos);
      if (p.rot) m.rotation.set(...p.rot.map(v => v * DEG));
      m.castShadow = true;
      m.receiveShadow = true;
      m.userData.joint = p.joint;
      m.userData.part = p.name;
      m.userData.driver = this.defs[p.joint].drive;
      this.joints[p.joint].add(m);
      this.meshes.push(m);
    }
    // vertebrae
    this.vertebrae = [];
    const vg = new THREE.CylinderGeometry(1, 1, 1, 14);
    for (const v of vertebrae()) {
      const mat = new THREE.MeshStandardMaterial({ color: '#efe9da', roughness: 0.5, transparent: true, opacity: 0.95 });
      const m = new THREE.Mesh(vg, mat);
      m.scale.set(v.r, v.h, v.r * 0.8);
      m.position.set(0, v.y, -0.035);
      m.userData.region = v.region;
      m.visible = false;
      m.renderOrder = 3;
      this.joints[v.joint].add(m);
      this.vertebrae.push(m);
    }
    // handles
    this.handles = [];
    const hg = new THREE.SphereGeometry(1, 16, 12);
    for (const h of HANDLES) {
      const mat = new THREE.MeshBasicMaterial({ color: '#1f6f68', depthTest: false, transparent: true, opacity: 0.9 });
      const m = new THREE.Mesh(hg, mat);
      const r = h.drives === 'root' ? 0.024 : 0.019;
      m.scale.setScalar(r);
      m.userData.baseScale = r;
      if (h.atOff) m.position.set(...h.atOff);
      m.renderOrder = 20;
      m.userData.handle = h;
      this.joints[h.at].add(m);
      this.handles.push(m);
    }
    this.pose = makeNeutralPose();
    this.applyPose(this.pose);
  }

  // Compose a driver's rotation (without rest) from its dof values, scaled by share.
  static driverQuat(driverKey, values, share = 1, out = new THREE.Quaternion()) {
    const d = DRIVERS[driverKey];
    const type = JOINT_TYPES[d.type];
    out.identity();
    const q = new THREE.Quaternion();
    for (const dof of type.dofs) {
      const v = (values && values[dof.k]) || 0;
      if (!v) continue;
      let sign = dof.sign;
      if (dof.mirror && d.side === 'r') sign = -sign;
      q.setFromAxisAngle(AX[dof.axis], sign * v * share * DEG);
      out.multiply(q);
    }
    return out;
  }

  applyPose(pose) {
    this.pose = pose;
    const q = new THREE.Quaternion();
    for (const d of SKELETON) {
      const o = this.joints[d.id];
      if (d.id === 'root') {
        const r = pose.root || {};
        o.position.set(...(r.p || [0, 0.925, 0]));
        if (r.q) o.quaternion.fromArray(r.q);
        else { Rig.driverQuat('root', r, 1, q); o.quaternion.copy(q); }
        continue;
      }
      Rig.driverQuat(d.drive, pose[d.drive], d.share || 1, q);
      o.quaternion.copy(d.restQ).multiply(q);
    }
    this.group.updateMatrixWorld(true);
  }

  worldPos(jointId, off, out = new THREE.Vector3()) {
    const o = this.joints[jointId];
    out.set(...(off || [0, 0, 0]));
    return out.applyMatrix4(o.matrixWorld);
  }
  worldAxis(jointId, axis, out = new THREE.Vector3()) {
    const o = this.joints[jointId];
    out.copy(AX[axis]).transformDirection(o.matrixWorld);
    return out;
  }
  worldDir(jointId, dir, out = new THREE.Vector3()) {
    out.set(...dir).transformDirection(this.joints[jointId].matrixWorld);
    return out;
  }

  setXray(on) {
    this.skinMat.transparent = on;
    this.skinMat.opacity = on ? 0.32 : 1;
    this.skinMat.depthWrite = !on;
    this.skinMat.needsUpdate = true;
    for (const v of this.vertebrae) v.visible = on;
    for (const m of this.meshes) m.castShadow = !on;
  }
  setHandles(on) { for (const h of this.handles) h.visible = on; }

  // ---- Drag-to-pose: aim a driver's segment at a world-space target --------
  // Returns updated dof values for the driver.
  aimDriver(driverKey, targetWorld) {
    const chain = SKELETON.filter(d => d.drive === driverKey);
    if (!chain.length || driverKey === 'root') return null;
    const first = this.joints[chain[0].id];
    const parent = first.parent;
    const parentInv = new THREE.Matrix4().copy(parent.matrixWorld).invert();
    const base = chain[0].off;
    const baseV = new THREE.Vector3(...base);
    const tgt = targetWorld.clone().applyMatrix4(parentInv).sub(baseV).normalize();
    const handle = HANDLES.find(h => h.drives === driverKey);
    const last = chain[chain.length - 1].id;
    const segEnd = handle.at === last ? new THREE.Vector3(...(handle.atOff || [0, 0, 0]))
      : new THREE.Vector3(...this.defs[handle.at].off).add(new THREE.Vector3(...(handle.atOff || [0, 0, 0])));
    const type = JOINT_TYPES[DRIVERS[driverKey].type];
    const cur = { ...(this.pose[driverKey] || {}) };
    const dofs = type.dofs.filter(d => !(d.k === 'rot' && type.dofs.length > 2) && d.k !== 'pron' && d.k !== 'horiz');
    const evalDir = (vals) => this._chainEndDir(chain, driverKey, vals, segEnd);
    let best = evalDir(cur).angleTo(tgt);
    let step = 12;
    for (let it = 0; it < 40 && step > 0.15; it++) {
      let improved = false;
      for (const dof of dofs) {
        for (const s of [1, -1]) {
          const trial = { ...cur, [dof.k]: THREE.MathUtils.clamp((cur[dof.k] || 0) + s * step, dof.min, dof.max) };
          const a = evalDir(trial).angleTo(tgt);
          if (a < best - 1e-5) { best = a; Object.assign(cur, trial); improved = true; }
        }
      }
      if (!improved) step *= 0.5;
    }
    for (const k in cur) cur[k] = Math.round(cur[k]);
    return cur;
  }
  // direction (in chain-parent frame) from chain base to the segment end point
  _chainEndDir(chain, driverKey, vals, segEnd) {
    const m = new THREE.Matrix4();
    const acc = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    for (const d of chain) {
      Rig.driverQuat(driverKey, vals, d.share || 1, q);
      const rq = d.restQ.clone().multiply(q);
      m.compose(new THREE.Vector3(...d.off), rq, new THREE.Vector3(1, 1, 1));
      acc.multiply(m);
    }
    const endLocal = segEnd.clone();
    const end = endLocal.applyMatrix4(acc);
    const base = new THREE.Vector3(...chain[0].off);
    return end.sub(base).normalize();
  }
}

export function makeNeutralPose() {
  return {
    root: { p: [0, 0.95, 0], yaw: 0, pitch: 0, lean: 0, roll: 0 },
    lumbar: {}, thoracic: {}, neck: {}, head: {},
    clav_l: {}, clav_r: {},
    shoulder_l: { abd: 6 }, shoulder_r: { abd: 6 },
    elbow_l: { flex: 10 }, elbow_r: { flex: 10 },
    wrist_l: {}, wrist_r: {},
    hip_l: {}, hip_r: {}, knee_l: { flex: 2 }, knee_r: { flex: 2 }, ankle_l: {}, ankle_r: {},
  };
}

// Expand a compact pose spec ("hip" applies to both sides, "hip_l" overrides) on top of a base.
export function buildPose(spec, base = makeNeutralPose()) {
  const p = JSON.parse(JSON.stringify(base));
  if (!spec) return p;
  for (const [k, v] of Object.entries(spec)) {
    if (k === 'root') { p.root = { ...p.root, ...v }; continue; }
    if (DRIVERS[k]) { p[k] = { ...(p[k] || {}), ...v }; continue; }
    if (DRIVERS[`${k}_l`]) {
      p[`${k}_l`] = { ...(p[`${k}_l`] || {}), ...v };
      p[`${k}_r`] = { ...(p[`${k}_r`] || {}), ...v };
    }
  }
  // second pass so side-specific keys always win regardless of order
  for (const [k, v] of Object.entries(spec)) if (DRIVERS[k] && DRIVERS[k].side) p[k] = { ...p[k], ...v };
  return p;
}

export function lerpPose(a, b, t, out) {
  const r = out || JSON.parse(JSON.stringify(b));
  for (const key of Object.keys(DRIVERS)) {
    if (key === 'root') continue;
    const A = a[key] || {}, B = b[key] || {};
    const o = (r[key] = {});
    const ks = new Set([...Object.keys(A), ...Object.keys(B)]);
    for (const k of ks) o[k] = (A[k] || 0) + ((B[k] || 0) - (A[k] || 0)) * t;
  }
  const ra = a.root || {}, rb = b.root || {};
  const pa = ra.p || [0, 0.925, 0], pb = rb.p || [0, 0.925, 0];
  r.root = { p: pa.map((v, i) => v + (pb[i] - v) * t) };
  // slerp orientation, then store as quaternion override
  const qa = Rig.driverQuat('root', ra), qb = Rig.driverQuat('root', rb);
  r.root.q = qa.slerp(qb, t).toArray();
  for (const k of ['yaw', 'pitch', 'lean', 'roll']) r.root[k] = (ra[k] || 0) + ((rb[k] || 0) - (ra[k] || 0)) * t;
  return r;
}
