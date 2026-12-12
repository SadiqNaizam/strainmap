// Photos -> posture.
//  1. Detect 33 body landmarks + a person mask with MediaPipe Pose (runs in the browser;
//     photos never leave the device).
//  2. Measure clinical-style posture angles straight from the photo (head forward,
//     craniovertebral angle, upper-back curve, shoulder/hip level...).
//  3. Fit the procedural rig to every photo at once (side + front + back) by matching
//     2D bone directions, so the 3D avatar can be fed to the strain model.
//  4. Find the closest sample postures.
import * as THREE from 'three';
import { Rig, SKELETON, JOINT_TYPES, DRIVERS, DEG, makeNeutralPose, buildPose } from './rig.js';

// ---------------------------------------------------------------------------
// Detector
// ---------------------------------------------------------------------------
const MP_BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.2';
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task';

let visionP = null;
function loadVision() {
  if (!visionP) {
    visionP = (async () => {
      const src = `${MP_BASE}/vision_bundle.mjs`;
      const mp = await import(src);
      const files = await mp.FilesetResolver.forVisionTasks(`${MP_BASE}/wasm`);
      return { mp, files };
    })();
    visionP.catch(() => { visionP = null; });
  }
  return visionP;
}

let detectorP = null;
export function loadDetector() {
  if (!detectorP) {
    detectorP = (async () => {
      const { mp, files } = await loadVision();
      const opts = (delegate) => ({
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode: 'IMAGE', numPoses: 1, outputSegmentationMasks: true,
        minPoseDetectionConfidence: 0.3, minPosePresenceConfidence: 0.3,
      });
      try { return await mp.PoseLandmarker.createFromOptions(files, opts('GPU')); }
      catch (e) { return mp.PoseLandmarker.createFromOptions(files, opts('CPU')); }
    })();
    detectorP.catch(() => { detectorP = null; });
  }
  return detectorP;
}

// A second detector for live video (tracks between frames, no body mask).
let videoP = null;
export function loadVideoDetector() {
  if (!videoP) {
    videoP = (async () => {
      const { mp, files } = await loadVision();
      const opts = (delegate) => ({
        baseOptions: { modelAssetPath: MODEL_URL, delegate },
        runningMode: 'VIDEO', numPoses: 1,
        minPoseDetectionConfidence: 0.5, minPosePresenceConfidence: 0.5, minTrackingConfidence: 0.5,
      });
      try { return await mp.PoseLandmarker.createFromOptions(files, opts('GPU')); }
      catch (e) { return mp.PoseLandmarker.createFromOptions(files, opts('CPU')); }
    })();
    videoP.catch(() => { videoP = null; });
  }
  return videoP;
}

export function blobToImage(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const im = new Image();
    im.onload = () => { URL.revokeObjectURL(url); resolve(im); };
    im.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read that image.')); };
    im.src = url;
  });
}

// Downscale (and bake EXIF orientation) into a canvas + a compact JPEG for storage.
export async function prepareImage(blob, maxSide = 1280) {
  const im = await blobToImage(blob);
  const k = Math.min(1, maxSide / Math.max(im.naturalWidth, im.naturalHeight));
  const w = Math.round(im.naturalWidth * k), h = Math.round(im.naturalHeight * k);
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  c.getContext('2d').drawImage(im, 0, 0, w, h);
  const jpeg = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
  return { canvas: c, blob: jpeg, w, h };
}

function shrinkMask(f32, mw, mh, maxSide = 384) {
  const k = Math.min(1, maxSide / Math.max(mw, mh));
  const w = Math.max(1, Math.round(mw * k)), h = Math.max(1, Math.round(mh * k));
  const data = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const sy = Math.min(mh - 1, Math.floor((y + 0.5) / k));
    for (let x = 0; x < w; x++) {
      const sx = Math.min(mw - 1, Math.floor((x + 0.5) / k));
      data[y * w + x] = Math.round(Math.max(0, Math.min(1, f32[sy * mw + sx])) * 255);
    }
  }
  return { w, h, data };
}

// Returns { lm: [{x,y,z,v}] in image pixels, mask: {w,h,data} | null } or null if nobody found.
export async function detectPose(canvas) {
  const det = await loadDetector();
  const res = det.detect(canvas);
  const masks = res.segmentationMasks || [];
  try {
    const lm = res.landmarks && res.landmarks[0];
    if (!lm) return null;
    const w = canvas.width, h = canvas.height;
    const pts = lm.map((p) => ({ x: p.x * w, y: p.y * h, z: p.z * w, v: p.visibility ?? 1 }));
    let mask = null;
    if (masks[0]) mask = shrinkMask(masks[0].getAsFloat32Array(), masks[0].width, masks[0].height);
    return { lm: pts, mask };
  } finally {
    for (const m of masks) m.close && m.close();
  }
}

// ---------------------------------------------------------------------------
// Landmarks and views
// ---------------------------------------------------------------------------
export const LM = {
  nose: 0, eyeL: 2, eyeR: 5, earL: 7, earR: 8, shL: 11, shR: 12, elL: 13, elR: 14, wrL: 15, wrR: 16,
  hdL: 19, hdR: 20, hipL: 23, hipR: 24, knL: 25, knR: 26, anL: 27, anR: 28, heL: 29, heR: 30, ftL: 31, ftR: 32,
};
const LR_PAIRS = [[1, 4], [2, 5], [3, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16], [17, 18], [19, 20], [21, 22], [23, 24], [25, 26], [27, 28], [29, 30], [31, 32]];
// Points the person can drag to correct, with labels (image is shown un-mirrored).
export const EDIT_POINTS = [
  ['nose', 'Nose'], ['earL', 'Left ear'], ['earR', 'Right ear'], ['eyeL', 'Left eye'], ['eyeR', 'Right eye'],
  ['shL', 'Left shoulder'], ['shR', 'Right shoulder'], ['elL', 'Left elbow'], ['elR', 'Right elbow'],
  ['wrL', 'Left wrist'], ['wrR', 'Right wrist'], ['hipL', 'Left hip'], ['hipR', 'Right hip'],
  ['knL', 'Left knee'], ['knR', 'Right knee'], ['anL', 'Left ankle'], ['anR', 'Right ankle'],
  ['heL', 'Left heel'], ['heR', 'Right heel'], ['ftL', 'Left toes'], ['ftR', 'Right toes'],
];
export const SKELETON_LINES = [
  ['shL', 'shR'], ['hipL', 'hipR'], ['shL', 'hipL'], ['shR', 'hipR'],
  ['shL', 'elL'], ['elL', 'wrL'], ['shR', 'elR'], ['elR', 'wrR'],
  ['hipL', 'knL'], ['knL', 'anL'], ['anL', 'heL'], ['heL', 'ftL'], ['anL', 'ftL'],
  ['hipR', 'knR'], ['knR', 'anR'], ['anR', 'heR'], ['heR', 'ftR'], ['anR', 'ftR'],
  ['earL', 'eyeL'], ['eyeL', 'nose'], ['nose', 'eyeR'], ['eyeR', 'earR'],
];

