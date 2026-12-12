// Rep counting and form checks for the exercises, from live camera body points.
//
// Nothing here is written per exercise. Each exercise's own animation keyframes are
// projected to 2D body points from the front and both sides (the same camera model the
// photo fit uses) and reduced to features a camera can measure: segment angles and the
// head's offset from the shoulders. Features that change between a start keyframe and its
// end keyframe describe the movement; the others should stay put.
//
// Live, every frame's features are compared with that movement:
//   progress   0 at the person's own start position, 1 at the demo's end position
//   alignment  does the change point the same way as the demo's (cosine)
//   faults     parts that should stay still but moved
// A rep counts when the person goes from the start past the reach threshold, holds there if
// the dose asks for it, and comes back, with the right movement and no lasting fault.
import { buildPose, lerpPose } from './rig.js';
import { synthLandmarks, guessView, orientLandmarks, LM } from './photofit.js';

const R2D = 180 / Math.PI;
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const wrap = (a) => ((((a + 180) % 360) + 360) % 360) - 180;
const vis = (v) => clamp01(((v ?? 1) - 0.3) / 0.4);
const LR = [[1, 4], [2, 5], [3, 6], [7, 8], [9, 10], [11, 12], [13, 14], [15, 16], [17, 18], [19, 20], [21, 22], [23, 24], [25, 26], [27, 28], [29, 30], [31, 32]];

// ---------------------------------------------------------------------------
// Features
// ---------------------------------------------------------------------------
// [id, from point(s), to point(s), shortest trustworthy length as a share of the trunk]
const SEGS = [
  ['trunk', ['hipL', 'hipR'], ['shL', 'shR'], 0.3],
  ['head', ['shL', 'shR'], ['earL', 'earR'], 0.1],
  ['face', ['earL', 'earR'], ['nose'], 0.05],
  ['shLine', ['shR'], ['shL'], 0.12], ['hipLine', ['hipR'], ['hipL'], 0.07], ['earLine', ['earR'], ['earL'], 0.05],
];
for (const s of ['L', 'R']) {
  SEGS.push(
    [`uarm${s}`, [`sh${s}`], [`el${s}`], 0.14], [`farm${s}`, [`el${s}`], [`wr${s}`], 0.12], [`hand${s}`, [`wr${s}`], [`hd${s}`], 0.04],
    [`thigh${s}`, [`hip${s}`], [`kn${s}`], 0.14], [`shank${s}`, [`kn${s}`], [`an${s}`], 0.14], [`foot${s}`, [`he${s}`], [`ft${s}`], 0.07]);
}
const SEG_I = Object.fromEntries(SEGS.map((s, i) => [s[0], i]));

// [id, kind, segment, reference segment, noise sd, extra tolerance, cue]
const FEATS = [
  ['trunk', 'abs', 'trunk', null, 4, 16, 'trunk'],
  // head points get pushed around when an arm passes the face, so their "keep still"
  // tolerance is wider than the limbs'
  ['head', 'rel', 'head', 'trunk', 7, 30, 'head'],
  ['face', 'rel', 'face', 'head', 9, 36, 'nod'],
  ['headX', 'offX', 'head', 'trunk', 0.025, 0.18, 'head'],
  ['headY', 'offY', 'head', 'trunk', 0.03, 0.18, 'head'],
  ['noseX', 'noseX', 'face', 'trunk', 0.03, 0.2, 'head'],
  ['shLine', 'abs', 'shLine', null, 4, 12, 'shoulders'],
  ['hipLine', 'abs', 'hipLine', null, 4, 12, 'hips'],
  ['earLine', 'rel', 'earLine', 'shLine', 6, 18, 'tilt'],
];
for (const s of ['L', 'R']) {
  FEATS.push(
    [`uarm${s}`, 'rel', `uarm${s}`, 'trunk', 6, 22, 'arm'],
    [`farm${s}`, 'rel', `farm${s}`, `uarm${s}`, 7, 25, 'elbow'],
    [`hand${s}`, 'rel', `hand${s}`, `farm${s}`, 14, 40, 'wrist'],
    [`thigh${s}`, 'rel', `thigh${s}`, 'trunk', 5, 18, 'hip'],
    [`thighA${s}`, 'abs', `thigh${s}`, null, 5, 18, 'hip'],
    [`shank${s}`, 'rel', `shank${s}`, `thigh${s}`, 6, 20, 'knee'],
    [`foot${s}`, 'rel', `foot${s}`, `shank${s}`, 10, 30, 'foot']);
}
const NF = FEATS.length;
const IS_ANGLE = FEATS.map((f) => f[1] === 'abs' || f[1] === 'rel');
const SIG = FEATS.map((f) => f[4]);
const TOL = FEATS.map((f) => Math.max(4 * f[4], f[5]));
const MIN_MOVE = FEATS.map((f, j) => Math.max(1.5 * f[4], IS_ANGLE[j] ? 6 : 0.03));
const CAP = FEATS.map((f, j) => (IS_ANGLE[j] ? 30 : 0.15));
const POSTURE = ['trunk', 'thighAL', 'thighAR', 'shankL', 'shankR'].map((id) => FEATS.findIndex((f) => f[0] === id));
export const FEATURE_IDS = FEATS.map((f) => f[0]);

