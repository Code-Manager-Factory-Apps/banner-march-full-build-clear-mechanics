import { TERRAIN } from '../../shared/constants.js';
import { army } from '../../shared/state.js';
import {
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
} from './simulation.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const SIDE_COLORS = {
  player: '#287a94',
  enemy: '#c65c49',
  neutral: '#9c9b8c',
};

const TERRAIN_THREE_WORDS = {
  plains: 'Plains balanced field',
  mountain: 'Mountain def +2',
  forest: 'Forest ranged ×0.75',
  river: 'River atk −2',
};

function el(tag, attrs = {}, text = '') {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (text) node.textContent = text;
  return node;
}

function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  return node;
}

function unitEmblemPath(type) {
  switch (type) {
    case 'spear':
      return 'M0,-9 L3,-3 L1,-3 L1,8 L-1,8 L-1,-3 L-3,-3 Z';
    case 'cavalry':
      return 'M-6,6 L-4,-2 L1,-7 L6,-4 L3,0 L5,6 L1,6 L0,2 L-3,6 Z';
    case 'archer':
      return 'M-3,-8 Q5,0 -3,8 M-3,-8 L-3,8 M-5,0 L6,0 M4,-2 L6,0 L4,2';
    case 'siege':
      return 'M-7,4 L7,4 M-5,4 L-2,-5 L4,-5 L6,4 M-4,6 A2,2 0 1,0 0,6 M2,6 A2,2 0 1,0 6,6';
    default:
      return 'M-4,-4 L4,-4 L4,4 L-4,4 Z';
  }
}

function renderTerrainLayer(layer, terrainKey) {
  layer.replaceChildren();
  const bg = svgEl('rect', {
    x: 0,
    y: 0,
    width: FIELD_W,
    height: FIELD_H,
    fill: '#f0eadb',
  });
  layer.appendChild(bg);

  // Subtle parchment field grid & deployment lines
  layer.appendChild(svgEl('line', {
    x1: 24, y1: 105, x2: FIELD_W - 24, y2: 105,
    stroke: '#17272b', 'stroke-opacity': '0.12', 'stroke-dasharray': '4 5',
  }));
  layer.appendChild(svgEl('line', {
    x1: 24, y1: 210, x2: FIELD_W - 24, y2: 210,
    stroke: '#17272b', 'stroke-opacity': '0.18', 'stroke-dasharray': '6 4',
  }));
  layer.appendChild(svgEl('line', {
    x1: 24, y1: 315, x2: FIELD_W - 24, y2: 315,
    stroke: '#17272b', 'stroke-opacity': '0.12', 'stroke-dasharray': '4 5',
  }));

  if (terrainKey === 'mountain') {
    const peaks = [
      'M20,235 L70,150 L120,235 Z',
      'M95,245 L155,135 L215,245 Z',
      'M210,240 L270,145 L330,240 Z',
    ];
    for (const d of peaks) {
      layer.appendChild(svgEl('path', {
        d,
        fill: '#d8d0be',
        stroke: '#17272b',
        'stroke-opacity': '0.28',
        'stroke-width': '1.5',
      }));
    }
    const caps = [
      'M54,177 L70,150 L86,177 L77,172 L70,179 L63,172 Z',
      'M135,171 L155,135 L175,171 L164,165 L155,173 L146,165 Z',
      'M250,176 L270,145 L290,176 L280,170 L270,177 L260,170 Z',
    ];
    for (const d of caps) {
      layer.appendChild(svgEl('path', { d, fill: '#fffdf6', 'fill-opacity': '0.75' }));
    }
  } else if (terrainKey === 'forest') {
    const trees = [
      [52, 175, 18], [94, 215, 22], [148, 168, 17], [218, 226, 21],
      [272, 178, 20], [312, 220, 18], [176, 245, 16], [68, 252, 15],
    ];
    for (const [cx, cy, r] of trees) {
      layer.appendChild(svgEl('circle', {
        cx, cy, r,
        fill: '#7e9970',
        'fill-opacity': '0.32',
        stroke: '#17272b',
        'stroke-opacity': '0.24',
        'stroke-width': '1.2',
      }));
      layer.appendChild(svgEl('circle', {
        cx: cx - 3, cy: cy - 3, r: r * 0.55,
        fill: '#9ab389',
        'fill-opacity': '0.38',
      }));
    }
  } else if (terrainKey === 'river') {
    layer.appendChild(svgEl('path', {
      d: 'M-10,202 Q90,174 180,208 T370,198 L370,236 Q270,248 180,224 T-10,232 Z',
      fill: '#7ca7b8',
      'fill-opacity': '0.45',
      stroke: '#287a94',
      'stroke-opacity': '0.5',
      'stroke-width': '1.5',
    }));
    // Ford stepping stones
    for (const [sx, sy] of [[155, 214], [175, 218], [195, 216], [212, 220]]) {
      layer.appendChild(svgEl('ellipse', {
        cx: sx, cy: sy, rx: 8, ry: 5,
        fill: '#e6decb',
        stroke: '#17272b',
        'stroke-opacity': '0.35',
      }));
    }
  } else {
    // Plains rolling contour lines & grass tufts
    layer.appendChild(svgEl('path', {
      d: 'M15,195 Q95,180 180,195 T345,190',
      fill: 'none',
      stroke: '#17272b',
      'stroke-opacity': '0.14',
      'stroke-width': '1.4',
    }));
    layer.appendChild(svgEl('path', {
      d: 'M30,235 Q120,222 200,235 T335,230',
      fill: 'none',
      stroke: '#17272b',
      'stroke-opacity': '0.12',
      'stroke-width': '1.4',
    }));
    for (const [gx, gy] of [[68, 185], [142, 240], [235, 175], [295, 242]]) {
      layer.appendChild(svgEl('path', {
        d: `M${gx - 5},${gy} L${gx - 2},${gy - 6} M${gx},${gy} L${gx},${gy - 8} M${gx + 5},${gy} L${gx + 2},${gy - 6}`,
        stroke: '#5b724f',
        'stroke-opacity': '0.4',
        'stroke-width': '1.3',
        fill: 'none',
      }));
    }
  }
}