export const VIEWS = {
  left: { label: 'Left side', az: 90 },
  right: { label: 'Right side', az: -90 },
  front: { label: 'Front', az: 0 },
  back: { label: 'Back', az: 180 },
};
export const isSide = (view) => view === 'left' || view === 'right';

const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
// visibility-weighted midpoint (in a side view the far ear/shoulder is a guess)
function wmid(a, b) {
  const wa = Math.max(0.05, a.v ?? 1), wb = Math.max(0.05, b.v ?? 1);
  return { x: (a.x * wa + b.x * wb) / (wa + wb), y: (a.y * wa + b.y * wb) / (wa + wb), v: Math.max(a.v ?? 1, b.v ?? 1) };
}

export function guessView(lm) {
  const torso = Math.max(1, dist(mid(lm[11], lm[12]), mid(lm[23], lm[24])));
  const ratio = (dist(lm[11], lm[12]) + dist(lm[23], lm[24])) / 2 / torso;
  const face = (lm[0].v + lm[2].v + lm[5].v) / 3;
  if (ratio < 0.36) {
    const ear = lm[7].v >= lm[8].v ? lm[7] : lm[8];
    let dir = lm[0].x - ear.x;
    if (Math.abs(dir) < torso * 0.04) dir = lm[31].x + lm[32].x - lm[29].x - lm[30].x;
    return dir < 0 ? 'left' : 'right';
  }
  return face > 0.5 ? 'front' : 'back';
}

// Make left/right labels agree with the chosen view (the detector is trained mostly on
// front-facing people and can flip sides on back views).
export function orientLandmarks(lm, view) {
  const out = lm.map((p) => ({ ...p }));
  let swap = false;
  if (view === 'front') swap = out[11].x + out[23].x < out[12].x + out[24].x;
  else if (view === 'back') swap = out[11].x + out[23].x > out[12].x + out[24].x;
  if (swap) for (const [a, b] of LR_PAIRS) [out[a], out[b]] = [out[b], out[a]];
  return out;
}

// Which way the person faces in the image (+1 = toward image right). Side views only.
export const facingSign = (view) => (view === 'right' ? 1 : -1);

// Is the person sitting in this photo? (thigh well away from vertical)
export function photoPosture(photo) {
  const lm = photo.lm;
  const hip = wmid(lm[23], lm[24]), knee = wmid(lm[25], lm[26]), ank = wmid(lm[27], lm[28]);
  const sh = wmid(lm[11], lm[12]);
  const torso = Math.max(1, dist(hip, sh));
  const trunkAng = Math.abs(Math.atan2(sh.x - hip.x, hip.y - sh.y)) / DEG;
  if (trunkAng > 60) return 'lying';
  if (isSide(photo.view)) {
    const thigh = Math.abs(Math.atan2(knee.x - hip.x, knee.y - hip.y)) / DEG;
    return thigh > 45 ? 'sitting' : 'standing';
  }
  // front/back: thigh foreshortened when sitting
  const thighLen = dist(hip, knee), shinLen = dist(knee, ank);
  return thighLen < 0.62 * shinLen || thighLen < 0.45 * torso ? 'sitting' : 'standing';
}

// ---------------------------------------------------------------------------
// Back outline from the person mask (side views)
// ---------------------------------------------------------------------------
function maskVal(photo, x, y) {
  const m = photo.mask;
  const mx = Math.floor((x / photo.w) * m.w), my = Math.floor((y / photo.h) * m.h);
  if (mx < 0 || my < 0 || mx >= m.w || my >= m.h) return 0;
  return m.data[my * m.w + mx];
}
// Point on the back surface at fraction f of the hip->shoulder axis (null if not found)
export function backPoint(photo, f) {
  if (!photo.mask || !isSide(photo.view)) return null;
  const lm = photo.lm;
  const hip = wmid(lm[23], lm[24]), sh = wmid(lm[11], lm[12]);
  const ax = sh.x - hip.x, ay = sh.y - hip.y;
  const L = Math.hypot(ax, ay);
  if (L < 10) return null;
  const ux = ax / L, uy = ay / L;
  let nx = uy, ny = -ux;
  if (Math.sign(nx) !== -facingSign(photo.view)) { nx = -nx; ny = -ny; }
  const cx = hip.x + ax * f, cy = hip.y + ay * f;
  const step = Math.max(0.5, (photo.w / photo.mask.w) * 0.5);
  let inside = maskVal(photo, cx, cy) >= 128;
  let lastIn = inside ? { x: cx, y: cy } : null;
  for (let d = step; d < L * 0.7; d += step) {
    const x = cx + nx * d, y = cy + ny * d;
    const v = maskVal(photo, x, y) >= 128;
    if (v) { inside = true; lastIn = { x, y }; } else if (inside) return lastIn;
  }
  return null;
}
// Sample the back outline between two axis fractions
export function backOutline(photo, f0 = 0.1, f1 = 1.05, n = 24) {
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const f = f0 + ((f1 - f0) * i) / n;
    const p = backPoint(photo, f);
    if (p) pts.push({ ...p, f });
  }
  return pts;
}
// Bend of an outline segment, as the arc angle of the best circle through it (degrees).
// Positive = bulging away from the body (rounded), negative = hollow.
function arcAngle(photo, f0, f1) {
  const pts = backOutline(photo, f0, f1, 14);
  if (pts.length < 8) return null;
  const a = pts[0], b = pts[pts.length - 1];
  const cx = b.x - a.x, cy = b.y - a.y;
  const chord = Math.hypot(cx, cy);
  if (chord < 8) return null;
  // signed distance from chord, positive toward the back side
  const back = -facingSign(photo.view);
  let nx = cy / chord, ny = -cx / chord;
  if (Math.sign(nx) !== back) { nx = -nx; ny = -ny; }
  let sag = 0, wsum = 0;
  for (const p of pts.slice(1, -1)) {
    const t = ((p.x - a.x) * cx + (p.y - a.y) * cy) / (chord * chord);
    const w = Math.sin(Math.PI * t); // weight the middle
    sag += ((p.x - a.x) * nx + (p.y - a.y) * ny) * w;
    wsum += w * w;
  }
  const s = wsum ? sag / wsum : 0; // least-squares parabola height
  return (8 * s / chord) / DEG;
}