export const CUES = {
  trunk: 'Keep your back still', head: 'Keep your head still', nod: 'Keep your chin level',
  arm: 'Keep your arms still', elbow: 'Keep your elbows steady', wrist: 'Keep your wrists steady',
  hip: 'Keep your hips still', knee: 'Keep your knees steady', foot: 'Keep your feet still',
  shoulders: 'Keep your shoulders level', hips: 'Keep your hips level', tilt: 'Keep your head upright',
};
// Body points to highlight when a feature is off
// What to call each part when asking for more of a movement
export const PARTS = {
  trunk: 'back', head: 'head', nod: 'head', tilt: 'head', arm: 'arms', elbow: 'elbows', wrist: 'wrists',
  hip: 'hips', knee: 'knees', foot: 'feet', shoulders: 'shoulders', hips: 'hips',
};
export const CUE_POINTS = {
  trunk: ['shL', 'shR', 'hipL', 'hipR'], head: ['nose', 'earL', 'earR'], nod: ['nose', 'earL', 'earR'], tilt: ['earL', 'earR'],
  arm: ['shL', 'shR', 'elL', 'elR'], elbow: ['elL', 'elR', 'wrL', 'wrR'], wrist: ['wrL', 'wrR', 'hdL', 'hdR'],
  hip: ['hipL', 'hipR', 'knL', 'knR'], knee: ['knL', 'knR', 'anL', 'anR'], foot: ['anL', 'anR', 'heL', 'heR', 'ftL', 'ftR'],
  shoulders: ['shL', 'shR'], hips: ['hipL', 'hipR'],
};

function point(lm, name) {
  const p = lm[LM[name]];
  return { x: p.x, y: -p.y, v: vis(p.v) };
}
function wmid(a, b) {
  const wa = Math.max(0.05, a.v), wb = Math.max(0.05, b.v);
  return { x: (a.x * wa + b.x * wb) / (wa + wb), y: (a.y * wa + b.y * wb) / (wa + wb), v: Math.max(a.v, b.v) };
}

export function trunkLength(lm) {
  const sh = wmid(point(lm, 'shL'), point(lm, 'shR')), hip = wmid(point(lm, 'hipL'), point(lm, 'hipR'));
  return Math.hypot(sh.x - hip.x, sh.y - hip.y);
}

