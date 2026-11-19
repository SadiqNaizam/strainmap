// Visual overlays: surface heatmap (vertex colours), nerve pathways, pain markers.
import * as THREE from 'three';
import { SKIN_BASE } from './rig.js';

const STOPS = [
  [0.0, new THREE.Color('#dfe4df')],
  [0.22, new THREE.Color('#f1d48a')],
  [0.5, new THREE.Color('#ee9a4a')],
  [0.78, new THREE.Color('#d9453a')],
  [1.0, new THREE.Color('#a8122b')],
];
export function heatColor(t, out = new THREE.Color()) {
  t = Math.max(0, Math.min(1, t));
  for (let i = 1; i < STOPS.length; i++) {
    if (t <= STOPS[i][0]) {
      const [a, A] = STOPS[i - 1], [b, B] = STOPS[i];
      return out.copy(A).lerp(B, (t - a) / (b - a));
    }
  }
  return out.copy(STOPS[STOPS.length - 1][1]);
}
export function heatCss(t) { return '#' + heatColor(t).getHexString(); }

const PAIN = new THREE.Color('#4b5fd6');
const TARGET = new THREE.Color('#2f9c8f');
const tmpV = new THREE.Vector3(), tmpN = new THREE.Vector3(), tmpC = new THREE.Color();

// Build hotspots from zone results (world space)
export function hotspotsFrom(rig, zones, { kinds = ['muscle', 'joint', 'pressure'], minV = 0.08 } = {}) {
  const hs = [];
  for (const z of zones) {
    if (!kinds.includes(z.zone.kind) || z.v < minV) continue;
    for (const a of z.anchors) {
      const p = rig.worldPos(a.j, a.off);
      const n = a.n ? rig.worldDir(a.j, a.n).normalize() : null;
      hs.push({ p, n, r: a.r, v: z.v });
    }
  }
  return hs;
}

export function paintBody(rig, heatSpots, painSpots = [], showHeat = true, targetSpots = []) {
  const inv = new THREE.Matrix4();
  for (const mesh of rig.meshes) {
    const g = mesh.geometry;
    const pos = g.attributes.position, nor = g.attributes.normal, col = g.attributes.color;
    inv.copy(mesh.matrixWorld).invert();
    const bs = g.boundingSphere;
    const local = (list) => list.map((h) => {
      const p = h.p.clone().applyMatrix4(inv);
      if (p.distanceTo(bs.center) > bs.radius + h.r * 2.6) return null;
      const n = h.n ? h.n.clone().transformDirection(inv) : null;
      return { p, n, s2: 2 * h.r * h.r * 0.55, v: h.v };
    }).filter(Boolean);
    const H = showHeat ? local(heatSpots) : [];
    const Pn = local(painSpots);
    const Tg = local(targetSpots);
    const arr = col.array;
    if (!H.length && !Pn.length && !Tg.length) {
      if (mesh.userData.painted) {
        for (let i = 0; i < pos.count; i++) { arr[i * 3] = SKIN_BASE.r; arr[i * 3 + 1] = SKIN_BASE.g; arr[i * 3 + 2] = SKIN_BASE.b; }
        col.needsUpdate = true;
        mesh.userData.painted = false;
      }
      continue;
    }
    for (let i = 0; i < pos.count; i++) {
      tmpV.fromBufferAttribute(pos, i);
      tmpN.fromBufferAttribute(nor, i);
      let heat = 0;
      for (const h of H) {
        const d2 = tmpV.distanceToSquared(h.p);
        let w = Math.exp(-d2 / h.s2);
        if (w < 0.01) continue;
        if (h.n) { const f = tmpN.dot(h.n); w *= Math.max(0, Math.min(1, (f + 0.25) / 0.75)); }
        heat = Math.max(heat, h.v * w);
      }
      let pain = 0;
      for (const h of Pn) {
        const d2 = tmpV.distanceToSquared(h.p);
        let w = Math.exp(-d2 / h.s2);
        if (h.n) { const f = tmpN.dot(h.n); w *= Math.max(0, Math.min(1, (f + 0.3) / 0.7)); }
        pain = Math.max(pain, w);
      }
      let tg = 0;
      for (const h of Tg) {
        const d2 = tmpV.distanceToSquared(h.p);
        let w = Math.exp(-d2 / h.s2);
        if (h.n) { const f = tmpN.dot(h.n); w *= Math.max(0, Math.min(1, (f + 0.3) / 0.7)); }
        tg = Math.max(tg, w * h.v);
      }
      heatColor(heat < 0.06 ? 0 : heat, tmpC);
      if (tg > 0.05) tmpC.lerp(TARGET, Math.min(0.8, tg));
      if (pain > 0.05) tmpC.lerp(PAIN, Math.min(0.85, pain));
      arr[i * 3] = tmpC.r; arr[i * 3 + 1] = tmpC.g; arr[i * 3 + 2] = tmpC.b;
    }
    col.needsUpdate = true;
    mesh.userData.painted = true;
  }
}

