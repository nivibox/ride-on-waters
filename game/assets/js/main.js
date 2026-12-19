import { initSdk, saveProgress } from './sdk.js';
import { getWaveHeight, getMoodColors } from './wave.js';
import { OceanRenderer } from './ocean.js';
import { LensFxOverlay } from './fx.js';
import { SurfPhysics } from './physics.js';
import { PIER_PILINGS } from './world_assets.js';
import {
  unlockAudio,
  setMuted,
  isMuted,
  startAmbience,
  stopAmbience,
  updateOceanAudio,
  playSplashdown,
  playJumpLaunch,
  playNearMiss,
  playSurgeGate,
  playFishSplash,
  playThunder,
  playWipeout,
  playGameOver
} from './audio.js';

const glCanvas = document.getElementById('gl-canvas');
const fxCanvas = document.getElementById('fx-canvas');

const hud = document.getElementById('hud');
const hudScore = document.getElementById('hud-score');
const hudDist = document.getElementById('hud-dist');
const hudMood = document.getElementById('hud-mood');
const hudMult = document.getElementById('hud-mult');
const hudFlowFill = document.getElementById('hud-flow-fill');
const btnJump = document.getElementById('btn-jump');

const overlayTitle = document.getElementById('overlay-title');
const overlayPause = document.getElementById('overlay-pause');
const overlayGameover = document.getElementById('overlay-gameover');

const titleBestRow = document.getElementById('title-best-row');
const titleBestScore = document.getElementById('title-best-score');
const titleBestDist = document.getElementById('title-best-dist');

const resScore = document.getElementById('res-score');
const resBest = document.getElementById('res-best');
const resDist = document.getElementById('res-dist');
const resAir = document.getElementById('res-air');
const resNewBest = document.getElementById('res-new-best');

const btnPlay = document.getElementById('btn-play');
const btnTitleMute = document.getElementById('btn-title-mute');
const btnMute = document.getElementById('btn-mute');
const btnPause = document.getElementById('btn-pause');
const btnResume = document.getElementById('btn-resume');
const btnPauseRestart = document.getElementById('btn-pause-restart');
const btnPauseMute = document.getElementById('btn-pause-mute');
const btnRestart = document.getElementById('btn-restart');

const riderSlots = Array.from(document.querySelectorAll('.rider-slot'));
const heroFullImg = document.getElementById('hero-full-img');
const heroName = document.getElementById('hero-name');
const heroStyle = document.getElementById('hero-style');
const heroSwatch = document.getElementById('hero-swatch');
const btnPrevRider = document.getElementById('btn-prev-rider');
const btnNextRider = document.getElementById('btn-next-rider');

const RIDERS = {
  brock: {
    name: 'Brock',
    style: 'Volcanic Carbon',
    colors: ['#d9421e', '#24262e', '#f59424']
  },
  marcus: {
    name: 'Marcus',
    style: 'Sunburst Gold',
    colors: ['#f2a324', '#173d85', '#fac738']
  },
  maya: {
    name: 'Maya',
    style: 'Coral Pearl',
    colors: ['#24c2b3', '#faf2eb', '#eb4d66']
  }
};
const RIDER_ORDER = ['brock', 'marcus', 'maya'];

const FIXED_DT = 1 / 60;

const renderer = new OceanRenderer(glCanvas);
const fx = new LensFxOverlay(fxCanvas);
const physics = new SurfPhysics('brock');

const state = {
  phase: 'title', // title | playing | wipeout | paused | gameover
  width: 1280,
  height: 800,
  dpr: 1,
  time: 0,
  playerX: 0,
  playerY: 0,
  playerZ: 0,
  vx: 0,
  vy: 0,
  speed: 25,
  grounded: true,
  airTime: 0,
  peakAir: 0,
  camPos: [0, 4.75, 1.55],
  camPitch: -0.22,
  camRoll: 0,
  camYaw: 0,
  fovDeg: 56,
  score: 0,
  distance: 0,
  flow: 0.2,
  mult: 1,
  lightning: 0,
  lightningTimer: 4,
  spawnZ: -45,
  obstacles: [],
  riderId: 'brock',
  keys: { left: false, right: false, jump: false },
  pointer: { active: false, id: null, lastX: 0, lastY: 0, dragSteer: 0 },
  titlePointer: { x: 0, y: 0, tx: 0, ty: 0 },
  titleOrbitOverride: null,
  saveData: { schema: 1, bestScore: 0, bestDistance: 0, bestAir: 0, gamesPlayed: 0, riderId: 'brock' },
  physState: physics.reset(0, 0, 0, 0.78, 'brock'),
  sprayAccum: 0,
  pierMistAccum: 0
};

function resize() {
  const rect = glCanvas.getBoundingClientRect();
  state.width = Math.max(320, rect.width || window.innerWidth);
  state.height = Math.max(320, rect.height || window.innerHeight);
  state.dpr = Math.min(2, window.devicePixelRatio || 1);
  glCanvas.width = Math.round(state.width * state.dpr);
  glCanvas.height = Math.round(state.height * state.dpr);
  fx.resize(state.width, state.height, state.dpr);
}

