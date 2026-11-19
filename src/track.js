// "Track" tab: photos -> avatar -> check-ins over time.
import { h, s, $ } from './dom.js';
import * as PF from './photofit.js';
import * as DB from './store.js';

const DEFAULT_HEIGHT_M = 1.7;
const pad = (n) => String(n).padStart(2, '0');
const localISO = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const fmtDate = (iso, opts = { day: 'numeric', month: 'short', year: 'numeric' }) => new Date(`${iso}T12:00:00`).toLocaleDateString(undefined, opts);
const fmtNum = (v, dp = 0) => (v == null || !isFinite(v) ? '–' : (Math.round(v * 10 ** dp) / 10 ** dp).toFixed(dp));
const STATUS_WORD = { good: 'Typical', watch: 'Watch', high: 'High', na: '' };
const POSTURE_WORD = { standing: 'Standing', sitting: 'Sitting', lying: 'Lying down' };

let app = null;
function newDraft() { return { photos: [], fit: null, date: localISO(), note: '', status: '', busy: 0, posture: 'auto', backSupport: false }; }
const T = {
  people: [], personId: null, checkins: [],
  draft: newDraft(),
  viewingId: null,
  compareId: 'prev',
  metric: 'score',
  chartPosture: null,
  pip: 0,
};

const person = () => T.people.find((p) => p.id === T.personId) || null;
const heightM = () => (person() && person().heightCm ? person().heightCm / 100 : DEFAULT_HEIGHT_M);

// ---------------------------------------------------------------------------
// Images
// ---------------------------------------------------------------------------
const imgCache = new Map();
function photoImage(ph) {
  if (!imgCache.has(ph.id)) imgCache.set(ph.id, PF.blobToImage(ph.blob));
  return imgCache.get(ph.id);
}
const LM = PF.LM;
function drawOverlay(ctx, ph, k, { big = false, sel = -1, hover = -1 } = {}) {
  const lm = ph.lm;
  if (!lm) return;
  const P = (n) => lm[LM[n]];
  ctx.lineCap = 'round';
  const lw = big ? 3 : 2;
  for (const [a, b] of PF.SKELETON_LINES) {
    const A = P(a), B = P(b);
    const vis = Math.min(A.v ?? 1, B.v ?? 1);
    ctx.globalAlpha = vis < 0.5 ? 0.45 : 1;
    ctx.strokeStyle = 'rgba(16,24,24,0.55)'; ctx.lineWidth = lw + 2;
    ctx.beginPath(); ctx.moveTo(A.x * k, A.y * k); ctx.lineTo(B.x * k, B.y * k); ctx.stroke();
    ctx.strokeStyle = a.endsWith('L') || b.endsWith('L') ? '#7fe0d3' : a.endsWith('R') || b.endsWith('R') ? '#ffc58f' : '#ffffff';
    if ((a.endsWith('L') && b.endsWith('R')) || (a.endsWith('R') && b.endsWith('L'))) ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = lw;
    ctx.beginPath(); ctx.moveTo(A.x * k, A.y * k); ctx.lineTo(B.x * k, B.y * k); ctx.stroke();
  }
  ctx.globalAlpha = 1;
  // back outline from the body mask (side views)
  if (PF.isSide(ph.view) && ph.mask) {
    const pts = PF.backOutline(ph, 0.1, 1.05, big ? 36 : 18);
    ctx.fillStyle = '#ffd34d';
    for (const p of pts) { ctx.beginPath(); ctx.arc(p.x * k, p.y * k, big ? 3 : 1.8, 0, Math.PI * 2); ctx.fill(); }
    const c7 = PF.backPoint(ph, 1.0);
    if (c7 && big) { ctx.strokeStyle = '#ffd34d'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(c7.x * k, c7.y * k, 7, 0, Math.PI * 2); ctx.stroke(); }
  }
  const r = big ? 6 : 2.6;
  PF.EDIT_POINTS.forEach(([n], i) => {
    const p = P(n);
    ctx.beginPath();
    ctx.arc(p.x * k, p.y * k, i === sel || i === hover ? r + 3 : r, 0, Math.PI * 2);
    ctx.fillStyle = n.endsWith('L') ? '#1f9c8f' : n.endsWith('R') ? '#e2672b' : '#ffffff';
    ctx.fill();
    ctx.lineWidth = big ? 2 : 1; ctx.strokeStyle = i === sel ? '#ffffff' : 'rgba(16,24,24,0.8)'; ctx.stroke();
  });
}
async function drawThumb(canvas, ph, maxW, maxH) {
  const img = await photoImage(ph);
  const k = Math.min(maxW / ph.w, maxH / ph.h);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(ph.w * k * dpr); canvas.height = Math.round(ph.h * k * dpr);
  canvas.style.width = `${Math.round(ph.w * k)}px`; canvas.style.height = `${Math.round(ph.h * k)}px`;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.drawImage(img, 0, 0, ph.w * k, ph.h * k);
  drawOverlay(ctx, ph, k);
}

// ---------------------------------------------------------------------------
// People and check-ins
// ---------------------------------------------------------------------------
async function loadPeople() {
  T.people = await DB.listPeople();
  if (!T.people.length) {
    const me = { id: DB.uid(), name: 'Me', heightCm: null, createdAt: Date.now() };
    await DB.savePerson(me);
    T.people = [me];
  }
  let last = null;
  try { last = localStorage.getItem('strainmap.person'); } catch (e) { /* storage blocked */ }
  T.personId = T.people.some((p) => p.id === last) ? last : T.people[0].id;
  await loadCheckins();
}
async function loadCheckins() {
  T.checkins = await DB.listCheckins(T.personId);
  try { localStorage.setItem('strainmap.person', T.personId); } catch (e) { /* storage blocked */ }
}
async function addPerson() {
  const name = (window.prompt('Name for the new person:') || '').trim();
  if (!name) return render();
  const p = { id: DB.uid(), name: name.slice(0, 60), heightCm: null, createdAt: Date.now() };
  await DB.savePerson(p);
  T.people.push(p);
  await switchPerson(p.id);
}
async function switchPerson(id) {
  T.personId = id;
  T.viewingId = null;
  await loadCheckins();
  if (T.draft.fit) showDraft(); else if (app.scanActive()) app.clearScan();
  render();
}
async function removePerson() {
  const p = person();
  if (!p || !window.confirm(`Remove ${p.name} and all ${T.checkins.length} of their check-ins from this device?`)) return;
  await DB.deletePerson(p.id);
  T.people = T.people.filter((x) => x.id !== p.id);
  if (!T.people.length) { await loadPeople(); } else { T.personId = T.people[0].id; await loadCheckins(); }
  T.viewingId = null;
  if (app.scanActive()) app.clearScan();
  render();
}

