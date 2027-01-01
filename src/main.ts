import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { SSRPass } from 'three/examples/jsm/postprocessing/SSRPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';

import './style.css';
import { createAircraft } from './aircraft';
import { FlightAudio } from './audio';
import { AirportEnvironment, createEnvironment } from './environment';
import { FlightHUD } from './hud';
import { createInitialState, stepPhysics } from './physics';
import { AircraftState, CameraMode, ControlInputs, GamePhase, LandingResult, SCENARIOS, ScenarioConfig } from './types';

// DOM Elements
const gameCanvas = document.getElementById('game-canvas') as HTMLCanvasElement;
const pfdCanvas = document.getElementById('pfd-canvas') as HTMLCanvasElement;
const hudLayer = document.getElementById('hud-layer') as HTMLDivElement;
const menuOverlay = document.getElementById('menu-overlay') as HTMLDivElement;
const pauseOverlay = document.getElementById('pause-overlay') as HTMLDivElement;
const scoreOverlay = document.getElementById('score-overlay') as HTMLDivElement;
const scenarioGrid = document.getElementById('scenario-grid') as HTMLDivElement;
const scenarioBadge = document.getElementById('scenario-badge') as HTMLDivElement;
const cameraBadge = document.getElementById('camera-badge') as HTMLDivElement;
const windBadge = document.getElementById('wind-badge') as HTMLDivElement;

const startBtn = document.getElementById('start-btn') as HTMLButtonElement;
const blenderFileInput = document.getElementById('blender-file-input') as HTMLInputElement;
const blenderStatus = document.getElementById('blender-status') as HTMLSpanElement;
const gfxBtn = document.getElementById('gfx-btn') as HTMLButtonElement;
const pauseBtn = document.getElementById('pause-btn') as HTMLButtonElement;
const resumeBtn = document.getElementById('resume-btn') as HTMLButtonElement;
const restartBtn = document.getElementById('restart-btn') as HTMLButtonElement;
const menuBtn = document.getElementById('menu-btn') as HTMLButtonElement;
const retryBtn = document.getElementById('retry-btn') as HTMLButtonElement;
const nextBtn = document.getElementById('next-btn') as HTMLButtonElement;
const scoreMenuBtn = document.getElementById('score-menu-btn') as HTMLButtonElement;

// Three.js Renderer + Optional Post-Processing (Smooth 60 FPS by default)
const renderer = new THREE.WebGLRenderer({ canvas: gameCanvas, antialias: true, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.25));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.3, 18000);

const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));
const ssrPass = new SSRPass({
  renderer,
  scene,
  camera,
  width: window.innerWidth,
  height: window.innerHeight,
  groundReflector: null,
  selects: [],
});
ssrPass.thickness = 0.03;
ssrPass.maxDistance = 180;
ssrPass.opacity = 0.48;
composer.addPass(ssrPass);
const bloomPass = new UnrealBloomPass(
  new THREE.Vector2(window.innerWidth, window.innerHeight),
  0.28,
  0.45,
  0.88
);
composer.addPass(bloomPass);
composer.addPass(new OutputPass());

const hud = new FlightHUD(pfdCanvas);
const audio = new FlightAudio();
const aircraft = createAircraft(scene);

// Game State
let phase: GamePhase = 'menu';
let selectedScenarioIndex = 0;
let currentScenario: ScenarioConfig = SCENARIOS[0];
let env: AirportEnvironment | null = null;
let state: AircraftState = createInitialState(currentScenario);
let cameraMode: CameraMode = 'chase';
let ultraGfx = false;
let cameraShake = 0;
let orbitYaw = 0.45;
let orbitPitch = 0.22;
let isDraggingOrbit = false;

const inputs: ControlInputs = {
  pitchUp: false,
  pitchDown: false,
  rollLeft: false,
  rollRight: false,
  yawLeft: false,
  yawRight: false,
  throttleUp: false,
  throttleDown: false,
  brakes: false,
  stickX: 0,
  stickY: 0,
};

function loadScenario(idx: number): void {
  selectedScenarioIndex = ((idx % SCENARIOS.length) + SCENARIOS.length) % SCENARIOS.length;
  currentScenario = SCENARIOS[selectedScenarioIndex];

  if (env) env.dispose();
  env = createEnvironment(renderer, scene, currentScenario);
  ssrPass.selects = env.ssrTargets;

  state = createInitialState(currentScenario);
  audio.resetCallouts();

  scenarioBadge.textContent = currentScenario.name.toUpperCase();
  const dirLabel = currentScenario.windDirDeg === 0 ? 'HEAD' : currentScenario.windDirDeg > 0 ? 'R-XWIND' : 'L-XWIND';
  windBadge.textContent = `WIND: ${dirLabel} ${currentScenario.windSpeedKnots} KT`;
}