function getProgress() {
  return Math.min(1, state.distance / 1800);
}

function getIntensity() {
  return 0.78 + getProgress() * 0.78;
}

function getMoodLabel(p) {
  if (p < 0.42) return 'Tropical';
  if (p < 0.75) return 'Sunset';
  return 'Storm';
}

function syncMuteButtons() {
  const m = isMuted();
  btnMute.classList.toggle('is-muted', m);
  btnTitleMute.classList.toggle('is-muted', m);
  btnPauseMute.textContent = m ? 'Sound: Off' : 'Sound: On';
}

function syncHud() {
  hudScore.textContent = Math.floor(state.score).toLocaleString();
  hudDist.textContent = `${Math.floor(state.distance)}m`;

  hudMood.textContent = getMoodLabel(getProgress());
  state.mult = 1 + Math.floor(state.flow * 3.99);
  hudMult.textContent = `×${state.mult}`;
  hudFlowFill.style.width = `${Math.round(Math.max(5, state.flow * 100))}%`;
}

function selectRider(riderId, persist = true) {
  const id = RIDERS[riderId] ? riderId : 'brock';
  const meta = RIDERS[id];
  state.riderId = id;
  physics.setRider(id);
  renderer.heroRider.setRider(id);

  overlayTitle.addEventListener('pointermove', e => {
  if (state.phase !== 'title') return;
  const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
  const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
  state.titlePointer.tx = Math.max(-1, Math.min(1, nx));
  state.titlePointer.ty = Math.max(-1, Math.min(1, ny));
});
overlayTitle.addEventListener('pointerleave', () => {
  state.titlePointer.tx = 0;
  state.titlePointer.ty = 0;
});

for (const slot of riderSlots) {
    const active = slot.dataset.rider === id;
    slot.classList.toggle('is-selected', active);
    slot.setAttribute('aria-pressed', active ? 'true' : 'false');
  }

  if (heroName) heroName.textContent = meta.name;
  if (heroStyle) heroStyle.textContent = meta.style;
  if (heroSwatch) {
    const bars = heroSwatch.querySelectorAll('i');
    meta.colors.forEach((c, idx) => {
      if (bars[idx]) bars[idx].style.background = c;
    });
  }

  if (persist && state.saveData.riderId !== id) {
    state.saveData = { ...state.saveData, riderId: id };
    saveProgress(state.saveData);
  }
}

function stepRider(delta) {
  const idx = RIDER_ORDER.indexOf(state.riderId);
  const next = RIDER_ORDER[(idx + delta + RIDER_ORDER.length) % RIDER_ORDER.length];
  unlockAudio();
  selectRider(next, true);
}

function updateTitleBest() {
  if (state.saveData.bestScore > 0) {
    titleBestScore.textContent = state.saveData.bestScore.toLocaleString();
    titleBestDist.textContent = `${state.saveData.bestDistance}m`;
    titleBestRow.classList.remove('is-hidden');
  } else {
    titleBestRow.classList.add('is-hidden');
  }
}

const ROCK_KINDS = ['sea_stack', 'boulder_shelf', 'reef_cluster', 'sea_arch'];
let rockSeq = 0;

function spawnCluster(zBase) {
  let laneX = state.playerX + (Math.random() - 0.5) * 30;
  // Keep opening 75m fair so players never spawn dead-center into an immediate cliff wall
  if (zBase > -82 && Math.abs(laneX - state.playerX) < 5.8) {
    laneX = state.playerX + (laneX >= state.playerX ? 1 : -1) * (6.2 + Math.random() * 5.0);
  }
  const r = Math.random();
  const intensity = getIntensity();

  if (r < 0.54) {
    const rockKind = ROCK_KINDS[rockSeq++ % ROCK_KINDS.length];
    const waterY = getWaveHeight(laneX, zBase, state.time, intensity);
    const scale =
      rockKind === 'sea_arch'
        ? 1.15 + Math.random() * 0.25
        : rockKind === 'reef_cluster'
          ? 1.15 + Math.random() * 0.35
          : 1.25 + Math.random() * 0.65;
    // Anchored firmly to seabed (fixed world Y!) so real ocean waves surge UP and DOWN against stationary stone!
    const anchoredY = rockKind === 'sea_arch' ? 0.35 : rockKind === 'boulder_shelf' ? 0.10 : 0.20;
    state.obstacles.push({
      type: 'rock',
      rockKind,
      x: laneX,
      y: anchoredY,
      waterY,
      z: zBase,
      scale,
      rotY: rockKind === 'sea_arch' ? (Math.random() - 0.5) * 0.35 : Math.random() * Math.PI * 2,
      crashCooldown: Math.random() * 0.6,
      nearMissed: false,
      threaded: false,
      hit: false
    });
  } else if (r < 0.80) {
    // Low-arcing wave-skimming Pacific Blue Marlin breaching across open water (clear of rocks!)
    const fromLeft = Math.random() < 0.5;
    let startX = state.playerX + (fromLeft ? -13 : 13);
    const vx = (fromLeft ? 1 : -1) * (9.5 + Math.random() * 4.5);
    // Skip marlin spawn if a coastal rock is directly in its breach lane (prevents shark-wing clipping)
    const rockTooClose = state.obstacles.some(
      ob => ob.type === 'rock' && Math.abs(ob.z - zBase) < 14 && Math.abs(ob.x - startX) < 10
    );
    if (rockTooClose) {
      startX += (fromLeft ? -1 : 1) * 9;
    }
    const wY = getWaveHeight(startX, zBase, state.time, intensity);
    state.obstacles.push({
      type: 'fish',
      x: startX,
      y: wY - 1.25,
      waterY: wY,
      z: zBase,
      vx,
      vy: 6.4 + Math.random() * 2.2,
      pitch: 0,
      yaw: vx >= 0 ? Math.PI * 0.5 : -Math.PI * 0.5,
      roll: 0,
      scale: 1.35,
      breachTriggered: false,
      reentryTriggered: false,
      nearMissed: false,
      hit: false
    });
  } else {
    // Photorealistic Twin Maritime Channel Buoys
    const gx = state.playerX + (Math.random() - 0.5) * 18;
    const waterY = getWaveHeight(gx, zBase, state.time, intensity);
    state.obstacles.push({
      type: 'gate',
      x: gx,
      y: waterY,
      waterY,
      z: zBase,
      collected: false
    });
  }
}