// ---------------------------------------------------------------------------
// Draft: adding photos, detection, fitting
// ---------------------------------------------------------------------------
function setStatus(msg) { T.draft.status = msg; renderStatus(); }

async function addBlobs(blobs) {
  const list = [...blobs].filter((b) => !b.type || b.type.startsWith('image/'));
  if (!list.length) return;
  T.viewingId = null;
  T.draft.busy++;
  setStatus('Loading the pose model (about 10 MB, first time only)…');
  let detectorErr = null;
  const loading = PF.loadDetector().catch((e) => { detectorErr = e; });
  const items = [];
  for (const b of list) {
    try {
      const img = await PF.prepareImage(b);
      const ph = { id: DB.uid(), blob: img.blob, w: img.w, h: img.h, view: 'left', lm: null, lmDetected: null, mask: null, status: 'detecting', edited: false, _canvas: img.canvas };
      T.draft.photos.push(ph);
      items.push(ph);
    } catch (e) {
      setStatus(e.message);
    }
  }
  render();
  await loading;
  if (detectorErr) {
    for (const ph of items) { ph.status = 'error'; ph.error = 'Pose model could not load. Check your connection and try again.'; }
    T.draft.busy--;
    setStatus('');
    render();
    return;
  }
  setStatus('Finding the body in your photos…');
  for (const ph of items) {
    try {
      const r = await PF.detectPose(ph._canvas);
      if (!r) { ph.status = 'error'; ph.error = 'No person found. Keep the whole body in frame against a plain background.'; continue; }
      ph.lmDetected = r.lm;
      ph.mask = r.mask;
      ph.view = PF.guessView(r.lm);
      ph.lm = PF.orientLandmarks(r.lm, ph.view);
      ph.status = 'ok';
    } catch (e) {
      ph.status = 'error'; ph.error = `Detection failed: ${e.message || e}`;
    } finally {
      delete ph._canvas;
    }
  }
  T.draft.busy--;
  setStatus('');
  rebuild();
}

function usablePhotos() {
  const ok = T.draft.photos.filter((p) => p.status === 'ok');
  const postures = ok.map((p) => PF.photoPosture(p));
  const notLying = ok.filter((_, i) => postures[i] !== 'lying');
  const sit = notLying.filter((p) => PF.photoPosture(p) === 'sitting').length;
  const major = sit * 2 > notLying.length ? 'sitting' : 'standing';
  // when the person has said which posture it is, trust them over the per-photo guess
  const use = T.draft.posture !== 'auto' ? notLying : notLying.filter((p) => PF.photoPosture(p) === major);
  const warn = [];
  if (postures.includes('lying')) warn.push('Lying-down photos are skipped: the avatar works for standing and sitting.');
  if (use.length < notLying.length) warn.push(`Mixed postures: using the ${use.length} ${major} photo${use.length > 1 ? 's' : ''}. Take one check-in per posture.`);
  if (use.length && !use.some((p) => PF.isSide(p.view))) warn.push('Add a side view to measure head and back posture.');
  return { use, warn };
}

function rebuild() {
  const { use, warn } = usablePhotos();
  T.draft.warn = warn;
  if (!use.length) {
    T.draft.fit = null;
    if (app.scanActive()) app.clearScan();
    render();
    return;
  }
  const fit = PF.fitPhotos(use, { posture: T.draft.posture });
  const metrics = PF.combineMeasurements(use.map((p, i) => PF.measurePhoto(p, fit.cams[i], heightM(), fit.posture)));
  const matches = PF.matchPresets(fit.pose, fit.posture, app.PRESETS).slice(0, 3);
  T.draft.fit = {
    pose: fit.pose, posture: fit.posture, quality: fit.quality, metrics, matches,
    cams: fit.cams.map((c, i) => ({ ...c, photoId: use[i].id })),
  };
  T.pip = 0;
  showDraft();
  render();
}

const scanCtx = (posture, backSupport) => (posture === 'sitting' && backSupport ? { backSupport: true } : {});

// The check-in to compare against: same posture only (standing vs sitting don't compare)
function compareFor(date, excludeId, posture) {
  if (T.compareId === 'none') return null;
  const others = T.checkins.filter((c) => c.id !== excludeId && (!posture || c.posture === posture));
  if (!others.length) return null;
  if (T.compareId === 'first') return others[0];
  if (T.compareId !== 'prev') return others.find((c) => c.id === T.compareId) || null;
  // "previous": the latest one on or before this date, else the earliest after it
  const before = others.filter((c) => c.date <= date);
  return before.length ? before[before.length - 1] : others[0];
}

function showDraft() {
  const f = T.draft.fit;
  if (!f) return;
  const photos = T.draft.photos.filter((p) => f.cams.some((c) => c.photoId === p.id));
  app.showScan({
    kind: 'draft', title: 'New check-in', sub: `${person()?.name || ''} · ${fmtDate(T.draft.date)}`,
    pose: f.pose, posture: f.posture, quality: f.quality, metrics: f.metrics, matches: f.matches,
    photos, cams: f.cams, compare: compareFor(T.draft.date, null, f.posture), date: T.draft.date,
    ctx: scanCtx(f.posture, T.draft.backSupport),
  });
}

