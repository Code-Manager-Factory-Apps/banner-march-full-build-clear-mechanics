import { EDGES, TERRAIN } from '../../shared/constants.js';
import { economy, strength } from '../../shared/state.js';
import { send } from '../../shared/events.js';
import { forecast, order } from '../campaign/index.js';
import { dialog } from './dialogs.js';

let howExpanded = false;
let marchCount = 1;
let lastSelectedId = null;

function el(tag, attrs = {}, text = '') {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (text) node.textContent = text;
  return node;
}

function ownerLabel(owner) {
  if (owner === 'player') return 'Your banner';
  if (owner === 'enemy') return 'Rival banner';
  return 'Neutral';
}

function adjacentRegions(s, regionId) {
  const ids = new Set();
  for (const [a, b] of EDGES) {
    if (a === regionId) ids.add(b);
    else if (b === regionId) ids.add(a);
  }
  return (s.regions || []).filter((r) => ids.has(r.id));
}

function buildHud(s, econ) {
  const hud = el('section', { id: 'hud', class: 'ui-panel ui-hud' });
  const sign = econ.net >= 0 ? '+' : '';

  const topRow = el('div', { class: 'ui-hud-row' });
  topRow.append(
    el('span', { class: 'ui-pill ui-pill-turn' }, `Turn ${s.turn}`),
    el('span', { class: 'ui-pill ui-pill-gold' }, `Gold ${s.gold} · ${sign}${econ.net}/turn net`)
  );

  const breakdown = el(
    'div',
    { class: 'ui-hud-break' },
    `Income +${econ.income} · upkeep −${econ.upkeep}${econ.bonus ? ` · bonus +${econ.bonus}` : ''}`
  );

  const brief = el(
    'div',
    { class: 'ui-hud-brief' },
    s.lastBrief || `Income ${sign}${econ.net} net · New orders ready.`
  );

  hud.append(topRow, breakdown, brief);
  return hud;
}

function buildHowStrip() {
  const how = el('section', { id: 'how', class: 'ui-panel ui-how' });

  const toggle = el('button', {
    type: 'button',
    class: 'ui-how-toggle',
    'aria-expanded': howExpanded ? 'true' : 'false',
  });

  const lines = el('div', { class: 'ui-how-lines' });
  lines.append(
    el('span', { class: 'ui-how-line' }, '⚑ Tap to select'),
    el('span', { class: 'ui-how-line' }, '⇢ Drag to march'),
    el('span', { class: 'ui-how-line' }, '◈ Gold gives soldiers each turn')
  );

  const hint = el('span', { class: 'ui-how-hint' }, howExpanded ? 'Hide rules ▲' : 'Full rules ▼');
  toggle.append(lines, hint);

  const sheet = el('div', { class: 'ui-how-sheet' });
  if (!howExpanded) sheet.hidden = true;

  sheet.append(
    el('h4', { class: 'ui-how-title' }, 'Field rules & terrain'),
    el('p', { class: 'ui-how-copy' }, 'Claim every rival capital to win. You lose if your last region falls. Always leave at least 1 troop behind when marching.'),
    el('p', { class: 'ui-how-copy' }, 'Economy: collect regional income minus upkeep (ceil(troops/4) per region + 2 command cost). Recruit spends 3 gold for 2 troops.'),
    el('p', { class: 'ui-how-copy' }, 'Card Battle: Spear > Cavalry > Archer > Spear (+30%). Flanking from two sides adds +25%. Results apply only after you press Continue.')
  );

  const terrainList = el('ul', { class: 'ui-terrain-list' });
  for (const [key, info] of Object.entries(TERRAIN)) {
    const name = key.charAt(0).toUpperCase() + key.slice(1);
    terrainList.append(el('li', {}, `${info.icon} ${name} — ${info.text}`));
  }

  const replayCoachBtn = el('button', {
    type: 'button',
    class: 'ui-btn ui-btn-sm',
    'data-action': 'coach',
  }, 'Show me how (3-step guide)');
  replayCoachBtn.addEventListener('click', () => {
    send('intent', { action: 'coach', n: 0 });
  });

  sheet.append(terrainList, replayCoachBtn);

  toggle.addEventListener('click', () => {
    howExpanded = !howExpanded;
    toggle.setAttribute('aria-expanded', howExpanded ? 'true' : 'false');
    hint.textContent = howExpanded ? 'Hide rules ▲' : 'Full rules ▼';
    sheet.hidden = !howExpanded;
  });

  how.append(toggle, sheet);
  return how;
}

