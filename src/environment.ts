import * as THREE from 'three';
import { LightProbeGenerator } from 'three/examples/jsm/lights/LightProbeGenerator.js';
import { ScenarioConfig } from './types';

export const RUNWAY_LENGTH = 2400; // z from 0 (threshold) to -2400 (end)
export const RUNWAY_WIDTH = 48;
export const PAPI_Z = -300; // touchdown aiming point

export interface AirportEnvironment {
  group: THREE.Group;
  sunLight: THREE.DirectionalLight;
  hemiLight: THREE.HemisphereLight;
  envMap: THREE.Texture;
  ssrTargets: THREE.Mesh[];
  update: (time: number, aircraftPos: THREE.Vector3) => void;
  dispose: () => void;
}

function createNormalMapFromHeight(
  width: number,
  height: number,
  heightFn: (x: number, y: number) => number,
  strength = 1.5
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(width, height);
  const data = img.data;

  const hGrid = new Float32Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      hGrid[y * width + x] = heightFn(x, y);
    }
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const xm = (x - 1 + width) % width;
      const xp = (x + 1) % width;
      const ym = (y - 1 + height) % height;
      const yp = (y + 1) % height;

      const dx = (hGrid[y * width + xp] - hGrid[y * width + xm]) * strength;
      const dy = (hGrid[yp * width + x] - hGrid[ym * width + x]) * strength;
      const nx = -dx;
      const ny = -dy;
      const nz = 1.0;
      const len = Math.hypot(nx, ny, nz);

      const idx = (y * width + x) * 4;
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
  tex.anisotropy = 4;
  return tex;
}

function createCloudPuffTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = (x / size) * 2 - 1;
      const ny = (y / size) * 2 - 1;
      const dist = Math.hypot(nx, ny);
      const base = Math.max(0, 1 - dist);
      const wisp =
        0.78 +
        0.22 *
          Math.sin(nx * 5.2 + ny * 3.7) *
          Math.cos(ny * 6.1 - nx * 4.3);
      const alpha = Math.pow(base, 1.7) * wisp;
      const idx = (y * size + x) * 4;
      data[idx] = 255;
      data[idx + 1] = 255;
      data[idx + 2] = 255;
      data[idx + 3] = Math.max(0, Math.min(255, Math.round(alpha * 255)));
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createRunwayTextures(wetness: number): {
  map: THREE.CanvasTexture;
  roughnessMap: THREE.CanvasTexture;
  normalMap: THREE.CanvasTexture;
} {
  const width = 1024;
  const height = 4096;

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = width;
  colorCanvas.height = height;
  const ctx = colorCanvas.getContext('2d')!;

  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = width;
  roughCanvas.height = height;
  const rctx = roughCanvas.getContext('2d')!;

  // Base asphalt
  ctx.fillStyle = '#252930';
  ctx.fillRect(0, 0, width, height);

  // Base roughness (lower = shinier)
  const baseRough = Math.round(210 - wetness * 155);
  rctx.fillStyle = `rgb(${baseRough},${baseRough},${baseRough})`;
  rctx.fillRect(0, 0, width, height);

  // Subtle asphalt grain & wet patches
  for (let i = 0; i < 6000; i++) {
    const x = Math.random() * width;
    const y = Math.random() * height;
    const v = 30 + Math.random() * 22;
    ctx.fillStyle = `rgba(${v},${v + 2},${v + 5},0.35)`;
    ctx.fillRect(x, y, 2 + Math.random() * 4, 2 + Math.random() * 8);
  }

  if (wetness > 0.25) {
    for (let i = 0; i < 90; i++) {
      const px = Math.random() * width;
      const py = Math.random() * height;
      const rx = 25 + Math.random() * 85;
      const ry = 60 + Math.random() * 260;
      const grad = rctx.createRadialGradient(px, py, 4, px, py, Math.max(rx, ry));
      const puddleVal = Math.max(12, Math.round(35 - wetness * 25));
      grad.addColorStop(0, `rgba(${puddleVal},${puddleVal},${puddleVal},0.85)`);
      grad.addColorStop(1, `rgba(${baseRough},${baseRough},${baseRough},0)`);
      rctx.fillStyle = grad;
      rctx.beginPath();
      rctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      rctx.fill();
    }
  }

  // Rubber tire marks in touchdown zone (near bottom = threshold z=0, y=height in canvas)
  // Note: Three.js PlaneGeometry UV y=0 is bottom (z=0 threshold), y=1 is top (z=-2400).
  // In canvas, y=height is bottom (UV v=0), y=0 is top (UV v=1).
  const toCanvasY = (distFromThresholdM: number) =>
    height - (distFromThresholdM / RUNWAY_LENGTH) * height;

  // Skid marks
  for (let i = 0; i < 45; i++) {
    const sx = width * 0.5 + (Math.random() - 0.5) * 140;
    const sy = toCanvasY(180 + Math.random() * 420);
    const len = 80 + Math.random() * 190;
    ctx.fillStyle = 'rgba(12, 13, 16, 0.42)';
    ctx.fillRect(sx - 4, sy - len, 8, len);
  }

  // Markings in crisp off-white
  ctx.fillStyle = '#e8edf2';

  // Side stripes
  ctx.fillRect(36, 0, 18, height);
  ctx.fillRect(width - 54, 0, 18, height);

  // Threshold piano keys (near z=0 and z=-2400)
  const drawThreshold = (yStart: number, dir: number) => {
    const keyCount = 12;
    const totalW = width - 140;
    const step = totalW / keyCount;
    for (let i = 0; i < keyCount; i++) {
      ctx.fillRect(70 + i * step + 8, yStart, step - 16, dir * 130);
    }
  };
  drawThreshold(height - 25, -1);
  drawThreshold(25, 1);

  // Runway number "28" near threshold
  ctx.save();
  ctx.fillStyle = '#eef2f6';
  ctx.font = 'bold 150px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('28', width / 2, toCanvasY(165));
  ctx.restore();

  // Centerline dashes
  for (let m = 220; m < RUNWAY_LENGTH - 180; m += 70) {
    const cy = toCanvasY(m);
    ctx.fillRect(width / 2 - 10, cy - 55, 20, 55);
  }

  // Aiming point blocks (at 300m)
  const aimY = toCanvasY(300);
  ctx.fillRect(width / 2 - 175, aimY - 90, 55, 90);
  ctx.fillRect(width / 2 + 120, aimY - 90, 55, 90);

  // Touchdown zone bars
  for (const dist of [150, 450, 600, 750]) {
    const ty = toCanvasY(dist);
    for (let b = 0; b < 2; b++) {
      ctx.fillRect(width / 2 - 150 + b * 24, ty - 45, 14, 45);
      ctx.fillRect(width / 2 + 136 - b * 24, ty - 45, 14, 45);
    }
  }

  const map = new THREE.CanvasTexture(colorCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 4;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.anisotropy = 4;

  // Tiling asphalt aggregate + concrete joint normal map
  const normalMap = createNormalMapFromHeight(
    256,
    256,
    (x, y) => {
      const grain = Math.sin(x * 0.7) * Math.cos(y * 0.7) * 0.15 + (Math.sin(x * 12.9898 + y * 78.233) * 43758.5453 % 1) * 0.35;
      const seam = y % 64 < 2 || x % 128 < 2 ? -0.45 : 0;
      return grain + seam;
    },
    1.8
  );
  normalMap.repeat.set(8, 180);

  return { map, roughnessMap, normalMap };
}

function buildSkyEnvMap(
  renderer: THREE.WebGLRenderer,
  scenario: ScenarioConfig,
  sunDir: THREE.Vector3
): THREE.Texture {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const skyScene = new THREE.Scene();

  const skyGeo = new THREE.SphereGeometry(500, 32, 24);
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    uniforms: {
      topColor: { value: new THREE.Color(scenario.skyTopColor) },
      horizonColor: { value: new THREE.Color(scenario.skyHorizonColor) },
      sunDir: { value: sunDir.clone().normalize() },
      sunColor: { value: new THREE.Color(scenario.isNight ? 0x6088cc : 0xfff1d0) },
      isNight: { value: scenario.isNight ? 1.0 : 0.0 },
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      uniform float isNight;
      varying vec3 vWorldPos;
      void main() {
        vec3 dir = normalize(vWorldPos);
        float h = clamp(dir.y, 0.0, 1.0);
        vec3 col = mix(horizonColor, topColor, pow(h, 0.55));
        float sunAmt = max(dot(dir, sunDir), 0.0);
        float halo = pow(sunAmt, 14.0) * (1.0 - isNight * 0.75);
        float disc = smoothstep(0.9985, 0.9996, sunAmt) * (1.0 - isNight * 0.85);
        col += sunColor * (halo * 0.9 + disc * 10.0);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });

  skyScene.add(new THREE.Mesh(skyGeo, skyMat));
  const envRT = pmrem.fromScene(skyScene, 0.015);
  pmrem.dispose();
  skyGeo.dispose();
  skyMat.dispose();
  return envRT.texture;
}

export function createEnvironment(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  scenario: ScenarioConfig
): AirportEnvironment {
  const group = new THREE.Group();

  const elevRad = THREE.MathUtils.degToRad(scenario.sunElevationDeg);
  const azimRad = THREE.MathUtils.degToRad(scenario.sunAzimuthDeg);
  const sunDir = new THREE.Vector3(
    Math.cos(elevRad) * Math.sin(azimRad),
    Math.sin(elevRad),
    Math.cos(elevRad) * Math.cos(azimRad)
  ).normalize();

  // Real-time HDRI-like environment map for full-shine PBR reflections
  const envMap = buildSkyEnvMap(renderer, scenario, sunDir);
  scene.environment = envMap;
  scene.fog = new THREE.FogExp2(scenario.fogColor, scenario.fogDensity);

  // Visible sky dome
  const skyDomeGeo = new THREE.SphereGeometry(8500, 32, 24);
  const skyDomeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color(scenario.skyTopColor) },
      horizonColor: { value: new THREE.Color(scenario.skyHorizonColor) },
      sunDir: { value: sunDir },
      sunColor: { value: new THREE.Color(scenario.isNight ? 0x6c8fd4 : 0xffe9c2) },
      isNight: { value: scenario.isNight ? 1.0 : 0.0 },
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 horizonColor;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      uniform float isNight;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        float h = clamp(d.y, 0.0, 1.0);
        vec3 col = mix(horizonColor, topColor, pow(h, 0.52));
        float s = max(dot(d, sunDir), 0.0);
        col += sunColor * (pow(s, 18.0) * 0.65 + smoothstep(0.9992, 0.99985, s) * 4.0) * (1.0 - isNight * 0.85);
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  group.add(new THREE.Mesh(skyDomeGeo, skyDomeMat));

  // Lights + Global Illumination (GI)
  const hemiLight = new THREE.HemisphereLight(
    scenario.isNight ? 0x243b66 : 0xb9dcff,
    scenario.isNight ? 0x0a101a : 0x4b5545,
    scenario.isNight ? 0.6 : 1.05
  );
  group.add(hemiLight);

  // Indirect Ground-Bounce GI Fill Light (simulates sunlight bouncing off tarmac & ocean onto aircraft belly)
  const bounceLight = new THREE.DirectionalLight(
    scenario.isNight ? 0x1e2e4a : scenario.sunElevationDeg < 15 ? 0xd99b72 : 0x9ec0d9,
    scenario.isNight ? 0.25 : 0.62
  );
  bounceLight.position.set(0, -300, 120);
  bounceLight.castShadow = false;
  group.add(bounceLight);

  // Spherical Harmonics LightProbe for real-time diffuse Global Illumination
  const giCubeRT = new THREE.WebGLCubeRenderTarget(64, {
    type: THREE.HalfFloatType,
    generateMipmaps: true,
    minFilter: THREE.LinearMipmapLinearFilter,
  });
  const giCubeCam = new THREE.CubeCamera(1, 9000, giCubeRT);
  giCubeCam.position.set(0, 12, -200);
  const lightProbe = new THREE.LightProbe();
  lightProbe.intensity = scenario.isNight ? 0.7 : 1.15;
  group.add(lightProbe);
  let giBaked = false;

  const sunLight = new THREE.DirectionalLight(
    scenario.isNight ? 0x7aa2ff : scenario.sunElevationDeg < 15 ? 0xffcb8c : 0xfff8eb,
    scenario.isNight ? 0.75 : 3.2
  );
  sunLight.position.copy(sunDir).multiplyScalar(1400);
  sunLight.castShadow = true;
  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 50;
  sunLight.shadow.camera.far = 3500;
  const d = 120;
  sunLight.shadow.camera.left = -d;
  sunLight.shadow.camera.right = d;
  sunLight.shadow.camera.top = d;
  sunLight.shadow.camera.bottom = -d;
  sunLight.shadow.bias = -0.0003;
  sunLight.shadow.normalBias = 0.04;
  sunLight.shadow.radius = 1.5;
  group.add(sunLight);
  group.add(sunLight.target);

  // PBR Ocean Water with animated wave normal map
  const oceanNormalMap = createNormalMapFromHeight(
    256,
    256,
    (x, y) => {
      const u = (x / 256) * Math.PI * 2;
      const v = (y / 256) * Math.PI * 2;
      return (
        Math.sin(u * 3 + v * 2) * 0.35 +
        Math.cos(u * 5 - v * 4) * 0.22 +
        Math.sin(u * 9 + v * 7) * 0.12
      );
    },
    1.6
  );
  oceanNormalMap.repeat.set(55, 55);

  const oceanGeo = new THREE.PlaneGeometry(18000, 18000);
  const oceanMat = new THREE.MeshPhysicalMaterial({
    color: scenario.isNight ? 0x061224 : 0x0d3b5c,
    normalMap: oceanNormalMap,
    normalScale: new THREE.Vector2(0.75, 0.75),
    roughness: 0.34,
    metalness: 0.12,
    clearcoat: 0.35,
    clearcoatRoughness: 0.28,
    envMapIntensity: 0.85,
  });
  const ocean = new THREE.Mesh(oceanGeo, oceanMat);
  ocean.rotation.x = -Math.PI / 2;
  ocean.position.y = -2.2;
  ocean.receiveShadow = true;
  group.add(ocean);

  // Airport Island / Ground
  const groundGeo = new THREE.BoxGeometry(1100, 2.2, 3400);
  const groundMat = new THREE.MeshStandardMaterial({
    color: scenario.isNight ? 0x101816 : 0x2f462d,
    roughness: 0.94,
    metalness: 0.0,
  });
  const ground = new THREE.Mesh(groundGeo, groundMat);
  ground.position.set(0, -1.11, -1250);
  ground.receiveShadow = true;
  group.add(ground);

  // PBR Asphalt Runway with Normal Map
  const { map: runwayMap, roughnessMap: runwayRough, normalMap: runwayNormal } = createRunwayTextures(scenario.runwayWetness * 0.45);
  const runwayGeo = new THREE.PlaneGeometry(RUNWAY_WIDTH, RUNWAY_LENGTH);
  const runwayMat = new THREE.MeshStandardMaterial({
    map: runwayMap,
    roughnessMap: runwayRough,
    normalMap: runwayNormal,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.86,
    metalness: 0.08,
    envMapIntensity: 0.65,
  });
  const runway = new THREE.Mesh(runwayGeo, runwayMat);
  runway.rotation.x = -Math.PI / 2;
  runway.position.set(0, 0.03, -RUNWAY_LENGTH / 2);
  runway.receiveShadow = true;
  group.add(runway);

  // Taxiway & Apron
  const taxiMat = new THREE.MeshStandardMaterial({ color: 0x272c33, roughness: 0.82 });
  const taxiway = new THREE.Mesh(new THREE.PlaneGeometry(24, 2200), taxiMat);
  taxiway.rotation.x = -Math.PI / 2;
  taxiway.position.set(95, 0.02, -1200);
  taxiway.receiveShadow = true;
  group.add(taxiway);

  const apron = new THREE.Mesh(new THREE.PlaneGeometry(240, 480), taxiMat);
  apron.rotation.x = -Math.PI / 2;
  apron.position.set(220, 0.02, -1350);
  apron.receiveShadow = true;
  group.add(apron);

  // Control Tower & Hangars
  const buildingMat = new THREE.MeshPhysicalMaterial({
    color: 0xd0d8e2,
    roughness: 0.35,
    metalness: 0.3,
    clearcoat: 0.4,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x38bdf8,
    emissive: scenario.isNight ? 0x164e63 : 0x000000,
    emissiveIntensity: 0.8,
    roughness: 0.08,
    metalness: 0.9,
    clearcoat: 1.0,
  });

  const towerShaft = new THREE.Mesh(new THREE.CylinderGeometry(5, 7, 52, 12), buildingMat);
  towerShaft.position.set(165, 26, -1100);
  towerShaft.castShadow = true;
  group.add(towerShaft);

  const towerCab = new THREE.Mesh(new THREE.CylinderGeometry(11, 8, 9, 12), glassMat);
  towerCab.position.set(165, 55, -1100);
  group.add(towerCab);

  const towerRoof = new THREE.Mesh(new THREE.CylinderGeometry(12, 12, 2, 12), buildingMat);
  towerRoof.position.set(165, 60.5, -1100);
  group.add(towerRoof);

  for (let i = 0; i < 3; i++) {
    const hangar = new THREE.Mesh(new THREE.BoxGeometry(75, 22, 95), buildingMat);
    hangar.position.set(290, 11, -1200 - i * 140);
    hangar.castShadow = true;
    hangar.receiveShadow = true;
    group.add(hangar);
  }

  // Instanced Runway Edge Lights + Threshold Lights (GPU InstancedMesh)
  const lightGeo = new THREE.SphereGeometry(0.42, 8, 8);
  const dummy = new THREE.Object3D();

  const whiteEdgePositions: [number, number, number][] = [];
  const amberEdgePositions: [number, number, number][] = [];
  for (let z = 0; z >= -RUNWAY_LENGTH; z -= 60) {
    for (const side of [-1, 1]) {
      const pos: [number, number, number] = [side * (RUNWAY_WIDTH / 2 + 1.5), 0.45, z];
      if (z < -RUNWAY_LENGTH + 500) amberEdgePositions.push(pos);
      else whiteEdgePositions.push(pos);
    }
  }

  const addInstancedSpheres = (positions: [number, number, number][], colorHex: number) => {
    const inst = new THREE.InstancedMesh(lightGeo, new THREE.MeshBasicMaterial({ color: colorHex }), positions.length);
    positions.forEach(([x, y, z], i) => {
      dummy.position.set(x, y, z);
      dummy.scale.setScalar(1);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.instanceMatrix.needsUpdate = true;
    group.add(inst);
  };

  addInstancedSpheres(whiteEdgePositions, 0xfff3d1);
  addInstancedSpheres(amberEdgePositions, 0xffaa22);

  const greenThreshPositions: [number, number, number][] = [];
  const redEndPositions: [number, number, number][] = [];
  for (let x = -RUNWAY_WIDTH / 2 + 3; x <= RUNWAY_WIDTH / 2 - 3; x += 6) {
    greenThreshPositions.push([x, 0.38, 1]);
    redEndPositions.push([x, 0.38, -RUNWAY_LENGTH - 1]);
  }
  addInstancedSpheres(greenThreshPositions, 0x10ff70);
  addInstancedSpheres(redEndPositions, 0xff2a2a);

  // Approach Lighting System (ALS) sequenced flashers + instanced side lights
  const alsLights: THREE.Mesh[] = [];
  const alsSidePositions: [number, number, number][] = [];
  for (let i = 1; i <= 14; i++) {
    const zPos = i * 55;
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.65, 8, 8), mat);
    bulb.position.set(0, 1.1, zPos);
    group.add(bulb);
    alsLights.push(bulb);

    if (i <= 6) {
      for (const ox of [-4, 4]) {
        alsSidePositions.push([ox, 0.9, zPos]);
      }
    }
  }
  addInstancedSpheres(alsSidePositions, 0xfff3d1);

  // Working 4-light PAPI (Precision Approach Path Indicator) at left side of PAPI_Z
  const papiLights: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; thresholdDeg: number }[] = [];
  const papiThresholds = [3.5, 3.17, 2.83, 2.5]; // outer to inner
  for (let i = 0; i < 4; i++) {
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.85, 10, 10), mat);
    bulb.position.set(-RUNWAY_WIDTH / 2 - 12 - i * 4.5, 1.3, PAPI_Z);
    group.add(bulb);
    papiLights.push({ mesh: bulb, mat, thresholdDeg: papiThresholds[i] });
  }

  // Instanced Coastal Hills (1 draw call)
  const hillMat = new THREE.MeshStandardMaterial({
    color: scenario.isNight ? 0x0d1522 : 0x243b30,
    roughness: 0.95,
  });
  const hillGeo = new THREE.ConeGeometry(500, 160, 7);
  const instHills = new THREE.InstancedMesh(hillGeo, hillMat, 16);
  for (let i = 0; i < 16; i++) {
    const angle = (i / 16) * Math.PI * 2;
    const dist = 3200 + (i % 3) * 650;
    const scaleXZ = 0.85 + (i % 3) * 0.35;
    const scaleY = 0.7 + (i % 4) * 0.42;
    dummy.position.set(Math.cos(angle) * dist, (160 * scaleY) / 2 - 6, -1200 + Math.sin(angle) * dist);
    dummy.scale.set(scaleXZ, scaleY, scaleXZ);
    dummy.rotation.set(0, i * 0.5, 0);
    dummy.updateMatrix();
    instHills.setMatrixAt(i, dummy.matrix);
  }
  instHills.instanceMatrix.needsUpdate = true;
  group.add(instHills);

  // Instanced Airport Perimeter Trees (1 draw call for 120 trees)
  const treeCount = 120;
  const treeGeo = new THREE.ConeGeometry(5.5, 18, 6);
  const treeMat = new THREE.MeshStandardMaterial({
    color: scenario.isNight ? 0x0d1f16 : 0x1e4628,
    roughness: 0.9,
  });
  const instTrees = new THREE.InstancedMesh(treeGeo, treeMat, treeCount);
  instTrees.castShadow = false;
  for (let i = 0; i < treeCount; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const tx = side * (160 + ((i * 37) % 320));
    const tz = -200 - ((i * 97) % 2400);
    const s = 0.75 + ((i * 19) % 10) * 0.06;
    dummy.position.set(tx, 9 * s, tz);
    dummy.scale.setScalar(s);
    dummy.rotation.set(0, i * 0.7, 0);
    dummy.updateMatrix();
    instTrees.setMatrixAt(i, dummy.matrix);
  }
  instTrees.instanceMatrix.needsUpdate = true;
  group.add(instTrees);

  // Volumetric 3D Cloud Clusters (1 InstancedMesh draw call, multi-layered soft puffs)
  const cloudPuffTex = createCloudPuffTexture();
  const cloudClusterCount = 24;
  const puffsPerCluster = 5;
  const totalPuffs = cloudClusterCount * puffsPerCluster;

  const cloudGeo = new THREE.PlaneGeometry(1, 1);
  const cloudMat = new THREE.MeshLambertMaterial({
    map: cloudPuffTex,
    transparent: true,
    opacity: scenario.isNight ? 0.32 : 0.62,
    depthWrite: false,
    side: THREE.DoubleSide,
  });

  const instClouds = new THREE.InstancedMesh(cloudGeo, cloudMat, totalPuffs);
  const topColor = new THREE.Color(scenario.isNight ? 0x26354d : scenario.sunElevationDeg < 15 ? 0xffdfb8 : 0xffffff);
  const bottomColor = new THREE.Color(scenario.isNight ? 0x101828 : scenario.sunElevationDeg < 15 ? 0x9d7578 : 0xaec4db);
  const puffColor = new THREE.Color();

  interface CloudPuffData {
    baseX: number;
    baseY: number;
    baseZ: number;
    scaleX: number;
    scaleY: number;
    rotY: number;
  }
  const cloudPuffs: CloudPuffData[] = [];

  let puffIdx = 0;
  for (let c = 0; c < cloudClusterCount; c++) {
    const cx = ((c * 733) % 7600) - 3800;
    const cy = 290 + ((c * 137) % 420);
    const cz = -4200 + ((c * 911) % 7600);

    for (let p = 0; p < puffsPerCluster; p++) {
      const ox = Math.sin(p * 1.9 + c) * 140;
      const oy = (p / puffsPerCluster - 0.35) * 65;
      const oz = Math.cos(p * 2.3 + c) * 140;
      const sx = 240 + ((p * 47 + c * 29) % 180);
      const sy = 120 + ((p * 31 + c * 17) % 90);
      const ry = (p * 0.85 + c * 0.4) % Math.PI;

      cloudPuffs.push({
        baseX: cx + ox,
        baseY: cy + oy,
        baseZ: cz + oz,
        scaleX: sx,
        scaleY: sy,
        rotY: ry,
      });

      const heightT = Math.max(0, Math.min(1, (oy + 30) / 70));
      puffColor.copy(bottomColor).lerp(topColor, heightT);
      instClouds.setColorAt(puffIdx, puffColor);

      dummy.position.set(cx + ox, cy + oy, cz + oz);
      dummy.scale.set(sx, sy, 1);
      dummy.rotation.set(0, ry, 0);
      dummy.updateMatrix();
      instClouds.setMatrixAt(puffIdx, dummy.matrix);
      puffIdx++;
    }
  }
  instClouds.instanceMatrix.needsUpdate = true;
  if (instClouds.instanceColor) instClouds.instanceColor.needsUpdate = true;
  group.add(instClouds);

  scene.add(group);

  let lastCloudUpdate = -1;
  const update = (time: number, aircraftPos: THREE.Vector3) => {
    // Bake Spherical Harmonics LightProbe GI once scene & sky are attached
    if (!giBaked) {
      giBaked = true;
      giCubeCam.update(renderer, scene);
      void LightProbeGenerator.fromCubeRenderTarget(renderer, giCubeRT).then((bakedProbe) => {
        lightProbe.sh.copy(bakedProbe.sh);
      });
    }

    // Animate ocean wave normal map
    oceanNormalMap.offset.set(time * 0.015, time * 0.01);

    // Gentle volumetric cloud wind drift (throttled to ~15 Hz for 60 FPS performance)
    if (time - lastCloudUpdate > 0.065) {
      lastCloudUpdate = time;
      const windDriftX = -Math.sin(THREE.MathUtils.degToRad(scenario.windDirDeg)) * scenario.windSpeedKnots * 0.25 * time;
      const windDriftZ = Math.cos(THREE.MathUtils.degToRad(scenario.windDirDeg)) * scenario.windSpeedKnots * 0.25 * time;
      for (let i = 0; i < cloudPuffs.length; i++) {
        const cp = cloudPuffs[i];
        const wx = ((((cp.baseX + windDriftX + 3800) % 7600) + 7600) % 7600) - 3800;
        const wz = ((((cp.baseZ + windDriftZ + 4200) % 7600) + 7600) % 7600) - 4200;
        dummy.position.set(wx, cp.baseY, wz);
        dummy.scale.set(cp.scaleX, cp.scaleY, 1);
        dummy.rotation.set(0, Math.atan2(aircraftPos.x - wx, aircraftPos.z - wz), 0);
        dummy.updateMatrix();
        instClouds.setMatrixAt(i, dummy.matrix);
      }
      instClouds.instanceMatrix.needsUpdate = true;
    }

    // Keep crisp shadow frustum centered near aircraft
    sunLight.position.set(
      aircraftPos.x + sunDir.x * 750,
      Math.max(90, aircraftPos.y + sunDir.y * 750),
      aircraftPos.z + sunDir.z * 750
    );
    sunLight.target.position.set(aircraftPos.x, Math.max(0, aircraftPos.y * 0.25), aircraftPos.z - 25);
    sunLight.target.updateMatrixWorld();

    // Update PAPI lights based on glide slope angle to PAPI_Z
    const distToPapi = Math.max(10, aircraftPos.z - PAPI_Z);
    const glideDeg = THREE.MathUtils.radToDeg(Math.atan2(aircraftPos.y, distToPapi));
    for (const p of papiLights) {
      // If aircraft is above threshold -> white, below -> red
      const isWhite = glideDeg >= p.thresholdDeg;
      p.mat.color.setHex(isWhite ? 0xffffff : 0xff2222);
    }

    // Sequenced ALS rabbit flasher running toward threshold
    const activeIdx = Math.floor((time * 16) % alsLights.length);
    for (let i = 0; i < alsLights.length; i++) {
      const idxFromFar = alsLights.length - 1 - i;
      const mat = alsLights[i].material as THREE.MeshBasicMaterial;
      if (idxFromFar === activeIdx) {
        mat.color.setHex(0xffffff);
      } else {
        mat.color.setHex(0x667788);
      }
    }
  };

  const dispose = () => {
    scene.remove(group);
    envMap.dispose();
    giCubeRT.dispose();
    runwayMap.dispose();
    runwayRough.dispose();
    runwayNormal.dispose();
    oceanNormalMap.dispose();
    cloudPuffTex.dispose();
  };

  return { group, sunLight, hemiLight, envMap, ssrTargets: [runway, ocean], update, dispose };
}