function startFlight(): void {
  audio.init();
  loadScenario(selectedScenarioIndex);
  phase = 'flying';
  menuOverlay.classList.add('hidden');
  pauseOverlay.classList.add('hidden');
  scoreOverlay.classList.add('hidden');
  hudLayer.classList.remove('hidden');
}

function showMenu(): void {
  phase = 'menu';
  hudLayer.classList.add('hidden');
  pauseOverlay.classList.add('hidden');
  scoreOverlay.classList.add('hidden');
  menuOverlay.classList.remove('hidden');
}

function togglePause(): void {
  if (phase === 'flying') {
    phase = 'paused';
    pauseOverlay.classList.remove('hidden');
  } else if (phase === 'paused') {
    phase = 'flying';
    pauseOverlay.classList.add('hidden');
  }
}

function showScorecard(result: LandingResult): void {
  phase = 'ended';
  hudLayer.classList.add('hidden');
  scoreOverlay.classList.remove('hidden');

  const gradeEl = document.getElementById('score-grade') as HTMLDivElement;
  const titleEl = document.getElementById('score-title') as HTMLHeadingElement;
  const subEl = document.getElementById('score-subtitle') as HTMLParagraphElement;
  const metricsEl = document.getElementById('metrics-grid') as HTMLDivElement;

  gradeEl.textContent = result.grade;
  gradeEl.className = `grade-badge ${result.grade === 'F' ? 'grade-f' : result.grade === 'C' ? 'grade-c' : ''}`;

  titleEl.textContent = result.success
    ? result.grade === 'S'
      ? 'BUTTER LANDING!'
      : 'LANDING COMPLETE'
    : 'HARD IMPACT / CRASH';
  subEl.textContent = result.reason;

  const zoneQuality =
    result.touchdownDistanceFromThresholdM >= 150 && result.touchdownDistanceFromThresholdM <= 550
      ? 'ON TARGET'
      : result.touchdownDistanceFromThresholdM < 150
        ? 'EARLY'
        : 'LONG';

  metricsEl.innerHTML = `
    <div class="metric-box">
      <div class="metric-label">TOUCHDOWN RATE</div>
      <div class="metric-value">-${result.touchdownFpm} fpm</div>
    </div>
    <div class="metric-box">
      <div class="metric-label">CENTERLINE OFFSET</div>
      <div class="metric-value">${result.centerlineOffsetM.toFixed(1)} m</div>
    </div>
    <div class="metric-box">
      <div class="metric-label">TOUCHDOWN ZONE</div>
      <div class="metric-value">${Math.round(result.touchdownDistanceFromThresholdM)} m (${zoneQuality})</div>
    </div>
    <div class="metric-box">
      <div class="metric-label">TOUCHDOWN SPEED</div>
      <div class="metric-value">${result.touchdownSpeedKts} KT</div>
    </div>
  `;
}

// Build Scenario Cards
function renderScenarioCards(): void {
  scenarioGrid.innerHTML = '';
  SCENARIOS.forEach((sc, idx) => {
    const card = document.createElement('button');
    card.className = `scenario-card ${idx === selectedScenarioIndex ? 'selected' : ''}`;
    card.innerHTML = `
      <div class="scenario-title">
        <span>${sc.name}</span>
        <span class="scenario-diff">${sc.difficulty}</span>
      </div>
      <div class="scenario-desc">${sc.description}</div>
    `;
    card.addEventListener('click', () => {
      selectedScenarioIndex = idx;
      renderScenarioCards();
      loadScenario(idx);
    });
    scenarioGrid.appendChild(card);
  });
}