function triggerJump() {
  if (state.phase !== 'playing') return;
  physics.requestJump();
}

function startRun() {
  unlockAudio();
  startAmbience();
  state.phase = 'playing';

  const params = new URLSearchParams(window.location.search);
  const previewMood = params.get('previewMood');
  state.distance = previewMood === 'sunset' ? 860 : previewMood === 'storm' ? 1620 : 0;

  const initIntensity = getIntensity();
  state.physState = physics.reset(0, 0, state.time, initIntensity, state.riderId);
  state.playerX = state.physState.playerX;
  state.playerY = state.physState.playerY;
  state.playerZ = state.physState.playerZ;
  state.vx = 0;
  state.vy = 0;
  state.speed = state.physState.speed;
  state.grounded = true;
  state.airTime = 0;
  state.peakAir = 0;
  state.score = 0;
  state.flow = 0.2;
  state.mult = 1;
  state.obstacles = [];
  state.spawnZ = -48;
  state.sprayAccum = 0;

  fx.reset();
  fx.setUnderwater(0);
  renderer.spray.reset();

  for (let i = 0; i < 9; i++) {
    spawnCluster(state.spawnZ);
    state.spawnZ -= 21 + Math.random() * 11;
  }

  // Initial subtle ocean mist beads on outer lens rim
  fx.addDroplets(3, { minRadius: 1.8, maxRadius: 4.5, mist: true });

  overlayTitle.classList.add('is-hidden');
  overlayPause.classList.add('is-hidden');
  overlayGameover.classList.add('is-hidden');
  hud.classList.remove('is-hidden');
  btnJump.classList.remove('is-hidden');
  syncHud();
}

function pauseGame() {
  if (state.phase !== 'playing') return;
  stopAmbience();
  state.phase = 'paused';
  state.pointer.active = false;
  state.pointer.dragSteer = 0;
  overlayPause.classList.remove('is-hidden');
}

function resumeGame() {
  if (state.phase !== 'paused') return;
  unlockAudio();
  startAmbience();
  state.phase = 'playing';
  overlayPause.classList.add('is-hidden');
}

function endRun() {
  state.phase = 'gameover';
  stopAmbience();
  playGameOver();

  const finalScore = Math.floor(state.score);
  const finalDist = Math.floor(state.distance);
  const isNewBest = finalScore > state.saveData.bestScore;
  const nextSave = {
    schema: 1,
    bestScore: Math.max(state.saveData.bestScore, finalScore),
    bestDistance: Math.max(state.saveData.bestDistance, finalDist),
    bestAir: Math.max(state.saveData.bestAir, Math.round(state.peakAir * 10) / 10),
    gamesPlayed: state.saveData.gamesPlayed + 1,
    riderId: state.riderId
  };
  state.saveData = nextSave;
  saveProgress(nextSave);

  resScore.textContent = finalScore.toLocaleString();
  resBest.textContent = nextSave.bestScore.toLocaleString();
  resDist.textContent = `${finalDist}m`;
  resAir.textContent = `${state.peakAir.toFixed(1)}s`;
  resNewBest.classList.toggle('is-hidden', !isNewBest || finalScore === 0);

  btnJump.classList.add('is-hidden');
  overlayGameover.classList.remove('is-hidden');
  updateTitleBest();
}