function showCheckin(c) {
  T.viewingId = c.id;
  T.pip = 0;
  app.showScan({
    kind: 'saved', id: c.id, title: `Check-in · ${fmtDate(c.date)}`, sub: person()?.name || '',
    pose: c.pose, posture: c.posture, quality: c.quality, metrics: c.metrics, matches: c.matches,
    photos: c.photos, cams: c.cams, compare: compareFor(c.date, c.id, c.posture), date: c.date, note: c.note,
    ctx: c.ctx || {},
  });
  render();
}

async function saveDraft() {
  const f = T.draft.fit;
  if (!f) return;
  const ctx = scanCtx(f.posture, T.draft.backSupport);
  const res = app.evaluatePose(f.pose, ctx);
  const photos = T.draft.photos.filter((p) => f.cams.some((c) => c.photoId === p.id))
    .map(({ id, blob, w, h: ph, view, lm, lmDetected, mask, edited }) => ({ id, blob, w, h: ph, view, lm, lmDetected, mask, edited }));
  const rec = {
    id: DB.uid(), personId: T.personId, date: T.draft.date || localISO(), note: T.draft.note.trim().slice(0, 500), createdAt: Date.now(),
    posture: f.posture, pose: f.pose, cams: f.cams, quality: f.quality, metrics: f.metrics, matches: f.matches,
    score: res.score, headKg: res.headKg, discPct: res.discPct, heightCm: person()?.heightCm || null, ctx,
  };
  rec.photos = photos;
  try {
    await DB.saveCheckin(rec);
  } catch (e) {
    setStatus(`Could not save: ${e.message || e}`);
    return;
  }
  T.draft = newDraft();
  await loadCheckins();
  showCheckin(T.checkins.find((c) => c.id === rec.id));
}

function discardDraft() {
  T.draft = newDraft();
  if (app.scanActive()) app.clearScan();
  render();
}

async function deleteCheckin(c) {
  if (!window.confirm(`Delete the check-in from ${fmtDate(c.date)}? This removes its photos from this device.`)) return;
  await DB.deleteCheckin(c.id);
  if (T.viewingId === c.id) { T.viewingId = null; if (app.scanActive()) app.clearScan(); }
  await loadCheckins();
  render();
}

// ---------------------------------------------------------------------------
// Dialogs: camera with self-timer, point editor
// ---------------------------------------------------------------------------
function beep(ac, f = 880, d = 0.12) {
  try {
    const o = ac.createOscillator(), g = ac.createGain();
    o.frequency.value = f; g.gain.value = 0.08;
    o.connect(g).connect(ac.destination);
    o.start(); o.stop(ac.currentTime + d);
  } catch (e) { /* audio blocked */ }
}

async function openCamera() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    window.alert('This browser cannot open the camera here. Use "Add photos" instead.');
    return;
  }
  let facing = 'environment', stream = null, timer = 10, counting = false, taken = 0;
  const video = h('video', { playsinline: true, muted: true, autoplay: true });
  const count = h('div', { class: 'camcount', 'aria-live': 'assertive' });
  const msg = h('p', { class: 'fine', role: 'status' }, 'Stand side-on, 2–3 m away, whole body in frame.');
  const timerSel = h('select', { 'aria-label': 'Self-timer', onchange: (e) => { timer = +e.target.value; } },
    [0, 5, 10, 15].map((t) => h('option', { value: t, selected: t === timer }, t ? `${t} s timer` : 'No timer')));
  const shot = h('button', { type: 'button', class: 'primary', onclick: () => capture() }, 'Take photo');
  const dlg = h('dialog', { class: 'camdlg', 'aria-label': 'Camera' },
    h('div', { class: 'dlghead' }, h('h3', {}, 'Take a posture photo'),
      h('button', { type: 'button', class: 'textbtn', onclick: () => close() }, 'Done')),
    h('div', { class: 'camwrap' }, video, count),
    h('div', { class: 'dlgfoot' },
      h('button', { type: 'button', class: 'secondary', onclick: () => { facing = facing === 'user' ? 'environment' : 'user'; start(); } }, 'Switch camera'),
      timerSel, shot),
    msg);
  document.body.append(dlg);
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dlg.showModal();
  let ac = null;
  async function start() {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false });
      video.srcObject = stream;
      await video.play().catch(() => {});
    } catch (e) {
      msg.textContent = `Camera unavailable: ${e.message || e.name}. You can still add photos from your library.`;
    }
  }
  async function capture() {
    if (counting || !video.videoWidth) return;
    counting = true; shot.disabled = true;
    try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { ac = null; }
    for (let t = timer; t > 0; t--) {
      count.textContent = String(t);
      if (ac) beep(ac, 660);
      await new Promise((r) => setTimeout(r, 1000));
      if (!dlg.open) return;
    }
    count.textContent = '';
    if (ac) beep(ac, 1320, 0.25);
    const c = document.createElement('canvas');
    c.width = video.videoWidth; c.height = video.videoHeight;
    c.getContext('2d').drawImage(video, 0, 0);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
    dlg.classList.add('flash');
    setTimeout(() => dlg.classList.remove('flash'), 180);
    taken++;
    msg.textContent = `${taken} photo${taken > 1 ? 's' : ''} taken. Turn to face the camera for a front view, or press Done.`;
    counting = false; shot.disabled = false;
    addBlobs([blob]);
  }
  function close() {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    dlg.close();
    dlg.remove();
  }
  start();
}

