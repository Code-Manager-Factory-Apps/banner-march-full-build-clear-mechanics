const REGIONS = [
  { id: 0, name: 'Northwatch', terrain: 'mountain', income: 4, troops: 6, owner: 'player', capital: true },
  { id: 1, name: 'Pineglass', terrain: 'forest', income: 3, troops: 2, owner: 'player', capital: false },
  { id: 2, name: 'Sunmead', terrain: 'plains', income: 4, troops: 4, owner: 'player', capital: false },
  { id: 3, name: 'Stonewake', terrain: 'mountain', income: 4, troops: 3, owner: 'player', capital: false },
  { id: 4, name: 'Cinderpass', terrain: 'river', income: 3, troops: 2, owner: 'neutral', capital: false },
  { id: 5, name: 'Redfen', terrain: 'forest', income: 4, troops: 2, owner: 'enemy', capital: false },
  { id: 6, name: 'Lowmere', terrain: 'plains', income: 3, troops: 3, owner: 'neutral', capital: false },
  { id: 7, name: 'Greybarrow', terrain: 'mountain', income: 2, troops: 1, owner: 'neutral', capital: false },
  { id: 8, name: 'Ashford', terrain: 'river', income: 3, troops: 2, owner: 'enemy', capital: false },
  { id: 9, name: 'Rillmarket', terrain: 'plains', income: 3, troops: 2, owner: 'enemy', capital: false },
  { id: 10, name: 'Ember Crown', terrain: 'plains', income: 4, troops: 5, owner: 'enemy', capital: true },
];

const POS = [
  [180, 58], [92, 122], [268, 126], [176, 174], [75, 230], [278, 238],
  [170, 286], [71, 352], [268, 357], [170, 425], [170, 510],
];

const EDGES = [
  [0, 1], [0, 2], [0, 3], [1, 3], [1, 4], [2, 3], [2, 5], [3, 4], [3, 5], [3, 6],
  [4, 6], [4, 7], [5, 6], [5, 8], [6, 7], [6, 8], [6, 9], [7, 9], [8, 9], [9, 10],
];

const TERRAIN = {
  plains: { icon: '✳', text: 'Plains: no combat modifier; speed ×1.', atk: 0, def: 0, speed: 1, ranged: 1 },
  mountain: { icon: '▲', text: 'Mountain: defenders gain +2 strength; speed ×1.', atk: 0, def: 2, speed: 1, ranged: 1 },
  forest: { icon: '♣', text: 'Forest: defenders gain +1 strength; incoming ranged damage ×0.75.', atk: 0, def: 1, speed: 1, ranged: 0.75 },
  river: { icon: '≈', text: 'River: attackers lose 2 strength and attack speed ×0.8.', atk: -2, def: 0, speed: 0.8, ranged: 1 },
};

const CARDS = {
  'War Cry': { icon: '⚑', effect: 'Attack strength +2 this battle.', scope: 'battle' },
  'Stone Guard': { icon: '⬟', effect: 'Defence strength +2 this battle.', scope: 'battle' },
  Sabotage: { icon: '✦', effect: 'Target enemy loses 3 troops.', scope: 'map' },
  Conscript: { icon: '＋', effect: 'Target owned region gains 2 troops.', scope: 'map' },
  'Ford Map': { icon: '≈', effect: 'Cancel the river penalty for this attack.', scope: 'battle' },
  Ambush: { icon: '♣', effect: 'Forest defenders lose 2 strength this battle.', scope: 'battle' },
  'High Pass': { icon: '▲', effect: 'Ignore mountain defence this battle.', scope: 'battle' },
  Spoils: { icon: '◈', effect: 'Gain 3 gold from the rival.', scope: 'map' },
  Scouts: { icon: '⌖', effect: 'Draw one extra surprise card.', scope: 'map' },
  Rally: { icon: '♥', effect: 'Target owned region gains 2 troops.', scope: 'map' },
  'Flank Signal': { icon: '⇢', effect: 'Gain +2 attack strength in battle.', scope: 'battle' },
  'Supply Cache': { icon: '▣', effect: 'Gain 4 gold immediately.', scope: 'map' },
};

export { REGIONS, POS, EDGES, TERRAIN, CARDS };
