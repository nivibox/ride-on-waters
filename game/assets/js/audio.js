/**
 * Procedural Web Audio API Ocean & Surfing Sound Engine
 * Zero external audio files, zero clicks/pops, stereo-panned physics-reactive
 * synthesis, clean mute/stop/restart lifecycle.
 */

let ctx = null;
let bus = null;
let buffers = null;
let muted = false;
let oceanNodes = null;
let oceanActive = false;

let lastStormMix = 0;
let lastUnderwaterDepth = 0;
let lastAirHeight = 0;
let wipeoutMuffleUntil = 0;
let eventTimers = new Set();

function safeNum(v, fallback = 0) {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function rand(min, max) {
  return min + Math.random() * (max - min);
}

function clampFreq(c, freq) {
  const nyquistSafe = Math.max(100, c.sampleRate * 0.46);
  return clamp(safeNum(freq, 440), 20, nyquistSafe);
}

function clearEventTimers() {
  for (const id of eventTimers) {
    clearTimeout(id);
  }
  eventTimers.clear();
}

function scheduleTimer(fn, delayMs) {
  const id = setTimeout(() => {
    eventTimers.delete(id);
    if (!muted) fn();
  }, Math.max(0, delayMs));
  eventTimers.add(id);
  return id;
}

function createStereoPanner(c, initialPan = 0) {
  const clamped = clamp(safeNum(initialPan, 0), -1, 1);
  if (typeof c.createStereoPanner === 'function') {
    const panner = c.createStereoPanner();
    panner.pan.setValueAtTime(clamped, c.currentTime);
    return panner;
  }
  return c.createGain();
}

function setPanSmooth(node, pan, now, timeConstant = 0.05) {
  if (node && node.pan && typeof node.pan.setTargetAtTime === 'function') {
    node.pan.setTargetAtTime(clamp(safeNum(pan, 0), -1, 1), now, timeConstant);
  }
}

function disconnectNodes(nodes) {
  for (let i = 0; i < nodes.length; i++) {
    try {
      nodes[i].disconnect();
    } catch {
      // Ignore already-disconnected nodes.
    }
  }
}

function attachCleanup(sourceNode, nodes) {
  if (!sourceNode) return;
  sourceNode.onended = () => {
    disconnectNodes(nodes);
  };
}

function generateCrossfadedNoise(c, seconds, channels, generatorFn, fadeSeconds = 0.35) {
  const sr = c.sampleRate;
  const count = Math.max(512, Math.floor(sr * seconds));
  const fadeCount = Math.min(Math.floor(count * 0.25), Math.max(128, Math.floor(sr * fadeSeconds)));
  const warmup = 1024;
  const totalLen = warmup + count + fadeCount;

  const buffer = c.createBuffer(channels, count, sr);

  for (let ch = 0; ch < channels; ch++) {
    const raw = new Float32Array(totalLen);
    generatorFn(raw, totalLen, ch);

    const out = buffer.getChannelData(ch);
    for (let i = 0; i < count; i++) {
      out[i] = raw[warmup + i];
    }

    // Equal-power wraparound crossfade so looping beds never click at the seam.
    for (let i = 0; i < fadeCount; i++) {
      const p = i / fadeCount;
      const headWeight = Math.sin(p * Math.PI * 0.5);
      const tailWeight = Math.cos(p * Math.PI * 0.5);
      out[i] = raw[warmup + i] * headWeight + raw[warmup + count + i] * tailWeight;
    }

    // One-pole DC blocker keeps low-passed swells drift-free.
    let prevX = 0;
    let prevY = 0;
    let peak = 0.001;
    for (let i = 0; i < count; i++) {
      const x = out[i];
      const y = x - prevX + 0.995 * prevY;
      prevX = x;
      prevY = y;
      out[i] = y;
      const abs = Math.abs(y);
      if (abs > peak) peak = abs;
    }

    const norm = peak > 0.88 ? 0.88 / peak : 1.0;
    for (let i = 0; i < count; i++) {
      out[i] *= norm;
    }
  }

  return buffer;
}

function fillWhite(arr, len) {
  for (let i = 0; i < len; i++) {
    arr[i] = (Math.random() * 2 - 1) * 0.85;
  }
}

function fillPink(arr, len) {
  // Paul Kellet refined pink noise approximation
  let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    b0 = 0.99886 * b0 + w * 0.0555179;
    b1 = 0.99332 * b1 + w * 0.0750759;
    b2 = 0.96900 * b2 + w * 0.1538520;
    b3 = 0.86650 * b3 + w * 0.3104856;
    b4 = 0.55000 * b4 + w * 0.5329522;
    b5 = -0.7616 * b5 - w * 0.0168980;
    arr[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.14;
    b6 = w * 0.115926;
  }
}

function fillBrown(arr, len) {
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    last = (last + 0.032 * w) / 1.032;
    arr[i] = last * 3.1;
  }
}

function createSeaAirImpulse(c, seconds = 1.15) {
  const sr = c.sampleRate;
  const len = Math.max(256, Math.floor(sr * seconds));
  const ir = c.createBuffer(2, len, sr);

  // Open-horizon reflections off rolling wave crests (subtle stereo spread)
  const reflections = [
    [0.017, 0.28, 0.16],
    [0.036, 0.15, 0.24],
    [0.061, 0.17, 0.11],
    [0.092, 0.08, 0.13]
  ];

  for (let ch = 0; ch < 2; ch++) {
    const data = ir.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / len;
      const env = Math.pow(1 - t, 2.75);
      // Air absorbs high frequencies over distance, progressively darkening the tail.
      const coeff = 0.42 - t * 0.28;
      lp += coeff * ((Math.random() * 2 - 1) - lp);
      data[i] = lp * env * 0.52;
    }

    for (let r = 0; r < reflections.length; r++) {
      const idx = Math.floor(reflections[r][0] * sr);
      if (idx < len) {
        const gain = reflections[r][ch + 1];
        data[idx] += gain * (ch === 0 ? 1 : -1) * 0.5;
        if (idx + 1 < len) data[idx + 1] += gain * 0.35;
        if (idx + 2 < len) data[idx + 2] += gain * 0.18;
      }
    }
  }

  return ir;
}

function ensureBuffers(c) {
  if (buffers) return buffers;
  buffers = {
    whiteStereo: generateCrossfadedNoise(c, 3.0, 2, fillWhite, 0.22),
    pinkStereo: generateCrossfadedNoise(c, 4.8, 2, fillPink, 0.42),
    brownStereo: generateCrossfadedNoise(c, 5.4, 2, fillBrown, 0.48),
    whiteMono: generateCrossfadedNoise(c, 2.4, 1, fillWhite, 0.2),
    pinkMono: generateCrossfadedNoise(c, 3.2, 1, fillPink, 0.28),
    seaAirIR: createSeaAirImpulse(c, 1.15)
  };
  return buffers;
}

function ensureBus(c) {
  if (bus) return bus;
  ensureBuffers(c);

  const now = c.currentTime;

  const ambienceGain = c.createGain();
  ambienceGain.gain.setValueAtTime(1.0, now);

  const sfxGain = c.createGain();
  sfxGain.gain.setValueAtTime(1.0, now);

  const worldBus = c.createGain();
  worldBus.gain.setValueAtTime(1.0, now);

  // Layer 5 master filter: transparent on surface, sweeps down to 260 Hz underwater.
  const underwaterLPF = c.createBiquadFilter();
  underwaterLPF.type = 'lowpass';
  underwaterLPF.frequency.setValueAtTime(clampFreq(c, 18000), now);
  underwaterLPF.Q.setValueAtTime(0.707, now);

  // Subtle open-ocean horizon diffusion reverb send (feeds into worldBus so it muffles underwater).
  const reverbSend = c.createGain();
  reverbSend.gain.setValueAtTime(1.0, now);

  const convolver = c.createConvolver();
  convolver.buffer = buffers.seaAirIR;

  const reverbReturn = c.createGain();
  reverbReturn.gain.setValueAtTime(0.28, now);

  // Post-filter bus lets close-to-ear underwater bubbles pop clearly inside the submerged muffle.
  const postFilterBus = c.createGain();
  postFilterBus.gain.setValueAtTime(1.0, now);

  const masterOut = c.createGain();
  masterOut.gain.setValueAtTime(muted ? 0.0001 : 1.0, now);

  // Transparent safety limiter keeps simultaneous splash/thunder/carve peaks clean.
  const limiter = c.createDynamicsCompressor();
  limiter.threshold.setValueAtTime(-4.5, now);
  limiter.knee.setValueAtTime(12, now);
  limiter.ratio.setValueAtTime(8, now);
  limiter.attack.setValueAtTime(0.004, now);
  limiter.release.setValueAtTime(0.14, now);

  ambienceGain.connect(worldBus);
  sfxGain.connect(worldBus);
  reverbSend.connect(convolver);
  convolver.connect(reverbReturn);
  reverbReturn.connect(worldBus);

  worldBus.connect(underwaterLPF);
  underwaterLPF.connect(masterOut);
  postFilterBus.connect(masterOut);
  masterOut.connect(limiter);
  limiter.connect(c.destination);

  bus = {
    ambienceGain,
    sfxGain,
    worldBus,
    underwaterLPF,
    reverbSend,
    postFilterBus,
    masterOut,
    limiter
  };
  return bus;
}

