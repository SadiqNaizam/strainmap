// Procedural furniture and small props. Seated props face +Z (the figure faces +Z).
// Beds and exercise mats run along Z with the head end at -Z.
import * as THREE from 'three';
import { DEG } from './rig.js';

const M = {
  fabric: new THREE.MeshStandardMaterial({ color: '#4a5a5e', roughness: 0.9 }),
  fabricDark: new THREE.MeshStandardMaterial({ color: '#33403f', roughness: 0.9 }),
  metal: new THREE.MeshStandardMaterial({ color: '#a7b0ae', roughness: 0.35, metalness: 0.6 }),
  wood: new THREE.MeshStandardMaterial({ color: '#b99c78', roughness: 0.7 }),
  woodDark: new THREE.MeshStandardMaterial({ color: '#8c7357', roughness: 0.7 }),
  sofa: new THREE.MeshStandardMaterial({ color: '#8fa294', roughness: 0.95 }),
  sofaDark: new THREE.MeshStandardMaterial({ color: '#76897b', roughness: 0.95 }),
  sheet: new THREE.MeshStandardMaterial({ color: '#f3f5f3', roughness: 0.95 }),
  mattress: new THREE.MeshStandardMaterial({ color: '#e3e8e6', roughness: 0.95 }),
  pillow: new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.95 }),
  cushion: new THREE.MeshStandardMaterial({ color: '#c9b37e', roughness: 0.95 }),
  mat: new THREE.MeshStandardMaterial({ color: '#7fa39b', roughness: 0.95 }),
  screen: new THREE.MeshStandardMaterial({ color: '#1e2a2c', roughness: 0.3, metalness: 0.2 }),
  screenGlow: new THREE.MeshStandardMaterial({ color: '#cfe3e0', emissive: '#9cc7c0', emissiveIntensity: 0.35, roughness: 0.4 }),
  plastic: new THREE.MeshStandardMaterial({ color: '#2b3537', roughness: 0.6 }),
  car: new THREE.MeshStandardMaterial({ color: '#3a4446', roughness: 0.8 }),
};

function box(w, h, d, mat, x = 0, y = 0, z = 0, r = 0.0) {
  const g = r > 0 ? roundedBox(w, h, d, r) : new THREE.BoxGeometry(w, h, d);
  const m = new THREE.Mesh(g, mat);
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}
function roundedBox(w, h, d, r) {
  // cheap rounded box: a box with bevelled look via sphere-ish normals
  const g = new THREE.BoxGeometry(w, h, d, 6, 4, 6);
  const p = g.attributes.position;
  const v = new THREE.Vector3();
  const hw = w / 2 - r, hh = h / 2 - r, hd = d / 2 - r;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const c = new THREE.Vector3(THREE.MathUtils.clamp(v.x, -hw, hw), THREE.MathUtils.clamp(v.y, -hh, hh), THREE.MathUtils.clamp(v.z, -hd, hd));
    const dir = v.clone().sub(c);
    if (dir.lengthSq() > 1e-9) v.copy(c).add(dir.normalize().multiplyScalar(r));
    p.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}
function cyl(r, h, mat, x = 0, y = 0, z = 0, seg = 20) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, h, seg), mat);
  m.position.set(x, y, z);
  m.castShadow = true; m.receiveShadow = true;
  return m;
}