function buildRegionPanel(s) {
  const panel = el('section', { id: 'region', class: 'ui-panel ui-region' });
  const heading = el('h3', { class: 'ui-panel-title' }, 'Command');
  panel.append(heading);

  const region = s.selected !== null && s.selected !== undefined
    ? (s.regions || []).find((r) => r.id === s.selected) || null
    : null;

  if (region?.id !== lastSelectedId) {
    lastSelectedId = region ? region.id : null;
    marchCount = region && region.owner === 'player'
      ? Math.max(1, Math.min(marchCount, Math.max(1, region.troops - 1)))
      : 1;
  }

  const infoBox = el('div', { class: 'ui-region-info' });
  const forecastBox = el('div', { class: 'ui-region-forecast' });
  const countRow = el('div', { class: 'ui-count-row' });

  const minusBtn = el('button', {
    type: 'button',
    class: 'ui-step-btn',
    id: 'minusBtn',
    'aria-label': 'Decrease marching troops',
  }, '−');
  const countOut = el('output', { class: 'ui-step-out', id: 'marchCount' }, String(marchCount));
  const plusBtn = el('button', {
    type: 'button',
    class: 'ui-step-btn',
    id: 'plusBtn',
    'aria-label': 'Increase marching troops',
  }, '+');
  const countLabel = el('span', { class: 'ui-muted' }, 'troops to march');
  countRow.append(minusBtn, countOut, plusBtn, countLabel);

  const btnRow = el('div', { class: 'ui-btn-row' });
  const moveBtn = el('button', {
    type: 'button',
    class: 'ui-btn',
    id: 'moveBtn',
    'data-action': 'move',
  });
  const attackBtn = el('button', {
    type: 'button',
    class: 'ui-btn ui-btn-danger',
    id: 'attackBtn',
    'data-action': 'attack',
  });
  btnRow.append(moveBtn, attackBtn);

  const recruitBtn = el('button', {
    type: 'button',
    class: 'ui-btn ui-btn-primary ui-btn-recruit',
    id: 'recruit',
    'data-action': 'recruit',
  }, 'Recruit — 3 gold for 2 troops');

  if (!region) {
    infoBox.append(el('div', { class: 'ui-muted' }, 'Tap one of your regions on the map to issue orders.'));
    minusBtn.disabled = true;
    plusBtn.disabled = true;
    moveBtn.textContent = 'Move — select a region';
    moveBtn.disabled = true;
    attackBtn.textContent = 'Attack — select a region';
    attackBtn.disabled = true;
    recruitBtn.disabled = true;
    panel.append(infoBox, countRow, btnRow, recruitBtn);
    return panel;
  }

  const terrain = TERRAIN[region.terrain] || TERRAIN.plains;
  const terrainName = region.terrain.charAt(0).toUpperCase() + region.terrain.slice(1);

  infoBox.append(
    el('div', { class: 'ui-region-name' }, `${region.capital ? '♔ ' : ''}${region.name}`),
    el('div', { class: 'ui-region-meta' }, `${ownerLabel(region.owner)} · ${region.troops} troops · +${region.income} gold/turn`),
    el('div', { class: 'ui-region-terrain' }, `${terrain.icon} ${terrainName} — ${terrain.text}`)
  );

  if (region.owner !== 'player') {
    minusBtn.disabled = true;
    plusBtn.disabled = true;
    moveBtn.textContent = 'Move — select your region';
    moveBtn.disabled = true;
    attackBtn.textContent = 'Attack — select your region';
    attackBtn.disabled = true;
    recruitBtn.disabled = true;
    panel.append(infoBox, countRow, btnRow, recruitBtn);
    return panel;
  }

  const maxSend = Math.max(1, region.troops - 1);
  marchCount = Math.max(1, Math.min(maxSend, marchCount));

  const neighbors = adjacentRegions(s, region.id);
  const allies = neighbors.filter((n) => n.owner === 'player');
  const foes = neighbors.filter((n) => n.owner !== 'player');
  const canSend = region.troops > 1;

  function syncControls() {
    countOut.textContent = String(marchCount);
    minusBtn.disabled = !canSend || marchCount <= 1;
    plusBtn.disabled = !canSend || marchCount >= maxSend;

    if (allies.length && canSend) {
      moveBtn.disabled = false;
      moveBtn.textContent = `Move ${marchCount} to ${allies[0].name}`;
    } else {
      moveBtn.disabled = true;
      moveBtn.textContent = canSend ? 'Move — no adjacent ally' : 'Move — need 2+ troops';
    }

    if (foes.length && canSend) {
      const target = foes[0];
      const o = order(s, region.id, target.id, marchCount);
      attackBtn.disabled = false;
      attackBtn.textContent = `Attack ${target.name} (${marchCount} vs ${target.troops})`;
      if (typeof o === 'object') {
        const fc = forecast(o);
        const str = strength(o);
        forecastBox.textContent = `Preview vs ${target.name}: ${fc.text} · ${str.attack} atk vs ${str.defense} def`;
        forecastBox.hidden = false;
      } else {
        forecastBox.hidden = true;
      }
    } else {
      attackBtn.disabled = true;
      attackBtn.textContent = canSend ? 'Attack — no adjacent foe' : 'Attack — need 2+ troops';
      forecastBox.hidden = true;
    }

    recruitBtn.disabled = s.gold < 3;
  }

  minusBtn.addEventListener('click', () => {
    if (marchCount <= 1) return;
    marchCount -= 1;
    syncControls();
    send('intent', { action: 'count', id: region.id, n: marchCount });
  });

  plusBtn.addEventListener('click', () => {
    if (marchCount >= maxSend) return;
    marchCount += 1;
    syncControls();
    send('intent', { action: 'count', id: region.id, n: marchCount });
  });

  moveBtn.addEventListener('click', () => {
    send('intent', { action: 'move', id: region.id, n: marchCount });
  });

  attackBtn.addEventListener('click', () => {
    send('intent', { action: 'attack', id: region.id, n: marchCount });
  });

  recruitBtn.addEventListener('click', () => {
    send('intent', { action: 'recruit', id: region.id });
  });

  syncControls();
  panel.append(infoBox, forecastBox, countRow, btnRow, recruitBtn);
  return panel;
}

