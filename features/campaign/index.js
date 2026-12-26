import { EDGES, TERRAIN, CARDS } from '../../shared/constants.js';
import { economy, army, strength, ending } from '../../shared/state.js';

const ADJACENT = new Set(EDGES.flatMap(([a, b]) => [`${a}:${b}`, `${b}:${a}`]));

function isAdjacent(from, to) {
  return ADJACENT.has(`${from}:${to}`);
}

function findRegion(s, id) {
  if (!s || !Array.isArray(s.regions)) return null;
  return s.regions.find((region) => region.id === id) || null;
}

function sideLabel(side) {
  if (side === 'player') return 'You';
  if (side === 'enemy') return 'Rival';
  return 'Neutral';
}

function pushLog(s, line) {
  if (!Array.isArray(s.log)) s.log = [];
  s.log.unshift(line);
  if (s.log.length > 100) s.log.length = 100;
}

/**
 * Validate a march or attack order from `from` to `to` with `n` troops.
 * Returns an order object or a plain-language error string.
 */
function order(s, from, to, n) {
  const fromRegion = findRegion(s, from);
  const toRegion = findRegion(s, to);
  if (!fromRegion || !toRegion) return 'Region not found.';
  if (fromRegion.id === toRegion.id) return 'Choose a different destination.';
  if (!isAdjacent(fromRegion.id, toRegion.id)) return 'Not a neighbour.';
  if (fromRegion.owner === 'neutral') return 'Neutral regions cannot march.';
  if (!Number.isInteger(n) || n < 1) return 'Must send at least 1 troop.';
  if (fromRegion.troops - n < 1) return 'Must leave at least 1 troop behind.';
  return {
    from: fromRegion.id,
    to: toRegion.id,
    n,
    d: toRegion.troops,
    terrain: toRegion.terrain,
    side: fromRegion.owner,
    against: toRegion.owner,
  };
}

/**
 * Execute a friendly reinforcement march. Returns null or an error string.
 */
function move(s, o) {
  if (!o || typeof o !== 'object') return 'Invalid move order.';
  const fromRegion = findRegion(s, o.from);
  const toRegion = findRegion(s, o.to);
  if (!fromRegion || !toRegion) return 'Region not found.';
  if (!isAdjacent(fromRegion.id, toRegion.id)) return 'Not a neighbour.';
  if (fromRegion.owner !== o.side || toRegion.owner !== o.side) {
    return 'Destination must be held by the same side.';
  }
  if (!Number.isInteger(o.n) || o.n < 1) return 'Must send at least 1 troop.';
  if (fromRegion.troops - o.n < 1) return 'Must leave at least 1 troop behind.';
  fromRegion.troops -= o.n;
  toRegion.troops += o.n;
  pushLog(s, `${sideLabel(o.side)} moved ${o.n} troops from ${fromRegion.name} to ${toRegion.name}.`);
  return null;
}

/**
 * Recruit 2 troops for 3 gold in an owned region. Returns null or an error string.
 */
function recruit(s, id, side = 'player') {
  const owner = side === 'enemy' ? 'enemy' : 'player';
  const region = findRegion(s, id);
  if (!region) return 'Region not found.';
  if (region.owner !== owner) return 'You do not hold that region.';
  const goldKey = owner === 'enemy' ? 'enemyGold' : 'gold';
  if ((s[goldKey] || 0) < 3) return 'Need 3 gold to recruit 2 troops.';
  s[goldKey] -= 3;
  region.troops += 2;
  pushLog(s, `${sideLabel(owner)} recruited 2 troops in ${region.name} (-3 gold).`);
  return null;
}

function binomialWeights(trials, p) {
  const clamped = Math.min(1, Math.max(0, p));
  let row = [1];
  for (let i = 0; i < trials; i++) {
    const next = new Array(row.length + 1).fill(0);
    for (let k = 0; k < row.length; k++) {
      next[k] += row[k] * (1 - clamped);
      next[k + 1] += row[k] * clamped;
    }
    row = next;
  }
  return row;
}

/**
 * Build the exact terrain-adjusted outcome distribution shared by forecast() and auto().
 */