async function openAdjust(ph) {
  const img = await photoImage(ph);
  const canvas = h('canvas', { class: 'adjcanvas', tabindex: '0', 'aria-label': 'Photo with draggable body points. Select a point, then use arrow keys to nudge it.' });
  const label = h('span', { class: 'adjlabel', 'aria-live': 'polite' }, 'Drag a point to correct it.');
  const viewSel = h('select', { 'aria-label': 'Camera angle', onchange: (e) => { ph.view = e.target.value; ph.lm = PF.orientLandmarks(ph.lm, ph.view); draw(); } },
    Object.entries(PF.VIEWS).map(([v, d]) => h('option', { value: v, selected: v === ph.view }, d.label)));
  const dlg = h('dialog', { class: 'adjdlg', 'aria-label': 'Adjust body points' },
    h('div', { class: 'dlghead' }, h('h3', {}, 'Check the body points'),
      h('label', { class: 'inl' }, 'Seen from ', viewSel)),
    h('div', { class: 'adjwrap' }, canvas),
    h('div', { class: 'dlgfoot' }, label,
      h('span', { class: 'grow' }),
      h('button', { type: 'button', class: 'secondary', onclick: () => { ph.lm = PF.orientLandmarks(ph.lmDetected, ph.view); ph.edited = false; draw(); } }, 'Reset'),
      h('button', { type: 'button', class: 'primary', onclick: () => close() }, 'Done')),
    h('p', { class: 'fine legendline' }, h('i', { class: 'dot l' }), 'Left side ', h('i', { class: 'dot r' }), 'Right side ', h('i', { class: 'dot b' }), 'Back outline (side views); the ring marks the estimated base of the neck'));
  document.body.append(dlg);
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dlg.showModal();
  const maxW = Math.min(980, window.innerWidth - 48), maxH = window.innerHeight - 200;
  const k = Math.min(maxW / ph.w, maxH / ph.h);
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(ph.w * k * dpr); canvas.height = Math.round(ph.h * k * dpr);
  canvas.style.width = `${Math.round(ph.w * k)}px`; canvas.style.height = `${Math.round(ph.h * k)}px`;
  const ctx = canvas.getContext('2d');
  let sel = -1, hover = -1, drag = false;
  function draw() {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.drawImage(img, 0, 0, ph.w * k, ph.h * k);
    drawOverlay(ctx, ph, k, { big: true, sel, hover });
    const i = sel >= 0 ? sel : hover;
    label.textContent = i >= 0 ? PF.EDIT_POINTS[i][1] : 'Drag a point to correct it.';
  }
  const at = (e) => { const r = canvas.getBoundingClientRect(); return { x: (e.clientX - r.left) / k, y: (e.clientY - r.top) / k }; };
  const nearest = (p) => {
    let best = -1, bd = 18 / k;
    PF.EDIT_POINTS.forEach(([n], i) => { const q = ph.lm[LM[n]]; const d = Math.hypot(q.x - p.x, q.y - p.y); if (d < bd) { bd = d; best = i; } });
    return best;
  };
  const move = (i, x, y) => {
    const q = ph.lm[LM[PF.EDIT_POINTS[i][0]]];
    q.x = Math.max(0, Math.min(ph.w, x)); q.y = Math.max(0, Math.min(ph.h, y)); q.v = 1;
    ph.edited = true;
  };
  canvas.addEventListener('pointerdown', (e) => {
    const i = nearest(at(e));
    sel = i;
    if (i >= 0) { drag = true; canvas.setPointerCapture(e.pointerId); }
    draw();
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = at(e);
    if (drag && sel >= 0) { move(sel, p.x, p.y); draw(); return; }
    const i = nearest(p);
    if (i !== hover) { hover = i; canvas.style.cursor = i >= 0 ? 'grab' : ''; draw(); }
  });
  const up = () => { drag = false; };
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('keydown', (e) => {
    const step = (e.shiftKey ? 10 : 1) / k;
    const dirs = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (e.key === 'Tab' && !e.shiftKey && sel < PF.EDIT_POINTS.length - 1) { sel++; draw(); e.preventDefault(); return; }
    if (e.key === 'Tab' && e.shiftKey && sel > 0) { sel--; draw(); e.preventDefault(); return; }
    if (!dirs[e.key]) return;
    if (sel < 0) sel = 0;
    const q = ph.lm[LM[PF.EDIT_POINTS[sel][0]]];
    move(sel, q.x + dirs[e.key][0] * step, q.y + dirs[e.key][1] * step);
    draw();
    e.preventDefault();
  });
  draw();
  function close() {
    dlg.close();
    dlg.remove();
    rebuild();
  }
}

// ---------------------------------------------------------------------------
// Trend chart (one series, inline SVG, hover tooltip)
// ---------------------------------------------------------------------------
function metricValue(c, key) {
  if (key === 'score') return c.score;
  const v = c.metrics ? c.metrics[key] : null;
  return v == null ? null : v;
}
function metricLabel(key) { return key === 'score' ? 'Posture score' : PF.METRICS[key].label; }
function metricUnit(key) { return key === 'score' ? '/100' : PF.METRICS[key].unit; }
function metricRef(key) {
  if (key === 'score') return { v: 78, label: 'low strain from 78' };
  const M = PF.METRICS[key];
  return { v: M.good, label: `typical ${M.better === 'higher' ? '≥' : '≤'} ${M.good}${M.unit}` };
}