function ensureCtx() {
  if (muted) return null;
  if (!ctx && typeof window !== 'undefined') {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      ctx = new AudioCtx();
    }
  }
  if (!ctx) return null;
  ensureBus(ctx);
  if (ctx.state === 'suspended') {
    ctx.resume().catch(() => {});
  }
  return ctx;
}

function createLoopSource(c, buffer, startOffset = null) {
  const src = c.createBufferSource();
  src.buffer = buffer;
  src.loop = true;
  if (startOffset !== null) {
    src._startOffset = clamp(startOffset, 0, Math.max(0, buffer.duration - 0.05));
  } else {
    src._startOffset = rand(0, Math.max(0, buffer.duration - 0.05));
  }
  return src;
}

function startLoopSource(src, when) {
  src.start(when, src._startOffset || 0);
}

/**
 * Physically modeled sparkling water droplet (cavity-bubble upward chirp + resonant ping).
 */
function triggerDroplet(c, {
  delay = 0,
  startFreq = null,
  endFreq = null,
  gain = 0.04,
  duration = 0.042,
  pan = 0,
  reverbMix = 0.25,
  targetBus = null
}) {
  const b = ensureBus(c);
  const t0 = c.currentTime + Math.max(0, delay);
  const f0 = clampFreq(c, startFreq !== null ? startFreq : rand(1650, 3050));
  const f1 = clampFreq(c, endFreq !== null ? endFreq : Math.min(4200, f0 * rand(1.22, 1.46)));
  const dur = clamp(duration, 0.018, 0.09);
  const peak = Math.max(0.0005, safeNum(gain, 0.03));

  const osc = c.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(f0, t0);
  osc.frequency.exponentialRampToValueAtTime(f1, t0 + dur * 0.85);

  const filter = c.createBiquadFilter();
  filter.type = 'bandpass';
  filter.frequency.setValueAtTime((f0 + f1) * 0.5, t0);
  filter.Q.setValueAtTime(rand(7.5, 13.0), t0);

  const env = c.createGain();
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.linearRampToValueAtTime(peak, t0 + 0.003);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

  // Subtle wet noise tick gives surface tension snap
  const tickSrc = c.createBufferSource();
  tickSrc.buffer = buffers.whiteMono;
  const tickFilter = c.createBiquadFilter();
  tickFilter.type = 'bandpass';
  tickFilter.frequency.setValueAtTime(f1, t0);
  tickFilter.Q.setValueAtTime(4.5, t0);
  const tickGain = c.createGain();
  tickGain.gain.setValueAtTime(0.0001, t0);
  tickGain.gain.linearRampToValueAtTime(peak * 0.55, t0 + 0.002);
  tickGain.gain.exponentialRampToValueAtTime(0.0001, t0 + dur * 0.45);

  const panner = createStereoPanner(c, pan);
  const dry = c.createGain();
  dry.gain.setValueAtTime(1.0, t0);
  const wet = c.createGain();
  wet.gain.setValueAtTime(clamp(reverbMix, 0, 1), t0);

  osc.connect(filter);
  filter.connect(env);
  tickSrc.connect(tickFilter);
  tickFilter.connect(tickGain);
  tickGain.connect(panner);
  env.connect(panner);

  panner.connect(dry);
  dry.connect(targetBus || b.sfxGain);
  panner.connect(wet);
  wet.connect(b.reverbSend);

  const stopAt = t0 + dur + 0.02;
  osc.start(t0);
  osc.stop(stopAt);
  tickSrc.start(t0, rand(0, buffers.whiteMono.duration - 0.12), dur + 0.01);

  attachCleanup(osc, [osc, filter, env, tickSrc, tickFilter, tickGain, panner, dry, wet]);
}

/**
 * Low-frequency trapped air bubble popping underwater (routes through postFilterBus).
 */
function triggerUnderwaterBubble(c, {
  delay = 0,
  startFreq = null,
  gain = 0.055,
  duration = 0.055,
  pan = 0
}) {
  const b = ensureBus(c);
  const t0 = c.currentTime + Math.max(0, delay);
  const f0 = clampFreq(c, startFreq !== null ? startFreq : rand(145, 360));
  const f1 = clampFreq(c, f0 * rand(1.65, 2.35));
  const dur = clamp(duration, 0.028, 0.12);
  const peak = Math.max(0.0005, safeNum(gain, 0.05));

  const osc = c.createOscillator();
  osc.type = 'sine';
  osc.frequency.setValueAtTime(f0, t0);
  osc.frequency.exponentialRampToValueAtTime(f1, t0 + dur * 0.9);

  const lp = c.createBiquadFilter();
  lp.type = 'lowpass';
  lp.frequency.setValueAtTime(clampFreq(c, Math.min(720, f1 * 1.4)), t0);
  lp.Q.setValueAtTime(2.6, t0);

  const env = c.createGain();
  env.gain.setValueAtTime(0.0001, t0);
  env.gain.linearRampToValueAtTime(peak, t0 + 0.005);
  env.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

  const panner = createStereoPanner(c, pan);
  osc.connect(lp);
  lp.connect(env);
  env.connect(panner);
  panner.connect(b.postFilterBus);

  osc.start(t0);
  osc.stop(t0 + dur + 0.025);
  attachCleanup(osc, [osc, lp, env, panner]);
}

/**
 * Distant organic tropical seabird call (soft breathy glides, far stereo, ocean reverb).
 */
function triggerDistantSeabird(c) {
  if (muted || !oceanActive || lastStormMix > 0.42 || lastUnderwaterDepth > 0.18) return;
  const b = ensureBus(c);
  const now = c.currentTime;
  const panSide = Math.random() < 0.5 ? -1 : 1;
  const pan = panSide * rand(0.58, 0.94);
  const panner = createStereoPanner(c, pan);

  const distFilter = c.createBiquadFilter();
  distFilter.type = 'lowpass';
  distFilter.frequency.setValueAtTime(clampFreq(c, rand(2100, 2900)), now);
  distFilter.Q.setValueAtTime(0.7, now);

  const dry = c.createGain();
  dry.gain.setValueAtTime(0.45, now);
  const wet = c.createGain();
  wet.gain.setValueAtTime(0.85, now);

  panner.connect(distFilter);
  distFilter.connect(dry);
  dry.connect(b.ambienceGain);
  distFilter.connect(wet);
  wet.connect(b.reverbSend);

  const callCount = Math.random() < 0.55 ? 2 : 3;
  const basePitch = rand(1480, 2050);
  let lastOsc = null;
  const allNodes = [panner, distFilter, dry, wet];

  for (let i = 0; i < callCount; i++) {
    const start = now + i * rand(0.28, 0.42);
    const dur = rand(0.18, 0.29);
    const fStart = clampFreq(c, basePitch * (1 - i * 0.06) * rand(0.96, 1.04));
    const fPeak = clampFreq(c, fStart * rand(1.08, 1.18));
    const fEnd = clampFreq(c, fStart * rand(0.76, 0.87));

    const osc = c.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(fStart, start);
    osc.frequency.exponentialRampToValueAtTime(fPeak, start + dur * 0.26);
    osc.frequency.exponentialRampToValueAtTime(fEnd, start + dur);

    // Subtle organic air-rasp paired with vocal glide
    const rasp = c.createBufferSource();
    rasp.buffer = buffers.pinkMono;
    const raspFilter = c.createBiquadFilter();
    raspFilter.type = 'bandpass';
    raspFilter.frequency.setValueAtTime(fPeak * 0.95, start);
    raspFilter.Q.setValueAtTime(4.2, start);
    const raspGain = c.createGain();
    raspGain.gain.setValueAtTime(0.0001, start);
    raspGain.gain.linearRampToValueAtTime(0.0065, start + dur * 0.22);
    raspGain.gain.exponentialRampToValueAtTime(0.0001, start + dur * 0.95);

    const g = c.createGain();
    const vol = rand(0.011, 0.02) * (1 - lastStormMix * 1.4) * (1 - i * 0.16);
    g.gain.setValueAtTime(0.0001, start);
    g.gain.linearRampToValueAtTime(Math.max(0.0005, vol), start + dur * 0.18);
    g.gain.exponentialRampToValueAtTime(0.0001, start + dur);

    osc.connect(g);
    g.connect(panner);
    rasp.connect(raspFilter);
    raspFilter.connect(raspGain);
    raspGain.connect(panner);

    osc.start(start);
    osc.stop(start + dur + 0.04);
    rasp.start(start, rand(0, buffers.pinkMono.duration - 0.5), dur + 0.03);

    lastOsc = osc;
    allNodes.push(osc, g, rasp, raspFilter, raspGain);
  }

  attachCleanup(lastOsc, allNodes);
}

function scheduleNextSeabird() {
  if (!oceanActive || muted) return;
  const waitMs = rand(4800, 11500);
  scheduleTimer(() => {
    if (!oceanActive || muted || !ctx) return;
    triggerDistantSeabird(ctx);
    scheduleNextSeabird();
  }, waitMs);
}