const BUILDERS = {
  officeChair({ seatH = 0.44, recline = 8, lumbar = true, arms = true } = {}) {
    const g = new THREE.Group();
    g.add(box(0.5, 0.075, 0.47, M.fabric, 0, seatH - 0.0375, 0, 0.03));
    const back = new THREE.Group();
    back.position.set(0, seatH + 0.02, -0.235);
    back.rotation.x = -recline * DEG;
    back.add(box(0.46, 0.56, 0.06, M.fabric, 0, 0.34, -0.035, 0.025));
    if (lumbar) back.add(box(0.38, 0.11, 0.05, M.fabricDark, 0, 0.17, 0.01, 0.022));
    back.add(box(0.05, 0.12, 0.03, M.plastic, 0, 0.0, -0.06));
    g.add(back);
    if (arms) for (const s of [-1, 1]) {
      g.add(box(0.03, 0.2, 0.03, M.plastic, 0.27 * s, seatH + 0.1, -0.05));
      g.add(box(0.07, 0.03, 0.27, M.plastic, 0.27 * s, seatH + 0.215, -0.03, 0.012));
    }
    g.add(cyl(0.028, seatH - 0.15, M.metal, 0, (seatH - 0.075) / 2 + 0.04, 0));
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2;
      const spoke = box(0.035, 0.03, 0.32, M.plastic, Math.sin(a) * 0.16, 0.07, Math.cos(a) * 0.16);
      spoke.rotation.y = a;
      g.add(spoke);
      const w = new THREE.Mesh(new THREE.SphereGeometry(0.028, 12, 8), M.plastic);
      w.position.set(Math.sin(a) * 0.31, 0.03, Math.cos(a) * 0.31);
      g.add(w);
    }
    return g;
  },
  desk({ h = 0.73, item = 'monitor' } = {}) {
    const g = new THREE.Group();
    g.add(box(1.3, 0.035, 0.7, M.wood, 0, h - 0.0175, 0.66, 0.008));
    for (const sx of [-1, 1]) for (const sz of [0.36, 0.96]) g.add(box(0.04, h - 0.035, 0.04, M.woodDark, 0.6 * sx, (h - 0.035) / 2, sz));
    g.add(box(1.16, 0.22, 0.02, M.woodDark, 0, h - 0.15, 0.95));
    if (item === 'monitor' || item === 'monitorLow') {
      const cy = item === 'monitor' ? h + 0.43 : h + 0.25;
      g.add(box(0.22, 0.012, 0.16, M.plastic, 0, h + 0.006, 0.88));
      g.add(box(0.04, cy - h - 0.05, 0.03, M.plastic, 0, h + (cy - h - 0.05) / 2, 0.9));
      const scr = new THREE.Group();
      scr.position.set(0, cy, 0.87);
      scr.rotation.x = 8 * DEG;
      scr.add(box(0.62, 0.37, 0.025, M.screen, 0, 0, 0, 0.008));
      scr.add(box(0.58, 0.33, 0.004, M.screenGlow, 0, 0, -0.014));
      g.add(scr);
      g.add(box(0.44, 0.02, 0.15, M.plastic, 0, h + 0.01, 0.42, 0.006));
      g.add(box(0.06, 0.025, 0.1, M.plastic, 0.32, h + 0.012, 0.44, 0.012));
    }
    if (item === 'laptop' || item === 'laptopRaised') {
      const raised = item === 'laptopRaised';
      const by = raised ? h + 0.17 : h + 0.01;
      const bz = raised ? 0.62 : 0.43;
      if (raised) g.add(box(0.3, 0.16, 0.24, M.woodDark, 0, h + 0.08, bz, 0.01));
      g.add(box(0.33, 0.018, 0.23, M.metal, 0, by, bz, 0.006));
      const lid = new THREE.Group();
      lid.position.set(0, by + 0.01, bz + 0.115);
      lid.rotation.x = -15 * DEG;
      lid.add(box(0.33, 0.22, 0.012, M.metal, 0, 0.11, 0, 0.004));
      lid.add(box(0.3, 0.19, 0.003, M.screenGlow, 0, 0.11, -0.007));
      g.add(lid);
      if (raised) {
        g.add(box(0.44, 0.02, 0.15, M.plastic, 0, h + 0.01, 0.4, 0.006));
        g.add(box(0.06, 0.025, 0.1, M.plastic, 0.32, h + 0.012, 0.42, 0.012));
      }
    }
    return g;
  },
  diningChair({ seatH = 0.44 } = {}) {
    const g = new THREE.Group();
    g.add(box(0.44, 0.04, 0.42, M.wood, 0, seatH - 0.02, 0, 0.01));
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) g.add(box(0.035, seatH - 0.04, 0.035, M.woodDark, 0.19 * sx, (seatH - 0.04) / 2, 0.18 * sz));
    for (const sx of [-1, 1]) g.add(box(0.035, 0.5, 0.035, M.woodDark, 0.19 * sx, seatH + 0.25, -0.2));
    g.add(box(0.4, 0.09, 0.025, M.wood, 0, seatH + 0.42, -0.205, 0.008));
    g.add(box(0.4, 0.06, 0.025, M.wood, 0, seatH + 0.22, -0.205, 0.008));
    return g;
  },
  sofa({ cushion = false } = {}) {
    const g = new THREE.Group();
    g.add(box(1.9, 0.22, 0.85, M.sofaDark, 0, 0.17, -0.2, 0.03));
    g.add(box(1.6, 0.16, 0.66, M.sofa, 0, 0.36, -0.08, 0.05));
    const back = new THREE.Group();
    back.position.set(0, 0.3, -0.5);
    back.rotation.x = -14 * DEG;
    back.add(box(1.6, 0.56, 0.22, M.sofa, 0, 0.3, 0, 0.07));
    g.add(back);
    g.add(box(0.16, 0.62, 0.85, M.sofaDark, -0.88, 0.31, -0.2, 0.05));
    if (cushion) {
      const c = box(0.42, 0.24, 0.12, M.cushion, 0, 0.58, -0.36, 0.05);
      c.rotation.x = -12 * DEG;
      g.add(c);
    }
    return g;
  },
  barStool({ seatH = 0.76, footrest = true, ringY = 0.36 } = {}) {
    const g = new THREE.Group();
    g.add(cyl(0.19, 0.05, M.fabric, 0, seatH - 0.025, 0.0, 28));
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
      const leg = cyl(0.014, seatH, M.metal, Math.sin(a) * 0.17, seatH / 2, Math.cos(a) * 0.17, 10);
      leg.rotation.set(Math.cos(a) * 0.12, 0, -Math.sin(a) * 0.12);
      g.add(leg);
    }
    if (footrest) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.205, 0.013, 8, 32), M.metal);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = ringY;
      ring.castShadow = true;
      g.add(ring);
    }
    return g;
  },
  carSeat({ recline = 22, wheelZ = 0.52 } = {}) {
    const g = new THREE.Group();
    g.add(box(1.2, 0.05, 1.8, M.car, 0, 0.025, 0.4));
    const seat = box(0.52, 0.12, 0.5, M.fabric, 0, 0.3, 0.0, 0.04);
    seat.rotation.x = -10 * DEG;
    g.add(seat);
    g.add(box(0.4, 0.24, 0.4, M.fabricDark, 0, 0.13, -0.02));
    const back = new THREE.Group();
    back.position.set(0, 0.35, -0.24);
    back.rotation.x = -recline * DEG;
    back.add(box(0.5, 0.62, 0.1, M.fabric, 0, 0.32, -0.04, 0.04));
    back.add(box(0.26, 0.17, 0.09, M.fabric, 0, 0.74, -0.03, 0.04));
    g.add(back);
    // dashboard + wheel
    g.add(box(1.2, 0.2, 0.3, M.car, 0, 0.82, wheelZ + 0.38, 0.04));
    const col = cyl(0.025, 0.32, M.plastic, 0, 0.84, wheelZ + 0.16);
    col.rotation.x = 64 * DEG;
    g.add(col);
    const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.18, 0.017, 10, 40), M.plastic);
    wheel.position.set(0, 0.92, wheelZ);
    wheel.rotation.x = -26 * DEG;
    wheel.castShadow = true;
    g.add(wheel);
    g.add(box(0.1, 0.02, 0.12, M.metal, 0.08, 0.12, wheelZ + 0.42));
    return g;
  },
  floorMat({ cushion = 0 } = {}) {
    const g = new THREE.Group();
    g.add(box(1.0, 0.012, 1.0, M.mat, 0, 0.006, 0.05));
    if (cushion) g.add(cyl(0.2, cushion, M.cushion, 0, 0.012 + cushion / 2, -0.06, 28));
    return g;
  },
  exerciseMat() {
    const g = new THREE.Group();
    g.add(box(0.7, 0.012, 1.9, M.mat, 0, 0.006, 0));
    return g;
  },
  bed({ pillowH = 0.12, pillows = 1 } = {}) {
    const g = new THREE.Group();
    g.add(box(1.06, 0.26, 2.16, M.woodDark, 0, 0.18, -0.05, 0.02));
    g.add(box(1.0, 0.25, 2.08, M.mattress, 0, 0.425, -0.05, 0.05));
    g.add(box(1.0, 0.012, 1.25, M.sheet, 0, 0.555, 0.37, 0.004));
    g.add(box(1.06, 0.95, 0.07, M.woodDark, 0, 0.62, -1.15, 0.02));
    for (let i = 0; i < pillows; i++) g.add(box(0.62, pillowH, 0.38, M.pillow, 0, 0.55 + pillowH / 2 + i * pillowH * 0.92, -0.86, Math.min(0.05, pillowH / 2.2)));
    return g;
  },
  doorway() {
    const g = new THREE.Group();
    for (const sx of [-1, 1]) g.add(box(0.1, 2.1, 0.14, M.wood, 0.5 * sx, 1.05, 0.12));
    g.add(box(1.1, 0.1, 0.14, M.wood, 0, 2.12, 0.12));
    return g;
  },
  wall() {
    const g = new THREE.Group();
    g.add(box(1.4, 2.2, 0.08, new THREE.MeshStandardMaterial({ color: '#d4dbd6', roughness: 1 }), 0, 1.1, -0.2));
    return g;
  },
};