function trendChart() {
  // one posture at a time: standing and sitting numbers aren't comparable
  const postures = [...new Set(T.checkins.map((c) => c.posture))];
  const viewing = T.checkins.find((c) => c.id === T.viewingId);
  if (viewing) T.chartPosture = viewing.posture;
  if (!postures.includes(T.chartPosture)) T.chartPosture = T.checkins[T.checkins.length - 1].posture;
  const rows = T.checkins.filter((c) => c.posture === T.chartPosture);
  const keys = ['score', ...PF.METRIC_ORDER.filter((k) => rows.some((c) => metricValue(c, k) != null))];
  if (!keys.includes(T.metric)) T.metric = 'score';
  const pts = rows.map((c) => ({ c, v: metricValue(c, T.metric) })).filter((p) => p.v != null);
  const sel = h('select', { 'aria-label': 'Measure to chart', onchange: (e) => { T.metric = e.target.value; render(); } },
    keys.map((k) => h('option', { value: k, selected: k === T.metric }, metricLabel(k))));
  const seg = postures.length > 1 ? h('div', { class: 'seg mini', role: 'group', 'aria-label': 'Posture to chart' },
    ['standing', 'sitting'].filter((p) => postures.includes(p)).map((p) => h('button', {
      type: 'button', 'aria-pressed': p === T.chartPosture ? 'true' : 'false', onclick: () => { T.chartPosture = p; T.viewingId = null; render(); },
    }, POSTURE_WORD[p]))) : null;
  const head = h('div', { class: 'charthead' }, seg || h('h4', {}, metricLabel(T.metric)), sel);
  if (pts.length < 2) {
    return h('div', { class: 'chart' }, head, h('p', { class: 'fine' }, pts.length ? 'Save another check-in to start a trend line.' : 'No check-ins with this measure yet.'));
  }
  const W = 300, H = 150, L = 34, R = 10, Tp = 10, B = 24;
  const t = pts.map((p) => new Date(`${p.c.date}T12:00:00`).getTime());
  const t0 = Math.min(...t), t1 = Math.max(...t);
  const ref = metricRef(T.metric);
  let lo = Math.min(...pts.map((p) => p.v), ref.v), hi = Math.max(...pts.map((p) => p.v), ref.v);
  if (T.metric === 'score') { lo = Math.min(lo, 40); hi = 100; }
  const span = hi - lo || 1;
  lo -= span * 0.12; hi += span * 0.12;
  if (T.metric !== 'trunkLean' && lo < 0 && Math.min(...pts.map((p) => p.v)) >= 0) lo = 0;
  const X = (ti) => (t1 === t0 ? (L + W - R) / 2 : L + ((ti - t0) / (t1 - t0)) * (W - L - R));
  const Y = (v) => Tp + (1 - (v - lo) / (hi - lo)) * (H - Tp - B);
  const dp = T.metric === 'score' ? 0 : PF.METRICS[T.metric].dp;
  // round tick values: 1, 2, 2.5 or 5 x 10^n apart
  const raw = (hi - lo) / 3, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((v) => v >= raw) || raw;
  const ticks = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) ticks.push(+v.toFixed(6));
  const svgEl = s('svg', { viewBox: `0 0 ${W} ${H}`, width: '100%', role: 'img', 'aria-label': `${metricLabel(T.metric)} over time` },
    ticks.map((v) => s('g', {},
      s('line', { x1: L, x2: W - R, y1: Y(v), y2: Y(v), class: 'grid' }),
      s('text', { x: L - 6, y: Y(v) + 4, class: 'tick', 'text-anchor': 'end' }, String(Math.round(v * 100) / 100)))),
    s('line', { x1: L, x2: W - R, y1: Y(ref.v), y2: Y(ref.v), class: 'ref' }),
    s('text', { x: L + 4, y: Y(ref.v) - 4, class: 'reflabel', 'text-anchor': 'start' }, ref.label),
    s('text', { x: L, y: H - 6, class: 'tick', 'text-anchor': 'start' }, fmtDate(pts[0].c.date, { day: 'numeric', month: 'short' })),
    s('text', { x: W - R, y: H - 6, class: 'tick', 'text-anchor': 'end' }, fmtDate(pts[pts.length - 1].c.date, { day: 'numeric', month: 'short' })),
    s('path', { class: 'series', d: pts.map((p, i) => `${i ? 'L' : 'M'}${X(t[i]).toFixed(1)},${Y(p.v).toFixed(1)}`).join('') }),
    pts.map((p, i) => s('circle', { class: `pt${p.c.id === T.viewingId ? ' on' : ''}`, cx: X(t[i]), cy: Y(p.v), r: 4.5 })));
  const tip = h('div', { class: 'charttip', hidden: true });
  const wrap = h('div', { class: 'chartplot' }, svgEl, tip);
  const nearestPt = (e) => {
    const r = svgEl.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * W;
    let bi = 0;
    t.forEach((ti, i) => { if (Math.abs(X(ti) - x) < Math.abs(X(t[bi]) - x)) bi = i; });
    return { i: bi, r };
  };
  wrap.addEventListener('pointermove', (e) => {
    const { i, r } = nearestPt(e);
    const p = pts[i];
    const st = T.metric === 'score' ? '' : ` · ${STATUS_WORD[PF.metricStatus(T.metric, p.v)]}`;
    tip.replaceChildren(h('strong', {}, `${fmtNum(p.v, dp)}${metricUnit(T.metric)}`), h('span', {}, `${fmtDate(p.c.date)}${st}`));
    tip.hidden = false;
    const px = (X(t[i]) / W) * r.width, py = (Y(p.v) / H) * r.height;
    tip.style.transform = `translate(${Math.min(r.width - 120, Math.max(0, px - 60))}px, ${Math.max(0, py - 52)}px)`;
    svgEl.querySelectorAll('circle').forEach((c, j) => c.classList.toggle('hover', j === i));
  });
  wrap.addEventListener('pointerleave', () => { tip.hidden = true; svgEl.querySelectorAll('circle').forEach((c) => c.classList.remove('hover')); });
  wrap.addEventListener('click', (e) => showCheckin(pts[nearestPt(e).i].c));
  return h('div', { class: 'chart' }, head, wrap);
}

// ---------------------------------------------------------------------------
// Panel rendering
// ---------------------------------------------------------------------------
let fileInput = null, importInput = null;
function renderStatus() {
  const el = $('#trackStatus');
  if (el) el.textContent = T.draft.status || '';
}