function scheduleAmbientTexture() {
  if (!oceanActive || muted) return;
  const waitMs = lastUnderwaterDepth > 0.12
    ? rand(95, 220)
    : lastStormMix > 0.35
      ? rand(85, 190)
      : rand(320, 620);

  scheduleTimer(() => {
    if (!oceanActive || muted || !ctx) return;

    // Underwater tumbling / rising pressure bubbles when submerged
    if (lastUnderwaterDepth > 0.12) {
      const depth = lastUnderwaterDepth;
      const bursts = depth > 0.55 ? 2 : 1;
      for (let i = 0; i < bursts; i++) {
        triggerUnderwaterBubble(ctx, {
          delay: i * rand(0.03, 0.09),
          gain: rand(0.02, 0.052) * depth,
          duration: rand(0.035, 0.085),
          pan: rand(-0.85, 0.85)
        });
      }
    } else if (lastStormMix > 0.32 && lastAirHeight < 1.2) {
      // Storm individual raindrops pinging glassy swells & board
      const count = lastStormMix > 0.72 ? 2 : 1;
      for (let i = 0; i < count; i++) {
        triggerDroplet(ctx, {
          delay: i * rand(0.02, 0.075),
          startFreq: rand(2100, 3550),
          endFreq: rand(2500, 4200),
          gain: rand(0.008, 0.02) * lastStormMix,
          duration: rand(0.018, 0.034),
          pan: rand(-0.92, 0.92),
          reverbMix: 0.18,
          targetBus: bus.ambienceGain
        });
      }
    }

    scheduleAmbientTexture();
  }, waitMs);
}

export function unlockAudio() {
  ensureCtx();
}

export function setMuted(nextMuted) {
  muted = Boolean(nextMuted);
  if (ctx && bus) {
    const now = ctx.currentTime;
    bus.masterOut.gain.cancelScheduledValues(now);
    bus.masterOut.gain.setTargetAtTime(muted ? 0.0001 : 1.0, now, muted ? 0.02 : 0.03);
  }
  if (muted) {
    clearEventTimers();
    stopAmbience();
  }
}

export function isMuted() {
  return muted;
}

export function startAmbience() {
  if (muted || oceanActive) return;
  const c = ensureCtx();
  if (!c) return;
  const b = ensureBus(c);
  const now = c.currentTime;

  oceanActive = true;
  lastUnderwaterDepth = 0;
  wipeoutMuffleUntil = 0;

  // Ensure master filter is smoothly open on surface entry.
  b.underwaterLPF.frequency.cancelScheduledValues(now);
  b.underwaterLPF.frequency.setTargetAtTime(clampFreq(c, 18000), now, 0.18);
  b.underwaterLPF.Q.setTargetAtTime(0.707, now, 0.18);

  // Per-session bed gain allows smooth click-free overlap on rapid restart.
  const bedGain = c.createGain();
  bedGain.gain.setValueAtTime(0.0001, now);
  bedGain.gain.linearRampToValueAtTime(1.0, now + 0.55);
  bedGain.connect(b.ambienceGain);

  // ---------------------------------------------------------------------------
  // Layer 1: Deep Ocean Swell Sub-Rumble (60–240 Hz wave-cadence breathing)
  // ---------------------------------------------------------------------------
  const swellSubSrc = createLoopSource(c, buffers.brownStereo);
  const swellSubFilter = c.createBiquadFilter();
  swellSubFilter.type = 'lowpass';
  swellSubFilter.frequency.setValueAtTime(118, now);
  swellSubFilter.Q.setValueAtTime(0.85, now);

  const swellSubGain = c.createGain();
  swellSubGain.gain.setValueAtTime(0.24, now);

  const swellBodySrc = createLoopSource(c, buffers.pinkStereo);
  const swellBodyFilter = c.createBiquadFilter();
  swellBodyFilter.type = 'lowpass';
  swellBodyFilter.frequency.setValueAtTime(215, now);
  swellBodyFilter.Q.setValueAtTime(0.7, now);

  const swellBodyGain = c.createGain();
  swellBodyGain.gain.setValueAtTime(0.075, now);

  // Two irrational slow LFOs create organic rolling wave-set interference.
  const swellLfoA = c.createOscillator();
  swellLfoA.type = 'sine';
  swellLfoA.frequency.setValueAtTime(0.105, now); // ~9.5s primary swell period

  const swellLfoB = c.createOscillator();
  swellLfoB.type = 'sine';
  swellLfoB.frequency.setValueAtTime(0.061, now); // ~16.4s set-wave cadence

  const lfoSubFreqA = c.createGain();
  lfoSubFreqA.gain.setValueAtTime(30, now);
  const lfoSubFreqB = c.createGain();
  lfoSubFreqB.gain.setValueAtTime(16, now);

  const lfoBodyFreqA = c.createGain();
  lfoBodyFreqA.gain.setValueAtTime(48, now);
  const lfoSubAmpA = c.createGain();
  lfoSubAmpA.gain.setValueAtTime(0.055, now);
  const lfoBodyAmpB = c.createGain();
  lfoBodyAmpB.gain.setValueAtTime(0.025, now);

  swellLfoA.connect(lfoSubFreqA);
  swellLfoB.connect(lfoSubFreqB);
  lfoSubFreqA.connect(swellSubFilter.frequency);
  lfoSubFreqB.connect(swellSubFilter.frequency);

  swellLfoA.connect(lfoBodyFreqA);
  lfoBodyFreqA.connect(swellBodyFilter.frequency);

  swellLfoA.connect(lfoSubAmpA);
  lfoSubAmpA.connect(swellSubGain.gain);
  swellLfoB.connect(lfoBodyAmpB);
  lfoBodyAmpB.connect(swellBodyGain.gain);

  swellSubSrc.connect(swellSubFilter);
  swellSubFilter.connect(swellSubGain);
  swellSubGain.connect(bedGain);

  swellBodySrc.connect(swellBodyFilter);
  swellBodyFilter.connect(swellBodyGain);
  swellBodyGain.connect(bedGain);

  // ---------------------------------------------------------------------------
  // Layer 2: Stereo-Panned Rail Carving Shred (900–3800 Hz + spray + bite)
  // ---------------------------------------------------------------------------
  const carvePanner = createStereoPanner(c, 0);
  const carveOutGain = c.createGain();
  carveOutGain.gain.setValueAtTime(0.028, now);

  const carveCoreSrc = createLoopSource(c, buffers.whiteMono);
  const carveFilter = c.createBiquadFilter();
  carveFilter.type = 'bandpass';
  carveFilter.frequency.setValueAtTime(1450, now);
  carveFilter.Q.setValueAtTime(1.1, now);

  const carveCoreGain = c.createGain();
  carveCoreGain.gain.setValueAtTime(0.75, now);

  const carveFizzSrc = createLoopSource(c, buffers.pinkMono);
  const carveFizzFilter = c.createBiquadFilter();
  carveFizzFilter.type = 'bandpass';
  carveFizzFilter.frequency.setValueAtTime(3150, now);
  carveFizzFilter.Q.setValueAtTime(0.9, now);

  const carveFizzGain = c.createGain();
  carveFizzGain.gain.setValueAtTime(0.42, now);

  const carveBiteFilter = c.createBiquadFilter();
  carveBiteFilter.type = 'bandpass';
  carveBiteFilter.frequency.setValueAtTime(480, now);
  carveBiteFilter.Q.setValueAtTime(1.25, now);

  const carveBiteGain = c.createGain();
  carveBiteGain.gain.setValueAtTime(0.28, now);

  const carveReverbTap = c.createGain();
  carveReverbTap.gain.setValueAtTime(0.14, now);

  carveCoreSrc.connect(carveFilter);
  carveFilter.connect(carveCoreGain);
  carveCoreGain.connect(carvePanner);

  carveFizzSrc.connect(carveFizzFilter);
  carveFizzFilter.connect(carveFizzGain);
  carveFizzGain.connect(carvePanner);

  carveFizzSrc.connect(carveBiteFilter);
  carveBiteFilter.connect(carveBiteGain);
  carveBiteGain.connect(carvePanner);

  carvePanner.connect(carveOutGain);
  carveOutGain.connect(bedGain);
  carveOutGain.connect(carveReverbTap);
  carveReverbTap.connect(b.reverbSend);

  // ---------------------------------------------------------------------------
  // Layer 3: Airborne Wind Rush & Storm Howl
  // ---------------------------------------------------------------------------
  const windBroadSrc = createLoopSource(c, buffers.pinkStereo);
  const windBroadFilter = c.createBiquadFilter();
  windBroadFilter.type = 'bandpass';
  windBroadFilter.frequency.setValueAtTime(620, now);
  windBroadFilter.Q.setValueAtTime(0.75, now);

  const windBroadGain = c.createGain();
  windBroadGain.gain.setValueAtTime(0.012, now);

  const windWhistleSrc = createLoopSource(c, buffers.pinkStereo);
  const windWhistleFilter = c.createBiquadFilter();
  windWhistleFilter.type = 'bandpass';
  windWhistleFilter.frequency.setValueAtTime(1180, now);
  windWhistleFilter.Q.setValueAtTime(2.6, now);

  const windWhistleGain = c.createGain();
  windWhistleGain.gain.setValueAtTime(0.002, now);

  const windGustLfo = c.createOscillator();
  windGustLfo.type = 'sine';
  windGustLfo.frequency.setValueAtTime(0.23, now);
  const windGustDepth = c.createGain();
  windGustDepth.gain.setValueAtTime(160, now);
  windGustLfo.connect(windGustDepth);
  windGustDepth.connect(windBroadFilter.frequency);
  windGustDepth.connect(windWhistleFilter.frequency);

  windBroadSrc.connect(windBroadFilter);
  windBroadFilter.connect(windBroadGain);
  windBroadGain.connect(bedGain);

  windWhistleSrc.connect(windWhistleFilter);
  windWhistleFilter.connect(windWhistleGain);
  windWhistleGain.connect(bedGain);

  // ---------------------------------------------------------------------------
  // Layer 4: Storm Driving Rain Patter (3200–7500 Hz + surface pelting)
  // ---------------------------------------------------------------------------
  const rainSrc = createLoopSource(c, buffers.whiteStereo);
  const rainHp = c.createBiquadFilter();
  rainHp.type = 'highpass';
  rainHp.frequency.setValueAtTime(3200, now);
  rainHp.Q.setValueAtTime(0.65, now);

  const rainLp = c.createBiquadFilter();
  rainLp.type = 'lowpass';
  rainLp.frequency.setValueAtTime(7500, now);
  rainLp.Q.setValueAtTime(0.65, now);

  const rainGain = c.createGain();
  rainGain.gain.setValueAtTime(0.0001, now);

  const rainBodySrc = createLoopSource(c, buffers.whiteStereo);
  const rainBodyFilter = c.createBiquadFilter();
  rainBodyFilter.type = 'bandpass';
  rainBodyFilter.frequency.setValueAtTime(2150, now);
  rainBodyFilter.Q.setValueAtTime(1.05, now);

  const rainBodyGain = c.createGain();
  rainBodyGain.gain.setValueAtTime(0.0001, now);

  rainSrc.connect(rainHp);
  rainHp.connect(rainLp);
  rainLp.connect(rainGain);
  rainGain.connect(bedGain);

  rainBodySrc.connect(rainBodyFilter);
  rainBodyFilter.connect(rainBodyGain);
  rainBodyGain.connect(bedGain);

  // ---------------------------------------------------------------------------
  // Layer 5 Auxiliary: Underwater Bubbling Rumble (post-LPF ear pressure)
  // ---------------------------------------------------------------------------
  const uwBedGain = c.createGain();
  uwBedGain.gain.setValueAtTime(0.0001, now);
  uwBedGain.connect(b.postFilterBus);

  const uwSrc = createLoopSource(c, buffers.brownStereo);
  const uwFilter = c.createBiquadFilter();
  uwFilter.type = 'lowpass';
  uwFilter.frequency.setValueAtTime(210, now);
  uwFilter.Q.setValueAtTime(1.75, now);

  const uwLfo = c.createOscillator();
  uwLfo.type = 'sine';
  uwLfo.frequency.setValueAtTime(2.6, now);
  const uwLfoDepth = c.createGain();
  uwLfoDepth.gain.setValueAtTime(55, now);
  uwLfo.connect(uwLfoDepth);
  uwLfoDepth.connect(uwFilter.frequency);

  const uwRumbleGain = c.createGain();
  uwRumbleGain.gain.setValueAtTime(0.0001, now);

  uwSrc.connect(uwFilter);
  uwFilter.connect(uwRumbleGain);
  uwRumbleGain.connect(uwBedGain);

  // Start all continuous oscillators & loops synchronously.
  const stoppableSources = [
    swellSubSrc, swellBodySrc, swellLfoA, swellLfoB,
    carveCoreSrc, carveFizzSrc,
    windBroadSrc, windWhistleSrc, windGustLfo,
    rainSrc, rainBodySrc,
    uwSrc, uwLfo
  ];
  for (let i = 0; i < stoppableSources.length; i++) {
    if (stoppableSources[i].buffer) {
      startLoopSource(stoppableSources[i], now);
    } else {
      stoppableSources[i].start(now);
    }
  }

  const allNodes = [
    bedGain, uwBedGain,
    swellSubSrc, swellSubFilter, swellSubGain,
    swellBodySrc, swellBodyFilter, swellBodyGain,
    swellLfoA, swellLfoB, lfoSubFreqA, lfoSubFreqB, lfoBodyFreqA, lfoSubAmpA, lfoBodyAmpB,
    carveCoreSrc, carveFilter, carveCoreGain,
    carveFizzSrc, carveFizzFilter, carveFizzGain, carveBiteFilter, carveBiteGain,
    carvePanner, carveOutGain, carveReverbTap,
    windBroadSrc, windBroadFilter, windBroadGain,
    windWhistleSrc, windWhistleFilter, windWhistleGain,
    windGustLfo, windGustDepth,
    rainSrc, rainHp, rainLp, rainGain,
    rainBodySrc, rainBodyFilter, rainBodyGain,
    uwSrc, uwFilter, uwLfo, uwLfoDepth, uwRumbleGain
  ];

  oceanNodes = {
    bedGain,
    uwBedGain,
    stoppableSources,
    allNodes,
    swellSubFilter,
    swellSubGain,
    swellBodyFilter,
    swellBodyGain,
    carvePanner,
    carveOutGain,
    carveFilter,
    carveFizzFilter,
    carveBiteGain,
    windBroadFilter,
    windBroadGain,
    windWhistleFilter,
    windWhistleGain,
    windGustDepth,
    rainGain,
    rainBodyGain,
    uwRumbleGain
  };

  scheduleNextSeabird();
  scheduleAmbientTexture();
}

