import { REGIONS, TERRAIN } from './constants.js';

const SAVE_KEY = 'bannerMarchSave';
const OWNERS = new Set(['player', 'enemy', 'neutral']);
const UNIT_TYPES = ['spear', 'cavalry', 'archer', 'siege'];

function fresh() {
  return {
    phase: 'map', turn: 1, gold: 18, enemyGold: 12,
    regions: REGIONS.map((region) => ({ ...region })),
    cards: ['Conscript', 'War Cry', 'Supply Cache'],
    enemyCards: ['Conscript', 'War Cry', 'Supply Cache'],
    selected: null, log: [], lastBrief: 'Income +8 net · New orders ready.', coach: 0, aiStep: 0,
  };
}

function number(value, fallback, min, max = Number.MAX_SAFE_INTEGER) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, Math.floor(parsed))) : fallback;
}

function cardNames(value) {
  if (!Array.isArray(value)) return [];
  return value.map((card) => {
    if (typeof card === 'string') return card;
    if (card && typeof card === 'object' && typeof card.name === 'string') return card.name;
    return null;
  }).filter((name) => name && name.length <= 80);
}

function validSnapshot(raw) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.regions)) return null;
  const byId = new Map(raw.regions.map((region, index) => [
    Number.isInteger(region?.id) ? region.id : index,
    region,
  ]));
  if (REGIONS.some((region) => !byId.has(region.id))) return null;
  const regions = REGIONS.map((base) => {
    const saved = byId.get(base.id);
    if (!saved || typeof saved !== 'object' || (saved.name && saved.name !== base.name)) return null;
    return {
      ...base,
      terrain: TERRAIN[saved.terrain] ? saved.terrain : base.terrain,
      income: number(saved.income, base.income, 0, 999),
      troops: number(saved.troops, base.troops, 0, 9999),
      owner: OWNERS.has(saved.owner) ? saved.owner : base.owner,
      capital: base.capital,
    };
  });
  if (regions.some((region) => region === null)) return null;
  const phases = new Set(['map', 'battle', 'result', 'ai', 'ended']);
  const selected = Number.isInteger(raw.selected) && regions.some((region) => region.id === raw.selected)
    ? raw.selected : null;
  return {
    phase: phases.has(raw.phase) ? raw.phase : 'map',
    turn: number(raw.turn, 1, 1, 999999),
    gold: number(raw.gold, 0, 0, 999999),
    enemyGold: number(raw.enemyGold, 12, 0, 999999),
    regions,
    cards: cardNames(raw.cards).slice(0, 5),
    enemyCards: cardNames(raw.enemyCards).slice(0, 5),
    selected,
    log: Array.isArray(raw.log) ? raw.log.filter((line) => typeof line === 'string').slice(0, 100) : [],
    lastBrief: typeof raw.lastBrief === 'string' ? raw.lastBrief.slice(0, 500) : '',
    coach: number(raw.coach, 0, 0, 3),
    aiStep: number(raw.aiStep, 0, 0, 999999),
  };
}

function load() {
  try {
    const raw = globalThis.localStorage?.getItem(SAVE_KEY);
    if (!raw) return fresh();
    const snapshot = validSnapshot(JSON.parse(raw));
    return snapshot || fresh();
  } catch {
    return fresh();
  }
}

function save(s) {
  const snapshot = validSnapshot(s);
  if (!snapshot) return false;
  try {
    globalThis.localStorage?.setItem(SAVE_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

function economy(s, side = 'player') {
  const owner = side === 'enemy' ? 'enemy' : 'player';
  const held = s.regions.filter((region) => region.owner === owner);
  const income = held.reduce((sum, region) => sum + region.income, 0);
  const upkeep = held.reduce((sum, region) => sum + Math.ceil(region.troops / 4), 0)
    + (held.length > 0 ? 2 : 0);
  const bonus = 0;
  return { income, upkeep, bonus, net: income + bonus - upkeep };
}

function army(n) {
  const total = number(n, 0, 0, 9999);
  if (!total) return [];
  const groups = Math.min(4, Math.ceil(total / 2));
  const base = Math.floor(total / groups);
  const remainder = total % groups;
  return Array.from({ length: groups }, (_, index) => ({
    type: UNIT_TYPES[index], count: base + (index < remainder ? 1 : 0),
  }));
}

function strength(order, mods = {}) {
  const terrain = mods.ignoreTerrain ? null : TERRAIN[order.terrain];
  return {
    attack: Math.max(1, number(order.n, 0, 0) + (terrain?.atk || 0) + (Number(mods.attack) || 0)),
    defense: Math.max(1, number(order.d, 0, 0) + (terrain?.def || 0) + (Number(mods.defense) || 0)),
  };
}

function ending(s) {
  if (s.regions.every((region) => region.owner !== 'player')) return 'lose';
  const originalRivalCapitals = REGIONS.filter((region) => region.capital && region.owner === 'enemy');
  if (s.regions.every((region) => region.owner !== 'enemy')
    || originalRivalCapitals.every((capital) => s.regions[capital.id]?.owner === 'player')) return 'win';
  return null;
}

export { fresh, load, save, economy, army, strength, ending };