function photoCard(ph) {
  const thumb = h('canvas', { 'aria-hidden': 'true' });
  if (ph.status === 'ok' || ph.status === 'detecting') drawThumb(thumb, ph, 76, 104).catch(() => {});
  const used = T.draft.fit && T.draft.fit.cams.some((c) => c.photoId === ph.id);
  const meta = ph.status === 'detecting' ? h('span', { class: 'pstat' }, 'Finding body points…')
    : ph.status === 'error' ? h('span', { class: 'pstat err' }, ph.error)
      : h('span', { class: 'pstat' }, `${POSTURE_WORD[PF.photoPosture(ph)]}${ph.edited ? ' · points adjusted' : ''}${used ? '' : ' · not used'}`);
  return h('li', { class: 'pcard' },
    h('button', { type: 'button', class: 'pthumb', disabled: ph.status !== 'ok', onclick: () => openAdjust(ph), 'aria-label': 'Check and adjust body points' }, thumb),
    h('div', { class: 'pmeta' },
      ph.status === 'ok' ? h('select', {
        'aria-label': 'Camera angle', onchange: (e) => { ph.view = e.target.value; ph.lm = PF.orientLandmarks(ph.lm, ph.view); rebuild(); },
      }, Object.entries(PF.VIEWS).map(([v, d]) => h('option', { value: v, selected: v === ph.view }, d.label))) : null,
      meta,
      h('div', { class: 'pact' },
        ph.status === 'ok' ? h('button', { type: 'button', class: 'textbtn', onclick: () => openAdjust(ph) }, 'Adjust points') : null,
        h('button', { type: 'button', class: 'textbtn', onclick: () => { T.draft.photos = T.draft.photos.filter((x) => x !== ph); imgCache.delete(ph.id); rebuild(); } }, 'Remove'))));
}

function render() {
  const root = $('#trackPanel');
  if (!root || !app) return;
  const p = person();
  // person bar
  const personSel = h('select', {
    id: 'personSel', onchange: (e) => (e.target.value === '__new' ? addPerson() : switchPerson(e.target.value)),
  }, T.people.map((x) => h('option', { value: x.id, selected: x.id === T.personId }, x.name)), h('option', { value: '__new' }, 'Add a person…'));
  const heightIn = h('input', {
    id: 'heightIn', type: 'number', min: 100, max: 230, step: 1, inputmode: 'numeric', placeholder: '170', value: p && p.heightCm ? p.heightCm : '',
    onchange: async (e) => {
      const v = Math.round(+e.target.value);
      p.heightCm = v >= 100 && v <= 230 ? v : null;
      await DB.savePerson(p);
      if (T.draft.fit) rebuild();
    },
  });
  const personBar = h('div', { class: 'personbar' },
    h('div', { class: 'fld' }, h('label', { for: 'personSel' }, 'Person'), personSel),
    h('div', { class: 'fld small' }, h('label', { for: 'heightIn' }, 'Height (cm)'), heightIn));

  // new check-in
  const d = T.draft;
  const photos = d.photos.length ? h('ul', { class: 'pcards' }, d.photos.map(photoCard)) : null;
  let fitBox = null;
  if (d.fit) {
    fitBox = h('div', { class: 'fitbox' },
      h('p', { class: 'fitline' }, `Avatar built from ${d.fit.cams.length} photo${d.fit.cams.length > 1 ? 's' : ''} · ${POSTURE_WORD[d.fit.posture].toLowerCase()} · fit `,
        h('b', { class: `q ${d.fit.quality}` }, d.fit.quality)),
      d.fit.quality === 'poor' ? h('p', { class: 'caution' }, 'The avatar could not match the photos well. Check the body points, or retake the photo side-on with the whole body visible.') : null,
      h('div', { class: 'saverow' },
        h('div', { class: 'fld posture' }, h('label', { for: 'ciPosture' }, 'Posture'),
          h('select', { id: 'ciPosture', onchange: (e) => { d.posture = e.target.value; rebuild(); } },
            h('option', { value: 'auto', selected: d.posture === 'auto' }, `Auto: ${POSTURE_WORD[d.fit.posture].toLowerCase()}`),
            h('option', { value: 'standing', selected: d.posture === 'standing' }, 'Standing'),
            h('option', { value: 'sitting', selected: d.posture === 'sitting' }, 'Sitting'))),
        d.fit.posture === 'sitting' ? h('label', { class: 'check' },
          h('input', { type: 'checkbox', checked: d.backSupport, onchange: (e) => { d.backSupport = e.target.checked; showDraft(); } }),
          'Leaning on a backrest') : null),
      h('div', { class: 'saverow' },
        h('div', { class: 'fld small' }, h('label', { for: 'ciDate' }, 'Date'), h('input', { id: 'ciDate', type: 'date', value: d.date, max: localISO(), onchange: (e) => { d.date = e.target.value || localISO(); showDraft(); } })),
        h('div', { class: 'fld' }, h('label', { for: 'ciNote' }, 'Note (optional)'), h('input', { id: 'ciNote', type: 'text', maxlength: 500, value: d.note, placeholder: 'e.g. end of a long desk day', oninput: (e) => { d.note = e.target.value; } }))),
      h('div', { class: 'btnrow' },
        h('button', { type: 'button', class: 'primary', onclick: saveDraft }, 'Save check-in'),
        h('button', { type: 'button', class: 'textbtn', onclick: discardDraft }, 'Discard')));
  }
  const warn = d.warn && d.warn.length && d.photos.length ? h('ul', { class: 'warn' }, d.warn.map((w) => h('li', {}, w))) : null;
  const newCard = h('section', { class: 'tcard' },
    h('h3', {}, 'New check-in'),
    h('p', { class: 'lead' }, 'Photos stay on this device. A side view gives the most; add a front or back view for left–right balance.'),
    h('div', { class: 'btnrow' },
      h('button', { type: 'button', class: 'primary', onclick: () => fileInput.click() }, 'Add photos'),
      h('button', { type: 'button', class: 'secondary', onclick: openCamera }, 'Use camera')),
    h('details', { class: 'howto' }, h('summary', {}, 'How to take a good posture photo'),
      h('ul', { class: 'plain' },
        h('li', {}, 'Whole body in frame, feet included, 2–3 m from the camera.'),
        h('li', {}, 'Camera level at about hip height (a shelf or tripod works); a tilted phone tilts the result.'),
        h('li', {}, 'Stand or sit as you normally do. Don\'t "fix" your posture for the photo.'),
        h('li', {}, 'Fitted clothes and hair tied up let the back outline show.'),
        h('li', {}, 'Same place, time of day and clothes each check-in makes the trend meaningful.'))),
    photos,
    h('p', { class: 'fine', id: 'trackStatus', role: 'status' }, d.status || ''),
    warn,
    fitBox);

  // history
  const list = h('ol', { class: 'history' });
  if (!T.checkins.length) list.append(h('li', { class: 'empty' }, 'No check-ins yet. Save one to start tracking.'));
  for (const c of [...T.checkins].reverse()) {
    const on = c.id === T.viewingId;
    const hf = c.metrics && c.metrics.headFwd;
    const ub = c.metrics && c.metrics.cva;
    list.append(h('li', { class: on ? 'on' : '' },
      h('button', { type: 'button', class: 'hrow', 'aria-current': on ? 'true' : null, onclick: () => showCheckin(c) },
        h('span', { class: 'hdate' }, fmtDate(c.date), h('small', {}, `${POSTURE_WORD[c.posture]}${c.note ? ` · ${c.note}` : ''}`)),
        h('span', { class: 'hval' }, h('b', {}, String(c.score)), h('small', {}, 'score')),
        h('span', { class: 'hval' }, h('b', {}, hf != null ? fmtNum(hf, 1) : ub != null ? `${fmtNum(ub)}°` : '–'), h('small', {}, hf != null ? 'cm head fwd' : ub != null ? 'CVA' : ''))),
      h('button', { type: 'button', class: 'textbtn del', onclick: () => deleteCheckin(c), 'aria-label': `Delete check-in from ${fmtDate(c.date)}` }, 'Delete')));
  }
  const compareSel = T.checkins.length > 1 ? h('div', { class: 'fld inline' }, h('label', { for: 'cmpSel' }, 'Compare with'),
    h('select', { id: 'cmpSel', onchange: (e) => { T.compareId = e.target.value; const c = T.checkins.find((x) => x.id === T.viewingId); if (c) showCheckin(c); else if (T.draft.fit) showDraft(); render(); } },
      h('option', { value: 'prev', selected: T.compareId === 'prev' }, 'Previous check-in'),
      h('option', { value: 'first', selected: T.compareId === 'first' }, 'First check-in'),
      h('option', { value: 'none', selected: T.compareId === 'none' }, 'Nothing'),
      T.checkins.map((c) => h('option', { value: c.id, selected: T.compareId === c.id }, fmtDate(c.date))))) : null;
  const history = h('section', { class: 'tcard' },
    h('h3', {}, `History${T.checkins.length ? ` (${T.checkins.length})` : ''}`),
    T.checkins.length ? trendChart() : null,
    compareSel,
    list,
    h('div', { class: 'btnrow backup' },
      h('button', { type: 'button', class: 'textbtn', onclick: doExport }, 'Export backup'),
      h('button', { type: 'button', class: 'textbtn', onclick: () => importInput.click() }, 'Import backup'),
      T.people.length > 1 || T.checkins.length ? h('button', { type: 'button', class: 'textbtn danger', onclick: removePerson }, 'Remove person') : null),
    DB.persistent ? h('p', { class: 'fine' }, 'Saved in this browser only. Export a backup to move it to another device.')
      : h('p', { class: 'caution' }, 'This browser is blocking storage, so check-ins will be lost when you close the page. Export a backup to keep them.'));

  root.replaceChildren(personBar, newCard, history);
}

