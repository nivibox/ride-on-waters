// Hyper-Real GoPro Action-Cam Water Droplet, Rivulet & Underwater Submersion Overlay

const MAX_DROPLETS = 22;
const MAX_RIVULETS = 8;
const MAX_RIVULET_POINTS = 14;
const MAX_SPRAYS = 72;
const MAX_BUBBLES = 38;
const CONTOUR_SIDES = 8;

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function toByte(v) {
  // Tone-softened linear-to-sRGB-ish byte conversion for mood colors from wave.js
  const c = clamp(v, 0, 1.35);
  const mapped = Math.pow(Math.min(1, c / (c * 0.22 + 0.88)), 0.82);
  return Math.round(clamp(mapped, 0, 1) * 255);
}

function rgbStr(arr, alpha) {
  return `rgba(${arr[0]}, ${arr[1]}, ${arr[2]}, ${alpha})`;
}

export class LensFxOverlay {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.w = 800;
    this.h = 600;
    this.dpr = 1;
    this.time = 0;

    this.droplets = [];
    this.rivulets = [];
    this.sprays = [];
    this.bubbles = [];
    this.callouts = [];

    this.flashAlpha = 0;
    this.flashColor = '255, 80, 70';
    this.drenchFilm = 0; // Brief glistening water-sheet film wash after big splashdown

    // Live motion state fed from main simulation
    this.speed = 25;
    this.carve = 0;
    this.roll = 0;
    this.grounded = true;
    this.underwater = 0;
    this.underwaterTarget = 0;
    this.stormMix = 0;

    // Mood-adapted optical glass palette (sRGB bytes)
    this.palette = {
      caustic: [185, 244, 255],
      glint: [255, 252, 246],
      coreTint: [152, 224, 240],
      meniscus: [14, 46, 70],
      rivuletEdge: [22, 62, 86],
      rivuletGlint: [232, 250, 255],
      sprayLit: [242, 252, 255],
      sprayShade: [148, 212, 226],
      uwDeep: [4, 52, 66],
      uwMid: [10, 128, 134],
      uwCaustic: [145, 252, 240]
    };