// ---------------------------------------------------------------------------
// Forward kinematics on the bare skeleton (fast; no meshes)
// ---------------------------------------------------------------------------
const NJ = SKELETON.length;
const JIDX = Object.fromEntries(SKELETON.map((d, i) => [d.id, i]));
const PARENT = SKELETON.map((d) => (d.parent ? JIDX[d.parent] : -1));
const REST_Q = SKELETON.map((d) => new THREE.Quaternion().setFromEuler(new THREE.Euler(...(d.rest || [0, 0, 0]).map((v) => v * DEG), 'XYZ')));
const OFF = SKELETON.map((d) => new THREE.Vector3(...d.off));
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _m = new THREE.Matrix4(), _one = new THREE.Vector3(1, 1, 1), _zero = new THREE.Vector3();
function fk(pose, mats) {
  for (let i = 0; i < NJ; i++) {
    const d = SKELETON[i];
    if (i === 0) { Rig.driverQuat('root', pose.root, 1, _q); mats[0].compose(_zero, _q, _one); continue; }
    Rig.driverQuat(d.drive, pose[d.drive], d.share || 1, _q);
    _q2.copy(REST_Q[i]).multiply(_q);
    _m.compose(OFF[i], _q2, _one);
    mats[i].multiplyMatrices(mats[PARENT[i]], _m);
  }
  return mats;
}
const newMats = () => SKELETON.map(() => new THREE.Matrix4());

// Rig points that correspond to detector landmarks (joint, local offset)
const KP = {
  nose: ['head', [0, 0.08, 0.135]],
  eyeL: ['head', [0.032, 0.11, 0.095]], eyeR: ['head', [-0.032, 0.11, 0.095]],
  earL: ['head', [0.082, 0.1, 0.0]], earR: ['head', [-0.082, 0.1, 0.0]],
  shL: ['shoulder_l'], shR: ['shoulder_r'], elL: ['elbow_l'], elR: ['elbow_r'], wrL: ['wrist_l'], wrR: ['wrist_r'],
  hdL: ['wrist_l', [0, -0.1, 0.01]], hdR: ['wrist_r', [0, -0.1, 0.01]],
  hipL: ['root', [0.11, -0.01, 0]], hipR: ['root', [-0.11, -0.01, 0]],
  knL: ['knee_l'], knR: ['knee_r'], anL: ['ankle_l'], anR: ['ankle_r'],
  heL: ['ankle_l', [0, -0.065, -0.045]], heR: ['ankle_r', [0, -0.065, -0.045]],
  ftL: ['ankle_l', [0, -0.07, 0.165]], ftR: ['ankle_r', [0, -0.07, 0.165]],
  // back surface (matched against the mask outline in side views)
  b0: ['root', [0, 0.07, -0.112]], b1: ['L1', [0, 0.02, -0.06]], b2: ['T0', [0, 0.03, -0.058]], b3: ['T1', [0, 0.05, -0.062]], b4: ['T2', [0, 0.07, -0.056]],
  headTop: ['head', [0, 0.208, 0.02]], sole: ['ankle_l', [0, -0.076, 0.05]],
};
const KP_NAMES = Object.keys(KP);
const KP_J = KP_NAMES.map((n) => JIDX[KP[n][0]]);
const KP_O = KP_NAMES.map((n) => new THREE.Vector3(...(KP[n][1] || [0, 0, 0])));
const KPI = Object.fromEntries(KP_NAMES.map((n, i) => [n, i]));
function keypoints(mats, out) {
  for (let i = 0; i < KP_NAMES.length; i++) out[i].copy(KP_O[i]).applyMatrix4(mats[KP_J[i]]);
  return out;
}
const newKps = () => KP_NAMES.map(() => new THREE.Vector3());
function kpMid(k, a, b, out = new THREE.Vector3()) { return out.copy(k[KPI[a]]).add(k[KPI[b]]).multiplyScalar(0.5); }

// Standing height of the rig (top of skull to sole), used to convert pixels to cm.
const NEUTRAL = makeNeutralPose();
const neutralK = keypoints(fk(NEUTRAL, newMats()), newKps());
export const RIG_HEIGHT = neutralK[KPI.headTop].y - neutralK[KPI.sole].y;

// Where the back sample points sit along the rig's own hip->shoulder axis
const BACK_NAMES = ['b0', 'b1', 'b2', 'b3', 'b4'];
const BACK_F = (() => {
  const hip = kpMid(neutralK, 'hipL', 'hipR'), sh = kpMid(neutralK, 'shL', 'shR');
  const ax = sh.clone().sub(hip), L2 = ax.lengthSq();
  return BACK_NAMES.map((n) => neutralK[KPI[n]].clone().sub(hip).dot(ax) / L2);
})();

