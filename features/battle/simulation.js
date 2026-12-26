import { TERRAIN } from '../../shared/constants.js';
import { army, strength } from '../../shared/state.js';

const FIXED_DT = 1 / 30;
const FIELD_W = 360;
const FIELD_H = 420;
const PLAYER_Y = 350;
const RIVAL_Y = 70;

const UNIT_STATS = {
  spear: {
    label: 'Spear',
    icon: '⚔',
    speed: 30,
    range: 28,
    dps: 2.3,
    hpPerSoldier: 100,
    cooldown: 0.75,
    beats: 'cavalry',
    ranged: false,
  },
  cavalry: {
    label: 'Cavalry',
    icon: '♞',
    speed: 48,
    range: 30,
    dps: 2.6,
    hpPerSoldier: 100,
    cooldown: 0.65,
    beats: 'archer',
    ranged: false,
  },
  archer: {
    label: 'Archer',
    icon: '➶',
    speed: 26,
    range: 138,
    dps: 2.1,
    hpPerSoldier: 90,
    cooldown: 0.95,
    beats: 'spear',
    ranged: true,
  },
  siege: {
    label: 'Siege',
    icon: '⚙',
    speed: 17,
    range: 160,
    dps: 3.1,
    hpPerSoldier: 130,
    cooldown: 1.4,
    beats: null,
    ranged: true,
  },
};

