export type CameraMode = 'chase' | 'cockpit' | 'tower' | 'orbit';

export type GamePhase = 'menu' | 'flying' | 'paused' | 'ended';

export interface ScenarioConfig {
  id: string;
  name: string;
  difficulty: string;
  description: string;
  sunElevationDeg: number;
  sunAzimuthDeg: number;
  skyTopColor: number;
  skyHorizonColor: number;
  fogColor: number;
  fogDensity: number;
  runwayWetness: number; // 0 = dry, 1 = mirror-wet
  windSpeedKnots: number;
  windDirDeg: number; // direction wind blows FROM relative to runway heading (0 = headwind, 90 = right crosswind)
  turbulence: number;
  startDistanceM: number; // distance from runway threshold
  startAltitudeM: number;
  startSpeedKts: number;
  isNight: boolean;
}

export const SCENARIOS: ScenarioConfig[] = [
  {
    id: 'golden-hour',
    name: 'Golden Hour Gloss',
    difficulty: 'EASY',
    description: 'Warm sunset reflections, calm headwind, crystal-clear coastal approach.',
    sunElevationDeg: 11,
    sunAzimuthDeg: 215,
    skyTopColor: 0x1a3b6e,
    skyHorizonColor: 0xffa45b,
    fogColor: 0xe89c6c,
    fogDensity: 0.00018,
    runwayWetness: 0.35,
    windSpeedKnots: 6,
    windDirDeg: 10,
    turbulence: 0.12,
    startDistanceM: 2800,
    startAltitudeM: 210,
    startSpeedKts: 150,
    isNight: false,
  },
  {
    id: 'crosswind-day',
    name: 'Coastal Crosswind',
    difficulty: 'MEDIUM',
    description: 'Bright midday sun with a 18-knot crosswind. Crab into the wind and kick straight before touchdown.',
    sunElevationDeg: 42,
    sunAzimuthDeg: 155,
    skyTopColor: 0x104c91,
    skyHorizonColor: 0x9bd0ff,
    fogColor: 0x9ec8eb,
    fogDensity: 0.00014,
    runwayWetness: 0.15,
    windSpeedKnots: 18,
    windDirDeg: 75,
    turbulence: 0.45,
    startDistanceM: 3100,
    startAltitudeM: 240,
    startSpeedKts: 155,
    isNight: false,
  },
  {
    id: 'wet-sunset',
    name: 'Wet Mirror Runway',
    difficulty: 'HARD',
    description: 'Post-storm mirror-wet tarmac, gusting crosswind, and dramatic low sun glare.',
    sunElevationDeg: 6,
    sunAzimuthDeg: 190,
    skyTopColor: 0x162238,
    skyHorizonColor: 0xd96b43,
    fogColor: 0x6f5558,
    fogDensity: 0.00028,
    runwayWetness: 0.92,
    windSpeedKnots: 22,
    windDirDeg: -65,
    turbulence: 0.72,
    startDistanceM: 3300,
    startAltitudeM: 255,
    startSpeedKts: 158,
    isNight: false,
  },
  {
    id: 'night-ils',
    name: 'Midnight ILS Approach',
    difficulty: 'PRO',
    description: 'Full night approach lit by PAPI, strobes, and glowing cockpit instruments.',
    sunElevationDeg: -4,
    sunAzimuthDeg: 180,
    skyTopColor: 0x030712,
    skyHorizonColor: 0x0f1f3d,
    fogColor: 0x0a1324,
    fogDensity: 0.00032,
    runwayWetness: 0.65,
    windSpeedKnots: 14,
    windDirDeg: 45,
    turbulence: 0.35,
    startDistanceM: 3400,
    startAltitudeM: 260,
    startSpeedKts: 152,
    isNight: true,
  },
];

export interface ControlInputs {
  pitchUp: boolean;
  pitchDown: boolean;
  rollLeft: boolean;
  rollRight: boolean;
  yawLeft: boolean;
  yawRight: boolean;
  throttleUp: boolean;
  throttleDown: boolean;
  brakes: boolean;
  stickX: number; // -1 (left) to +1 (right)
  stickY: number; // -1 (nose down) to +1 (nose up)
}

export interface LandingResult {
  success: boolean;
  reason: string;
  grade: 'S' | 'A' | 'B' | 'C' | 'F';
  points: number;
  softnessPoints: number;
  centerlinePoints: number;
  zonePoints: number;
  multiplier: number;
  touchdownFpm: number;
  centerlineOffsetM: number;
  touchdownDistanceFromThresholdM: number;
  touchdownSpeedKts: number;
  rolloutDistanceM: number;
}

export interface AircraftState {
  // Position in world meters (Runway threshold is at z = 0, runway runs along -z to z = -2400)
  x: number;
  y: number;
  z: number;
  // Euler angles in radians (YXZ order: yaw, pitch, roll)
  pitch: number;
  yaw: number;
  roll: number;
  // Angular velocities
  pitchRate: number;
  yawRate: number;
  rollRate: number;
  // World velocity (m/s)
  vx: number;
  vy: number;
  vz: number;
  // Flight parameters
  airspeedMs: number;
  airspeedKts: number;
  altitudeAglM: number;
  verticalSpeedFpm: number;
  aoaDeg: number;
  // Systems
  throttle: number; // 0..1
  engineRpm: number; // 0..1
  flapsIndex: number; // 0, 1, 2, 3 -> 0°, 15°, 30°, 40°
  flapAngle: number; // smoothed 0..1
  gearDown: boolean;
  gearDeploy: number; // smoothed 0..1
  spoilersDeployed: boolean;
  spoilerDeploy: number; // smoothed 0..1
  brakesActive: boolean;
  reverseThrust: boolean;
  // Ground & touchdown state
  onGround: boolean;
  hasTouchedDown: boolean;
  crashed: boolean;
  crashReason: string;
  touchdownFpm: number;
  touchdownX: number;
  touchdownZ: number;
  touchdownSpeedKts: number;
  gearCompression: number;
  // Warnings
  stallWarning: boolean;
  gearWarning: boolean;
  pullUpWarning: boolean;
  // ILS deviations (-1..1)
  ilsLocalizer: number;
  ilsGlideSlope: number;
  // Current control deflections (-1..1) for animation
  aileronDeflect: number;
  elevatorDeflect: number;
  rudderDeflect: number;
}
