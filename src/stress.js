// Posture stress engine.
// Turns joint angles + body orientation + furniture context into strain estimates (0..1)
// for muscles, joints and nerves, each with plain-language reasons.
// This is an educational heuristic model, not a clinical biomechanics simulation.
// Reference points used for calibration:
//  - Head load vs. forward flexion (Hansraj 2014, Surgical Technology International):
//    ~5 kg upright, 12 kg at 15°, 18 kg at 30°, 22 kg at 45°, 27 kg at 60°.
//  - Lumbar disc pressure relative to standing (Nachemson 1960s; Wilke et al. 1999, Spine):
//    lying ~20–25%, upright sitting ~100–110%, slumped sitting ~165–185%, reclined & supported lower.
import * as THREE from 'three';
import { DEG } from './rig.js';

const clamp01 = (x) => Math.max(0, Math.min(1, x));
export const ramp = (x, a, b) => clamp01((x - a) / (b - a));
const or = (...v) => 1 - v.reduce((acc, x) => acc * (1 - clamp01(x)), 1);
const r0 = (x) => Math.round(x);
const SIDES = ['l', 'r'];
const sideName = (s) => (s === 'l' ? 'left' : 'right');

const HANSRAJ = [[0, 5.4], [15, 12.2], [30, 18.1], [45, 22.2], [60, 27.2], [90, 32]];
export function headLoadKg(tilt) {
  const t = Math.max(0, tilt);
  for (let i = 1; i < HANSRAJ.length; i++) {
    const [a, A] = HANSRAJ[i - 1], [b, B] = HANSRAJ[i];
    if (t <= b) return A + (B - A) * (t - a) / (b - a);
  }
  return 32;
}

