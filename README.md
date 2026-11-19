# Strainmap

3D posture explorer: pose a figure, see muscle/joint/nerve strain, get fixes and physio exercises.

```
npm install
node build.mjs        # -> dist/index.html (single self-contained file)
```

## Files
- `src/rig.js` – procedural posable body, joint DOFs, drag-to-aim solver
- `src/stress.js` – strain model (zones, formulas, Hansraj neck load, disc pressure index)
- `src/presets.js` – sitting/sleeping/standing postures and their corrected versions
- `src/exercises.js` – pain regions, animated exercises, red flags
- `src/overlays.js` – vertex-colour heatmap, nerve pathways
- `src/props.js` – furniture
- `src/main.js` – scene, interaction, UI
- `shoot.py`, `probe2.py` – headless screenshot/position checks (Playwright)

The strain model is a heuristic for education, not a clinical simulation.
