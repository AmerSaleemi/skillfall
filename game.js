/*
 * The page around the game: drawing, touch, sound, and the two cards.
 *
 * Nothing here decides a score. engine.js plays the run; this file tells it
 * where the player wants the cannon, once a step, and draws what it says.
 * Fractions, Math.random and the clock are free to use here for that reason:
 * they only ever reach the picture.
 */
(function () {
  'use strict';

  var E = window.SkillEngine;
  var DEMO = window.SKILL_DEMO || null;
  var U = E.U;
  var FW = E.W / U;
  var FH = E.H / U;
  var FLOOR = E.FLOOR_Y / U;
  var STEP_MS = 1000 / E.STEPS_PER_SECOND;
  var TAU = Math.PI * 2;

  function $(id) { return document.getElementById(id); }
  var field = $('field');
  var canvas = $('game');
  var ctx = canvas.getContext('2d');
  var startCard = $('start');
  var resultCard = $('result');
  // The Official Rules, where the page was built with them inside it.
  var rulesCard = $('rules');
  var rulesBody = $('rules-body');
  var rulesInside = rulesBody.children.length > 0;

  // Every colour comes from the page's tokens, so the picture and the cards agree.
  var css = getComputedStyle(document.documentElement);
  function token(name) { return css.getPropertyValue(name).trim(); }
  var C = {
    bgDeep: token('--bg-deep'), bgBase: token('--bg-base'),
    primary: token('--primary'), primarySoft: token('--primary-soft'),
    primaryBright: token('--primary-bright'), primaryPale: token('--primary-pale'),
    sky: token('--sky'), gold: token('--gold'), goldBright: token('--gold-bright'),
    live: token('--live'), liveSoft: token('--live-soft'), liveVivid: token('--live-vivid'),
    textHigh: token('--text-high'), textBody: token('--text-body'),
    textDim: token('--text-dim'), textFaint: token('--text-faint'),
  };
  var DISPLAY = '"Chakra Petch", "Avenir Next Condensed", "Trebuchet MS", sans-serif';
  var BODY = '"Barlow", "Segoe UI", system-ui, sans-serif';

  function alpha(hex, a) {
    var n = parseInt(hex.slice(1), 16);
    return 'rgba(' + (n >> 16) + ',' + ((n >> 8) & 255) + ',' + (n & 255) + ',' + a + ')';
  }

  var KIND = {};
  KIND[E.TRIPLE] = { name: 'TRIPLE SHOT', short: 'TRIPLE', color: C.sky, steps: E.TRIPLE_STEPS, left: 'tripleLeft' };
  KIND[E.LASER] = { name: 'LASER', short: 'LASER', color: C.liveSoft, steps: E.LASER_STEPS, left: 'laserLeft' };
  KIND[E.FREEZE] = { name: 'FREEZE', short: 'FREEZE', color: C.primaryPale, steps: E.FREEZE_STEPS, left: 'freezeLeft' };

  var reduced = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var coarse = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;

  // ---------------------------------------------------------------------
  // What one device remembers (a best score, the course, the sound switch)

  // A browser that will keep nothing still remembers for as long as the page is open.
  var unkept = {};
  function load(key) {
    var kept = null;
    try { kept = window.localStorage.getItem('skillfall.' + key); } catch (e) { kept = null; }
    return kept === null && Object.prototype.hasOwnProperty.call(unkept, key) ? unkept[key] : kept;
  }
  function save(key, value) {
    unkept[key] = String(value);
    try { window.localStorage.setItem('skillfall.' + key, String(value)); } catch (e) { /* not kept, and that is fine */ }
  }
  function forget(key) {
    delete unkept[key];
    try { window.localStorage.removeItem('skillfall.' + key); } catch (e) { /* nothing to forget */ }
  }

  // Inside the phone app the page is shown by the app, and the app listens.
  // On a website there is nobody to tell and this does nothing.
  function tellApp(message) {
    if (!window.ReactNativeWebView) return false;
    try { window.ReactNativeWebView.postMessage(JSON.stringify(message)); return true; } catch (e) { return false; }
  }

  var best = 0;
  var courseNo = 1;
  var muted = false;

  // ---------------------------------------------------------------------
  // Sound: a few made-up tones, started only from a press of Play

  var audio = null;
  var master = null;
  var noise = null;
  var lastHitSound = 0;

  function startAudio() {
    if (audio || muted) {
      if (audio && audio.state === 'suspended') audio.resume().catch(function () {});
      return;
    }
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      audio = new AC();
      master = audio.createGain();
      master.gain.value = 0.55;
      master.connect(audio.destination);
      var len = Math.floor(audio.sampleRate * 0.25);
      noise = audio.createBuffer(1, len, audio.sampleRate);
      var data = noise.getChannelData(0);
      for (var i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
      if (audio.state === 'suspended') audio.resume().catch(function () {});
    } catch (e) {
      audio = null;
    }
  }

  function tone(from, to, seconds, shape, volume, delay) {
    if (!audio || muted) return;
    try {
      var t = audio.currentTime + (delay || 0);
      var osc = audio.createOscillator();
      var gain = audio.createGain();
      osc.type = shape;
      osc.frequency.setValueAtTime(from, t);
      if (to && to !== from) osc.frequency.exponentialRampToValueAtTime(to, t + seconds);
      gain.gain.setValueAtTime(volume, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
      osc.connect(gain);
      gain.connect(master);
      osc.start(t);
      osc.stop(t + seconds + 0.03);
    } catch (e) { /* a sound that cannot play is not worth stopping a run for */ }
  }

  function crackle(seconds, volume, cutoff) {
    if (!audio || muted || !noise) return;
    try {
      var t = audio.currentTime;
      var src = audio.createBufferSource();
      var filter = audio.createBiquadFilter();
      var gain = audio.createGain();
      src.buffer = noise;
      filter.type = 'lowpass';
      filter.frequency.value = cutoff;
      gain.gain.setValueAtTime(volume, t);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + seconds);
      src.connect(filter);
      filter.connect(gain);
      gain.connect(master);
      src.start(t);
      src.stop(t + seconds + 0.03);
    } catch (e) { /* as above */ }
  }

  var sound = {
    hit: function () {
      var now = performance.now();
      if (now - lastHitSound < 55) return;
      lastHitSound = now;
      tone(1250, 900, 0.035, 'square', 0.02);
    },
    breakRock: function (size) {
      crackle(0.14 + size * 0.04, 0.16, 2600 - size * 500);
      tone(240 - size * 36, 70, 0.16 + size * 0.03, 'triangle', 0.12);
    },
    pickup: function () {
      tone(660, 660, 0.08, 'triangle', 0.1);
      tone(880, 880, 0.08, 'triangle', 0.1, 0.07);
      tone(1320, 1320, 0.14, 'triangle', 0.1, 0.14);
    },
    wave: function () {
      tone(520, 520, 0.07, 'sine', 0.07);
      tone(780, 780, 0.1, 'sine', 0.07, 0.08);
    },
    dead: function () {
      crackle(0.5, 0.3, 1400);
      tone(320, 38, 0.6, 'sawtooth', 0.14);
    },
    time: function () {
      tone(523, 523, 0.1, 'triangle', 0.1);
      tone(659, 659, 0.1, 'triangle', 0.1, 0.1);
      tone(784, 784, 0.22, 'triangle', 0.1, 0.2);
    },
  };

  /** A tap in the hand: the app's own on a phone, the browser's where it has one. */
  function buzz(pattern, kind) {
    if (muted) return;
    if (tellApp({ type: 'buzz', kind: kind })) return;
    if (!navigator.vibrate) return;
    try { navigator.vibrate(pattern); } catch (e) { /* no buzz */ }
  }

  // ---------------------------------------------------------------------
  // Sparks, rings and words that fade: the picture's own, never the game's

  var fx = freshFx();
  var shapes = {};

  function freshFx() {
    return { particles: [], rings: [], words: [], flash: {}, shake: 0, toast: null, whiteout: 0, muzzle: 0 };
  }

  function burst(x, y, count, color, speed, gravity) {
    if (reduced) count = Math.min(count, 4);
    for (var i = 0; i < count && fx.particles.length < 420; i++) {
      var a = Math.random() * TAU;
      var v = speed * (0.35 + Math.random() * 0.65);
      var life = 18 + Math.random() * 22;
      fx.particles.push({
        x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - speed * 0.25,
        g: gravity, life: life, max: life, color: color, size: 1.4 + Math.random() * 1.8,
      });
    }
  }

  function ring(x, y, r, grow, life, color) {
    fx.rings.push({ x: x, y: y, r: r, grow: grow, life: life, max: life, color: color });
  }

  function word(str, x, y, color, size, life) {
    fx.words.push({ str: str, x: x, y: y, color: color, size: size, life: life, max: life });
  }

  function toast(str, color) {
    fx.toast = { str: str, color: color, age: 0, max: 80 };
  }

  function rockColor(hp) {
    if (hp <= 5) return C.sky;
    if (hp <= 12) return C.primarySoft;
    if (hp <= 24) return C.gold;
    return C.live;
  }

  /** What a step of the game reported, turned into sparks and sound. */
  function show(s, loud) {
    for (var i = 0; i < s.events.length; i++) {
      var e = s.events[i];
      if (e.type === 'hit') {
        fx.flash[e.id] = 3;
        burst(e.x / U, e.y / U, 2, C.textHigh, 1.6, 0.05);
        if (loud) sound.hit();
      } else if (e.type === 'break') {
        var color = rockColor(e.hp0);
        var x = e.x / U;
        var y = e.y / U;
        burst(x, y, 10 + e.size * 7, color, 2.6 + e.size * 0.6, 0.11);
        ring(x, y, E.ROCK_R[e.size] / U * 0.6, 2.2 + e.size * 0.5, 16, color);
        word('+' + E.POINTS_A_BREAK, x, y - E.ROCK_R[e.size] / U - 7, C.goldBright, 12, 30);
        if (e.size >= 1) fx.shake = Math.max(fx.shake, 1.5 + e.size * 1.6);
        if (loud) { sound.breakRock(e.size); buzz(8, 'break'); }
      } else if (e.type === 'shot') {
        fx.muzzle = 2;
      } else if (e.type === 'bounce') {
        burst(e.x / U, FLOOR - 1, 3, alpha(C.sky, 0.8), 1.2, 0.04);
      } else if (e.type === 'pickup') {
        var kind = KIND[e.kind];
        ring(s.cannonX / U, E.CANNON_Y / U, 10, 3, 20, kind.color);
        word(kind.name, s.cannonX / U, FLOOR - 52, kind.color, 15, 60);
        if (loud) { sound.pickup(); buzz(12, 'pickup'); }
      } else if (e.type === 'wave') {
        toast('WAVE ' + e.wave, e.cleared ? C.goldBright : C.sky);
        if (loud) sound.wave();
      } else if (e.type === 'dead') {
        var cx = e.x / U;
        var cy = e.y / U;
        burst(cx, cy, 46, C.primaryBright, 5, 0.12);
        burst(cx, cy, 20, C.textHigh, 3, 0.1);
        ring(cx, cy, 8, 5, 26, C.textHigh);
        fx.shake = 11;
        fx.whiteout = 7;
        if (loud) { sound.dead(); buzz([30, 40, 90], 'dead'); }
      } else if (e.type === 'time') {
        toast('TIME', C.goldBright);
        if (loud) sound.time();
      }
    }
  }

  function tickFx(k) {
    var i;
    var n = 0;
    for (i = 0; i < fx.particles.length; i++) {
      var p = fx.particles[i];
      p.x += p.vx * k;
      p.y += p.vy * k;
      p.vy += p.g * k;
      p.life -= k;
      if (p.life > 0) fx.particles[n++] = p;
    }
    fx.particles.length = n;
    n = 0;
    for (i = 0; i < fx.rings.length; i++) {
      var r = fx.rings[i];
      r.r += r.grow * k;
      r.life -= k;
      if (r.life > 0) fx.rings[n++] = r;
    }
    fx.rings.length = n;
    n = 0;
    for (i = 0; i < fx.words.length; i++) {
      var w = fx.words[i];
      w.y -= 0.7 * k;
      w.life -= k;
      if (w.life > 0) fx.words[n++] = w;
    }
    fx.words.length = n;
    for (var id in fx.flash) {
      fx.flash[id] -= k;
      if (fx.flash[id] <= 0) delete fx.flash[id];
    }
    if (fx.shake > 0) {
      fx.shake *= Math.pow(0.86, k);
      if (fx.shake < 0.3) fx.shake = 0;
    }
    if (fx.whiteout > 0) fx.whiteout -= k;
    if (fx.muzzle > 0) fx.muzzle -= k;
    if (fx.toast) {
      fx.toast.age += k;
      if (fx.toast.age >= fx.toast.max) fx.toast = null;
    }
  }

  // ---------------------------------------------------------------------
  // The field's size on this screen

  var dpr = 1;
  var scale = 1;
  var unitsPerCssPx = U;
  var backdrop = null;

  function fit() {
    var box = field.parentElement;
    var wide = Math.floor(Math.min(box.clientWidth, box.clientHeight * FW / FH, 520));
    if (!(wide > 0)) wide = 320;
    var tall = Math.round(wide * FH / FW);
    field.style.width = wide + 'px';
    field.style.height = tall + 'px';
    dpr = Math.min(3, window.devicePixelRatio || 1);
    canvas.width = Math.round(wide * dpr);
    canvas.height = Math.round(tall * dpr);
    scale = canvas.width / FW;
    unitsPerCssPx = E.W / wide;
    backdrop = null;
  }

  function buildBackdrop() {
    var c = document.createElement('canvas');
    c.width = canvas.width;
    c.height = canvas.height;
    var g = c.getContext('2d');
    g.scale(scale, scale);
    var night = g.createLinearGradient(0, 0, 0, FH);
    night.addColorStop(0, C.bgBase);
    night.addColorStop(1, C.bgDeep);
    g.fillStyle = night;
    g.fillRect(0, 0, FW, FH);
    var glow = g.createRadialGradient(50, 30, 0, 50, 30, 330);
    glow.addColorStop(0, alpha(C.primary, 0.2));
    glow.addColorStop(1, alpha(C.primary, 0));
    g.fillStyle = glow;
    g.fillRect(0, 0, FW, FH);
    glow = g.createRadialGradient(310, 540, 0, 310, 540, 300);
    glow.addColorStop(0, alpha(C.sky, 0.09));
    glow.addColorStop(1, alpha(C.sky, 0));
    g.fillStyle = glow;
    g.fillRect(0, 0, FW, FH);
    // A fixed scatter of faint points, the same on every screen.
    var h = 20261225;
    for (var i = 0; i < 80; i++) {
      h = (Math.imul(h, 1103515245) + 12345) >>> 0;
      var x = (h >>> 8) % FW;
      h = (Math.imul(h, 1103515245) + 12345) >>> 0;
      var y = (h >>> 8) % (FLOOR - 12);
      h = (Math.imul(h, 1103515245) + 12345) >>> 0;
      var bright = ((h >>> 8) % 100) / 100;
      g.fillStyle = alpha(C.primaryPale, 0.08 + bright * 0.3);
      g.fillRect(x, y, bright > 0.85 ? 1.6 : 1, bright > 0.85 ? 1.6 : 1);
    }
    var haze = g.createLinearGradient(0, FLOOR - 150, 0, FLOOR);
    haze.addColorStop(0, alpha(C.primary, 0));
    haze.addColorStop(1, alpha(C.primary, 0.13));
    g.fillStyle = haze;
    g.fillRect(0, FLOOR - 150, FW, 150);
    // The floor, and the strip under it where the capsules' time is shown.
    var under = g.createLinearGradient(0, FLOOR, 0, FH);
    under.addColorStop(0, alpha(C.primary, 0.26));
    under.addColorStop(1, alpha(C.primary, 0.04));
    g.fillStyle = under;
    g.fillRect(0, FLOOR, FW, FH - FLOOR);
    g.fillStyle = alpha(C.sky, 0.22);
    g.fillRect(0, FLOOR - 2.5, FW, 6);
    g.fillStyle = C.sky;
    g.fillRect(0, FLOOR, FW, 1.5);
    return c;
  }

  // ---------------------------------------------------------------------
  // Drawing

  function write(str, x, y, font, color, align, baseline) {
    ctx.font = font;
    ctx.fillStyle = color;
    ctx.textAlign = align || 'left';
    ctx.textBaseline = baseline || 'alphabetic';
    ctx.fillText(str, x, y);
  }

  function pill(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  /** A rock's outline: a rough stone, the same for a rock for as long as it lives. */
  function shapeOf(id) {
    var s = shapes[id];
    if (s) return s;
    var h = Math.imul(id + 7, 2654435761) >>> 0;
    var n = 9 + (h % 4);
    var pts = [];
    for (var i = 0; i < n; i++) {
      h ^= h << 13; h >>>= 0;
      h ^= h >>> 17;
      h ^= h << 5; h >>>= 0;
      pts.push(0.9 + ((h % 1000) / 1000) * 0.13);
    }
    s = { n: n, pts: pts, spin: ((h >>> 9) % 2 ? 1 : -1) * (0.006 + ((h >>> 3) % 10) / 1200), phase: (h % 628) / 100 };
    shapes[id] = s;
    return s;
  }

  function drawShadows(s) {
    for (var i = 0; i < s.rocks.length; i++) {
      var r = s.rocks[i];
      var R = E.ROCK_R[r.size] / U;
      var height = FLOOR - (r.y / U + R);
      var near = 1 - height / 280;
      if (near <= 0) continue;
      if (near > 1) near = 1;
      ctx.fillStyle = alpha(rockColor(r.hp), 0.14 + 0.5 * near * near);
      ctx.beginPath();
      ctx.ellipse(r.x / U, FLOOR + 3.5, R * (0.45 + 0.55 * near), 2.6, 0, 0, TAU);
      ctx.fill();
    }
  }

  function drawRocks(s) {
    var frozen = s.freezeLeft > 0;
    ctx.lineJoin = 'round';
    for (var i = 0; i < s.rocks.length; i++) {
      var r = s.rocks[i];
      var R = E.ROCK_R[r.size] / U;
      var x = r.x / U;
      var y = r.y / U;
      if (y + R < -6) continue;
      var color = frozen ? C.primaryPale : rockColor(r.hp);
      var shape = shapeOf(r.id);
      var turn = shape.phase + shape.spin * s.waveClock;
      var lit = fx.flash[r.id] > 0;
      ctx.beginPath();
      for (var k = 0; k < shape.n; k++) {
        var a = turn + (k * TAU) / shape.n;
        var rr = R * shape.pts[k] * (lit ? 1.05 : 1);
        if (k === 0) ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
        else ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fillStyle = alpha(C.bgDeep, 0.82);
      ctx.fill();
      ctx.fillStyle = lit ? alpha(C.textHigh, 0.42) : alpha(color, 0.2);
      ctx.fill();
      ctx.strokeStyle = alpha(color, 0.24);
      ctx.lineWidth = 7;
      ctx.stroke();
      ctx.strokeStyle = color;
      ctx.lineWidth = 2;
      ctx.stroke();
      var label = String(r.hp);
      var size = Math.round(R * (label.length > 2 ? 0.74 : label.length > 1 ? 0.95 : 1.1));
      write(label, x, y + size * 0.06, '700 ' + size + 'px ' + DISPLAY, C.textHigh, 'center', 'middle');
    }
  }

  function drawMines(s) {
    for (var i = 0; i < s.mines.length; i++) {
      var m = s.mines[i];
      var x = m.x / U;
      var y = m.y / U;
      if (y < -14) {
        // Not on the field yet: mark the lane it will fall down.
        if (s.step % 14 < 9) {
          ctx.fillStyle = C.liveVivid;
          ctx.beginPath();
          ctx.moveTo(x - 8, 6);
          ctx.lineTo(x + 8, 6);
          ctx.lineTo(x, 19);
          ctx.closePath();
          ctx.fill();
        }
        ctx.strokeStyle = alpha(C.live, 0.2);
        ctx.lineWidth = 1;
        ctx.setLineDash([3, 7]);
        ctx.beginPath();
        ctx.moveTo(x, 22);
        ctx.lineTo(x, FLOOR);
        ctx.stroke();
        ctx.setLineDash([]);
        continue;
      }
      var turn = s.waveClock * 0.05;
      ctx.beginPath();
      for (var k = 0; k < 16; k++) {
        var a = turn + (k * TAU) / 16;
        var rr = k % 2 === 0 ? 12.5 : 6.5;
        if (k === 0) ctx.moveTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
        else ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr);
      }
      ctx.closePath();
      ctx.fillStyle = alpha(C.bgDeep, 0.85);
      ctx.fill();
      ctx.fillStyle = alpha(C.live, 0.28);
      ctx.fill();
      ctx.strokeStyle = alpha(C.liveVivid, 0.3);
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.strokeStyle = C.liveVivid;
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.fillStyle = s.step % 20 < 10 ? C.textHigh : C.liveSoft;
      ctx.beginPath();
      ctx.arc(x, y, 2.4, 0, TAU);
      ctx.fill();
    }
  }

  function drawKindMark(kind, x, y, color) {
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    if (kind === E.TRIPLE) {
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x - 4.5, y - 4); ctx.lineTo(x - 4.5, y + 4);
      ctx.moveTo(x, y - 4); ctx.lineTo(x, y + 4);
      ctx.moveTo(x + 4.5, y - 4); ctx.lineTo(x + 4.5, y + 4);
      ctx.stroke();
    } else if (kind === E.LASER) {
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(x, y - 6); ctx.lineTo(x, y + 6);
      ctx.stroke();
    } else {
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.moveTo(x, y - 6); ctx.lineTo(x, y + 6);
      ctx.moveTo(x - 5.2, y - 3); ctx.lineTo(x + 5.2, y + 3);
      ctx.moveTo(x + 5.2, y - 3); ctx.lineTo(x - 5.2, y + 3);
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
  }

  function drawCapsules(s) {
    for (var i = 0; i < s.capsules.length; i++) {
      var c = s.capsules[i];
      var kind = KIND[c.kind];
      if (!kind) continue;
      // In its last second and a half on the floor it blinks.
      if (c.rest > E.CAPSULE_REST - 90 && s.step % 12 < 5) continue;
      var x = c.x / U;
      var y = c.y / U;
      var pulse = 1 + 0.06 * Math.sin(s.step * 0.2);
      ctx.beginPath();
      ctx.arc(x, y, 11 * pulse, 0, TAU);
      ctx.fillStyle = alpha(C.bgDeep, 0.9);
      ctx.fill();
      ctx.strokeStyle = alpha(kind.color, 0.28);
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.strokeStyle = kind.color;
      ctx.lineWidth = 1.8;
      ctx.stroke();
      drawKindMark(c.kind, x, y, kind.color);
    }
  }

  function drawBullets(s) {
    for (var i = 0; i < s.bullets.length; i++) {
      var b = s.bullets[i];
      var x = b.x / U;
      var y = b.y / U;
      ctx.fillStyle = alpha(C.sky, 0.3);
      ctx.fillRect(x - 4, y - 8, 8, 17);
      ctx.fillStyle = C.sky;
      ctx.fillRect(x - 2.2, y - 7, 4.4, 14);
      ctx.fillStyle = C.textHigh;
      ctx.fillRect(x - 1.1, y - 6, 2.2, 11);
    }
  }

  function drawLaser(s) {
    if (s.laserLeft <= 0) return;
    var x = s.cannonX / U;
    var top = s.laserToY >= 0 ? s.laserToY / U : 0;
    var bottom = FLOOR - 38;
    if (top > bottom) top = bottom;
    var flicker = s.step % 2 === 0 ? 1 : 0.78;
    ctx.fillStyle = alpha(C.live, 0.16 * flicker);
    ctx.fillRect(x - 8, top, 16, bottom - top);
    ctx.fillStyle = alpha(C.liveSoft, 0.55 * flicker);
    ctx.fillRect(x - 3.5, top, 7, bottom - top);
    ctx.fillStyle = C.textHigh;
    ctx.fillRect(x - 1.2, top, 2.4, bottom - top);
    if (s.laserToY >= 0) {
      ctx.fillStyle = alpha(C.textHigh, 0.9);
      ctx.beginPath();
      ctx.arc(x, top, 5 + (s.step % 3), 0, TAU);
      ctx.fill();
    }
  }

  function drawCannon(s) {
    var x = s.cannonX / U;
    var laser = s.laserLeft > 0;
    var triple = s.tripleLeft > 0;
    var line = laser ? C.liveSoft : C.primaryBright;
    // The barrel, or three of them.
    ctx.lineCap = 'round';
    var barrels = triple && !laser ? [-0.22, 0, 0.22] : [0];
    for (var i = 0; i < barrels.length; i++) {
      var tip = 23 + (fx.muzzle > 0 ? -1.5 : 0);
      var dx = Math.sin(barrels[i]) * tip;
      var dy = -Math.cos(barrels[i]) * tip;
      ctx.strokeStyle = alpha(line, 0.3);
      ctx.lineWidth = 10;
      ctx.beginPath();
      ctx.moveTo(x, FLOOR - 16);
      ctx.lineTo(x + dx, FLOOR - 16 + dy);
      ctx.stroke();
      ctx.strokeStyle = line;
      ctx.lineWidth = 5;
      ctx.stroke();
    }
    ctx.lineCap = 'butt';
    if (fx.muzzle > 0 && !laser) {
      ctx.fillStyle = alpha(C.textHigh, 0.85);
      ctx.beginPath();
      ctx.arc(x, FLOOR - 40, 3.4, 0, TAU);
      ctx.fill();
    }
    // The body: a low dome on the floor.
    ctx.beginPath();
    ctx.moveTo(x - 15, FLOOR);
    ctx.lineTo(x - 15, FLOOR - 9);
    ctx.quadraticCurveTo(x - 15, FLOOR - 25, x, FLOOR - 25);
    ctx.quadraticCurveTo(x + 15, FLOOR - 25, x + 15, FLOOR - 9);
    ctx.lineTo(x + 15, FLOOR);
    ctx.closePath();
    ctx.fillStyle = C.bgDeep;
    ctx.fill();
    ctx.fillStyle = alpha(laser ? C.live : C.primary, 0.42);
    ctx.fill();
    ctx.strokeStyle = alpha(line, 0.3);
    ctx.lineWidth = 7;
    ctx.stroke();
    ctx.strokeStyle = line;
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.fillStyle = laser ? C.textHigh : C.sky;
    ctx.beginPath();
    ctx.arc(x, FLOOR - 11, 3.6, 0, TAU);
    ctx.fill();
  }

  function drawFx() {
    var i;
    for (i = 0; i < fx.rings.length; i++) {
      var r = fx.rings[i];
      ctx.strokeStyle = r.color;
      ctx.globalAlpha = Math.max(0, r.life / r.max);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.r, 0, TAU);
      ctx.stroke();
    }
    for (i = 0; i < fx.particles.length; i++) {
      var p = fx.particles[i];
      ctx.globalAlpha = Math.max(0, p.life / p.max);
      ctx.fillStyle = p.color;
      ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
    }
    for (i = 0; i < fx.words.length; i++) {
      var w = fx.words[i];
      ctx.globalAlpha = Math.max(0, Math.min(1, w.life / (w.max * 0.5)));
      write(w.str, Math.max(34, Math.min(FW - 34, w.x)), w.y, '700 ' + w.size + 'px ' + DISPLAY, w.color, 'center', 'middle');
    }
    ctx.globalAlpha = 1;
  }

  function clock(seconds) {
    var m = Math.floor(seconds / 60);
    var s = seconds % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function drawHud(s) {
    var left = Math.max(0, E.MAX_STEPS - s.step);
    var seconds = Math.ceil(left / E.STEPS_PER_SECOND);
    var color = seconds <= 5 ? C.live : seconds <= 15 ? C.gold : C.sky;
    ctx.fillStyle = alpha(C.textDim, 0.2);
    ctx.fillRect(0, 0, FW, 3);
    ctx.fillStyle = color;
    ctx.fillRect(0, 0, (FW * left) / E.MAX_STEPS, 3);
    write('SCORE', 14, 25, '600 10px ' + BODY, C.textDim, 'left');
    write(String(s.score), 13, 54, '700 31px ' + DISPLAY, C.textHigh, 'left');
    write('TIME', FW - 14, 25, '600 10px ' + BODY, C.textDim, 'right');
    write(clock(seconds), FW - 13, 52, '700 25px ' + DISPLAY, color, 'right');
    write((watching ? 'PLAYED BACK' : scored ? 'SCORED TRY' : 'COURSE ' + courseNo) + '  ·  WAVE ' + (s.waveIndex + 1), FW / 2, 25, '600 10px ' + BODY, C.textFaint, 'center');
  }

  /** The strip under the floor: what the capsules gave, and how long it lasts. */
  function drawStrip(s, recorded) {
    if (recorded) {
      write('A RECORDED RUN, PLAYED AGAIN FROM ITS MOVES', FW / 2, FLOOR + 29, '600 9.5px ' + BODY, C.textDim, 'center');
      return;
    }
    var kinds = [E.TRIPLE, E.LASER, E.FREEZE];
    for (var i = 0; i < 3; i++) {
      var kind = KIND[kinds[i]];
      var left = s ? s[kind.left] : 0;
      var x = 14 + i * 114;
      var y = FLOOR + 14;
      var on = left > 0;
      pill(x, y, 104, 24, 8);
      ctx.fillStyle = on ? alpha(kind.color, 0.14) : alpha(C.bgDeep, 0.35);
      ctx.fill();
      ctx.strokeStyle = on ? kind.color : alpha(C.textDim, 0.28);
      ctx.lineWidth = 1;
      ctx.stroke();
      drawKindMark(kinds[i], x + 14, y + 12, on ? kind.color : alpha(C.textDim, 0.5));
      write(kind.short, x + 27, y + 12.5, '600 10px ' + BODY, on ? C.textHigh : alpha(C.textDim, 0.6), 'left', 'middle');
      if (on) {
        ctx.fillStyle = kind.color;
        ctx.fillRect(x + 8, y + 20, (88 * left) / kind.steps, 2);
      }
    }
  }

  function draw() {
    if (!backdrop) backdrop = buildBackdrop();
    var s = mode === 'start' ? demo : run;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.drawImage(backdrop, 0, 0);
    var sx = 0;
    var sy = 0;
    if (fx.shake > 0 && !reduced) {
      sx = (Math.random() - 0.5) * fx.shake;
      sy = (Math.random() - 0.5) * fx.shake;
    }
    ctx.setTransform(scale, 0, 0, scale, sx * scale, sy * scale);
    if (s) {
      drawShadows(s);
      drawCapsules(s);
      drawRocks(s);
      drawMines(s);
      drawBullets(s);
      drawLaser(s);
      if (!s.dead) drawCannon(s);
    }
    drawFx();
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
    if (s && s.freezeLeft > 0) {
      ctx.fillStyle = alpha(C.primaryPale, 0.05);
      ctx.fillRect(0, 0, FW, FLOOR);
      ctx.strokeStyle = alpha(C.primaryPale, 0.3);
      ctx.lineWidth = 5;
      ctx.strokeRect(2.5, 2.5, FW - 5, FLOOR - 5);
    }
    if (s && (watching || (mode !== 'start' && mode !== 'result'))) drawHud(s);
    drawStrip(s, mode === 'start');
    if (mode === 'run' && runsStarted <= 2 && s && s.step < 230) {
      ctx.globalAlpha = Math.max(0, Math.min(1, s.step / 20, (230 - s.step) / 40)) * 0.9;
      write(coarse ? 'DRAG ANYWHERE TO MOVE' : 'MOVE THE MOUSE, OR USE THE ARROW KEYS', FW / 2, FLOOR - 64, '600 11px ' + BODY, C.textBody, 'center', 'middle');
      ctx.globalAlpha = 1;
    }
    if (fx.toast && (watching || mode !== 'start')) {
      var t = fx.toast;
      ctx.globalAlpha = Math.max(0, Math.min(1, t.age / 8, (t.max - t.age) / 24));
      write(t.str, FW / 2, 132, '700 26px ' + DISPLAY, t.color, 'center', 'middle');
      ctx.globalAlpha = 1;
    }
    if (fx.whiteout > 0 && !reduced) {
      ctx.fillStyle = alpha(C.textHigh, 0.28 * (fx.whiteout / 7));
      ctx.fillRect(0, 0, FW, FH);
    }
  }

  // ---------------------------------------------------------------------
  // The first screen plays a recorded run behind its card

  var demo = null;
  var demoMoves = null;
  var demoRest = 0;

  function startDemo() {
    if (!DEMO || DEMO.version !== E.VERSION) { demo = null; return; }
    try {
      if (!demoMoves) demoMoves = E.decodeMoves(DEMO.moves);
      demo = E.newRun(E.makeCourse(E.seedFromString(DEMO.seedName)));
      fx = freshFx();
      shapes = {};
    } catch (e) {
      demo = null;
    }
  }

  function stepDemo() {
    if (!demo) return;
    if (demo.over) {
      demoRest -= 1;
      if (demoRest <= 0) startDemo();
      return;
    }
    var at = demo.step;
    E.step(demo, at < demoMoves.length ? demoMoves[at] : demo.cannonX);
    show(demo, false);
    if (demo.over) demoRest = 100;
  }

  // ---------------------------------------------------------------------
  // A run

  var mode = 'start';
  // Somebody's run, played back for whoever is looking (the operator's page
  // gives the page a run in its address): no cards, no server, no sound.
  var watching = false;
  var run = null;
  var course = null;
  var moves = null;
  var targetX = E.W >> 1;
  var keys = { left: false, right: false };
  var startedAt = 0;
  var wasHidden = false;
  var outcome = null;
  var ending = 0;
  var counting = null;
  var runsStarted = 0;

  function startRun() {
    startAudio();
    course = E.makeCourse(E.seedFromString(scored ? scored.seed : 'course-' + courseNo));
    run = E.newRun(course);
    moves = [];
    targetX = run.cannonX;
    keys.left = keys.right = false;
    fx = freshFx();
    shapes = {};
    outcome = null;
    wasHidden = false;
    acc = 0;
    startedAt = performance.now();
    runsStarted += 1;
    mode = 'run';
    startCard.hidden = true;
    resultCard.hidden = true;
    if (!scored) save('course', courseNo);
  }

  function stepRun() {
    if (keys.left) targetX -= 9 * U;
    if (keys.right) targetX += 9 * U;
    if (targetX < E.CANNON_MIN) targetX = E.CANNON_MIN;
    if (targetX > E.CANNON_MAX) targetX = E.CANNON_MAX;
    // The run's record is the target the game used, which is all a server needs.
    moves.push(E.step(run, Math.round(targetX)));
    show(run, true);
    if (run.over) finishRun();
  }

  function finishRun() {
    var elapsed = performance.now() - startedAt;
    var live = E.summary(run);
    // What a server would do: take the moves as text, make the course again
    // from its seed, play it again, and see what score comes out.
    var t0 = performance.now();
    var sent = E.encodeMoves(moves);
    var again = null;
    var same = false;
    try {
      again = E.replay(E.makeCourse(course.seed), E.decodeMoves(sent));
      same = again.score === live.score && again.steps === live.steps && again.fingerprint === live.fingerprint;
    } catch (e) {
      same = false;
    }
    var took = performance.now() - t0;
    var expected = live.steps * STEP_MS;
    var late = elapsed - expected;
    outcome = {
      live: live,
      again: again,
      same: same,
      took: took,
      chars: sent.length,
      late: late,
      realSpeed: !wasHidden && Math.abs(late) <= Math.max(350, expected * 0.03),
      // A scored try is the server's to judge, and is no part of this device's own best.
      scored: !!scored,
      newBest: !scored && live.score > best,
    };
    if (scored) sendMoves(scored.tryId, sent, 1);
    if (outcome.newBest) {
      best = live.score;
      save('best', best);
    }
    mode = 'ending';
    ending = run.dead ? 62 : 44;
  }

  function showResult() {
    var o = outcome;
    var live = o.live;
    var seconds = Math.floor(live.steps / E.STEPS_PER_SECOND);
    $('result-how').textContent = (o.scored ? 'Scored try' : 'Course ' + courseNo) + ' · ' + (live.dead ? 'hit at ' + clock(seconds) : 'the full 90 seconds');
    $('result-best').textContent = o.newBest ? 'Your best on this device' : best > 0 ? 'Your best on this device: ' + best : '';
    $('stat-breaks').textContent = String(live.breaks);
    $('stat-hits').textContent = String(live.hits);
    $('stat-wave').textContent = String(live.wave);
    var replay = $('check-replay');
    replay.className = o.same ? '' : 'bad';
    $('check-replay-text').textContent = o.same
      ? 'Played again from your moves: ' + o.again.score + ', the same'
      : 'Played again from your moves: ' + (o.again ? o.again.score : 'no score') + ', not ' + live.score;
    $('check-replay-note').textContent = o.same
      ? (o.chars / 1024).toFixed(1) + ' KB of moves, played again in ' + Math.max(1, Math.round(o.took)) + ' ms'
      : 'That is a fault in the game. Note the course number.';
    var speed = $('check-speed');
    speed.className = o.realSpeed ? '' : 'bad';
    $('check-speed-text').textContent = o.realSpeed
      ? 'Played at real speed'
      : 'Paused or slow by ' + (Math.abs(o.late) / 1000).toFixed(1) + ' seconds';
    $('check-speed-note').textContent = o.realSpeed
      ? 'A paused or slowed run would be marked here.'
      : 'This run is marked as not played at real speed.';
    counting = reduced ? null : { to: live.score, age: 0 };
    $('result-score').textContent = reduced ? String(live.score) : '0';
    mode = 'result';
    resultCard.hidden = false;
    $('again').hidden = o.scored;
    $('next').textContent = o.scored ? 'Practice' : 'Next course';
    showBoard();
    showVerdict();
    try { $('next').focus({ preventScroll: true }); } catch (e) { /* focus is a nicety */ }
  }

  // ---------------------------------------------------------------------
  // The loop: sixty steps a second, however often the screen is drawn

  var acc = 0;
  var last = 0;

  function frame(now) {
    var dt = now - last;
    last = now;
    if (!(dt >= 0)) dt = 0;
    if (dt > 250) dt = 250;
    var steps = 0;
    if (mode === 'run') {
      acc += dt;
      while (acc >= STEP_MS && mode === 'run') {
        if (steps === 5) { acc = 0; break; }
        stepRun();
        acc -= STEP_MS;
        steps += 1;
      }
    } else if (mode === 'start') {
      if (!reduced || watching) {
        acc += dt;
        while (acc >= STEP_MS) {
          if (steps === 3) { acc = 0; break; }
          stepDemo();
          acc -= STEP_MS;
          steps += 1;
        }
      }
    } else if (mode === 'ending') {
      ending -= dt / STEP_MS;
      if (ending <= 0) showResult();
    }
    if (counting) {
      counting.age += dt;
      var part = Math.min(1, counting.age / 650);
      var eased = 1 - Math.pow(1 - part, 3);
      $('result-score').textContent = String(Math.round(counting.to * eased));
      if (part >= 1) counting = null;
    }
    tickFx(dt / STEP_MS);
    draw();
    window.requestAnimationFrame(frame);
  }

  // ---------------------------------------------------------------------
  // Touch, mouse and keys

  var dragId = null;
  var dragX = 0;

  function mouseTo(e) {
    var box = field.getBoundingClientRect();
    targetX = (e.clientX - box.left) * unitsPerCssPx;
  }

  field.addEventListener('pointerdown', function (e) {
    if (mode !== 'run') return;
    e.preventDefault();
    if (e.pointerType === 'mouse') { mouseTo(e); return; }
    dragId = e.pointerId;
    dragX = e.clientX;
    try { field.setPointerCapture(e.pointerId); } catch (err) { /* the drag still works inside the field */ }
  });

  window.addEventListener('pointermove', function (e) {
    if (mode !== 'run') return;
    if (e.pointerType === 'mouse') { mouseTo(e); return; }
    if (e.pointerId !== dragId) return;
    // A finger moves the cannon by as much as it moves, from wherever it rests.
    targetX += (e.clientX - dragX) * unitsPerCssPx;
    dragX = e.clientX;
    if (targetX < E.CANNON_MIN) targetX = E.CANNON_MIN;
    if (targetX > E.CANNON_MAX) targetX = E.CANNON_MAX;
  });

  function endDrag(e) {
    if (e.pointerId === dragId) dragId = null;
  }
  window.addEventListener('pointerup', endDrag);
  window.addEventListener('pointercancel', endDrag);
  field.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  window.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') { keys.left = true; if (mode === 'run') e.preventDefault(); }
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') { keys.right = true; if (mode === 'run') e.preventDefault(); }
  });
  window.addEventListener('keyup', function (e) {
    if (e.key === 'ArrowLeft' || e.key === 'a' || e.key === 'A') keys.left = false;
    if (e.key === 'ArrowRight' || e.key === 'd' || e.key === 'D') keys.right = false;
  });
  window.addEventListener('blur', function () { keys.left = keys.right = false; });

  document.addEventListener('visibilitychange', function () {
    if (document.hidden && mode === 'run') wasHidden = true;
    last = performance.now();
  });

  window.addEventListener('resize', fit);
  if (window.ResizeObserver) {
    // The pane this page sits in can change size without the window doing so.
    var lastBox = '';
    new ResizeObserver(function () {
      var box = field.parentElement;
      var now = box.clientWidth + 'x' + box.clientHeight;
      if (now !== lastBox) { lastBox = now; fit(); }
    }).observe(field.parentElement);
  }

  // ---------------------------------------------------------------------
  // The day's prize: a scored try
  //
  // Only where this page was built with a server's address (the build writes
  // it into the page's head). Without one, everything here stays out of the
  // way, nothing is sent anywhere, and the game is the practice game.
  //
  // A scored try is on a course the server picks at that moment. The page
  // sends back the moves, never a score: the server plays them again, and
  // its word is the score.

  var API = (function () {
    var meta = document.querySelector('meta[name="skillfall-api"]');
    var said = meta ? String(meta.getAttribute('content') || '') : '';
    return /^https?:\/\/[^\s/]+$/.test(said) ? said : '';
  })();
  var day = null;       // the server's last word on today
  var scored = null;    // the scored try being played: { tryId, seed }
  var verdict = null;   // what the server said of the last scored try
  var asking = false;

  function ask(method, path, body, done) {
    var headers = {};
    var token = load('token');
    if (token) headers.Authorization = 'Bearer ' + token;
    if (body) headers['Content-Type'] = 'application/json';
    var settled = false;
    // No answer in eight seconds is no answer.
    var timer = setTimeout(function () { settle(0, null); }, 8000);
    function settle(status, json) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      done(status, json);
    }
    try {
      fetch(API + path, { method: method, headers: headers, body: body ? JSON.stringify(body) : undefined })
        .then(function (res) { return res.json().then(function (json) { settle(res.status, json); }); })
        .catch(function () { settle(0, null); });
    } catch (e) {
      settle(0, null);
    }
  }

  /** The server knows a player by a token it gives out once. This device keeps it. */
  function withPlayer(then) {
    if (load('token')) { then(true); return; }
    var says = window.SKILLFALL_PLATFORM;
    ask('POST', '/api/players', { platform: says === 'ios' || says === 'android' ? says : 'web' }, function (status, json) {
      if (status === 201 && json && json.token) {
        save('token', json.token);
        save('name', json.name);
        then(true);
      } else {
        then(false);
      }
    });
  }

  function money(cents) {
    return '$' + (cents / 100).toFixed(2);
  }

  function closesIn(ms) {
    var minutes = Math.max(0, Math.round(ms / 60000));
    if (minutes < 1) return 'closes any moment';
    if (minutes < 60) return 'closes in ' + minutes + ' min';
    return 'closes in ' + Math.floor(minutes / 60) + ' h ' + (minutes % 60) + ' min';
  }

  function ordinal(n) {
    var tens = n % 100;
    if (tens >= 11 && tens <= 13) return n + 'th';
    return n + (['th', 'st', 'nd', 'rd'][n % 10] || 'th');
  }

  function setNote(text) {
    var note = $('today-note');
    note.textContent = text;
    note.hidden = !text;
  }

  var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  /** "Dec 25" from the server's name for a day, or from a moment. */
  function dayName(day) {
    var parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day));
    return parts ? MONTHS[Number(parts[2]) - 1] + ' ' + Number(parts[3]) : String(day);
  }
  function dateName(ms) {
    var d = new Date(ms);
    return MONTHS[d.getMonth()] + ' ' + d.getDate();
  }

  /** A prize of the player's own: what became of the newest one, and the way to claim it. */
  function showWon(you) {
    var prize = you && you.prizes && you.prizes.length ? you.prizes[0] : null;
    var box = $('won');
    // An old story is not told for ever: a prize that is settled is shown for two weeks.
    var settled = prize && (prize.status === 'paid' || prize.status === 'rejected' || prize.status === 'lapsed');
    if (!prize || (settled && day.now - prize.claimBy > 7 * 24 * 60 * 60 * 1000)) { box.hidden = true; startCard.classList.remove('has-won'); return; }
    startCard.classList.add('has-won');
    var what = money(prize.cents) + ' for ' + dayName(prize.day);
    var open = prize.status === 'review' || prize.status === 'approved';
    var text = prize.status === 'paid' ? 'Your ' + what + ' was paid.'
      : prize.status === 'rejected' ? 'Your prize for ' + dayName(prize.day) + ' was not approved.'
      : prize.status === 'lapsed' ? 'Your prize for ' + dayName(prize.day) + ' was not claimed in time.'
      : !you.claimOnFile ? 'You won ' + what + '. Claim it by ' + dateName(prize.claimBy) + '.'
      : prize.status === 'approved' ? 'You won ' + what + '. It is approved and is paid by PayPal.'
      : 'You won ' + what + '. It is being reviewed.';
    $('won-text').textContent = text;
    $('claim-open').hidden = !(open && !you.claimOnFile);
    box.hidden = false;
  }

  /** The start card's strip: the prize, when the day closes, your place, and the button. */
  function showDay() {
    var on = !!(API && day);
    $('today').hidden = !on;
    $('scored').hidden = !on;
    $('done').hidden = !on;
    var play = $('play');
    play.textContent = on ? 'Practice' : 'Play';
    play.className = on ? 'quiet' : 'primary';
    if (!on) {
      setNote(''); $('won').hidden = true; startCard.classList.remove('has-won'); $('ad').hidden = true;
      // The Rules stay to hand where the page has a prize, whether or not the server answers.
      $('today-who').textContent = '';
      $('today-rules').hidden = !(API && rulesInside);
      return;
    }
    showWon(day.you || null);
    // Who a prize is for, and the Rules, under every mention of a prize.
    var who = day.prizesFor || { minimumAge: 18, notInStates: [] };
    $('today-who').textContent = 'Prizes are for US residents ' + who.minimumAge + ' or over'
      + (who.notInStates.length ? ', not in ' + who.notInStates.join(', ') : '') + '. No purchase is needed.';
    if (day.rulesUrl) { $('rules-link').href = day.rulesUrl; $('claim-rules-link').href = day.rulesUrl; }
    $('today-rules').hidden = false;
    $('today-prize').textContent = money(day.prizeCents);
    $('today-closes').textContent = closesIn(day.closesAt - day.now);
    var you = day.you || null;
    $('today-you').textContent = you && you.best !== null
      ? 'Your best today: ' + you.best + ' · ' + ordinal(you.rank) + ' of ' + day.players
      : day.players === 0 ? 'Nobody has a score yet today.'
        : day.players + (day.players === 1 ? ' player has' : ' players have') + ' a score today.';
    var left = you ? you.triesLeft : day.freeTriesADay;
    var stale = day.engine !== E.VERSION;
    var button = $('scored');
    button.disabled = asking || stale || left < 1;
    button.textContent = left < 1 ? 'No tries left today' : 'Scored try';
    // An ad for one more try: only inside the phone apps, only where the server has ads on.
    // (An app built without an ad unit says so, and is not offered one.)
    var canAd = !!(day.ads && day.ads.on && window.ReactNativeWebView && window.SKILLFALL_ADS !== false && !stale && left < 1 && (!you || you.adsWatched < day.ads.mostADay));
    var adButton = $('ad');
    adButton.hidden = !canAd;
    adButton.disabled = asking;
    button.hidden = canAd;
    var rule = (day.freeTriesADay === 1 ? 'One scored try' : day.freeTriesADay + ' scored tries') + ' a day, on a course nobody has seen. It cannot be paused.';
    if (stale) setNote('Update the game to play for the prize.');
    else if (canAd) setNote('Today\'s scored ' + (day.freeTriesADay === 1 ? 'try is' : 'tries are') + ' used. An ad gives one more.');
    else if (left < 1) setNote('Today\'s scored ' + (day.freeTriesADay === 1 ? 'try is' : 'tries are') + ' used. Practice as much as you like.');
    else if (you && you.canWin === false) setNote(rule + ' Prizes are paid in the phone apps; here your score still goes on the board.');
    else setNote(rule);
  }

  function refreshDay(then) {
    if (!API) return;
    ask('GET', '/api/today', null, function (status, json) {
      if (status === 200 && json && typeof json.prizeCents === 'number') day = json;
      showDay();
      if (then) then();
    });
  }

  function startScored() {
    if (!API || !day || asking) return;
    startAudio(); // sound may only start from a press, and this is the press
    asking = true;
    showDay();
    setNote('Getting your course…');
    function fail(text) {
      asking = false;
      showDay();
      setNote(text);
    }
    function go(again) {
      withPlayer(function (known) {
        if (!known) { fail('The server could not be reached. Practice still works.'); return; }
        ask('POST', '/api/tries', null, function (status, json) {
          // A token the server no longer knows: be a new player, once.
          if (status === 401 && !again) { forget('token'); go(true); return; }
          if (status === 201 && json && json.engine === E.VERSION) {
            asking = false;
            scored = { tryId: json.tryId, seed: json.seed };
            verdict = null;
            startRun();
            return;
          }
          if (status === 409) { asking = false; refreshDay(); return; }
          fail(status === 201 ? 'Update the game to play for the prize.' : 'The server could not be reached. Practice still works.');
        });
      });
    }
    go(false);
  }

  function sendMoves(tryId, sent, attempt) {
    if (attempt === 1) verdict = { state: 'sending' };
    ask('POST', '/api/tries/' + tryId + '/finish', { moves: sent }, function (status, json) {
      if (status === 200 && json) {
        verdict = { state: 'scored', score: json.score, rank: json.rank, players: json.players };
      } else if (status === 0 && attempt < 3) {
        // The network, not the server: twice more, while the server would still take the run.
        setTimeout(function () { sendMoves(tryId, sent, attempt + 1); }, 1500);
        return;
      } else if (status === 409 && attempt > 1) {
        // An earlier send got through after all. The board has the score.
        verdict = { state: 'scored', score: null, rank: null, players: null };
      } else if (status === 0) {
        verdict = { state: 'lost' };
      } else {
        verdict = { state: 'refused', message: json && json.message ? json.message : 'The server did not take this run.' };
      }
      showVerdict();
      refreshDay(showVerdict);
    });
  }

  function showBoard() {
    var list = $('board');
    var lines = API && day && outcome && outcome.scored ? day.board.slice(0, 5) : [];
    list.textContent = '';
    for (var i = 0; i < lines.length; i++) {
      var line = document.createElement('li');
      if (lines[i].you) line.className = 'you';
      var place = document.createElement('span');
      place.textContent = String(lines[i].rank);
      var name = document.createElement('span');
      name.textContent = lines[i].you ? lines[i].name + ' (you)' : lines[i].name;
      var points = document.createElement('b');
      points.textContent = String(lines[i].score);
      line.appendChild(place);
      line.appendChild(name);
      line.appendChild(points);
      list.appendChild(line);
    }
    list.hidden = lines.length === 0;
  }

  /** The result card after a scored try: the server's word, where a practice run shows the page's own check. */
  function showVerdict() {
    if (mode !== 'result' || !outcome || !outcome.scored) return;
    var v = verdict || { state: 'sending' };
    var live = outcome.live;
    var line = $('check-replay');
    var text = $('check-replay-text');
    var note = $('check-replay-note');
    var place = $('result-best');
    if (v.state === 'sending') {
      line.className = '';
      text.textContent = 'Sending your moves to the server…';
      note.textContent = 'It plays them again and keeps the score it finds.';
      place.textContent = '';
    } else if (v.state === 'scored') {
      var kept = v.score === null ? live.score : v.score;
      var you = day && day.you ? day.you : null;
      var rank = v.rank || (you ? you.rank : null);
      var players = v.players || (day ? day.players : 0);
      line.className = kept === live.score ? '' : 'bad';
      text.textContent = 'Played again by the server: ' + kept + (kept === live.score ? ', the same' : ', not ' + live.score);
      note.textContent = 'That is the score on today\'s board.';
      if (kept !== live.score) { counting = null; $('result-score').textContent = String(kept); }
      place.textContent = !rank ? '' : rank === 1 ? 'Leading today' + (players > 1 ? ', of ' + players : '') : ordinal(rank) + ' of ' + players + ' today';
    } else if (v.state === 'refused') {
      line.className = 'bad';
      text.textContent = 'The server did not take this run';
      note.textContent = v.message;
      place.textContent = 'Not on the board';
    } else {
      line.className = 'bad';
      text.textContent = 'The server could not be reached';
      note.textContent = 'This try could not be sent in, and it is used.';
      place.textContent = 'Not on the board';
    }
    showBoard();
  }

  // --- An ad for one more try (inside the phone apps only) -------------------
  // The page asks the server for a one-time authorization and hands it to the
  // app, which shows the ad. Google tells the server when the ad was watched;
  // the page only waits and looks. On a developer's computer the server may
  // be set to take the phone's word instead.
  var adWaiting = null;

  function adOver(text) {
    if (adWaiting) { clearTimeout(adWaiting.timer); adWaiting = null; }
    asking = false;
    refreshDay(function () { if (text) setNote(text); });
  }

  function lookForTheTry(lookAgain) {
    refreshDay(function () {
      if (day && day.you && day.you.triesLeft > 0) { adOver(''); return; }
      if (lookAgain < 1) { adOver('The ad has not been counted yet. Look again in a minute.'); return; }
      setNote('Counting your ad…');
      setTimeout(function () { lookForTheTry(lookAgain - 1); }, 1500);
    });
  }

  // The app calls this when its ad is over: 'earned', 'closed' or 'failed'.
  window.SkillfallAd = function (how) {
    if (!adWaiting) return;
    var customData = adWaiting.customData;
    clearTimeout(adWaiting.timer);
    adWaiting = null;
    if (how !== 'earned') { adOver(how === 'closed' ? 'The ad was closed before it finished.' : 'No ad could be shown just now.'); return; }
    if (day && day.ads && day.ads.onThePhonesWord) {
      ask('POST', '/api/ads/done', { customData: customData }, function () { lookForTheTry(2); });
    } else {
      lookForTheTry(8);
    }
  };

  function watchAd() {
    if (!API || !day || asking) return;
    asking = true;
    showDay();
    setNote('Getting an ad…');
    withPlayer(function (known) {
      if (!known) { adOver('The server could not be reached.'); return; }
      ask('POST', '/api/ads/intents', null, function (status, json) {
        if (status !== 201 || !json) { adOver(json && json.message ? json.message : 'The server could not be reached.'); return; }
        adWaiting = { customData: json.customData, timer: setTimeout(function () { adOver('No ad could be shown just now.'); }, 120000) };
        if (!tellApp({ type: 'ad', customData: json.customData, userId: json.userId })) adOver('Ads are in the phone apps.');
      });
    });
  }

  // --- The claim --------------------------------------------------------------
  var claimCard = $('claim');

  function openClaim() {
    var prize = day && day.you && day.you.prizes ? day.you.prizes[0] : null;
    if (!prize) return;
    ask('GET', '/api/claim', null, function (status, json) {
      if (status !== 200 || !json) { setNote('The server could not be reached.'); return; }
      var states = $('claim-state');
      states.textContent = '';
      var first = document.createElement('option');
      first.value = '';
      first.textContent = 'Choose';
      states.appendChild(first);
      for (var i = 0; i < json.states.length; i++) {
        var option = document.createElement('option');
        option.value = json.states[i].code;
        option.textContent = json.states[i].name;
        states.appendChild(option);
      }
      $('claim-title').textContent = money(prize.cents);
      $('claim-adult-text').textContent = 'I am ' + json.minimumAge + ' or over.';
      $('claim-note').textContent = '';
      startCard.hidden = true;
      claimCard.hidden = false;
    });
  }

  function closeClaim() {
    claimCard.hidden = true;
    startCard.hidden = false;
    refreshDay();
  }

  $('claim-form').addEventListener('submit', function (e) {
    e.preventDefault();
    var send = $('claim-send');
    send.disabled = true;
    ask('POST', '/api/claim', {
      name: $('claim-name').value,
      email: $('claim-email').value,
      state: $('claim-state').value,
      adult: $('claim-adult').checked,
      rules: $('claim-rules').checked,
    }, function (status, json) {
      send.disabled = false;
      if (status === 200) { closeClaim(); return; }
      $('claim-note').textContent = json && json.message ? json.message : 'The server could not be reached. Try again.';
    });
  });
  $('claim-form').addEventListener('input', function () { $('claim-note').textContent = ''; });
  $('claim-cancel').addEventListener('click', closeClaim);
  $('claim-open').addEventListener('click', openClaim);
  $('ad').addEventListener('click', watchAd);

  // --- The Official Rules, inside the page ------------------------------------
  // They open over the first card or over the claim, and close back to it.
  var rulesOver = null;

  function openRules() {
    if (!rulesInside || !rulesCard.hidden) return;
    rulesOver = !claimCard.hidden ? claimCard : !startCard.hidden ? startCard : null;
    if (!rulesOver) return;
    rulesOver.hidden = true;
    rulesCard.hidden = false;
    rulesBody.scrollTop = 0;
    try { rulesBody.focus({ preventScroll: true }); } catch (e) { /* an old browser: the card is open all the same */ }
  }

  function closeRules() {
    if (rulesCard.hidden) return;
    rulesCard.hidden = true;
    if (rulesOver) rulesOver.hidden = false;
    rulesOver = null;
  }
  $('rules-close').addEventListener('click', closeRules);
  window.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeRules(); });

  function backToStart() {
    counting = null;
    scored = null;
    mode = 'start';
    resultCard.hidden = true;
    claimCard.hidden = true;
    rulesCard.hidden = true;
    rulesOver = null;
    startCard.hidden = false;
    $('start-course').textContent = 'Course ' + courseNo;
    startDemo();
    refreshDay();
  }

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && mode === 'start') refreshDay();
  });

  // ---------------------------------------------------------------------
  // Buttons

  function setSound() {
    var button = $('sound');
    button.textContent = muted ? 'Sound off' : 'Sound on';
    button.setAttribute('aria-pressed', muted ? 'false' : 'true');
  }

  function practice() {
    scored = null;
    startRun();
  }
  $('play').addEventListener('click', practice);
  $('again').addEventListener('click', practice);
  $('next').addEventListener('click', function () {
    // After a scored try, "Practice" goes back to the course you were on.
    if (!(outcome && outcome.scored)) courseNo += 1;
    practice();
  });
  $('scored').addEventListener('click', startScored);
  $('done').addEventListener('click', backToStart);
  $('sound').addEventListener('click', function () {
    muted = !muted;
    save('muted', muted ? '1' : '0');
    setSound();
    if (!muted) { startAudio(); sound.pickup(); }
  });

  // ---------------------------------------------------------------------
  // Start

  // A link that leaves the game: a website follows it; inside the app the
  // app is asked to open it in the phone's browser, so the game stays put.
  // The Official Rules are in the page where it has a prize, and open there.
  document.addEventListener('click', function (e) {
    var link = e.target && e.target.closest ? e.target.closest('a[data-outside], a[data-rules]') : null;
    if (!link) return;
    if (link.hasAttribute('data-rules') && rulesInside) { e.preventDefault(); openRules(); return; }
    if (link.hasAttribute('data-outside') && tellApp({ type: 'open', url: link.href })) e.preventDefault();
  });

  function start() {
    best = Number(load('best')) || 0;
    courseNo = Math.max(1, Math.floor(Number(load('course')) || 1));
    muted = load('muted') === '1';
    setSound();
    $('start-course').textContent = 'Course ' + courseNo;
    var given = /^#watch=([A-Za-z0-9-]{1,80})~([A-Za-z0-9_-]{1,60000})$/.exec(window.location.hash || '');
    if (given) {
      watching = true;
      DEMO = { version: E.VERSION, seedName: given[1], moves: given[2] };
      API = '';
      startCard.hidden = true;
    }
    showDay();
    refreshDay();
    fit();
    startDemo();
    if (reduced && demo && !watching) {
      // No motion asked for: show one still moment of the recorded run.
      for (var i = 0; i < 520 && !demo.over; i++) E.step(demo, demoMoves[i]);
      demo.events = [];
    }
    if (document.fonts && document.fonts.load) {
      document.fonts.load('700 20px "Chakra Petch"').catch(function () {});
    }
    last = performance.now();
    window.requestAnimationFrame(frame);
  }

  start();
})();