function create(o) {
  return createBattleState(o);
}

function step(b, seconds) {
  stepBattle(b, seconds);
}

/** Render an illustrated miniature preview of the battlefield and matchups. */
function thumbnail(root, o) {
  if (!root) return;
  const terrainKey = TERRAIN[o?.terrain] ? o.terrain : 'plains';
  const tInfo = TERRAIN[terrainKey];
  const atkSide = o?.side || 'player';
  const defSide = o?.against || (atkSide === 'enemy' ? 'player' : 'enemy');
  const pCount = atkSide === 'player' ? (o?.n ?? 0) : (o?.d ?? 0);
  const rCount = atkSide === 'player' ? (o?.d ?? 0) : (o?.n ?? 0);

  const pArmy = army(pCount);
  const rArmy = army(rCount);

  const wrap = el('div', { class: 'bm-thumb' });
  const head = el('div', { class: 'bm-thumb-head' });
  head.appendChild(el('span', { class: 'bm-thumb-terrain' }, `${tInfo.icon} ${TERRAIN_THREE_WORDS[terrainKey]}`));
  head.appendChild(el('span', { class: 'bm-thumb-matchup' }, 'Spear > Cav > Arch > Spear'));
  wrap.appendChild(head);

  const svg = svgEl('svg', {
    class: 'bm-thumb-svg',
    viewBox: '0 0 360 156',
    'aria-label': 'Card battlefield preview',
  });
  svg.appendChild(svgEl('rect', {
    x: 0, y: 0, width: 360, height: 156, rx: 10, fill: '#f0eadb', stroke: '#17272b', 'stroke-opacity': '0.25',
  }));
  svg.appendChild(svgEl('line', {
    x1: 16, y1: 78, x2: 344, y2: 78, stroke: '#17272b', 'stroke-opacity': '0.18', 'stroke-dasharray': '5 4',
  }));

  const pPositions = pArmy.map((u, i) => ({
    ...u,
    x: 180 + 82 * (i - (pArmy.length - 1) / 2),
    y: 120,
  }));
  const rPositions = rArmy.map((u, i) => ({
    ...u,
    x: 180 + 82 * (i - (rArmy.length - 1) / 2),
    y: 36,
  }));

  // Draw matchup annotation arrows where player counters rival
  for (const pu of pPositions) {
    for (const ru of rPositions) {
      if (matchupMultiplier(pu.type, ru.type) > 1) {
        svg.appendChild(svgEl('line', {
          x1: pu.x, y1: pu.y - 18, x2: ru.x, y2: ru.y + 18,
          stroke: '#287a94', 'stroke-width': '1.6', 'stroke-dasharray': '3 3', 'stroke-opacity': '0.75',
        }));
        const mx = (pu.x + ru.x) / 2;
        const my = (pu.y + ru.y) / 2;
        const pill = svgEl('rect', {
          x: mx - 16, y: my - 8, width: 32, height: 15, rx: 6, fill: '#e5b64f', stroke: '#17272b', 'stroke-width': '1',
        });
        const txt = svgEl('text', {
          x: mx, y: my + 3, 'text-anchor': 'middle', 'font-size': '9', 'font-weight': '700', fill: '#17272b',
        });
        txt.textContent = '+30%';
        svg.appendChild(pill);
        svg.appendChild(txt);
        break;
      }
    }
  }

  const drawMiniCard = (u, color) => {
    const g = svgEl('g', { transform: `translate(${u.x}, ${u.y})` });
    g.appendChild(svgEl('rect', {
      x: -28, y: -17, width: 56, height: 34, rx: 7, fill: '#fffdf6', stroke: color, 'stroke-width': '2',
    }));
    const icon = svgEl('path', {
      d: unitEmblemPath(u.type),
      fill: u.type === 'archer' || u.type === 'siege' ? 'none' : color,
      stroke: color,
      'stroke-width': '1.6',
      transform: 'translate(-12, 0) scale(0.9)',
    });
    g.appendChild(icon);
    const label = svgEl('text', {
      x: 11, y: 4, 'text-anchor': 'middle', 'font-size': '11', 'font-weight': '700', fill: '#17272b',
    });
    label.textContent = `${UNIT_STATS[u.type].label.slice(0, 3)} ${u.count}`;
    g.appendChild(label);
    svg.appendChild(g);
  };

  for (const ru of rPositions) drawMiniCard(ru, SIDE_COLORS[atkSide === 'player' ? defSide : atkSide]);
  for (const pu of pPositions) drawMiniCard(pu, SIDE_COLORS.player);

  wrap.appendChild(svg);
  root.replaceChildren(wrap);
}