function stepSimulation(dt) {
  state.time += dt;

  const progress = getProgress();
  const intensity = getIntensity();
  const mood = getMoodColors(progress);
  fx.setMood(mood, mood.stormMix);

  // Storm lightning + rolling thunder
  if (mood.stormMix > 0.3 && state.phase === 'playing') {
    state.lightningTimer -= dt;
    if (state.lightningTimer <= 0) {
      state.lightning = 0.78;
      state.lightningTimer = 4.5 + Math.random() * 6.5;
      playThunder();
    }
  }
  if (state.lightning > 0) {
    state.lightning = Math.max(0, state.lightning - dt * 3.5);
  }

  if (state.phase === 'title') {
    const isPortrait = state.width < state.height * 0.85;
    state.playerX = 0;
    state.playerZ = 0;
    state.playerY = 2.65;

    // Smooth interactive title pointer parallax
    const pLerp = 1.0 - Math.exp(-dt * 5.0);
    state.titlePointer.x += (state.titlePointer.tx - state.titlePointer.x) * pLerp;
    state.titlePointer.y += (state.titlePointer.ty - state.titlePointer.y) * pLerp;
    renderer.heroRider.update(dt, state.time, state.titlePointer.x, state.titlePointer.y);

    // Real 3D camera orbit around the standing 3D surfer (reveals true 3D depth, face profile & board!)
    const orbitYaw = state.titleOrbitOverride !== null
      ? state.titleOrbitOverride
      : Math.sin(state.time * 0.28) * 0.085 + state.titlePointer.x * 0.26;
    const pivotX = 0.0;
    const pivotZ = -4.15;
    const distZ = isPortrait ? 5.75 : 5.55;
    const camY = (isPortrait ? 4.72 : 4.56) + Math.sin(state.time * 0.52) * 0.022;
    state.camPos = [
      pivotX + Math.sin(orbitYaw) * distZ,
      camY,
      pivotZ + Math.cos(orbitYaw) * distZ
    ];
    state.camYaw = orbitYaw;
    state.camPitch = isPortrait ? -0.172 : -0.170;
    state.camRoll = Math.sin(state.time * 0.48) * 0.003;
    state.fovDeg = isPortrait ? 62 : 53;

    // Gentle sunlit ocean sea-mist around the grounded front pier pilings
    state.pierMistAccum += dt;
    if (state.pierMistAccum > 0.22) {
      state.pierMistAccum = 0;
      const p = PIER_PILINGS[Math.floor(Math.random() * 4)];
      const wy = getWaveHeight(p[0], p[1], state.time, 0.32);
      renderer.spray.emitPierMist({ x: p[0], y: wy + 0.12, z: p[1] });
    }
    renderer.spray.update(dt, 0.8, 1.4);
    fx.update(dt);
    return;
  }

  if (state.phase !== 'playing' && state.phase !== 'wipeout') return;

  // Steering input (disabled during wipeout tumble)
  let steer = 0;
  if (state.phase === 'playing') {
    if (state.keys.left) steer -= 1;
    if (state.keys.right) steer += 1;
    if (state.pointer.active) {
      steer += state.pointer.dragSteer;
      state.pointer.dragSteer *= 0.82;
    }
    steer = Math.max(-1.4, Math.min(1.4, steer));
  }

  const jumpPressed = state.phase === 'playing' && state.keys.jump;
  if (state.keys.jump) state.keys.jump = false;

  // Step real hydrodynamic surfboard + GoPro camera physics
  const ps = physics.step(dt, {
    steer,
    jumpPressed,
    progress,
    intensity,
    flow: state.flow,
    time: state.time,
    riderId: state.riderId
  });
  state.physState = ps;
  state.playerX = ps.playerX;
  state.playerY = ps.playerY;
  state.playerZ = ps.playerZ;
  state.vx = ps.vx;
  state.vy = ps.vy;
  state.speed = ps.speed;
  state.grounded = ps.grounded;
  state.airTime = ps.airTime;
  state.peakAir = ps.peakAir;
  state.camPos = ps.camPos;
  state.camPitch = ps.camPitch;
  state.camRoll = ps.camRoll;
  state.camYaw = ps.camYaw;
  state.fovDeg = ps.fovDeg;

  const ev = ps.events;

  if (state.phase === 'playing') {
    state.distance += ps.distanceDelta;
    state.score += ps.distanceDelta * 1.6 * state.mult;
    // Reward dynamic carving & wave pumping in flow meter
    const carveFlowGain = ps.carveEnergy * 0.045 * dt;
    state.flow = Math.max(0.08, Math.min(1.0, state.flow - dt * 0.022 + carveFlowGain));
  }

  // --- Launch & Splashdown Events ---
  if (ev.launched && state.phase === 'playing') {
    playJumpLaunch();
    renderer.spray.emitBowChop({
      x: ps.playerX,
      y: ps.waterH + 0.15,
      z: ps.playerZ - 1.5,
      speed: ps.speed * 1.15,
      intensity: 1.35
    });
    fx.addDroplets(5, { minRadius: 2.2, maxRadius: 5.5, mist: true });
  }

  if (ev.landed && state.phase === 'playing') {
    const impact = Math.max(0.55, ev.impactSpeed / 9.5);
    renderer.spray.emitSplashdown({
      x: ps.playerX,
      y: ps.waterH + 0.08,
      z: ps.playerZ - 1.75,
      impactSpeed: impact
    });
    if (ev.airDuration > 0.30) {
      const airPts = Math.round(ev.airDuration * 160) * state.mult;
      state.score += airPts;
      state.flow = Math.min(1, state.flow + 0.16);
      playSplashdown(Math.min(1.5, impact));
      fx.addSplashDrench(Math.min(1.5, ev.splashIntensity * 1.15));
      fx.addCallout(`AIRTIME +${airPts}`, '#6ef5e6');
    } else {
      playSplashdown(Math.min(1.0, impact * 0.75));
      fx.addDroplets(12, { minRadius: 2.5, maxRadius: 8.5, impact: true });
    }
  }

  // --- Continuous 3D Rail Carve Rooster-Tail Spray + Bow Chop + GoPro Lens Droplets ---
  if (state.phase === 'playing') {
    if (ev.carveSprayStrength > 0.08 && ev.carveSpraySide !== 0) {
      renderer.spray.emitCarveSpray({
        x: ps.playerX,
        y: ps.waterH + 0.10,
        z: ps.playerZ - 1.45,
        side: ev.carveSpraySide,
        speed: ps.speed,
        carveIntensity: ev.carveSprayStrength,
        boardYaw: ps.boardYaw
      });
      if (Math.random() < 0.45 + ev.carveSprayStrength * 0.5) {
        fx.addCarveSpray(ev.carveSpraySide, ev.carveSprayStrength);
      }
      if (Math.random() < 0.14 * ev.carveSprayStrength) {
        fx.addDroplets(1 + (ev.carveSprayStrength > 0.7 ? 1 : 0), {
          side: ev.carveSpraySide,
          minRadius: 2.0,
          maxRadius: 6.5
        });
      }
    }

    if (ev.bowChopStrength > 0.10) {
      renderer.spray.emitBowChop({
        x: ps.playerX,
        y: ps.waterH + 0.06,
        z: ps.playerZ - 1.85,
        speed: ps.speed,
        intensity: ev.bowChopStrength
      });
      state.sprayAccum += dt * (0.45 + ev.bowChopStrength * 0.9);
      if (state.sprayAccum >= 1.0) {
        state.sprayAccum -= 1.0;
        fx.addDroplets(1, {
          minRadius: 1.6,
          maxRadius: 4.5,
          mist: true
        });
      }
    }

    // Driving Storm Rain streaks + continuous rain droplets hitting the camera lens
    if (mood.stormMix > 0.08) {
      renderer.spray.emitStormRain({
        camPos: ps.camPos,
        vx: ps.vx,
        speed: ps.speed,
        stormMix: mood.stormMix
      });
      if (Math.random() < mood.stormMix * 0.55) {
        fx.addDroplets(2 + Math.floor(mood.stormMix * 3), {
          minRadius: 2.0,
          maxRadius: 7.5
        });
      }
    }
  }

  // Feed live motion & underwater depth to GoPro lens droplet physics
  fx.setMotion({
    speed: ps.speed,
    carve: ps.vx,
    roll: ps.camRoll,
    grounded: ps.grounded,
    underwater: ps.underwaterDepth
  });
  fx.setUnderwater(ps.underwaterDepth);
  fx.update(dt);

  // Advance 3D spray particles with realistic ocean wind
  const windX = 1.6 + mood.stormMix * 4.5;
  const windZ = 3.2 + mood.stormMix * 5.2;
  renderer.spray.update(dt, windX, windZ);

  // If currently in visceral 0.85s wipeout tumble, complete once done
  if (state.phase === 'wipeout') {
    updateOceanAudio({
      speedRatio: 0.25,
      carveAmount: 0,
      carveSide: 0,
      airHeight: 0,
      stormMix: mood.stormMix,
      underwaterDepth: ps.underwaterDepth
    });
    if (ev.wipeoutDone) {
      endRun();
    }
    return;
  }

  // Spawn obstacles ahead
  while (state.spawnZ > state.playerZ - 195) {
    spawnCluster(state.spawnZ);
    state.spawnZ -= 17 + Math.random() * 11 - progress * 4;
  }

  // Update anchored rocks, breaching marlins, nautical channel buoys & collisions
  for (let i = state.obstacles.length - 1; i >= 0; i--) {
    const ob = state.obstacles[i];
    if (ob.z > state.playerZ + 18) {
      state.obstacles.splice(i, 1);
      continue;
    }

    if (ob.type === 'rock') {
      // ONLY update waterY — ob.y stays FIXED/anchored to the seabed so waves surge up & down the wet cliff!
      const prevW = ob.waterY;
      ob.waterY = getWaveHeight(ob.x, ob.z, state.time, intensity);
      ob.crashCooldown -= dt;
      const distAhead = state.playerZ - ob.z;
      if (
        ob.crashCooldown <= 0 &&
        distAhead > 4 &&
        distAhead < 62 &&
        Math.abs(ob.x - state.playerX) < 30 &&
        ob.waterY > prevW &&
        ob.waterY > 0.35 * intensity
      ) {
        ob.crashCooldown = 0.38 + Math.random() * 0.45;
        const rad = ob.rockKind === 'sea_arch' ? ob.scale * 2.5 : ob.scale * 1.85;
        renderer.spray.emitRockCrash({
          x: ob.x,
          y: ob.waterY + 0.15,
          z: ob.z,
          radius: rad,
          stormMix: mood.stormMix
        });
      }
    } else if (ob.type === 'fish') {
      const distAhead = state.playerZ - ob.z;
      const localW = getWaveHeight(ob.x, ob.z, state.time, intensity);
      ob.waterY = localW;
      if (distAhead < 56 && !ob.breachTriggered) {
        ob.breachTriggered = true;
        ob.y = localW - 0.2;
        playFishSplash();
        renderer.spray.emitFishBreach({ x: ob.x, y: localW + 0.1, z: ob.z, vy: ob.vy });
      }
      if (ob.breachTriggered) {
        ob.vy -= 18.5 * dt;
        ob.x += ob.vx * dt;
        ob.y += ob.vy * dt;
        if (!ob.reentryTriggered && ob.vy < -1.0 && ob.y <= localW + 0.15) {
          ob.reentryTriggered = true;
          renderer.spray.emitFishBreach({ x: ob.x, y: localW + 0.1, z: ob.z, vy: Math.abs(ob.vy) * 0.65 });
          playFishSplash();
        }
        if (ob.y < localW - 1.5 && ob.vy < 0) {
          ob.y = localW - 1.5;
          ob.vy = 0;
        }
        ob.pitch = -Math.atan2(ob.vy, Math.abs(ob.vx)) * 0.9;
      } else {
        ob.y = localW - 1.35;
      }
    } else if (ob.type === 'gate') {
      ob.waterY = getWaveHeight(ob.x, ob.z, state.time, intensity);
      ob.y = ob.waterY;
    }

    const dx = Math.abs(ob.x - state.playerX);
    const dz = Math.abs(ob.z - state.playerZ);

    if (ob.type === 'gate' && !ob.collected) {
      if (dz < 2.3 && dx < 2.5 && Math.abs(state.playerY - ob.waterY) < 4.5) {
        ob.collected = true;
        state.flow = Math.min(1, state.flow + 0.25);
        const pts = 150 * state.mult;
        state.score += pts;
        playSurgeGate();
        fx.triggerFlash('56, 226, 210', 0.22);
        fx.addDroplets(8, { minRadius: 2.2, maxRadius: 6.5, mist: true });
        fx.addCallout(`CHANNEL SURGE +${pts}`, '#4ef2e2');
      }
      continue;
    }

    if (ob.type === 'rock' || ob.type === 'fish') {
      let collided = false;
      let nearMiss = false;

      if (ob.type === 'rock' && ob.rockKind === 'sea_arch') {
        const c = Math.cos(ob.rotY);
        const s = Math.sin(ob.rotY);
        const halfSpan = 2.72 * ob.scale;
        const p1x = ob.x + c * halfSpan;
        const p1z = ob.z - s * halfSpan;
        const p2x = ob.x - c * halfSpan;
        const p2z = ob.z + s * halfSpan;
        const pillarR = 0.85 * ob.scale;
        const topClearY = ob.y + 3.8 * ob.scale;

        const d1 = Math.hypot(state.playerX - p1x, state.playerZ - p1z);
        const d2 = Math.hypot(state.playerX - p2x, state.playerZ - p2z);
        if ((d1 < pillarR || d2 < pillarR) && state.playerY < topClearY) {
          collided = true;
        } else if (!ob.threaded && !ob.hit && dz < 2.0 && dx < halfSpan - pillarR && state.playerY < topClearY) {
          ob.threaded = true;
          state.flow = Math.min(1, state.flow + 0.22);
          const archPts = 140 * state.mult;
          state.score += archPts;
          playSurgeGate();
          fx.triggerFlash('56, 226, 210', 0.22);
          fx.addCallout(`ARCH THREAD +${archPts}`, '#4ef2e2');
        }
      } else {
        const hitRadX =
          ob.type === 'fish'
            ? 1.25
            : ob.rockKind === 'reef_cluster'
              ? ob.scale * 1.95
              : ob.rockKind === 'boulder_shelf'
                ? ob.scale * 1.65
                : ob.scale * 1.05;
        const topClearY =
          ob.type === 'fish'
            ? ob.y + 1.05
            : ob.rockKind === 'reef_cluster'
              ? ob.y + ob.scale * 1.9
              : ob.rockKind === 'boulder_shelf'
                ? ob.y + ob.scale * 2.2
                : ob.y + ob.scale * 3.3;
        const botClearY = ob.y - 1.5;

        if (dz < 1.8 && dx < hitRadX && state.playerY < topClearY && state.playerY > botClearY) {
          collided = true;
        } else if (!ob.nearMissed && !ob.hit && dz < 2.4 && dx < hitRadX + 2.4) {
          nearMiss = true;
        }
      }

      if (collided) {
        if (!ob.hit) {
          ob.hit = true;
          state.phase = 'wipeout';
          const impactDirX = state.playerX >= ob.x ? 1 : -1;
          physics.triggerWipeout(impactDirX);
          renderer.spray.emitSplashdown({
            x: state.playerX,
            y: ps.waterH + 0.2,
            z: state.playerZ - 1.2,
            impactSpeed: 2.2
          });
          playWipeout();
          fx.triggerFlash('255, 82, 70', 0.55);
          fx.addSplashDrench(1.6);
          fx.addCallout(ob.type === 'rock' ? 'REEF IMPACT!' : 'MARLIN STRIKE!', '#ff857a');
          syncHud();
          return;
        }
      } else if (nearMiss) {
        ob.nearMissed = true;
        state.flow = Math.min(1, state.flow + 0.14);
        const nmPts = 80 * state.mult;
        state.score += nmPts;
        playNearMiss();
        fx.addDroplets(12, { minRadius: 2.5, maxRadius: 9.0, impact: true });
        fx.addCallout(`NEAR MISS +${nmPts}`, '#ffd470');
      }
    }
  }

  updateOceanAudio({
    speedRatio: Math.max(0, Math.min(1, (ps.speed - 22) / 22)),
    carveAmount: Math.min(1, Math.abs(ps.railAngle) / 0.52),
    carveSide: Math.max(-1, Math.min(1, ps.vx / 16)),
    airHeight: ps.grounded ? 0 : Math.max(0, ps.playerY - ps.waterH),
    stormMix: mood.stormMix,
    underwaterDepth: ps.underwaterDepth
  });

  syncHud();
}

