/*
 * Skillfall: the game, with no screen in it.
 *
 * A server has to be able to play a run again from the moves a phone sends
 * and arrive at the same score, point for point. So this file keeps three
 * rules, and test/engine.test.js holds it to them:
 *
 *   1. Whole numbers only. No fractions, no Math.sin / cos / sqrt / pow, no
 *      division that can leave a remainder. Two machines cannot round a whole
 *      number differently.
 *   2. No clock and no dice while a run is played. A course is made once from
 *      a seed, before the run; after that nothing is left to chance. The same
 *      course and the same moves always give the same run.
 *   3. One step is one sixtieth of a second, whatever the phone's speed.
 *
 * The only thing a run takes from outside is where the player wants the
 * cannon, once a step. The score is counted here and nowhere else.
 *
 * Distances are in units: 16 units are one pixel of a field 360 wide and
 * 640 tall. Speeds are units a step.
 *
 * CHANGING ANY NUMBER OR ANY LINE OF step() CHANGES EVERY SCORE. Once a build
 * of the app carries this file, a change here is a new game: bump VERSION,
 * and let no run be scored by a version other than the one that played it.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SkillEngine = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var VERSION = 1;

  var U = 16;
  var W = 360 * U;
  var H = 640 * U;
  var FLOOR_Y = 590 * U;
  var STEPS_PER_SECOND = 60;
  var MAX_STEPS = 90 * STEPS_PER_SECOND;

  // The cannon: a circle that sits on the floor and slides along it.
  var CANNON_R = 14 * U;
  var CANNON_Y = FLOOR_Y - CANNON_R;
  var CANNON_MIN = 18 * U;
  var CANNON_MAX = W - 18 * U;
  var CANNON_SPEED = 16 * U;

  // Shots. A shot moves in four small hops a step so it cannot skip a rock.
  var FIRE_EVERY = 6;
  var SHOT_R = 40;
  var SHOT_HOPS = 4;
  var SHOT_VY = -48;
  var SHOT_SIDE_VX = 8;

  // Rocks, by size 0 (small) to 3 (large).
  var ROCK_R = [17 * U, 25 * U, 34 * U, 44 * U];
  var ROCK_VX = [17, 15, 13, 11];
  var ROCK_BOUNCE = [-176, -184, -196, -208];
  var GRAVITY = 3;
  var ENTER_VY = 32;
  var ENTER_Y = 120 * U;
  var POP_VY = -120;
  var TOUCH_GRACE = 3 * U;

  // What a broken rock may leave behind.
  var TRIPLE = 1, LASER = 2, FREEZE = 3;
  var CAPSULE_R = 11 * U;
  var CAPSULE_VY = 40;
  var CAPSULE_REST = 300;
  var CAPSULE_REACH = 4 * U;
  var TRIPLE_STEPS = 420;
  var LASER_STEPS = 300;
  var FREEZE_STEPS = 240;
  var LASER_EVERY = 2;
  var LASER_HALF = 4 * U;

  // Mines fall straight down. A shot goes through them; they must be dodged.
  var MINE_R = 11 * U;
  var MINE_VY = 56;
  var MINE_LEAD = 45;

  // Waves. The next one comes when the field is clear, or when its time is up.
  var WAVES = 40;
  var WAVE_MAX = 840;
  var BREATHER = 40;
  var FIRST_ROCK_AT = 60;

  var POINTS_A_HIT = 1;
  var POINTS_A_BREAK = 5;

  // ---------------------------------------------------------------------
  // Whole-number helpers

  /** a divided by b, rounded toward zero, without ever making a fraction. */
  function idiv(a, b) {
    return (a - (a % b)) / b;
  }

  /** Numbered dice from a seed (xorshift, 32 bits). Used only to make a course. */
  function makeDice(seed) {
    var x = seed | 0;
    if (x === 0) x = 0x2545f491;
    function next() {
      x ^= x << 13;
      x ^= x >>> 17;
      x ^= x << 5;
      return x >>> 0;
    }
    for (var i = 0; i < 8; i++) next();
    return {
      /** A whole number from 0 to n - 1. */
      below: function (n) {
        return next() % n;
      },
    };
  }

  /** A seed from a name, such as a day ("2026-12-25") or "course-3". */
  function seedFromString(text) {
    var h = 0x811c9dc5 | 0;
    for (var i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i) & 0xffff;
      h = Math.imul(h, 16777619);
    }
    h ^= h >>> 15;
    h = Math.imul(h, 0x2c1b3c6d);
    h ^= h >>> 12;
    return h >>> 0 || 1;
  }

  // ---------------------------------------------------------------------
  // The course: everything that will come down, decided before the run

  /** All the hits it takes to clear a rock and everything it breaks into. */
  function familyHits(size, hp) {
    if (size === 0) return hp;
    return hp + 2 * familyHits(size - 1, (hp + 1) >> 1);
  }

  function makeWave(dice, k) {
    var budget = 36 + 22 * k + 2 * k * k;
    var maxSize = k < 2 ? 1 : k < 4 ? 2 : 3;
    var count = 2 + (k > 6 ? 3 : k >> 1) + dice.below(2);
    var weights = [];
    var total = 0;
    var i;
    for (i = 0; i < count; i++) {
      var w = 2 + dice.below(3);
      weights.push(w);
      total += w;
    }
    var rocks = [];
    var at = FIRST_ROCK_AT;
    for (i = 0; i < count; i++) {
      var share = idiv(budget * weights[i], total);
      var size = dice.below(maxSize + 1);
      if (k >= 4 && size === 0 && dice.below(2) === 0) size = 2;
      var hp = idiv(share, size + 1);
      if (hp < size + 2) hp = size + 2;
      var r = ROCK_R[size];
      rocks.push({
        at: at,
        x: r + dice.below(W - 2 * r + 1),
        dir: dice.below(2) === 0 ? -1 : 1,
        size: size,
        hp: hp,
        drop: 0,
      });
      at += 50 + dice.below(40);
    }
    // What the wave leaves behind: one capsule, two from the fifth wave on.
    if (k === 0) {
      rocks[0].drop = TRIPLE;
    } else {
      var first = dice.below(count);
      rocks[first].drop = 1 + dice.below(3);
      if (k >= 4) {
        var second = (first + 1 + dice.below(count - 1)) % count;
        rocks[second].drop = 1 + ((rocks[first].drop + dice.below(2)) % 3);
      }
    }
    // Mines from the fourth wave on, in the order they fall.
    var mines = [];
    var mineCount = k < 3 ? 0 : k - 2 > 4 ? 4 : k - 2;
    for (i = 0; i < mineCount; i++) {
      var mine = { at: 150 + dice.below(600), x: MINE_R + dice.below(W - 2 * MINE_R + 1) };
      var j = mines.length;
      while (j > 0 && mines[j - 1].at > mine.at) j--;
      mines.splice(j, 0, mine);
    }
    return { rocks: rocks, mines: mines };
  }

  /** The whole course for a seed. The same seed is the same course for everybody. */
  function makeCourse(seed) {
    var dice = makeDice(seed);
    var waves = [];
    for (var k = 0; k < WAVES; k++) waves.push(makeWave(dice, k));
    return { version: VERSION, seed: seed >>> 0, waves: waves };
  }

  // ---------------------------------------------------------------------
  // A run

  function newRun(course) {
    if (!course || course.version !== VERSION) {
      throw new Error('This course was made by another version of the game.');
    }
    return {
      course: course,
      step: 0,
      waveClock: 0,
      score: 0,
      over: 0,
      dead: 0,
      cannonX: W >> 1,
      fireIn: FIRE_EVERY,
      tripleLeft: 0,
      laserLeft: 0,
      freezeLeft: 0,
      laserToY: -1,
      waveIndex: 0,
      waveStart: 0,
      nextRock: 0,
      nextMine: 0,
      clearedAt: -1,
      nextId: 1,
      hits: 0,
      shots: 0,
      breaks: 0,
      rocks: [],
      bullets: [],
      capsules: [],
      mines: [],
      quiet: 0,
      events: [],
    };
  }

  /** The target a run will accept: a whole number inside the cannon's rails. */
  function clampTarget(x) {
    x = x | 0;
    if (x < CANNON_MIN) return CANNON_MIN;
    if (x > CANNON_MAX) return CANNON_MAX;
    return x;
  }

  function tell(s, event) {
    if (!s.quiet) s.events.push(event);
  }

  function addRock(s, x, y, vx, vy, size, hp, drop, entering) {
    var r = ROCK_R[size];
    if (x < r) x = r;
    if (x > W - r) x = W - r;
    s.rocks.push({
      id: s.nextId++,
      x: x,
      y: y,
      vx: vx,
      vy: vy,
      size: size,
      hp: hp,
      hp0: hp,
      drop: drop,
      entering: entering,
      gone: 0,
    });
  }

  function runWaves(s) {
    var wave = s.course.waves[s.waveIndex];
    s.waveClock += 1;
    var t = s.waveClock - s.waveStart;
    while (s.nextRock < wave.rocks.length && wave.rocks[s.nextRock].at <= t) {
      var spec = wave.rocks[s.nextRock++];
      addRock(s, spec.x, -ROCK_R[spec.size], spec.dir * ROCK_VX[spec.size], 0, spec.size, spec.hp, spec.drop, 1);
    }
    while (s.nextMine < wave.mines.length && wave.mines[s.nextMine].at <= t) {
      var m = wave.mines[s.nextMine++];
      s.mines.push({ x: m.x, y: -MINE_R - MINE_VY * MINE_LEAD });
    }
    if (s.clearedAt < 0 && s.nextRock >= wave.rocks.length && s.rocks.length === 0) {
      s.clearedAt = s.waveClock;
    }
    var cleared = s.clearedAt >= 0 && s.waveClock - s.clearedAt >= BREATHER;
    if ((cleared || t >= WAVE_MAX) && s.waveIndex + 1 < s.course.waves.length) {
      s.waveIndex += 1;
      s.waveStart = s.waveClock;
      s.nextRock = 0;
      s.nextMine = 0;
      s.clearedAt = -1;
      tell(s, { type: 'wave', wave: s.waveIndex + 1, cleared: cleared ? 1 : 0 });
    }
  }

  function breakRock(s, rock) {
    rock.gone = 1;
    s.score += POINTS_A_BREAK;
    s.breaks += 1;
    tell(s, { type: 'break', x: rock.x, y: rock.y, size: rock.size, id: rock.id, hp0: rock.hp0 });
    if (rock.size > 0) {
      var size = rock.size - 1;
      var hp = (rock.hp0 + 1) >> 1;
      var off = ROCK_R[rock.size] >> 1;
      addRock(s, rock.x - off, rock.y, -ROCK_VX[size], POP_VY, size, hp, 0, 0);
      addRock(s, rock.x + off, rock.y, ROCK_VX[size], POP_VY, size, hp, 0, 0);
    }
    if (rock.drop) {
      s.capsules.push({ x: rock.x, y: rock.y, kind: rock.drop, rest: 0 });
    }
  }

  function hitRock(s, rock, x, y) {
    rock.hp -= 1;
    s.score += POINTS_A_HIT;
    s.hits += 1;
    tell(s, { type: 'hit', x: x, y: y, id: rock.id, size: rock.size });
    if (rock.hp <= 0) breakRock(s, rock);
  }

  function fire(s) {
    if (s.laserLeft > 0) {
      s.laserToY = -1;
      // The beam reaches the lowest rock straight above the cannon.
      var best = null;
      for (var i = 0; i < s.rocks.length; i++) {
        var r = s.rocks[i];
        if (r.gone) continue;
        var dx = r.x - s.cannonX;
        if (dx < 0) dx = -dx;
        if (dx <= ROCK_R[r.size] + LASER_HALF && r.y < CANNON_Y && (best === null || r.y > best.y)) best = r;
      }
      if (best !== null) {
        s.laserToY = best.y + ROCK_R[best.size];
        if (s.step % LASER_EVERY === 0) hitRock(s, best, s.cannonX, s.laserToY);
      }
      return;
    }
    s.laserToY = -1;
    s.fireIn -= 1;
    if (s.fireIn > 0) return;
    s.fireIn = FIRE_EVERY;
    var y = CANNON_Y - CANNON_R;
    s.bullets.push({ x: s.cannonX, y: y, vx: 0, gone: 0 });
    s.shots += 1;
    if (s.tripleLeft > 0) {
      s.bullets.push({ x: s.cannonX, y: y, vx: -SHOT_SIDE_VX, gone: 0 });
      s.bullets.push({ x: s.cannonX, y: y, vx: SHOT_SIDE_VX, gone: 0 });
      s.shots += 2;
    }
    tell(s, { type: 'shot', x: s.cannonX, y: y });
  }

  function moveRocks(s) {
    for (var i = 0; i < s.rocks.length; i++) {
      var r = s.rocks[i];
      var R = ROCK_R[r.size];
      r.x += r.vx;
      if (r.x < R) {
        r.x = R;
        if (r.vx < 0) r.vx = -r.vx;
      } else if (r.x > W - R) {
        r.x = W - R;
        if (r.vx > 0) r.vx = -r.vx;
      }
      if (r.entering) {
        r.y += ENTER_VY;
        if (r.y >= ENTER_Y) {
          r.entering = 0;
          r.vy = ENTER_VY;
        }
      } else {
        r.vy += GRAVITY;
        r.y += r.vy;
        if (r.y + R >= FLOOR_Y && r.vy > 0) {
          r.y = FLOOR_Y - R;
          r.vy = ROCK_BOUNCE[r.size];
          tell(s, { type: 'bounce', x: r.x, size: r.size });
        }
      }
    }
  }

  function moveBullets(s) {
    for (var hop = 0; hop < SHOT_HOPS; hop++) {
      for (var i = 0; i < s.bullets.length; i++) {
        var b = s.bullets[i];
        if (b.gone) continue;
        b.x += b.vx;
        b.y += SHOT_VY;
        if (b.y < -SHOT_R || b.x < 0 || b.x > W) {
          b.gone = 1;
          continue;
        }
        // Rocks that a hit breaks add their halves to the end of the list;
        // a shot is spent on the first rock it touches.
        var n = s.rocks.length;
        for (var j = 0; j < n; j++) {
          var r = s.rocks[j];
          if (r.gone) continue;
          var dx = b.x - r.x;
          var dy = b.y - r.y;
          var reach = ROCK_R[r.size] + SHOT_R;
          if (dx * dx + dy * dy <= reach * reach) {
            b.gone = 1;
            hitRock(s, r, b.x, b.y);
            break;
          }
        }
      }
    }
  }

  function moveCapsules(s) {
    for (var i = 0; i < s.capsules.length; i++) {
      var c = s.capsules[i];
      if (c.y + CAPSULE_R < FLOOR_Y) {
        c.y += CAPSULE_VY;
        if (c.y + CAPSULE_R > FLOOR_Y) c.y = FLOOR_Y - CAPSULE_R;
      } else {
        c.rest += 1;
        if (c.rest > CAPSULE_REST) {
          c.kind = 0;
          continue;
        }
      }
      var dx = c.x - s.cannonX;
      var dy = c.y - CANNON_Y;
      var reach = CANNON_R + CAPSULE_R + CAPSULE_REACH;
      if (dx * dx + dy * dy <= reach * reach) {
        if (c.kind === TRIPLE) s.tripleLeft = TRIPLE_STEPS;
        else if (c.kind === LASER) s.laserLeft = LASER_STEPS;
        else if (c.kind === FREEZE) s.freezeLeft = FREEZE_STEPS;
        tell(s, { type: 'pickup', kind: c.kind, x: c.x, y: c.y });
        c.kind = 0;
      }
    }
  }

  function touchesCannon(s) {
    var i, dx, dy, reach;
    for (i = 0; i < s.rocks.length; i++) {
      var r = s.rocks[i];
      dx = r.x - s.cannonX;
      dy = r.y - CANNON_Y;
      reach = ROCK_R[r.size] + CANNON_R - TOUCH_GRACE;
      if (dx * dx + dy * dy <= reach * reach) return 1;
    }
    for (i = 0; i < s.mines.length; i++) {
      var m = s.mines[i];
      dx = m.x - s.cannonX;
      dy = m.y - CANNON_Y;
      reach = MINE_R + CANNON_R - TOUCH_GRACE;
      if (dx * dx + dy * dy <= reach * reach) return 1;
    }
    return 0;
  }

  function keep(list) {
    var n = 0;
    for (var i = 0; i < list.length; i++) {
      if (!list[i].gone) list[n++] = list[i];
    }
    list.length = n;
  }

  /**
   * One sixtieth of a second. `target` is where the player wants the cannon.
   * Returns the target that was used, which is what a run's record keeps.
   */
  function step(s, target) {
    if (s.over) return clampTarget(target);
    if (s.events.length) s.events = [];
    target = clampTarget(target);

    // 1. The cannon slides toward the target, no faster than its top speed.
    var gap = target - s.cannonX;
    if (gap > CANNON_SPEED) gap = CANNON_SPEED;
    else if (gap < -CANNON_SPEED) gap = -CANNON_SPEED;
    s.cannonX += gap;

    // 2. What the capsules gave runs down.
    if (s.tripleLeft > 0) s.tripleLeft -= 1;
    if (s.laserLeft > 0) s.laserLeft -= 1;
    // A freeze with nothing left on the field to hold still is over at once,
    // so that it never costs the player the rocks they could be shooting.
    if (s.freezeLeft > 0 && s.rocks.length === 0 && s.mines.length === 0) s.freezeLeft = 0;
    var frozen = s.freezeLeft > 0;
    if (frozen) s.freezeLeft -= 1;

    // 3. The course goes on (a freeze stops its clock, the rocks and the mines).
    if (!frozen) {
      runWaves(s);
      moveRocks(s);
      for (var i = 0; i < s.mines.length; i++) {
        s.mines[i].y += MINE_VY;
        if (s.mines[i].y - MINE_R > FLOOR_Y) s.mines[i].gone = 1;
      }
      keep(s.mines);
    }

    // 4. The cannon fires by itself, and the shots fly.
    fire(s);
    moveBullets(s);
    keep(s.bullets);
    keep(s.rocks);

    // 5. Capsules fall, lie on the floor a while, and are picked up by touch.
    moveCapsules(s);
    var kept = 0;
    for (var c = 0; c < s.capsules.length; c++) {
      if (s.capsules[c].kind !== 0) s.capsules[kept++] = s.capsules[c];
    }
    s.capsules.length = kept;

    // 6. A rock or a mine that touches the cannon ends the run.
    s.step += 1;
    if (touchesCannon(s)) {
      s.over = 1;
      s.dead = 1;
      tell(s, { type: 'dead', x: s.cannonX, y: CANNON_Y });
    } else if (s.step >= MAX_STEPS) {
      s.over = 1;
      tell(s, { type: 'time' });
    }
    return target;
  }

  // ---------------------------------------------------------------------
  // Checking a run

  function mix(h, v) {
    return Math.imul(h ^ (v | 0), 16777619);
  }

  /** One number that changes if anything in the run differs. */
  function fingerprint(s) {
    var h = 0x811c9dc5 | 0;
    var i;
    h = mix(h, s.step); h = mix(h, s.waveClock); h = mix(h, s.score);
    h = mix(h, s.over); h = mix(h, s.dead); h = mix(h, s.cannonX);
    h = mix(h, s.fireIn); h = mix(h, s.tripleLeft); h = mix(h, s.laserLeft);
    h = mix(h, s.freezeLeft); h = mix(h, s.waveIndex); h = mix(h, s.waveStart);
    h = mix(h, s.nextRock); h = mix(h, s.nextMine); h = mix(h, s.clearedAt);
    h = mix(h, s.nextId); h = mix(h, s.hits); h = mix(h, s.shots); h = mix(h, s.breaks);
    for (i = 0; i < s.rocks.length; i++) {
      var r = s.rocks[i];
      h = mix(h, r.id); h = mix(h, r.x); h = mix(h, r.y); h = mix(h, r.vx); h = mix(h, r.vy);
      h = mix(h, r.size); h = mix(h, r.hp); h = mix(h, r.drop); h = mix(h, r.entering);
    }
    h = mix(h, 0x5bd1e995);
    for (i = 0; i < s.bullets.length; i++) {
      h = mix(h, s.bullets[i].x); h = mix(h, s.bullets[i].y); h = mix(h, s.bullets[i].vx);
    }
    h = mix(h, 0x27d4eb2f);
    for (i = 0; i < s.capsules.length; i++) {
      h = mix(h, s.capsules[i].x); h = mix(h, s.capsules[i].y);
      h = mix(h, s.capsules[i].kind); h = mix(h, s.capsules[i].rest);
    }
    h = mix(h, 0x165667b1);
    for (i = 0; i < s.mines.length; i++) {
      h = mix(h, s.mines[i].x); h = mix(h, s.mines[i].y);
    }
    return h >>> 0;
  }

  function summary(s) {
    return {
      version: VERSION,
      score: s.score,
      steps: s.step,
      finished: s.over,
      dead: s.dead,
      hits: s.hits,
      shots: s.shots,
      breaks: s.breaks,
      wave: s.waveIndex + 1,
      fingerprint: fingerprint(s),
    };
  }

  /**
   * Plays a course again from its moves and says how it came out. This is
   * what a server does with a run before it believes a score.
   */
  function replay(course, moves) {
    var s = newRun(course);
    s.quiet = 1;
    for (var i = 0; i < moves.length && !s.over; i++) step(s, moves[i]);
    return summary(s);
  }

  /** A copy of a run that can be played on without touching the original. */
  function copyRun(s) {
    var c = {};
    for (var key in s) {
      if (Object.prototype.hasOwnProperty.call(s, key)) c[key] = s[key];
    }
    c.rocks = copyList(s.rocks);
    c.bullets = copyList(s.bullets);
    c.capsules = copyList(s.capsules);
    c.mines = copyList(s.mines);
    c.events = [];
    return c;
  }

  function copyList(list) {
    var out = new Array(list.length);
    for (var i = 0; i < list.length; i++) {
      var o = {};
      for (var key in list[i]) o[key] = list[i][key];
      out[i] = o;
    }
    return out;
  }

  // ---------------------------------------------------------------------
  // A run's moves as text: what a phone would send

  var B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

  function pushNumber(bytes, n) {
    while (n >= 128) {
      bytes.push((n & 127) | 128);
      n = n >>> 7;
    }
    bytes.push(n);
  }

  /**
   * Most steps want the cannon where the step before wanted it, so the moves
   * are written as pairs: how far the target moved, and for how many steps
   * it then stayed.
   */
  function encodeMoves(moves) {
    var bytes = [];
    var prev = 0;
    var i = 0;
    while (i < moves.length) {
      var v = moves[i];
      var run = 1;
      while (i + run < moves.length && moves[i + run] === v) run++;
      var d = v - prev;
      pushNumber(bytes, d >= 0 ? d * 2 : -d * 2 - 1);
      pushNumber(bytes, run);
      prev = v;
      i += run;
    }
    var text = '';
    for (i = 0; i < bytes.length; i += 3) {
      var b0 = bytes[i];
      var b1 = i + 1 < bytes.length ? bytes[i + 1] : 0;
      var b2 = i + 2 < bytes.length ? bytes[i + 2] : 0;
      text += B64.charAt(b0 >> 2) + B64.charAt(((b0 & 3) << 4) | (b1 >> 4));
      if (i + 1 < bytes.length) text += B64.charAt(((b1 & 15) << 2) | (b2 >> 6));
      if (i + 2 < bytes.length) text += B64.charAt(b2 & 63);
    }
    return text;
  }

  /** The moves back from their text. Refuses anything a real run could not hold. */
  function decodeMoves(text) {
    var bytes = [];
    var i;
    var acc = 0;
    var bits = 0;
    for (i = 0; i < text.length; i++) {
      var v = B64.indexOf(text.charAt(i));
      if (v < 0) throw new Error('These moves are not written the way the game writes them.');
      acc = (acc << 6) | v;
      bits += 6;
      if (bits >= 8) {
        bits -= 8;
        bytes.push((acc >> bits) & 255);
        acc &= (1 << bits) - 1;
      }
    }
    var moves = [];
    var prev = 0;
    var at = 0;
    function readNumber() {
      var n = 0;
      var shift = 0;
      for (;;) {
        if (at >= bytes.length || shift > 21) throw new Error('These moves end in the middle of a number.');
        var b = bytes[at++];
        n += (b & 127) << shift;
        if (b < 128) return n;
        shift += 7;
      }
    }
    while (at < bytes.length) {
      var z = readNumber();
      var run = readNumber();
      var value = prev + (z % 2 === 0 ? z / 2 : -(z + 1) / 2);
      if (value < CANNON_MIN || value > CANNON_MAX) throw new Error('These moves put the cannon off its rails.');
      if (run < 1 || moves.length + run > MAX_STEPS) throw new Error('These moves are longer than a run can be.');
      for (i = 0; i < run; i++) moves.push(value);
      prev = value;
    }
    return moves;
  }

  return {
    VERSION: VERSION,
    U: U, W: W, H: H, FLOOR_Y: FLOOR_Y,
    STEPS_PER_SECOND: STEPS_PER_SECOND, MAX_STEPS: MAX_STEPS,
    CANNON_R: CANNON_R, CANNON_Y: CANNON_Y, CANNON_MIN: CANNON_MIN, CANNON_MAX: CANNON_MAX,
    CANNON_SPEED: CANNON_SPEED,
    FIRE_EVERY: FIRE_EVERY, SHOT_R: SHOT_R, SHOT_HOPS: SHOT_HOPS, SHOT_VY: SHOT_VY,
    ROCK_R: ROCK_R, ROCK_VX: ROCK_VX, ROCK_BOUNCE: ROCK_BOUNCE, GRAVITY: GRAVITY,
    CAPSULE_R: CAPSULE_R, CAPSULE_REST: CAPSULE_REST, MINE_R: MINE_R,
    TRIPLE: TRIPLE, LASER: LASER, FREEZE: FREEZE,
    TRIPLE_STEPS: TRIPLE_STEPS, LASER_STEPS: LASER_STEPS, FREEZE_STEPS: FREEZE_STEPS,
    LASER_HALF: LASER_HALF, WAVE_MAX: WAVE_MAX,
    POINTS_A_HIT: POINTS_A_HIT, POINTS_A_BREAK: POINTS_A_BREAK,
    seedFromString: seedFromString,
    makeCourse: makeCourse,
    familyHits: familyHits,
    newRun: newRun,
    clampTarget: clampTarget,
    step: step,
    summary: summary,
    fingerprint: fingerprint,
    replay: replay,
    copyRun: copyRun,
    encodeMoves: encodeMoves,
    decodeMoves: decodeMoves,
  };
});