function buildDistribution(o) {
  const n = Math.max(1, Math.floor(o?.n || 1));
  const d = Math.max(0, Math.floor(o?.d || 0));
  if (d === 0) {
    return [{ won: true, aLeft: n, dLeft: 0, aLost: 0, dLost: 0, prob: 1 }];
  }

  const { attack, defense } = strength({ n, d, terrain: o.terrain });
  const aSq = attack * attack;
  const dSq = defense * defense;
  const winProb = aSq / (aSq + dSq);
  const lossRate = defense / (attack + defense);

  const outcomes = [];

  // Winning branch: at least 1 attacker survives, all defenders fall.
  const maxWinLoss = Math.max(0, n - 1);
  const winWeights = binomialWeights(maxWinLoss, Math.min(0.85, Math.max(0.1, lossRate * 0.95)));
  for (let aLost = 0; aLost <= maxWinLoss; aLost++) {
    const prob = winProb * winWeights[aLost];
    if (prob > 0) {
      outcomes.push({
        won: true,
        aLeft: n - aLost,
        dLeft: 0,
        aLost,
        dLost: d,
        prob,
      });
    }
  }

  // Repelled branch: at least 1 attacker is lost and at least 1 defender survives;
  // when n >= 2, surviving attackers can retreat back to their origin.
  const loseProb = 1 - winProb;
  const extraLossTrials = Math.max(0, n - 1);
  const loseWeights = binomialWeights(extraLossTrials, Math.min(0.9, Math.max(0.35, 0.45 + lossRate * 0.4)));
  const defLossTrials = Math.max(0, d - 1);
  const defRate = attack / (attack + defense);
  const defWeights = binomialWeights(defLossTrials, Math.min(0.85, Math.max(0.15, defRate * 0.8)));

  for (let extra = 0; extra <= extraLossTrials; extra++) {
    const aLost = 1 + extra;
    const aLeft = n - aLost;
    for (let dLost = 0; dLost <= defLossTrials; dLost++) {
      const prob = loseProb * loseWeights[extra] * defWeights[dLost];
      if (prob > 0) {
        outcomes.push({
          won: false,
          aLeft,
          dLeft: d - dLost,
          aLost,
          dLost,
          prob,
        });
      }
    }
  }

  return outcomes;
}

function quantileLoss(outcomes, target) {
  const byLoss = new Map();
  for (const item of outcomes) {
    byLoss.set(item.aLost, (byLoss.get(item.aLost) || 0) + item.prob);
  }
  const sorted = [...byLoss.entries()].sort((a, b) => a[0] - b[0]);
  let acc = 0;
  for (const [loss, prob] of sorted) {
    acc += prob;
    if (acc >= target) return loss;
  }
  return sorted[sorted.length - 1]?.[0] ?? 0;
}

function terrainSummary(terrain) {
  const info = TERRAIN[terrain];
  if (!info) return '';
  const parts = [];
  if (info.atk) parts.push(`${info.atk > 0 ? '+' : ''}${info.atk} atk`);
  if (info.def) parts.push(`+${info.def} def`);
  if (!parts.length) return terrain;
  return `${parts.join(', ')} ${terrain}`;
}

/**
 * Derive odds, casualty range, and plain-language summary from the outcome distribution.
 */
function forecast(o) {
  const outcomes = buildDistribution(o);
  const odds = outcomes.reduce((sum, item) => sum + (item.won ? item.prob : 0), 0);
  const minLoss = quantileLoss(outcomes, 0.2);
  const maxLoss = Math.max(minLoss, quantileLoss(outcomes, 0.8));

  let verdict = 'unlikely win';
  if (odds >= 0.75) verdict = 'strong advantage';
  else if (odds >= 0.6) verdict = 'likely win';
  else if (odds >= 0.45) verdict = 'even fight';
  else if (odds >= 0.25) verdict = 'risky attack';

  const modText = terrainSummary(o?.terrain);
  const pct = Math.round(odds * 100);
  const text = `${o.n} vs ${o.d}${modText ? ` (${modText})` : ''} · ${pct}% · ${verdict}`;
  return { odds, minLoss, maxLoss, text };
}