function render() {
  const isTitle = state.phase === 'title';
  const progress = getProgress();
  const intensity = isTitle ? 0.32 : getIntensity();
  const mood = getMoodColors(progress);
  const pierY = 2.65;
  const ps = state.physState;

  const boardState =
    state.phase === 'playing' || state.phase === 'paused'
      ? ps.boardState
      : { visible: false, riderId: state.riderId, offsetX: 0, offsetY: -1.12, offsetZ: -0.95, pitch: 0.06, yaw: 0, roll: 0, wetness: 0.5 };

  const wakeState =
    state.phase === 'playing' || state.phase === 'paused'
      ? ps.wakeState
      : { active: 0, carve: 0, speed: 25, splashPulse: 0 };

  renderer.render({
    width: glCanvas.width,
    height: glCanvas.height,
    dt: FIXED_DT,
    time: state.time,
    intensity,
    mood,
    camPos: state.camPos,
    camPitch: state.camPitch,
    camRoll: state.camRoll,
    camYaw: state.camYaw,
    fovDeg: state.fovDeg,
    playerX: state.playerX,
    playerZ: state.playerZ,
    flow: state.flow,
    lightning: state.lightning,
    boardState,
    pierState: {
      visible: isTitle,
      x: 0,
      y: pierY,
      z: 0,
      riderId: state.riderId,
      waterY: getWaveHeight(0, -6.5, state.time, intensity)
    },
    wakeState,
    obstacles: state.obstacles
  });

  fx.render(state.phase === 'playing' ? state.flow : 0);
}