export function stopAmbience() {
  oceanActive = false;
  clearEventTimers();
  lastUnderwaterDepth = 0;

  if (!oceanNodes || !ctx) {
    oceanNodes = null;
    return;
  }

  const nodes = oceanNodes;
  oceanNodes = null;
  const now = ctx.currentTime;

  try {
    nodes.bedGain.gain.cancelScheduledValues(now);
    nodes.bedGain.gain.setTargetAtTime(0.0001, now, 0.085);
    nodes.uwBedGain.gain.cancelScheduledValues(now);
    nodes.uwBedGain.gain.setTargetAtTime(0.0001, now, 0.06);

    // Smoothly reopen underwater filter without interrupting an active wipeout plunge.
    if (bus && now >= wipeoutMuffleUntil) {
      bus.underwaterLPF.frequency.cancelScheduledValues(now);
      bus.underwaterLPF.frequency.setTargetAtTime(clampFreq(ctx, 18000), now, 0.55);
      bus.underwaterLPF.Q.cancelScheduledValues(now);
      bus.underwaterLPF.Q.setTargetAtTime(0.707, now, 0.55);
    }

    const stopAt = now + 0.42;
    for (let i = 0; i < nodes.stoppableSources.length; i++) {
      nodes.stoppableSources[i].stop(stopAt);
    }
    attachCleanup(nodes.stoppableSources[0], nodes.allNodes);
  } catch {
    disconnectNodes(nodes.allNodes);
  }
}

