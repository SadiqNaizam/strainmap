// Camera rep counter: live video -> body points -> rep counting and form cues for one
// exercise. Built to be read from 2-3 m away: big count, big cue, spoken feedback.
// Video never leaves the device; the body tracker runs in the browser.
import { h, s } from './dom.js';
import { loadVideoDetector, SKELETON_LINES, LM } from './photofit.js';
import { buildModel, RepCounter, CUES, PARTS, CUE_POINTS, ghostLandmarks } from './reps.js';

// Share of the demo's range a rep must reach. The detector reads the extremes of a movement
// a little short, so "standard" is 60%.
const RANGES = [['gentle', 'Gentle range', 0.45], ['standard', 'Standard range', 0.6], ['full', 'Full range', 0.8]];
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* private mode */ } },
};

const models = new Map();
export function coachModel(ex, poses) {
  if (!models.has(ex.id)) models.set(ex.id, buildModel(ex, poses));
  return models.get(ex.id);
}

const sideName = (side) => (side === 'left' ? 'Left side' : side === 'right' ? 'Right side' : null);
const fmtTime = (sec) => `${Math.floor(sec / 60)}:${String(Math.floor(sec % 60)).padStart(2, '0')}`;

function setupTip(m) {
  const facing = m.want === 'side' ? 'side-on to you' : 'facing you';
  let tip;
  if (m.place === 'floor') tip = `Put the phone on the floor about 2 m away, in landscape, ${facing}.`;
  else if (m.place === 'chair') tip = `Put the phone at about chair height, 2 m away, ${facing}.`;
  else tip = `Put the phone at waist height, 2–3 m away, ${facing}, with your whole body in view.`;
  // from the side the far arm or leg is mostly hidden
  if (m.want === 'side' && m.each && m.ex.id !== 'wristStretch') tip += ' Work the side nearest the camera, then turn around for the other side.';
  else if (m.want === 'side' && m.sides[0]) tip += ` Use the ${limbOf(m)} nearest the camera.`;
  return tip;
}
// "arm" or "leg": whichever moves more in the demo
function limbOf(m) {
  const S = m.views.front.segs[0];
  let arm = 0, leg = 0;
  m.featureIds.forEach((id, j) => { if (/^(uarm|farm|hand)/.test(id)) arm += Math.abs(S.d[j]); else if (/^(thigh|shank|foot)/.test(id)) leg += Math.abs(S.d[j]); });
  return arm > leg ? 'arm' : 'leg';
}
function goalText(m) {
  const n = m.target;
  const unit = m.mode === 'hold' ? (n === 1 ? 'hold' : 'holds') : 'reps';
  const each = m.each ? (m.ex.id === 'wristStretch' ? ' each way' : ' each side') : '';
  if (m.mode === 'hold') return `${n} ${unit} of ${m.hold} s${each}`;
  return `${n} ${unit}${each}${m.hold ? `, hold ${m.hold} s` : ''}`;
}

