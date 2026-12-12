// Pain regions, physiotherapy exercises (animated on the model) and red flags.
// Exercise content follows common, conservative physiotherapy home-programme guidance.

export const REGIONS = [
  { id: 'head', name: 'Headache or base of skull', zones: ['suboccipital', 'occipitalNerve', 'upperTrap', 'cervical'] },
  { id: 'neck', name: 'Neck', zones: ['cervical', 'upperTrap', 'neckRotators', 'suboccipital'] },
  { id: 'shoulder', name: 'Shoulder', zones: ['shoulder', 'upperTrap', 'brachialPlexus'] },
  { id: 'upperBack', name: 'Between the shoulder blades', zones: ['midBack', 'thoracic', 'pecs'] },
  { id: 'armNumb', name: 'Arm or hand numb on waking', zones: ['brachialPlexus', 'ulnar', 'median'] },
  { id: 'elbow', name: 'Inner elbow, ring and little finger tingling', zones: ['ulnar', 'forearm'] },
  { id: 'wrist', name: 'Wrist, thumb-side finger tingling', zones: ['median', 'forearm'] },
  { id: 'lowBack', name: 'Lower back', zones: ['lowBackMuscles', 'lumbarDisc', 'ql'] },
  { id: 'buttock', name: 'Buttock or sciatica', zones: ['glute', 'sciatic', 'lumbarDisc'] },
  { id: 'hipFront', name: 'Front of the hip', zones: ['hipFlexor'] },
  { id: 'thigh', name: 'Back of the thigh', zones: ['hamstring', 'sciatic', 'thighCompression'] },
  { id: 'knee', name: 'Knee', zones: ['knee'] },
  { id: 'calf', name: 'Calf or heavy legs', zones: ['calf', 'thighCompression'] },
  { id: 'shinFoot', name: 'Outer shin or foot numbness', zones: ['peroneal', 'sciatic'] },
];
export const REGION_BY_ID = Object.fromEntries(REGIONS.map((r) => [r.id, r]));

// Base poses for exercises
const SIT = {
  root: { p: [0, 0.57, -0.06], pitch: -2 },
  hip: { flex: 88, abd: 5 }, knee: { flex: 88 }, shoulder: { flex: 24, abd: 6 }, elbow: { flex: 56, pron: 40 },
};
const STAND = { root: { p: [0, 0.95, 0] } };
const SUPINE = { root: { p: [0, 0.14, 0.05], pitch: -90 }, shoulder: { abd: 12 }, elbow: { flex: 10 }, ankle: { flex: -10 } };
const HOOK = { ...SUPINE, hip: { flex: 48 }, knee: { flex: 95 }, ankle: { flex: 8 } };
const PRONE = { root: { p: [0, 0.12, -0.05], yaw: 180, pitch: 90 }, ankle: { flex: -40 } };
const QUAD = {
  root: { p: [0, 0.52, 0.0], yaw: 180, pitch: 88 },
  hip: { flex: 88, abd: 4 }, knee: { flex: 90 }, ankle: { flex: -42 },
  shoulder: { flex: 92, abd: 4 }, elbow: { flex: 0 }, wrist: { flex: -80 }, neck: { flex: -4 },
};