// --- Input ---
glCanvas.addEventListener('pointerdown', e => {
  if (state.phase !== 'playing') return;
  unlockAudio();
  state.pointer.active = true;
  state.pointer.id = e.pointerId;
  state.pointer.lastX = e.clientX;
  state.pointer.lastY = e.clientY;
  try {
    glCanvas.setPointerCapture(e.pointerId);
  } catch {}
});

glCanvas.addEventListener('pointermove', e => {
  if (!state.pointer.active || e.pointerId !== state.pointer.id) return;
  const dx = e.clientX - state.pointer.lastX;
  const dy = e.clientY - state.pointer.lastY;
  state.pointer.lastX = e.clientX;
  state.pointer.lastY = e.clientY;
  state.pointer.dragSteer = Math.max(-1.4, Math.min(1.4, state.pointer.dragSteer + dx * 0.025));
  if (dy < -24) {
    triggerJump();
  }
});

function endPointer(e) {
  if (!state.pointer.active || e.pointerId !== state.pointer.id) return;
  state.pointer.active = false;
  state.pointer.id = null;
  try {
    if (glCanvas.hasPointerCapture(e.pointerId)) glCanvas.releasePointerCapture(e.pointerId);
  } catch {}
}

glCanvas.addEventListener('pointerup', endPointer);
glCanvas.addEventListener('pointercancel', endPointer);
glCanvas.addEventListener('lostpointercapture', endPointer);