function buildLog(s) {
  const wrap = el('section', { id: 'log', class: 'ui-panel ui-log' });
  wrap.append(el('h3', { class: 'ui-panel-title' }, 'Campaign log'));
  const list = el('div', { class: 'ui-log-list', 'aria-live': 'polite' });
  const entries = Array.isArray(s.log) ? s.log : [];
  if (!entries.length) {
    list.append(el('div', { class: 'ui-log-empty ui-muted' }, 'No orders logged yet.'));
  } else {
    for (const line of entries.slice(0, 20)) {
      list.append(el('div', { class: 'ui-log-item' }, line));
    }
  }
  wrap.append(list);
  return wrap;
}

function buildStickyBar(s, econ) {
  const bar = el('div', { class: 'ui-sticky' });
  const sign = econ.net >= 0 ? '+' : '';
  const summary = el('div', { class: 'ui-sticky-meta' });
  summary.append(
    el('strong', {}, `Turn ${s.turn} · Gold ${s.gold}`),
    el('span', {}, `Net ${sign}${econ.net}/turn`)
  );

  const endTurnBtn = el('button', {
    type: 'button',
    class: 'ui-btn ui-btn-gold',
    id: 'endTurn',
    'data-action': 'endTurn',
  }, `End Turn — collect ${sign}${econ.net} gold`);

  endTurnBtn.addEventListener('click', () => {
    send('intent', { action: 'endTurn' });
  });

  bar.append(summary, endTurnBtn);
  return bar;
}