// Features of one frame. `scale` is the person's full trunk length in the same pixels, so a
// trunk bent toward the camera reads as foreshortened (less trustworthy angles).
export function features(lm, scale) {
  const P = {};
  for (const name of Object.keys(LM)) P[name] = point(lm, name);
  const at = (names) => (names.length === 1 ? P[names[0]] : wmid(P[names[0]], P[names[1]]));
  const sc = Math.max(1e-6, scale || trunkLength(lm));
  const seg = SEGS.map(([, a, b, minLen]) => {
    const A = at(a), B = at(b), dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy);
    return { dx, dy, len, ang: Math.atan2(dy, dx) * R2D, v: Math.min(A.v, B.v), rel: Math.min(A.v, B.v) * clamp01((len / sc - minLen) / minLen) };
  });
  const v = new Float64Array(NF), w = new Float64Array(NF);
  const T = seg[SEG_I.trunk], tl = Math.max(1e-6, T.len), tx = T.dx / tl, ty = T.dy / tl;
  for (let j = 0; j < NF; j++) {
    const [, kind, sid, rid] = FEATS[j];
    const S = seg[SEG_I[sid]];
    if (kind === 'abs') { v[j] = S.ang; w[j] = S.rel; }
    else if (kind === 'rel') { const Rf = seg[SEG_I[rid]]; v[j] = wrap(S.ang - Rf.ang); w[j] = Math.min(S.rel, Rf.rel); }
    else {
      // head offsets in the trunk's own frame (x across the trunk, y along it)
      let dx = S.dx, dy = S.dy;
      if (kind === 'noseX') { const H = seg[SEG_I.head]; dx += H.dx; dy += H.dy; }
      v[j] = kind === 'offY' ? (dx * tx + dy * ty) / sc : (dx * -ty + dy * tx) / sc;
      w[j] = Math.min(S.v, T.rel, kind === 'noseX' ? seg[SEG_I.head].v : 1);
    }
  }
  return { v, w };
}
const diff = (a, b, j) => (IS_ANGLE[j] ? wrap(a - b) : a - b);

// ---------------------------------------------------------------------------
// Model: what each exercise looks like to a camera
// ---------------------------------------------------------------------------
export const VIEW_AZ = { front: 0, left: 90, right: -90, back: 180 };
const SNR_MIN = 2, SNR_GOOD = 3.5;

// The exercise's keyframes as full poses (same layering as the on-screen demo)
export function exerciseKeyPoses(ex) {
  const base = buildPose(ex.base);
  return ex.keys.map((k) => {
    const m = buildPose(k.pose, base);
    if (k.pose.root) m.root = { ...base.root, ...k.pose.root };
    return m;
  });
}

let TRUNK0 = 0;
function synthScale() {
  if (!TRUNK0) TRUNK0 = trunkLength(synthLandmarks(buildPose({}), 0).lm);
  return TRUNK0;
}

export function buildModel(ex, poses = exerciseKeyPoses(ex)) {
  const tr = ex.track || {};
  const segs = [];
  for (let i = 0; i + 1 < poses.length; i += 2) segs.push({ rest: i, peak: i + 1 });
  const sc = synthScale();
  const views = {};
  for (const [view, az] of Object.entries(VIEW_AZ)) {
    const keys = poses.map((pose) => {
      const { lm } = synthLandmarks(pose, az);
      return { lm, ...features(lm, sc) };
    });
    const S = segs.map(({ rest, peak }) => {
      const R = keys[rest], P = keys[peak];
      const d = new Float64Array(NF), rel = new Float64Array(NF), mov = new Uint8Array(NF);
      // signed change along the demo's own path, so a limb that swings through 180 degrees or
      // more keeps its real direction instead of wrapping around
      let prev = R.v;
      for (let k = 1; k <= 12; k++) {
        const cur = k === 12 ? P.v : features(synthLandmarks(lerpPose(poses[rest], poses[peak], k / 12), az).lm, sc).v;
        for (let j = 0; j < NF; j++) d[j] += diff(cur[j], prev[j], j);
        prev = cur;
      }
      let snr2 = 0;
      for (let j = 0; j < NF; j++) {
        rel[j] = Math.min(R.w[j], P.w[j]);
        if (rel[j] > 0.5 && Math.abs(d[j]) > MIN_MOVE[j]) { mov[j] = 1; snr2 += rel[j] * (d[j] / SIG[j]) ** 2; }
      }
      return { R: R.v, d, rel, mov, snr: Math.sqrt(snr2) };
    });
    // Offsets that personalise the start position: only for features that look the same at
    // every segment's start, and never more than 30% of the way toward an end position.
    const lo = new Float64Array(NF), hi = new Float64Array(NF);
    for (let j = 0; j < NF; j++) {
      let same = true;
      for (const a of S) for (const b of S) if (Math.abs(diff(a.R[j], b.R[j], j)) > 2 * SIG[j]) same = false;
      lo[j] = same ? -CAP[j] : 0; hi[j] = same ? CAP[j] : 0;
      for (const s of S) {
        if (!s.mov[j]) continue;
        if (s.d[j] > 0) hi[j] = Math.min(hi[j], 0.3 * s.d[j]);
        else lo[j] = Math.max(lo[j], 0.3 * s.d[j]);
      }
    }
    views[view] = { keys, segs: S, lo, hi, snr: Math.min(...S.map((s) => s.snr)) };
  }
  // which side each segment works (from the front view), for "Left side" / "Right side"
  const sides = views.front.segs.map((S) => {
    let l = 0, r = 0;
    FEATS.forEach((f, j) => { if (/L$/.test(f[0])) l += Math.abs(S.d[j]); else if (/R$/.test(f[0])) r += Math.abs(S.d[j]); });
    return l > 1.5 * r ? 'left' : r > 1.5 * l ? 'right' : null;
  });
  const r0 = poses[0].root || {};
  const place = Math.abs(r0.pitch || 0) > 45 || (ex.seat == null && (r0.p ? r0.p[1] : 0.95) < 0.75) ? 'floor' : ex.seat != null ? 'chair' : 'standing';
  const snr = { side: Math.max(views.left.snr, views.right.snr), front: views.front.snr, back: views.back.snr };
  let want;
  if (ex.view === 'side' && snr.side >= SNR_MIN) want = 'side';
  else want = snr.front >= 0.8 * snr.side ? 'front' : 'side';
  const mode = tr.holds ? 'hold' : 'reps';
  return {
    ex, poses, segs, views, snr, want, sides, place, featureIds: FEATURE_IDS,
    trackable: snr[want] >= SNR_MIN,
    approx: snr[want] < SNR_GOOD,
    mode, target: tr.holds || tr.reps || 10, hold: tr.hold || 0, each: !!tr.each,
    slow: /slow/i.test(ex.dose || ''),
    // with two mirrored segments, sides can be told apart only when facing the camera
    distinct: segs.length > 1 && want !== 'side',
  };
}