// ---------------------------------------------------------------------------
// Zone catalogue. Anchors place heat/labels: joint, local offset, facing normal, radius.
// ---------------------------------------------------------------------------
export const ZONES = [
  {
    id: 'suboccipital', name: 'Muscles at the base of the skull', kind: 'muscle', region: 'head',
    feels: 'Ache at the base of the skull and tension headaches that can wrap round to the forehead or behind the eyes.',
    tip: 'Keep your eyes level with the screen so you don\'t tip your chin up; chin tucks reset the position.',
    anchors: () => [{ j: 'head', off: [0, 0.035, -0.07], n: [0, 0, -1], r: 0.055 }],
  },
  {
    id: 'occipitalNerve', name: 'Greater occipital nerve', kind: 'nerve', region: 'head',
    feels: 'Sharp, zapping or burning pain from the base of the skull up over the back of the head.',
    tip: 'Ease the tension in the muscles it passes through: level the screen, chin tucks, and a pillow that keeps the neck neutral.',
    anchors: () => [{ j: 'head', off: [0, 0.11, -0.095], n: [0, 0, -1], r: 0.05 }],
  },
  {
    id: 'cervical', name: 'Neck joints and discs', kind: 'joint', region: 'neck',
    feels: 'Stiff, aching neck that can refer pain to the shoulder blade or into the head.',
    tip: 'Keep your ears over your shoulders: raise screens and phones to eye level, and use one pillow that keeps your nose in line with your breastbone.',
    anchors: () => [{ j: 'C0', off: [0, 0.07, -0.045], n: [0, 0, -1], r: 0.06 }],
  },
  {
    id: 'upperTrap', sided: true, name: 'Upper trapezius and levator scapulae', kind: 'muscle', region: 'neck',
    feels: 'Tight, knotted band along the top of the shoulder and side of the neck.',
    tip: 'Let your shoulders drop: support your forearms, keep the mouse close, and break up long stretches of screen time.',
    anchors: (m) => [{ j: 'T2', off: [0.085 * m, 0.1, -0.02], n: [0.3 * m, 0.8, -0.5], r: 0.075 }],
  },
  {
    id: 'neckRotators', name: 'Neck rotators (SCM and scalenes)', kind: 'muscle', region: 'neck',
    feels: 'Stiff neck that won\'t turn fully one way, with soreness down the side of the neck.',
    tip: 'Avoid holding your head turned for long; on your stomach, the neck is forced to twist all night.',
    anchors: () => [{ j: 'C0', off: [0.04, 0.06, 0.03], n: [0.7, 0, 0.7], r: 0.045 }, { j: 'C0', off: [-0.04, 0.06, 0.03], n: [-0.7, 0, 0.7], r: 0.045 }],
  },
  {
    id: 'midBack', name: 'Muscles between the shoulder blades', kind: 'muscle', region: 'upperBack',
    feels: 'Burning or nagging ache between the shoulder blades, worse late in the day.',
    tip: 'Sit back against the backrest and bring your work closer so you aren\'t rounding forward to reach it.',
    anchors: () => [{ j: 'T1', off: [0.06, 0.08, -0.06], n: [0, 0, -1], r: 0.085 }, { j: 'T1', off: [-0.06, 0.08, -0.06], n: [0, 0, -1], r: 0.085 }],
  },
  {
    id: 'pecs', name: 'Chest muscles (shortened)', kind: 'muscle', region: 'upperBack',
    feels: 'Rarely painful in itself, but tight chest muscles pull the shoulders forward and overload the upper back.',
    tip: 'Open the chest regularly: doorway stretches and shoulder blade squeezes.',
    anchors: () => [{ j: 'T1', off: [0.085, 0.09, 0.15], n: [0.2, 0, 1], r: 0.08 }, { j: 'T1', off: [-0.085, 0.09, 0.15], n: [-0.2, 0, 1], r: 0.08 }],
  },
  {
    id: 'thoracic', name: 'Upper-back joints', kind: 'joint', region: 'upperBack',
    feels: 'Stiffness through the middle of the back; sitting up straight feels like effort.',
    tip: 'Move into extension a few times an hour: seated back-bends over the chair.',
    anchors: () => [{ j: 'T0', off: [0, 0.07, -0.08], n: [0, 0, -1], r: 0.08 }],
  },
  {
    id: 'lowBackMuscles', name: 'Lower-back muscles and ligaments', kind: 'muscle', region: 'lowBack',
    feels: 'Dull ache across the lower back, stiffest when you first stand up after sitting.',
    tip: 'Let a backrest or lumbar roll hold your lower-back curve, and stand up every 30–45 minutes.',
    anchors: () => [{ j: 'L1', off: [0.045, 0.02, -0.07], n: [0, 0, -1], r: 0.075 }, { j: 'L1', off: [-0.045, 0.02, -0.07], n: [0, 0, -1], r: 0.075 }],
  },
  {
    id: 'lumbarDisc', name: 'Lumbar discs', kind: 'joint', region: 'lowBack',
    feels: 'Deep, central low-back pain that can travel into the buttock or leg, often worse when sitting.',
    tip: 'Avoid long slumped sitting: sit back with lumbar support, recline the backrest slightly, and break up sitting time.',
    anchors: () => [{ j: 'L0', off: [0, 0.02, -0.075], n: [0, 0, -1], r: 0.06 }],
  },
  {
    id: 'ql', sided: true, name: 'Quadratus lumborum', kind: 'muscle', region: 'lowBack',
    feels: 'One-sided ache just above the hip, sharp when you twist or roll over in bed.',
    tip: 'Keep weight even on both sit bones and both feet; don\'t hang on one armrest or one hip.',
    anchors: (m) => [{ j: 'L1', off: [0.09 * m, 0.0, -0.045], n: [0.6 * m, 0, -0.8], r: 0.065 }],
  },
  {
    id: 'hipFlexor', sided: true, name: 'Hip flexors (shortened)', kind: 'muscle', region: 'hipFront',
    feels: 'Tight front of the hip when you stand up, sometimes pulling on the lower back.',
    tip: 'Stand and walk regularly; a kneeling hip flexor stretch undoes long hours of sitting.',
    anchors: (m) => [{ j: 'root', off: [0.075 * m, -0.01, 0.1], n: [0.2 * m, 0, 1], r: 0.065 }],
  },
  {
    id: 'glute', sided: true, name: 'Glutes and piriformis', kind: 'muscle', region: 'buttock',
    feels: 'Deep ache in the buttock that can spread down the back of the thigh.',
    tip: 'Uncross your legs, sit evenly on both sit bones, and use a pillow between the knees in bed.',
    anchors: (m) => [{ j: 'root', off: [0.075 * m, -0.03, -0.12], n: [0.3 * m, 0, -1], r: 0.075 }],
  },
  {
    id: 'sciatic', sided: true, name: 'Sciatic nerve', kind: 'nerve', region: 'buttock',
    feels: 'Burning, tingling or shooting pain from the buttock down the back of the leg.',
    tip: 'Avoid slumping with your legs stretched out, sit on a padded seat, and keep the lower back supported.',
    anchors: (m) => [{ j: `hip_${m > 0 ? 'l' : 'r'}`, off: [0, -0.12, -0.06], n: [0, 0, -1], r: 0.06 }],
  },
  {
    id: 'hamstring', sided: true, name: 'Hamstrings', kind: 'muscle', region: 'thigh',
    feels: 'Pulling or aching at the back of the thigh.',
    tip: 'Keep knees comfortably bent when you sit; don\'t perch with legs stretched out.',
    anchors: (m) => [{ j: `hip_${m > 0 ? 'l' : 'r'}`, off: [0, -0.22, -0.055], n: [0, 0, -1], r: 0.1 }],
  },
  {
    id: 'thighCompression', sided: true, name: 'Back of the thigh (seat-edge pressure)', kind: 'pressure', region: 'thigh',
    feels: 'Heavy, numb or tingling legs and puffy ankles after long sitting.',
    tip: 'Support your feet (floor, footrest or stool rung) so the thighs aren\'t pressed into the seat edge.',
    anchors: (m) => [{ j: `hip_${m > 0 ? 'l' : 'r'}`, off: [0, -0.34, -0.045], n: [0, 0, -1], r: 0.075 }],
  },
  {
    id: 'knee', sided: true, name: 'Knee joint', kind: 'joint', region: 'knee',
    feels: 'Ache around or behind the kneecap when you stand up after sitting with knees deeply bent.',
    tip: 'Don\'t keep knees sharply bent for long: stretch the legs out under the desk every so often.',
    anchors: (m) => [{ j: `knee_${m > 0 ? 'l' : 'r'}`, off: [0, 0, 0.04], n: [0, 0, 1], r: 0.06 }],
  },
  {
    id: 'peroneal', sided: true, name: 'Common peroneal nerve', kind: 'nerve', region: 'shinFoot',
    feels: 'Numbness on the outer shin and top of the foot; the foot can feel weak or slap when you walk off.',
    tip: 'Cross at the ankles, not the knees, and pad the outer knee when lying on your side.',
    anchors: (m) => [{ j: `knee_${m > 0 ? 'l' : 'r'}`, off: [0.045 * m, -0.06, -0.01], n: [m, 0, 0], r: 0.045 }],
  },
  {
    id: 'calf', sided: true, name: 'Calf muscles', kind: 'muscle', region: 'calf',
    feels: 'Tight calves, night cramps and stiff first steps in the morning.',
    tip: 'Keep feet flat and supported; ankle pumps during long sits help circulation.',
    anchors: (m) => [{ j: `knee_${m > 0 ? 'l' : 'r'}`, off: [0, -0.12, -0.045], n: [0, 0, -1], r: 0.075 }],
  },
  {
    id: 'shoulder', sided: true, name: 'Rotator cuff and shoulder joint', kind: 'joint', region: 'shoulder',
    feels: 'Ache over the outer shoulder, painful to lie on or to reach overhead.',
    tip: 'Keep work within easy reach, and keep arms below shoulder height when you sleep.',
    anchors: (m) => [{ j: `shoulder_${m > 0 ? 'l' : 'r'}`, off: [0.03 * m, 0.0, 0.0], n: [m, 0.4, 0], r: 0.065 }],
  },
  {
    id: 'brachialPlexus', sided: true, name: 'Brachial plexus (nerves to the arm)', kind: 'nerve', region: 'armNumb',
    feels: 'The whole arm going numb, heavy or tingly, often on waking.',
    tip: 'Don\'t sleep with your arm overhead or under your head; hug a pillow instead.',
    anchors: (m) => [{ j: 'T2', off: [0.11 * m, 0.06, 0.03], n: [0.5 * m, 0.5, 0.5], r: 0.05 }],
  },
  {
    id: 'ulnar', sided: true, name: 'Ulnar nerve at the elbow', kind: 'nerve', region: 'elbow',
    feels: 'Tingling in the ring and little fingers and a "funny-bone" ache at the inner elbow.',
    tip: 'Avoid long periods with the elbow sharply bent and never lean on the inner elbow; a loose towel wrap at night keeps it straighter.',
    anchors: (m) => [{ j: `elbow_${m > 0 ? 'l' : 'r'}`, off: [-0.03 * m, 0.0, -0.02], n: [-m, 0, -0.6], r: 0.045 }],
  },
  {
    id: 'median', sided: true, name: 'Median nerve at the wrist', kind: 'nerve', region: 'wrist',
    feels: 'Tingling in the thumb, index and middle fingers that often wakes you at night (carpal tunnel).',
    tip: 'Keep wrists straight while typing and sleeping; a night splint helps if hands tingle in bed.',
    anchors: (m) => [{ j: `wrist_${m > 0 ? 'l' : 'r'}`, off: [-0.02 * m, -0.01, 0.0], n: [-m, 0, 0], r: 0.04 }],
  },
  {
    id: 'forearm', sided: true, name: 'Forearm and wrist extensors', kind: 'muscle', region: 'wrist',
    feels: 'Ache on the outer forearm and elbow, worse when gripping.',
    tip: 'Lower the keyboard or raise the chair so your wrists float straight; take micro-breaks.',
    anchors: (m) => [{ j: `elbow_${m > 0 ? 'l' : 'r'}`, off: [0.01 * m, -0.07, -0.02], n: [0, 0, -1], r: 0.065 }],
  },
];
export const ZONE_BY_ID = Object.fromEntries(ZONES.map((z) => [z.id, z]));