function lostUnitTypes(startTroops, lostTroops) {
  if (lostTroops <= 0) return [];
  const groups = army(startTroops);
  const count = Math.min(groups.length, Math.max(1, Math.ceil((lostTroops / Math.max(1, startTroops)) * groups.length)));
  return groups.slice(-count).map((group) => group.type);
}

/**
 * Sample a single auto-resolve result from the terrain-adjusted distribution.
 */
function auto(o) {
  const outcomes = buildDistribution(o);
  const roll = Math.random();
  let acc = 0;
  let picked = outcomes[outcomes.length - 1];
  for (const item of outcomes) {
    acc += item.prob;
    if (roll <= acc) {
      picked = item;
      break;
    }
  }
  return {
    order: { ...o },
    mode: 'auto',
    won: picked.won,
    aLeft: picked.aLeft,
    dLeft: picked.dLeft,
    aLost: picked.aLost,
    dLost: picked.dLost,
    unitsLost: lostUnitTypes(o.n, picked.aLost),
    newOwner: picked.won ? o.side : o.against,
  };
}

/**
 * Apply an acknowledged battle result to state `s` once.
 * Transfers land only on victory and returns repelled survivors to origin.
 */
function apply(s, r) {
  if (!r || typeof r !== 'object' || !r.order) return 'Invalid battle result.';
  if (r._applied) return 'Result already applied.';
  const o = r.order;
  const fromRegion = findRegion(s, o.from);
  const toRegion = findRegion(s, o.to);
  if (!fromRegion || !toRegion) return 'Region not found.';
  if (fromRegion.owner !== o.side || fromRegion.troops < o.n + 1) {
    return 'Order is no longer valid.';
  }

  fromRegion.troops -= o.n;
  if (r.won) {
    toRegion.owner = r.newOwner || o.side;
    toRegion.troops = Math.max(1, r.aLeft);
    pushLog(s, `${sideLabel(o.side)} captured ${toRegion.name} (${toRegion.troops} left, lost ${r.aLost}).`);
  } else {
    const survivors = Math.max(0, r.aLeft);
    fromRegion.troops += survivors;
    toRegion.troops = Math.max(1, r.dLeft);
    pushLog(
      s,
      `${sideLabel(o.side)} repelled at ${toRegion.name} (${survivors} returned, ${toRegion.troops} defenders left).`,
    );
  }

  try {
    r._applied = true;
  } catch {
    // Ignore frozen result objects; troop count and owner checks above guard against replay.
  }

  if (ending(s)) s.phase = 'ended';
  return null;
}

/**
 * Settle turn economy for both sides, advance turn counter, and refresh briefing.
 */
function beginTurn(s) {
  if (!s || !Array.isArray(s.regions)) return 'Invalid state.';
  s.turn += 1;
  const playerEcon = economy(s, 'player');
  const enemyEcon = economy(s, 'enemy');
  s.gold = Math.max(0, s.gold + playerEcon.net);
  s.enemyGold = Math.max(0, s.enemyGold + enemyEcon.net);
  s.aiStep = 0;
  s.phase = ending(s) ? 'ended' : 'map';

  const sign = playerEcon.net >= 0 ? '+' : '';
  s.lastBrief = `Turn ${s.turn}: Income +${playerEcon.income}, upkeep -${playerEcon.upkeep} (${sign}${playerEcon.net} gold).`;
  pushLog(s, `Turn ${s.turn} began (${sign}${playerEcon.net} gold).`);
  return null;
}

function neighborsOf(s, regionId) {
  return s.regions.filter((region) => isAdjacent(region.id, regionId));
}