// ---------------------------------------------------------------------------
// Live counter
// ---------------------------------------------------------------------------
// One-euro filter: smooths jitter when still, follows quickly when moving.
class OneEuro {
  constructor(minCut = 1.5, beta = 2, dCut = 1) { this.minCut = minCut; this.beta = beta; this.dCut = dCut; this.x = null; this.dx = 0; }
  static a(cut, dt) { const tau = 1 / (2 * Math.PI * cut); return 1 / (1 + tau / dt); }
  f(x, dt) {
    if (this.x == null) { this.x = x; return x; }
    const dx = (x - this.x) / dt;
    this.dx += OneEuro.a(this.dCut, dt) * (dx - this.dx);
    this.x += OneEuro.a(this.minCut + this.beta * Math.abs(this.dx), dt) * (x - this.x);
    return this.x;
  }
}

// Ways to read the body. Facing toward or away from the camera is one class: the detector's
// front/back guess leans on the face being visible, so both are fitted and the better one wins.
const HYPS = {
  side: [{ view: 'left' }, { view: 'left', swap: true }, { view: 'right' }, { view: 'right', swap: true }],
  front: [{ view: 'front', orient: 'front' }, { view: 'front', orient: 'front', mirror: true }, { view: 'back', orient: 'back' }, { view: 'back', orient: 'back', mirror: true }],
};
const hypKey = (h) => `${h.view}${h.swap ? 's' : ''}${h.mirror ? 'm' : ''}`;
function transform(lm, h) {
  if (!h.swap && !h.mirror) return lm;
  const out = lm.slice();
  for (const [a, b] of LR) { out[a] = lm[b]; out[b] = lm[a]; }
  if (h.mirror) for (let i = 0; i < out.length; i++) out[i] = { ...out[i], x: -out[i].x };
  return out;
}

const REST_P = 0.2, UP_P = 0.35, HOLD_BAND = 0.15, COS_MIN = 0.7, MIN_COVER = 0.35;

export class RepCounter {
  constructor(model, { reach = 0.6 } = {}) {
    this.m = model;
    this.reach = reach;
    this.hyps = HYPS;
    this.reset();
  }

