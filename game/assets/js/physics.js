import { getWaveHeight, getWaveSlope } from './wave.js';

export const SURF_TUNING = {
  // Dual-probe nose/tail + left/right rail footprint (meters relative to board origin)
  tailProbeZ: 0.55,
  noseProbeZ: -1.85,
  probeBaseline: 2.4,
  railProbeX: 0.35,
  railProbeZ: -0.65,
  railBaseline: 0.7,

  // Vertical gravity & jump / crest launch dynamics
  gravity: 18.5,
  waveGravityAccel: 14.5,
  climbLoadFactor: 0.68,
  jumpVyBase: 9.8,
  jumpWaveBoost: 0.55,
  jumpPopBoost: 1.85,
  crestLaunchMinVy: 6.6,
  crestLaunchSlope: -0.14,
  crestCurvatureMin: 0.022,
  crestCooldown: 0.85,
  coyoteTime: 0.08,
  jumpBufferTime: 0.10,
  airCarveAuthority: 0.26,

  // Forward speed, pumping & carve drag
  baseSpeed: 24.0,
  progressSpeedAdd: 10.0,
  flowSpeedAdd: 11.0,
  minSpeed: 21.0,
  maxSpeed: 46.0,
  speedFollowRate: 1.45,
  carveDragCoeff: 3.8,
  pumpBoostCoeff: 3.8,

  // Rail-to-rail carving, fin thrust & slip-angle yaw
  maxRailAngle: 0.58,
  railSpringK: 175.0,
  railDampC: 19.0,
  maxCarveVx: 24.5,
  railThrustAccel: 80.0,
  finGripDrag: 2.35,
  slopeSidePush: 9.5,
  maxHeadingYaw: 0.34,
  maxSlipAngle: 0.145,
  yawSpringK: 96.0,
  yawDampC: 15.0,

  // Human knee-suspension spring-damper
  kneeSpringK: 112.0,
  kneeDampC: 14.2,
  kneeMaxCompress: 0.42,
  eyeHeightBase: 1.55,

  // GoPro horizon-stabilized head-lag camera
  camRollRatio: 0.42,
  camRollLagTau: 0.07,
  camPitchBase: -0.08,
  camPitchWaveRatio: 0.58,
  camPitchAirLift: 0.11,
  camPitchLagTau: 0.085,
  camYawFollowRatio: 0.28,
  camYawLagTau: 0.09,
  camLatLeanMax: 0.24,
  camShakeDecay: 11.5,
  fovBase: 64.0,
  fovSpeedSpan: 14.0,
  fovFlowAdd: 5.0,
  fovMin: 60.0,
  fovMax: 84.0,

  // Board camera-local framing & nose visibility guarantee (matches ocean.js buildBoardMesh)
  boardBaseX: 0.0,
  boardBaseY: -1.12,
  boardBaseZ: -0.95,
  boardLocalPitchMin: -0.075,
  boardLocalPitchMax: 0.28,
  boardBasePitch: 0.06,
  boardAirPitch: 0.20,
  noseLocalY: 0.151,
  noseLocalZ: -1.78,
  noseScreenMinFrac: 0.205,
  noseScreenMaxFrac: 0.375,
  boardOffsetYMin: -1.28,
  boardOffsetYMax: -0.84,

  // High-frequency chop chatter (grounded on water only)
  chopOffsetY: 0.015,
  chopOffsetX: 0.011,
  chopPitch: 0.018,
  chopRoll: 0.024,

  // Wipeout tumble sequence
  wipeoutDuration: 0.85
};