/**
 * Render the persistent command UI inside `#ui` (`root`).
 */
function show(root, s, b = null, r = null) {
  if (!root || !s) return;
  const econ = economy(s, 'player');
  const hud = buildHud(s, econ);
  const how = buildHowStrip();
  const region = buildRegionPanel(s);
  const log = buildLog(s);
  const sticky = buildStickyBar(s, econ);
  root.replaceChildren(hud, how, region, log, sticky);
}

function coachTarget(step) {
  if (step === 0) {
    return document.querySelector('#map .province-shape.owner-player')
      || document.querySelector('#map [data-region="0"]')
      || document.querySelector('#map [data-region]');
  }
  if (step === 1) {
    return document.querySelector('#map .army-token')
      || document.querySelector('#moveBtn')
      || document.querySelector('#attackBtn');
  }
  if (step === 2) {
    return document.querySelector('#endTurn');
  }
  return null;
}

/**
 * Render the 3-step non-blocking coach spotlight (`step` 0..2; >=3 clears).
 */
function coach(root, step) {
  if (!root) return;
  if (step === null || step === undefined || step < 0 || step >= 3) {
    root.replaceChildren();
    root.classList.remove('is-active');
    return;
  }

  const steps = [
    {
      badge: 'Step 1 of 3',
      text: 'Tap a region to select it',
    },
    {
      badge: 'Step 2 of 3',
      text: 'Drag the troop token to a neighbouring region — or use the Move/Attack buttons at the bottom',
    },
    {
      badge: 'Step 3 of 3',
      text: 'End Turn when your orders are done',
    },
  ];

  const current = steps[step];
  root.classList.add('is-active');

  const wrap = el('div', { class: 'ui-coach-wrap', 'data-coach-step': String(step) });
  const target = coachTarget(step);
  const rect = target?.getBoundingClientRect?.();

  if (rect && rect.width > 0 && rect.height > 0) {
    const pad = 8;
    const spot = el('div', { class: 'ui-coach-spot' });
    spot.style.left = `${Math.max(0, rect.left - pad)}px`;
    spot.style.top = `${Math.max(0, rect.top - pad)}px`;
    spot.style.width = `${rect.width + pad * 2}px`;
    spot.style.height = `${rect.height + pad * 2}px`;
    wrap.append(spot);
  }

  const card = el('div', { class: 'ui-coach-card', role: 'region', 'aria-label': `Guide ${current.badge}` });
  card.append(
    el('div', { class: 'ui-coach-badge' }, current.badge),
    el('div', { class: 'ui-coach-text' }, current.text)
  );

  const actions = el('div', { class: 'ui-coach-actions' });
  const skipBtn = el('button', {
    type: 'button',
    class: 'ui-btn ui-btn-sm',
    'data-coach-skip': '1',
  }, 'Skip');
  const nextBtn = el('button', {
    type: 'button',
    class: 'ui-btn ui-btn-gold ui-btn-sm',
    'data-coach-next': '1',
  }, step === 2 ? 'Done' : 'Next');

  skipBtn.addEventListener('click', () => {
    send('intent', { action: 'coachSkip', n: 3 });
  });
  nextBtn.addEventListener('click', () => {
    send('intent', { action: 'coachNext', n: step + 1 });
  });

  actions.append(skipBtn, nextBtn);
  card.append(actions);
  wrap.append(card);
  root.replaceChildren(wrap);
}

export { show, dialog, coach };