// ---------------------------------------------------------------------------
// Fitting
// ---------------------------------------------------------------------------
// [a, b, weight, kind]; a/b are keypoint names or the midpoints hipM/shM/earM.
// Kinds 'head', 'face', 'line', 'hand', 'foot' compare direction only: their lengths
// depend on face shape, hip width and where the detector puts the point.
const BONES = [
  ['hipM', 'shM', 3, 'trunk'], ['shM', 'earM', 3, 'neck'], ['earM', 'nose', 1.2, 'head'],
  ['eyeL', 'eyeR', 0.6, 'face'], ['earL', 'earR', 0.6, 'face'],
  ['shL', 'shR', 1.2, 'line'], ['hipL', 'hipR', 1.2, 'line'],
  ['shL', 'elL', 1.5], ['elL', 'wrL', 1.0], ['wrL', 'hdL', 0.25, 'hand'],
  ['shR', 'elR', 1.5], ['elR', 'wrR', 1.0], ['wrR', 'hdR', 0.25, 'hand'],
  ['hipL', 'knL', 2], ['knL', 'anL', 2], ['heL', 'ftL', 0.6, 'foot'],
  ['hipR', 'knR', 2], ['knR', 'anR', 2], ['heR', 'ftR', 0.6, 'foot'],
  ['b0', 'b1', 1.4, 'back'], ['b1', 'b2', 1.4, 'back'], ['b2', 'b3', 1.4, 'back'], ['b3', 'b4', 1.4, 'back'],
];

const FIT_DOFS = [
  ['root', 'pitch'], ['root', 'lean'],
  ['lumbar', 'flex'], ['lumbar', 'lat'], ['lumbar', 'rot'],
  ['thoracic', 'flex'], ['thoracic', 'lat'], ['thoracic', 'rot'],
  ['neck', 'flex'], ['neck', 'lat'], ['neck', 'rot'], ['head', 'flex'],
];
for (const s of ['l', 'r']) {
  FIT_DOFS.push(
    [`clav_${s}`, 'prot'], [`clav_${s}`, 'elev'],
    [`shoulder_${s}`, 'flex'], [`shoulder_${s}`, 'abd'], [`shoulder_${s}`, 'rot'],
    [`elbow_${s}`, 'flex'], [`wrist_${s}`, 'flex'],
    [`hip_${s}`, 'flex'], [`hip_${s}`, 'abd'], [`hip_${s}`, 'rot'],
    [`knee_${s}`, 'flex'], [`ankle_${s}`, 'flex'],
  );
}
const DIR_KINDS = new Set(['head', 'face', 'line', 'hand', 'foot']);
// DOFs a single camera angle can't see: out-of-plane for side views, depth for front views
const FRONTAL_DOFS = new Set(['root.lean', 'lumbar.lat', 'lumbar.rot', 'thoracic.lat', 'thoracic.rot', 'neck.lat', 'neck.rot',
  'clav.elev', 'shoulder.abd', 'shoulder.rot', 'hip.abd', 'hip.rot']);
const SAGITTAL_DOFS = new Set(['root.pitch', 'lumbar.flex', 'thoracic.flex', 'neck.flex', 'head.flex', 'clav.prot', 'hip.flex', 'knee.flex', 'ankle.flex']);
const CORE = new Set(['root.pitch', 'root.lean', 'lumbar.flex', 'thoracic.flex', 'neck.flex', 'head.flex',
  'hip_l.flex', 'hip_r.flex', 'knee_l.flex', 'knee_r.flex', 'shoulder_l.flex', 'shoulder_r.flex', 'elbow_l.flex', 'elbow_r.flex']);

// Priors: [mean, sd] by joint type; sitting overrides
const PRIORS = {
  standing: {
    'root.pitch': [0, 22], 'root.lean': [0, 6],
    'lumbar.flex': [0, 22], 'lumbar.lat': [0, 8], 'lumbar.rot': [0, 8],
    'thoracic.flex': [0, 22], 'thoracic.lat': [0, 8], 'thoracic.rot': [0, 10],
    'neck.flex': [0, 26], 'neck.lat': [0, 10], 'neck.rot': [0, 25], 'head.flex': [0, 20],
    'clav.prot': [0, 20], 'clav.elev': [0, 8],
    'shoulder.flex': [0, 50], 'shoulder.abd': [6, 40], 'shoulder.rot': [0, 30],
    'elbow.flex': [15, 60], 'wrist.flex': [0, 30],
    'hip.flex': [0, 40], 'hip.abd': [0, 12], 'hip.rot': [0, 15],
    'knee.flex': [5, 40], 'ankle.flex': [0, 15],
  },
  sitting: {
    'root.pitch': [-8, 28], 'hip.flex': [80, 25], 'knee.flex': [85, 40], 'elbow.flex': [40, 60], 'shoulder.flex': [15, 50],
  },
};
function priorFor(posture, drv, k) {
  const t = DRIVERS[drv].type;
  const key = `${t}.${k}`;
  return (posture === 'sitting' && PRIORS.sitting[key]) || PRIORS.standing[key] || [0, 30];
}
const SYM = [['clav', 'prot'], ['clav', 'elev'], ['shoulder', 'flex'], ['shoulder', 'abd'], ['elbow', 'flex'], ['hip', 'flex'], ['hip', 'abd'], ['knee', 'flex'], ['ankle', 'flex']];
const LAMBDA_PRIOR = 0.003, LAMBDA_SYM = 0.004, LAMBDA_CAM = 0.01;

const vw = (v) => Math.max(0, Math.min(1, ((v ?? 1) - 0.25) / 0.5));