// Keyboard Controls
window.addEventListener('keydown', (e) => {
  const code = e.code;
  if (code === 'KeyW' || code === 'ArrowUp') inputs.pitchDown = true; // Push stick forward = nose down
  if (code === 'KeyS' || code === 'ArrowDown') inputs.pitchUp = true; // Pull stick back = nose up
  if (code === 'KeyA' || code === 'ArrowLeft') inputs.rollLeft = true;
  if (code === 'KeyD' || code === 'ArrowRight') inputs.rollRight = true;
  if (code === 'KeyQ') inputs.yawLeft = true;
  if (code === 'KeyE') inputs.yawRight = true;
  if (code === 'ShiftLeft' || code === 'ShiftRight') inputs.throttleUp = true;
  if (code === 'ControlLeft' || code === 'ControlRight') inputs.throttleDown = true;
  if (code === 'Space') {
    inputs.brakes = true;
    if (phase === 'flying') e.preventDefault();
  }

  if (phase !== 'flying') {
    if (code === 'KeyP' && phase === 'paused') togglePause();
    return;
  }

  if (code === 'KeyF') {
    state.flapsIndex = (state.flapsIndex + 1) % 4;
    audio.playMechanicalClick();
  } else if (code === 'KeyG') {
    state.gearDown = !state.gearDown;
    audio.playMechanicalClick();
  } else if (code === 'KeyB') {
    state.spoilersDeployed = !state.spoilersDeployed;
    audio.playMechanicalClick();
  } else if (code === 'KeyR') {
    state.reverseThrust = !state.reverseThrust;
    audio.playMechanicalClick();
  } else if (code === 'KeyC') {
    const modes: CameraMode[] = ['chase', 'cockpit', 'tower', 'orbit'];
    cameraMode = modes[(modes.indexOf(cameraMode) + 1) % modes.length];
    cameraBadge.textContent = `CAM: ${cameraMode.toUpperCase()} [C]`;
  } else if (code === 'KeyP' || code === 'Escape') {
    togglePause();
  }
});

window.addEventListener('keyup', (e) => {
  const code = e.code;
  if (code === 'KeyW' || code === 'ArrowUp') inputs.pitchDown = false;
  if (code === 'KeyS' || code === 'ArrowDown') inputs.pitchUp = false;
  if (code === 'KeyA' || code === 'ArrowLeft') inputs.rollLeft = false;
  if (code === 'KeyD' || code === 'ArrowRight') inputs.rollRight = false;
  if (code === 'KeyQ') inputs.yawLeft = false;
  if (code === 'KeyE') inputs.yawRight = false;
  if (code === 'ShiftLeft' || code === 'ShiftRight') inputs.throttleUp = false;
  if (code === 'ControlLeft' || code === 'ControlRight') inputs.throttleDown = false;
  if (code === 'Space') inputs.brakes = false;
});

// Orbit mouse drag
window.addEventListener('mousedown', () => {
  if (phase === 'flying' && cameraMode === 'orbit') isDraggingOrbit = true;
});
window.addEventListener('mouseup', () => {
  isDraggingOrbit = false;
});
window.addEventListener('mousemove', (e) => {
  if (isDraggingOrbit) {
    orbitYaw -= e.movementX * 0.006;
    orbitPitch = THREE.MathUtils.clamp(orbitPitch + e.movementY * 0.005, -0.25, 1.1);
  }
});

// Buttons
startBtn.addEventListener('click', startFlight);

blenderFileInput.addEventListener('change', async () => {
  const file = blenderFileInput.files?.[0];
  if (!file) return;
  const url = URL.createObjectURL(file);
  blenderStatus.textContent = 'Loading Blender model...';
  try {
    await aircraft.loadBlenderModel(url);
    blenderStatus.textContent = `Loaded: ${file.name}`;
  } catch (err) {
    console.error(err);
    blenderStatus.textContent = 'Failed to load .glb/.gltf';
  } finally {
    URL.revokeObjectURL(url);
  }
});
gfxBtn.addEventListener('click', () => {
  ultraGfx = !ultraGfx;
  gfxBtn.textContent = ultraGfx ? 'GFX: ULTRA' : 'GFX: SMOOTH';
});
pauseBtn.addEventListener('click', togglePause);
resumeBtn.addEventListener('click', togglePause);
restartBtn.addEventListener('click', startFlight);
menuBtn.addEventListener('click', showMenu);
retryBtn.addEventListener('click', startFlight);
nextBtn.addEventListener('click', () => {
  selectedScenarioIndex = (selectedScenarioIndex + 1) % SCENARIOS.length;
  renderScenarioCards();
  startFlight();
});
scoreMenuBtn.addEventListener('click', showMenu);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  ssrPass.setSize(window.innerWidth, window.innerHeight);
  bloomPass.setSize(window.innerWidth, window.innerHeight);
  hud.resize();
});

// Touch / Phone Controls (Multi-touch Pointer Events)
const joystickBase = document.getElementById('joystick-base') as HTMLDivElement;
const joystickKnob = document.getElementById('joystick-knob') as HTMLDivElement;
const throttleTrack = document.getElementById('throttle-track') as HTMLDivElement;
const throttleFill = document.getElementById('throttle-fill') as HTMLDivElement;
const throttleThumb = document.getElementById('throttle-thumb') as HTMLDivElement;
const throttleTouchVal = document.getElementById('throttle-touch-val') as HTMLDivElement;