export function updateOceanAudio({
  speedRatio = 0.5,
  carveAmount = 0,
  carveSide = 0,
  airHeight = 0,
  stormMix = 0,
  underwaterDepth = 0
} = {}) {
  if (!oceanActive || !oceanNodes || !ctx || !bus || muted) return;

  const now = ctx.currentTime;
  const speed = clamp(safeNum(speedRatio, 0.5), 0, 1);
  const carve = clamp(safeNum(carveAmount, 0), 0, 1);
  const side = clamp(safeNum(carveSide, 0), -1, 1);
  const air = Math.max(0, safeNum(airHeight, 0));
  const storm = clamp(safeNum(stormMix, 0), 0, 1);
  const depth = clamp(safeNum(underwaterDepth, 0), 0, 1);

  lastStormMix = storm;
  lastUnderwaterDepth = depth;
  lastAirHeight = air;

  const airborne = clamp(air / 2.2, 0, 1);
  const windAir = clamp((air - 0.2) / 1.9, 0, 1);
  // Rail shred cuts away crisply the instant the board lifts clear of the wave face.
  const waterContact = air > 0.08 ? Math.pow(clamp(1 - (air - 0.05) / 0.55, 0, 1), 1.6) : 1;

  // Layer 1: Deep ocean swell sub-rumble (60–240 Hz wave-cadence center)
  const swellSubBase = 112 + speed * 36 + storm * 34; // LFO swings ±46 Hz => ~66–228 Hz
  const swellSubTarget = (0.19 + speed * 0.08 + storm * 0.14) * (1 - airborne * 0.42);
  oceanNodes.swellSubFilter.frequency.setTargetAtTime(clampFreq(ctx, swellSubBase), now, 0.16);
  oceanNodes.swellSubGain.gain.setTargetAtTime(Math.max(0.01, swellSubTarget), now, 0.14);

  const swellBodyBase = 180 + speed * 85 + storm * 95;
  const swellBodyTarget = (0.045 + speed * 0.055 + storm * 0.085) * (1 - airborne * 0.55);
  oceanNodes.swellBodyFilter.frequency.setTargetAtTime(clampFreq(ctx, swellBodyBase), now, 0.14);
  oceanNodes.swellBodyGain.gain.setTargetAtTime(Math.max(0.005, swellBodyTarget), now, 0.12);

  // Layer 2: Stereo-panned rail carving shred (drops cleanly when airborne)
  const carveEnergy = Math.pow(carve, 0.85) * (0.45 + speed * 0.78);
  const basePlan = 0.018 + speed * 0.036;
  const shredTarget = (basePlan + carveEnergy * 0.21) * waterContact * (1 + storm * 0.18);
  const shredFreq = clampFreq(ctx, 900 + speed * 950 + carve * 1950);
  const fizzFreq = clampFreq(ctx, 2700 + speed * 1100 + carve * 1400);

  setPanSmooth(oceanNodes.carvePanner, side * 0.85, now, 0.045);
  oceanNodes.carveOutGain.gain.setTargetAtTime(Math.max(0.0001, shredTarget), now, 0.055);
  oceanNodes.carveFilter.frequency.setTargetAtTime(shredFreq, now, 0.055);
  oceanNodes.carveFizzFilter.frequency.setTargetAtTime(fizzFreq, now, 0.06);
  oceanNodes.carveBiteGain.gain.setTargetAtTime(0.16 + carve * 0.38, now, 0.06);

  // Layer 3: Airborne wind rush + howling storm gale
  const broadWindGain = 0.009 + speed * 0.018 + windAir * 0.165 + storm * 0.105;
  const broadWindFreq = clampFreq(ctx, 480 + speed * 240 + windAir * 740 + storm * 280);
  const whistleGain = 0.0001 + windAir * 0.058 + storm * 0.048;
  const whistleFreq = clampFreq(ctx, 980 + windAir * 920 + storm * 420 + speed * 180);

  oceanNodes.windBroadGain.gain.setTargetAtTime(broadWindGain, now, 0.08);
  oceanNodes.windBroadFilter.frequency.setTargetAtTime(broadWindFreq, now, 0.09);
  oceanNodes.windWhistleGain.gain.setTargetAtTime(whistleGain, now, 0.1);
  oceanNodes.windWhistleFilter.frequency.setTargetAtTime(whistleFreq, now, 0.1);
  oceanNodes.windGustDepth.gain.setTargetAtTime(110 + storm * 340 + windAir * 160, now, 0.2);

  // Layer 4: Storm driving rain patter (3200–7500 Hz)
  const rainLevel = Math.pow(storm, 1.15) * 0.115 * (1 - airborne * 0.15);
  const rainBodyLevel = Math.pow(storm, 1.3) * 0.068 * (1 - airborne * 0.22);
  oceanNodes.rainGain.gain.setTargetAtTime(Math.max(0.0001, rainLevel), now, 0.18);
  oceanNodes.rainBodyGain.gain.setTargetAtTime(Math.max(0.0001, rainBodyLevel), now, 0.18);

  // Layer 5: Underwater submersion master low-pass (logarithmic sweep to 260 Hz)
  const lpfCutoff = 18000 * Math.pow(260 / 18000, depth);
  const lpfQ = 0.707 + depth * 0.85;
  bus.underwaterLPF.frequency.setTargetAtTime(clampFreq(ctx, lpfCutoff), now, 0.075);
  bus.underwaterLPF.Q.setTargetAtTime(lpfQ, now, 0.08);

  const uwGain = depth > 0.01 ? 0.04 + Math.pow(depth, 0.8) * 0.28 : 0.0001;
  oceanNodes.uwBedGain.gain.setTargetAtTime(depth > 0.01 ? 1.0 : 0.0001, now, 0.06);
  oceanNodes.uwRumbleGain.gain.setTargetAtTime(uwGain, now, 0.08);
}

/**
 * Multi-stage organic water slam: deep sub-bass hull thump (95 -> 32 Hz),
 * explosive stereo water-crown crash, and 5–8 staggered sparkling droplets (1600–4200 Hz).
 */
export function playSplashdown(impactSpeed = 1) {
  const c = ensureCtx();
  if (!c) return;
  const b = ensureBus(c);
  const now = c.currentTime;
  const s = clamp(safeNum(impactSpeed, 1), 0.35, 1.8);

  // Stage 1: Sub-bass board-hull water slam (95 -> 32 Hz damped impulse)
  const thumpOsc = c.createOscillator();
  thumpOsc.type = 'sine';
  thumpOsc.frequency.setValueAtTime(clampFreq(c, 95 + (s - 0.5) * 14), now);
  thumpOsc.frequency.exponentialRampToValueAtTime(32, now + 0.24);

  const thumpGain = c.createGain();
  thumpGain.gain.setValueAtTime(0.0001, now);
  thumpGain.gain.linearRampToValueAtTime(0.28 * s, now + 0.007);
  thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.27);

  // Flat-water hull slap transient
  const slapSrc = c.createBufferSource();
  slapSrc.buffer = buffers.pinkMono;
  const slapFilter = c.createBiquadFilter();
  slapFilter.type = 'lowpass';
  slapFilter.frequency.setValueAtTime(clampFreq(c, 640 * (0.8 + s * 0.25)), now);
  const slapGain = c.createGain();
  slapGain.gain.setValueAtTime(0.0001, now);
  slapGain.gain.linearRampToValueAtTime(0.18 * s, now + 0.005);
  slapGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.065);

  thumpOsc.connect(thumpGain);
  thumpGain.connect(b.sfxGain);
  slapSrc.connect(slapFilter);
  slapFilter.connect(slapGain);
  slapGain.connect(b.sfxGain);

  thumpOsc.start(now);
  thumpOsc.stop(now + 0.3);
  slapSrc.start(now, rand(0, buffers.pinkMono.duration - 0.2), 0.08);
  attachCleanup(thumpOsc, [thumpOsc, thumpGain, slapSrc, slapFilter, slapGain]);

  // Stage 2: Explosive broadband stereo water-crown crash
  const bodySrc = c.createBufferSource();
  bodySrc.buffer = buffers.pinkStereo;
  const bodyFilter = c.createBiquadFilter();
  bodyFilter.type = 'lowpass';
  bodyFilter.frequency.setValueAtTime(clampFreq(c, 1550 + s * 450), now);
  bodyFilter.frequency.exponentialRampToValueAtTime(240, now + 0.44);
  bodyFilter.Q.setValueAtTime(0.85, now);
  const bodyGain = c.createGain();
  bodyGain.gain.setValueAtTime(0.0001, now);
  bodyGain.gain.linearRampToValueAtTime(0.24 * s, now + 0.012);
  bodyGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.46);

  const spraySrc = c.createBufferSource();
  spraySrc.buffer = buffers.whiteStereo;
  const sprayFilter = c.createBiquadFilter();
  sprayFilter.type = 'bandpass';
  sprayFilter.frequency.setValueAtTime(clampFreq(c, 2400 + s * 550), now);
  sprayFilter.frequency.exponentialRampToValueAtTime(1150, now + 0.48);
  sprayFilter.Q.setValueAtTime(0.7, now);
  const sprayGain = c.createGain();
  sprayGain.gain.setValueAtTime(0.0001, now);
  sprayGain.gain.linearRampToValueAtTime(0.15 * s, now + 0.018);
  sprayGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);

  const crownRev = c.createGain();
  crownRev.gain.setValueAtTime(0.32, now);

  bodySrc.connect(bodyFilter);
  bodyFilter.connect(bodyGain);
  bodyGain.connect(b.sfxGain);

  spraySrc.connect(sprayFilter);
  sprayFilter.connect(sprayGain);
  sprayGain.connect(b.sfxGain);
  sprayGain.connect(crownRev);
  crownRev.connect(b.reverbSend);

  bodySrc.start(now, rand(0, buffers.pinkStereo.duration - 0.6), 0.5);
  spraySrc.start(now, rand(0, buffers.whiteStereo.duration - 0.7), 0.56);
  attachCleanup(spraySrc, [bodySrc, bodyFilter, bodyGain, spraySrc, sprayFilter, sprayGain, crownRev]);

  // Stage 3: 5–8 cascading sparkling droplet patters (1600–4200 Hz over 0.45s)
  const dropCount = clamp(Math.round(5 + s * 2), 5, 8);
  for (let i = 0; i < dropCount; i++) {
    const progress = i / Math.max(1, dropCount - 1);
    const delay = clamp(0.04 + progress * 0.36 + rand(-0.02, 0.04), 0.035, 0.45);
    const f0 = rand(1600, 3000) + progress * rand(100, 420);
    const f1 = Math.min(4200, f0 * rand(1.18, 1.42));
    triggerDroplet(c, {
      delay,
      startFreq: f0,
      endFreq: f1,
      gain: rand(0.022, 0.046) * (0.65 + s * 0.35) * (1 - progress * 0.38),
      duration: rand(0.024, 0.05),
      pan: rand(-0.88, 0.88),
      reverbMix: 0.38
    });
  }
}