// Observed 2D targets per photo
function observe(photo) {
  const lm = photo.lm;
  const side = isSide(photo.view);
  const o = {};
  for (const [name, i] of Object.entries(LM)) o[name] = { x: lm[i].x, y: lm[i].y, w: vw(lm[i].v) };
  const m = (a, b) => { const p = wmid(lm[LM[a]], lm[LM[b]]); return { x: p.x, y: p.y, w: Math.max(o[a].w, o[b].w) }; };
  o.hipM = m('hipL', 'hipR'); o.shM = m('shL', 'shR'); o.earM = m('earL', 'earR');
  const L = Math.max(10, dist(o.hipM, o.shM));
  BACK_F.forEach((f, i) => {
    const p = photo.backPts ? photo.backPts[i] : backPoint(photo, f);
    o[BACK_NAMES[i]] = p ? { x: p.x, y: p.y, w: 1 } : { x: 0, y: 0, w: 0 };
  });
  const bones = [];
  for (const [a, b, wt, kind] of BONES) {
    let w = wt * Math.min(o[a].w, o[b].w);
    if (kind === 'back' && !side) w = 0;
    if (kind === 'face' && side) w *= 0.15;
    // eyes/ears bunched together = the detector didn't really find the face
    if (kind === 'face' && !side && dist(o[a], o[b]) < 0.12 * Math.max(10, dist(o.shL, o.shR))) w = 0;
    if (w <= 0) continue;
    const px = o[b].x - o[a].x, py = o[b].y - o[a].y;
    bones.push({ a, b, w, px, py, dir: DIR_KINDS.has(kind), len: Math.hypot(px, py) });
  }
  return { bones, L, az0: VIEWS[photo.view].az };
}

function kpGet(k, name, out) {
  if (name === 'hipM') return kpMid(k, 'hipL', 'hipR', out);
  if (name === 'shM') return kpMid(k, 'shL', 'shR', out);
  if (name === 'earM') return kpMid(k, 'earL', 'earR', out);
  return out.copy(k[KPI[name]]);
}

// Residuals for one photo: scale-free mismatch of 2D bone vectors (in torso lengths).
// Writes into out[j..] and returns the next index; the fitted scale goes to obs.scale.
const _a = new THREE.Vector3(), _b = new THREE.Vector3();
function photoResiduals(obs, k, az, out, j) {
  const c = Math.cos(az * DEG), s = Math.sin(az * DEG);
  let num = 0, den = 0;
  const q = obs._q || (obs._q = new Float64Array(obs.bones.length * 2));
  obs.bones.forEach((bn, i) => {
    kpGet(k, bn.a, _a); kpGet(k, bn.b, _b);
    const dx = _b.x - _a.x, dy = _b.y - _a.y, dz = _b.z - _a.z;
    const u = dx * c - dz * s, v = -dy;
    q[i * 2] = u; q[i * 2 + 1] = v;
    if (bn.dir) return;
    num += bn.w * (u * bn.px + v * bn.py);
    den += bn.w * (u * u + v * v);
  });
  const sc = den > 1e-9 ? Math.max(1e-6, num / den) : 1;
  obs.scale = sc;
  obs.bones.forEach((bn, i) => {
    const sw = Math.sqrt(bn.w) / obs.L;
    let ex = sc * q[i * 2], ey = sc * q[i * 2 + 1];
    if (bn.dir) {
      // same length as observed, compare direction only
      const l = Math.hypot(ex, ey);
      if (l > 1e-9) { ex *= bn.len / l; ey *= bn.len / l; }
    }
    out[j++] = sw * (ex - bn.px);
    out[j++] = sw * (ey - bn.py);
  });
  return j;
}
const sumsq = (r, n = r.length) => { let e = 0; for (let i = 0; i < n; i++) e += r[i] * r[i]; return e; };

// Solve A x = b (n x n, row-major) in place by Gaussian elimination with partial pivoting.
function solve(A, b, n) {
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r * n + c]) > Math.abs(A[piv * n + c])) piv = r;
    if (Math.abs(A[piv * n + c]) < 1e-12) continue;
    if (piv !== c) {
      for (let k = 0; k < n; k++) { const t = A[c * n + k]; A[c * n + k] = A[piv * n + k]; A[piv * n + k] = t; }
      const t = b[c]; b[c] = b[piv]; b[piv] = t;
    }
    for (let r = c + 1; r < n; r++) {
      const f = A[r * n + c] / A[c * n + c];
      if (!f) continue;
      for (let k = c; k < n; k++) A[r * n + k] -= f * A[c * n + k];
      b[r] -= f * b[c];
    }
  }
  for (let c = n - 1; c >= 0; c--) {
    let v = b[c];
    for (let k = c + 1; k < n; k++) v -= A[c * n + k] * b[k];
    b[c] = Math.abs(A[c * n + c]) < 1e-12 ? 0 : v / A[c * n + c];
  }
  return b;
}

function cloneDeep(o) { return JSON.parse(JSON.stringify(o)); }

function initPose(posture) {
  if (posture === 'sitting') {
    return buildPose({ root: { p: [0, 0.55, 0], pitch: -6 }, hip: { flex: 82 }, knee: { flex: 85 }, shoulder: { flex: 15, abd: 6 }, elbow: { flex: 40 } });
  }
  return makeNeutralPose();
}