let joystickPointerId: number | null = null;
let throttlePointerId: number | null = null;

function updateJoystickFromPointer(clientX: number, clientY: number): void {
  const rect = joystickBase.getBoundingClientRect();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const maxR = rect.width / 2 - 22;

  let dx = clientX - cx;
  let dy = clientY - cy;
  const dist = Math.hypot(dx, dy);
  if (dist > maxR) {
    dx = (dx / dist) * maxR;
    dy = (dy / dist) * maxR;
  }

  joystickKnob.style.transform = `translate(${dx}px, ${dy}px)`;
  // Right = +roll, Pull down (dy > 0) = +pitchUp (nose up), Push up (dy < 0) = -pitch (nose down)
  inputs.stickX = dx / maxR;
  inputs.stickY = dy / maxR;
}

function resetJoystick(): void {
  joystickPointerId = null;
  joystickKnob.style.transform = 'translate(0px, 0px)';
  inputs.stickX = 0;
  inputs.stickY = 0;
}

joystickBase.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  joystickPointerId = e.pointerId;
  joystickBase.setPointerCapture(e.pointerId);
  updateJoystickFromPointer(e.clientX, e.clientY);
});

joystickBase.addEventListener('pointermove', (e) => {
  if (e.pointerId === joystickPointerId) {
    updateJoystickFromPointer(e.clientX, e.clientY);
  }
});

joystickBase.addEventListener('pointerup', (e) => {
  if (e.pointerId === joystickPointerId) resetJoystick();
});
joystickBase.addEventListener('pointercancel', (e) => {
  if (e.pointerId === joystickPointerId) resetJoystick();
});

function updateThrottleFromPointer(clientY: number): void {
  const rect = throttleTrack.getBoundingClientRect();
  const ratio = THREE.MathUtils.clamp((rect.bottom - clientY) / rect.height, 0, 1);
  state.throttle = ratio;
}

throttleTrack.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  throttlePointerId = e.pointerId;
  throttleTrack.setPointerCapture(e.pointerId);
  updateThrottleFromPointer(e.clientY);
});

throttleTrack.addEventListener('pointermove', (e) => {
  if (e.pointerId === throttlePointerId) {
    updateThrottleFromPointer(e.clientY);
  }
});

throttleTrack.addEventListener('pointerup', (e) => {
  if (e.pointerId === throttlePointerId) throttlePointerId = null;
});
throttleTrack.addEventListener('pointercancel', (e) => {
  if (e.pointerId === throttlePointerId) throttlePointerId = null;
});

function bindHoldButton(id: string, onChange: (active: boolean) => void): void {
  const btn = document.getElementById(id) as HTMLButtonElement;
  const set = (active: boolean) => {
    onChange(active);
    btn.classList.toggle('pressed', active);
  };
  btn.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    btn.setPointerCapture(e.pointerId);
    set(true);
  });
  btn.addEventListener('pointerup', () => set(false));
  btn.addEventListener('pointercancel', () => set(false));
}

bindHoldButton('touch-brake', (v) => { inputs.brakes = v; });
bindHoldButton('touch-yaw-l', (v) => { inputs.yawLeft = v; });
bindHoldButton('touch-yaw-r', (v) => { inputs.yawRight = v; });

document.getElementById('touch-flaps')?.addEventListener('click', () => {
  if (phase !== 'flying') return;
  state.flapsIndex = (state.flapsIndex + 1) % 4;
  audio.playMechanicalClick();
});
document.getElementById('touch-gear')?.addEventListener('click', () => {
  if (phase !== 'flying') return;
  state.gearDown = !state.gearDown;
  audio.playMechanicalClick();
});
document.getElementById('touch-spoilers')?.addEventListener('click', () => {
  if (phase !== 'flying') return;
  state.spoilersDeployed = !state.spoilersDeployed;
  audio.playMechanicalClick();
});
document.getElementById('touch-rev')?.addEventListener('click', () => {
  if (phase !== 'flying') return;
  state.reverseThrust = !state.reverseThrust;
  audio.playMechanicalClick();
});
document.getElementById('touch-cam')?.addEventListener('click', () => {
  const modes: CameraMode[] = ['chase', 'cockpit', 'tower', 'orbit'];
  cameraMode = modes[(modes.indexOf(cameraMode) + 1) % modes.length];
  cameraBadge.textContent = `CAM: ${cameraMode.toUpperCase()} [C]`;
});

// Camera Update Helper
const camTargetPos = new THREE.Vector3();
const camLookAt = new THREE.Vector3();