/** Mount the live interactive battlefield, controls, legend, and RAF painter. */
function mount(root, b) {
  if (!root || !b) return () => {};

  const container = el('div', { class: 'bm-battle-wrap' });

  // 1. Scoreboard + Pause + 0.5x / 1x / 2x Speed Controls
  const bar = el('div', { class: 'bm-battle-bar' });
  const score = el('div', { class: 'bm-score' });
  const playerScoreEl = el('span', { class: 'bm-score-player' });
  const timerEl = el('span', { class: 'bm-score-timer' }, '00:00');
  const rivalScoreEl = el('span', { class: 'bm-score-rival' });
  score.append(playerScoreEl, timerEl, rivalScoreEl);

  const controls = el('div', { class: 'bm-controls' });
  const pauseBtn = el('button', {
    type: 'button',
    class: 'bm-btn bm-btn-pause',
    'data-action': 'pause',
  }, b.paused ? 'Resume' : 'Pause');

  const speedBtns = [0.5, 1, 2].map((spd) => el('button', {
    type: 'button',
    class: `bm-btn bm-btn-speed${b.speed === spd ? ' is-active' : ''}`,
    'data-speed': String(spd),
  }, `${spd}×`));

  controls.append(pauseBtn, ...speedBtns);
  bar.append(score, controls);

  // 2. Expandable Three-Word Legend Strip
  const terrain = terrainContext(b);
  const legendEntries = [
    {
      id: 'matchup',
      short: 'Spear > Cav > Arch',
      detail: 'Spears beat Cavalry, Cavalry beat Archers, Archers beat Spears (+30% damage).',
    },
    {
      id: 'flank',
      short: 'Opposite flank +25%',
      detail: 'Attacking an engaged enemy from another angle deals +25% flanking damage.',
    },
    {
      id: 'terrain',
      short: `${terrain.icon} ${TERRAIN_THREE_WORDS[terrain.key]}`,
      detail: terrain.text,
    },
  ];

  const legendWrap = el('div', { class: 'bm-legend' });
  const legendRow = el('div', { class: 'bm-legend-row' });
  const legendDetail = el('div', { class: 'bm-legend-detail', hidden: '' });
  let openLegendId = null;

  const legendButtons = legendEntries.map((entry) => {
    const btn = el('button', {
      type: 'button',
      class: 'bm-legend-pill',
      'data-legend': entry.id,
      'aria-expanded': 'false',
    }, entry.short);
    btn.addEventListener('click', () => {
      if (openLegendId === entry.id) {
        openLegendId = null;
        legendDetail.setAttribute('hidden', '');
        btn.setAttribute('aria-expanded', 'false');
        btn.classList.remove('is-open');
      } else {
        openLegendId = entry.id;
        for (const other of legendButtons) {
          other.setAttribute('aria-expanded', 'false');
          other.classList.remove('is-open');
        }
        btn.setAttribute('aria-expanded', 'true');
        btn.classList.add('is-open');
        legendDetail.textContent = entry.detail;
        legendDetail.removeAttribute('hidden');
      }
    });
    return btn;
  });
  legendRow.append(...legendButtons);
  legendWrap.append(legendRow, legendDetail);

  // 3. Visible Modifiers Strip
  const modsStrip = el('div', { class: 'bm-mods' });

  // 4. Live 360x420 SVG Field
  const fieldHost = root.id === 'field' ? root : el('div', { id: 'field' });
  fieldHost.classList.add('bm-field-host');
  fieldHost.setAttribute('data-logical-width', String(FIELD_W));
  fieldHost.setAttribute('data-logical-height', String(FIELD_H));

  const svg = svgEl('svg', {
    class: 'bm-field-svg',
    viewBox: `0 0 ${FIELD_W} ${FIELD_H}`,
    'aria-label': 'Live regiment battlefield',
  });

  const terrainLayer = svgEl('g', { class: 'bm-terrain-layer' });
  const dragLayer = svgEl('g', { class: 'bm-drag-layer' });
  const projLayer = svgEl('g', { class: 'bm-proj-layer' });
  const unitsLayer = svgEl('g', { class: 'bm-units-layer' });
  const fxLayer = svgEl('g', { class: 'bm-fx-layer' });
  svg.append(terrainLayer, dragLayer, projLayer, unitsLayer, fxLayer);
  renderTerrainLayer(terrainLayer, terrain.key);

  // 5. Timestamped Log
  const logBox = el('div', { class: 'bm-battle-log', 'aria-live': 'polite' });

  // Dragging state for player formations
  let dragState = null;

  function toLogicalPoint(clientX, clientY) {
    const rect = svg.getBoundingClientRect();
    if (!rect.width || !rect.height) return { x: 180, y: 210 };
    return {
      x: Math.max(16, Math.min(FIELD_W - 16, ((clientX - rect.left) / rect.width) * FIELD_W)),
      y: Math.max(16, Math.min(FIELD_H - 16, ((clientY - rect.top) / rect.height) * FIELD_H)),
    };
  }

  function findHoveredEnemy(pt) {
    let best = null;
    let bestD = 34;
    for (const u of b.units) {
      if (u.side === 'player' || u.hp <= 0) continue;
      const d = Math.hypot(u.x - pt.x, u.y - pt.y);
      if (d < bestD) {
        bestD = d;
        best = u;
      }
    }
    return best;
  }

  const onPointerDown = (e) => {
    if (b.result) return;
    const unitEl = e.target.closest?.('[data-unit]');
    const pt = toLogicalPoint(e.clientX, e.clientY);
    let unit = unitEl ? b.units.find((u) => u.id === unitEl.getAttribute('data-unit')) : null;
    if (!unit) {
      unit = b.units.find((u) => u.side === 'player' && u.hp > 0 && !u.routed && Math.hypot(u.x - pt.x, u.y - pt.y) <= 28);
    }
    if (!unit || unit.side !== 'player' || unit.hp <= 0 || unit.routed) return;
    dragState = {
      unitId: unit.id,
      pointerId: e.pointerId,
      x: pt.x,
      y: pt.y,
    };
    try { svg.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    e.preventDefault();
  };

  const onPointerMove = (e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const pt = toLogicalPoint(e.clientX, e.clientY);
    dragState.x = pt.x;
    dragState.y = pt.y;
  };

  const onPointerUp = (e) => {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    const unit = b.units.find((u) => u.id === dragState.unitId);
    const pt = toLogicalPoint(e.clientX, e.clientY);
    if (unit && unit.hp > 0 && !unit.routed) {
      const hoveredEnemy = findHoveredEnemy(pt);
      if (hoveredEnemy) {
        unit.target = hoveredEnemy.id;
        unit.rallyX = null;
        unit.rallyY = null;
        addLog(b, `Player ${UNIT_STATS[unit.type].label} targets ${UNIT_STATS[hoveredEnemy.type].label}.`);
      } else {
        unit.rallyX = pt.x;
        unit.rallyY = pt.y;
        addLog(b, `Player ${UNIT_STATS[unit.type].label} maneuvers to flank.`);
      }
    }
    dragState = null;
    try { svg.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
  };

  svg.addEventListener('pointerdown', onPointerDown);
  svg.addEventListener('pointermove', onPointerMove);
  svg.addEventListener('pointerup', onPointerUp);
  svg.addEventListener('pointercancel', onPointerUp);

  pauseBtn.addEventListener('click', () => {
    b.paused = !b.paused;
    pauseBtn.textContent = b.paused ? 'Resume' : 'Pause';
    pauseBtn.classList.toggle('is-paused', b.paused);
  });

  for (const btn of speedBtns) {
    btn.addEventListener('click', () => {
      const spd = Number(btn.getAttribute('data-speed'));
      b.speed = spd;
      for (const other of speedBtns) {
        other.classList.toggle('is-active', Number(other.getAttribute('data-speed')) === spd);
      }
    });
  }

  // Unit DOM cache for smooth updates
  const unitNodes = new Map();
  let lastLogSig = '';

  function paint() {
    const tCtx = terrainContext(b);
    const str = battleStrength(b);
    const playerTotal = b.units.filter((u) => u.side === 'player').reduce((s, u) => s + u.count, 0);
    const rivalTotal = b.units.filter((u) => u.side !== 'player').reduce((s, u) => s + u.count, 0);

    playerScoreEl.textContent = `You ${playerTotal}`;
    timerEl.textContent = formatTime(b.elapsed);
    rivalScoreEl.textContent = `Rival ${rivalTotal}`;

    pauseBtn.textContent = b.paused ? 'Resume' : 'Pause';
    pauseBtn.classList.toggle('is-paused', b.paused);

    // Visible modifiers strip
    const hasMatchup = b.units.some((u) => u.hp > 0 && u.matchupBonus);
    const hasFlank = b.units.some((u) => u.hp > 0 && u.flankBonus);
    const modParts = [
      `${tCtx.icon} ${tCtx.bypassed ? 'Terrain bypassed' : TERRAIN_THREE_WORDS[tCtx.key]}`,
      `Atk ${str.attack} vs Def ${str.defense}`,
    ];
    if (b.mods?.attack) modParts.push(`Card Atk +${b.mods.attack}`);
    if (b.mods?.defense) modParts.push(`Card Def +${b.mods.defense}`);
    if (hasMatchup) modParts.push('Matchup +30%');
    if (hasFlank) modParts.push('Flank +25%');

    modsStrip.replaceChildren(...modParts.map((txt) => el('span', { class: 'bm-mod-tag' }, txt)));

    // Drag overlay
    dragLayer.replaceChildren();
    if (dragState) {
      const unit = b.units.find((u) => u.id === dragState.unitId);
      if (unit && unit.hp > 0) {
        dragLayer.appendChild(svgEl('line', {
          x1: unit.x, y1: unit.y, x2: dragState.x, y2: dragState.y,
          stroke: '#287a94', 'stroke-width': '2', 'stroke-dasharray': '5 4',
        }));
        dragLayer.appendChild(svgEl('circle', {
          cx: dragState.x, cy: dragState.y, r: 16,
          fill: '#287a94', 'fill-opacity': '0.18', stroke: '#287a94', 'stroke-width': '1.6',
        }));
        const hovered = findHoveredEnemy(dragState);
        if (hovered) {
          dragLayer.appendChild(svgEl('circle', {
            cx: hovered.x, cy: hovered.y, r: 24,
            fill: 'none', stroke: '#e5b64f', 'stroke-width': '2.5',
          }));
        }
      }
    }

    // Units
    for (const u of b.units) {
      let node = unitNodes.get(u.id);
      if (!node) {
        const g = svgEl('g', {
          'data-unit': u.id,
          'data-side': u.side,
          'data-type': u.type,
          class: `bm-unit bm-unit-${u.side}`,
        });
        const hit = svgEl('circle', { cx: 0, cy: 0, r: 24, fill: 'transparent' });
        const body = svgEl('rect', {
          x: -18, y: -15, width: 36, height: 28, rx: 7,
          fill: '#fffdf6', stroke: SIDE_COLORS[u.side] || '#9c9b8c', 'stroke-width': '2.4',
        });
        const emblem = svgEl('path', {
          d: unitEmblemPath(u.type),
          fill: u.type === 'archer' || u.type === 'siege' ? 'none' : (SIDE_COLORS[u.side] || '#9c9b8c'),
          stroke: SIDE_COLORS[u.side] || '#9c9b8c',
          'stroke-width': '1.6',
          transform: 'translate(-5, -2) scale(0.9)',
        });
        const countTxt = svgEl('text', {
          x: 9, y: 2, 'text-anchor': 'middle', 'font-size': '11', 'font-weight': '700', fill: '#17272b',
        });
        const hpBg = svgEl('rect', {
          x: -16, y: 15, width: 32, height: 4, rx: 2, fill: '#d6cfc0',
        });
        const hpFill = svgEl('rect', {
          x: -16, y: 15, width: 32, height: 4, rx: 2, fill: SIDE_COLORS[u.side] || '#9c9b8c',
        });
        const badge = svgEl('text', {
          x: 0, y: -20, 'text-anchor': 'middle', 'font-size': '9', 'font-weight': '700', fill: '#17272b',
        });

        g.append(hit, body, emblem, countTxt, hpBg, hpFill, badge);
        unitsLayer.appendChild(g);
        node = { g, body, countTxt, hpFill, badge };
        unitNodes.set(u.id, node);
      }

      node.g.setAttribute('transform', `translate(${u.x.toFixed(1)}, ${u.y.toFixed(1)})`);
      node.g.setAttribute('data-count', String(u.count));
      node.g.style.opacity = u.hp <= 0 ? '0.18' : (u.routed ? '0.68' : '1');

      const hpRatio = u.maxHp > 0 ? Math.max(0, u.hp / u.maxHp) : 0;
      node.hpFill.setAttribute('width', (32 * hpRatio).toFixed(1));
      node.countTxt.textContent = String(u.count);

      const recentlyHit = b.elapsed - u.lastHitAt < 0.16;
      node.body.setAttribute('fill', recentlyHit ? '#fde6df' : '#fffdf6');

      if (u.routed) {
        node.badge.textContent = 'ROUT';
        node.badge.setAttribute('fill', '#c65c49');
      } else if (u.flankBonus) {
        node.badge.textContent = 'FLANK +25%';
        node.badge.setAttribute('fill', '#9a6b00');
      } else if (u.matchupBonus) {
        node.badge.textContent = '+30%';
        node.badge.setAttribute('fill', '#287a94');
      } else {
        node.badge.textContent = '';
      }
    }

    // Projectiles (arrows & siege bolts)
    projLayer.replaceChildren();
    for (const p of b.projectiles) {
      const px = p.startX + (p.endX - p.startX) * p.progress;
      const py = p.startY + (p.endY - p.startY) * p.progress;
      const angle = (Math.atan2(p.endY - p.startY, p.endX - p.startX) * 180) / Math.PI;
      const g = svgEl('g', { transform: `translate(${px.toFixed(1)}, ${py.toFixed(1)}) rotate(${angle.toFixed(1)})` });
      if (p.kind === 'bolt') {
        g.appendChild(svgEl('circle', { r: 3.5, fill: '#17272b' }));
      } else {
        g.appendChild(svgEl('line', {
          x1: -6, y1: 0, x2: 6, y2: 0,
          stroke: '#17272b', 'stroke-width': '1.6',
        }));
      }
      projLayer.appendChild(g);
    }

    // Floating combat effects
    fxLayer.replaceChildren();
    for (const fx of b.effects) {
      const t = svgEl('text', {
        x: fx.x.toFixed(1),
        y: fx.y.toFixed(1),
        'text-anchor': 'middle',
        'font-size': '10',
        'font-weight': '700',
        fill: fx.tone === 'danger' ? '#c65c49' : (fx.tone === 'gold' ? '#9a6b00' : '#287a94'),
        opacity: Math.max(0, fx.ttl / fx.maxTtl).toFixed(2),
      });
      t.textContent = fx.text;
      fxLayer.appendChild(t);
    }

    // Timestamped log
    const logSig = `${b.log.length}:${b.log[0] || ''}`;
    if (logSig !== lastLogSig) {
      lastLogSig = logSig;
      logBox.replaceChildren(
        ...b.log.slice(0, 8).map((line) => el('div', { class: 'bm-log-line' }, line))
      );
    }
  }

  container.append(bar, legendWrap, modsStrip);
  if (root.id === 'field') {
    fieldHost.replaceChildren(container, svg, logBox);
  } else {
    fieldHost.replaceChildren(svg);
    container.append(fieldHost, logBox);
    root.replaceChildren(container);
  }

  let rafId = 0;
  let active = true;
  const frame = () => {
    if (!active) return;
    paint();
    rafId = requestAnimationFrame(frame);
  };
  paint();
  rafId = requestAnimationFrame(frame);

  return () => {
    active = false;
    cancelAnimationFrame(rafId);
    svg.removeEventListener('pointerdown', onPointerDown);
    svg.removeEventListener('pointermove', onPointerMove);
    svg.removeEventListener('pointerup', onPointerUp);
    svg.removeEventListener('pointercancel', onPointerUp);
  };
}

export { create, mount, step, thumbnail };