  reset() {
    this.state = 'setup';
    this.counts = this.m.segs.map(() => 0);
    this.stats = { good: 0, short: 0, wrong: 0, fault: 0, holdShort: 0, fast: 0 };
    this.off = {};
    this.pPrev = {};
    this.filters = null;
    this.cls = null; this.clsCand = null; this.clsT = 0;
    this.scale = 0;
    this.lastT = null; this.lostT = 0;
    this.stable = 0; this.badPosture = 0;
    this.rep = null;
    this.verdict = null;
    this.cur = null;
    this.anchor = null; this.hip = null; this.lastLm = null;
    this.faultT = new Float64Array(NF);
    this.faultCue = null;
    this.switched = false;
    this.attempts = [];
    this.done = false;
    this.tStart = null;
  }

  setReach(r) { this.reach = r; }

  total() { return this.counts.reduce((a, b) => a + b, 0); }
  // Reps or holds still needed: per side when sides are told apart, otherwise in total.
  goal() {
    const m = this.m;
    if (m.distinct) return { perSide: true, target: m.target, sides: this.counts.slice() };
    const mult = m.each ? (m.segs.length > 1 ? m.segs.length : 2) : 1;
    return { perSide: false, target: m.target * mult, count: this.total(), each: m.each };
  }
  isDone() {
    const g = this.goal();
    return g.perSide ? g.sides.every((c) => c >= g.target) : g.count >= g.target;
  }

  smooth(raw, dt, H) {
    // small movements (chin tucks) get steadier smoothing; they are slow anyway
    const cut = this.m.approx ? 0.8 : 1.5;
    if (!this.filters) this.filters = raw.map(() => [new OneEuro(cut), new OneEuro(cut)]);
    return raw.map((p, i) => {
      const [fx, fy] = this.filters[i];
      return { x: fx.f(p.x / H, dt) * H, y: fy.f(p.y / H, dt) * H, z: p.z, v: p.v };
    });
  }