async function doExport() {
  try {
    const blob = await DB.exportAll();
    const a = h('a', { href: URL.createObjectURL(blob), download: `strainmap-posture-${localISO()}.json` });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  } catch (e) { window.alert(`Export failed: ${e.message || e}`); }
}
async function doImport(file) {
  try {
    const r = await DB.importAll(file);
    await loadPeople();
    render();
    window.alert(`Imported ${r.checkins} check-in${r.checkins === 1 ? '' : 's'} for ${r.people} ${r.people === 1 ? 'person' : 'people'}.`);
  } catch (e) { window.alert(`Import failed: ${e.message || e}`); }
}

// ---------------------------------------------------------------------------
// Report section (shown in the right panel while a scan is on stage)
// ---------------------------------------------------------------------------
function fmtMetric(key, v, m) {
  const M = PF.METRICS[key];
  let txt = `${fmtNum(key === 'trunkLean' || key === 'hipsFwd' ? Math.abs(v) : v, M.dp)}${M.unit === '°' ? '°' : ` ${M.unit}`}`;
  if (M.signed && Math.abs(v) >= 0.5) txt += ` ${v < 0 ? M.signed[0] : M.signed[1]}`;
  if (M.sided && m && m[`${key}Side`]) txt += ` · ${m[`${key}Side`]} lower`;
  if (key === 'trunkShift' && m && m.trunkShiftSide) txt = `${fmtNum(v, M.dp)} cm to the ${m.trunkShiftSide}`;
  return txt;
}
function deltaText(key, v, old) {
  if (old == null || v == null) return null;
  const M = PF.METRICS[key];
  const a = M.better === 'abs' ? Math.abs(v) : v, b = M.better === 'abs' ? Math.abs(old) : old;
  const dlt = a - b;
  if (Math.abs(dlt) < (M.unit === 'cm' ? 0.3 : 1)) return { txt: 'no change', cls: 'same' };
  const better = M.better === 'higher' ? dlt > 0 : dlt < 0;
  return { txt: `${dlt > 0 ? '+' : '−'}${fmtNum(Math.abs(dlt), M.dp)}${M.unit === '°' ? '°' : ` ${M.unit}`}`, cls: better ? 'better' : 'worse' };
}