function runFit(observations, posture, cover) {
  const pose = initPose(posture);
  for (const [drv] of FIT_DOFS) pose[drv] = pose[drv] || {};
  const cams = observations.map(() => 0);
  const mats = newMats(), k = newKps();
  const params = FIT_DOFS.map(([drv, key]) => {
    const dof = JOINT_TYPES[DRIVERS[drv].type].dofs.find((d) => d.k === key);
    let [mu, sd] = priorFor(posture, drv, key);
    const tk = `${DRIVERS[drv].type}.${key}`;
    if (!cover.frontal && FRONTAL_DOFS.has(tk)) sd /= 5;
    if (!cover.side && SAGITTAL_DOFS.has(tk)) sd /= 2;
    return { id: `${drv}.${key}`, drv, key, min: dof.min, max: dof.max, mu, sd };
  });
  observations.forEach((_, i) => params.push({ cam: i, min: -40, max: 40, mu: 0, sd: cover.n > 1 ? 25 : 12 }));
  const nP = params.length, nObs = observations.length;
  const set = (p, v) => { if (p.cam != null) cams[p.cam] = v; else pose[p.drv][p.key] = v; };
  const x = new Float64Array(params.map((p) => (p.cam != null ? 0 : pose[p.drv][p.key] || 0)));
  const sP = Math.sqrt(LAMBDA_PRIOR * nObs), sS = Math.sqrt(LAMBDA_SYM * nObs), sC = Math.sqrt(LAMBDA_CAM * nObs);

  // All residuals (data + priors) for parameter vector xv; also applies xv to the pose.
  const residuals = (xv, out) => {
    params.forEach((p, i) => set(p, xv[i]));
    fk(pose, mats); keypoints(mats, k);
    let j = 0;
    observations.forEach((o, i) => { j = photoResiduals(o, k, o.az0 + cams[i], out, j); });
    params.forEach((p, i) => { out[j++] = (p.cam != null ? sC : sP) * (xv[i] - p.mu) / p.sd; });
    for (const [t, key] of SYM) out[j++] = sS * ((pose[`${t}_l`][key] || 0) - (pose[`${t}_r`][key] || 0)) / 20;
    return j;
  };
  const m = residuals(x, new Float64Array(4096));
  let r = new Float64Array(m), r2 = new Float64Array(m);
  residuals(x, r);
  let E = sumsq(r);

  // 1) coarse coordinate search on the big joints to land in the right basin
  const core = params.map((p, i) => [p, i]).filter(([p]) => p.cam != null || CORE.has(p.id));
  for (let step = 24; step >= 3; step /= 2) {
    for (let pass = 0; pass < 6; pass++) {
      let improved = false;
      for (const [p, i] of core) {
        for (const sgn of [1, -1]) {
          const old = x[i];
          x[i] = Math.max(p.min, Math.min(p.max, old + sgn * step));
          if (x[i] === old) continue;
          residuals(x, r2);
          const e = sumsq(r2);
          if (e < E - 1e-12) { E = e; [r, r2] = [r2, r]; improved = true; break; }
          x[i] = old;
        }
      }
      if (!improved) break;
    }
  }
  residuals(x, r);

  // 2) Levenberg-Marquardt on everything (handles the coupled spine/pelvis moves)
  const J = new Float64Array(m * nP), A = new Float64Array(nP * nP), g = new Float64Array(nP), dx = new Float64Array(nP), xn = new Float64Array(nP);
  let lambda = 1e-3;
  for (let it = 0; it < 80; it++) {
    for (let c = 0; c < nP; c++) {
      const old = x[c];
      let h = 0.25;
      if (old + h > params[c].max) h = -h;
      x[c] = old + h;
      residuals(x, r2);
      x[c] = old;
      for (let i = 0; i < m; i++) J[i * nP + c] = (r2[i] - r[i]) / h;
    }
    for (let a = 0; a < nP; a++) {
      let gs = 0;
      for (let i = 0; i < m; i++) gs += J[i * nP + a] * r[i];
      g[a] = gs;
      for (let b2 = a; b2 < nP; b2++) {
        let s2 = 0;
        for (let i = 0; i < m; i++) s2 += J[i * nP + a] * J[i * nP + b2];
        A[a * nP + b2] = A[b2 * nP + a] = s2;
      }
    }
    let accepted = false, Enew = E;
    for (let tries = 0; tries < 10; tries++) {
      const M = Float64Array.from(A);
      for (let a = 0; a < nP; a++) { M[a * nP + a] += lambda * (A[a * nP + a] + 1e-6); dx[a] = -g[a]; }
      solve(M, dx, nP);
      for (let a = 0; a < nP; a++) xn[a] = Math.max(params[a].min, Math.min(params[a].max, x[a] + dx[a]));
      residuals(xn, r2);
      Enew = sumsq(r2);
      if (Enew < E) { accepted = true; break; }
      lambda *= 5;
    }
    if (!accepted) break;
    const gain = E - Enew;
    x.set(xn); [r, r2] = [r2, r]; E = Enew;
    lambda = Math.max(1e-7, lambda / 4);
    if (gain < 1e-7 * Math.max(1e-6, E)) break;
  }
  for (let i = 0; i < nP; i++) if (params[i].cam == null) x[i] = Math.round(x[i] * 2) / 2;
  residuals(x, r);
  E = sumsq(r);
  const photoCams = observations.map((o, i) => {
    const out = new Float64Array(o.bones.length * 2);
    photoResiduals(o, k, o.az0 + cams[i], out, 0);
    return { az: o.az0 + cams[i], scale: o.scale, err: sumsq(out) };
  });
  const dataErr = photoCams.reduce((s, c) => s + c.err, 0);
  return { pose, cams: photoCams, energy: E, dataErr, posture };
}

// Fit the rig to one or more photos of the same posture.
// photos: [{ lm (oriented), mask, w, h, view }]
// opts.posture: 'auto' | 'standing' | 'sitting'
export function fitPhotos(photos, opts = {}) {
  const observations = photos.map(observe);
  const counts = { standing: 0, sitting: 0 };
  for (const p of photos) { const k = photoPosture(p); if (counts[k] != null) counts[k]++; }
  const cover = { side: photos.some((p) => isSide(p.view)), frontal: photos.some((p) => !isSide(p.view)), n: photos.length };
  const forced = opts.posture === 'standing' || opts.posture === 'sitting' ? opts.posture : null;
  const tries = (forced ? [forced] : ['standing', 'sitting']).map((posture) => runFit(observations, posture, cover));
  // a small nudge toward what the photos look like
  for (const t of tries) if (counts[t.posture] < counts[t.posture === 'sitting' ? 'standing' : 'sitting']) t.energy *= 1.15;
  tries.sort((a, b) => a.energy - b.energy);
  const fit = tries[0];
  const hipFlex = ((fit.pose.hip_l.flex || 0) + (fit.pose.hip_r.flex || 0)) / 2;
  fit.posture = forced || (hipFlex > 45 ? 'sitting' : 'standing');
  // fit quality: mean bone-direction error per photo, roughly in torso lengths
  const rms = Math.sqrt(fit.dataErr / Math.max(1, observations.reduce((s, o) => s + o.bones.reduce((a, b) => a + b.w, 0), 0)));
  fit.quality = rms < 0.07 ? 'good' : rms < 0.13 ? 'fair' : 'poor';
  fit.rms = rms;
  return fit;
}