export function openCoach(ex, poses, opts = {}) {
  const model = coachModel(ex, poses);
  let rangeKey = store.get('coach.range', 'standard');
  const reachOf = (k) => (RANGES.find((r) => r[0] === k) || RANGES[1])[2];
  const counter = new RepCounter(model, { reach: reachOf(rangeKey) });
  let voiceOn = store.get('coach.voice', true);
  let facing = 'user', stream = null, det = null, raf = 0, running = true, lastFrame = -1, snap = null, wake = null, ac = null;
  let lastTick = -1, fps = 0, lastDet = 0;

  // ----- elements
  const video = h('video', { class: 'co-video', playsinline: true, muted: true, autoplay: true });
  const canvas = h('canvas', { class: 'co-canvas', 'aria-hidden': 'true' });
  const countB = h('b', {}, '0'), countOf = h('span', {}), countSub = h('small', {});
  const countBox = h('div', { class: 'co-count' }, countB, countOf, countSub);
  const fill = h('i', { class: 'co-fill' }), mark = h('i', { class: 'co-mark' });
  const meter = h('div', { class: 'co-meter', 'aria-hidden': 'true' }, fill, mark);
  const ring = s('circle', { cx: 60, cy: 60, r: 52, fill: 'none', stroke: '#3ddc97', 'stroke-width': 10, 'stroke-linecap': 'round', 'stroke-dasharray': '326.7', 'stroke-dashoffset': '326.7' });
  const holdNum = h('b', {}, '');
  const holdBox = h('div', { class: 'co-hold', hidden: true, 'aria-hidden': 'true' },
    s('svg', { viewBox: '0 0 120 120', width: 120, height: 120 }, s('circle', { cx: 60, cy: 60, r: 52, fill: 'rgba(10,16,16,0.55)', stroke: 'rgba(255,255,255,0.2)', 'stroke-width': 10 }), ring), holdNum);
  const cueIcon = h('i', { 'aria-hidden': 'true' }, '•'), cueText = h('span', {}, 'Starting camera…'), cueSub = h('small', {}, setupTip(model));
  const cue = h('div', { class: 'co-cue', role: 'status', 'aria-live': 'polite', 'data-kind': 'info' }, cueIcon, cueText, cueSub);
  const rangeSel = h('select', { 'aria-label': 'How far each rep must go', onchange: (e) => { rangeKey = e.target.value; store.set('coach.range', rangeKey); counter.setReach(reachOf(rangeKey)); } },
    RANGES.map(([k, label]) => h('option', { value: k, selected: k === rangeKey }, label)));
  const voiceBtn = h('button', { type: 'button', 'aria-pressed': String(voiceOn), onclick: () => { voiceOn = !voiceOn; store.set('coach.voice', voiceOn); voiceBtn.setAttribute('aria-pressed', String(voiceOn)); voiceBtn.textContent = voiceOn ? 'Voice on' : 'Voice off'; if (!voiceOn) stopSpeech(); } }, voiceOn ? 'Voice on' : 'Voice off');
  const flipBtn = h('button', { type: 'button', onclick: () => { facing = facing === 'user' ? 'environment' : 'user'; startCamera(); } }, 'Flip camera');
  const doneBox = h('div', { class: 'co-done', hidden: true });
  const stage = h('div', { class: 'co-stage' },
    opts.source ? opts.source.el : video, canvas,
    h('header', { class: 'co-top' },
      h('div', { class: 'co-title' }, h('h2', {}, ex.name),
        h('p', {}, `${model.want === 'side' ? 'Side-on to the camera' : 'Facing the camera'} · ${goalText(model)}`),
        model.approx ? h('p', { class: 'co-note' }, 'Small movement: counting is approximate.') : ''),
      h('div', { class: 'co-tools' }, rangeSel, voiceBtn, opts.source ? '' : flipBtn,
        h('button', { type: 'button', class: 'co-x', 'aria-label': 'Close rep counter', onclick: () => close() }, '×'))),
    countBox, meter, holdBox, cue, doneBox);
  const dlg = h('dialog', { class: 'coach', 'aria-label': `Rep counter: ${ex.name}` }, stage);
  document.body.append(dlg);
  document.body.classList.add('coaching');
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  dlg.showModal();
  const ctx = canvas.getContext('2d');
  mark.style.bottom = `${(counter.reach / 1.1) * 100}%`;
  renderCount();

  // ----- audio
  try { ac = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { ac = null; }
  function beep(f, d = 0.12, delay = 0) {
    if (!ac || !voiceOn) return;
    try {
      const o = ac.createOscillator(), g = ac.createGain(), t0 = ac.currentTime + delay;
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0); g.gain.exponentialRampToValueAtTime(0.12, t0 + 0.01); g.gain.exponentialRampToValueAtTime(0.0001, t0 + d);
      o.connect(g).connect(ac.destination);
      o.start(t0); o.stop(t0 + d + 0.02);
    } catch (e) { /* audio blocked */ }
  }
  let lastSpoke = 0, lastText = '', lastTextT = 0;
  function say(text, { force = false, interrupt = false } = {}) {
    if (!voiceOn || !('speechSynthesis' in window) || !text) return;
    const now = performance.now();
    if (!force && (now - lastSpoke < 3000 || (text === lastText && now - lastTextT < 8000))) return;
    try {
      if (interrupt) window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.05;
      window.speechSynthesis.speak(u);
    } catch (e) { return; }
    lastSpoke = now; lastText = text; lastTextT = now;
  }
  function stopSpeech() { try { window.speechSynthesis.cancel(); } catch (e) { /* none */ } }

  // ----- text
  function missText(v) {
    if (v.why === 'short') return model.mode === 'hold' ? 'Ease a little further into the stretch' : 'Go a little further';
    if (v.why === 'holdShort') return `Hold for ${model.hold} seconds`;
    if (v.why === 'wrong') return v.less && v.cue ? `Move your ${PARTS[v.cue]} more, like the demo` : v.cue ? CUES[v.cue] : 'Copy the demo movement';
    if (v.why === 'fault') return CUES[v.cue] || 'Keep still apart from the movement';
    return 'Not counted';
  }
  function cueFor(sn) {
    if (!det) return ['info', 'Loading body tracker…', 'It downloads once, then works offline.'];
    if (!sn || !sn.tracking) return ['info', 'Step into view', setupTip(model)];
    if (sn.done) return ['good', 'Set complete', ''];
    if (sn.wrongView) return ['warn', model.want === 'side' ? 'Turn side-on to the camera' : 'Face the camera', 'The movement is hard to see from this angle.'];
    if (!sn.visible) return ['warn', 'Move so your whole body is in the picture', setupTip(model)];
    if (sn.state === 'setup') {
      return sn.setupWhy === 'start' ? ['info', 'Go back to the start position', ''] : ['info', 'Get into the start position', ex.steps[0]];
    }
    if (sn.fault) return ['warn', CUES[sn.fault], 'Not counted while that part moves.'];
    if (sn.verdict) {
      const v = sn.verdict;
      if (v.ok) return ['good', model.mode === 'hold' ? 'Good hold' : 'Good rep', v.fast ? 'A little slower next time, with control.' : ''];
      return ['bad', 'Not counted', missText(v)];
    }
    const side = model.distinct ? sideName(model.sides[sn.seg]) : null;
    if (sn.state === 'rest') return ['go', model.mode === 'hold' ? 'Ease into the stretch' : 'Go', side ? `Next: ${side.toLowerCase()}` : ''];
    if (sn.state === 'up') return ['go', sn.p > 0.45 * sn.reach ? 'A little further' : 'Keep going', ''];
    if (sn.state === 'peak') {
      if (model.hold && !sn.holdDone) return ['go', 'Hold', model.mode === 'hold' ? 'Breathe slowly.' : ''];
      return ['good', model.hold ? (model.mode === 'hold' ? 'Relax and come back' : 'Release') : 'Now back to the start', ''];
    }
    return ['go', 'Back to the start', ''];
  }
  const ICON = { good: '✓', warn: '!', bad: '×', go: '›', info: '•' };
  let shownCue = '', shownSetup = '';
  function renderCue(sn) {
    const [kind, text, sub] = cueFor(sn);
    const key = kind + text + sub;
    if (key === shownCue) return;
    shownCue = key;
    cue.dataset.kind = kind;
    cueIcon.textContent = ICON[kind];
    cueText.textContent = text;
    cueSub.textContent = sub;
    cueSub.hidden = !sub;
    // speak setup problems and form faults (rate-limited); counts are spoken from events
    if (kind === 'warn' || (sn && sn.tracking && sn.state === 'setup' && text !== shownSetup)) say(text);
    if (sn && sn.state === 'setup') shownSetup = text;
  }
  function renderCount() {
    const g = counter.goal();
    if (g.perSide) {
      const seg = snap ? snap.seg : 0;
      countB.textContent = String(g.sides[seg] ?? 0);
      countOf.textContent = `of ${g.target}`;
      countSub.textContent = model.segs.map((_, i) => `${sideName(model.sides[i]) || `Side ${i + 1}`} ${g.sides[i]}`).join(' · ');
    } else {
      countB.textContent = String(g.count);
      countOf.textContent = `of ${g.target}`;
      countSub.textContent = g.each ? (model.ex.id === 'wristStretch' ? `${model.target} each way` : `${model.target} each side`) : (model.mode === 'hold' ? 'holds' : 'reps');
    }
  }

  function onSnap(sn) {
    for (const e of sn.events) {
      if (e.type === 'armed') { beep(660, 0.1); say(model.mode === 'hold' ? 'Ready. Ease into the stretch.' : 'Ready. Go.', { force: true }); }
      else if (e.type === 'reach' && model.hold) { beep(740, 0.08); say('Hold', { force: true }); lastTick = -1; }
      else if (e.type === 'held') { beep(990, 0.1); beep(1320, 0.16, 0.14); say(model.mode === 'hold' ? 'Good. Relax.' : 'And release.', { force: true }); }
      else if (e.type === 'rep') {
        beep(1175, 0.14);
        const g = counter.goal();
        say(String(g.perSide ? g.sides[e.seg] : g.count), { force: true, interrupt: true });
      } else if (e.type === 'miss') {
        beep(260, 0.2);
        if (!(model.approx && e.why === 'short')) say(missText(e), { force: true });
      } else if (e.type === 'switch') say('Now switch sides', { force: true });
      else if (e.type === 'done') { beep(880, 0.12); beep(1175, 0.12, 0.15); beep(1568, 0.25, 0.3); say('Set complete. Well done.', { force: true }); showDone(); }
    }
    // hold countdown: ring, seconds left, ticks over the last three seconds
    const holding = model.hold && (sn.state === 'peak' || sn.state === 'down') && !sn.holdDone;
    holdBox.hidden = !holding;
    if (holding) {
      const left = Math.max(0, model.hold - sn.holdAcc);
      holdNum.textContent = String(Math.ceil(left));
      ring.setAttribute('stroke-dashoffset', String(326.7 * (1 - Math.min(1, sn.holdAcc / model.hold))));
      const sec = Math.ceil(left);
      if (sec <= 3 && sec >= 1 && sec !== lastTick) { lastTick = sec; beep(880, 0.05); }
    }
    const p = sn.tracking && sn.visible ? Math.max(0, Math.min(1.1, sn.p)) : 0;
    fill.style.height = `${(p / 1.1) * 100}%`;
    mark.style.bottom = `${(sn.reach / 1.1) * 100}%`;
    meter.classList.toggle('ok', sn.p >= sn.reach);
    renderCount();
    renderCue(sn);
  }

  function showDone() {
    const st = counter.stats, el = snap ? snap.elapsed : 0;
    const misses = [[st.short, 'not far enough'], [st.holdShort, 'released early'], [st.wrong, 'different movement'], [st.fault, 'form slipped']].filter(([n]) => n);
    const good = st.good;
    doneBox.replaceChildren(h('div', { role: 'dialog', 'aria-label': 'Set complete' },
      h('h3', {}, 'Set complete'),
      h('p', { class: 'co-big' }, `${good} good ${model.mode === 'hold' ? (good === 1 ? 'hold' : 'holds') : (good === 1 ? 'rep' : 'reps')}`),
      misses.length ? h('p', {}, `Not counted: ${misses.map(([n, w]) => `${n} ${w}`).join(', ')}.`) : h('p', {}, 'Every attempt counted.'),
      st.fast ? h('p', {}, `${st.fast} ${st.fast === 1 ? 'was' : 'were'} on the quick side; slow and controlled works best.`) : '',
      h('p', { class: 'co-muted' }, `Time ${fmtTime(el)}`),
      h('div', { class: 'co-donebtns' },
        h('button', { type: 'button', class: 'primary', onclick: () => { counter.reset(); doneBox.hidden = true; shownCue = ''; renderCount(); } }, 'Another set'),
        h('button', { type: 'button', class: 'secondary', onclick: () => close() }, 'Close'))));
    doneBox.hidden = false;
    doneBox.querySelector('button').focus();
  }

  // ----- drawing
  function draw(vw, vh) {
    const r = stage.getBoundingClientRect(), dpr = Math.min(2, window.devicePixelRatio || 1);
    const W = Math.round(r.width * dpr), H = Math.round(r.height * dpr);
    if (canvas.width !== W || canvas.height !== H) { canvas.width = W; canvas.height = H; }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, r.width, r.height);
    const lm = counter.lastLm;
    if (!vw || !lm || !snap || !snap.tracking) return;
    const k = Math.min(r.width / vw, r.height / vh), ox = (r.width - vw * k) / 2, oy = (r.height - vh * k) / 2;
    const mirror = !opts.source && facing === 'user';
    const X = (x) => (mirror ? r.width - (ox + x * k) : ox + x * k), Y = (y) => oy + y * k;
    const seg = (A, B) => { ctx.beginPath(); ctx.moveTo(X(A.x), Y(A.y)); ctx.lineTo(X(B.x), Y(B.y)); ctx.stroke(); };
    ctx.lineCap = 'round';
    // where to go next, drawn over the person
    if (snap.hyp && !snap.done && counter.scale) {
      const anchor = counter.anchor || counter.hip;
      if (anchor) {
        const g = ghostLandmarks(model, snap.hyp, snap.ghostKey, anchor, counter.scale);
        ctx.setLineDash([7, 7]);
        ctx.strokeStyle = 'rgba(150, 235, 222, 0.8)';
        ctx.lineWidth = 3;
        for (const [a, b] of SKELETON_LINES) seg(g[LM[a]], g[LM[b]]);
        ctx.setLineDash([]);
      }
    }
    const bad = new Set((CUE_POINTS[snap.fault] || []).map((n) => LM[n]));
    const good = (snap.state === 'peak' || (snap.verdict && snap.verdict.ok)) && !snap.fault;
    ctx.lineWidth = 4;
    for (const [a, b] of SKELETON_LINES) {
      const ia = LM[a], ib = LM[b], A = lm[ia], B = lm[ib];
      if ((A.v ?? 1) < 0.3 || (B.v ?? 1) < 0.3) continue;
      ctx.strokeStyle = bad.has(ia) && bad.has(ib) ? '#ff6b5b' : good ? '#3ddc97' : 'rgba(255,255,255,0.9)';
      seg(A, B);
    }
    for (const n of ['nose', 'shL', 'shR', 'elL', 'elR', 'wrL', 'wrR', 'hipL', 'hipR', 'knL', 'knR', 'anL', 'anR']) {
      const i = LM[n], P = lm[i];
      if ((P.v ?? 1) < 0.3) continue;
      ctx.fillStyle = bad.has(i) ? '#ff6b5b' : '#fff';
      ctx.beginPath(); ctx.arc(X(P.x), Y(P.y), 4.5, 0, Math.PI * 2); ctx.fill();
    }
  }

  // ----- loop
  function tick() {
    if (!running) return;
    raf = requestAnimationFrame(tick);
    const src = opts.source ? opts.source.el : video;
    const vw = opts.source ? src.width : video.videoWidth, vh = opts.source ? src.height : video.videoHeight;
    if (det && vw && vh && (opts.source || video.readyState >= 2)) {
      const ft = opts.source ? opts.source.frame() : video.currentTime;
      if (ft !== lastFrame) {
        lastFrame = ft;
        const now = performance.now();
        let lm = null;
        try {
          const res = det.detectForVideo(src, now);
          const L = res.landmarks && res.landmarks[0];
          if (L) lm = L.map((p) => ({ x: p.x * vw, y: p.y * vh, z: p.z * vw, v: p.visibility ?? 1 }));
        } catch (e) { console.warn('pose', e); }
        if (lastDet) fps += (1000 / Math.max(1, now - lastDet) - fps) * 0.1;
        lastDet = now;
        snap = counter.update(lm, now / 1000, vh);
        onSnap(snap);
      }
    } else renderCue(snap);
    draw(vw, vh);
  }

  async function startCamera() {
    if (opts.source) return true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      fail('This browser can’t open the camera here.', 'Try Chrome or Safari, on a page served over https.');
      return false;
    }
    if (stream) stream.getTracks().forEach((t) => t.stop());
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: facing, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
      if (!running) { stream.getTracks().forEach((t) => t.stop()); return false; }
      video.srcObject = stream;
      video.classList.toggle('mirror', facing === 'user');
      await video.play().catch(() => {});
      return true;
    } catch (e) {
      fail(e && e.name === 'NotAllowedError' ? 'Camera access was blocked' : 'Camera unavailable',
        e && e.name === 'NotAllowedError' ? 'Allow camera access for this site in your browser settings, then try again.' : String((e && (e.message || e.name)) || ''));
      return false;
    }
  }
  function fail(text, sub) {
    running = false;
    cancelAnimationFrame(raf);
    cue.dataset.kind = 'bad'; cueIcon.textContent = '×'; cueText.textContent = text; cueSub.textContent = sub; cueSub.hidden = !sub;
  }
  async function keepAwake() {
    try { if (navigator.wakeLock && document.visibilityState === 'visible') wake = await navigator.wakeLock.request('screen'); } catch (e) { wake = null; }
  }
  const onVis = () => { if (document.visibilityState === 'visible' && running) keepAwake(); else stopSpeech(); };
  document.addEventListener('visibilitychange', onVis);

  function close() {
    running = false;
    cancelAnimationFrame(raf);
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stopSpeech();
    try { if (wake) wake.release(); } catch (e) { /* gone */ }
    try { if (ac) ac.close(); } catch (e) { /* gone */ }
    document.removeEventListener('visibilitychange', onVis);
    document.body.classList.remove('coaching');
    if (dlg.open) dlg.close();
    dlg.remove();
    if (opts.onClose) opts.onClose();
  }

  function status(text, sub) {
    cue.dataset.kind = 'info'; cueIcon.textContent = ICON.info; cueText.textContent = text; cueSub.textContent = sub; cueSub.hidden = !sub;
  }
  (async () => {
    // camera and tracker load side by side; say which one is still being waited on
    const detP = loadVideoDetector();
    detP.catch(() => {});
    if (!opts.source) status('Starting camera…', 'Allow camera access if your browser asks.');
    if (!(await startCamera()) || !running) return;
    status('Loading body tracker…', 'It downloads once, then works offline.');
    try { det = await detP; }
    catch (e) { fail('Couldn’t load the body tracker', 'It downloads once from the internet. Check your connection and try again.'); return; }
    if (!running) return;
    keepAwake();
    tick();
  })();

  return {
    counter, model, close,
    get snap() { return snap; },
    get fps() { return fps; },
  };
}