// Expand sided zones into concrete instances (id_l / id_r)
export const ZONE_INSTANCES = [];
for (const z of ZONES) {
  if (z.sided) for (const s of SIDES) ZONE_INSTANCES.push({ key: `${z.id}_${s}`, zone: z, side: s, anchors: z.anchors(s === 'l' ? 1 : -1) });
  else ZONE_INSTANCES.push({ key: z.id, zone: z, side: null, anchors: z.anchors(1) });
}

const _v = new THREE.Vector3();
function footMinY(rig, side) {
  let min = Infinity;
  for (const m of rig.meshes) {
    if (m.userData.joint !== `ankle_${side}`) continue;
    const p = m.geometry.attributes.position;
    for (let i = 0; i < p.count; i += 2) { _v.fromBufferAttribute(p, i).applyMatrix4(m.matrixWorld); if (_v.y < min) min = _v.y; }
  }
  return min;
}

// ---------------------------------------------------------------------------
// Measurements from the posed rig
// ---------------------------------------------------------------------------
export function measure(rig, ctx = {}) {
  const P = rig.pose;
  const a = (k, d) => ((P[k] || {})[d]) || 0;
  const torsoUp = rig.worldAxis('T1', 'y');
  const torsoFwd = rig.worldAxis('T1', 'z');
  const torsoLeft = rig.worldAxis('T1', 'x');
  const pelvisUp = rig.worldAxis('root', 'y');
  const lying = Math.abs(torsoUp.y) < 0.55 && Math.abs(pelvisUp.y) < 0.65;
  let lie = null;
  if (lying) {
    if (torsoFwd.y > 0.6) lie = 'supine';
    else if (torsoFwd.y < -0.6) lie = 'prone';
    else if (torsoLeft.y > 0.45) lie = 'right';
    else if (torsoLeft.y < -0.45) lie = 'left';
    else lie = torsoFwd.y >= 0 ? 'supine' : 'prone';
  }
  const fwdH = rig.worldAxis('root', 'z').setY(0);
  if (fwdH.lengthSq() < 1e-3) fwdH.copy(torsoFwd).setY(0);
  fwdH.normalize();
  const neckBase = rig.worldPos('C0');
  const headC = rig.worldPos('head', [0, 0.1, 0.02]);
  const hl = headC.clone().sub(neckBase);
  const headTilt = Math.atan2(hl.dot(fwdH), hl.y) / DEG;
  const trunk = rig.worldPos('C0').sub(rig.worldPos('root'));
  const trunkLean = Math.atan2(trunk.dot(fwdH), trunk.y) / DEG;
  const hipFlexAvg = (a('hip_l', 'flex') + a('hip_r', 'flex')) / 2;
  const sitting = !lying && hipFlexAvg > 45;

  // Leg crossing (knee resting on the other knee)
  const crossed = {};
  for (const s of SIDES) {
    const o = s === 'l' ? 'r' : 'l';
    const m = s === 'l' ? 1 : -1;
    const fib = rig.worldPos(`knee_${s}`, [0.045 * m, -0.06, -0.01]);
    const pop = rig.worldPos(`knee_${s}`, [0, -0.02, -0.045]);
    const okn = rig.worldPos(`knee_${o}`, [0, 0.0, 0.045]);
    const oth = rig.worldPos(`hip_${o}`, [0, -0.36, 0.03]);
    const d = Math.min(fib.distanceTo(okn), pop.distanceTo(okn), fib.distanceTo(oth), pop.distanceTo(oth));
    const higher = rig.worldPos(`knee_${s}`).y > rig.worldPos(`knee_${o}`).y + 0.03;
    crossed[s] = !lying && higher ? ramp(0.15 - d, 0, 0.07) : 0;
  }
  // Feet support: is each foot resting on something?
  const supports = ctx.supports || [0];
  const feet = {};
  for (const s of SIDES) {
    const y = footMinY(rig, s);
    let best = Infinity;
    for (const sy of supports) if (y >= sy - 0.04) best = Math.min(best, y - sy);
    feet[s] = { gap: best === Infinity ? 0 : best, dangling: !lying && sitting && best > 0.05 && crossed[s] < 0.2 };
  }
  const down = lie === 'left' ? 'l' : lie === 'right' ? 'r' : null;
  let headKg = null;
  if (!lying) {
    headKg = headLoadKg(headTilt);
    if (ctx.headSupport && headTilt < 8) headKg = Math.min(headKg, 3.5);
  }
  const minutes = ctx.minutes ?? (lying ? 420 : 60);
  const timeFactor = 0.7 + 0.3 * ramp(minutes, 5, 90);
  return { P, a, lying, lie, down, sitting, headTilt, trunkLean, feet, crossed, headKg, ctx, minutes, timeFactor };
}