  // raw: 33 landmarks in pixels (or null when nobody is found); t in seconds; H = frame height
  update(raw, t, H = 720) {
    const events = [];
    const dt = this.lastT == null ? 1 / 30 : Math.max(1e-3, Math.min(0.25, t - this.lastT));
    this.lastT = t;
    if (this.tStart == null) this.tStart = t;
    if (!raw) {
      this.lostT += dt;
      if (this.lostT > 1 && this.rep) { this.rep = null; this.state = 'rest'; }
      this.cur = { tracking: false };
      return this.snapshot(events, t);
    }
    this.lostT = 0;
    const lm = this.smooth(raw, dt, H);
    this.lastLm = lm;

    // which way the person faces the camera, with a little hysteresis
    const g = guessView(lm);
    const c = g === 'left' || g === 'right' ? 'side' : 'front';
    if (!this.cls) this.cls = c;
    else if (c !== this.cls) {
      if (this.clsCand !== c) { this.clsCand = c; this.clsT = 0; }
      this.clsT += dt;
      // never mid-rep, and once started only when the new view persists (the detector's
      // front/side guess can blip when a hand crosses the face)
      const need = this.rep ? Infinity : this.state === 'setup' ? 0.6 : 2;
      if (this.clsT > need) { this.cls = c; this.clsCand = null; }
    } else this.clsCand = null;
    const cls = this.cls;
    const oriented = {};
    const baseFor = (h) => (h.orient ? (oriented[h.orient] ||= orientLandmarks(lm, h.orient)) : lm);

    const tl = trunkLength(lm);
    if (!this.scale) this.scale = tl;
    this.scale += (tl > this.scale ? 0.25 : 0.004) * (tl - this.scale);
    this.hip = hipMid(lm);

    // score every way of reading the body against every segment of the exercise
    const m = this.m;
    const hyps = this.hyps[cls].filter((h) => !h.mirror || m.segs.length === 1);
    let best = null;
    // during a rep, keep the reading it started with: two readings of a symmetric pose can
    // swap sides, and flipping between them mid-rep would fake a rep
    const locked = this.rep ? this.rep.seg : -1;
    const lean = g === 'back' ? 'back' : 'front';
    for (const h of hyps) {
      const key = hypKey(h);
      if (this.rep && key !== this.rep.key) continue;
      const V = m.views[h.view];
      const f = features(transform(baseFor(h), h), this.scale);
      const o = this.off[key] || (this.off[key] = new Float64Array(NF));
      for (let s = 0; s < V.segs.length; s++) {
        if (locked >= 0 && s !== locked) continue;
        const pk = key + s;
        const r = evalSeg(V.segs[s], f, o, this.pPrev[pk] || 0);
        this.pPrev[pk] = r.p;
        r.h = h; r.key = key; r.seg = s; r.f = f; r.V = V;
        let sc = r.score;
        if (this.cur && this.cur.key === key && this.cur.seg === s) sc *= 0.75;
        if (h.orient && h.orient !== lean) sc *= 1.25;
        if (!best || sc < best.adj) { best = r; best.adj = sc; }
      }
    }
    this.cur = { tracking: true, cls, ...best };
    const p = best.p;
    const visible = best.cover >= MIN_COVER;

    // posture check against the start position (before personal offsets are learned)
    const Rv = best.V.segs[best.seg];
    let pe = 0, pn = 0;
    for (const j of POSTURE) {
      if (Rv.rel[j] < 0.5 || best.f.w[j] < 0.5) continue;
      pe += (diff(best.f.v[j], Rv.R[j], j) - clampP(p) * Rv.d[j]) ** 2; pn++;
    }
    const postureOK = pn === 0 || Math.sqrt(pe / pn) < 40;

    // faults: parts that should be still but moved
    let fault = null;
    if (this.rep && visible) {
      for (let j = 0; j < NF; j++) {
        // only judge parts the detector is sure about: a hidden limb's guess drifts with the other one
        if (Rv.mov[j] || Rv.rel[j] < 0.5 || best.f.w[j] < 0.8) { this.faultT[j] = 0; continue; }
        const r = best.delta[j] - clampP(p) * Rv.d[j];
        this.faultT[j] = Math.abs(r) > TOL[j] ? this.faultT[j] + dt : 0;
        if (this.faultT[j] > 0.4 && (!fault || this.faultT[j] > this.faultT[fault.j])) fault = { j, cue: FEATS[j][6] };
      }
    } else this.faultT.fill(0);
    this.faultCue = fault ? fault.cue : null;

    const st = this.state;
    if (this.done) { /* finished: keep showing the skeleton only */ }
    else if (st === 'setup') {
      const maxP = Math.max(...m.views[best.h.view].segs.map((S) => evalSeg(S, best.f, ZERO).p));
      if (visible && postureOK && maxP < 0.55) {
        this.stable += dt;
        if (this.stable > 0.6) { this.calibrate(baseFor, cls); this.state = 'rest'; events.push({ type: 'armed' }); }
      } else this.stable = 0;
      this.setupWhy = !visible ? 'cover' : !postureOK ? 'position' : 'start';
    } else if (st === 'rest') {
      if (!postureOK) { this.badPosture += dt; if (this.badPosture > 2) { this.state = 'setup'; this.stable = 0; } }
      else this.badPosture = 0;
      if (visible && p < 0.12) this.learnRest(best, cls);
      if (visible && p > UP_P) {
        this.state = 'up';
        this.rep = { seg: best.seg, key: best.key, t0: t, maxP: p, cosSum: 0, cosN: 0, reached: false, holdAcc: 0, holdDone: false, fault: null, worst: null };
      }
    }
    if (this.rep && visible && !this.done) {
      const R = this.rep;
      R.maxP = Math.max(R.maxP, p);
      if (p > 0.5 * this.reach) { R.cosSum += best.cos; R.cosN++; if (best.cos < COS_MIN) R.worst = best.worst; }
      if (fault && this.faultT[fault.j] > 0.7 && !R.fault) R.fault = fault.cue;
      const s2 = this.state;
      if (s2 === 'up') {
        if (p >= this.reach) { this.state = 'peak'; R.reached = true; events.push({ type: 'reach', hold: m.hold }); }
        else if (p < REST_P) this.finish(t, events);
      } else if (s2 === 'peak') {
        if (p >= this.reach - HOLD_BAND) {
          if (!fault) R.holdAcc += dt;
          if (m.hold && !R.holdDone && R.holdAcc >= m.hold) { R.holdDone = true; events.push({ type: 'held' }); }
        } else this.state = 'down';
      } else if (s2 === 'down') {
        if (p >= this.reach) this.state = 'peak';
        else if (p < REST_P) this.finish(t, events);
      }
    }
    return this.snapshot(events, t);
  }