    // Reusable contour scratch buffers (zero per-frame allocations)
    this._ptsX = new Float32Array(CONTOUR_SIDES);
    this._ptsY = new Float32Array(CONTOUR_SIDES);
    this._nextDropId = 1;
  }

  resize(w, h, dpr) {
    this.w = w;
    this.h = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
  }

  reset() {
    this.droplets = [];
    this.rivulets = [];
    this.sprays = [];
    this.bubbles = [];
    this.callouts = [];
    this.flashAlpha = 0;
    this.drenchFilm = 0;
    this.underwater = 0;
    this.underwaterTarget = 0;
    this.carve = 0;
    this.roll = 0;
    this.grounded = true;
  }

  setMood(moodColors, stormMix) {
    if (!moodColors) return;
    const sm = clamp(stormMix !== undefined ? stormMix : (moodColors.stormMix ?? 0), 0, 1);
    this.stormMix = sm;

    const sky = moodColors.skyHoriz || [0.56, 0.84, 1.0];
    const sun = moodColors.sunColor || [1.05, 0.97, 0.85];
    const shallow = moodColors.shallowWater || [0.022, 0.36, 0.38];
    const deep = moodColors.deepWater || [0.005, 0.042, 0.098];
    const foam = moodColors.foamColor || [0.97, 0.99, 1.0];

    const p = this.palette;
    p.caustic[0] = toByte(lerp(sky[0] * 0.65 + sun[0] * 0.45, sky[0] * 0.95 + 0.15, sm));
    p.caustic[1] = toByte(lerp(sky[1] * 0.65 + sun[1] * 0.45, sky[1] * 0.95 + 0.15, sm));
    p.caustic[2] = toByte(lerp(sky[2] * 0.62 + sun[2] * 0.38, sky[2] * 1.0 + 0.18, sm));

    p.glint[0] = toByte(lerp(sun[0] * 0.38 + 0.68, 0.86, sm));
    p.glint[1] = toByte(lerp(sun[1] * 0.38 + 0.68, 0.92, sm));
    p.glint[2] = toByte(lerp(sun[2] * 0.35 + 0.68, 0.98, sm));

    p.coreTint[0] = toByte(shallow[0] * 0.52 + sky[0] * 0.48);
    p.coreTint[1] = toByte(shallow[1] * 0.52 + sky[1] * 0.48);
    p.coreTint[2] = toByte(shallow[2] * 0.52 + sky[2] * 0.48);

    p.meniscus[0] = toByte(deep[0] * 0.8 + shallow[0] * 0.15);
    p.meniscus[1] = toByte(deep[1] * 0.85 + shallow[1] * 0.18);
    p.meniscus[2] = toByte(deep[2] * 0.9 + shallow[2] * 0.18);

    p.rivuletEdge[0] = Math.min(255, p.meniscus[0] + 10);
    p.rivuletEdge[1] = Math.min(255, p.meniscus[1] + 14);
    p.rivuletEdge[2] = Math.min(255, p.meniscus[2] + 18);

    p.rivuletGlint[0] = toByte(foam[0] * 0.72 + sky[0] * 0.32);
    p.rivuletGlint[1] = toByte(foam[1] * 0.72 + sky[1] * 0.32);
    p.rivuletGlint[2] = toByte(foam[2] * 0.72 + sky[2] * 0.32);

    p.sprayLit[0] = toByte(foam[0] * 0.92 + sun[0] * 0.18);
    p.sprayLit[1] = toByte(foam[1] * 0.92 + sun[1] * 0.16);
    p.sprayLit[2] = toByte(foam[2] * 0.92 + sun[2] * 0.14);

    p.sprayShade[0] = toByte(shallow[0] * 0.45 + sky[0] * 0.42);
    p.sprayShade[1] = toByte(shallow[1] * 0.45 + sky[1] * 0.42);
    p.sprayShade[2] = toByte(shallow[2] * 0.45 + sky[2] * 0.42);

    p.uwDeep[0] = toByte(deep[0] * 0.95 + shallow[0] * 0.25);
    p.uwDeep[1] = toByte(deep[1] * 0.95 + shallow[1] * 0.45);
    p.uwDeep[2] = toByte(deep[2] * 0.95 + shallow[2] * 0.55);

    p.uwMid[0] = toByte(shallow[0] * 0.85 + 0.02);
    p.uwMid[1] = toByte(shallow[1] * 1.15 + 0.08);
    p.uwMid[2] = toByte(shallow[2] * 1.10 + 0.08);

    p.uwCaustic[0] = toByte(lerp(shallow[0] * 0.8 + sun[0] * 0.55, 0.55, sm));
    p.uwCaustic[1] = toByte(lerp(shallow[1] * 1.1 + sun[1] * 0.45, 0.78, sm));
    p.uwCaustic[2] = toByte(lerp(shallow[2] * 1.0 + sun[2] * 0.35, 0.86, sm));
  }

  setMotion({ speed = 25, carve = 0, roll = 0, grounded = true, underwater } = {}) {
    this.speed = speed;
    this.carve = carve;
    this.roll = roll;
    this.grounded = grounded;
    if (underwater !== undefined) {
      this.underwaterTarget = clamp(underwater, 0, 1);
    }
  }

  setUnderwater(amount = 0) {
    this.underwaterTarget = clamp(amount, 0, 1);
    if (this.underwaterTarget > 0.05 && this.bubbles.length < 18) {
      this._seedBubbles(24);
    }
  }

  _isInCenterCone(x, y) {
    const cx = this.w * 0.5;
    const cy = this.h * 0.46;
    const rx = this.w * 0.30;
    const ry = this.h * 0.32;
    const dx = (x - cx) / rx;
    const dy = (y - cy) / ry;
    return dx * dx + dy * dy < 1.0;
  }

  _pickDropletPos(zone = 'outer', side = 0) {
    const w = this.w;
    const h = this.h;
    let x = Math.random() * w;
    let y = Math.random() * h;

    if (zone === 'left' || side < 0) {
      x = w * (0.02 + Math.pow(Math.random(), 1.35) * 0.38);
      y = h * (0.08 + Math.random() * 0.86);
      return { x, y };
    }
    if (zone === 'right' || side > 0) {
      x = w * (0.98 - Math.pow(Math.random(), 1.35) * 0.38);
      y = h * (0.08 + Math.random() * 0.86);
      return { x, y };
    }
    if (zone === 'bottom') {
      x = w * (0.04 + Math.random() * 0.92);
      y = h * (0.58 + Math.random() * 0.38);
      return { x, y };
    }
    if (zone === 'top') {
      x = w * (0.04 + Math.random() * 0.92);
      y = h * (0.04 + Math.random() * 0.34);
      return { x, y };
    }
    if (zone === 'all') {
      return { x: w * (0.03 + Math.random() * 0.94), y: h * (0.05 + Math.random() * 0.88) };
    }

    // Default 'outer': keep central 30% gameplay vision cone lightly cleared
    for (let attempt = 0; attempt < 5; attempt++) {
      // Polar outer-ring bias like spray hitting a convex GoPro dome
      const ang = Math.random() * Math.PI * 2;
      const rad = 0.42 + Math.pow(Math.random(), 0.72) * 0.58;
      x = w * 0.5 + Math.cos(ang) * w * 0.48 * rad;
      y = h * 0.47 + Math.sin(ang) * h * 0.48 * rad;
      x = clamp(x, 6, w - 6);
      y = clamp(y, 8, h - 8);
      if (!this._isInCenterCone(x, y) || Math.random() < 0.16) break;
    }
    return { x, y };
  }

  _evictOneDroplet() {
    if (this.droplets.length < MAX_DROPLETS) return;
    // Prefer evicting the smallest / oldest fading drop so hero globules stay intact
    let worstIdx = 0;
    let worstScore = Infinity;
    for (let i = 0; i < this.droplets.length; i++) {
      const d = this.droplets[i];
      const score = d.life * 2.2 + d.r * 0.45;
      if (score < worstScore) {
        worstScore = score;
        worstIdx = i;
      }
    }
    this.droplets.splice(worstIdx, 1);
  }

  _createDroplet(x, y, r, opts = {}) {
    const inCenter = this._isInCenterCone(x, y);
    const clampedR = inCenter ? Math.min(r, 4.2) : r;
    const isHeavy = clampedR > 6.8;
    const lifeScale = opts.lifeScale ?? 1.0;

    // Small droplets cling longer via capillary pinning; heavy globules break free quickly
    const baseLife = (isHeavy ? 3.2 + Math.random() * 2.8 : 4.2 + Math.random() * 4.5) * lifeScale;
    const life = inCenter ? baseLife * 0.52 : baseLife;

    const stickBase = clampedR < 3.6
      ? 1.4 + Math.random() * 2.6
      : clampedR < 7.0
        ? 0.45 + Math.random() * 1.4
        : 0.10 + Math.random() * 0.48;

    return {
      id: this._nextDropId++,
      x,
      y,
      vx: opts.vx ?? (Math.random() - 0.5) * 18,
      vy: opts.vy ?? (Math.random() * 12),
      r: clampedR,
      slipping: false,
      stickTimer: inCenter ? stickBase * 0.45 : stickBase,
      slipPhase: Math.random() * Math.PI * 2,
      slipNoise: 0.65 + Math.random() * 0.7,
      wobblePhase: Math.random() * Math.PI * 2,
      wobbleAmp: opts.impact ? 0.24 : 0.10,
      lobeSeed: Math.random() * Math.PI * 2,
      sag: 0.08 + Math.random() * 0.16,
      age: 0,
      life,
      maxLife: life,
      trailId: -1,
      lastTrailX: x,
      lastTrailY: y,
      impactRing: opts.impact !== false ? 1.0 : 0.0,
      satelliteCool: 0.18 + Math.random() * 0.28
    };
  }

  addDroplets(count = 10, opts = {}) {
    const zone = opts.zone || (opts.side ? (opts.side > 0 ? 'right' : 'left') : 'outer');
    const mistOnly = Boolean(opts.mist);
    const vpScale = clamp(Math.min(this.w, this.h) / 760, 0.52, 1.0);
    const minR = (opts.minRadius ?? 1.4) * vpScale;
    const maxR = (opts.maxRadius ?? (mistOnly ? 3.4 : 8.6)) * vpScale;

    for (let i = 0; i < count; i++) {
      this._evictOneDroplet();
      const pos = this._pickDropletPos(zone, opts.side || 0);
      const roll = Math.random();
      let r;
      if (mistOnly) {
        r = minR + Math.random() * (maxR - minR);
      } else if (opts.minRadius !== undefined || opts.maxRadius !== undefined) {
        r = minR + Math.pow(roll, 1.6) * (maxR - minR);
      } else if (roll < 0.54) {
        r = (1.4 + Math.random() * 1.6) * vpScale; // delicate sunlit spray mist bead
      } else if (roll < 0.88) {
        r = (3.0 + Math.random() * 2.8) * vpScale; // translucent medium lens drop
      } else {
        r = (5.8 + Math.random() * 3.6) * vpScale; // soft out-of-focus outer edge drop
      }

      const drop = this._createDroplet(pos.x, pos.y, r, opts);
      this.droplets.push(drop);
    }
  }

  addCarveSpray(side, intensity = 1) {
    const s = side >= 0 ? 1 : -1;
    const ci = clamp(intensity, 0.2, 1.8);
    const baseX = this.w * (s > 0 ? 0.86 : 0.14);
    const baseY = this.h * 0.88;

    // Wispy multi-lobe edge spray splash sweeping across the outer dome rim
    const puffCount = Math.round(3 + Math.min(2, ci * 2));
    for (let i = 0; i < puffCount; i++) {
      if (this.sprays.length >= MAX_SPRAYS) this.sprays.shift();
      this.sprays.push({
        x: baseX + (Math.random() - 0.5) * 68,
        y: baseY + (Math.random() - 0.5) * 38,
        vx: s * ((Math.random() - 0.65) * 95) * ci,
        vy: -(110 + Math.random() * 170) * ci,
        r: 14 + Math.random() * 24,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 2.4,
        seed: Math.random() * 10,
        life: 0.28 + Math.random() * 0.24,
        maxLife: 0.52
      });
    }

    // Real glistening lens droplets splattering onto the carved side edge
    if (Math.random() < 0.72) {
      this.addDroplets(Math.random() < 0.45 ? 2 : 1, {
        zone: s > 0 ? 'right' : 'left',
        minRadius: 2.0,
        maxRadius: 10.5 * Math.min(1.25, 0.75 + ci * 0.35),
        lifeScale: 0.9,
        impact: true
      });
    }
  }

  // Dramatic full GoPro dunk / splashdown lens drench
  addSplashDrench(intensity = 1) {
    const ci = clamp(intensity, 0.35, 1.8);
    const heroCount = Math.round(14 + ci * 14);
    const mistCount = Math.round(18 + ci * 18);

    // Heavy clinging globules & medium beads around outer dome
    this.addDroplets(heroCount, {
      zone: 'outer',
      minRadius: 4.5,
      maxRadius: 14.0,
      lifeScale: 1.15,
      impact: true
    });
    // Fine sparkling ocean mist shower across dome
    this.addDroplets(mistCount, {
      zone: 'outer',
      mist: true,
      minRadius: 1.8,
      maxRadius: 4.2,
      lifeScale: 0.85,
      impact: false
    });

    // Brief glossy liquid film wash draining off the lens
    this.drenchFilm = Math.min(1, Math.max(this.drenchFilm, 0.52 * ci));
    this.triggerFlash(`${this.palette.caustic[0]}, ${this.palette.caustic[1]}, ${this.palette.caustic[2]}`, 0.20 * Math.min(1.3, ci));

    // Edge spray splashes around bottom corners
    for (let s = -1; s <= 1; s += 2) {
      for (let i = 0; i < 4; i++) {
        if (this.sprays.length >= MAX_SPRAYS) this.sprays.shift();
        this.sprays.push({
          x: this.w * (s > 0 ? 0.78 + Math.random() * 0.18 : 0.04 + Math.random() * 0.18),
          y: this.h * (0.76 + Math.random() * 0.20),
          vx: s * (30 + Math.random() * 90) * ci,
          vy: -(90 + Math.random() * 190) * ci,
          r: 20 + Math.random() * 34,
          rot: Math.random() * Math.PI * 2,
          vRot: (Math.random() - 0.5) * 2.0,
          seed: Math.random() * 10,
          life: 0.36 + Math.random() * 0.28,
          maxLife: 0.64
        });
      }
    }
  }

  addCallout(text, color = '#ffe08a') {
    const slotOffset = Math.min(3, this.callouts.length) * 26;
    this.callouts.push({
      text,
      color,
      y: this.h * 0.31 + slotOffset,
      life: 1.15,
      maxLife: 1.15
    });
  }

  triggerFlash(rgb = '255, 82, 70', alpha = 0.55) {
    this.flashColor = rgb;
    this.flashAlpha = alpha;
  }

  _getOrCreateRivulet(drop) {
    if (drop.trailId !== -1) {
      for (let i = 0; i < this.rivulets.length; i++) {
        if (this.rivulets[i].id === drop.trailId) return this.rivulets[i];
      }
    }
    if (this.rivulets.length >= MAX_RIVULETS) {
      // Evict oldest fading rivulet
      let oldest = 0;
      for (let i = 1; i < this.rivulets.length; i++) {
        if (this.rivulets[i].life < this.rivulets[oldest].life) oldest = i;
      }
      this.rivulets.splice(oldest, 1);
    }
    const maxLife = 1.6 + Math.random() * 1.4;
    const trail = {
      id: drop.id,
      points: [{ x: drop.x, y: drop.y, w: Math.max(1.4, drop.r * 0.42) }],
      life: maxLife,
      maxLife
    };
    this.rivulets.push(trail);
    drop.trailId = drop.id;
    drop.lastTrailX = drop.x;
    drop.lastTrailY = drop.y;
    return trail;
  }

  _seedBubbles(count = 20) {
    for (let i = 0; i < count; i++) {
      if (this.bubbles.length >= MAX_BUBBLES) break;
      this.bubbles.push({
        x: Math.random() * this.w,
        y: this.h * (0.15 + Math.random() * 0.95),
        r: 2.5 + Math.pow(Math.random(), 1.6) * 18.0,
        vy: 95 + Math.random() * 210,
        wobblePhase: Math.random() * Math.PI * 2,
        wobbleFreq: 2.6 + Math.random() * 3.8,
        wobbleAmp: 10 + Math.random() * 24,
        life: 0.9 + Math.random() * 1.4
      });
    }
  }

  update(dt) {
    const step = clamp(dt, 0, 0.05);
    this.time += step;

    // Smooth underwater submersion transition
    const uwRate = this.underwaterTarget > this.underwater ? 9.0 : 3.2;
    this.underwater += (this.underwaterTarget - this.underwater) * Math.min(1, step * uwRate);

    if (this.drenchFilm > 0) {
      this.drenchFilm = Math.max(0, this.drenchFilm - step * 1.35);
    }

    const cx = this.w * 0.5;
    const cy = this.h * 0.46;
    const speedRatio = clamp(this.speed / 36, 0.25, 1.6);
    // Gravity down the vertical dome + lateral G-force inertia from hard carving & board roll
    const gravY = (this.grounded ? 340 : 145) + this.stormMix * 55;
    const carveNorm = Math.abs(this.carve) > 1.8 ? clamp(this.carve / 22, -1.3, 1.3) : clamp(this.carve, -1.3, 1.3);
    const latAccelX = -carveNorm * 280 + clamp(this.roll, -0.5, 0.5) * 220;

    // 1. Update droplets with stick-slip surface-tension physics & rivulet recording
    const pendingSatellites = [];
    for (let i = this.droplets.length - 1; i >= 0; i--) {
      const d = this.droplets[i];
      d.age += step;
      d.life -= step;
      d.wobblePhase += step * (9.5 + speedRatio * 7.5);
      d.wobbleAmp *= Math.exp(-3.4 * step);
      if (d.impactRing > 0) d.impactRing = Math.max(0, d.impactRing - step * 4.8);

      // Gentle radial windblast pushing drops outward from center 30% vision cone
      const rx = d.x - cx;
      const ry = d.y - cy;
      const rDist = Math.hypot(rx, ry) || 1;
      const nx = rx / rDist;
      const ny = ry / rDist;
      const inCenter = this._isInCenterCone(d.x, d.y);
      const windPush = (inCenter ? 220 : 58) * speedRatio * (0.45 + d.r / 12);

      // Capillary pinning ratio: larger mass breaks free much sooner
      if (!d.slipping) {
        d.stickTimer -= step * (0.72 + (d.r / 11.0) * 1.3 + (inCenter ? 0.95 : 0) + Math.abs(this.roll) * 2.2);
        // Subtle vibrating shiver while clinging at high board speed
        d.x += Math.sin(this.time * 42 + d.lobeSeed) * 0.28 * speedRatio * (d.r / 10);
        if (d.stickTimer <= 0 || d.r > 10.6) {
          d.slipping = true;
          d.wobbleAmp = Math.max(d.wobbleAmp, 0.22);
        }
      }

      if (d.slipping) {
        // Hydrophobic stick-slip jerky acceleration surges
        d.slipPhase += step * (5.5 + d.r * 0.45) * d.slipNoise;
        const surge = 0.52 + 0.48 * Math.sin(d.slipPhase);
        const massFactor = clamp((d.r - 1.5) / 10.0, 0.14, 1.55);

        const ax = latAccelX * massFactor + nx * windPush * 0.72;
        const ay = gravY * massFactor * (0.55 + surge * 0.75) + ny * windPush * 0.30;

        d.vx = d.vx * Math.exp(-3.8 * step) + ax * step;
        d.vy = d.vy * Math.exp(-3.2 * step) + ay * step;
        const maxVy = 120 + d.r * 30 + (inCenter ? 80 : 0);
        d.vy = clamp(d.vy, -40, maxVy);
        d.vx = clamp(d.vx, -240, 240);

        d.x += d.vx * step;
        d.y += d.vy * step;

        // Leave glistening wet glass rivulet streak behind slipping medium/heavy droplets
        const speedMag = Math.hypot(d.vx, d.vy);
        if (d.r >= 4.0 && speedMag > 26) {
          const moved = Math.hypot(d.x - d.lastTrailX, d.y - d.lastTrailY);
          if (moved >= 5.5) {
            const trail = this._getOrCreateRivulet(d);
            trail.points.push({ x: d.x, y: d.y, w: Math.max(1.3, d.r * 0.38) });
            if (trail.points.length > MAX_RIVULET_POINTS) trail.points.shift();
            trail.life = trail.maxLife;
            d.lastTrailX = d.x;
            d.lastTrailY = d.y;

            // Occasional stranded tiny satellite micro-bead behind a rushing heavy drop
            d.satelliteCool -= step;
            if (d.r >= 7.2 && speedMag > 85 && d.satelliteCool <= 0 && Math.random() < 0.32 && this.droplets.length + pendingSatellites.length < MAX_DROPLETS) {
              d.satelliteCool = 0.25 + Math.random() * 0.35;
              const satR = 1.6 + Math.random() * 1.1;
              d.r = Math.max(5.5, d.r - 0.16);
              pendingSatellites.push(this._createDroplet(
                d.x + (Math.random() - 0.5) * d.r * 0.5,
                d.y - d.r * 0.7,
                satR,
                { vx: 0, vy: 0, impact: false, lifeScale: 0.7 }
              ));
            }
          }
        }
      }

      if (d.life <= 0 || d.y > this.h + 26 || d.x < -28 || d.x > this.w + 28 || d.y < -28) {
        this.droplets.splice(i, 1);
      }
    }

    for (let i = 0; i < pendingSatellites.length; i++) {
      if (this.droplets.length < MAX_DROPLETS) this.droplets.push(pendingSatellites[i]);
    }

    // 2. Coalescence: larger/moving drops sweep up smaller drops & cascade faster
    for (let i = 0; i < this.droplets.length; i++) {
      const a = this.droplets[i];
      if (a.life <= 0) continue;
      for (let j = i + 1; j < this.droplets.length; j++) {
        const b = this.droplets[j];
        if (b.life <= 0) continue;
        if (!a.slipping && !b.slipping && a.age > 0.2 && b.age > 0.2) continue;

        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const sumR = (a.r + b.r) * 0.86;
        if (dx * dx + dy * dy < sumR * sumR) {
          const big = a.r >= b.r ? a : b;
          const small = a.r >= b.r ? b : a;
          const aBig = big.r * big.r;
          const aSmall = small.r * small.r;
          const totalA = aBig + aSmall;

          big.x = (big.x * aBig + small.x * aSmall) / totalA;
          big.y = (big.y * aBig + small.y * aSmall) / totalA;
          big.vx = (big.vx * aBig + small.vx * aSmall) / totalA;
          big.vy = (big.vy * aBig + small.vy * aSmall) / totalA;
          big.r = Math.min(10.5 * clamp(Math.min(this.w, this.h) / 760, 0.52, 1.0), Math.sqrt(totalA) * 0.99);
          big.wobbleAmp = Math.min(0.45, big.wobbleAmp + 0.28);
          big.slipping = true;
          big.stickTimer = 0;
          big.life = Math.min(big.maxLife + 1.4, big.life + 1.1);
          big.maxLife = Math.max(big.maxLife, big.life);
          small.life = 0;
        }
      }
    }
    for (let i = this.droplets.length - 1; i >= 0; i--) {
      if (this.droplets[i].life <= 0) this.droplets.splice(i, 1);
    }

    // 3. Fade wet glass rivulet trails
    for (let i = this.rivulets.length - 1; i >= 0; i--) {
      const r = this.rivulets[i];
      r.life -= step;
      if (r.life <= 0 || r.points.length < 2) this.rivulets.splice(i, 1);
    }

    // 4. Update edge spray splashes
    for (let i = this.sprays.length - 1; i >= 0; i--) {
      const s = this.sprays[i];
      s.vy += 340 * step;
      s.vx *= Math.exp(-1.5 * step);
      s.x += s.vx * step;
      s.y += s.vy * step;
      s.r += 34 * step;
      s.rot += s.vRot * step;
      s.life -= step;
      if (s.life <= 0) this.sprays.splice(i, 1);
    }

    // 5. Update underwater wipeout air bubbles
    if (this.underwater > 0.02) {
      while (this.bubbles.length < Math.round(14 + this.underwater * 22)) {
        this.bubbles.push({
          x: Math.random() * this.w,
          y: this.h + 10 + Math.random() * 60,
          r: 2.5 + Math.pow(Math.random(), 1.6) * 16.0,
          vy: 120 + Math.random() * 230,
          wobblePhase: Math.random() * Math.PI * 2,
          wobbleFreq: 3.0 + Math.random() * 4.0,
          wobbleAmp: 12 + Math.random() * 26,
          life: 2.5
        });
      }
    }
    for (let i = this.bubbles.length - 1; i >= 0; i--) {
      const b = this.bubbles[i];
      b.wobblePhase += step * b.wobbleFreq;
      b.y -= b.vy * step;
      b.x += Math.sin(b.wobblePhase) * b.wobbleAmp * step;
      b.life -= step * 0.35;
      if (b.y < -b.r - 12 || (this.underwater <= 0.02 && b.life <= 0)) {
        this.bubbles.splice(i, 1);
      }
    }

    // 6. Callouts & flash
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const c = this.callouts[i];
      c.y -= 28 * step;
      c.life -= step;
      if (c.life <= 0) this.callouts.splice(i, 1);
    }

    if (this.flashAlpha > 0) {
      this.flashAlpha = Math.max(0, this.flashAlpha - step * 1.4);
    }
  }

  _traceDropletContour(ctx, d, scale = 1.0) {
    const r = d.r * scale;
    const speedMag = d.slipping ? Math.hypot(d.vx, d.vy) : 0;
    const stretch = clamp(speedMag / 170, 0, 0.58);
    const motionAng = speedMag > 10 ? Math.atan2(d.vy, d.vx) : Math.PI * 0.5;
    const cosM = Math.cos(motionAng - Math.PI * 0.5);
    const sinM = Math.sin(motionAng - Math.PI * 0.5);

    // Impact squash/spread oscillation right after drop hits glass
    const impactScale = d.impactRing > 0
      ? 1.0 + Math.sin((1.0 - d.impactRing) * Math.PI * 1.4) * 0.16 * d.impactRing
      : 1.0;

    const px = this._ptsX;
    const py = this._ptsY;
    for (let i = 0; i < CONTOUR_SIDES; i++) {
      const theta = (i / CONTOUR_SIDES) * Math.PI * 2;
      const sx = Math.cos(theta);
      const sy = Math.sin(theta);

      // Organic non-circular meniscus wobble + subtle gravity sag along bottom (+sy)
      const harm = 1.0
        + 0.08 * Math.sin(theta * 2 + d.lobeSeed)
        + 0.055 * Math.sin(theta * 3 - d.lobeSeed * 1.7)
        + d.wobbleAmp * Math.sin(theta * 2 + d.wobblePhase) * 0.42;
      const bottomSag = sy > 0 ? 1.0 + d.sag * sy : 1.0 - d.sag * 0.35 * (-sy);
      // Teardrop taper behind leading edge (+sy in aligned local frame) when sliding fast
      const tailTaper = sy < 0 ? 1.0 - stretch * 0.38 * (-sy) : 1.0 + stretch * 0.12 * sy;

      const lx = sx * r * harm * impactScale * (sy > 0 ? 1.0 + d.sag * 0.25 : tailTaper);
      const ly = sy * r * harm * impactScale * bottomSag * (1.0 + stretch * (sy < 0 ? 0.65 : 0.16));

      px[i] = d.x + lx * cosM - ly * sinM;
      py[i] = d.y + lx * sinM + ly * cosM;
    }

    // Smooth closed quadratic Bezier loop through midpoints
    const last = CONTOUR_SIDES - 1;
    ctx.beginPath();
    ctx.moveTo((px[last] + px[0]) * 0.5, (py[last] + py[0]) * 0.5);
    for (let i = 0; i < CONTOUR_SIDES; i++) {
      const next = (i + 1) % CONTOUR_SIDES;
      ctx.quadraticCurveTo(px[i], py[i], (px[i] + px[next]) * 0.5, (py[i] + py[next]) * 0.5);
    }
    ctx.closePath();
  }

  _drawRivulets(ctx) {
    const p = this.palette;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let i = 0; i < this.rivulets.length; i++) {
      const t = this.rivulets[i];
      const pts = t.points;
      if (pts.length < 2) continue;

      const lifeFrac = clamp(t.life / t.maxLife, 0, 1);
      const alphaBase = Math.pow(lifeFrac, 1.35);

      // Barely-there glistening hairline streak only on heavy outer-margin sliding drops
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let j = 1; j < pts.length; j++) {
        const prev = pts[j - 1];
        const curr = pts[j];
        ctx.quadraticCurveTo(prev.x, prev.y, (prev.x + curr.x) * 0.5, (prev.y + curr.y) * 0.5);
      }
      const tail = pts[pts.length - 1];
      ctx.lineTo(tail.x, tail.y);
      ctx.strokeStyle = rgbStr(p.rivuletGlint, 0.08 * alphaBase);
      ctx.lineWidth = 0.85;
      ctx.stroke();
    }
  }

  _drawDroplets(ctx) {
    const p = this.palette;

    for (let i = 0; i < this.droplets.length; i++) {
      const d = this.droplets[i];
      const fadeOut = clamp(d.life / 0.75, 0, 1);
      const fadeIn = clamp(d.age / 0.05, 0, 1);
      const alpha = fadeOut * fadeIn;
      if (alpha <= 0.02) continue;

      const r = d.r;

      // Photographic subtle directional lens moisture beads (ZERO 360° white soap-bubble rings!)
      if (r < 3.6) {
        const g = ctx.createRadialGradient(d.x, d.y + r * 0.30, 0.15, d.x, d.y, r * 1.15);
        g.addColorStop(0, rgbStr(p.caustic, 0.24 * alpha));
        g.addColorStop(0.65, rgbStr(p.coreTint, 0.06 * alpha));
        g.addColorStop(1, 'rgba(255, 255, 255, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(d.x, d.y, r * 1.15, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = rgbStr(p.glint, 0.48 * alpha);
        ctx.beginPath();
        ctx.arc(d.x - r * 0.26, d.y - r * 0.26, Math.max(0.45, r * 0.19), 0, Math.PI * 2);
        ctx.fill();
        continue;
      }

      // Asymmetric directional lighting: faint upper shadow arc + soft blurred sun-side lower caustic + pinpoint glint
      ctx.save();
      this._traceDropletContour(ctx, d, 1.0);
      const lensGrad = ctx.createRadialGradient(d.x + r * 0.08, d.y + r * 0.36, r * 0.08, d.x, d.y, r * 1.06);
      lensGrad.addColorStop(0.0, rgbStr(p.caustic, 0.22 * alpha));
      lensGrad.addColorStop(0.48, rgbStr(p.coreTint, 0.04 * alpha));
      lensGrad.addColorStop(0.86, 'rgba(255, 255, 255, 0)');
      lensGrad.addColorStop(1.0, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = lensGrad;
      ctx.fill();

      // Clip interior for asymmetric arcs (NO 360° circular ring!)
      ctx.clip();

      // Subtle upper shadow rim
      ctx.strokeStyle = `rgba(10, 22, 32, ${0.11 * alpha})`;
      ctx.lineWidth = Math.max(0.9, r * 0.14);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(d.x, d.y, r * 0.86, Math.PI * 1.10, Math.PI * 1.88);
      ctx.stroke();

      // Soft sun-side lower caustic highlight arc
      ctx.strokeStyle = rgbStr(p.glint, 0.34 * alpha);
      ctx.lineWidth = Math.max(1.0, r * 0.22);
      ctx.beginPath();
      ctx.arc(d.x, d.y + r * 0.04, r * 0.72, Math.PI * 0.22, Math.PI * 0.78);
      ctx.stroke();
      ctx.restore();

      // Soft oval top-left sunlight catchlight
      ctx.save();
      ctx.translate(d.x - r * 0.28, d.y - r * 0.28);
      ctx.rotate(-0.52);
      ctx.fillStyle = rgbStr(p.glint, 0.56 * alpha);
      ctx.beginPath();
      ctx.ellipse(0, 0, Math.max(0.7, r * 0.18), Math.max(0.45, r * 0.10), 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  _drawSprays(ctx) {
    const p = this.palette;
    for (let i = 0; i < this.sprays.length; i++) {
      const s = this.sprays[i];
      const frac = clamp(s.life / s.maxLife, 0, 1);
      const a = Math.pow(frac, 1.1) * 0.40;

      // Multi-lobe organic spray splash instead of a single plain circle
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.rotate(s.rot);
      for (let lobe = 0; lobe < 3; lobe++) {
        const ang = (lobe / 3) * Math.PI * 2 + s.seed;
        const ox = Math.cos(ang) * s.r * 0.36;
        const oy = Math.sin(ang) * s.r * 0.26;
        const lr = s.r * (lobe === 0 ? 0.85 : 0.58);
        const g = ctx.createRadialGradient(ox, oy - lr * 0.18, 1, ox, oy, lr);
        g.addColorStop(0, rgbStr(p.sprayLit, a * (lobe === 0 ? 0.85 : 0.62)));
        g.addColorStop(0.55, rgbStr(p.sprayShade, a * 0.32));
        g.addColorStop(1, rgbStr(p.sprayShade, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(ox, oy, lr, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  _drawUnderwater(ctx) {
    const uw = this.underwater;
    if (uw <= 0.01 && this.bubbles.length === 0) return;

    const p = this.palette;
    if (uw > 0.01) {
      // Translucent turquoise-emerald underwater refraction vignette
      const vig = ctx.createRadialGradient(
        this.w * 0.5,
        this.h * 0.38,
        Math.min(this.w, this.h) * 0.10,
        this.w * 0.5,
        this.h * 0.5,
        Math.max(this.w, this.h) * 0.72
      );
      vig.addColorStop(0, rgbStr(p.uwMid, 0.24 * uw));
      vig.addColorStop(0.58, rgbStr(p.uwDeep, 0.48 * uw));
      vig.addColorStop(1, rgbStr(p.uwDeep, 0.72 * uw));
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, this.w, this.h);

      // Undulating refracted surface caustic light ribbons near upper lens dome
      ctx.save();
      ctx.lineWidth = 2.5;
      for (let band = 0; band < 4; band++) {
        const yBase = this.h * (0.07 + band * 0.075);
        ctx.beginPath();
        for (let x = 0; x <= this.w; x += 28) {
          const wave = Math.sin(x * 0.018 + this.time * (2.6 + band * 0.5) + band * 1.9) * (10 + band * 3)
            + Math.cos(x * 0.041 - this.time * 1.9 + band) * 5;
          if (x === 0) ctx.moveTo(x, yBase + wave);
          else ctx.lineTo(x, yBase + wave);
        }
        ctx.strokeStyle = rgbStr(p.uwCaustic, (0.20 - band * 0.036) * uw);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Rising 3D-feel air bubbles rushing upward across the lens
    for (let i = 0; i < this.bubbles.length; i++) {
      const b = this.bubbles[i];
      const ba = clamp(Math.max(uw, 0.25) * Math.min(1, b.life), 0, 1) * 0.85;
      if (ba <= 0.02) continue;

      const rx = b.r * (1.0 + Math.sin(b.wobblePhase * 1.3) * 0.08);
      const ry = b.r * (1.0 - Math.sin(b.wobblePhase * 1.3) * 0.06);

      ctx.save();
      ctx.translate(b.x, b.y);
      const g = ctx.createRadialGradient(-rx * 0.22, -ry * 0.26, rx * 0.08, 0, 0, Math.max(rx, ry));
      g.addColorStop(0, rgbStr(p.glint, 0.16 * ba));
      g.addColorStop(0.70, rgbStr(p.uwCaustic, 0.14 * ba));
      g.addColorStop(1, rgbStr(p.uwCaustic, 0.52 * ba));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.ellipse(0, 0, rx, ry, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.strokeStyle = rgbStr(p.glint, 0.62 * ba);
      ctx.lineWidth = clamp(b.r * 0.10, 0.7, 1.5);
      ctx.stroke();

      // Top curved highlight reflection inside bubble
      ctx.fillStyle = rgbStr(p.glint, 0.88 * ba);
      ctx.beginPath();
      ctx.ellipse(-rx * 0.30, -ry * 0.32, Math.max(0.8, rx * 0.24), Math.max(0.55, ry * 0.14), -0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  render(flow = 0) {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, this.w, this.h);

    // 1. Underwater wipeout submersion wash + rising air bubbles
    this._drawUnderwater(ctx);

    // 2. Brief glistening liquid film sheet draining down outer dome after big splashdown
    if (this.drenchFilm > 0.01) {
      const p = this.palette;
      const g = ctx.createRadialGradient(
        this.w * 0.5,
        this.h * 0.45,
        Math.min(this.w, this.h) * 0.22,
        this.w * 0.5,
        this.h * 0.52,
        Math.max(this.w, this.h) * 0.72
      );
      g.addColorStop(0, rgbStr(p.caustic, 0));
      g.addColorStop(0.65, rgbStr(p.coreTint, this.drenchFilm * 0.18));
      g.addColorStop(1, rgbStr(p.caustic, this.drenchFilm * 0.42));
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, this.w, this.h);
    }

    // 3. Organic rail whitewater splash puffs
    this._drawSprays(ctx);

    // 4. Wet glass rivulet streaks left behind sliding drops
    this._drawRivulets(ctx);

    // 5. Optical convex lens water droplets & micro-beads
    this._drawDroplets(ctx);

    // 6. Subtle corner speed-mist sheen at high flow
    if (flow > 0.55) {
      const sheen = (flow - 0.55) * 0.14;
      const fg = ctx.createRadialGradient(
        this.w * 0.5,
        this.h * 0.48,
        Math.min(this.w, this.h) * 0.34,
        this.w * 0.5,
        this.h * 0.5,
        Math.max(this.w, this.h) * 0.75
      );
      fg.addColorStop(0, 'rgba(220, 250, 255, 0)');
      fg.addColorStop(1, rgbStr(this.palette.caustic, sheen));
      ctx.fillStyle = fg;
      ctx.fillRect(0, 0, this.w, this.h);
    }

    // 7. Callouts
    ctx.font = '800 18px ui-sans-serif, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    for (let i = 0; i < this.callouts.length; i++) {
      const c = this.callouts[i];
      ctx.globalAlpha = Math.min(1, c.life / 0.4);
      ctx.fillStyle = 'rgba(12, 18, 28, 0.72)';
      ctx.fillText(c.text, this.w * 0.5 + 1.5, c.y + 1.5);
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, this.w * 0.5, c.y);
    }
    ctx.globalAlpha = 1;

    // 8. Damage / Surge vignette flash
    if (this.flashAlpha > 0) {
      const vig = ctx.createRadialGradient(
        this.w * 0.5,
        this.h * 0.5,
        Math.min(this.w, this.h) * 0.24,
        this.w * 0.5,
        this.h * 0.5,
        Math.max(this.w, this.h) * 0.74
      );
      vig.addColorStop(0, `rgba(${this.flashColor}, 0)`);
      vig.addColorStop(1, `rgba(${this.flashColor}, ${this.flashAlpha})`);
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, this.w, this.h);
    }

    ctx.restore();
  }
}
