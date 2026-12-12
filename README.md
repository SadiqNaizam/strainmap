# Strainmap

3D posture explorer: pose a figure, see muscle/joint/nerve strain, get fixes and physio exercises.
Track your own posture over time from photos, and let the camera count your exercise reps and check your form.

```
npm install
node build.mjs        # -> dist/index.html (single self-contained file)
```

## Track: posture from photos
The **Track** tab turns photos of a person into a posed 3D avatar and keeps a history of check-ins.

1. Add photos (or use the camera with a self-timer). A side view gives the most; a front or back view adds left–right balance.
2. Body points are detected in the browser with MediaPipe Pose (model and WASM load from a CDN the first time; photos never leave the device).
3. The rig is fitted to every photo at once by matching 2D bone directions, with the back outline from the body mask splitting pelvis, lower-back and upper-back bend. Points can be corrected by hand.
4. Measures come straight from the photos: head forward of shoulders, craniovertebral angle, upper-back curve, trunk lean, sway, locked knees, shoulder/hip level, head tilt, upper-body shift.
5. The avatar runs through the strain model and is matched against the sample postures.
6. Check-ins are saved per person in IndexedDB; the history shows a trend chart and a ghost overlay of an earlier check-in. Export/import a JSON backup to move between devices.

## Rep counter: exercises checked with the camera
While an exercise demo plays, **Count my reps** (or **Time my holds** for stretches) opens a full-screen camera view.

1. MediaPipe Pose tracks the body in the browser (video stays on the device).
2. Nothing is hand-coded per exercise: each exercise's own keyframes are projected to 2D body points from the front and both sides and turned into camera-measurable features (segment angles, head offset). Features that change between a start key and its end key are the movement; the rest should stay still.
3. Each frame is projected onto that movement: progress (0 = the person's own start position, 1 = the demo's end position), alignment with the demo's direction, and faults in parts that should stay still. The start position is learned per person, and left/right or mirrored versions are tried so either side and either facing work.
4. A rep counts when it goes past the reach threshold (gentle 45%, standard 60%, full 80% of the demo's range; the detector reads the ends of a movement a little short), holds as long as the dose says, comes back to the start, matches the demo's direction and has no lasting fault. Misses say why (not far enough, released early, a different movement, a part that should stay still).
5. Big count, depth meter, hold ring, spoken counts and cues, and a dashed outline of the next target position over the person.

Chin tucks move only about 2 cm, so their counting is marked approximate. From the side the far arm or leg is mostly hidden, so one-side-at-a-time exercises are done with the working side nearest the camera.

## Files
- `src/rig.js` – procedural posable body, joint DOFs, drag-to-aim solver
- `src/stress.js` – strain model (zones, formulas, Hansraj neck load, disc pressure index)
- `src/presets.js` – sitting/sleeping/standing postures and their corrected versions
- `src/exercises.js` – pain regions, animated exercises, red flags
- `src/overlays.js` – vertex-colour heatmap, nerve pathways
- `src/props.js` – furniture
- `src/photofit.js` – landmark detection, photo measurements, rig fitting (Levenberg–Marquardt), preset matching
- `src/track.js` – Track tab UI: photos, camera, point editor, history chart, report section
- `src/reps.js` – rep counting and form checks from live body points (model built from each exercise's keyframes)
- `src/coach.js` – camera rep-counter screen: video, skeleton and target outline, count, cues, voice
- `src/store.js` – IndexedDB storage and backup export/import
- `src/dom.js` – small DOM helpers
- `src/main.js` – scene, interaction, UI
- `shoot.py`, `probe2.py` – headless screenshot/position checks (Playwright)

## Deploy
`.github/workflows/pages.yml` builds `dist/` and publishes it to GitHub Pages on every push to `main`
(repo Settings → Pages → Source: GitHub Actions).

The strain model and the photo measures are heuristics for education and self-tracking, not a clinical assessment.