/**
 * Crisp surfboard tail-pop water release + rushing lip-slice whoosh (zero arcade tones).
 */
export function playJumpLaunch() {
  const c = ensureCtx();
  if (!c) return;
  const b = ensureBus(c);
  const now = c.currentTime;

  // Tail-pop water suction release
  const popOsc = c.createOscillator();
  popOsc.type = 'sine';
  popOsc.frequency.setValueAtTime(148, now);
  popOsc.frequency.exponentialRampToValueAtTime(66, now + 0.062);

  const popLp = c.createBiquadFilter();
  popLp.type = 'lowpass';
  popLp.frequency.setValueAtTime(280, now);

  const popGain = c.createGain();
  popGain.gain.setValueAtTime(0.0001, now);
  popGain.gain.linearRampToValueAtTime(0.11, now + 0.004);
  popGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.072);

  popOsc.connect(popLp);
  popLp.connect(popGain);
  popGain.connect(b.sfxGain);
  popOsc.start(now);
  popOsc.stop(now + 0.09);
  attachCleanup(popOsc, [popOsc, popLp, popGain]);

  // Rushing lip-slice whoosh
  const sliceSrc = c.createBufferSource();
  sliceSrc.buffer = buffers.pinkMono;
  const sliceFilter = c.createBiquadFilter();
  sliceFilter.type = 'bandpass';
  sliceFilter.frequency.setValueAtTime(540, now);
  sliceFilter.frequency.exponentialRampToValueAtTime(2450, now + 0.085);
  sliceFilter.frequency.exponentialRampToValueAtTime(1180, now + 0.24);
  sliceFilter.Q.setValueAtTime(1.25, now);

  const sliceGain = c.createGain();
  sliceGain.gain.setValueAtTime(0.0001, now);
  sliceGain.gain.linearRampToValueAtTime(0.135, now + 0.025);
  sliceGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.26);

  // Fine fin-spray whip off the wave lip
  const whipSrc = c.createBufferSource();
  whipSrc.buffer = buffers.whiteMono;
  const whipFilter = c.createBiquadFilter();
  whipFilter.type = 'bandpass';
  whipFilter.frequency.setValueAtTime(3400, now);
  whipFilter.frequency.exponentialRampToValueAtTime(1950, now + 0.16);
  whipFilter.Q.setValueAtTime(1.1, now);
  const whipGain = c.createGain();
  whipGain.gain.setValueAtTime(0.0001, now);
  whipGain.gain.linearRampToValueAtTime(0.062, now + 0.014);
  whipGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.17);

  const panner = createStereoPanner(c, rand(-0.22, 0.22));
  const revTap = c.createGain();
  revTap.gain.setValueAtTime(0.2, now);

  sliceSrc.connect(sliceFilter);
  sliceFilter.connect(sliceGain);
  sliceGain.connect(panner);
  whipSrc.connect(whipFilter);
  whipFilter.connect(whipGain);
  whipGain.connect(panner);

  panner.connect(b.sfxGain);
  panner.connect(revTap);
  revTap.connect(b.reverbSend);

  sliceSrc.start(now, rand(0, buffers.pinkMono.duration - 0.35), 0.28);
  whipSrc.start(now, rand(0, buffers.whiteMono.duration - 0.25), 0.19);
  attachCleanup(sliceSrc, [sliceSrc, sliceFilter, sliceGain, whipSrc, whipFilter, whipGain, panner, revTap]);

  // Two delicate trailing crest droplets
  triggerDroplet(c, { delay: 0.06, startFreq: 1950, gain: 0.018, duration: 0.032, pan: rand(-0.45, 0.45) });
  triggerDroplet(c, { delay: 0.125, startFreq: 2650, gain: 0.015, duration: 0.028, pan: rand(-0.55, 0.55) });
}

/**
 * Dramatic close-pass stereo Doppler air/water whoosh + spray hiss (zero sine chimes).
 */
export function playNearMiss() {
  const c = ensureCtx();
  if (!c) return;
  const b = ensureBus(c);
  const now = c.currentTime;
  const dir = Math.random() < 0.5 ? -1 : 1;

  const panner = createStereoPanner(c, -dir * 0.88);
  if (panner.pan && typeof panner.pan.linearRampToValueAtTime === 'function') {
    panner.pan.linearRampToValueAtTime(dir * 0.88, now + 0.27);
  }

  // Air displacement Doppler arc
  const airSrc = c.createBufferSource();
  airSrc.buffer = buffers.pinkMono;
  const airFilter = c.createBiquadFilter();
  airFilter.type = 'bandpass';
  airFilter.frequency.setValueAtTime(360, now);
  airFilter.frequency.exponentialRampToValueAtTime(1420, now + 0.11);
  airFilter.frequency.exponentialRampToValueAtTime(290, now + 0.29);
  airFilter.Q.setValueAtTime(1.55, now);

  const airGain = c.createGain();
  airGain.gain.setValueAtTime(0.0001, now);
  airGain.gain.linearRampToValueAtTime(0.18, now + 0.105);
  airGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.31);

  // Close-pass razor spray hiss
  const hissSrc = c.createBufferSource();
  hissSrc.buffer = buffers.whiteMono;
  const hissFilter = c.createBiquadFilter();
  hissFilter.type = 'bandpass';
  hissFilter.frequency.setValueAtTime(1650, now);
  hissFilter.frequency.exponentialRampToValueAtTime(4450, now + 0.105);
  hissFilter.frequency.exponentialRampToValueAtTime(1100, now + 0.27);
  hissFilter.Q.setValueAtTime(1.05, now);

  const hissGain = c.createGain();
  hissGain.gain.setValueAtTime(0.0001, now);
  hissGain.gain.linearRampToValueAtTime(0.125, now + 0.095);
  hissGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);

  // Subtle close pressure thump at closest approach
  const thump = c.createOscillator();
  thump.type = 'sine';
  thump.frequency.setValueAtTime(84, now + 0.07);
  thump.frequency.exponentialRampToValueAtTime(38, now + 0.18);
  const thumpGain = c.createGain();
  thumpGain.gain.setValueAtTime(0.0001, now + 0.07);
  thumpGain.gain.linearRampToValueAtTime(0.095, now + 0.098);
  thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.2);

  const revTap = c.createGain();
  revTap.gain.setValueAtTime(0.22, now);

  airSrc.connect(airFilter);
  airFilter.connect(airGain);
  airGain.connect(panner);

  hissSrc.connect(hissFilter);
  hissFilter.connect(hissGain);
  hissGain.connect(panner);

  thump.connect(thumpGain);
  thumpGain.connect(panner);

  panner.connect(b.sfxGain);
  panner.connect(revTap);
  revTap.connect(b.reverbSend);

  airSrc.start(now, rand(0, buffers.pinkMono.duration - 0.4), 0.33);
  hissSrc.start(now, rand(0, buffers.whiteMono.duration - 0.35), 0.3);
  thump.start(now + 0.07);
  thump.stop(now + 0.22);
  attachCleanup(airSrc, [airSrc, airFilter, airGain, hissSrc, hissFilter, hissGain, thump, thumpGain, panner, revTap]);
}

/**
 * Organic maritime bronze buoy bell resonance + fresh sea-spray rush (no video-game synth).
 */