window.addEventListener('keydown', e => {
  if (state.phase === 'title') {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') stepRider(-1);
    else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') stepRider(1);
    else if (e.key === 'Enter' || e.key === ' ') startRun();
    else if (e.key === 'm' || e.key === 'M') toggleMute();
    return;
  }
  if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') state.keys.left = true;
  else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') state.keys.right = true;
  else if (e.key === ' ' || e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') {
    if (state.phase === 'playing') e.preventDefault();
    state.keys.jump = true;
  } else if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') {
    if (state.phase === 'playing') pauseGame();
    else if (state.phase === 'paused') resumeGame();
  } else if (e.key === 'm' || e.key === 'M') {
    toggleMute();
  }
});

window.addEventListener('keyup', e => {
  if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') state.keys.left = false;
  else if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') state.keys.right = false;
  else if (e.key === ' ' || e.key === 'ArrowUp' || e.key === 'w' || e.key === 'W') state.keys.jump = false;
});

function toggleMute() {
  unlockAudio();
  setMuted(!isMuted());
  if (!isMuted() && state.phase === 'playing') startAmbience();
  syncMuteButtons();
}

overlayTitle.addEventListener('pointermove', e => {
  if (state.phase !== 'title') return;
  const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
  const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
  state.titlePointer.tx = Math.max(-1, Math.min(1, nx));
  state.titlePointer.ty = Math.max(-1, Math.min(1, ny));
});
overlayTitle.addEventListener('pointerleave', () => {
  state.titlePointer.tx = 0;
  state.titlePointer.ty = 0;
});