const DEG_TO_RAD = Math.PI / 180;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function expAlpha(dt, tau) {
  return tau > 0 ? 1 - Math.exp(-dt / tau) : 1;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export class SurfPhysics {
  constructor(initialRiderId = 'brock') {
    this.riderId = initialRiderId;

    // World kinematics
    this.time = 0;
    this.playerX = 0;
    this.playerY = 0;
    this.playerZ = 0;
    this.vx = 0;
    this.vy = 0;
    this.speed = 25;
    this.grounded = true;
    this.airTime = 0;
    this.peakAir = 0;
    this.coyoteTimer = SURF_TUNING.coyoteTime;
    this.jumpBufferTimer = 0;
    this.crestCooldownTimer = 0;

    // Pre-allocated projection scratch fields (zero GC allocations inside step())
    this._projYRot = 0;
    this._projDepth = 1;
    this._projTanHalfFov = 0.65;
    this._projFrac = 0.26;

    // Wave probes & geometry
    this.waterH = 0;
    this.hTail = 0;
    this.hNose = 0;
    this.hLeft = 0;
    this.hRight = 0;
    this.dhdx = 0;
    this.dhdz = 0;
    this.wavePitch = 0;
    this.prevWavePitch = 0;
    this.waveCrossRoll = 0;

    // Dynamic carving / suspension / energy states
    this.railAngle = 0;
    this.railVel = 0;
    this.prevRailAngle = 0;
    this.headingYaw = 0;
    this.headingYawVel = 0;
    this.slipAngle = 0;
    this.boardYaw = 0;
    this.boardLocalRoll = 0;
    this.boardLocalRollVel = 0;
    this.boardLocalPitch = SURF_TUNING.boardBasePitch;
    this.boardLocalPitchVel = 0;
    this.boardShiftX = 0;
    this.boardShiftXVel = 0;
    this.boardOffsetZ = SURF_TUNING.boardBaseZ;

    this.airRoll = 0;
    this.airYaw = 0;
    this.carveEnergy = 0;
    this.popCharge = 0;
    this.kneeCompress = 0;
    this.kneeVel = 0;
    this.noseDip = 0;
    this.wetness = 1;
    this.chopAmount = 0;
    this.chopPhase = 0;
    this.splashDip = 0;
    this.splashPulse = 0;

    // GoPro head-lagged camera state
    this.camPos = [0, SURF_TUNING.eyeHeightBase, 0];
    this.camPitch = SURF_TUNING.camPitchBase;
    this.camRoll = 0;
    this.camYaw = 0;
    this.camLatOffset = 0;
    this.camShake = 0;
    this.camShakePhase = 0;
    this.fovDeg = 66;

    // Wipeout tumble state
    this.wipeoutActive = false;
    this.wipeoutDone = false;
    this.wipeoutTime = 0;
    this.wipeoutProgress = 0;
    this.wipeoutDir = 1;
    this.wipeoutStartPitch = 0;
    this.wipeoutStartRoll = 0;
    this.wipeoutStartYaw = 0;
    this.wipeoutStartY = 0;
    this.wipeoutStartSpeed = 25;
    this.underwaterDepth = 0;

    // Pre-allocated nested outputs (zero GC allocations inside step())
    this.slope = { dhdx: 0, dhdz: 0 };
    this.boardWorldPos = [0, 0, -0.95];

    this.boardState = {
      visible: true,
      riderId: initialRiderId,
      offsetX: SURF_TUNING.boardBaseX,
      offsetY: SURF_TUNING.boardBaseY,
      offsetZ: SURF_TUNING.boardBaseZ,
      pitch: SURF_TUNING.boardBasePitch,
      yaw: 0,
      roll: 0,
      worldPos: this.boardWorldPos,
      worldPitch: 0,
      worldYaw: 0,
      worldRoll: 0,
      wetness: 1,
      noseDip: 0,
      carveLoad: 0,
      noseScreenFrac: 0.26
    };

    this.wakeState = {
      active: 1,
      carve: 0,
      speed: 25,
      splashPulse: 0
    };

    this.events = {
      launched: false,
      launchType: '',
      landed: false,
      airDuration: 0,
      impactSpeed: 0,
      splashIntensity: 0,
      carveSpraySide: 0,
      carveSprayStrength: 0,
      bowChopStrength: 0,
      wipeoutStarted: false,
      wipeoutDone: false,
      underwaterDepth: 0
    };

    this.state = {
      playerX: 0,
      playerY: 0,
      playerZ: 0,
      vx: 0,
      vy: 0,
      speed: 25,
      distanceDelta: 0,
      grounded: true,
      airTime: 0,
      peakAir: 0,
      waterH: 0,
      slope: this.slope,
      hTail: 0,
      hNose: 0,
      hLeft: 0,
      hRight: 0,
      wavePitch: 0,
      waveCrossRoll: 0,
      railAngle: 0,
      headingYaw: 0,
      slipAngle: 0,
      boardYaw: 0,
      carveEnergy: 0,
      popCharge: 0,
      kneeCompress: 0,
      wetness: 1,
      noseDip: 0,
      chopAmount: 0,
      splashDip: 0,
      splashPulse: 0,
      wipeoutActive: false,
      wipeoutDone: false,
      wipeoutTime: 0,
      wipeoutProgress: 0,
      underwaterDepth: 0,
      camPos: this.camPos,
      camPitch: SURF_TUNING.camPitchBase,
      camRoll: 0,
      camYaw: 0,
      fovDeg: 66,
      camShake: 0,
      boardState: this.boardState,
      wakeState: this.wakeState,
      events: this.events
    };
  }

  setRider(riderId) {
    this.riderId = riderId;
    this.boardState.riderId = riderId;
  }

  requestJump() {
    if (!this.wipeoutActive) {
      this.jumpBufferTimer = SURF_TUNING.jumpBufferTime;
    }
  }

  triggerWipeout(impactDirX = 1) {
    if (this.wipeoutActive) return;
    this.wipeoutActive = true;
    this.wipeoutDone = false;
    this.wipeoutTime = 0;
    this.wipeoutProgress = 0;
    this.wipeoutDir = impactDirX >= 0 ? 1 : -1;
    this.wipeoutStartPitch = this.camPitch;
    this.wipeoutStartRoll = this.camRoll;
    this.wipeoutStartYaw = this.camYaw;
    this.wipeoutStartY = this.camPos[1];
    this.wipeoutStartSpeed = this.speed;
    this.grounded = false;
    this.splashPulse = 1.0;
    this.splashDip = 0.55;
    this.camShake = 1.0;
    this.underwaterDepth = 0;
    this.events.wipeoutStarted = true;
  }

  reset(playerX = 0, playerZ = 0, time = 0, intensity = 0.78, riderId = null) {
    if (riderId) {
      this.riderId = riderId;
    }
    this.time = time;
    this.playerX = playerX;
    this.playerZ = playerZ;
    this.sampleWave(playerX, playerZ, time, intensity);
    this.playerY = this.waterH;
    this.prevWavePitch = this.wavePitch;

    this.vx = 0;
    this.vy = 0;
    this.speed = 25;
    this.grounded = true;
    this.airTime = 0;
    this.peakAir = 0;
    this.coyoteTimer = SURF_TUNING.coyoteTime;
    this.jumpBufferTimer = 0;
    this.crestCooldownTimer = 0.5;

    this.railAngle = 0;
    this.railVel = 0;
    this.prevRailAngle = 0;
    this.headingYaw = 0;
    this.headingYawVel = 0;
    this.slipAngle = 0;
    this.boardYaw = 0;
    this.boardLocalRoll = 0;
    this.boardLocalRollVel = 0;
    this.boardLocalPitch = SURF_TUNING.boardBasePitch;
    this.boardLocalPitchVel = 0;
    this.boardShiftX = 0;
    this.boardShiftXVel = 0;
    this.boardOffsetZ = SURF_TUNING.boardBaseZ;

    this.airRoll = 0;
    this.airYaw = 0;
    this.carveEnergy = 0;
    this.popCharge = 0;
    this.kneeCompress = 0;
    this.kneeVel = 0;
    this.noseDip = 0;
    this.wetness = 1;
    this.chopAmount = 0;
    this.chopPhase = 0;
    this.splashDip = 0;
    this.splashPulse = 0;

    this.camPos[0] = playerX;
    this.camPos[1] = this.playerY + SURF_TUNING.eyeHeightBase;
    this.camPos[2] = playerZ;
    this.camPitch = clamp(
      SURF_TUNING.camPitchBase + this.wavePitch * SURF_TUNING.camPitchWaveRatio,
      -0.42,
      0.42
    );
    this.camRoll = 0;
    this.camYaw = 0;
    this.camLatOffset = 0;
    this.camShake = 0;
    this.camShakePhase = 0;
    this.fovDeg = 66;

    this.wipeoutActive = false;
    this.wipeoutDone = false;
    this.wipeoutTime = 0;
    this.wipeoutProgress = 0;
    this.underwaterDepth = 0;

    this.clearEvents();
    this.updateBoardTransforms(0, 0, 0, 0, 0);
    this.syncOutputs(0);
    return this.state;
  }

  sampleWave(x, z, time, intensity) {
    const T = SURF_TUNING;
    this.waterH = getWaveHeight(x, z, time, intensity);
    this.hTail = getWaveHeight(x, z + T.tailProbeZ, time, intensity);
    this.hNose = getWaveHeight(x, z + T.noseProbeZ, time, intensity);
    this.hLeft = getWaveHeight(x - T.railProbeX, z + T.railProbeZ, time, intensity);
    this.hRight = getWaveHeight(x + T.railProbeX, z + T.railProbeZ, time, intensity);

    const s = getWaveSlope(x, z, time, intensity);
    this.dhdx = s.dhdx;
    this.dhdz = s.dhdz;
    this.slope.dhdx = s.dhdx;
    this.slope.dhdz = s.dhdz;

    // Positive wavePitch = nose higher than tail (climbing UP a wave face)
    this.wavePitch = Math.atan2(this.hNose - this.hTail, T.probeBaseline);
    // Positive waveCrossRoll = left water higher than right water (physical WebGL roll sign is -waveCrossRoll)
    this.waveCrossRoll = Math.atan2(this.hLeft - this.hRight, T.railBaseline);
  }

  clearEvents() {
    const ev = this.events;
    ev.launched = false;
    ev.launchType = '';
    ev.landed = false;
    ev.airDuration = 0;
    ev.impactSpeed = 0;
    ev.splashIntensity = 0;
    ev.carveSpraySide = 0;
    ev.carveSprayStrength = 0;
    ev.bowChopStrength = 0;
    ev.wipeoutStarted = false;
    ev.wipeoutDone = false;
    ev.underwaterDepth = this.underwaterDepth;
  }

  projectNoseScreenFrac(offsetY, offsetZ, pitch, yaw, roll, fovDeg) {
    const T = SURF_TUNING;
    const sr = Math.sin(roll), cr = Math.cos(roll);
    const sp = Math.sin(pitch), cp = Math.cos(pitch);
    const sy = Math.sin(yaw), cy = Math.cos(yaw);

    // Matches ocean.js mat4Model order: T * Ry(yaw) * Rx(pitch) * Rz(roll)
    const x1 = -T.noseLocalY * sr;
    const y1 = T.noseLocalY * cr;
    const z1 = T.noseLocalZ;

    const y2 = y1 * cp - z1 * sp;
    const z2 = y1 * sp + z1 * cp;

    const z3 = -x1 * sy + z2 * cy;
    const depth = Math.max(0.35, -(offsetZ + z3));
    const tanHalfFov = Math.tan(fovDeg * 0.5 * DEG_TO_RAD);
    const ndcY = (offsetY + y2) / (depth * tanHalfFov);
    this._projYRot = y2;
    this._projDepth = depth;
    this._projTanHalfFov = tanHalfFov;
    this._projFrac = 0.5 * (ndcY + 1);
    return this._projFrac;
  }

  updateBoardTransforms(chopX, chopY, chopPitch, chopRoll, shakeX) {
    const T = SURF_TUNING;
    const bs = this.boardState;
    const worldRenderRoll = this.grounded
      ? -this.railAngle - this.waveCrossRoll * 0.78 + chopRoll
      : -this.airRoll - this.railAngle * 0.45;
    const worldRenderPitch = this.grounded
      ? this.wavePitch + T.boardBasePitch - this.noseDip * 0.24 + chopPitch
      : T.boardAirPitch + clamp(this.vy / Math.max(18, this.speed), -0.35, 0.45) * 0.45;
    const worldRenderYaw = -this.boardYaw;

    // Exact world-space surfboard transform
    this.boardWorldPos[0] = this.playerX + Math.sin(this.boardYaw) * 0.95;
    this.boardWorldPos[1] = this.playerY + (this.grounded ? 0.04 + chopY : 0.08);
    this.boardWorldPos[2] = this.playerZ - Math.cos(this.boardYaw) * 0.95;

    bs.worldPitch = worldRenderPitch;
    bs.worldYaw = worldRenderYaw;
    bs.worldRoll = worldRenderRoll;
    bs.wetness = this.wetness;
    bs.noseDip = this.noseDip;
    bs.carveLoad = clamp(Math.abs(this.railAngle) / T.maxRailAngle, 0, 1);
    bs.riderId = this.riderId;

    if (this.wipeoutActive) {
      const u = this.wipeoutProgress;
      const eject = smoothstep(0.0, 0.65, u);
      bs.offsetX = this.boardShiftX + this.wipeoutDir * eject * 1.45;
      bs.offsetY = T.boardBaseY - eject * 1.65 + Math.sin(u * Math.PI) * 0.22;
      bs.offsetZ = this.boardOffsetZ - eject * 1.15;
      bs.pitch = this.boardLocalPitch + eject * 1.15;
      bs.yaw = -this.boardYaw + this.wipeoutDir * eject * 0.95;
      bs.roll = this.boardLocalRoll - this.wipeoutDir * eject * 1.65;
      bs.noseScreenFrac = 0;
      return;
    }

    // Camera-relative framing with real wave-contour pitch, rail roll, yaw & chop chatter
    const ox = T.boardBaseX + this.boardShiftX + chopX - shakeX * 0.45;
    const oz = clamp(this.boardOffsetZ, -1.32, -0.78);
    const pitch = clamp(this.boardLocalPitch + chopPitch, T.boardLocalPitchMin, T.boardLocalPitchMax);
    const yaw = clamp(-this.boardYaw - this.camYaw + (this.grounded ? 0 : -this.airYaw * 0.35), -0.40, 0.40);
    const roll = clamp(this.boardLocalRoll + chopRoll, -0.52, 0.52);

    // Base offsetY responds to knee suspension, nose slap, climb load & airborne float
    let oy =
      T.boardBaseY +
      this.kneeCompress * 0.55 -
      this.noseDip * 0.14 +
      (this.grounded ? 0 : 0.085) +
      chopY;

    // Exact frustum visibility guarantee: keep surfboard nose inside lower [20.5%, 37.5%] band
    this.projectNoseScreenFrac(oy, oz, pitch, yaw, roll, this.fovDeg);
    const minNdcY = T.noseScreenMinFrac * 2 - 1;
    const maxNdcY = T.noseScreenMaxFrac * 2 - 1;
    const denom = this._projDepth * this._projTanHalfFov;
    const minOy = minNdcY * denom - this._projYRot;
    const maxOy = maxNdcY * denom - this._projYRot;
    const clampedLo = Math.max(T.boardOffsetYMin, minOy);
    const clampedHi = Math.min(T.boardOffsetYMax, maxOy);
    if (clampedLo <= clampedHi) {
      oy = clamp(oy, clampedLo, clampedHi);
    } else {
      oy = clamp(oy, minOy, maxOy);
    }

    const finalFrac = 0.5 * ((oy + this._projYRot) / denom + 1);
    bs.offsetX = ox;
    bs.offsetY = oy;
    bs.offsetZ = oz;
    bs.pitch = pitch;
    bs.yaw = yaw;
    bs.roll = roll;
    bs.noseScreenFrac = finalFrac;
  }

  stepWipeout(dt, intensity) {
    const T = SURF_TUNING;
    this.wipeoutTime += dt;
    const u = clamp(this.wipeoutTime / T.wipeoutDuration, 0, 1);
    this.wipeoutProgress = u;

    // Strong water deceleration as rider slams into the swell face
    const drag = Math.exp(-3.4 * dt);
    this.speed *= drag;
    this.vx *= Math.exp(-4.2 * dt);
    this.playerX += this.vx * dt;
    this.playerZ -= this.speed * dt;
    this.sampleWave(this.playerX, this.playerZ, this.time, intensity);

    // Underwater plunge & slight buoyancy settle
    const submergeRamp = smoothstep(0.16, 0.68, u);
    const rebound = Math.sin(clamp((u - 0.65) / 0.35, 0, 1) * Math.PI) * 0.10;
    this.underwaterDepth = clamp(submergeRamp - rebound * 0.35, 0, 1);
    this.playerY = this.waterH - this.underwaterDepth * 1.45;

    // Dramatic pitch-over-the-front + tumbling barrel roll
    const impactArc = smoothstep(0.0, 0.38, u);
    const tumbleSpin = smoothstep(0.05, 0.92, u);
    this.camPitch =
      this.wipeoutStartPitch * (1 - impactArc) -
      0.78 * impactArc +
      Math.sin(u * Math.PI * 2.2) * 0.28 * (1 - u * 0.4);
    this.camRoll =
      this.wipeoutStartRoll +
      this.wipeoutDir * (1.85 * tumbleSpin + Math.sin(u * Math.PI * 2.5) * 0.32);
    this.camYaw = this.wipeoutStartYaw + this.wipeoutDir * 0.55 * tumbleSpin;

    const targetCamY = this.waterH + (1 - submergeRamp) * 1.05 - submergeRamp * 1.15;
    this.camPos[0] = this.playerX + this.wipeoutDir * Math.sin(u * Math.PI) * 0.35;
    this.camPos[1] = this.wipeoutStartY * (1 - smoothstep(0, 0.28, u)) + targetCamY * smoothstep(0, 0.28, u);
    this.camPos[2] = this.playerZ;

    this.fovDeg += (60 - this.fovDeg) * expAlpha(dt, 0.16);
    this.splashPulse = Math.max(0, 1 - u * 1.4);
    this.splashDip = Math.max(0, 0.55 * (1 - u));
    this.camShake = Math.max(0, this.camShake - dt * 1.65) + (u > 0.18 && u < 0.26 ? 0.25 : 0);
    this.wetness = 1;
    this.chopAmount = 0;

    this.events.underwaterDepth = this.underwaterDepth;
    if (this.wipeoutTime >= T.wipeoutDuration && !this.wipeoutDone) {
      this.wipeoutDone = true;
      this.events.wipeoutDone = true;
    }

    this.updateBoardTransforms(0, 0, 0, 0, 0);
    this.syncOutputs(this.wipeoutDone ? 0 : this.speed * dt);
    return this.state;
  }

  step(dt, input) {
    const T = SURF_TUNING;
    const safeDt = dt > 0 ? dt : 1 / 60;
    const steer = clamp(input && input.steer ? input.steer : 0, -1.4, 1.4);
    const jumpPressed = Boolean(input && input.jumpPressed);
    const progress = clamp(input && input.progress !== undefined ? input.progress : 0, 0, 1);
    const intensity = input && input.intensity !== undefined ? input.intensity : 0.78;
    const flow = clamp(input && input.flow !== undefined ? input.flow : 0.2, 0, 1);
    this.time = input && input.time !== undefined ? input.time : this.time + safeDt;
    if (input && input.riderId) {
      this.riderId = input.riderId;
    }

    const prevWipeoutStarted = this.events.wipeoutStarted;
    this.clearEvents();
    if (prevWipeoutStarted && this.wipeoutTime === 0) {
      this.events.wipeoutStarted = true;
    }

    if (this.wipeoutActive) {
      return this.stepWipeout(safeDt, intensity);
    }

    if (jumpPressed) {
      this.jumpBufferTimer = T.jumpBufferTime;
    } else if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - safeDt);
    }

    if (this.splashPulse > 0) this.splashPulse = Math.max(0, this.splashPulse - safeDt * 2.2);
    if (this.noseDip > 0) this.noseDip = Math.max(0, this.noseDip - safeDt * 3.8);
    if (this.camShake > 0) this.camShake = Math.max(0, this.camShake - safeDt * T.camShakeDecay);
    if (this.crestCooldownTimer > 0) this.crestCooldownTimer = Math.max(0, this.crestCooldownTimer - safeDt);

    // 1. Sample wave geometry at current position (dual nose/tail + left/right rails)
    this.prevWavePitch = this.wavePitch;
    this.sampleWave(this.playerX, this.playerZ, this.time, intensity);

    // 2. Rail-angle spring-damper (rider leans weight onto inside rail up to +-0.58 rad ~ 33 deg)
    const steerNorm = clamp(steer / 1.0, -1.15, 1.15);
    const targetRail = this.grounded
      ? clamp(steerNorm * T.maxRailAngle, -T.maxRailAngle, T.maxRailAngle)
      : clamp(steerNorm * T.maxRailAngle * 0.65, -T.maxRailAngle * 0.7, T.maxRailAngle * 0.7);
    const railK = this.grounded ? T.railSpringK : T.railSpringK * 0.48;
    const railC = this.grounded ? T.railDampC : T.railDampC * 0.75;
    const railAcc = railK * (targetRail - this.railAngle) - railC * this.railVel;
    this.prevRailAngle = this.railAngle;
    this.railVel += railAcc * safeDt;
    this.railAngle = clamp(this.railAngle + this.railVel * safeDt, -T.maxRailAngle, T.maxRailAngle);

    // 3. Wave-face gravity acceleration, pumping & carve energy
    const sinPitch = Math.sin(this.wavePitch);
    const speedRatio = clamp((this.speed - 18) / 26, 0.25, 1.35);
    const absRailNorm = Math.abs(this.railAngle) / T.maxRailAngle;
    const railRate = Math.abs(this.railAngle - this.prevRailAngle) / safeDt;

    // Pumping rail-to-rail aggressively builds carveEnergy & slight speed boost
    if (this.grounded) {
      const pumpGain = clamp(railRate * 0.22, 0, 1.1) * (0.45 + 0.55 * absRailNorm);
      this.carveEnergy = clamp(this.carveEnergy + (pumpGain * 0.85 - 0.34) * safeDt, 0, 1);

      // Climbing steep faces stores popCharge for explosive crest launches
      if (this.wavePitch > 0.06) {
        this.popCharge = clamp(this.popCharge + this.wavePitch * 2.2 * safeDt, 0, 1);
      } else {
        this.popCharge = Math.max(0, this.popCharge - safeDt * 0.75);
      }
    } else {
      this.carveEnergy = Math.max(0, this.carveEnergy - safeDt * 0.18);
      this.popCharge = Math.max(0, this.popCharge - safeDt * 1.4);
    }

    const baseTargetSpeed = T.baseSpeed + progress * T.progressSpeedAdd + flow * T.flowSpeedAdd;
    let speedAcc = (baseTargetSpeed - this.speed) * T.speedFollowRate;

    if (this.grounded) {
      // Negative wavePitch (nose lower than tail) = dropping DOWN swell face => strong gravity surge!
      // Positive wavePitch (nose higher than tail) = climbing UP face => gentle climb resistance!
      const gravityAccel = -T.waveGravityAccel * sinPitch;
      const carveDrag = -T.carveDragCoeff * absRailNorm * absRailNorm;
      const pumpThrust = T.pumpBoostCoeff * this.carveEnergy * (0.4 + 0.6 * clamp(railRate * 0.35, 0, 1));
      speedAcc += gravityAccel + carveDrag + pumpThrust;
    } else {
      // Slight aerodynamic drag in air, preserving crest momentum
      speedAcc = -1.6;
    }
    this.speed = clamp(this.speed + speedAcc * safeDt, T.minSpeed, T.maxSpeed);

    // 4. Lateral rail-bite carving momentum + cross-slope downhill drift + slip-angle yaw
    const sinRail = Math.sin(this.railAngle);
    if (this.grounded) {
      const railThrust = sinRail * T.railThrustAccel * (0.80 + 0.38 * speedRatio);
      const carveMomentumBoost = 1 + this.carveEnergy * 0.16;
      const finDrag = -this.vx * T.finGripDrag;
      const slopePush = -this.dhdx * T.slopeSidePush;
      this.vx += (railThrust * carveMomentumBoost + finDrag + slopePush) * safeDt;
    } else {
      // Minimal mid-air horizontal drift tweak, preserving takeoff vector
      this.vx += (steerNorm * 5.2 * T.airCarveAuthority - this.vx * 0.28) * safeDt;
    }
    this.vx = clamp(this.vx, -T.maxCarveVx, T.maxCarveVx);

    // Heading yaw follows rail angle & lateral velocity; tail slips outward during aggressive carves
    const targetHeadingYaw = clamp(
      (this.vx / T.maxCarveVx) * T.maxHeadingYaw * 0.58 + sinRail * T.maxHeadingYaw * 0.62,
      -T.maxHeadingYaw,
      T.maxHeadingYaw
    );
    const yawAcc = T.yawSpringK * (targetHeadingYaw - this.headingYaw) - T.yawDampC * this.headingYawVel;
    this.headingYawVel += yawAcc * safeDt;
    this.headingYaw = clamp(this.headingYaw + this.headingYawVel * safeDt, -T.maxHeadingYaw, T.maxHeadingYaw);

    const carveForce = this.grounded ? absRailNorm * absRailNorm * speedRatio : 0;
    const targetSlip = clamp(
      this.railAngle * 0.24 * carveForce * (this.vx * this.railAngle >= 0 ? 1 : 0.35),
      -T.maxSlipAngle,
      T.maxSlipAngle
    );
    this.slipAngle += (targetSlip - this.slipAngle) * expAlpha(safeDt, 0.09);

    if (this.grounded) {
      this.airRoll *= expAlpha(safeDt, 0.05) < 1 ? Math.exp(-safeDt / 0.06) : 0;
      this.airYaw *= Math.exp(-safeDt / 0.07);
    } else {
      const airTargetRoll = steerNorm * 0.36;
      const airTargetYaw = steerNorm * 0.22;
      this.airRoll += (airTargetRoll - this.airRoll) * expAlpha(safeDt, 0.14);
      this.airYaw += (airTargetYaw - this.airYaw) * expAlpha(safeDt, 0.16);
    }
    this.boardYaw = this.headingYaw + this.slipAngle + (this.grounded ? 0 : this.airYaw * 0.35);

    // 5. Advance horizontal position & re-sample wave height at new location
    const distDelta = this.speed * safeDt;
    this.playerX += this.vx * safeDt;
    this.playerZ -= distDelta;
    this.sampleWave(this.playerX, this.playerZ, this.time, intensity);

    // 6. Vertical wave-contour tracking, crest launch, jump & knee-suspension landing
    const ev = this.events;
    if (this.grounded) {
      this.coyoteTimer = T.coyoteTime;
      const waveRiseVy = (-this.dhdz * this.speed + this.dhdx * this.vx) * 0.78;
      this.playerY = this.waterH;
      this.vy = waveRiseVy;
      this.wetness = clamp(this.wetness + safeDt * 5.0, 0, 1);

      // Wave-face compression load pushes slightly into knees when climbing up a steep face
      const climbLoad = this.wavePitch > 0 ? this.wavePitch * T.climbLoadFactor * speedRatio * 0.16 : 0;
      const targetKnee = clamp(climbLoad + absRailNorm * 0.06, 0, T.kneeMaxCompress * 0.65);
      const kneeAcc = T.kneeSpringK * (targetKnee - this.kneeCompress) - T.kneeDampC * this.kneeVel;
      this.kneeVel += kneeAcc * safeDt;
      this.kneeCompress = clamp(this.kneeCompress + this.kneeVel * safeDt, -0.08, T.kneeMaxCompress);

      // Crest convexity check: center water higher than nose-to-tail chord means a convex wave lip
      const chordAtCenter = this.hTail + (this.hNose - this.hTail) * 0.229;
      const crestConvexity = this.waterH - chordAtCenter;
      const naturalCrestLaunch =
        this.crestCooldownTimer <= 0 &&
        waveRiseVy > T.crestLaunchMinVy &&
        this.dhdz < T.crestLaunchSlope &&
        (crestConvexity > T.crestCurvatureMin || this.wavePitch < this.prevWavePitch - 0.015);

      if (this.jumpBufferTimer > 0) {
        this.jumpBufferTimer = 0;
        this.grounded = false;
        this.coyoteTimer = 0;
        const boost = Math.max(0, waveRiseVy) * T.jumpWaveBoost + this.popCharge * T.jumpPopBoost;
        this.vy = Math.max(waveRiseVy + 7.2, T.jumpVyBase + boost);
        this.popCharge = 0;
        this.airTime = 0;
        this.kneeVel = -1.9; // Crisp leg extension pop!
        this.wetness = 0.85;
        ev.launched = true;
        ev.launchType = 'jump';
      } else if (naturalCrestLaunch) {
        this.grounded = false;
        this.coyoteTimer = 0;
        this.vy = Math.max(waveRiseVy * 1.18, 6.8 + this.popCharge * 1.4);
        this.popCharge = 0;
        this.airTime = 0;
        this.kneeVel = -1.1;
        this.wetness = 0.88;
        ev.launched = true;
        ev.launchType = 'crest';
      }
    } else {
      if (this.coyoteTimer > 0) {
        this.coyoteTimer = Math.max(0, this.coyoteTimer - safeDt);
        if (this.jumpBufferTimer > 0 && this.coyoteTimer > 0) {
          this.jumpBufferTimer = 0;
          this.coyoteTimer = 0;
          this.vy = Math.max(this.vy + 6.4, T.jumpVyBase + this.popCharge * T.jumpPopBoost);
          this.popCharge = 0;
          ev.launched = true;
          ev.launchType = 'jump';
        }
      }

      // Gravity + gentle airborne lift/float near apex so big airs feel lofty & controlled
      const apexFloat = Math.abs(this.vy) < 3.0 ? 0.88 : 1.0;
      this.vy -= T.gravity * apexFloat * safeDt;
      this.playerY += this.vy * safeDt;
      this.airTime += safeDt;
      this.wetness = Math.max(0.12, this.wetness - safeDt * 1.4);

      // Rebound knees toward neutral athletic readiness mid-air
      const airKneeAcc = T.kneeSpringK * 0.45 * (0.04 - this.kneeCompress) - T.kneeDampC * 0.7 * this.kneeVel;
      this.kneeVel += airKneeAcc * safeDt;
      this.kneeCompress = clamp(this.kneeCompress + this.kneeVel * safeDt, -0.10, T.kneeMaxCompress);

      if (this.playerY <= this.waterH) {
        const impactVy = Math.max(0, -this.vy);
        const waveRiseVy = (-this.dhdz * this.speed + this.dhdx * this.vx) * 0.65;
        const relImpact = Math.max(1.5, impactVy + Math.max(0, waveRiseVy * 0.45));
        const completedAir = this.airTime;

        this.playerY = this.waterH;
        this.grounded = true;
        this.vy = waveRiseVy;
        this.wetness = 1.0;
        this.crestCooldownTimer = T.crestCooldown;

        // Knee-suspension landing compression + nose slap proportional to impact speed
        const impactNorm = clamp(relImpact / 14.0, 0.15, 1.5);
        this.kneeVel += clamp(relImpact * 0.48, 1.1, 6.8);
        this.kneeCompress = clamp(this.kneeCompress + impactNorm * 0.14, 0, T.kneeMaxCompress);
        this.noseDip = clamp(impactNorm * 0.85, 0.12, 1.0);
        this.splashPulse = clamp(0.45 + impactNorm * 0.65, 0.45, 1.25);
        this.camShake = clamp(this.camShake + impactNorm * 0.65, 0, 1.0);

        if (completedAir > 0.35) {
          this.peakAir = Math.max(this.peakAir, completedAir);
        }

        ev.landed = true;
        ev.airDuration = completedAir;
        ev.impactSpeed = relImpact;
        ev.splashIntensity = clamp(relImpact / 9.5, 0.35, 1.5);
        this.airTime = 0;
      }
    }

    // Legacy-compatible splashDip reflects live knee crouch + nose slap
    this.splashDip = clamp(this.kneeCompress * 0.95 + this.noseDip * 0.25, 0, 0.85);

    // 7. Continuous spray & bow chop events
    if (this.grounded) {
      const carveStrength = clamp((Math.abs(this.railAngle) - 0.11) / (T.maxRailAngle - 0.11), 0, 1);
      if (carveStrength > 0.08 && Math.abs(this.vx) > 3.2) {
        ev.carveSpraySide = this.railAngle > 0 ? -1 : 1;
        ev.carveSprayStrength = clamp(carveStrength * (0.65 + 0.55 * speedRatio + 0.22 * this.carveEnergy), 0, 1.4);
      }
      const slopeChop = Math.abs(this.wavePitch) * 1.45 + Math.abs(this.waveCrossRoll) * 0.9;
      ev.bowChopStrength = clamp((0.18 + slopeChop) * (0.45 + 0.55 * speedRatio) * (0.7 + 0.3 * intensity), 0, 1);
    }

    // 8. High-frequency chop chatter (speed + intensity scaled, zeroed smoothly mid-air!)
    const targetChop = this.grounded
      ? clamp((this.speed / 30.0) * (0.55 + 0.45 * intensity) * (0.65 + 0.35 * Math.min(1, Math.abs(this.dhdz) * 4)), 0, 1.35)
      : 0;
    this.chopAmount += (targetChop - this.chopAmount) * expAlpha(safeDt, this.grounded ? 0.08 : 0.045);
    this.chopPhase += safeDt * (18.0 + this.speed * 0.95);

    const chopY =
      this.chopAmount *
      T.chopOffsetY *
      (Math.sin(this.chopPhase * 1.7) * 0.62 + Math.sin(this.chopPhase * 3.1 + 1.4) * 0.38);
    const chopX =
      this.chopAmount *
      T.chopOffsetX *
      (Math.sin(this.chopPhase * 2.3 + 0.7) * 0.65 + Math.cos(this.chopPhase * 4.1) * 0.35);
    const chopPitch =
      this.chopAmount *
      T.chopPitch *
      (Math.sin(this.chopPhase * 1.9 + 0.3) * 0.6 + Math.cos(this.chopPhase * 3.7 + 2.1) * 0.4);
    const chopRoll =
      this.chopAmount *
      T.chopRoll *
      (Math.sin(this.chopPhase * 2.7 + 1.1) * 0.58 + Math.sin(this.chopPhase * 4.3 + 0.4) * 0.42);

    // 9. GoPro head-lagged horizon-stabilized camera
    const fullBoardRoll = this.grounded
      ? -this.railAngle - this.waveCrossRoll * 0.72
      : -this.airRoll - this.railAngle * 0.42;
    const targetCamRoll = clamp(fullBoardRoll * T.camRollRatio, -0.32, 0.32);
    const targetCamPitch = clamp(
      T.camPitchBase +
        (this.grounded
          ? this.wavePitch * T.camPitchWaveRatio
          : clamp(Math.atan2(this.vy, Math.max(18, this.speed)), -0.34, 0.36) * 0.52 + T.camPitchAirLift) -
        this.kneeCompress * 0.24 -
        this.noseDip * 0.14,
      -0.44,
      0.40
    );
    const targetCamYaw = clamp(-this.headingYaw * T.camYawFollowRatio, -0.14, 0.14);
    const targetFov = clamp(
      T.fovBase + ((this.speed - 24) / 22) * T.fovSpeedSpan + flow * T.fovFlowAdd,
      T.fovMin,
      T.fovMax
    );

    this.camRoll += (targetCamRoll - this.camRoll) * expAlpha(safeDt, T.camRollLagTau);
    this.camPitch += (targetCamPitch - this.camPitch) * expAlpha(safeDt, T.camPitchLagTau);
    this.camYaw += (targetCamYaw - this.camYaw) * expAlpha(safeDt, T.camYawLagTau);
    this.fovDeg += (targetFov - this.fovDeg) * expAlpha(safeDt, 0.25);

    // Lateral upper-body head lean into the carve
    const targetLatLean = clamp(sinRail * T.camLatLeanMax, -T.camLatLeanMax, T.camLatLeanMax);
    this.camLatOffset += (targetLatLean - this.camLatOffset) * expAlpha(safeDt, 0.095);

    // Micro-shake on splashdown impact + tiny chop texture (20% of board chatter)
    this.camShakePhase += safeDt * 68.0;
    const shakeX = this.camShake * Math.sin(this.camShakePhase * 1.13) * 0.045;
    const shakeY = this.camShake * Math.cos(this.camShakePhase * 1.47) * 0.055;
    const shakeRoll = this.camShake * Math.sin(this.camShakePhase * 1.91) * 0.018;

    this.camPos[0] = this.playerX + this.camLatOffset + shakeX;
    this.camPos[1] = this.playerY + T.eyeHeightBase - this.kneeCompress + chopY * 0.22 + shakeY;
    this.camPos[2] = this.playerZ;
    this.camRoll += shakeRoll * 0.35;

    // 10. Independent camera-relative board motion (board snaps cleanly with railAngle while GoPro head lags ~70ms!)
    const targetBoardLocalRoll = clamp(fullBoardRoll - this.camRoll, -0.48, 0.48);
    this.boardLocalRoll += (targetBoardLocalRoll - this.boardLocalRoll) * expAlpha(safeDt, 0.018);
    this.boardLocalRollVel = (targetBoardLocalRoll - this.boardLocalRoll) / safeDt;
    this.boardLocalRoll = clamp(this.boardLocalRoll, -0.52, 0.52);

    const targetBoardLocalPitch = this.grounded
      ? clamp(
          T.boardBasePitch + (this.wavePitch - (this.camPitch - T.camPitchBase)) * 0.85 - this.noseDip * 0.14,
          T.boardLocalPitchMin,
          T.boardLocalPitchMax
        )
      : clamp(
          T.boardAirPitch + clamp(this.vy / Math.max(18, this.speed), -0.35, 0.4) * 0.16,
          0.08,
          T.boardLocalPitchMax
        );
    const boardPitchAcc = 240 * (targetBoardLocalPitch - this.boardLocalPitch) - 24 * this.boardLocalPitchVel;
    this.boardLocalPitchVel += boardPitchAcc * safeDt;
    this.boardLocalPitch = clamp(
      this.boardLocalPitch + this.boardLocalPitchVel * safeDt,
      T.boardLocalPitchMin,
      T.boardLocalPitchMax
    );

    // Kicking feet/tail slightly outward when edging hard, with slip-angle sway
    const targetShiftX = clamp(-sinRail * 0.20 - this.slipAngle * 0.38, -0.24, 0.24);
    const shiftAcc = 88 * (targetShiftX - this.boardShiftX) - 14 * this.boardShiftXVel;
    this.boardShiftXVel += shiftAcc * safeDt;
    this.boardShiftX = clamp(this.boardShiftX + this.boardShiftXVel * safeDt, -0.26, 0.26);

    const targetOffsetZ =
      T.boardBaseZ +
      (this.grounded ? clamp(this.wavePitch * 0.18, -0.07, 0.08) + absRailNorm * 0.05 : -0.06);
    this.boardOffsetZ += (targetOffsetZ - this.boardOffsetZ) * expAlpha(safeDt, 0.10);

    this.updateBoardTransforms(chopX, chopY, chopPitch, chopRoll, shakeX);
    this.syncOutputs(distDelta);
    return this.state;
  }

  syncOutputs(distDelta) {
    const ws = this.wakeState;
    ws.active = this.wipeoutActive && this.underwaterDepth > 0.72 ? 0 : 1;
    ws.carve = this.vx;
    ws.speed = this.speed;
    ws.splashPulse = this.splashPulse;

    const st = this.state;
    st.playerX = this.playerX;
    st.playerY = this.playerY;
    st.playerZ = this.playerZ;
    st.vx = this.vx;
    st.vy = this.vy;
    st.speed = this.speed;
    st.distanceDelta = distDelta;
    st.grounded = this.grounded;
    st.airTime = this.airTime;
    st.peakAir = this.peakAir;
    st.waterH = this.waterH;
    st.hTail = this.hTail;
    st.hNose = this.hNose;
    st.hLeft = this.hLeft;
    st.hRight = this.hRight;
    st.wavePitch = this.wavePitch;
    st.waveCrossRoll = this.waveCrossRoll;
    st.railAngle = this.railAngle;
    st.headingYaw = this.headingYaw;
    st.slipAngle = this.slipAngle;
    st.boardYaw = this.boardYaw;
    st.carveEnergy = this.carveEnergy;
    st.popCharge = this.popCharge;
    st.kneeCompress = this.kneeCompress;
    st.wetness = this.wetness;
    st.noseDip = this.noseDip;
    st.chopAmount = this.chopAmount;
    st.splashDip = this.splashDip;
    st.splashPulse = this.splashPulse;
    st.wipeoutActive = this.wipeoutActive;
    st.wipeoutDone = this.wipeoutDone;
    st.wipeoutTime = this.wipeoutTime;
    st.wipeoutProgress = this.wipeoutProgress;
    st.underwaterDepth = this.underwaterDepth;
    st.camPitch = this.camPitch;
    st.camRoll = this.camRoll;
    st.camYaw = this.camYaw;
    st.fovDeg = this.fovDeg;
    st.camShake = this.camShake;
  }
}