  finish(t, events) {
    const R = this.rep, m = this.m;
    this.rep = null;
    this.state = 'rest';
    for (const k of Object.keys(this.pPrev)) if (!k.startsWith(R.key)) this.pPrev[k] = 0;
    const cos = R.cosN ? R.cosSum / R.cosN : 1;
    let why = null;
    // a brief blip from detector jitter is not an attempt
    if (!R.reached) why = R.maxP >= 0.5 && t - R.t0 > 0.5 ? 'short' : null;
    else if (cos < COS_MIN) why = 'wrong';
    else if (R.fault) why = 'fault';
    else if (m.hold && !R.holdDone) why = 'holdShort';
    // recent attempts, for checks and tuning
    this.attempts.push({ seg: R.seg, maxP: +R.maxP.toFixed(2), cos: +cos.toFixed(2), why: why || (R.reached ? 'ok' : 'wobble'), cue: why === 'fault' ? R.fault : R.worst && R.worst.cue, held: +R.holdAcc.toFixed(1), dur: +(t - R.t0).toFixed(1) });
    if (this.attempts.length > 40) this.attempts.shift();
    if (!R.reached && !why) return; // a small wobble, not an attempt
    if (t - R.t0 < 0.4) return; // faster than a body moves: a tracking glitch
    if (why) {
      this.stats[why]++;
      const cue = why === 'wrong' ? (R.worst && R.worst.cue) : why === 'fault' ? R.fault : null;
      const less = why === 'wrong' && R.worst ? R.worst.less : false;
      this.verdict = { ok: false, why, cue, less, t, held: R.holdAcc };
      events.push({ type: 'miss', why, cue, less });
      return;
    }
    const fast = m.slow && t - R.t0 < 1.2;
    if (fast) this.stats.fast++;
    this.counts[R.seg]++;
    this.stats.good++;
    this.verdict = { ok: true, t, fast, seg: R.seg };
    events.push({ type: 'rep', seg: R.seg, count: this.total(), fast });
    const g = this.goal();
    if (!m.distinct && m.each && m.segs.length === 1 && !this.switched && g.count === m.target) {
      this.switched = true;
      events.push({ type: 'switch' });
    }
    if (this.isDone()) { this.done = true; this.state = 'done'; events.push({ type: 'done' }); }
  }

  // learn how this person's start position differs from the demo's
  calibrate(baseFor, cls) {
    this.anchor = { ...this.hip };
    for (const h of this.hyps[cls]) {
      const V = this.m.views[h.view];
      const f = features(transform(baseFor(h), h), this.scale);
      const o = (this.off[hypKey(h)] = new Float64Array(NF));
      const R = V.segs[0].R;
      for (let j = 0; j < NF; j++) if (f.w[j] > 0.5) o[j] = Math.max(V.lo[j], Math.min(V.hi[j], diff(f.v[j], R[j], j)));
    }
  }
  learnRest(best) {
    if (this.anchor && this.hip) { this.anchor.x += 0.05 * (this.hip.x - this.anchor.x); this.anchor.y += 0.05 * (this.hip.y - this.anchor.y); }
    const V = best.V, o = this.off[best.key], R = V.segs[best.seg].R;
    for (let j = 0; j < NF; j++) {
      if (best.f.w[j] < 0.5) continue;
      const target = Math.max(V.lo[j], Math.min(V.hi[j], diff(best.f.v[j], R[j], j)));
      o[j] += 0.03 * (target - o[j]);
    }
  }