export function playSurgeGate() {
  const c = ensureCtx();
  if (!c) return;
  const b = ensureBus(c);
  const now = c.currentTime;

  const panner = createStereoPanner(c, rand(-0.26, 0.26));
  const dry = c.createGain();
  dry.gain.setValueAtTime(0.68, now);
  const wet = c.createGain();
  wet.gain.setValueAtTime(0.75, now);

  panner.connect(dry);
  dry.connect(b.sfxGain);
  panner.connect(wet);
  wet.connect(b.reverbSend);

  // Cast-bronze nautical buoy bell inharmonic partials (hum, fundamental, minor-3rd tierce, nominal)
  const fundamental = rand(286, 304);
  const partials = [
    { ratio: 0.5, gain: 0.032, decay: 1.55 },
    { ratio: 1.0, gain: 0.068, decay: 1.25 },
    { ratio: 1.204, gain: 0.036, decay: 0.98 }, // classic bell minor-third tint
    { ratio: 2.008, gain: 0.022, decay: 0.68 },
    { ratio: 2.756, gain: 0.011, decay: 0.42 }
  ];

  const bellLp = c.createBiquadFilter();
  bellLp.type = 'lowpass';
  bellLp.frequency.setValueAtTime(1750, now);
  bellLp.frequency.exponentialRampToValueAtTime(680, now + 1.1);
  bellLp.connect(panner);

  const allNodes = [panner, dry, wet, bellLp];
  let longestOsc = null;

  for (let i = 0; i < partials.length; i++) {
    const p = partials[i];
    const osc = c.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(clampFreq(c, fundamental * p.ratio), now);
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(p.gain, now + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, now + p.decay);
    osc.connect(g);
    g.connect(bellLp);
    osc.start(now);
    osc.stop(now + p.decay + 0.05);
    if (i === 0) longestOsc = osc;
    allNodes.push(osc, g);
  }

  // Soft iron clapper contact muting
  const clapper = c.createBufferSource();
  clapper.buffer = buffers.whiteMono;
  const clapperFilter = c.createBiquadFilter();
  clapperFilter.type = 'bandpass';
  clapperFilter.frequency.setValueAtTime(1180, now);
  clapperFilter.Q.setValueAtTime(3.2, now);
  const clapperGain = c.createGain();
  clapperGain.gain.setValueAtTime(0.0001, now);
  clapperGain.gain.linearRampToValueAtTime(0.048, now + 0.002);
  clapperGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);
  clapper.connect(clapperFilter);
  clapperFilter.connect(clapperGain);
  clapperGain.connect(panner);
  clapper.start(now, rand(0, buffers.whiteMono.duration - 0.1), 0.04);
  allNodes.push(clapper, clapperFilter, clapperGain);

  // Fresh sea-spray rush passing through the foamy tide gate
  const rushSrc = c.createBufferSource();
  rushSrc.buffer = buffers.pinkStereo;
  const rushFilter = c.createBiquadFilter();
  rushFilter.type = 'bandpass';
  rushFilter.frequency.setValueAtTime(980, now);
  rushFilter.frequency.exponentialRampToValueAtTime(2950, now + 0.16);
  rushFilter.frequency.exponentialRampToValueAtTime(1250, now + 0.48);
  rushFilter.Q.setValueAtTime(0.85, now);
  const rushGain = c.createGain();
  rushGain.gain.setValueAtTime(0.0001, now);
  rushGain.gain.linearRampToValueAtTime(0.11, now + 0.09);
  rushGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.52);

  rushSrc.connect(rushFilter);
  rushFilter.connect(rushGain);
  rushGain.connect(b.sfxGain);
  rushGain.connect(wet);
  rushSrc.start(now, rand(0, buffers.pinkStereo.duration - 0.6), 0.54);
  allNodes.push(rushSrc, rushFilter, rushGain);

  attachCleanup(longestOsc, allNodes);
}

/**
 * Crisp wet breaching water slap + rapid droplet scatter.
 */
export function playFishSplash() {
  const c = ensureCtx();
  if (!c) return;
  const b = ensureBus(c);
  const now = c.currentTime;
  const pan = rand(-0.68, 0.68);
  const panner = createStereoPanner(c, pan);

  // Wet fin/tail slap snap
  const slapSrc = c.createBufferSource();
  slapSrc.buffer = buffers.whiteMono;
  const slapFilter = c.createBiquadFilter();
  slapFilter.type = 'bandpass';
  slapFilter.frequency.setValueAtTime(rand(1280, 1720), now);
  slapFilter.Q.setValueAtTime(1.35, now);
  const slapGain = c.createGain();
  slapGain.gain.setValueAtTime(0.0001, now);
  slapGain.gain.linearRampToValueAtTime(0.13, now + 0.004);
  slapGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);

  // Subtle surface cavity plop
  const plop = c.createOscillator();
  plop.type = 'sine';
  plop.frequency.setValueAtTime(rand(145, 190), now);
  plop.frequency.exponentialRampToValueAtTime(64, now + 0.068);
  const plopGain = c.createGain();
  plopGain.gain.setValueAtTime(0.0001, now);
  plopGain.gain.linearRampToValueAtTime(0.072, now + 0.005);
  plopGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.078);

  // Surface re-entry fizz
  const fizzSrc = c.createBufferSource();
  fizzSrc.buffer = buffers.pinkMono;
  const fizzFilter = c.createBiquadFilter();
  fizzFilter.type = 'bandpass';
  fizzFilter.frequency.setValueAtTime(2450, now);
  fizzFilter.frequency.exponentialRampToValueAtTime(1250, now + 0.22);
  fizzFilter.Q.setValueAtTime(1.1, now);
  const fizzGain = c.createGain();
  fizzGain.gain.setValueAtTime(0.0001, now);
  fizzGain.gain.linearRampToValueAtTime(0.078, now + 0.015);
  fizzGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);

  const revTap = c.createGain();
  revTap.gain.setValueAtTime(0.28, now);

  slapSrc.connect(slapFilter);
  slapFilter.connect(slapGain);
  slapGain.connect(panner);
  plop.connect(plopGain);
  plopGain.connect(panner);
  fizzSrc.connect(fizzFilter);
  fizzFilter.connect(fizzGain);
  fizzGain.connect(panner);

  panner.connect(b.sfxGain);
  panner.connect(revTap);
  revTap.connect(b.reverbSend);

  slapSrc.start(now, rand(0, buffers.whiteMono.duration - 0.15), 0.11);
  plop.start(now);
  plop.stop(now + 0.09);
  fizzSrc.start(now, rand(0, buffers.pinkMono.duration - 0.35), 0.26);
  attachCleanup(fizzSrc, [slapSrc, slapFilter, slapGain, plop, plopGain, fizzSrc, fizzFilter, fizzGain, panner, revTap]);

  const scatterCount = 4 + Math.floor(Math.random() * 2);
  for (let i = 0; i < scatterCount; i++) {
    triggerDroplet(c, {
      delay: rand(0.03, 0.23),
      startFreq: rand(1850, 3300),
      endFreq: rand(2450, 4200),
      gain: rand(0.015, 0.032),
      duration: rand(0.022, 0.042),
      pan: clamp(pan + rand(-0.26, 0.26), -0.95, 0.95),
      reverbMix: 0.32
    });
  }
}

/**
 * Deep distant rolling storm thunder crack + billowing sub-bass rumble.
 */
export function playThunder() {
  const c = ensureCtx();
  if (!c) return;
  const b = ensureBus(c);
  const now = c.currentTime;
  const skyPan = rand(-0.55, 0.55);

  // Initial distant cloud-bank crack
  const crackDelay = rand(0.02, 0.08);
  const crackSrc = c.createBufferSource();
  crackSrc.buffer = buffers.pinkMono;
  const crackFilter = c.createBiquadFilter();
  crackFilter.type = 'bandpass';
  crackFilter.frequency.setValueAtTime(rand(780, 1250), now + crackDelay);
  crackFilter.frequency.exponentialRampToValueAtTime(220, now + crackDelay + 0.42);
  crackFilter.Q.setValueAtTime(0.75, now + crackDelay);

  const crackGain = c.createGain();
  crackGain.gain.setValueAtTime(0.0001, now + crackDelay);
  crackGain.gain.linearRampToValueAtTime(0.24, now + crackDelay + 0.028);
  crackGain.gain.exponentialRampToValueAtTime(0.04, now + crackDelay + 0.24);
  crackGain.gain.exponentialRampToValueAtTime(0.0001, now + crackDelay + 0.68);

  const crackPanner = createStereoPanner(c, skyPan);
  crackSrc.connect(crackFilter);
  crackFilter.connect(crackGain);
  crackGain.connect(crackPanner);
  crackPanner.connect(b.sfxGain);

  // Primary billowing stereo storm roll (multiple echo surges across horizon)
  const dur = rand(3.6, 4.9);
  const rollSrc = c.createBufferSource();
  rollSrc.buffer = buffers.brownStereo;
  const rollLp = c.createBiquadFilter();
  rollLp.type = 'lowpass';
  rollLp.frequency.setValueAtTime(340, now);
  rollLp.frequency.exponentialRampToValueAtTime(145, now + dur * 0.42);
  rollLp.frequency.exponentialRampToValueAtTime(64, now + dur);
  rollLp.Q.setValueAtTime(0.95, now);

  const rollGain = c.createGain();
  rollGain.gain.setValueAtTime(0.0001, now);
  rollGain.gain.linearRampToValueAtTime(0.38, now + 0.14);
  rollGain.gain.linearRampToValueAtTime(0.18, now + 0.65);
  rollGain.gain.linearRampToValueAtTime(0.32, now + 1.15);
  rollGain.gain.linearRampToValueAtTime(0.13, now + 2.05);
  rollGain.gain.linearRampToValueAtTime(0.19, now + 2.55);
  rollGain.gain.exponentialRampToValueAtTime(0.0001, now + dur);

  // Atmospheric sub-bass pressure bloom
  const subSrc = c.createBufferSource();
  subSrc.buffer = buffers.brownStereo;
  const subLp = c.createBiquadFilter();
  subLp.type = 'lowpass';
  subLp.frequency.setValueAtTime(84, now);
  subLp.frequency.exponentialRampToValueAtTime(42, now + dur);
  const subGain = c.createGain();
  subGain.gain.setValueAtTime(0.0001, now);
  subGain.gain.linearRampToValueAtTime(0.34, now + 0.22);
  subGain.gain.exponentialRampToValueAtTime(0.0001, now + dur * 0.96);

  const revTap = c.createGain();
  revTap.gain.setValueAtTime(0.45, now);

  rollSrc.connect(rollLp);
  rollLp.connect(rollGain);
  rollGain.connect(b.sfxGain);
  rollGain.connect(revTap);
  revTap.connect(b.reverbSend);

  subSrc.connect(subLp);
  subLp.connect(subGain);
  subGain.connect(b.sfxGain);

  const maxBrownOffset = Math.max(0.05, buffers.brownStereo.duration - dur - 0.06);
  crackSrc.start(now + crackDelay, rand(0, buffers.pinkMono.duration - 0.8), 0.72);
  rollSrc.start(now, rand(0, maxBrownOffset), dur + 0.05);
  subSrc.start(now, rand(0, maxBrownOffset), dur + 0.05);

  attachCleanup(rollSrc, [
    crackSrc, crackFilter, crackGain, crackPanner,
    rollSrc, rollLp, rollGain,
    subSrc, subLp, subGain, revTap
  ]);
}

