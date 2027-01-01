import * as THREE from 'three';
import { LightProbeGenerator } from 'three/examples/jsm/lights/LightProbeGenerator.js';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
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

// Deterministic 2D hash & FBM noise for realistic terrain
function hash2D(x: number, y: number): number {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise2D(x: number, y: number): number {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2D(ix, iy);
  const b = hash2D(ix + 1, iy);
  const c = hash2D(ix, iy + 1);
  const d = hash2D(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2D(x: number, y: number, octaves = 4): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < octaves; i++) {
    val += amp * valueNoise2D(x * freq, y * freq);
    freq *= 2.05;
    amp *= 0.5;
  }
  return val;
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
      const wisp = 0.78 + 0.22 * Math.sin(nx * 5.2 + ny * 3.7) * Math.cos(ny * 6.1 - nx * 4.3);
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

function createFoliageTreeTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  ctx.clearRect(0, 0, size, size);

  // Trunk & main branches
  ctx.strokeStyle = '#3b2b1d';
  ctx.lineWidth = 12;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(size / 2, size - 4);
  ctx.lineTo(size / 2, size * 0.42);
  ctx.stroke();

  ctx.lineWidth = 6;
  for (const [bx, by] of [
    [size * 0.34, size * 0.48],
    [size * 0.66, size * 0.45],
    [size * 0.38, size * 0.32],
    [size * 0.62, size * 0.3],
  ]) {
    ctx.beginPath();
    ctx.moveTo(size / 2, size * 0.54);
    ctx.lineTo(bx, by);
    ctx.stroke();
  }

  // Organic leaf clusters
  const greens = ['#264222', '#2f5228', '#3c6330', '#1f371c', '#4a7038'];
  for (let i = 0; i < 95; i++) {
    const angle = hash2D(i, 1.3) * Math.PI * 2;
    const rad = Math.sqrt(hash2D(i, 4.7)) * 74;
    const lx = size / 2 + Math.cos(angle) * rad;
    const ly = size * 0.38 + Math.sin(angle) * rad * 0.88;
    const r = 12 + hash2D(i, 9.1) * 16;
    ctx.fillStyle = greens[i % greens.length];
    ctx.beginPath();
    ctx.arc(lx, ly, r, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createGrassTexture(isNight: boolean): { map: THREE.CanvasTexture; normalMap: THREE.CanvasTexture } {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const macro = fbm2D(x * 0.025, y * 0.025, 3);
      const blade = valueNoise2D(x * 0.35, y * 0.35);
      const mow = Math.sin((x / size) * Math.PI * 8) * 0.05;
      const t = THREE.MathUtils.clamp(macro * 0.65 + blade * 0.35 + mow, 0, 1);

      const idx = (y * size + x) * 4;
      if (isNight) {
        data[idx] = Math.round(12 + t * 10);
        data[idx + 1] = Math.round(20 + t * 14);
        data[idx + 2] = Math.round(14 + t * 9);
      } else {
        data[idx] = Math.round(38 + t * 34);
        data[idx + 1] = Math.round(62 + t * 42);
        data[idx + 2] = Math.round(28 + t * 22);
      }
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);

  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = THREE.RepeatWrapping;
  map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(32, 96);
  map.anisotropy = 8;

  const normalMap = createNormalMapFromHeight(
    256,
    256,
    (x, y) => valueNoise2D(x * 0.45, y * 0.45) * 0.7,
    1.4
  );
  normalMap.repeat.set(32, 96);

  return { map, normalMap };
}

function createTerrainDetailTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const img = ctx.createImageData(size, size);
  const data = img.data;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = fbm2D(x * 0.08, y * 0.08, 3);
      const shade = Math.round(175 + n * 80);
      const idx = (y * size + x) * 4;
      data[idx] = shade;
      data[idx + 1] = shade;
      data[idx + 2] = shade;
      data[idx + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(90, 90);
  tex.anisotropy = 4;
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

  ctx.fillStyle = '#262a31';
  ctx.fillRect(0, 0, width, height);

  const baseRough = Math.round(215 - wetness * 145);
  rctx.fillStyle = `rgb(${baseRough},${baseRough},${baseRough})`;
  rctx.fillRect(0, 0, width, height);

  // Smooth weathered asphalt & centerline wear gradient (no harsh pixel noise)
  const centerWear = ctx.createLinearGradient(width * 0.25, 0, width * 0.75, 0);
  centerWear.addColorStop(0, 'rgba(20, 22, 26, 0)');
  centerWear.addColorStop(0.5, 'rgba(18, 20, 24, 0.38)');
  centerWear.addColorStop(1, 'rgba(20, 22, 26, 0)');
  ctx.fillStyle = centerWear;
  ctx.fillRect(0, 0, width, height);

  if (wetness > 0.2) {
    for (let i = 0; i < 80; i++) {
      const px = hash2D(i, 11.2) * width;
      const py = hash2D(i, 13.4) * height;
      const rx = 25 + hash2D(i, 15.6) * 85;
      const ry = 60 + hash2D(i, 17.8) * 260;
      const grad = rctx.createRadialGradient(px, py, 4, px, py, Math.max(rx, ry));
      const puddleVal = Math.max(18, Math.round(45 - wetness * 25));
      grad.addColorStop(0, `rgba(${puddleVal},${puddleVal},${puddleVal},0.85)`);
      grad.addColorStop(1, `rgba(${baseRough},${baseRough},${baseRough},0)`);
      rctx.fillStyle = grad;
      rctx.beginPath();
      rctx.ellipse(px, py, rx, ry, 0, 0, Math.PI * 2);
      rctx.fill();
    }
  }

  const toCanvasY = (distFromThresholdM: number) =>
    height - (distFromThresholdM / RUNWAY_LENGTH) * height;

  // Rubber tire marks in touchdown zone
  for (let i = 0; i < 65; i++) {
    const sx = width * 0.5 + (hash2D(i, 21.1) - 0.5) * 150;
    const sy = toCanvasY(160 + hash2D(i, 23.4) * 460);
    const len = 90 + hash2D(i, 25.8) * 210;
    ctx.fillStyle = 'rgba(10, 11, 14, 0.48)';
    ctx.fillRect(sx - 4, sy - len, 8, len);
  }

  // Runway markings
  ctx.fillStyle = '#e5eaef';
  ctx.fillRect(36, 0, 18, height);
  ctx.fillRect(width - 54, 0, 18, height);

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

  ctx.save();
  ctx.fillStyle = '#e9eef3';
  ctx.font = 'bold 150px Inter, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('28', width / 2, toCanvasY(165));
  ctx.restore();

  for (let m = 220; m < RUNWAY_LENGTH - 180; m += 70) {
    const cy = toCanvasY(m);
    ctx.fillRect(width / 2 - 10, cy - 55, 20, 55);
  }

  const aimY = toCanvasY(300);
  ctx.fillRect(width / 2 - 175, aimY - 90, 55, 90);
  ctx.fillRect(width / 2 + 120, aimY - 90, 55, 90);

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

  const normalMap = createNormalMapFromHeight(
    128,
    128,
    (x, y) => valueNoise2D(x * 0.35, y * 0.35) * 0.45,
    0.9
  );
  normalMap.repeat.set(12, 240);

  return { map, roughnessMap, normalMap };
}

function buildSkyAndEnvMap(
  renderer: THREE.WebGLRenderer,
  scenario: ScenarioConfig,
  sunDir: THREE.Vector3
): { sky: Sky; envMap: THREE.Texture } {
  const sky = new Sky();
  sky.scale.setScalar(16000);

  const uniforms = sky.material.uniforms;
  uniforms['turbidity'].value = scenario.isNight ? 1.5 : scenario.sunElevationDeg < 15 ? 4.5 : 2.8;
  uniforms['rayleigh'].value = scenario.isNight ? 0.25 : scenario.sunElevationDeg < 15 ? 1.9 : 1.1;
  uniforms['mieCoefficient'].value = scenario.isNight ? 0.001 : 0.003;
  uniforms['mieDirectionalG'].value = 0.78;
  uniforms['sunPosition'].value.copy(sunDir);

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const skyBakeScene = new THREE.Scene();
  const skyClone = new Sky();
  skyClone.scale.setScalar(500);
  skyClone.material.uniforms['turbidity'].value = uniforms['turbidity'].value;
  skyClone.material.uniforms['rayleigh'].value = uniforms['rayleigh'].value;
  skyClone.material.uniforms['mieCoefficient'].value = uniforms['mieCoefficient'].value;
  skyClone.material.uniforms['mieDirectionalG'].value = uniforms['mieDirectionalG'].value;
  skyClone.material.uniforms['sunPosition'].value.copy(sunDir);
  skyBakeScene.add(skyClone);

  const envRT = pmrem.fromScene(skyBakeScene, 0.02);
  pmrem.dispose();
  skyClone.geometry.dispose();
  skyClone.material.dispose();

  return { sky, envMap: envRT.texture };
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

  // Physical Atmospheric Sky + PMREM Environment Map
  const { sky, envMap } = buildSkyAndEnvMap(renderer, scenario, sunDir);
  group.add(sky);
  scene.environment = envMap;
  scene.fog = new THREE.FogExp2(scenario.fogColor, scenario.fogDensity);

  // Lights + Global Illumination (GI)
  const hemiLight = new THREE.HemisphereLight(
    scenario.isNight ? 0x243b66 : 0xb9dcff,
    scenario.isNight ? 0x0a101a : 0x4b5545,
    scenario.isNight ? 0.6 : 1.05
  );
  group.add(hemiLight);

  const bounceLight = new THREE.DirectionalLight(
    scenario.isNight ? 0x1e2e4a : scenario.sunElevationDeg < 15 ? 0xd99b72 : 0x9ec0d9,
    scenario.isNight ? 0.25 : 0.62
  );
  bounceLight.position.set(0, -300, 120);
  bounceLight.castShadow = false;
  group.add(bounceLight);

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
    scenario.isNight ? 0.75 : 3.1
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

  // Rich Deep-Blue Ocean with animated wave normal map (stays blue, never washes out white)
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
    1.8
  );
  oceanNormalMap.repeat.set(95, 95);

  const oceanGeo = new THREE.PlaneGeometry(18000, 18000);
  const oceanMat = new THREE.MeshStandardMaterial({
    color: scenario.isNight ? 0x061933 : 0x0c4a82,
    normalMap: oceanNormalMap,
    normalScale: new THREE.Vector2(0.85, 0.85),
    roughness: 0.42,
    metalness: 0.15,
    envMapIntensity: 0.28,
  });
  const water = new THREE.Mesh(oceanGeo, oceanMat);
  water.rotation.x = -Math.PI / 2;
  water.position.y = -2.2;
  water.receiveShadow = true;
  group.add(water);

  // Realistic Noise-Heightmap Coastal Terrain & Distant Mountains
  const { map: grassTex, normalMap: grassNormal } = createGrassTexture(scenario.isNight);
  const terrainGeo = new THREE.PlaneGeometry(11000, 11000, 128, 128);
  terrainGeo.rotateX(-Math.PI / 2);
  const posAttr = terrainGeo.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);
  const cSand = new THREE.Color(scenario.isNight ? 0x1b1f22 : 0xb8a682);
  const cGrass = new THREE.Color(scenario.isNight ? 0x111c16 : 0x364d2b);
  const cRock = new THREE.Color(scenario.isNight ? 0x1a1e26 : 0x575650);
  const cPeak = new THREE.Color(scenario.isNight ? 0x2a3342 : 0xc8cfd8);
  const tmpCol = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const vx = posAttr.getX(i);
    const vz = posAttr.getZ(i) - 1200;
    posAttr.setZ(i, vz);

    const distFromCenter = Math.hypot(vx * 1.15, (vz + 1200) * 0.55);
    const airportMask = THREE.MathUtils.smoothstep(distFromCenter, 950, 2200);
    const approachClear = vz > 250 && Math.abs(vx) < 1300 ? 0.08 : 1.0;

    const n = fbm2D((vx + 5000) * 0.00055, (vz + 5000) * 0.00055, 4);
    const ridge = Math.pow(n, 1.55) * 460 * airportMask * approachClear;
    const h = ridge - 5.5;
    posAttr.setY(i, h);

    if (h < 3) {
      tmpCol.copy(cSand);
    } else if (h < 75) {
      tmpCol.copy(cGrass).lerp(cRock, (h - 3) / 140);
    } else if (h < 220) {
      tmpCol.copy(cRock);
    } else {
      tmpCol.copy(cRock).lerp(cPeak, Math.min(1, (h - 220) / 110));
    }
    colors[i * 3] = tmpCol.r;
    colors[i * 3 + 1] = tmpCol.g;
    colors[i * 3 + 2] = tmpCol.b;
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();

  const terrainDetailTex = createTerrainDetailTexture();
  const terrainMat = new THREE.MeshStandardMaterial({
    map: terrainDetailTex,
    normalMap: grassNormal,
    normalScale: new THREE.Vector2(0.45, 0.45),
    vertexColors: true,
    roughness: 0.92,
    metalness: 0.02,
  });
  const terrain = new THREE.Mesh(terrainGeo, terrainMat);
  terrain.receiveShadow = true;
  group.add(terrain);

  // Airport Peninsula Ground with Crisp Grass/Earth Texture + Normal Map
  const groundGeo = new THREE.BoxGeometry(1080, 2.2, 3360);
  const groundMat = new THREE.MeshStandardMaterial({
    map: grassTex,
    normalMap: grassNormal,
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.92,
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
    normalScale: new THREE.Vector2(0.24, 0.24),
    roughness: 0.88,
    metalness: 0.06,
    envMapIntensity: 0.55,
  });
  const runway = new THREE.Mesh(runwayGeo, runwayMat);
  runway.rotation.x = -Math.PI / 2;
  runway.position.set(0, 0.03, -RUNWAY_LENGTH / 2);
  runway.receiveShadow = true;
  group.add(runway);

  // Taxiway & Apron
  const taxiMat = new THREE.MeshStandardMaterial({ color: 0x272c33, roughness: 0.86 });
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
    color: 0xcfd6df,
    roughness: 0.48,
    metalness: 0.2,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x38bdf8,
    emissive: scenario.isNight ? 0x164e63 : 0x000000,
    emissiveIntensity: 0.8,
    roughness: 0.12,
    metalness: 0.85,
  });

  const towerShaft = new THREE.Mesh(new THREE.CylinderGeometry(5, 7, 52, 16), buildingMat);
  towerShaft.position.set(165, 26, -1100);
  towerShaft.castShadow = true;
  group.add(towerShaft);

  const towerCab = new THREE.Mesh(new THREE.CylinderGeometry(11, 8, 9, 16), glassMat);
  towerCab.position.set(165, 55, -1100);
  group.add(towerCab);

  const towerRoof = new THREE.Mesh(new THREE.CylinderGeometry(12, 12, 2, 16), buildingMat);
  towerRoof.position.set(165, 60.5, -1100);
  group.add(towerRoof);

  for (let i = 0; i < 3; i++) {
    const hangar = new THREE.Mesh(new THREE.BoxGeometry(75, 22, 95), buildingMat);
    hangar.position.set(290, 11, -1200 - i * 140);
    hangar.castShadow = true;
    hangar.receiveShadow = true;
    group.add(hangar);
  }

  // Instanced Runway Edge Lights + Threshold Lights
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

  // Approach Lighting System (ALS) sequenced flashers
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

  // Working 4-light PAPI
  const papiLights: { mesh: THREE.Mesh; mat: THREE.MeshBasicMaterial; thresholdDeg: number }[] = [];
  const papiThresholds = [3.5, 3.17, 2.83, 2.5];
  for (let i = 0; i < 4; i++) {
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.85, 10, 10), mat);
    bulb.position.set(-RUNWAY_WIDTH / 2 - 12 - i * 4.5, 1.3, PAPI_Z);
    group.add(bulb);
    papiLights.push({ mesh: bulb, mat, thresholdDeg: papiThresholds[i] });
  }

  // Realistic Cross-Billboard Foliage Trees (InstancedMesh, replaces cartoon cones)
  const treeTex = createFoliageTreeTexture();
  const treeCount = 160;
  const treeGeo = new THREE.PlaneGeometry(14, 17);
  const treeMat = new THREE.MeshLambertMaterial({
    map: treeTex,
    alphaTest: 0.42,
    side: THREE.DoubleSide,
  });
  const instTrees = new THREE.InstancedMesh(treeGeo, treeMat, treeCount * 2);
  let tIdx = 0;
  for (let i = 0; i < treeCount; i++) {
    const side = i % 2 === 0 ? -1 : 1;
    const tx = side * (155 + ((i * 43) % 330));
    const tz = -180 - ((i * 97) % 2450);
    const s = 0.78 + ((i * 19) % 10) * 0.055;
    const baseRot = i * 0.65;

    for (let card = 0; card < 2; card++) {
      dummy.position.set(tx, 8.2 * s, tz);
      dummy.scale.setScalar(s);
      dummy.rotation.set(0, baseRot + card * (Math.PI / 2), 0);
      dummy.updateMatrix();
      instTrees.setMatrixAt(tIdx++, dummy.matrix);
    }
  }
  instTrees.instanceMatrix.needsUpdate = true;
  group.add(instTrees);

  // Volumetric 3D Cloud Clusters
  const cloudPuffTex = createCloudPuffTexture();
  const cloudClusterCount = 24;
  const puffsPerCluster = 5;
  const totalPuffs = cloudClusterCount * puffsPerCluster;

  const cloudGeo = new THREE.PlaneGeometry(1, 1);
  const cloudMat = new THREE.MeshLambertMaterial({
    map: cloudPuffTex,
    transparent: true,
    opacity: scenario.isNight ? 0.32 : 0.6,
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

      cloudPuffs.push({ baseX: cx + ox, baseY: cy + oy, baseZ: cz + oz, scaleX: sx, scaleY: sy });

      const heightT = Math.max(0, Math.min(1, (oy + 30) / 70));
      puffColor.copy(bottomColor).lerp(topColor, heightT);
      instClouds.setColorAt(puffIdx, puffColor);

      dummy.position.set(cx + ox, cy + oy, cz + oz);
      dummy.scale.set(sx, sy, 1);
      dummy.rotation.set(0, 0, 0);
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
    if (!giBaked) {
      giBaked = true;
      giCubeCam.update(renderer, scene);
      void LightProbeGenerator.fromCubeRenderTarget(renderer, giCubeRT).then((bakedProbe) => {
        lightProbe.sh.copy(bakedProbe.sh);
      });
    }

    // Animate ocean wave normal map
    oceanNormalMap.offset.set(time * 0.015, time * 0.01);

    // Gentle volumetric cloud wind drift (~15 Hz)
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

    // Update PAPI lights
    const distToPapi = Math.max(10, aircraftPos.z - PAPI_Z);
    const glideDeg = THREE.MathUtils.radToDeg(Math.atan2(aircraftPos.y, distToPapi));
    for (const p of papiLights) {
      p.mat.color.setHex(glideDeg >= p.thresholdDeg ? 0xffffff : 0xff2222);
    }

    // Sequenced ALS rabbit flasher
    const activeIdx = Math.floor((time * 16) % alsLights.length);
    for (let i = 0; i < alsLights.length; i++) {
      const idxFromFar = alsLights.length - 1 - i;
      const mat = alsLights[i].material as THREE.MeshBasicMaterial;
      mat.color.setHex(idxFromFar === activeIdx ? 0xffffff : 0x667788);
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
    treeTex.dispose();
    grassTex.dispose();
    grassNormal.dispose();
    terrainDetailTex.dispose();
  };

  return { group, sunLight, hemiLight, envMap, ssrTargets: [runway], update, dispose };
}