for (const slot of riderSlots) {
  slot.addEventListener('click', () => {
    unlockAudio();
    selectRider(slot.dataset.rider, true);
  });
}
if (btnPrevRider) btnPrevRider.addEventListener('click', () => stepRider(-1));
if (btnNextRider) btnNextRider.addEventListener('click', () => stepRider(1));

btnPlay.addEventListener('click', startRun);
btnRestart.addEventListener('click', startRun);
btnPauseRestart.addEventListener('click', startRun);
btnResume.addEventListener('click', resumeGame);
btnPause.addEventListener('click', pauseGame);
btnMute.addEventListener('click', toggleMute);
btnTitleMute.addEventListener('click', toggleMute);
btnPauseMute.addEventListener('click', toggleMute);
btnJump.addEventListener('click', triggerJump);

document.addEventListener('visibilitychange', () => {
  if (document.hidden && state.phase === 'playing') pauseGame();
});
window.addEventListener('blur', () => {
  if (state.phase === 'playing') pauseGame();
});
window.addEventListener('resize', resize);

// Expose read-only live telemetry hook for automated physics & motion verification
window.__RIDE_DEBUG__ = {
  getState: () => ({
    phase: state.phase,
    speed: Number(state.speed.toFixed(2)),
    vx: Number(state.vx.toFixed(2)),
    grounded: state.grounded,
    railAngle: Number((state.physState?.railAngle ?? 0).toFixed(3)),
    boardRoll: Number((state.physState?.boardState?.roll ?? 0).toFixed(3)),
    boardYaw: Number((state.physState?.boardState?.yaw ?? 0).toFixed(3)),
    boardPitch: Number((state.physState?.boardState?.pitch ?? 0).toFixed(3)),
    boardOffsetX: Number((state.physState?.boardState?.offsetX ?? 0).toFixed(3)),
    camRoll: Number(state.camRoll.toFixed(3)),
    camYaw: Number(state.camYaw.toFixed(3)),
    noseScreenFrac: Number((state.physState?.boardState?.noseScreenFrac ?? 0).toFixed(3)),
    droplets: fx.droplets?.length ?? 0,
    rivulets: fx.rivulets?.length ?? 0
  }),
  triggerSplashTest: () => {
    const ps = state.physState;
    if (!ps) return;
    renderer.spray.emitSplashdown({
      x: ps.playerX,
      y: ps.waterH + 0.08,
      z: ps.playerZ - 1.75,
      impactSpeed: 1.55
    });
    fx.addSplashDrench(1.35);
  },
  setHeroBlink: val => renderer.heroRider.setBlinkOverride(val),
  setHeroTime: val => renderer.heroRider.setTimeOverride(val),
  setTitleOrbit: rad => {
    state.titleOrbitOverride = (rad === null || rad === undefined || Number.isNaN(rad)) ? null : Number(rad);
  },
  getHeroState: () => renderer.heroRider.getDebugState()
};

// --- Boot ---
let lastTime = performance.now();
let accumulator = 0;

function loop(now) {
  const frameDt = Math.min(0.05, Math.max(0, (now - lastTime) / 1000));
  lastTime = now;
  accumulator += frameDt;
  while (accumulator >= FIXED_DT) {
    stepSimulation(FIXED_DT);
    accumulator -= FIXED_DT;
  }
  render();
  requestAnimationFrame(loop);
}

resize();
syncMuteButtons();
syncHud();

initSdk().then(({ saveData }) => {
  state.saveData = saveData;
  selectRider(saveData.riderId || 'brock', false);
  updateTitleBest();
  const previewMood = new URLSearchParams(window.location.search).get('previewMood');
  if (previewMood === 'sunset' || previewMood === 'storm') {
    startRun();
  }
});

requestAnimationFrame(loop);
