import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { ParticleSystem } from './particles';
import { AircraftState } from './types';

export interface AircraftModel {
  root: THREE.Group;
  cockpitCameraAnchor: THREE.Object3D;
  loadBlenderModel: (url: string) => Promise<void>;
  update: (state: AircraftState, dt: number, time: number) => void;
}

function createPanelNormalMap(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const h = new Float32Array(size * size);

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const seamX = x % 64 < 2 ? -0.6 : 0;
      const seamY = y % 64 < 2 ? -0.6 : 0;
      const nearSeam = (x % 64 === 5 || y % 64 === 5) && x % 16 === 8 && y % 16 === 8;
      h[y * size + x] = seamX + seamY + (nearSeam ? 0.35 : 0);
    }
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const xm = (x - 1 + size) % size;
      const xp = (x + 1) % size;
      const ym = (y - 1 + size) % size;
      const yp = (y + 1) % size;
      const dx = (h[y * size + xp] - h[y * size + xm]) * 1.4;
      const dy = (h[yp * size + x] - h[ym * size + x]) * 1.4;
      const nx = -dx;
      const ny = -dy;
      const nz = 1;
      const len = Math.hypot(nx, ny, nz);
      const idx = (y * size + x) * 4;
      data[idx] = Math.round(((nx / len) * 0.5 + 0.5) * 255);
      data[idx + 1] = Math.round(((ny / len) * 0.5 + 0.5) * 255);
      data[idx + 2] = Math.round(((nz / len) * 0.5 + 0.5) * 255);
      data[idx + 3] = 255;
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(4, 4);
  tex.anisotropy = 8;
  return tex;
}