// ---------------------------------------------------------------------------
// Measurements straight from the photos
// ---------------------------------------------------------------------------
export const METRICS = {
  headFwd: { label: 'Head forward of shoulders', unit: 'cm', dp: 1, better: 'lower', good: 3, watch: 6, views: 'side',
    help: 'How far the ear sits in front of the shoulder joint. Around 0–3 cm when the head is stacked over the shoulders.' },
  cva: { label: 'Neck angle (CVA)', unit: '°', dp: 0, better: 'higher', good: 50, watch: 44, views: 'side',
    help: 'Craniovertebral angle: from the base of the neck to the ear, against the horizontal. Below about 50° is usually called forward head posture.' },
  upperBack: { label: 'Upper-back curve', unit: '°', dp: 0, better: 'lower', good: 34, watch: 46, views: 'side',
    help: 'How rounded the outline of the upper back is, from the mask of the body. Read it against your own earlier check-ins; clothing changes it.' },
  trunkLean: { label: 'Trunk lean', unit: '°', dp: 0, better: 'abs', good: 5, watch: 12, views: 'side', signed: ['back', 'forward'],
    help: 'Angle of the line from hip to shoulder, against vertical.' },
  hipsFwd: { label: 'Hips ahead of ankles', unit: 'cm', dp: 1, better: 'abs', good: 6, watch: 10, views: 'side', standing: true, signed: ['behind', 'ahead'],
    help: 'Standing only. Hips pushed far ahead of the ankles with the shoulders behind them is a "sway-back" stance.' },
  kneeExt: { label: 'Knees locked back', unit: '°', dp: 0, better: 'lower', good: 4, watch: 8, views: 'side', standing: true,
    help: 'Standing only. How far the knee bends backward past straight.' },
  shoulderTilt: { label: 'Shoulder level', unit: '°', dp: 1, better: 'abs', good: 1.5, watch: 3, views: 'frontal', sided: true,
    help: 'Tilt of the line between the shoulders. The side named is the lower one.' },
  hipTilt: { label: 'Hip level', unit: '°', dp: 1, better: 'abs', good: 1.5, watch: 3, views: 'frontal', sided: true,
    help: 'Tilt of the line between the hips. The side named is the lower one.' },
  headTilt: { label: 'Head tilt', unit: '°', dp: 1, better: 'abs', good: 2.5, watch: 5, views: 'frontal', sided: true,
    help: 'Tilt of the eye line (or ear line from behind). The side named is the lower one.' },
  trunkShift: { label: 'Upper body shift', unit: 'cm', dp: 1, better: 'abs', good: 1.5, watch: 3, views: 'frontal', sided: true,
    help: 'How far the middle of the shoulders sits to one side of the middle of the hips.' },
};
export const METRIC_ORDER = ['headFwd', 'cva', 'upperBack', 'trunkLean', 'hipsFwd', 'kneeExt', 'shoulderTilt', 'hipTilt', 'headTilt', 'trunkShift'];

export function metricStatus(key, value) {
  const M = METRICS[key];
  if (value == null || !M) return 'na';
  const v = M.better === 'higher' ? -value : M.better === 'abs' ? Math.abs(value) : value;
  const good = M.better === 'higher' ? -M.good : M.good, watch = M.better === 'higher' ? -M.watch : M.watch;
  return v <= good ? 'good' : v <= watch ? 'watch' : 'high';
}

// One photo -> raw measurements. cam.scale is pixels per rig metre from the fit.
export function measurePhoto(photo, cam, heightM, posture = null) {
  const lm = photo.lm;
  const pxPerM = (cam && cam.scale ? cam.scale : null) || estimatePxPerM(photo);
  const k = (heightM ? RIG_HEIGHT / heightM : 1);
  const cm = (px) => (px / (pxPerM * k)) * 100;
  const out = {};
  const g = (n) => lm[LM[n]];
  if (isSide(photo.view)) {
    const F = facingSign(photo.view);
    const fwd = (a, b) => (b.x - a.x) * F;
    const up = (a, b) => a.y - b.y;
    const ear = wmid(g('earL'), g('earR')), sh = wmid(g('shL'), g('shR')), hip = wmid(g('hipL'), g('hipR'));
    const knee = wmid(g('knL'), g('knR')), ank = wmid(g('anL'), g('anR'));
    out.headFwd = cm(fwd(sh, ear));
    out.trunkLean = Math.atan2(fwd(hip, sh), up(hip, sh)) / DEG;
    const c7 = backPoint(photo, 1.0);
    if (c7) out.cva = Math.atan2(up(c7, ear), fwd(c7, ear)) / DEG;
    const ub = arcAngle(photo, 0.45, 1.0);
    if (ub != null) out.upperBack = ub;
    if ((posture || photoPosture(photo)) === 'standing') {
      out.hipsFwd = cm(fwd(ank, hip));
      // knee behind the hip-ankle line = hyperextended
      const t = (knee.y - hip.y) / Math.max(1, ank.y - hip.y);
      const lineX = hip.x + (ank.x - hip.x) * t;
      const behind = (lineX - knee.x) * F; // px knee sits behind the line
      const thigh = Math.max(1, dist(hip, knee)), shin = Math.max(1, dist(knee, ank));
      out.kneeExt = Math.max(0, (Math.atan2(behind, thigh) + Math.atan2(behind, shin)) / DEG);
    }
  } else {
    // front: image right = person's left; back: image right = person's right
    const rightIsLeft = photo.view === 'front';
    const tilt = (a, b) => { // a = left landmark, b = right landmark
      const A = g(a), B = g(b);
      const lowerLeft = A.y > B.y;
      const ang = Math.abs(Math.atan2(A.y - B.y, Math.abs(A.x - B.x))) / DEG;
      return { v: ang, side: ang < 0.05 ? null : lowerLeft ? 'left' : 'right' };
    };
    const st = tilt('shL', 'shR'); out.shoulderTilt = st.v; out.shoulderTiltSide = st.side;
    const ht = tilt('hipL', 'hipR'); out.hipTilt = ht.v; out.hipTiltSide = ht.side;
    const shW = Math.max(10, dist(g('shL'), g('shR')));
    const [ha, hb] = photo.view === 'front' && dist(g('eyeL'), g('eyeR')) > 0.15 * shW ? ['eyeL', 'eyeR'] : ['earL', 'earR'];
    if (dist(g(ha), g(hb)) > 0.15 * shW && Math.min(g(ha).v ?? 1, g(hb).v ?? 1) > 0.5) {
      const hd = tilt(ha, hb);
      out.headTilt = hd.v; out.headTiltSide = hd.side;
    }
    const shM = mid(g('shL'), g('shR')), hipM = mid(g('hipL'), g('hipR'));
    const dx = shM.x - hipM.x;
    out.trunkShift = Math.abs(cm(dx));
    out.trunkShiftSide = Math.abs(dx) < 0.5 ? null : (dx > 0) === rightIsLeft ? 'left' : 'right';
  }
  return out;
}
// Fallback scale when no fit is available: shoulder->ankle span ~ 0.78 of rig height
function estimatePxPerM(photo) {
  const lm = photo.lm;
  const sh = wmid(lm[11], lm[12]), an = wmid(lm[27], lm[28]);
  return Math.max(1, dist(sh, an)) / (RIG_HEIGHT * 0.78);
}