// Keyframes are partial poses layered on the base. "hold" is seconds held at that key.
// Keys come in start/end pairs; "track" is what camera rep counting aims for (reps or timed holds).
export const EXERCISES = [
  {
    id: 'chinTuck', name: 'Chin tucks', regions: ['head', 'neck', 'armNumb'], props: [['diningChair']],
    base: SIT, dose: '10 reps, hold 5 s, 2–3 times a day', track: { reps: 10, hold: 5 },
    steps: ['Sit tall with your eyes level.', 'Glide your chin straight back, making a double chin. Don\'t nod down.', 'Hold, feel the stretch at the base of the skull, then relax.'],
    caution: 'Small movement; stop if it causes dizziness or arm symptoms.',
    keys: [{ pose: { neck: { flex: 4 } }, hold: 0.6 }, { pose: { neck: { flex: -12 }, head: { flex: 18 } }, hold: 1.6 }],
  },
  {
    id: 'upperTrap', name: 'Upper trapezius stretch', regions: ['head', 'neck', 'shoulder'], props: [['diningChair']],
    base: SIT, dose: 'Hold 30 s, 3 times each side', track: { holds: 3, hold: 30, each: true },
    steps: ['Sit tall and hold the seat with one hand to anchor that shoulder.', 'Tilt the opposite ear toward its shoulder.', 'Rest the free hand on your head for a gentle extra stretch.', 'Switch sides.'],
    caution: 'Gentle stretch only; no pulling hard on the head.',
    keys: [
      { pose: {}, hold: 0.4 },
      { pose: { neck: { lat: -34, rot: 6 }, shoulder_l: { flex: 150, abd: 30, horiz: 50 }, elbow_l: { flex: 140 }, clav_r: { elev: -8 }, shoulder_r: { flex: 0, abd: 10 }, elbow_r: { flex: 4 } }, hold: 1.8 },
      { pose: {}, hold: 0.4 },
      { pose: { neck: { lat: 34, rot: -6 }, shoulder_r: { flex: 150, abd: 30, horiz: 50 }, elbow_r: { flex: 140 }, clav_l: { elev: -8 }, shoulder_l: { flex: 0, abd: 10 }, elbow_l: { flex: 4 } }, hold: 1.8 },
    ],
  },
  {
    id: 'levator', name: 'Levator scapulae stretch', regions: ['neck', 'shoulder'], props: [['diningChair']],
    base: SIT, dose: 'Hold 30 s, 3 times each side', track: { holds: 3, hold: 30, each: true },
    steps: ['Turn your head about 45° to one side.', 'Nod your nose down toward that armpit.', 'Place that hand on the back of your head and let its weight deepen the stretch.'],
    caution: 'Stretch, not pain. Keep the opposite shoulder down.',
    keys: [
      { pose: {}, hold: 0.4 },
      { pose: { neck: { flex: 34, rot: -38, lat: -10 }, shoulder_l: { flex: 150, abd: 25, horiz: 20 }, elbow_l: { flex: 135 } }, hold: 1.8 },
      { pose: {}, hold: 0.4 },
      { pose: { neck: { flex: 34, rot: 38, lat: 10 }, shoulder_r: { flex: 150, abd: 25, horiz: 20 }, elbow_r: { flex: 135 } }, hold: 1.8 },
    ],
  },
  {
    id: 'thoracicExt', name: 'Seated upper-back extension', regions: ['upperBack', 'neck', 'head'], props: [['diningChair']],
    base: { ...SIT, shoulder: { flex: 140, abd: 50, horiz: -10 }, elbow: { flex: 145 } }, dose: '10 slow reps, several times a day', track: { reps: 10 },
    steps: ['Sit with the top of the backrest just below your shoulder blades.', 'Support your head with your hands, elbows wide.', 'Gently arch your upper back over the chair, then return.'],
    caution: 'Move from the upper back, not by arching the lower back or pushing the head.',
    keys: [{ pose: { thoracic: { flex: 6 } }, hold: 0.5 }, { pose: { thoracic: { flex: -22 }, neck: { flex: -10 }, root: { pitch: -8 } }, hold: 1.4 }],
  },
  {
    id: 'doorway', name: 'Doorway chest stretch', regions: ['upperBack', 'shoulder', 'armNumb'], props: [['doorway']],
    base: { ...STAND, shoulder: { abd: 88, rot: -85 }, elbow: { flex: 90, pron: 0 } }, ground: 0, dose: 'Hold 30 s, 3 times', track: { holds: 3, hold: 30 },
    steps: ['Stand in a doorway with elbows at shoulder height, forearms on the frame.', 'Step one foot through and lean gently until you feel a stretch across the chest.', 'Keep your chin tucked and ribs down.'],
    caution: 'Stop if you feel tingling down the arm or a pinch at the front of the shoulder; lower the elbows a little.',
    keys: [{ pose: {}, hold: 0.6 }, { pose: { shoulder: { horiz: -28, abd: 88, rot: -85 }, root: { p: [0, 0.925, 0.1], pitch: 6 }, hip_r: { flex: 20 }, knee_r: { flex: 22 }, clav: { prot: -12 } }, hold: 1.8 }],
  },
  {
    id: 'scapSqueeze', name: 'Shoulder blade squeezes', regions: ['upperBack', 'neck', 'shoulder'], props: [['diningChair']],
    base: { ...SIT, shoulder: { flex: 0, abd: 12 }, elbow: { flex: 90, pron: 0 } }, dose: '2 sets of 10, hold 5 s', track: { reps: 10, hold: 5 },
    steps: ['Sit tall, elbows bent at your sides.', 'Draw your shoulder blades back and down, as if into your back pockets.', 'Hold, then release slowly. Don\'t shrug.'],
    caution: 'Keep the neck relaxed throughout.',
    keys: [{ pose: { clav: { prot: 8 } }, hold: 0.5 }, { pose: { clav: { prot: -18, elev: -4 }, shoulder: { flex: -22, abd: 14, rot: -30 }, thoracic: { flex: -6 } }, hold: 1.6 }],
  },
  {
    id: 'catCow', view: 'side', name: 'Cat–cow', regions: ['lowBack', 'upperBack'], props: [['exerciseMat']],
    base: QUAD, ground: 0.012, dose: '10 slow cycles', track: { reps: 10 },
    steps: ['Start on hands and knees, hands under shoulders and knees under hips.', 'Breathe in and let your belly drop as you lift your chest and tailbone.', 'Breathe out and round your back toward the ceiling, tucking chin and tailbone.'],
    caution: 'Move only within a comfortable range.',
    keys: [
      { pose: { lumbar: { flex: -16 }, thoracic: { flex: -6 }, neck: { flex: -16 }, root: { pitch: 92 }, shoulder: { flex: 98, abd: 4 } }, hold: 0.8 },
      { pose: { lumbar: { flex: 20 }, thoracic: { flex: 18 }, neck: { flex: 20 }, root: { pitch: 86 }, shoulder: { flex: 72, abd: 4 } }, hold: 0.8 },
    ],
  },
  {
    id: 'childPose', view: 'side', name: 'Child\'s pose', regions: ['lowBack'], props: [['exerciseMat']],
    base: QUAD, ground: 0.012, dose: 'Hold 30–60 s, 3 times', track: { holds: 3, hold: 30 },
    steps: ['From hands and knees, sit your hips back toward your heels.', 'Reach your arms forward along the floor and let your chest sink.', 'Breathe slowly into your lower back.'],
    caution: 'Use a pillow under the hips or chest if knees or hips complain.',
    keys: [
      { pose: {}, hold: 0.6 },
      { pose: { root: { pitch: 68 }, hip: { flex: 128, abd: 12 }, knee: { flex: 150 }, ankle: { flex: -45 }, lumbar: { flex: 24 }, thoracic: { flex: 12 }, neck: { flex: 14 }, shoulder: { flex: 160, abd: 8 }, elbow: { flex: 4 }, wrist: { flex: -10 } }, hold: 2.2 },
    ],
  },
  {
    id: 'kneeChest', view: 'side', name: 'Knee-to-chest', regions: ['lowBack', 'buttock'], props: [['exerciseMat']],
    base: HOOK, ground: 0.012, dose: 'Hold 20–30 s, 3 times', track: { holds: 3, hold: 20 },
    steps: ['Lie on your back with knees bent.', 'Bring both knees toward your chest and hug them gently.', 'Relax your shoulders and breathe.'],
    caution: 'If this increases pain down the leg, stop and try the pelvic tilt instead.',
    keys: [
      { pose: {}, hold: 0.6 },
      { pose: { hip: { flex: 118, abd: 10 }, knee: { flex: 125 }, shoulder: { flex: 62, abd: 14 }, elbow: { flex: 96 }, lumbar: { flex: 14 }, neck: { flex: 8 } }, hold: 2 },
    ],
  },
  {
    id: 'pelvicTilt', view: 'side', name: 'Pelvic tilts', regions: ['lowBack'], props: [['exerciseMat']],
    base: HOOK, ground: 0.012, dose: '2 sets of 10–15', track: { reps: 10 },
    steps: ['Lie on your back with knees bent, feet flat.', 'Gently flatten your lower back into the floor by tightening your stomach and tilting your pelvis.', 'Release back to a small arch. Keep it slow and small.'],
    caution: 'A gentle, rocking movement: it should ease stiffness, not provoke pain.',
    keys: [
      { pose: { lumbar: { flex: -8 }, root: { pitch: -86 } }, hold: 0.6 },
      { pose: { lumbar: { flex: 10 }, root: { pitch: -98 } }, hold: 0.8 },
    ],
  },
  {
    id: 'bridge', view: 'side', name: 'Glute bridge', regions: ['lowBack', 'buttock', 'hipFront'], props: [['exerciseMat']],
    base: HOOK, ground: 0.012, dose: '2 sets of 10, hold 3 s at the top', track: { reps: 10, hold: 3 },
    steps: ['Lie on your back, knees bent, feet hip-width apart.', 'Squeeze your buttocks and lift your hips until knees, hips and shoulders line up.', 'Hold, then lower slowly.'],
    caution: 'Lift with the buttocks, not by arching the lower back.',
    keys: [
      { pose: {}, hold: 0.6 },
      { pose: { root: { pitch: -111 }, hip: { flex: 6 }, knee: { flex: 117 }, ankle: { flex: 8 }, thoracic: { flex: 8 }, neck: { flex: 20 } }, hold: 1.4 },
    ],
  },
  {
    id: 'birdDog', view: 'side', name: 'Bird dog', regions: ['lowBack'], props: [['exerciseMat']],
    base: QUAD, ground: 0.012, dose: '2 sets of 8 each side, hold 3–5 s', track: { reps: 8, hold: 3, each: true },
    steps: ['On hands and knees, brace your stomach gently.', 'Reach one arm forward and the opposite leg back, keeping your back level.', 'Hold, return slowly, switch sides.'],
    caution: 'Keep the pelvis level; only lift as far as you can without twisting.',
    keys: [
      { pose: {}, hold: 0.5 },
      { pose: { shoulder_l: { flex: 168 }, hip_r: { flex: -4 }, knee_r: { flex: 4 }, ankle_r: { flex: -20 } }, hold: 1.4 },
      { pose: {}, hold: 0.5 },
      { pose: { shoulder_r: { flex: 168 }, hip_l: { flex: -4 }, knee_l: { flex: 4 }, ankle_l: { flex: -20 } }, hold: 1.4 },
    ],
  },
  {
    id: 'pressUp', view: 'side', name: 'Prone press-up', regions: ['lowBack', 'buttock'], props: [['exerciseMat']],
    base: { ...PRONE, shoulder: { flex: 14, abd: 24 }, elbow: { flex: 118, pron: 80 }, wrist: { flex: -50 } }, ground: 0.012, dose: '10 reps, a few times a day', track: { reps: 10 },
    steps: ['Lie face down with hands under your shoulders.', 'Keep your hips relaxed on the floor and press your upper body up as far as is comfortable.', 'Lower slowly.'],
    caution: 'Useful when leg pain eases or moves toward the back as you do it. Stop if pain spreads further down the leg.',
    keys: [
      { pose: {}, hold: 0.6 },
      { pose: { lumbar: { flex: -30 }, thoracic: { flex: -2 }, neck: { flex: -10 }, shoulder: { flex: 34, abd: 12 }, elbow: { flex: 60, pron: 80 }, wrist: { flex: -80 } }, hold: 1.2 },
    ],
  },
  {
    id: 'figure4', name: 'Seated figure-4 stretch', regions: ['buttock', 'lowBack', 'hipFront'], props: [['diningChair']],
    base: SIT, dose: 'Hold 30 s, 3 times each side', track: { holds: 3, hold: 30, each: true },
    steps: ['Sit tall and rest one ankle on the opposite knee.', 'Keeping your back straight, hinge forward from the hips until you feel a stretch deep in the buttock.', 'Switch sides.'],
    caution: 'Go easy if you have hip or knee pain.',
    keys: [
      { pose: {}, hold: 0.4 },
      { pose: { hip_r: { flex: 102, abd: 40, rot: -58 }, knee_r: { flex: 102 }, ankle_r: { flex: 0 }, root: { pitch: 14 }, shoulder_r: { flex: 40, abd: 20 }, elbow_r: { flex: 40 } }, hold: 1.8 },
      { pose: {}, hold: 0.4 },
      { pose: { hip_l: { flex: 102, abd: 40, rot: -58 }, knee_l: { flex: 102 }, ankle_l: { flex: 0 }, root: { pitch: 14 }, shoulder_l: { flex: 40, abd: 20 }, elbow_l: { flex: 40 } }, hold: 1.8 },
    ],
  },
  {
    id: 'sciaticGlide', name: 'Sciatic nerve glide', regions: ['buttock', 'thigh', 'shinFoot'], props: [['diningChair']],
    base: { ...SIT, lumbar: { flex: 8 }, thoracic: { flex: 10 } }, dose: '10 slow reps, no holding', track: { reps: 10 },
    steps: ['Sit with your hands resting on your thighs.', 'Straighten one knee and pull the toes up while you look up to the ceiling.', 'Bend the knee and point the toes while you look down. Keep it flowing.'],
    caution: 'This should feel like a gentle pull at most. Lasting tingling or numbness means it was too much: reduce the range.',
    keys: [
      { pose: { neck: { flex: 30 }, knee_r: { flex: 95 }, ankle_r: { flex: -15 } }, hold: 0.3 },
      { pose: { neck: { flex: -24 }, head: { flex: -6 }, knee_r: { flex: 12 }, ankle_r: { flex: 15 } }, hold: 0.3 },
    ],
  },
  {
    id: 'hamstring', view: 'side', name: 'Lying hamstring stretch', regions: ['thigh', 'knee'], props: [['exerciseMat']],
    base: SUPINE, ground: 0.012, dose: 'Hold 30 s, 3 times each leg', track: { holds: 3, hold: 30, each: true },
    steps: ['Lie on your back with one knee bent.', 'Lift the other leg and hold behind the thigh (or use a towel round the foot).', 'Straighten the knee until you feel a stretch at the back of the thigh.'],
    caution: 'Stretch in the muscle, not tingling down the leg; if you get tingling, bend the knee more.',
    keys: [
      { pose: { hip_l: { flex: 48 }, knee_l: { flex: 95 } }, hold: 0.5 },
      { pose: { hip_l: { flex: 48 }, knee_l: { flex: 95 }, hip_r: { flex: 72 }, knee_r: { flex: 6 }, shoulder: { flex: 52, abd: 12 }, elbow: { flex: 30 }, neck: { flex: 8 } }, hold: 1.8 },
      { pose: { hip_r: { flex: 48 }, knee_r: { flex: 95 } }, hold: 0.5 },
      { pose: { hip_r: { flex: 48 }, knee_r: { flex: 95 }, hip_l: { flex: 72 }, knee_l: { flex: 6 }, shoulder: { flex: 52, abd: 12 }, elbow: { flex: 30 }, neck: { flex: 8 } }, hold: 1.8 },
    ],
  },
  {
    id: 'hipFlexor', view: 'side', name: 'Half-kneeling hip flexor stretch', regions: ['hipFront', 'lowBack'], props: [['exerciseMat']],
    base: {
      root: { p: [0, 0.6, 0], pitch: 0 }, hip_l: { flex: 88, abd: 4 }, knee_l: { flex: 88 },
      hip_r: { flex: -6 }, knee_r: { flex: 92 }, ankle_r: { flex: -40 }, shoulder: { abd: 8 }, elbow: { flex: 12 },
    },
    ground: 0.012, dose: 'Hold 30 s, 3 times each side', track: { holds: 3, hold: 30, each: true },
    steps: ['Kneel on one knee (on a cushion), other foot flat in front.', 'Tuck your tailbone under slightly and shift your weight forward.', 'Feel the stretch at the front of the kneeling hip. Keep your trunk upright.'],
    caution: 'Pad the knee. Don\'t arch the lower back to go further.',
    keys: [
      { pose: {}, hold: 0.5 },
      { pose: { root: { p: [0, 0.6, 0.12], pitch: -6 }, hip_l: { flex: 72 }, knee_l: { flex: 105 }, hip_r: { flex: -22 }, knee_r: { flex: 95 }, lumbar: { flex: 4 } }, hold: 1.8 },
    ],
  },
  {
    id: 'ulnarGlide', name: 'Ulnar nerve glide', regions: ['elbow', 'armNumb'], props: [],
    base: STAND, ground: 0, dose: '10 gentle reps, 2–3 times a day', track: { reps: 10 },
    steps: ['Raise your arm out to the side, palm up, elbow straight.', 'Bend the elbow and bring the hand toward your ear, tipping the wrist back as if making a mask with your fingers.', 'Return slowly. Flowing, not held.'],
    caution: 'Mild pulling is fine; increased tingling that lingers means ease off.',
    keys: [
      { pose: { shoulder_r: { abd: 88, rot: -10 }, elbow_r: { flex: 10, pron: -80 }, wrist_r: { flex: 0 } }, hold: 0.4 },
      { pose: { shoulder_r: { abd: 92, rot: -75 }, elbow_r: { flex: 128, pron: -80 }, wrist_r: { flex: -55 }, neck: { lat: -10 } }, hold: 0.6 },
    ],
  },
  {
    id: 'medianGlide', name: 'Median nerve glide', regions: ['wrist', 'armNumb'], props: [],
    base: STAND, ground: 0, dose: '10 gentle reps, 2–3 times a day', track: { reps: 10 },
    steps: ['Hold your arm out to the side at shoulder height, elbow bent, palm facing forward.', 'Straighten the elbow and bend the wrist back as you tilt your head away from that arm.', 'Return by bending the elbow and tilting your head toward the arm.'],
    caution: 'Keep it gentle and rhythmic. Don\'t hold the end position.',
    keys: [
      { pose: { shoulder_r: { abd: 88, rot: -20 }, elbow_r: { flex: 90, pron: -70 }, wrist_r: { flex: 10 }, neck: { lat: 8 } }, hold: 0.4 },
      { pose: { shoulder_r: { abd: 90, rot: -20 }, elbow_r: { flex: 4, pron: -80 }, wrist_r: { flex: -55 }, neck: { lat: -24 } }, hold: 0.6 },
    ],
  },
  {
    id: 'wristStretch', name: 'Wrist flexor and extensor stretch', regions: ['wrist', 'elbow'], props: [],
    base: STAND, ground: 0, dose: 'Hold 20–30 s each way, 3 times', track: { holds: 3, hold: 20, each: true },
    steps: ['Hold one arm straight in front, palm up. Use the other hand to gently pull the fingers back and down.', 'Turn the palm down and gently bend the wrist the other way.', 'Keep the elbow straight and shoulders relaxed.'],
    caution: 'Gentle stretch; don\'t force the wrist.',
    keys: [
      { pose: { shoulder_r: { flex: 88 }, elbow_r: { flex: 2, pron: -80 }, wrist_r: { flex: 0 }, shoulder_l: { flex: 70, horiz: 40 }, elbow_l: { flex: 40, pron: 70 } }, hold: 0.5 },
      { pose: { shoulder_r: { flex: 88 }, elbow_r: { flex: 2, pron: -80 }, wrist_r: { flex: -60 }, shoulder_l: { flex: 70, horiz: 40 }, elbow_l: { flex: 40, pron: 70 } }, hold: 1.4 },
      { pose: { shoulder_r: { flex: 88 }, elbow_r: { flex: 2, pron: 80 }, wrist_r: { flex: 0 }, shoulder_l: { flex: 70, horiz: 40 }, elbow_l: { flex: 40, pron: 70 } }, hold: 0.5 },
      { pose: { shoulder_r: { flex: 88 }, elbow_r: { flex: 2, pron: 80 }, wrist_r: { flex: 70 }, shoulder_l: { flex: 70, horiz: 40 }, elbow_l: { flex: 40, pron: 70 } }, hold: 1.4 },
    ],
  },
  {
    id: 'wallAngel', name: 'Wall angels', regions: ['shoulder', 'upperBack'], props: [['wall']],
    base: { root: { p: [0, 0.925, -0.03] }, shoulder: { abd: 80, rot: -80 }, elbow: { flex: 90 } }, ground: 0, dose: '2 sets of 10', track: { reps: 10 },
    steps: ['Stand with your back, head and arms against a wall in a goal-post shape.', 'Slide your arms up the wall as far as you can while keeping contact.', 'Slide back down, squeezing the shoulder blades.'],
    caution: 'Only go as high as you can without pain or arching your back.',
    keys: [{ pose: {}, hold: 0.5 }, { pose: { shoulder: { abd: 150, rot: -80 }, elbow: { flex: 40 } }, hold: 0.8 }],
  },
  {
    id: 'calfStretch', view: 'side', name: 'Standing calf stretch', regions: ['calf', 'knee'], props: [['wall', { pos: [0, 0, 0.82] }]],
    base: STAND, ground: 0, dose: 'Hold 30 s, 3 times each leg', track: { holds: 3, hold: 30, each: true },
    steps: ['Stand facing a wall with hands on it, one foot back.', 'Keep the back heel down and the back knee straight.', 'Bend the front knee until you feel a stretch in the back calf.'],
    caution: 'Keep the back foot pointing straight forward.',
    keys: [
      { pose: {}, hold: 0.4 },
      { pose: { root: { p: [0, 0.9, 0.06], pitch: 12 }, hip_l: { flex: 34 }, knee_l: { flex: 36 }, ankle_l: { flex: 2 }, hip_r: { flex: -22 }, knee_r: { flex: 0 }, ankle_r: { flex: 16 }, shoulder: { flex: 78, abd: 10 }, elbow: { flex: 30, pron: 80 }, wrist: { flex: -60 } }, hold: 1.8 },
    ],
  },
  {
    id: 'anklePumps', name: 'Ankle pumps', regions: ['calf', 'shinFoot', 'thigh'], props: [['diningChair']],
    base: { ...SIT, knee: { flex: 40 } }, dose: '20 reps every hour you sit', track: { reps: 20 },
    steps: ['Sit with legs slightly out in front, heels on the floor.', 'Pull your toes up toward you, then point them away.', 'Keep it brisk to help blood flow from the legs.'],
    caution: 'Pain-free movement.',
    keys: [{ pose: { ankle: { flex: 22 } }, hold: 0.2 }, { pose: { ankle: { flex: -36 } }, hold: 0.2 }],
  },
  {
    id: 'kneeExt', name: 'Seated knee extensions', regions: ['knee'], props: [['diningChair']],
    base: SIT, dose: '2 sets of 10 each leg, hold 3 s', track: { reps: 10, hold: 3, each: true },
    steps: ['Sit tall at the back of the chair.', 'Straighten one knee fully, pulling the toes toward you and tightening the thigh.', 'Hold, then lower slowly. Swap legs.'],
    caution: 'Smooth movement; skip the last few degrees if the kneecap grinds painfully.',
    keys: [
      { pose: {}, hold: 0.3 },
      { pose: { knee_r: { flex: 2 }, ankle_r: { flex: 15 } }, hold: 1 },
      { pose: {}, hold: 0.3 },
      { pose: { knee_l: { flex: 2 }, ankle_l: { flex: 15 } }, hold: 1 },
    ],
  },
];
for (const e of EXERCISES) if (e.ground == null && (e.props || []).some((p) => p[0] === 'diningChair')) e.seat = 0.44;
export const EXERCISE_BY_ID = Object.fromEntries(EXERCISES.map((e) => [e.id, e]));

export const RED_FLAGS = [
  'Numbness around the groin or inner thighs, or new trouble controlling your bladder or bowels: get emergency care now.',
  'Weakness that is getting worse, such as a foot that drags or dropping things.',
  'Neck pain with dizziness, double vision, slurred speech or trouble swallowing.',
  'Chest pain, or pain spreading into the jaw or left arm.',
  'Pain after a fall or accident, or with fever, unexplained weight loss or a history of cancer.',
  'Severe pain at night that no position eases, or symptoms that keep worsening after 2–3 weeks.',
];