// Dynamic props follow the body each frame.
const DYNAMIC = {
  phone(rig, { side = 'r' } = {}) {
    const m = box(0.075, 0.155, 0.01, M.screen, 0, 0, 0, 0.004);
    const glow = box(0.068, 0.14, 0.002, M.screenGlow, 0, 0, 0.006);
    m.add(glow);
    const holder = new THREE.Group();
    holder.add(m);
    const s = side === 'l' ? 1 : -1;
    m.position.set(-0.03 * s, -0.11, 0.035);
    m.rotation.set(0, (90 * s) * DEG, 0);
    rig.joints[`wrist_${side}`].add(holder);
    return { obj: holder, update() {}, dispose() { holder.removeFromParent(); } };
  },
  lapLaptop(rig, { raise = 0 } = {}) {
    const g = new THREE.Group();
    if (raise) { const pil = box(0.46, raise, 0.34, M.pillow, 0, -raise / 2 - 0.012, 0.02, Math.min(0.04, raise / 2.2)); g.add(pil); }
    g.add(box(0.33, 0.018, 0.23, M.metal, 0, 0, 0, 0.006));
    const lid = new THREE.Group();
    lid.position.set(0, 0.01, 0.115);
    lid.rotation.x = -20 * DEG;
    lid.add(box(0.33, 0.22, 0.012, M.metal, 0, 0.11, 0, 0.004));
    lid.add(box(0.3, 0.19, 0.003, M.screenGlow, 0, 0.11, -0.007));
    g.add(lid);
    const tmp = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
    return {
      obj: g,
      update() {
        // rest across both thighs, ~60% toward the knees
        a.copy(rig.worldPos('hip_l')).add(rig.worldPos('hip_r')).multiplyScalar(0.5);
        b.copy(rig.worldPos('knee_l')).add(rig.worldPos('knee_r')).multiplyScalar(0.5);
        tmp.copy(a).lerp(b, 0.62);
        const dir = b.clone().sub(a).normalize();
        g.position.copy(tmp).add(new THREE.Vector3(0, 0.075 + raise, 0));
        g.rotation.set(0, Math.atan2(dir.x, dir.z), 0);
        const pitch = Math.asin(THREE.MathUtils.clamp(-dir.y, -1, 1));
        g.rotateX(pitch);
        g.translateZ(-0.12);
      },
    };
  },
  kneePillow(rig) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), M.pillow);
    m.scale.set(0.09, 0.2, 0.06);
    m.castShadow = true;
    return {
      obj: m,
      update() {
        const a = rig.worldPos('knee_l', [0, -0.06, 0]), b = rig.worldPos('knee_r', [0, -0.06, 0]);
        const c = rig.worldPos('hip_l', [0, -0.25, 0]).add(rig.worldPos('hip_r', [0, -0.25, 0])).multiplyScalar(0.5);
        m.position.copy(a).add(b).multiplyScalar(0.5).lerp(c, 0.4);
        const along = a.clone().add(b).multiplyScalar(0.5).sub(rig.worldPos('hip_l').add(rig.worldPos('hip_r')).multiplyScalar(0.5)).normalize();
        m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), along);
        m.scale.set(0.11, 0.2, 0.045);
        // flatten across the gap between knees
        const gap = a.clone().sub(b).normalize();
        const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along);
        const localGap = gap.clone().applyQuaternion(q.clone().invert());
        m.rotateY(Math.atan2(localGap.x, localGap.z));
      },
    };
  },
  underKnee(rig) {
    const m = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.55, 20), M.pillow);
    m.castShadow = true;
    return {
      obj: m,
      update() {
        const a = rig.worldPos('knee_l').add(rig.worldPos('knee_r')).multiplyScalar(0.5);
        m.position.set(a.x, 0.55 + 0.07, a.z);
        m.rotation.set(0, 0, Math.PI / 2);
      },
    };
  },
  hugPillow(rig) {
    const m = new THREE.Mesh(new THREE.SphereGeometry(1, 20, 14), M.pillow);
    m.castShadow = true;
    return {
      obj: m,
      update() {
        const p = rig.worldPos('T1', [0, 0.05, 0.2]);
        m.position.copy(p);
        m.quaternion.copy(rig.joints.T1.getWorldQuaternion(new THREE.Quaternion()));
        m.scale.set(0.16, 0.2, 0.09);
      },
    };
  },
};

export class PropSet {
  constructor(scene, rig) { this.scene = scene; this.rig = rig; this.group = new THREE.Group(); scene.add(this.group); this.dynamic = []; this.key = ''; }
  set(list = []) {
    const key = JSON.stringify(list);
    if (key === this.key) return;
    this.key = key;
    this.clear();
    for (const item of list) {
      const [name, opts = {}] = Array.isArray(item) ? item : [item];
      if (BUILDERS[name]) {
        const g = BUILDERS[name](opts);
        if (opts.pos) g.position.set(...opts.pos);
        if (opts.rotY) g.rotation.y = opts.rotY * DEG;
        this.group.add(g);
      } else if (DYNAMIC[name]) {
        const d = DYNAMIC[name](this.rig, opts);
        if (!d.obj.parent) this.group.add(d.obj);
        this.dynamic.push(d);
      }
    }
    this.update();
  }
  update() { for (const d of this.dynamic) d.update(); }
  clear() {
    for (const d of this.dynamic) d.dispose ? d.dispose() : null;
    this.dynamic = [];
    while (this.group.children.length) this.group.remove(this.group.children[0]);
  }
}