function pickAICard(s) {
  const hand = Array.isArray(s.enemyCards) ? s.enemyCards : [];
  const enemyRegions = s.regions.filter((region) => region.owner === 'enemy');
  const playerRegions = s.regions.filter((region) => region.owner === 'player');
  const frontline = enemyRegions
    .filter((region) => neighborsOf(s, region.id).some((n) => n.owner !== 'enemy'))
    .sort((a, b) => a.troops - b.troops);
  const targetOwn = frontline[0] || enemyRegions[0];

  for (const name of hand) {
    const card = CARDS[name];
    if (!card || (card.scope !== 'map' && card.scope !== 'both')) continue;
    if ((name === 'Conscript' || name === 'Rally') && targetOwn) {
      return { type: 'card', name, id: targetOwn.id };
    }
    if (name === 'Sabotage') {
      const targetEnemy = playerRegions.filter((r) => r.troops >= 1).sort((a, b) => b.troops - a.troops)[0];
      if (targetEnemy) return { type: 'card', name, id: targetEnemy.id };
    }
    if (name === 'Supply Cache' || name === 'Spoils' || name === 'Scouts') {
      return { type: 'card', name, id: targetOwn?.id };
    }
  }
  return null;
}

function pickAIRecruit(s) {
  if ((s.enemyGold || 0) < 3) return null;
  const enemyRegions = s.regions.filter((region) => region.owner === 'enemy');
  if (!enemyRegions.length) return null;
  const frontline = enemyRegions
    .filter((region) => neighborsOf(s, region.id).some((n) => n.owner !== 'enemy'))
    .sort((a, b) => a.troops - b.troops);
  const chosen = frontline[0] || enemyRegions.sort((a, b) => a.troops - b.troops)[0];
  return chosen ? { type: 'recruit', id: chosen.id } : null;
}

function pickAIMove(s) {
  const enemyRegions = s.regions.filter((region) => region.owner === 'enemy' && region.troops >= 3);
  for (const from of enemyRegions) {
    const fromFrontline = neighborsOf(s, from.id).some((n) => n.owner !== 'enemy');
    const candidates = neighborsOf(s, from.id)
      .filter((to) => to.owner === 'enemy')
      .filter((to) => {
        const toFrontline = neighborsOf(s, to.id).some((n) => n.owner !== 'enemy');
        return (!fromFrontline && toFrontline) || (toFrontline && to.troops + 1 < from.troops);
      })
      .sort((a, b) => a.troops - b.troops);
    if (!candidates.length) continue;
    const sendCount = fromFrontline ? Math.floor((from.troops - 1) / 2) : from.troops - 1;
    const o = order(s, from.id, candidates[0].id, sendCount);
    if (typeof o === 'object') return { type: 'move', order: o };
  }
  return null;
}

function pickAIAttack(s) {
  const enemyRegions = s.regions.filter((region) => region.owner === 'enemy' && region.troops >= 2);
  let best = null;
  for (const from of enemyRegions) {
    const sendCount = from.troops - 1;
    for (const to of neighborsOf(s, from.id)) {
      if (to.owner === 'enemy') continue;
      const o = order(s, from.id, to.id, sendCount);
      if (typeof o !== 'object') continue;
      const fc = forecast(o);
      const score = fc.odds + (to.capital ? 0.15 : 0) + (to.owner === 'neutral' ? 0.05 : 0);
      if (!best || score > best.score) best = { o, fc, score };
    }
  }
  if (!best || best.fc.odds < 0.35) return null;
  const mode = best.o.against === 'player' && (s.turn % 2 === 1 || best.o.n >= 4) ? 'battle' : 'auto';
  return { type: 'attack', order: best.o, mode };
}

/**
 * Advance the resumable AI step cursor and return the next action for the shell to execute.
 */
function nextAI(s) {
  if (!s || ending(s)) return { type: 'done' };
  const step = Number.isInteger(s.aiStep) ? s.aiStep : 0;

  if (step <= 0) {
    s.aiStep = 1;
    const cardAction = pickAICard(s);
    if (cardAction) return cardAction;
  }

  if (step <= 1) {
    s.aiStep = 2;
    const recruitAction = pickAIRecruit(s);
    if (recruitAction) return recruitAction;
  }

  if (step <= 2) {
    s.aiStep = 3;
    const moveAction = pickAIMove(s);
    if (moveAction) return moveAction;
  }

  if (step <= 3) {
    s.aiStep = 4;
    const attackAction = pickAIAttack(s);
    if (attackAction) return attackAction;
  }

  s.aiStep = 4;
  return { type: 'done' };
}

export { order, move, recruit, apply, beginTurn, nextAI, forecast, auto };