/**
 * Heavy crashing wave impact + violent tumbling bubble roar + underwater muffle.
 */
export function playWipeout() {
  const c = ensureCtx();
  if (!c) return;
  const b = ensureBus(c);
  const now = c.currentTime;

  // Apply temporary submersion dip on master world filter (preserved across endRun/stopAmbience).
  wipeoutMuffleUntil = now + 0.92;
  b.underwaterLPF.frequency.cancelScheduledValues(now);
  b.underwaterLPF.frequency.setValueAtTime(clampFreq(c, Math.max(260, safeNum(b.underwaterLPF.frequency.value, 18000))), now);
  b.underwaterLPF.frequency.exponentialRampToValueAtTime(260, now + 0.28);
  b.underwaterLPF.frequency.setTargetAtTime(clampFreq(c, 18000), wipeoutMuffleUntil, 0.72);
  b.underwaterLPF.Q.cancelScheduledValues(now);
  b.underwaterLPF.Q.setTargetAtTime(1.45, now, 0.12);
  b.underwaterLPF.Q.setTargetAtTime(0.707, wipeoutMuffleUntil, 0.72);

  // Crushing wave impact thud
  const hitOsc = c.createOscillator();
  hitOsc.type = 'sine';
  hitOsc.frequency.setValueAtTime(118, now);
  hitOsc.frequency.exponentialRampToValueAtTime(28, now + 0.36);

  const hitGain = c.createGain();
  hitGain.gain.setValueAtTime(0.0001, now);
  hitGain.gain.linearRampToValueAtTime(0.36, now + 0.009);
  hitGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.42);

  // Violent wave-lip surface crash
  const crashSrc = c.createBufferSource();
  crashSrc.buffer = buffers.pinkStereo;
  const crashFilter = c.createBiquadFilter();
  crashFilter.type = 'lowpass';
  crashFilter.frequency.setValueAtTime(2400, now);
  crashFilter.frequency.exponentialRampToValueAtTime(230, now + 0.58);
  crashFilter.Q.setValueAtTime(1.1, now);
  const crashGain = c.createGain();
  crashGain.gain.setValueAtTime(0.0001, now);
  crashGain.gain.linearRampToValueAtTime(0.32, now + 0.015);
  crashGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.65);

  // Violent tumbling underwater roar (routed post-LPF with its own submerged filter)
  const tumbleSrc = c.createBufferSource();
  tumbleSrc.buffer = buffers.brownStereo;
  const tumbleFilter = c.createBiquadFilter();
  tumbleFilter.type = 'lowpass';
  tumbleFilter.frequency.setValueAtTime(980, now);
  tumbleFilter.frequency.exponentialRampToValueAtTime(230, now + 0.28);
  tumbleFilter.frequency.exponentialRampToValueAtTime(175, now + 1.38);
  tumbleFilter.Q.setValueAtTime(1.8, now);

  const tumbleLfo = c.createOscillator();
  tumbleLfo.type = 'sine';
  tumbleLfo.frequency.setValueAtTime(5.2, now);
  const tumbleLfoDepth = c.createGain();
  tumbleLfoDepth.gain.setValueAtTime(75, now);
  tumbleLfo.connect(tumbleLfoDepth);
  tumbleLfoDepth.connect(tumbleFilter.frequency);

  const tumbleGain = c.createGain();
  tumbleGain.gain.setValueAtTime(0.0001, now);
  tumbleGain.gain.linearRampToValueAtTime(0.36, now + 0.08);
  tumbleGain.gain.linearRampToValueAtTime(0.24, now + 0.65);
  tumbleGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.48);

  hitOsc.connect(hitGain);
  hitGain.connect(b.postFilterBus);

  crashSrc.connect(crashFilter);
  crashFilter.connect(crashGain);
  crashGain.connect(b.sfxGain);

  tumbleSrc.connect(tumbleFilter);
  tumbleFilter.connect(tumbleGain);
  tumbleGain.connect(b.postFilterBus);

  hitOsc.start(now);
  hitOsc.stop(now + 0.45);
  crashSrc.start(now, rand(0, buffers.pinkStereo.duration - 0.8), 0.68);
  tumbleSrc.start(now, rand(0, buffers.brownStereo.duration - 1.65), 1.52);
  tumbleLfo.start(now);
  tumbleLfo.stop(now + 1.55);

  attachCleanup(tumbleLfo, [
    hitOsc, hitGain,
    crashSrc, crashFilter, crashGain,
    tumbleSrc, tumbleFilter, tumbleGain, tumbleLfo, tumbleLfoDepth
  ]);

  // Chaotic tumbling bubble barrage right next to ears inside the muffled abyss
  const bubbleCount = 16;
  for (let i = 0; i < bubbleCount; i++) {
    const t = 0.08 + (i / bubbleCount) * 1.15 + rand(-0.03, 0.05);
    const deeper = i / bubbleCount;
    triggerUnderwaterBubble(c, {
      delay: Math.max(0.06, t),
      startFreq: rand(140, 390) * (1 - deeper * 0.25),
      gain: rand(0.035, 0.082) * (1 - deeper * 0.42),
      duration: rand(0.034, 0.095),
      pan: rand(-0.92, 0.92)
    });
  }
}

/**
 * Gentle receding shoreline surf wash — calm, atmospheric, zero sad arcade tones.
 */
export function playGameOver() {
  const c = ensureCtx();
  if (!c) return;
  const b = ensureBus(c);
  const now = c.currentTime;

  const washDur = 3.2;

  // Deep gentle shore swell rolling in and ebbing back
  const swellSrc = c.createBufferSource();
  swellSrc.buffer = buffers.brownStereo;
  const swellFilter = c.createBiquadFilter();
  swellFilter.type = 'lowpass';
  swellFilter.frequency.setValueAtTime(160, now);
  swellFilter.frequency.exponentialRampToValueAtTime(420, now + 0.95);
  swellFilter.frequency.exponentialRampToValueAtTime(125, now + washDur);
  swellFilter.Q.setValueAtTime(0.75, now);

  const swellGain = c.createGain();
  swellGain.gain.setValueAtTime(0.0001, now);
  swellGain.gain.linearRampToValueAtTime(0.22, now + 0.85);
  swellGain.gain.exponentialRampToValueAtTime(0.0001, now + washDur);

  // Soft receding whitewater shoreline foam
  const foamSrc = c.createBufferSource();
  foamSrc.buffer = buffers.pinkStereo;
  const foamFilter = c.createBiquadFilter();
  foamFilter.type = 'bandpass';
  foamFilter.frequency.setValueAtTime(1350, now + 0.12);
  foamFilter.frequency.exponentialRampToValueAtTime(1850, now + 0.9);
  foamFilter.frequency.exponentialRampToValueAtTime(580, now + washDur);
  foamFilter.Q.setValueAtTime(0.65, now);

  const foamGain = c.createGain();
  foamGain.gain.setValueAtTime(0.0001, now);
  foamGain.gain.linearRampToValueAtTime(0.0001, now + 0.12);
  foamGain.gain.linearRampToValueAtTime(0.11, now + 0.92);
  foamGain.gain.exponentialRampToValueAtTime(0.0001, now + washDur);

  const revTap = c.createGain();
  revTap.gain.setValueAtTime(0.4, now);

  swellSrc.connect(swellFilter);
  swellFilter.connect(swellGain);
  swellGain.connect(b.sfxGain);

  foamSrc.connect(foamFilter);
  foamFilter.connect(foamGain);
  foamGain.connect(b.sfxGain);
  foamGain.connect(revTap);
  revTap.connect(b.reverbSend);

  const maxBrownOffset = Math.max(0.05, buffers.brownStereo.duration - washDur - 0.06);
  const maxPinkOffset = Math.max(0.05, buffers.pinkStereo.duration - washDur - 0.06);
  swellSrc.start(now, rand(0, maxBrownOffset), washDur + 0.05);
  foamSrc.start(now, rand(0, maxPinkOffset), washDur + 0.05);

  attachCleanup(foamSrc, [swellSrc, swellFilter, swellGain, foamSrc, foamFilter, foamGain, revTap]);

  // Delicate receding foam-bubble ticks far across the shoreline
  for (let i = 0; i < 4; i++) {
    triggerDroplet(c, {
      delay: 1.25 + i * rand(0.32, 0.45),
      startFreq: rand(1650, 2350),
      endFreq: rand(2050, 2850),
      gain: rand(0.008, 0.015) * (1 - i * 0.16),
      duration: rand(0.025, 0.042),
      pan: rand(-0.75, 0.75),
      reverbMix: 0.55
    });
  }
}