// ---------------------------------------------------------------------------
// Zone strain formulas
// ---------------------------------------------------------------------------
function compute(m) {
  const { a, lying, ctx } = m;
  const out = {};
  const put = (key, v, why) => { out[key] = { v: clamp01(v), why: why.filter(Boolean) }; };
  const nf = a('neck', 'flex'), hf = a('head', 'flex'), nl = a('neck', 'lat'), nr = a('neck', 'rot');
  const neckRel = nf + hf * 0.5;
  const lf = a('lumbar', 'flex'), ll = a('lumbar', 'lat'), lr = a('lumbar', 'rot');
  const tf = a('thoracic', 'flex'), tl = a('thoracic', 'lat'), tr = a('thoracic', 'rot');
  const prot = (a('clav_l', 'prot') + a('clav_r', 'prot')) / 2;
  const kg = m.headKg;
  const tilt = r0(m.headTilt);

  // --- Head and neck
  if (!lying) {
    const poke = -hf;
    put('suboccipital', or(ramp(poke, 6, 28) * 0.8, ramp(kg, 10, 26) * 0.45), [
      poke > 6 && `Chin tipped up ${r0(poke)}° relative to the neck to keep the eyes level: the small muscles under the skull stay clenched.`,
      kg > 10 && `Head sits ${tilt}° forward of the shoulders.`,
    ]);
    put('cervical', or(ramp(kg, 8, 26) * 0.95, ramp(Math.abs(nr), 40, 75) * 0.4, ramp(Math.abs(nl), 12, 35) * 0.5), [
      kg > 8 && `Head weight felt by the neck ≈ ${r0(kg)} kg (about 5 kg when the head is balanced).`,
      Math.abs(nl) > 12 && `Neck bent ${r0(Math.abs(nl))}° to the side.`,
      Math.abs(nr) > 40 && `Head turned ${r0(Math.abs(nr))}° and held there.`,
    ]);
    put('neckRotators', or(ramp(Math.abs(nr), 35, 80) * 0.6, ramp(Math.abs(nl), 15, 40) * 0.5), [
      Math.abs(nr) > 35 && `Neck held turned ${r0(Math.abs(nr))}°.`,
      Math.abs(nl) > 15 && `Neck tilted ${r0(Math.abs(nl))}° to the side.`,
    ]);
  } else {
    put('suboccipital', or(ramp(Math.abs(nr), 45, 85) * 0.55, ramp(-neckRel, 12, 32) * 0.6), [
      Math.abs(nr) > 45 && `Head twisted ${r0(Math.abs(nr))}° on the pillow.`,
      -neckRel > 12 && 'Neck arched back because the head is unsupported.',
    ]);
    put('cervical', or(ramp(neckRel, 15, 40) * 0.85, ramp(Math.abs(nr), 40, 85) * 0.95, ramp(Math.abs(nl), 8, 28) * 0.75, ramp(-neckRel, 15, 35) * 0.6), [
      neckRel > 15 && `Pillow pushes the chin toward the chest (neck flexed ${r0(neckRel)}°) for hours.`,
      Math.abs(nr) > 40 && `Neck rotated ${r0(Math.abs(nr))}°, near the end of its range, for hours.`,
      Math.abs(nl) > 8 && `Neck bent ${r0(Math.abs(nl))}° sideways: the pillow is ${m.lie && ((m.lie === 'right') === (nl > 0)) ? 'too low' : 'too high'} for your shoulder width.`,
    ]);
    put('neckRotators', or(ramp(Math.abs(nr), 35, 80) * 0.95, ramp(Math.abs(nl), 10, 30) * 0.5), [
      Math.abs(nr) > 35 && `One side of the neck is fully stretched while the other is shortened (${r0(Math.abs(nr))}° turn).`,
    ]);
  }
  out.occipitalNerve = { v: out.suboccipital.v * 0.85, why: out.suboccipital.v > 0.3 ? ['Passes through the tight suboccipital and upper-trapezius muscles, which can squeeze it.'] : [] };

  for (const s of ['l', 'r']) {
    const sm = s === 'l' ? 1 : -1;
    const elev = a(`clav_${s}`, 'elev');
    const stretch = nl * sm; // bending away from this side stretches it
    const shF = a(`shoulder_${s}`, 'flex');
    const elF = a(`elbow_${s}`, 'flex');
    const armHold = !lying ? ramp(shF, 25, 80) * (ctx.armSupport === true || ctx.armSupport === s ? 0.15 : 0.55) : 0;
    put(`upperTrap_${s}`, or(!lying ? ramp(kg, 8, 26) * 0.7 : 0, ramp(elev, 4, 20) * 0.65, ramp(stretch, 10, 35) * 0.55,
      armHold, lying ? ramp(Math.abs(nr), 45, 85) * 0.4 : 0), [
      !lying && kg > 10 && 'Works overtime holding the forward head up.',
      elev > 4 && `Shoulder hitched up ${r0(elev)}°.`,
      stretch > 10 && `Neck tilted away, stretching this side.`,
      armHold > 0.2 && `Arm held ${r0(shF)}° forward without support${elF > 100 ? ' (holding something up)' : ''}.`,
    ]);
  }

  // --- Upper back and chest
  const unsupportedLean = m.sitting && !(ctx.backSupport && m.trunkLean < 6) ? m.trunkLean : (!lying && !m.sitting ? m.trunkLean : 0);
  put('midBack', lying ? ramp(tf, 25, 45) * 0.4 : or(ramp(tf, 10, 35) * 0.75, ramp(prot, 5, 22) * 0.5, ramp(unsupportedLean, 10, 35) * 0.45), [
    tf > 10 && `Upper back rounded ${r0(tf)}°: these muscles are stretched and working to hold you up.`,
    prot > 5 && 'Shoulder blades pulled forward and apart.',
  ]);
  const horiz = (a('shoulder_l', 'horiz') + a('shoulder_r', 'horiz')) / 2;
  put('pecs', or(ramp(prot, 5, 22) * 0.6, ramp(tf, 15, 40) * 0.4, ramp(horiz, 40, 100) * 0.4), [
    prot > 5 && 'Rounded shoulders keep the chest muscles short.',
    horiz > 40 && 'Arms folded across the chest.',
  ]);
  put('thoracic', lying ? or(ramp(tf, 25, 45) * 0.5, ramp(Math.abs(tr), 15, 35) * 0.5) : or(ramp(tf, 15, 40) * 0.7, ramp(Math.abs(tr), 15, 35) * 0.45), [
    tf > 15 && `Upper back rounded ${r0(tf)}°.`,
    Math.abs(tr) > 15 && `Upper body twisted ${r0(Math.abs(tr))}°.`,
  ]);

  // --- Lower back
  const backRelief = ctx.backSupport && m.sitting && m.trunkLean < 0 ? Math.min(0.32, -m.trunkLean * 0.012) : 0;
  let disc;
  if (lying) {
    const base = { supine: 0.22, prone: 0.24, left: 0.28, right: 0.28 }[m.lie] || 0.25;
    disc = base + Math.max(0, lf) * 0.006 + Math.abs(lr) * 0.01;
  } else {
    disc = 1.0 + Math.max(0, lf) * 0.026 + Math.max(0, m.trunkLean) * (m.sitting && !ctx.backSupport ? 0.009 : 0.004) - backRelief
      - (ctx.lumbarSupport && lf < 10 ? 0.08 : 0) - (ctx.armSupport ? 0.05 : 0);
    if (m.sitting && lf <= 2 && m.trunkLean <= 5) disc -= 0.04;
  }
  disc = Math.max(0.15, Math.min(2.4, disc));
  m.discPct = r0(disc * 100);
  put('lumbarDisc', ramp(disc, 1.05, 1.9), [
    `Estimated disc pressure ≈ ${m.discPct}% of standing.`,
    !lying && lf > 8 && `Lower back rounded ${r0(lf)}°: the front of the discs is squeezed.`,
    backRelief > 0.05 && 'Reclined backrest takes some load off the spine.',
  ]);
  if (lying) {
    put('lowBackMuscles', or(ramp(-lf, 5, 20) * 0.6, ramp(Math.abs(lr), 5, 20) * 0.6, ramp(lf, 25, 45) * 0.4, m.lie === 'supine' && !ctx.underKnee && a('hip_l', 'flex') < 10 ? 0.12 : 0), [
      -lf > 5 && `Lower back sagging into a ${r0(-lf)}° arch.`,
      Math.abs(lr) > 5 && `Pelvis twisted ${r0(Math.abs(lr))}° against the ribcage.`,
      lf > 25 && 'Curled tightly forward.',
    ]);
  } else {
    put('lowBackMuscles', or(ramp(lf, 8, 30) * 0.85, ramp(unsupportedLean, 8, 35) * 0.7, ramp(-lf, 8, 25) * 0.6, ramp(Math.abs(lr) + Math.abs(tr) * 0.3, 8, 25) * 0.5), [
      lf > 8 && `Lower back rounded ${r0(lf)}°: ligaments are under constant stretch ("creep").`,
      unsupportedLean > 8 && `Leaning ${r0(unsupportedLean)}° forward with nothing to rest on: back muscles hold you up.`,
      -lf > 8 && `Lower back arched ${r0(-lf)}°.`,
      Math.abs(lr) > 8 && 'Twisted through the waist.',
    ]);
  }
  const latTot = ll + tl * 0.4;
  for (const s of ['l', 'r']) {
    const sm = s === 'l' ? 1 : -1;
    const convex = latTot * sm > 0; // bending away from this side
    const top = m.down && m.down !== s;
    const topAdd = top ? -a(`hip_${s}`, 'abd') : 0;
    const lean = a('root', 'lean');
    put(`ql_${s}`, or(ramp(Math.abs(latTot), 4, 20) * (convex ? 0.8 : 0.6), !lying ? ramp(Math.abs(lean), 3, 12) * 0.6 : 0,
      (m.crossed.l || m.crossed.r) ? 0.25 : 0, ramp(topAdd, 5, 25) * 0.6), [
      Math.abs(latTot) > 4 && `Trunk bent ${r0(Math.abs(latTot))}° to the ${latTot > 0 ? 'right' : 'left'}.`,
      !lying && Math.abs(lean) > 3 && 'Pelvis tilted: weight on one side.',
      (m.crossed.l || m.crossed.r) && 'Crossed legs hitch one side of the pelvis.',
      topAdd > 5 && 'Top leg has dropped forward, dragging the pelvis round.',
    ]);
  }

  // --- Hips and legs
  for (const s of ['l', 'r']) {
    const sm = s === 'l' ? 1 : -1;
    const hF = a(`hip_${s}`, 'flex'), hA = a(`hip_${s}`, 'abd'), hR = a(`hip_${s}`, 'rot');
    const kF = a(`knee_${s}`, 'flex'), aF = a(`ankle_${s}`, 'flex');
    const isDown = m.down === s, isTop = m.down && m.down !== s;
    const cross = m.crossed[s];
    const dang = m.feet[s].dangling ? m.feet[s].gap : 0;

    put(`hipFlexor_${s}`, lying ? ramp(hF, 90, 130) * 0.5 : ramp(hF, 70, 125) * 0.55, [
      hF > 70 && `Hip bent ${r0(hF)}°: hip flexors stay shortened.`,
    ]);
    const add = -hA;
    put(`glute_${s}`, or(
      !lying && hF > 55 ? ramp(add, 4, 25) * 0.65 : 0,
      ramp(-hR, 25, 55) * 0.4 * (hF > 40 ? 1 : 0.3),
      m.sitting && ctx.hardSeat ? 0.3 : 0,
      m.sitting ? ramp(lf, 15, 35) * 0.2 : 0,
      isTop ? ramp(add, 5, 25) * 0.6 + ramp(hR, 5, 25) * 0.3 : 0,
      isDown ? 0.28 : 0), [
      !lying && hF > 55 && add > 4 && `Thigh pulled across the body ${r0(add)}° with the hip bent: piriformis is stretched over the sciatic nerve.`,
      -hR > 25 && 'Hip turned out and bent, shortening the deep rotators.',
      m.sitting && ctx.hardSeat && 'Hard seat presses on the sit bones.',
      isTop && add > 5 && 'Top knee has fallen forward onto the mattress.',
      isDown && 'Lying on this hip compresses it against the mattress.',
    ]);
    const spineFlex = lf + tf * 0.6 + nf * 0.3;
    const legT = hF - kF; // straight knee with flexed hip tensions the nerve
    const tension = ramp(legT, 25, 75) * 0.55 + ramp(spineFlex, 20, 60) * 0.3 * (legT > 15 ? 1 : 0.4) + (legT > 30 ? ramp(aF, 0, 15) * 0.15 : 0);
    put(`hamstring_${s}`, or(ramp(legT, 45, 85) * 0.8, dang ? ramp(dang, 0.03, 0.15) * 0.45 : 0, ramp(kF, 85, 130) * 0.15), [
      legT > 45 && `Hip bent ${r0(hF)}° with the knee nearly straight: hamstrings on stretch.`,
      dang > 0.03 && 'Thigh pressed into the seat edge.',
    ]);
    const thighC = dang ? ramp(dang, 0.03, 0.15) * 0.75 + 0.15 : (m.sitting && ctx.seatEdge ? ctx.seatEdge : 0);
    put(`thighCompression_${s}`, thighC, [
      dang > 0.03 && `Foot hangs ${r0(dang * 100)} cm above any support, so the thigh's weight rests on the seat edge.`,
      !dang && thighC > 0 && 'Seat edge presses into the back of the thigh.',
    ]);
    const glV = out[`glute_${s}`].v;
    put(`sciatic_${s}`, or(tension, glV * 0.5, thighC * 0.3, out.lumbarDisc.v * 0.3), [
      tension > 0.3 && 'Rounded spine with a straighter knee pulls the nerve taut, the same position clinicians use in the "slump test".',
      glV > 0.35 && 'Runs right under the piriformis, which is being squeezed or stretched.',
      thighC > 0.3 && 'Runs down the back of the thigh, where the seat edge presses.',
      out.lumbarDisc.v > 0.4 && 'High disc pressure in the lower back can irritate the nerve roots that form it.',
    ]);
    put(`knee_${s}`, or(ramp(kF, 115, 155) * 0.45, ramp(-kF, 0, 6) * 0.5, (isTop || isDown) && !ctx.kneePillow && kF > 20 ? 0.22 : 0), [
      kF > 100 && `Knee bent ${r0(kF)}° for a long time loads the kneecap.`,
      -kF > 0 && 'Knee locked straight.',
      (isTop || isDown) && !ctx.kneePillow && kF > 20 && 'Knees press on each other with no pillow between them.',
    ]);
    put(`peroneal_${s}`, or(cross, isDown && !ctx.kneePillow ? 0.32 : 0, !lying && hF > 60 ? ramp(kF, 120, 150) * 0.3 : 0), [
      cross > 0.1 && 'Knee resting on the other knee presses the nerve where it wraps around the fibula, just below the outer knee.',
      isDown && !ctx.kneePillow && 'Outer knee pressed into the mattress under the weight of the other leg.',
    ]);
    put(`calf_${s}`, or(ramp(-aF, 12, 40) * 0.6, dang ? 0.2 : 0), [
      -aF > 12 && `Toes pointed ${r0(-aF)}° for a long time keeps the calf short.`,
    ]);
  }

  // --- Arms
  for (const s of ['l', 'r']) {
    const sm = s === 'l' ? 1 : -1;
    const shF = a(`shoulder_${s}`, 'flex'), shA = a(`shoulder_${s}`, 'abd');
    const elF = a(`elbow_${s}`, 'flex'), wF = a(`wrist_${s}`, 'flex');
    const prS = a(`clav_${s}`, 'prot'), elv = a(`clav_${s}`, 'elev');
    const over = Math.max(shF, shA);
    const isDown = m.down === s;
    const armSup = ctx.armSupport === true || ctx.armSupport === s;
    const reach = !lying ? ramp(shF, 30, 80) * 0.45 * (elF < 40 ? 1 : 0.5) * (armSup ? 0.5 : 1) : 0;
    put(`shoulder_${s}`, or(ramp(over, 95, 165) * 0.8, isDown ? 0.3 + ramp(prS, 5, 25) * 0.4 : 0, reach, !lying ? ramp(prS, 10, 25) * 0.3 : 0), [
      over > 95 && `Arm raised ${r0(over)}° and held: tendons get pinched under the shoulder roof (impingement).`,
      isDown && 'Body weight is resting on this shoulder.',
      isDown && prS > 5 && 'Shoulder rolled under the body.',
      reach > 0.15 && `Reaching ${r0(shF)}° forward with a straight arm.`,
    ]);
    put(`brachialPlexus_${s}`, or(ramp(over, 100, 165) * 0.65, ramp(nl * sm, 10, 35) * 0.4, ramp(-elv, 3, 10) * 0.3,
      isDown ? 0.18 : 0, isDown && shF > 110 ? 0.5 : 0), [
      over > 100 && 'Arm overhead stretches the nerve bundle over the first rib and under the collarbone.',
      nl * sm > 10 && 'Head tilted away from this arm adds stretch.',
      isDown && shF > 110 && 'Head resting on the raised arm.',
      isDown && shF <= 110 && 'Lying on this side squeezes the nerves near the armpit.',
    ]);
    const lean = ctx.elbowLean === s;
    put(`ulnar_${s}`, or(ramp(elF, 85, 135) * (lying ? 0.9 : 0.6), lean ? 0.6 : 0), [
      elF > 85 && `Elbow bent ${r0(elF)}°: the nerve stretches around the inner elbow and its tunnel narrows.`,
      lean && 'Inner elbow resting on a hard armrest presses on the "funny bone".',
    ]);
    put(`median_${s}`, ramp(Math.abs(wF), 20, 55) * (lying ? 0.95 : 0.7), [
      Math.abs(wF) > 20 && `Wrist ${wF > 0 ? 'curled' : 'bent back'} ${r0(Math.abs(wF))}°: pressure inside the carpal tunnel rises.`,
    ]);
    put(`forearm_${s}`, or(ramp(-wF, 10, 35) * 0.6, ctx.phone === s ? 0.2 : 0), [
      -wF > 10 && `Wrist bent back ${r0(-wF)}°: extensor muscles stay contracted.`,
      ctx.phone === s && 'Gripping a phone.',
    ]);
  }
  return out;
}

