import * as THREE from 'three';
import { PAPI_Z, RUNWAY_LENGTH, RUNWAY_WIDTH } from './environment';
import { AircraftState, ControlInputs, LandingResult, ScenarioConfig } from './types';

const KTS_TO_MS = 0.514444;
const MS_TO_KTS = 1 / KTS_TO_MS;
const MS_TO_FPM = 196.8504;
const GEAR_HEIGHT_M = 2.45;
const BELLY_HEIGHT_M = 1.15;

export const FLAP_ANGLES_DEG = [0, 15, 30, 40];

export function createInitialState(scenario: ScenarioConfig): AircraftState {
  const speedMs = scenario.startSpeedKts * KTS_TO_MS;
  const pitchInit = THREE.MathUtils.degToRad(-1.5);
  return {
    x: 0,
    y: scenario.startAltitudeM,
    z: scenario.startDistanceM,
    pitch: pitchInit,
    yaw: 0,
    roll: 0,
    pitchRate: 0,
    yawRate: 0,
    rollRate: 0,
    vx: 0,
    vy: -speedMs * 0.052, // ~3 deg descent
    vz: -speedMs,
    airspeedMs: speedMs,
    airspeedKts: scenario.startSpeedKts,
    altitudeAglM: scenario.startAltitudeM - GEAR_HEIGHT_M,
    verticalSpeedFpm: -speedMs * 0.052 * MS_TO_FPM,
    aoaDeg: 2.0,
    throttle: 0.52,
    engineRpm: 0.52,
    flapsIndex: 1,
    flapAngle: 1 / 3,
    gearDown: true,
    gearDeploy: 1,
    spoilersDeployed: false,
    spoilerDeploy: 0,
    brakesActive: false,
    reverseThrust: false,
    onGround: false,
    hasTouchedDown: false,
    crashed: false,
    crashReason: '',
    touchdownFpm: 0,
    touchdownX: 0,
    touchdownZ: 0,
    touchdownSpeedKts: 0,
    gearCompression: 0,
    stallWarning: false,
    gearWarning: false,
    pullUpWarning: false,
    ilsLocalizer: 0,
    ilsGlideSlope: 0,
    aileronDeflect: 0,
    elevatorDeflect: 0,
    rudderDeflect: 0,
  };
}