/** Format elapsed seconds as MM:SS for timestamped battle logs. */
function formatTime(seconds) {
  const total = Math.max(0, Math.floor(seconds));
  const mins = String(Math.floor(total / 60)).padStart(2, '0');
  const secs = String(total % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

/** Append a timestamped entry to the battle log. */
function addLog(b, message) {
  const entry = `[${formatTime(b.elapsed)}] ${message}`;
  b.log.unshift(entry);
  if (b.log.length > 40) b.log.length = 40;
}

function sideLabel(side) {
  if (side === 'player') return 'Player';
  if (side === 'enemy') return 'Enemy';
  return 'Neutral';
}

function matchupMultiplier(attackerType, defenderType) {
  return UNIT_STATS[attackerType]?.beats === defenderType ? 1.3 : 1.0;
}

/** Resolve effective terrain modifiers for a battle, respecting card bypasses. */
function terrainContext(b) {
  const key = TERRAIN[b.order?.terrain] ? b.order.terrain : 'plains';
  const base = TERRAIN[key];
  const bypassed = Boolean(b.mods?.ignoreTerrain);
  return {
    key,
    icon: base.icon,
    text: base.text,
    atk: bypassed ? 0 : base.atk,
    def: bypassed ? 0 : base.def,
    speed: bypassed ? 1 : base.speed,
    ranged: bypassed ? 1 : base.ranged,
    bypassed,
  };
}

function buildSideUnits(count, side, y) {
  const regiments = army(count);
  const k = regiments.length;
  return regiments.map((reg, i) => {
    const stats = UNIT_STATS[reg.type];
    const maxHp = reg.count * stats.hpPerSoldier;
    const x = 180 + 90 * (i - (k - 1) / 2);
    return {
      id: `${side}-${reg.type}-${i}`,
      side,
      type: reg.type,
      count: reg.count,
      initialCount: reg.count,
      hp: maxHp,
      maxHp,
      x,
      y,
      target: null,
      rallyX: null,
      rallyY: null,
      cooldown: 0.15 + i * 0.08,
      routed: false,
      flankBonus: false,
      matchupBonus: false,
      facing: side === 'player' ? -Math.PI / 2 : Math.PI / 2,
      lastHitAt: -10,
    };
  });
}

/** Create a fresh real-time battle state from a campaign or preview order. */
function createBattleState(order) {
  const o = {
    from: order?.from ?? 0,
    to: order?.to ?? 1,
    n: Math.max(0, Math.floor(Number(order?.n) || 0)),
    d: Math.max(0, Math.floor(Number(order?.d) || 0)),
    terrain: TERRAIN[order?.terrain] ? order.terrain : 'plains',
    side: order?.side || 'player',
    against: order?.against || (order?.side === 'enemy' ? 'player' : 'enemy'),
  };

  const attackerY = o.side === 'player' ? PLAYER_Y : RIVAL_Y;
  const defenderY = o.against === 'player' ? PLAYER_Y : RIVAL_Y;
  const units = [
    ...buildSideUnits(o.n, o.side, attackerY),
    ...buildSideUnits(o.d, o.against, defenderY),
  ];

  const b = {
    order: o,
    mods: { attack: 0, defense: 0, ignoreTerrain: false },
    units,
    projectiles: [],
    effects: [],
    elapsed: 0,
    paused: false,
    speed: 1,
    log: [],
    result: null,
    _acc: 0,
    _nextId: 1,
    _engagedMap: new Map(),
  };

  const tName = o.terrain[0].toUpperCase() + o.terrain.slice(1);
  addLog(b, `Battle joined on ${tName} (${o.n} vs ${o.d}).`);
  return b;
}

function dist(ax, ay, bx, by) {
  return Math.hypot(bx - ax, by - ay);
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function spawnEffect(b, x, y, text, tone = 'neutral') {
  b.effects.push({
    id: b._nextId++,
    x,
    y,
    text,
    tone,
    ttl: 0.9,
    maxTtl: 0.9,
  });
}

function syncUnitCount(unit) {
  const stats = UNIT_STATS[unit.type];
  if (unit.hp <= 0) {
    unit.hp = 0;
    unit.count = 0;
    return;
  }
  unit.count = clamp(Math.ceil(unit.hp / stats.hpPerSoldier), 1, unit.initialCount);
}

function pickTarget(unit, enemies) {
  const active = enemies.filter((e) => e.hp > 0 && !e.routed);
  const pool = active.length > 0 ? active : enemies.filter((e) => e.hp > 0);
  if (pool.length === 0) return null;
  let best = pool[0];
  let bestDist = dist(unit.x, unit.y, best.x, best.y);
  for (let i = 1; i < pool.length; i++) {
    const d = dist(unit.x, unit.y, pool[i].x, pool[i].y);
    if (d < bestDist) {
      best = pool[i];
      bestDist = d;
    }
  }
  return best;
}

function checkFlank(b, attacker, target) {
  const engagers = b._engagedMap.get(target.id);
  const myAngle = Math.atan2(attacker.y - target.y, attacker.x - target.x);
  if (!engagers) {
    b._engagedMap.set(target.id, [{ id: attacker.id, angle: myAngle, time: b.elapsed }]);
    return false;
  }
  const recent = engagers.filter((entry) => b.elapsed - entry.time < 2.2);
  let flanked = false;
  for (const entry of recent) {
    if (entry.id === attacker.id) continue;
    let diff = Math.abs(myAngle - entry.angle);
    if (diff > Math.PI) diff = 2 * Math.PI - diff;
    if (diff >= Math.PI * 0.42) {
      flanked = true;
      break;
    }
  }
  const existing = recent.find((entry) => entry.id === attacker.id);
  if (existing) {
    existing.angle = myAngle;
    existing.time = b.elapsed;
  } else {
    recent.push({ id: attacker.id, angle: myAngle, time: b.elapsed });
  }
  b._engagedMap.set(target.id, recent);
  return flanked;
}

function applyDamage(b, attacker, target, rawDamage, isMatchup, isFlank) {
  if (target.hp <= 0) return;
  const prevCount = target.count;
  target.hp = Math.max(0, target.hp - rawDamage);
  target.lastHitAt = b.elapsed;
  syncUnitCount(target);

  if (isFlank) {
    spawnEffect(b, target.x, target.y - 18, 'Flank +25%', 'gold');
  } else if (isMatchup) {
    spawnEffect(b, target.x, target.y - 18, '+30%', 'accent');
  }

  if (target.hp <= 0) {
    addLog(b, `${sideLabel(target.side)} ${UNIT_STATS[target.type].label} defeated!`);
    spawnEffect(b, target.x, target.y, 'Defeated', 'danger');
    return;
  }

  if (target.count < prevCount) {
    addLog(b, `${sideLabel(target.side)} ${UNIT_STATS[target.type].label} down to ${target.count}.`);
  }

  // Routing check when morale breaks at low HP
  if (!target.routed && target.hp <= target.maxHp * 0.2 && target.initialCount >= 2) {
    target.routed = true;
    target.target = null;
    target.rallyX = null;
    target.rallyY = null;
    addLog(b, `${sideLabel(target.side)} ${UNIT_STATS[target.type].label} routed!`);
    spawnEffect(b, target.x, target.y - 10, 'ROUT!', 'danger');
  }
}

function computeAttackDamage(b, attacker, target, terrain, isFlank, matchupMult) {
  const stats = UNIT_STATS[attacker.type];
  const base = attacker.count * stats.dps * stats.cooldown;

  const atkPoints = attacker.side === b.order.side ? (terrain.atk + (Number(b.mods?.attack) || 0)) : 0;
  const atkFactor = clamp(1 + 0.08 * atkPoints, 0.65, 1.8);

  const defPoints = target.side === b.order.against ? (terrain.def + (Number(b.mods?.defense) || 0)) : 0;
  const defFactor = defPoints >= 0
    ? 1 / (1 + 0.08 * defPoints)
    : clamp(1 + 0.08 * Math.abs(defPoints), 1, 1.5);

  const rangedFactor = stats.ranged ? terrain.ranged : 1;
  const flankMult = isFlank ? 1.25 : 1.0;

  return base * atkFactor * defFactor * rangedFactor * matchupMult * flankMult;
}

function finalizeBattle(b, won) {
  if (b.result) return;
  const atkSide = b.order.side;
  const defSide = b.order.against;

  // Routed units on the losing side scatter and do not survive
  for (const u of b.units) {
    if (u.routed && ((won && u.side === defSide) || (!won && u.side === atkSide))) {
      u.hp = 0;
      u.count = 0;
    }
  }

  let aLeft = b.units.filter((u) => u.side === atkSide).reduce((s, u) => s + u.count, 0);
  let dLeft = b.units.filter((u) => u.side === defSide).reduce((s, u) => s + u.count, 0);

  if (won) {
    dLeft = 0;
    if (aLeft < 1 && b.order.n > 0) aLeft = 1;
  } else {
    aLeft = 0;
    if (dLeft < 1 && b.order.d > 0) dLeft = 1;
  }

  const aLost = Math.max(0, b.order.n - aLeft);
  const dLost = Math.max(0, b.order.d - dLeft);
  const unitsLost = b.units
    .filter((u) => u.count === 0)
    .map((u) => `${sideLabel(u.side)} ${UNIT_STATS[u.type].label}`);

  b.result = {
    order: b.order,
    mode: 'battle',
    won,
    aLeft,
    dLeft,
    aLost,
    dLost,
    unitsLost,
    newOwner: won ? atkSide : defSide,
  };

  addLog(
    b,
    won
      ? `Victory! ${aLeft} ${sideLabel(atkSide).toLowerCase()} soldiers hold the field.`
      : `Repelled! ${dLeft} ${sideLabel(defSide).toLowerCase()} defenders hold the field.`
  );
}

function tickFixed(b) {
  b.elapsed += FIXED_DT;
  const terrain = terrainContext(b);

  // Update visual floating effects
  for (let i = b.effects.length - 1; i >= 0; i--) {
    b.effects[i].ttl -= FIXED_DT;
    b.effects[i].y -= 14 * FIXED_DT;
    if (b.effects[i].ttl <= 0) b.effects.splice(i, 1);
  }

  // Update projectiles in flight
  for (let i = b.projectiles.length - 1; i >= 0; i--) {
    const p = b.projectiles[i];
    p.progress += FIXED_DT / p.duration;
    if (p.progress >= 1) {
      const target = b.units.find((u) => u.id === p.targetId);
      const attacker = b.units.find((u) => u.id === p.attackerId);
      if (target && target.hp > 0 && attacker) {
        applyDamage(b, attacker, target, p.damage, p.isMatchup, p.isFlank);
      }
      b.projectiles.splice(i, 1);
    }
  }

  const atkUnits = b.units.filter((u) => u.side === b.order.side);
  const defUnits = b.units.filter((u) => u.side === b.order.against);

  // Immediate check for empty armies
  const atkAlive = atkUnits.some((u) => u.hp > 0 && !u.routed);
  const defAlive = defUnits.some((u) => u.hp > 0 && !u.routed);
  if (!atkAlive || !defAlive) {
    finalizeBattle(b, atkAlive && !defAlive);
    return;
  }

  for (const unit of b.units) {
    if (unit.hp <= 0) continue;

    if (unit.routed) {
      const homeY = unit.side === 'player' ? FIELD_H - 6 : 6;
      const fleeSpeed = UNIT_STATS[unit.type].speed * 1.25;
      const dy = homeY - unit.y;
      if (Math.abs(dy) <= 8) {
        unit.hp = 0;
        unit.count = 0;
        addLog(b, `${sideLabel(unit.side)} ${UNIT_STATS[unit.type].label} fled the field.`);
      } else {
        unit.y += Math.sign(dy) * fleeSpeed * FIXED_DT;
        unit.facing = dy > 0 ? Math.PI / 2 : -Math.PI / 2;
      }
      continue;
    }

    unit.cooldown = Math.max(0, unit.cooldown - FIXED_DT);

    const enemies = unit.side === b.order.side ? defUnits : atkUnits;
    let target = unit.target ? enemies.find((e) => e.id === unit.target && e.hp > 0) : null;
    if (!target || (target.routed && enemies.some((e) => e.hp > 0 && !e.routed))) {
      target = pickTarget(unit, enemies);
      unit.target = target ? target.id : null;
    }
    if (!target) continue;

    const stats = UNIT_STATS[unit.type];
    const speedMult = unit.side === b.order.side && !terrain.bypassed ? terrain.speed : 1;
    const moveSpeed = stats.speed * speedMult;

    // Handle player-dragged rally waypoint first
    if (unit.rallyX != null && unit.rallyY != null) {
      const dRally = dist(unit.x, unit.y, unit.rallyX, unit.rallyY);
      if (dRally <= 12) {
        unit.rallyX = null;
        unit.rallyY = null;
      } else {
        const angle = Math.atan2(unit.rallyY - unit.y, unit.rallyX - unit.x);
        unit.x = clamp(unit.x + Math.cos(angle) * moveSpeed * FIXED_DT, 22, FIELD_W - 22);
        unit.y = clamp(unit.y + Math.sin(angle) * moveSpeed * FIXED_DT, 24, FIELD_H - 24);
        unit.facing = angle;
      }
    }

    const dTarget = dist(unit.x, unit.y, target.x, target.y);
    if (dTarget > stats.range && (unit.rallyX == null || unit.rallyY == null)) {
      const angle = Math.atan2(target.y - unit.y, target.x - unit.x);
      // Light lateral separation from friendly regiments
      let sepX = 0;
      let sepY = 0;
      for (const other of b.units) {
        if (other.id === unit.id || other.hp <= 0 || other.side !== unit.side) continue;
        const dOther = dist(unit.x, unit.y, other.x, other.y);
        if (dOther > 0 && dOther < 26) {
          sepX += ((unit.x - other.x) / dOther) * 14;
          sepY += ((unit.y - other.y) / dOther) * 14;
        }
      }
      unit.x = clamp(unit.x + (Math.cos(angle) * moveSpeed + sepX) * FIXED_DT, 22, FIELD_W - 22);
      unit.y = clamp(unit.y + (Math.sin(angle) * moveSpeed + sepY) * FIXED_DT, 24, FIELD_H - 24);
      unit.facing = angle;
    } else if (dTarget <= stats.range && unit.cooldown <= 0) {
      unit.cooldown = stats.cooldown;
      unit.facing = Math.atan2(target.y - unit.y, target.x - unit.x);

      const matchupMult = matchupMultiplier(unit.type, target.type);
      const isMatchup = matchupMult > 1;
      const isFlank = checkFlank(b, unit, target);
      unit.matchupBonus = isMatchup;
      unit.flankBonus = isFlank;

      const damage = computeAttackDamage(b, unit, target, terrain, isFlank, matchupMult);

      if (stats.ranged) {
        b.projectiles.push({
          id: b._nextId++,
          attackerId: unit.id,
          targetId: target.id,
          startX: unit.x,
          startY: unit.y,
          endX: target.x,
          endY: target.y,
          progress: 0,
          duration: clamp(dTarget / 280, 0.18, 0.48),
          kind: unit.type === 'siege' ? 'bolt' : 'arrow',
          side: unit.side,
          damage,
          isMatchup,
          isFlank,
        });
      } else {
        applyDamage(b, unit, target, damage, isMatchup, isFlank);
      }
    }
  }

  // Re-check termination after tick
  const atkRemaining = atkUnits.some((u) => u.hp > 0 && !u.routed);
  const defRemaining = defUnits.some((u) => u.hp > 0 && !u.routed);
  if (!atkRemaining || !defRemaining) {
    finalizeBattle(b, atkRemaining && !defRemaining);
  }
}

/** Advance battle simulation by unscaled dt seconds using fixed ticks. */
function stepBattle(b, seconds) {
  if (!b || b.paused || b.result) return;
  const speed = b.speed === 0.5 || b.speed === 2 ? b.speed : 1;
  const dt = clamp(Number(seconds) || 0, 0, 0.25) * speed;
  b._acc += dt;
  let steps = 0;
  while (b._acc >= FIXED_DT && !b.result && steps < 30) {
    b._acc -= FIXED_DT;
    tickFixed(b);
    steps++;
  }
}

/** Return strength summary using shared campaign formula. */
function battleStrength(b) {
  return strength(b.order, b.mods);
}

export {
  FIELD_W,
  FIELD_H,
  UNIT_STATS,
  createBattleState,
  stepBattle,
  terrainContext,
  matchupMultiplier,
  formatTime,
  addLog,
  battleStrength,
};