export function reportSection(scan) {
  const m = scan.metrics || {};
  const cmp = scan.compare;
  const cm = cmp ? cmp.metrics || {} : {};
  const rows = PF.METRIC_ORDER.filter((k) => m[k] != null).map((k) => {
    const M = PF.METRICS[k];
    const st = PF.metricStatus(k, m[k]);
    const dl = deltaText(k, m[k], cm[k]);
    return h('li', {},
      h('details', {},
        h('summary', { class: 'mrow' },
          h('span', { class: 'mname' }, M.label),
          h('span', { class: 'mval' }, fmtMetric(k, m[k], m)),
          h('span', { class: `pill ${st}` }, STATUS_WORD[st]),
          dl ? h('span', { class: `delta ${dl.cls}` }, dl.txt) : h('span', { class: 'delta' })),
        h('p', { class: 'mhelp' }, M.help)));
  });
  const side = (scan.photos || []).some((p) => PF.isSide(p.view));
  const front = (scan.photos || []).some((p) => !PF.isSide(p.view));
  const hint = [];
  if (!side) hint.push('Add a side view to measure head and back posture.');
  if (!front) hint.push('Add a front or back view to check left–right balance.');
  const scoreDelta = cmp && cmp.score != null && scan.score != null ? scan.score - cmp.score : null;
  const matches = (scan.matches || []).filter((x) => app.PRESET_BY_ID[x.id]);
  return h('section', { class: 'scanrep' },
    h('h3', { class: 'zh' }, 'Measured from the photos'),
    cmp ? h('p', { class: 'fine cmpline' }, h('i', { class: 'ghostsw', 'aria-hidden': 'true' }),
      `Compared with ${fmtDate(cmp.date)} (blue outline on the figure)`,
      scoreDelta != null ? `: score ${scoreDelta >= 0 ? '+' : '−'}${Math.abs(scoreDelta)}` : '', '.') : null,
    rows.length ? h('ul', { class: 'mlist' }, rows) : h('p', { class: 'empty' }, 'No measurements available from these photos.'),
    hint.length ? h('p', { class: 'fine' }, hint.join(' ')) : null,
    h('p', { class: 'fine' }, `Avatar fit to the photos: ${scan.quality}. Heights in cm assume ${person() && person().heightCm ? `${person().heightCm} cm` : 'a 170 cm person; add a height for accuracy'}.`),
    matches.length ? h('div', {},
      h('h3', { class: 'zh' }, 'Closest sample postures'),
      h('ul', { class: 'causes matches' }, matches.map((x) => {
        const p = app.PRESET_BY_ID[x.id];
        return h('li', {}, h('button', { type: 'button', onclick: () => app.openPreset(p.id) },
          h('span', {}, p.name, h('small', { class: `verdict ${p.verdict}` }, p.verdict === 'good' ? 'Better' : 'Strain')),
          h('span', { class: 'zbar', 'aria-hidden': 'true' }, h('i', { style: `width:${Math.round(x.sim * 100)}%;background:var(--teal)` })),
          h('span', { class: 'zval' }, `${Math.round(x.sim * 100)}%`)));
      })),
      (() => {
        const top = app.PRESET_BY_ID[matches[0].id];
        return top.verdict === 'bad' && top.fix ? h('p', { class: 'fine' }, `Closest match strains the body. Open it and press "Show the corrected posture" to see the fix.`) : null;
      })()) : null);
}

// ---------------------------------------------------------------------------
// Photo picture-in-picture on the stage
// ---------------------------------------------------------------------------
export async function renderPip(scan) {
  const el = $('#photoPip');
  if (!el) return;
  if (!scan || !scan.photos || !scan.photos.length) { el.hidden = true; el.replaceChildren(); return; }
  const photos = scan.photos;
  T.pip = Math.min(T.pip, photos.length - 1);
  const ph = photos[T.pip];
  const cam = (scan.cams || []).find((c) => c.photoId === ph.id);
  const cv = h('canvas', { 'aria-hidden': 'true' });
  const small = window.innerWidth < 860;
  await drawThumb(cv, ph, small ? 96 : 150, small ? 130 : 210);
  const nav = photos.length > 1 ? h('div', { class: 'pipnav' },
    h('button', { type: 'button', 'aria-label': 'Previous photo', onclick: () => { T.pip = (T.pip + photos.length - 1) % photos.length; renderPip(scan); app.lookFrom(scan.cams.find((c) => c.photoId === photos[T.pip].id)); } }, '‹'),
    h('span', {}, `${T.pip + 1}/${photos.length}`),
    h('button', { type: 'button', 'aria-label': 'Next photo', onclick: () => { T.pip = (T.pip + 1) % photos.length; renderPip(scan); app.lookFrom(scan.cams.find((c) => c.photoId === photos[T.pip].id)); } }, '›')) : null;
  el.replaceChildren(
    h('button', { type: 'button', class: 'pipimg', title: 'View the avatar from this photo\'s angle', onclick: () => app.lookFrom(cam) }, cv),
    h('div', { class: 'pipbar' }, h('span', {}, PF.VIEWS[ph.view].label), nav));
  el.hidden = false;
}

// ---------------------------------------------------------------------------
export async function initTrack(api) {
  app = api;
  fileInput = h('input', { type: 'file', accept: 'image/*', multiple: true, hidden: true, onchange: (e) => { addBlobs(e.target.files); e.target.value = ''; } });
  importInput = h('input', { type: 'file', accept: 'application/json,.json', hidden: true, onchange: (e) => { if (e.target.files[0]) doImport(e.target.files[0]); e.target.value = ''; } });
  document.body.append(fileInput, importInput);
  // drop photos anywhere on the Track panel
  const panel = $('#panel-track');
  panel.addEventListener('dragover', (e) => { e.preventDefault(); panel.classList.add('drop'); });
  panel.addEventListener('dragleave', () => panel.classList.remove('drop'));
  panel.addEventListener('drop', (e) => { e.preventDefault(); panel.classList.remove('drop'); addBlobs(e.dataTransfer.files); });
  try { await loadPeople(); } catch (e) { T.people = []; }
  render();
}
export function onScanCleared() { T.viewingId = null; render(); }
export const trackState = T;
export { addBlobs, rebuild };