// ---------------------------------------------------------------------------
export function evaluate(rig, ctx = {}) {
  const m = measure(rig, ctx);
  const raw = compute(m);
  const zones = [];
  for (const inst of ZONE_INSTANCES) {
    const r = raw[inst.key] || { v: 0, why: [] };
    const v = clamp01(r.v * m.timeFactor);
    zones.push({ key: inst.key, id: inst.zone.id, side: inst.side, zone: inst.zone, v, why: r.why, anchors: inst.anchors });
  }
  zones.sort((x, y) => y.v - x.v);
  const top = zones.slice(0, 5).map((z) => z.v);
  const mean = top.reduce((s, x) => s + x, 0) / top.length;
  const score = Math.round(100 * (1 - (0.55 * top[0] + 0.45 * mean)));
  const nerves = zones.filter((z) => z.zone.kind === 'nerve' && z.v >= 0.45).length;
  return {
    zones, score, nerves, headKg: m.headKg, headTilt: m.headTilt, discPct: m.discPct, lying: m.lying, lie: m.lie,
    sitting: m.sitting, minutes: m.minutes,
    byKey: Object.fromEntries(zones.map((z) => [z.key, z])),
  };
}

export function zoneLabel(z) {
  if (!z.side) return z.zone.name;
  const n = z.zone.name;
  return `${z.side === 'l' ? 'Left' : 'Right'} ${n.charAt(0).toLowerCase()}${n.slice(1)}`;
}

export function scoreWord(score) {
  if (score >= 78) return 'Low strain';
  if (score >= 58) return 'Moderate strain';
  return 'High strain';
}
export { sideName, THREE };