export function createAircraft(scene: THREE.Scene): AircraftModel {
  const root = new THREE.Group();
  const proceduralGroup = new THREE.Group();
  root.add(proceduralGroup);
  let blenderGroup: THREE.Group | null = null;
  const gltfLoader = new GLTFLoader();

  const panelNormalMap = createPanelNormalMap();

  // Balanced PBR (Physically Based Rendering) aircraft materials
  const fuselageMat = new THREE.MeshPhysicalMaterial({
    color: 0xeef2f6,
    normalMap: panelNormalMap,
    normalScale: new THREE.Vector2(0.45, 0.45),
    metalness: 0.32,
    roughness: 0.38,
    clearcoat: 0.35,
    clearcoatRoughness: 0.25,
    envMapIntensity: 0.9,
  });

  const chromeMat = new THREE.MeshPhysicalMaterial({
    color: 0xcbd5e1,
    normalMap: panelNormalMap,
    normalScale: new THREE.Vector2(0.35, 0.35),
    metalness: 0.85,
    roughness: 0.28,
    envMapIntensity: 1.0,
  });

  const accentMat = new THREE.MeshPhysicalMaterial({
    color: 0x0ea5e9,
    metalness: 0.38,
    roughness: 0.35,
    clearcoat: 0.3,
    clearcoatRoughness: 0.22,
    envMapIntensity: 0.85,
  });

  const darkMetalMat = new THREE.MeshStandardMaterial({
    color: 0x1e2530,
    metalness: 0.65,
    roughness: 0.45,
    envMapIntensity: 0.75,
  });

  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x121417,
    roughness: 0.9,
    metalness: 0.02,
  });

  const canopyMat = new THREE.MeshPhysicalMaterial({
    color: 0x132b44,
    metalness: 0.15,
    roughness: 0.12,
    ior: 1.5,
    reflectivity: 0.8,
    transparent: true,
    opacity: 0.8,
    envMapIntensity: 1.1,
  });

  // Sculpted aerodynamic fuselage via LatheGeometry (aligned along -Z forward)
  const fuselageProfile = [
    new THREE.Vector2(0.0, -11.0),
    new THREE.Vector2(0.28, -10.6),
    new THREE.Vector2(0.65, -9.8),
    new THREE.Vector2(0.98, -8.5),
    new THREE.Vector2(1.16, -6.8),
    new THREE.Vector2(1.18, -3.5),
    new THREE.Vector2(1.18, 3.8),
    new THREE.Vector2(1.06, 6.8),
    new THREE.Vector2(0.75, 9.4),
    new THREE.Vector2(0.32, 11.4),
    new THREE.Vector2(0.0, 12.1),
  ];
  const fuselageGeo = new THREE.LatheGeometry(fuselageProfile, 28);
  fuselageGeo.rotateX(Math.PI / 2);
  const body = new THREE.Mesh(fuselageGeo, fuselageMat);
  body.castShadow = true;
  proceduralGroup.add(body);

  // Airline livery cheatline stripe along fuselage
  const stripe = new THREE.Mesh(
    new THREE.CylinderGeometry(1.195, 1.195, 11.8, 24, 1, true, -0.18, 0.36),
    accentMat
  );
  stripe.rotation.x = Math.PI / 2;
  stripe.rotation.z = Math.PI / 2;
  stripe.position.z = -0.3;
  proceduralGroup.add(stripe);

  // Passenger cabin windows along both sides
  const windowGeo = new THREE.BoxGeometry(0.06, 0.22, 0.34);
  const windowMat = new THREE.MeshBasicMaterial({ color: 0x0f172a });
  for (let i = 0; i < 14; i++) {
    const wz = -4.8 + i * 0.72;
    for (const side of [-1, 1]) {
      const win = new THREE.Mesh(windowGeo, windowMat);
      win.position.set(side * 1.17, 0.28, wz);
      proceduralGroup.add(win);
    }
  }

  // Cockpit Canopy & 3D Flight-Deck Glare-Shield + MFD Screens
  const canopy = new THREE.Mesh(new THREE.SphereGeometry(1.04, 24, 16), canopyMat);
  canopy.scale.set(0.92, 0.66, 2.2);
  canopy.position.set(0, 0.74, -6.5);
  proceduralGroup.add(canopy);

  const glareShield = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.22, 0.65), darkMetalMat);
  glareShield.position.set(0, 0.78, -7.25);
  proceduralGroup.add(glareShield);

  const mfdMat = new THREE.MeshBasicMaterial({ color: 0x0ea5e9 });
  for (const mx of [-0.36, 0, 0.36]) {
    const mfd = new THREE.Mesh(new THREE.PlaneGeometry(0.26, 0.2), mfdMat);
    mfd.position.set(mx, 0.76, -6.92);
    mfd.rotation.x = -0.35;
    proceduralGroup.add(mfd);
  }

  // Cockpit camera anchor
  const cockpitCameraAnchor = new THREE.Object3D();
  cockpitCameraAnchor.position.set(0, 1.08, -6.35);
  root.add(cockpitCameraAnchor);

  // Main Swept Wings
  const wingShape = new THREE.Shape();
  wingShape.moveTo(0, 0);
  wingShape.lineTo(8.8, 3.2);
  wingShape.lineTo(8.8, 4.6);
  wingShape.lineTo(0, 3.6);
  wingShape.closePath();

  const extrudeSettings = { depth: 0.22, bevelEnabled: true, bevelThickness: 0.05, bevelSize: 0.05, bevelSegments: 2 };
  const wingGeo = new THREE.ExtrudeGeometry(wingShape, extrudeSettings);
  wingGeo.rotateX(Math.PI / 2);

  const rightWing = new THREE.Mesh(wingGeo, fuselageMat);
  rightWing.position.set(0.7, -0.2, -1.6);
  rightWing.castShadow = true;
  proceduralGroup.add(rightWing);

  const leftWing = rightWing.clone();
  leftWing.scale.x = -1;
  leftWing.position.set(-0.7, -0.2, -1.6);
  proceduralGroup.add(leftWing);

  // Winglets
  for (const side of [-1, 1]) {
    const winglet = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.25, 1.2), accentMat);
    winglet.position.set(side * 9.55, 0.35, 2.3);
    winglet.rotation.z = side * -0.22;
    winglet.castShadow = true;
    proceduralGroup.add(winglet);
  }

  // Animated Flaps & Ailerons & Spoilers
  const leftFlap = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.1, 0.75), chromeMat);
  leftFlap.position.set(-3.3, -0.35, 2.35);
  leftFlap.rotation.y = 0.24;
  proceduralGroup.add(leftFlap);

  const rightFlap = new THREE.Mesh(new THREE.BoxGeometry(3.4, 0.1, 0.75), chromeMat);
  rightFlap.position.set(3.3, -0.35, 2.35);
  rightFlap.rotation.y = -0.24;
  proceduralGroup.add(rightFlap);

  const leftAileron = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.09, 0.55), accentMat);
  leftAileron.position.set(-6.8, -0.32, 3.1);
  leftAileron.rotation.y = 0.24;
  proceduralGroup.add(leftAileron);

  const rightAileron = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.09, 0.55), accentMat);
  rightAileron.position.set(6.8, -0.32, 3.1);
  rightAileron.rotation.y = -0.24;
  proceduralGroup.add(rightAileron);

  const leftSpoiler = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.06, 0.55), darkMetalMat);
  leftSpoiler.position.set(-3.5, -0.08, 1.5);
  leftSpoiler.rotation.y = 0.24;
  proceduralGroup.add(leftSpoiler);

  const rightSpoiler = new THREE.Mesh(new THREE.BoxGeometry(2.4, 0.06, 0.55), darkMetalMat);
  rightSpoiler.position.set(3.5, -0.08, 1.5);
  rightSpoiler.rotation.y = -0.24;
  proceduralGroup.add(rightSpoiler);

  // Vertical Stabilizer & Rudder
  const vTail = new THREE.Mesh(new THREE.BoxGeometry(0.18, 3.4, 2.8), accentMat);
  vTail.position.set(0, 1.85, 8.2);
  vTail.rotation.x = 0.36;
  vTail.castShadow = true;
  proceduralGroup.add(vTail);

  const rudder = new THREE.Mesh(new THREE.BoxGeometry(0.14, 2.8, 0.85), fuselageMat);
  rudder.position.set(0, 1.9, 9.75);
  rudder.rotation.x = 0.36;
  proceduralGroup.add(rudder);

  // Horizontal Stabilizers & Elevators
  const hTail = new THREE.Mesh(new THREE.BoxGeometry(6.6, 0.14, 1.7), fuselageMat);
  hTail.position.set(0, 0.45, 8.8);
  hTail.castShadow = true;
  proceduralGroup.add(hTail);

  const elevator = new THREE.Mesh(new THREE.BoxGeometry(6.2, 0.1, 0.55), chromeMat);
  elevator.position.set(0, 0.45, 9.8);
  proceduralGroup.add(elevator);

  // Twin Wing-mounted Jet Engines with Spinning Turbine Fans & Glowing Exhausts
  const exhaustGlowMats: THREE.MeshBasicMaterial[] = [];
  const turbineFans: THREE.Group[] = [];
  for (const side of [-1, 1]) {
    const nacelle = new THREE.Mesh(new THREE.CylinderGeometry(0.58, 0.5, 3.5, 22), chromeMat);
    nacelle.rotation.x = Math.PI / 2;
    nacelle.position.set(side * 2.9, -0.75, -0.2);
    nacelle.castShadow = true;
    proceduralGroup.add(nacelle);

    const intake = new THREE.Mesh(new THREE.TorusGeometry(0.54, 0.075, 10, 22), chromeMat);
    intake.position.set(side * 2.9, -0.75, -1.95);
    proceduralGroup.add(intake);

    const fanGroup = new THREE.Group();
    fanGroup.position.set(side * 2.9, -0.75, -1.8);
    const spinner = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.35, 12), darkMetalMat);
    spinner.rotation.x = -Math.PI / 2;
    fanGroup.add(spinner);
    for (let b = 0; b < 10; b++) {
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.46, 0.03), darkMetalMat);
      const ang = (b / 10) * Math.PI * 2;
      blade.position.set(Math.cos(ang) * 0.25, Math.sin(ang) * 0.25, 0);
      blade.rotation.z = ang + 0.3;
      fanGroup.add(blade);
    }
    proceduralGroup.add(fanGroup);
    turbineFans.push(fanGroup);

    const glowMat = new THREE.MeshBasicMaterial({ color: 0x38bdf8 });
    exhaustGlowMats.push(glowMat);
    const exhaust = new THREE.Mesh(new THREE.CircleGeometry(0.42, 16), glowMat);
    exhaust.position.set(side * 2.9, -0.75, 1.56);
    proceduralGroup.add(exhaust);
  }

  // Retractable Landing Gear (Nose + Twin-Wheel Main Bogies)
  const makeGear = (x: number, z: number, wheelRadius: number, twinWheels: boolean) => {
    const pivot = new THREE.Group();
    pivot.position.set(x, -0.9, z);
    const strut = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.08, 1.35, 10), chromeMat);
    strut.position.y = -0.68;
    pivot.add(strut);

    if (twinWheels) {
      for (const wx of [-0.22, 0.22]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.24, 16), tireMat);
        wheel.rotation.z = Math.PI / 2;
        wheel.position.set(wx, -1.35, 0);
        pivot.add(wheel);
      }
    } else {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(wheelRadius, wheelRadius, 0.28, 16), tireMat);
      wheel.rotation.z = Math.PI / 2;
      wheel.position.y = -1.35;
      pivot.add(wheel);
    }
    proceduralGroup.add(pivot);
    return pivot;
  };

  const noseGear = makeGear(0, -6.4, 0.34, false);
  const leftGear = makeGear(-2.2, 0.9, 0.42, true);
  const rightGear = makeGear(2.2, 0.9, 0.42, true);

  // Navigation, Strobe & Landing Lights
  const leftNav = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), new THREE.MeshBasicMaterial({ color: 0xff2222 }));
  leftNav.position.set(-9.55, -0.1, 2.5);
  proceduralGroup.add(leftNav);

  const rightNav = new THREE.Mesh(new THREE.SphereGeometry(0.16, 8, 8), new THREE.MeshBasicMaterial({ color: 0x10ff70 }));
  rightNav.position.set(9.55, -0.1, 2.5);
  proceduralGroup.add(rightNav);

  const strobeMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const tailStrobe = new THREE.Mesh(new THREE.SphereGeometry(0.2, 8, 8), strobeMat);
  tailStrobe.position.set(0, 3.5, 9.1);
  proceduralGroup.add(tailStrobe);

  const landingSpot = new THREE.SpotLight(0xfff6e0, 12, 320, Math.PI / 7, 0.45, 1.2);
  landingSpot.position.set(0, -1.1, -6.5);
  landingSpot.target.position.set(0, -8, -80);
  root.add(landingSpot);
  root.add(landingSpot.target);

  // GPU Points Particle System (Jet Exhaust, Wingtip Contrails, Tire Smoke)
  const particles = new ParticleSystem(scene);
  let wasOnGround = false;
  let emitTimer = 0;

  scene.add(root);

  // Enable shadow casting & self-shadowing across all aircraft parts
  proceduralGroup.traverse((obj) => {
    if ((obj as THREE.Mesh).isMesh) {
      obj.castShadow = true;
      obj.receiveShadow = true;
    }
  });

  const update = (state: AircraftState, dt: number, time: number) => {
    root.position.set(state.x, state.y, state.z);
    root.rotation.order = 'YXZ';
    root.rotation.set(state.pitch, state.yaw, state.roll);

    // Control surfaces
    leftFlap.rotation.x = state.flapAngle * 0.58;
    rightFlap.rotation.x = state.flapAngle * 0.58;

    leftAileron.rotation.x = -state.aileronDeflect * 0.42;
    rightAileron.rotation.x = state.aileronDeflect * 0.42;

    elevator.rotation.x = state.elevatorDeflect * 0.4;
    rudder.rotation.y = state.rudderDeflect * 0.42;

    leftSpoiler.rotation.x = -state.spoilerDeploy * 0.85;
    rightSpoiler.rotation.x = -state.spoilerDeploy * 0.85;

    // Retractable landing gear + suspension compression
    const retractAngle = (1 - state.gearDeploy) * (Math.PI * 0.48);
    noseGear.rotation.x = retractAngle;
    leftGear.rotation.z = -retractAngle;
    rightGear.rotation.z = retractAngle;

    const compY = -0.9 + state.gearCompression * 0.28;
    noseGear.position.y = compY;
    leftGear.position.y = compY;
    rightGear.position.y = compY;

    landingSpot.intensity = state.gearDeploy > 0.7 ? 14 : 0;

    // Engine glow intensity & turbine fan rotation
    const glowColor = state.reverseThrust ? 0xff9f43 : 0x38bdf8;
    for (const gm of exhaustGlowMats) {
      gm.color.setHex(glowColor).multiplyScalar(0.35 + state.engineRpm * 1.4);
    }
    for (const fan of turbineFans) {
      fan.rotation.z += dt * (8 + state.engineRpm * 38);
    }

    // Strobe blink
    const strobeOn = (time % 1.2) < 0.09;
    strobeMat.color.setHex(strobeOn ? 0xffffff : 0x334155);

    // GPU Particle Emissions: Touchdown tire smoke, jet exhaust, & wingtip contrails
    const quat = root.quaternion;
    const worldPos = (lx: number, ly: number, lz: number) =>
      new THREE.Vector3(lx, ly, lz).applyQuaternion(quat).add(root.position);

    if (state.onGround && !wasOnGround && state.gearDeploy > 0.7) {
      for (let i = 0; i < 18; i++) {
        particles.emit(
          worldPos(-2.2, -2.1, 0.9),
          new THREE.Vector3((Math.random() - 0.5) * 4, 1.5 + Math.random() * 2.2, (Math.random() - 0.5) * 3),
          0xe2e8f0,
          1.25
        );
        particles.emit(
          worldPos(2.2, -2.1, 0.9),
          new THREE.Vector3((Math.random() - 0.5) * 4, 1.5 + Math.random() * 2.2, (Math.random() - 0.5) * 3),
          0xe2e8f0,
          1.25
        );
      }
    }
    wasOnGround = state.onGround;

    emitTimer += dt;
    if (emitTimer >= 0.03) {
      emitTimer = 0;

      // Jet exhaust plume
      if (state.engineRpm > 0.25) {
        const exhaustColor = state.reverseThrust && state.onGround ? 0xff9f43 : 0x7dd3fc;
        const backVel = new THREE.Vector3(0, 0, 22 * state.engineRpm).applyQuaternion(quat);
        for (const side of [-1, 1]) {
          particles.emit(worldPos(side * 2.9, -0.75, 1.7), backVel, exhaustColor, 0.28);
        }
      }

      // Wingtip condensation contrails at high speed or high AoA/flaps
      if (!state.onGround && (state.airspeedKts > 120 || state.aoaDeg > 8 || state.flapsIndex > 0)) {
        const trailVel = new THREE.Vector3((Math.random() - 0.5) * 0.5, 0.2, 2);
        for (const side of [-1, 1]) {
          particles.emit(worldPos(side * 9.55, 0.35, 2.5), trailVel, 0xf1f5f9, 0.85);
        }
      }

      // Heavy braking tire smoke on runway
      if (state.onGround && state.brakesActive && state.airspeedKts > 25) {
        for (const side of [-1, 1]) {
          particles.emit(
            worldPos(side * 2.2, -2.1, 0.9),
            new THREE.Vector3((Math.random() - 0.5) * 2, 1.2, 1),
            0xcbd5e1,
            0.55
          );
        }
      }
    }

    particles.update(dt);
  };

  const loadBlenderModel = async (url: string): Promise<void> => {
    const gltf = await gltfLoader.loadAsync(url);
    if (blenderGroup) {
      root.remove(blenderGroup);
    }

    const model = gltf.scene;
    model.traverse((obj) => {
      if ((obj as THREE.Mesh).isMesh) {
        const mesh = obj as THREE.Mesh;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        const mat = mesh.material as THREE.MeshStandardMaterial;
        if (mat && 'envMapIntensity' in mat) {
          mat.envMapIntensity = 0.9;
        }
      }
    });

    // Auto-scale and center Blender model to ~19m wingspan/length
    const box = new THREE.Box3().setFromObject(model);
    const size = new THREE.Vector3();
    const center = new THREE.Vector3();
    box.getSize(size);
    box.getCenter(center);

    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const scale = 19.5 / maxDim;
    model.scale.setScalar(scale);
    model.position.set(-center.x * scale, -center.y * scale, -center.z * scale);

    blenderGroup = new THREE.Group();
    blenderGroup.add(model);
    root.add(blenderGroup);
    proceduralGroup.visible = false;
  };

  return { root, cockpitCameraAnchor, loadBlenderModel, update };
}