export function stepPhysics(
  state: AircraftState,
  inputs: ControlInputs,
  scenario: ScenarioConfig,
  dt: number,
  time: number,
  onTouchdown: (hard: boolean) => void
): LandingResult | null {
  if (state.crashed) return null;

  const clampedDt = Math.min(dt, 0.05);

  // Throttle & Engine RPM spooling
  if (inputs.throttleUp) state.throttle = Math.min(1, state.throttle + 0.38 * clampedDt);
  if (inputs.throttleDown) state.throttle = Math.max(0, state.throttle - 0.38 * clampedDt);
  state.brakesActive = inputs.brakes;

  const targetRpm = state.reverseThrust && state.onGround ? Math.max(state.throttle, 0.82) : state.throttle;
  state.engineRpm += (targetRpm - state.engineRpm) * Math.min(1, clampedDt * 2.4);

  // Smooth actuators
  const targetFlap = state.flapsIndex / 3;
  state.flapAngle += (targetFlap - state.flapAngle) * Math.min(1, clampedDt * 1.8);
  state.gearDeploy += ((state.gearDown ? 1 : 0) - state.gearDeploy) * Math.min(1, clampedDt * 1.4);
  state.spoilerDeploy += ((state.spoilersDeployed ? 1 : 0) - state.spoilerDeploy) * Math.min(1, clampedDt * 4.0);

  // Control deflections (keyboard digital + touch analog joystick)
  const keyElev = (inputs.pitchUp ? 1 : 0) - (inputs.pitchDown ? 1 : 0);
  const keyAil = (inputs.rollRight ? 1 : 0) - (inputs.rollLeft ? 1 : 0);
  const targetElev = Math.abs(inputs.stickY) > 0.02 ? inputs.stickY : keyElev;
  const targetAil = Math.abs(inputs.stickX) > 0.02 ? inputs.stickX : keyAil;
  const targetRud = (inputs.yawLeft ? 1 : 0) - (inputs.yawRight ? 1 : 0);

  state.elevatorDeflect += (targetElev - state.elevatorDeflect) * Math.min(1, clampedDt * 10);
  state.aileronDeflect += (targetAil - state.aileronDeflect) * Math.min(1, clampedDt * 10);
  state.rudderDeflect += (targetRud - state.rudderDeflect) * Math.min(1, clampedDt * 10);

  // Orientation basis
  const euler = new THREE.Euler(state.pitch, state.yaw, state.roll, 'YXZ');
  const quat = new THREE.Quaternion().setFromEuler(euler);
  const forward = new THREE.Vector3(0, 0, -1).applyQuaternion(quat).normalize();
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(quat).normalize();

  // Wind vector (blowing FROM windDirDeg relative to runway -Z)
  const windMs = scenario.windSpeedKnots * KTS_TO_MS;
  const windRad = THREE.MathUtils.degToRad(scenario.windDirDeg);
  const gust = 1 + Math.sin(time * 0.7) * 0.18 * scenario.turbulence;
  const windVec = new THREE.Vector3(
    -Math.sin(windRad) * windMs * gust,
    Math.sin(time * 2.1) * 0.8 * scenario.turbulence,
    Math.cos(windRad) * windMs * gust
  );

  const vel = new THREE.Vector3(state.vx, state.vy, state.vz);
  const airVel = vel.clone().sub(windVec);
  const airspeed = airVel.length();
  state.airspeedMs = airspeed;
  state.airspeedKts = airspeed * MS_TO_KTS;

  // Angle of attack
  const forwardSpeed = airVel.dot(forward);
  const upSpeed = airVel.dot(up);
  const aoaRad = Math.atan2(-upSpeed, Math.max(10, forwardSpeed));
  state.aoaDeg = THREE.MathUtils.radToDeg(aoaRad);

  // Aerodynamic forces
  const mass = 42000; // kg (medium twinjet)
  const gravity = 9.81;

  // Lift coefficient (linear up to ~15 deg, then stall drop)
  const stallAoaRad = THREE.MathUtils.degToRad(15.5);
  let cl = 0.28 + state.flapAngle * 0.58 + aoaRad * 4.4;
  if (aoaRad > stallAoaRad) {
    const excess = aoaRad - stallAoaRad;
    cl = Math.max(0.25, cl - excess * 6.5);
  }
  if (state.spoilersDeployed) cl *= 0.62;

  // Ground effect near runway
  const groundClearance = Math.max(0, state.y - GEAR_HEIGHT_M);
  const groundEffect = groundClearance < 14 ? 1 + (1 - groundClearance / 14) * 0.22 : 1;

  const qDyn = 0.5 * 1.225 * airspeed * airspeed;
  const wingArea = 78;
  const liftMag = qDyn * wingArea * cl * groundEffect;

  // Drag
  const cd0 = 0.024 + state.flapAngle * 0.042 + state.gearDeploy * 0.026 + state.spoilerDeploy * 0.085;
  const cd = cd0 + 0.052 * cl * cl;
  const dragMag = qDyn * wingArea * cd;

  // Thrust
  const maxThrust = 215000; // N
  const thrustMag = state.reverseThrust && state.onGround
    ? -maxThrust * 0.45 * state.engineRpm
    : maxThrust * state.engineRpm;

  const totalForce = new THREE.Vector3(0, -mass * gravity, 0);
  totalForce.addScaledVector(forward, thrustMag);
  totalForce.addScaledVector(up, liftMag);
  if (airspeed > 0.5) {
    totalForce.addScaledVector(airVel.clone().normalize(), -dragMag);
  }

  // Rotational dynamics
  const controlAuth = THREE.MathUtils.clamp(airspeed / 62, 0.15, 1.25);

  if (!state.onGround) {
    const turbPitch = Math.sin(time * 3.3) * 0.04 * scenario.turbulence;
    const turbRoll = Math.cos(time * 2.7) * 0.07 * scenario.turbulence;

    const targetPitchRate = state.elevatorDeflect * 0.48 * controlAuth + turbPitch;
    const targetRollRate = -state.aileronDeflect * 0.92 * controlAuth + turbRoll;
    const bankTurnYaw = Math.sin(state.roll) * 0.26;
    const targetYawRate = state.rudderDeflect * 0.34 * controlAuth + bankTurnYaw;

    state.pitchRate += (targetPitchRate - state.pitchRate) * Math.min(1, clampedDt * 5.5);
    state.rollRate += (targetRollRate - state.rollRate) * Math.min(1, clampedDt * 6.5);
    state.yawRate += (targetYawRate - state.yawRate) * Math.min(1, clampedDt * 4.5);

    state.pitch = THREE.MathUtils.clamp(state.pitch + state.pitchRate * clampedDt, -0.75, 0.75);
    state.roll = THREE.MathUtils.clamp(state.roll + state.rollRate * clampedDt, -1.25, 1.25);
    state.yaw += state.yawRate * clampedDt;

    // Gentle roll self-leveling when no input
    if (Math.abs(targetAil) < 0.01) {
      state.roll *= 1 - 0.18 * clampedDt;
    }
  } else {
    // Ground steering & nosewheel leveling
    state.roll *= 1 - 6.0 * clampedDt;
    state.pitch += (0 - state.pitch) * Math.min(1, clampedDt * 5.0);
    if (state.airspeedMs > 2) {
      state.yaw += state.rudderDeflect * 0.32 * clampedDt;
    }
  }

  // Integrate velocity & position
  const accel = totalForce.divideScalar(mass);
  vel.addScaledVector(accel, clampedDt);

  // Ground physics
  const overRunwayX = Math.abs(state.x) <= RUNWAY_WIDTH / 2 + 2;
  const overRunwayZ = state.z <= 15 && state.z >= -RUNWAY_LENGTH - 15;
  const overIsland = Math.abs(state.x) <= 520 && state.z <= 420 && state.z >= -2900;
  const surfaceY = overIsland ? 0 : -2.2;
  const contactHeight = state.gearDeploy > 0.7 ? GEAR_HEIGHT_M : BELLY_HEIGHT_M;

  state.x += vel.x * clampedDt;
  state.y += vel.y * clampedDt;
  state.z += vel.z * clampedDt;

  state.altitudeAglM = Math.max(0, state.y - surfaceY - contactHeight);
  state.verticalSpeedFpm = vel.y * MS_TO_FPM;

  // Check ground contact
  if (state.y <= surfaceY + contactHeight) {
    const sinkFpm = -vel.y * MS_TO_FPM;
    const bankDeg = Math.abs(THREE.MathUtils.radToDeg(state.roll));

    if (!state.onGround) {
      // Initial impact check
      if (!overIsland) {
        state.crashed = true;
        state.crashReason = 'Water impact short of runway.';
      } else if (state.gearDeploy < 0.7) {
        state.crashed = true;
        state.crashReason = 'Gear-up belly landing!';
      } else if (sinkFpm > 950) {
        state.crashed = true;
        state.crashReason = `Excessive sink rate (${Math.round(sinkFpm)} fpm).`;
      } else if (bankDeg > 18) {
        state.crashed = true;
        state.crashReason = `Wing strike on touchdown (${bankDeg.toFixed(0)}° bank).`;
      } else if (!overRunwayX || !overRunwayZ) {
        state.crashed = true;
        state.crashReason = 'Touched down off the runway surface.';
      }

      if (state.crashed) {
        state.y = surfaceY + contactHeight;
        vel.set(0, 0, 0);
        return {
          success: false,
          reason: state.crashReason,
          grade: 'F',
          points: 0,
          softnessPoints: 0,
          centerlinePoints: 0,
          zonePoints: 0,
          multiplier: 1,
          touchdownFpm: Math.round(sinkFpm),
          centerlineOffsetM: Math.abs(state.x),
          touchdownDistanceFromThresholdM: -state.z,
          touchdownSpeedKts: Math.round(state.airspeedKts),
          rolloutDistanceM: 0,
        };
      }

      // Valid touchdown!
      if (!state.hasTouchedDown) {
        state.hasTouchedDown = true;
        state.touchdownFpm = Math.round(sinkFpm);
        state.touchdownX = state.x;
        state.touchdownZ = state.z;
        state.touchdownSpeedKts = Math.round(state.airspeedKts);
        onTouchdown(sinkFpm > 350);
      }

      // Bounce if sink rate > 480 fpm
      if (sinkFpm > 480) {
        vel.y = Math.abs(vel.y) * 0.35;
        state.y = surfaceY + contactHeight + 0.05;
        state.onGround = false;
      } else {
        state.y = surfaceY + contactHeight;
        vel.y = 0;
        state.onGround = true;
        state.gearCompression = THREE.MathUtils.clamp(sinkFpm / 500, 0.15, 1);
      }
    } else {
      // Rolling on ground
      state.y = surfaceY + contactHeight;
      if (vel.y < 0) vel.y = 0;

      // Wheel friction + braking + lateral tire grip
      const brakeDecel = state.brakesActive ? 6.8 : 0.75;
      const speedHoriz = Math.hypot(vel.x, vel.z);
      if (speedHoriz > 0.1) {
        const drop = Math.min(speedHoriz, brakeDecel * clampedDt);
        vel.x *= (speedHoriz - drop) / speedHoriz;
        vel.z *= (speedHoriz - drop) / speedHoriz;
      }

      // Align velocity toward aircraft heading (tire lateral grip)
      const fwdHoriz = new THREE.Vector3(forward.x, 0, forward.z).normalize();
      const fwdSpeed = vel.x * fwdHoriz.x + vel.z * fwdHoriz.z;
      const alignedVx = fwdHoriz.x * fwdSpeed;
      const alignedVz = fwdHoriz.z * fwdSpeed;
      vel.x += (alignedVx - vel.x) * Math.min(1, clampedDt * 5.0);
      vel.z += (alignedVz - vel.z) * Math.min(1, clampedDt * 5.0);

      // Runway overrun check
      if (state.z < -RUNWAY_LENGTH - 35 || Math.abs(state.x) > RUNWAY_WIDTH / 2 + 12) {
        state.crashed = true;
        state.crashReason = 'Runway overrun during rollout!';
        return {
          success: false,
          reason: state.crashReason,
          grade: 'F',
          points: 0,
          softnessPoints: 0,
          centerlinePoints: 0,
          zonePoints: 0,
          multiplier: 1,
          touchdownFpm: state.touchdownFpm,
          centerlineOffsetM: Math.abs(state.touchdownX),
          touchdownDistanceFromThresholdM: -state.touchdownZ,
          touchdownSpeedKts: state.touchdownSpeedKts,
          rolloutDistanceM: Math.max(0, state.touchdownZ - state.z),
        };
      }

      // Complete stop -> Victory + Soft-Landing Points Calculation!
      if (speedHoriz < 2.0 && state.hasTouchedDown) {
        const fpm = state.touchdownFpm;
        const offset = Math.abs(state.touchdownX);
        const distFromThresh = -state.touchdownZ;

        // Softness points (0 - 5000): softer landing = exponentially better reward
        const softnessPoints = Math.round(
          fpm <= 60
            ? 5000
            : fpm <= 160
              ? 5000 - ((fpm - 60) / 100) * 1000
              : fpm <= 350
                ? 4000 - ((fpm - 160) / 190) * 2000
                : Math.max(100, 2000 - ((fpm - 350) / 500) * 1900)
        );

        // Centerline precision points (0 - 2500)
        const centerlinePoints = Math.round(2500 * Math.max(0, 1 - offset / 18));

        // Touchdown zone accuracy points (0 - 2500, ideal = 300m)
        const zoneError = Math.abs(distFromThresh - 300);
        const zonePoints = Math.round(2500 * Math.max(0, 1 - zoneError / 450));

        const multiplier =
          scenario.id === 'night-ils'
            ? 1.6
            : scenario.id === 'wet-sunset'
              ? 1.4
              : scenario.id === 'crosswind-day'
                ? 1.25
                : 1.0;

        const points = Math.round((softnessPoints + centerlinePoints + zonePoints) * multiplier);

        let grade: 'S' | 'A' | 'B' | 'C' | 'F' = 'C';
        if (softnessPoints >= 4100 && offset < 6) grade = 'S';
        else if (points >= 7500) grade = 'A';
        else if (points >= 5200) grade = 'B';

        return {
          success: true,
          reason: fpm <= 100 ? 'Pure butter! Ultra-soft touchdown!' : fpm <= 180 ? 'Smooth professional landing!' : 'Safe landing completed.',
          grade,
          points,
          softnessPoints,
          centerlinePoints,
          zonePoints,
          multiplier,
          touchdownFpm: fpm,
          centerlineOffsetM: offset,
          touchdownDistanceFromThresholdM: distFromThresh,
          touchdownSpeedKts: state.touchdownSpeedKts,
          rolloutDistanceM: Math.max(0, state.touchdownZ - state.z),
        };
      }
    }
  } else {
    state.onGround = false;
    state.gearCompression *= 1 - 5 * clampedDt;
  }

  state.vx = vel.x;
  state.vy = vel.y;
  state.vz = vel.z;

  // Warnings
  const stallSpeedKts = 112 - state.flapAngle * 22;
  state.stallWarning = !state.onGround && (state.airspeedKts < stallSpeedKts || state.aoaDeg > 14.5);
  state.gearWarning = !state.onGround && state.altitudeAglM < 90 && !state.gearDown;
  state.pullUpWarning = !state.onGround && state.altitudeAglM < 55 && state.verticalSpeedFpm < -950;

  // ILS Localizer & Glide Slope (-1..1)
  state.ilsLocalizer = THREE.MathUtils.clamp(-state.x / 180, -1, 1);
  const distToAim = Math.max(30, state.z - PAPI_Z);
  const targetAlt = distToAim * Math.tan(THREE.MathUtils.degToRad(3.0));
  state.ilsGlideSlope = THREE.MathUtils.clamp((targetAlt - state.y) / Math.max(25, distToAim * 0.03), -1, 1);

  return null;
}