// Combine measurements from several photos (mean per metric, sides from the strongest)
export function combineMeasurements(list) {
  const out = {};
  for (const key of METRIC_ORDER) {
    const vals = list.map((m) => m[key]).filter((v) => v != null && isFinite(v));
    if (!vals.length) continue;
    out[key] = vals.reduce((s, v) => s + v, 0) / vals.length;
    if (METRICS[key].sided) {
      const best = list.filter((m) => m[key] != null).sort((a, b) => b[key] - a[key])[0];
      out[`${key}Side`] = best[`${key}Side`] || null;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Closest sample postures
// ---------------------------------------------------------------------------
const FEATS = [
  // [name, sd, weight]
  ['trunkLean', 12, 1], ['headTilt', 12, 1], ['spine', 16, 1], ['neckRel', 16, 0.8], ['headFlex', 14, 0.6],
  ['prot', 12, 0.5], ['hipFlex', 22, 1], ['kneeFlex', 25, 0.8], ['shFlex', 35, 0.3], ['elFlex', 40, 0.3],
  ['latBend', 10, 0.8], ['neckLat', 12, 0.6], ['neckRot', 25, 0.5], ['hipAsym', 18, 0.7], ['abdAsym', 14, 0.5], ['lean', 6, 0.4],
];
const fmats = newMats(), fk2 = newKps();
export function poseFeatures(pose) {
  const P = (d, k) => ((pose[d] || {})[k]) || 0;
  fk(pose, fmats); keypoints(fmats, fk2);
  const fwd = new THREE.Vector3(0, 0, 1).transformDirection(fmats[0]).setY(0);
  if (fwd.lengthSq() < 1e-4) fwd.set(0, 0, 1);
  fwd.normalize();
  const hip = kpMid(fk2, 'hipL', 'hipR', new THREE.Vector3());
  const c0 = new THREE.Vector3().setFromMatrixPosition(fmats[JIDX.C0]);
  const headC = new THREE.Vector3(0, 0.1, 0.02).applyMatrix4(fmats[JIDX.head]);
  const tr = c0.clone().sub(hip), hl = headC.clone().sub(c0);
  return {
    trunkLean: Math.atan2(tr.dot(fwd), tr.y) / DEG,
    headTilt: Math.atan2(hl.dot(fwd), hl.y) / DEG,
    spine: P('lumbar', 'flex') + P('thoracic', 'flex'),
    neckRel: P('neck', 'flex') + 0.5 * P('head', 'flex'),
    headFlex: P('head', 'flex'),
    prot: (P('clav_l', 'prot') + P('clav_r', 'prot')) / 2,
    hipFlex: (P('hip_l', 'flex') + P('hip_r', 'flex')) / 2,
    kneeFlex: (P('knee_l', 'flex') + P('knee_r', 'flex')) / 2,
    shFlex: (P('shoulder_l', 'flex') + P('shoulder_r', 'flex')) / 2,
    elFlex: (P('elbow_l', 'flex') + P('elbow_r', 'flex')) / 2,
    latBend: P('lumbar', 'lat') + P('thoracic', 'lat'),
    neckLat: P('neck', 'lat'),
    neckRot: P('neck', 'rot'),
    hipAsym: P('hip_l', 'flex') - P('hip_r', 'flex'),
    abdAsym: P('hip_l', 'abd') - P('hip_r', 'abd'),
    lean: P('root', 'lean'),
  };
}
export function poseSimilarity(fa, fb) {
  let d2 = 0;
  for (const [n, sd, w] of FEATS) d2 += w * ((fa[n] - fb[n]) / sd) ** 2;
  return Math.exp(-d2 / 10);
}
// presets: PRESETS array; returns [{ id, sim }] best first, same posture group only
export function matchPresets(pose, posture, presets) {
  const group = posture === 'sitting' ? 'Sitting' : 'Standing';
  const f = poseFeatures(pose);
  return presets.filter((p) => p.group === group)
    .map((p) => ({ id: p.id, sim: poseSimilarity(f, poseFeatures(buildPose(p.pose))) }))
    .sort((a, b) => b.sim - a.sim);
}

export { cloneDeep };

// Synthetic landmarks for a pose seen from azimuth `az` (used by tests/self-checks).
export function synthLandmarks(pose, az, { scale = 400, ox = 400, oy = 900, noise = 0 } = {}) {
  const mats = fk(pose, newMats()), k = keypoints(mats, newKps());
  const c = Math.cos(az * DEG), s = Math.sin(az * DEG);
  const rnd = () => (Math.random() + Math.random() + Math.random() - 1.5) * noise;
  const lm = Array.from({ length: 33 }, () => ({ x: 0, y: 0, z: 0, v: 0 }));
  for (const [name, i] of Object.entries(LM)) {
    const p = k[KPI[name]];
    lm[i] = { x: ox + (p.x * c - p.z * s) * scale + rnd(), y: oy - p.y * scale + rnd(), z: -(p.x * s + p.z * c) * scale, v: 0.99 };
  }
  const back = BACK_NAMES.map((n) => { const p = k[KPI[n]]; return { x: ox + (p.x * c - p.z * s) * scale + rnd(), y: oy - p.y * scale + rnd() }; });
  return { lm, back };
}