  snapshot(events, t) {
    const c = this.cur || { tracking: false };
    const m = this.m;
    const R = this.rep;
    let seg = R ? R.seg : c.seg ?? 0;
    if (!R && m.segs.length > 1 && (this.state === 'rest' || this.state === 'setup')) {
      // suggest the side with fewer reps next
      seg = this.counts.indexOf(Math.min(...this.counts));
    }
    const wrongView = c.tracking && m.snr[c.cls] < SNR_MIN && c.cls !== m.want;
    return {
      t, events,
      tracking: !!c.tracking,
      cls: c.cls, want: m.want, wrongView,
      visible: c.tracking ? c.cover >= MIN_COVER : false,
      state: this.state, setupWhy: this.setupWhy,
      p: c.tracking ? c.p : 0, reach: this.reach,
      seg, counts: this.counts.slice(), total: this.total(), goal: this.goal(), done: this.done,
      hold: m.hold, holdAcc: R ? R.holdAcc : 0, holdDone: R ? R.holdDone : false,
      fault: this.faultCue,
      verdict: this.verdict && t - this.verdict.t < 2.5 ? this.verdict : null,
      hyp: c.h || null,
      ghostKey: m.segs[seg] ? (this.state === 'peak' || this.state === 'down' || this.state === 'setup' ? m.segs[seg].rest : m.segs[seg].peak) : 0,
      stats: { ...this.stats },
      elapsed: this.tStart == null ? 0 : t - this.tStart,
    };
  }
}

const ZERO = new Float64Array(NF);
function hipMid(lm) {
  const a = lm[LM.hipL], b = lm[LM.hipR];
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

// The demo's pose for one key, placed over the person: the demo's first start position is
// pinned to where the person's hips were at their start, at the person's size.
export function ghostLandmarks(model, hyp, key, anchor, scale) {
  const V = model.views[hyp.view];
  const src = V.keys[key].lm, ref = V.keys[model.segs[0].rest].lm;
  const hx = (ref[LM.hipL].x + ref[LM.hipR].x) / 2, hy = (ref[LM.hipL].y + ref[LM.hipR].y) / 2;
  const k = scale / synthScale(), sx = hyp.mirror ? -1 : 1;
  return src.map((p) => ({ x: anchor.x + sx * (p.x - hx) * k, y: anchor.y + (p.y - hy) * k, v: p.v }));
}
const clampP = (p) => Math.max(-0.3, Math.min(1.3, p));

// Progress, alignment and fit of one frame against one start->end segment.
// Angles are unwrapped around where the last frame's progress says they should be.
function evalSeg(S, f, o, pPrev = 0) {
  const delta = new Float64Array(NF), om = new Float64Array(NF);
  const bp = clampP(pPrev);
  let pn = 0, pd = 0, full = 0, dd = 0;
  for (let j = 0; j < NF; j++) {
    if (S.rel[j] < 0.3 || f.w[j] < 0.2) continue;
    om[j] = (f.w[j] * S.rel[j]) / (SIG[j] * SIG[j]);
    if (IS_ANGLE[j]) { const b = bp * S.d[j]; delta[j] = b + wrap(f.v[j] - S.R[j] - o[j] - b); }
    else delta[j] = f.v[j] - S.R[j] - o[j];
    if (S.mov[j]) {
      pn += om[j] * delta[j] * S.d[j];
      pd += om[j] * S.d[j] * S.d[j];
      dd += om[j] * delta[j] * delta[j];
    }
  }
  for (let j = 0; j < NF; j++) if (S.mov[j]) full += (S.rel[j] * S.d[j] * S.d[j]) / (SIG[j] * SIG[j]);
  const p = pd > 0 ? pn / pd : 0;
  const cp = clampP(p);
  let num = 0, den = 0, worst = null, worstV = 0;
  for (let j = 0; j < NF; j++) {
    if (!om[j]) continue;
    const r = delta[j] - cp * S.d[j];
    num += om[j] * r * r; den += om[j];
    if (S.mov[j] && om[j] * r * r > worstV) {
      worstV = om[j] * r * r;
      // too little of the right movement in this part, or too much / the wrong way
      const less = delta[j] * S.d[j] >= 0 && Math.abs(delta[j]) < Math.abs(cp * S.d[j]);
      worst = { cue: FEATS[j][6], less };
    }
  }
  return {
    p, delta,
    cos: pd > 0 && dd > 0 ? pn / Math.sqrt(pd * dd) : 1,
    cover: full > 0 ? pd / full : 0,
    score: den > 0 ? num / den : 1e9,
    worst,
  };
}