// ---------------------------------------------------------------------------
// Nerve pathways: lists of [joint, local offset]; key = zone instance key.
// ---------------------------------------------------------------------------
function nervePaths() {
  const N = [];
  for (const s of ['l', 'r']) {
    const m = s === 'l' ? 1 : -1;
    N.push({ key: 'occipitalNerve', pts: [['C1', [0.02 * m, 0.03, -0.035]], ['head', [0.025 * m, 0.03, -0.08]], ['head', [0.03 * m, 0.11, -0.1]], ['head', [0.025 * m, 0.18, -0.065]]] });
    const axilla = [`shoulder_${s}`, [-0.035 * m, -0.05, 0.0]];
    N.push({ key: `brachialPlexus_${s}`, pts: [['C1', [0.025 * m, 0.0, -0.005]], ['C0', [0.055 * m, 0.0, 0.01]], ['T2', [0.1 * m, 0.065, 0.025]], [`clav_${s}`, [0.12 * m, -0.035, -0.02]], axilla] });
    N.push({ key: `ulnar_${s}`, pts: [axilla, [`shoulder_${s}`, [-0.04 * m, -0.17, -0.012]], [`elbow_${s}`, [-0.033 * m, 0.0, -0.024]], [`elbow_${s}`, [-0.022 * m, -0.12, -0.02]], [`wrist_${s}`, [-0.012 * m, 0.0, -0.022]], [`wrist_${s}`, [-0.012 * m, -0.11, -0.032]]] });
    N.push({ key: `median_${s}`, pts: [axilla, [`shoulder_${s}`, [-0.036 * m, -0.17, 0.02]], [`elbow_${s}`, [-0.012 * m, 0.0, 0.03]], [`elbow_${s}`, [-0.024 * m, -0.12, 0.008]], [`wrist_${s}`, [-0.022 * m, 0.0, 0.0]], [`wrist_${s}`, [-0.02 * m, -0.1, 0.014]]] });
    N.push({ key: `sciatic_${s}`, pts: [['L0', [0.03 * m, 0.0, -0.05]], ['root', [0.055 * m, -0.025, -0.085]], ['root', [0.08 * m, -0.07, -0.085]], [`hip_${s}`, [-0.01 * m, -0.08, -0.058]], [`hip_${s}`, [0, -0.22, -0.058]], [`hip_${s}`, [0, -0.36, -0.052]], [`knee_${s}`, [0, 0.0, -0.046]], [`knee_${s}`, [-0.005 * m, -0.1, -0.042]], [`knee_${s}`, [-0.012 * m, -0.3, -0.03]], [`ankle_${s}`, [-0.036 * m, 0.0, -0.02]], [`ankle_${s}`, [-0.02 * m, -0.05, 0.07]]] });
    N.push({ key: `peroneal_${s}`, pts: [[`knee_${s}`, [0.0, 0.0, -0.046]], [`knee_${s}`, [0.04 * m, -0.04, -0.028]], [`knee_${s}`, [0.048 * m, -0.075, 0.0]], [`knee_${s}`, [0.03 * m, -0.18, 0.036]], [`knee_${s}`, [0.015 * m, -0.36, 0.036]], [`ankle_${s}`, [0.0, 0.0, 0.045]], [`ankle_${s}`, [0.0, -0.025, 0.15]]] });
  }
  return N;
}

export class Nerves {
  constructor(scene, rig) {
    this.rig = rig;
    this.group = new THREE.Group();
    scene.add(this.group);
    this.items = nervePaths().map((n) => {
      const mat = new THREE.MeshBasicMaterial({ color: '#e7c35a', transparent: true, opacity: 0.9, depthTest: true, depthWrite: false });
      const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
      mesh.renderOrder = 8;
      this.group.add(mesh);
      return { ...n, mesh, mat, v: 0 };
    });
    this.visible = true;
  }
  update(results, t = 0, targets = null) {
    if (!this.visible) return;
    this.targets = targets;
    for (const it of this.items) {
      const pts = it.pts.map(([j, o]) => this.rig.worldPos(j, o));
      const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
      it.mesh.geometry.dispose();
      const v = results && !targets ? (results.byKey[it.key]?.v || 0) : 0;
      it.v = v;
      it.mesh.geometry = new THREE.TubeGeometry(curve, pts.length * 10, 0.0028 + v * 0.0032, 6, false);
    }
    this.colorize(t);
  }
  colorize(t = 0) {
    for (const it of this.items) {
      const v = it.v;
      if (this.targets) {
        const on = this.targets.has(it.key.replace(/_[lr]$/, ''));
        it.mat.color.set(on ? '#2f9c8f' : '#e7c35a');
        it.mat.opacity = on ? 0.6 + 0.35 * (0.5 + 0.5 * Math.sin(t * 3)) : 0.22;
        continue;
      }
      if (v < 0.3) { it.mat.color.set('#e7c35a'); it.mat.opacity = 0.32; }
      else {
        heatColor(0.35 + v * 0.65, it.mat.color);
        const pulse = v > 0.45 ? 0.5 + 0.5 * Math.sin(t * 5) : 1;
        it.mat.opacity = 0.55 + 0.4 * pulse;
      }
    }
  }
  setVisible(on) { this.visible = on; this.group.visible = on; }
}