function updateCamera(time: number, dt: number): void {
  const aircraftPos = new THREE.Vector3(state.x, state.y, state.z);

  if (phase === 'menu') {
    // Cinematic slow orbit around the gleaming jet in the background
    const angle = time * 0.18;
    camera.position.set(
      aircraftPos.x + Math.sin(angle) * 26,
      aircraftPos.y + 6.5,
      aircraftPos.z + Math.cos(angle) * 26
    );
    camera.lookAt(aircraftPos);
    return;
  }

  if (cameraMode === 'chase') {
    const yawQuat = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), state.yaw);
    const offset = new THREE.Vector3(0, 5.2, 23).applyQuaternion(yawQuat);
    camTargetPos.copy(aircraftPos).add(offset);
    camera.position.lerp(camTargetPos, Math.min(1, dt * 8));
    if (cameraShake > 0.001) {
      camera.position.x += (Math.random() - 0.5) * cameraShake;
      camera.position.y += (Math.random() - 0.5) * cameraShake;
    }
    camLookAt.copy(aircraftPos).add(new THREE.Vector3(0, 1.2, -14).applyQuaternion(yawQuat));
    camera.lookAt(camLookAt);
  } else if (cameraMode === 'cockpit') {
    aircraft.cockpitCameraAnchor.getWorldPosition(camTargetPos);
    camera.position.copy(camTargetPos);
    if (cameraShake > 0.001) {
      camera.position.x += (Math.random() - 0.5) * cameraShake * 0.35;
      camera.position.y += (Math.random() - 0.5) * cameraShake * 0.35;
    }
    const euler = new THREE.Euler(state.pitch, state.yaw, state.roll, 'YXZ');
    const fwd = new THREE.Vector3(0, -0.05, -1).applyEuler(euler);
    const up = new THREE.Vector3(0, 1, 0).applyEuler(euler);
    camera.up.copy(up);
    camera.lookAt(camTargetPos.clone().add(fwd.multiplyScalar(100)));
    return;
  } else if (cameraMode === 'tower') {
    camera.up.set(0, 1, 0);
    camera.position.set(165, 58, -1100);
    camera.lookAt(aircraftPos);
    return;
  } else if (cameraMode === 'orbit') {
    camera.up.set(0, 1, 0);
    const dist = 28;
    camera.position.set(
      aircraftPos.x + Math.sin(orbitYaw) * Math.cos(orbitPitch) * dist,
      aircraftPos.y + Math.sin(orbitPitch) * dist + 2,
      aircraftPos.z + Math.cos(orbitYaw) * Math.cos(orbitPitch) * dist
    );
    camera.lookAt(aircraftPos);
    return;
  }
  camera.up.set(0, 1, 0);
}

// Initialize
renderScenarioCards();
loadScenario(0);

// Main Loop
let lastTime = performance.now();
function animate(now: number): void {
  requestAnimationFrame(animate);
  const dt = Math.min(0.05, (now - lastTime) / 1000);
  lastTime = now;
  const time = now / 1000;

  if (phase === 'flying') {
    const result = stepPhysics(state, inputs, currentScenario, dt, time, (hard) => {
      audio.playTouchdown(hard);
      cameraShake = hard ? 0.85 : 0.32;
    });

    const targetShake =
      (state.stallWarning ? 0.14 : 0) +
      (state.onGround && state.airspeedKts > 35 ? 0.06 + (state.brakesActive ? 0.09 : 0) : 0);
    cameraShake = Math.max(targetShake, cameraShake * (1 - Math.min(1, dt * 6)));

    if (result) {
      if (!result.success) audio.playCrash();
      showScorecard(result);
    }

    hud.render(state);
    const thrPct = Math.round(state.throttle * 100);
    throttleFill.style.height = `${thrPct}%`;
    throttleThumb.style.bottom = `calc(${thrPct}% - 9px)`;
    throttleTouchVal.textContent = `THR ${thrPct}%`;
    audio.update(
      state.engineRpm,
      state.airspeedKts,
      state.altitudeAglM * 3.28084,
      state.reverseThrust,
      state.stallWarning,
      state.pullUpWarning,
      true
    );
  } else {
    audio.update(0, 0, 1000, false, false, false, false);
  }

  aircraft.update(state, dt, time);
  if (env) env.update(time, new THREE.Vector3(state.x, state.y, state.z));
  updateCamera(time, dt);

  if (ultraGfx) {
    composer.render();
  } else {
    renderer.render(scene, camera);
  }
}

requestAnimationFrame(animate);
