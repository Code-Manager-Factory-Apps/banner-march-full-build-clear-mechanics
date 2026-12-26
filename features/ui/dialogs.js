import { TERRAIN, REGIONS } from '../../shared/constants.js';
import { army, strength } from '../../shared/state.js';
import { send } from '../../shared/events.js';
import { forecast } from '../campaign/index.js';
import { thumbnail } from '../battle/index.js';

function el(tag, attrs = {}, text = '') {
  const node = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== undefined && v !== null) node.setAttribute(k, String(v));
  }
  if (text) node.textContent = text;
  return node;
}

function sideLabel(side) {
  if (side === 'player') return 'You';
  if (side === 'enemy') return 'Rival';
  return 'Neutral';
}

function regionName(s, id, fallback) {
  const fromState = s?.regions?.find((r) => r.id === id)?.name;
  if (fromState) return fromState;
  const fromConst = REGIONS.find((r) => r.id === id)?.name;
  return fromConst || fallback || `Region ${id}`;
}

function terrainLabel(terrainKey) {
  const t = TERRAIN[terrainKey];
  if (!t) return 'Plains (no modifier)';
  const parts = [];
  if (t.atk) parts.push(`${t.atk > 0 ? '+' : ''}${t.atk} atk`);
  if (t.def) parts.push(`+${t.def} def`);
  if (t.ranged !== 1) parts.push(`ranged ×${t.ranged}`);
  if (t.speed !== 1) parts.push(`speed ×${t.speed}`);
  const name = terrainKey.charAt(0).toUpperCase() + terrainKey.slice(1);
  return parts.length ? `${t.icon} ${name} (${parts.join(', ')})` : `${t.icon} ${name} (no modifier)`;
}

function renderChooser(root, data) {
  const baseOrder = data?.order || data;
  if (!baseOrder) {
    root.replaceChildren();
    return;
  }
  const s = data?.s || data?.state || null;
  const fromRegion = data?.fromRegion || s?.regions?.find((r) => r.id === baseOrder.from);
  const toRegion = data?.toRegion || s?.regions?.find((r) => r.id === baseOrder.to);
  const fromName = fromRegion?.name || regionName(s, baseOrder.from, 'Origin');
  const toName = toRegion?.name || regionName(s, baseOrder.to, 'Target');
  const maxTroops = fromRegion ? Math.max(1, fromRegion.troops - 1) : Math.max(1, baseOrder.n);

  let currentCount = Math.min(maxTroops, Math.max(1, Number(baseOrder.n) || 1));

  const card = el('div', { class: 'ui-dialog ui-chooser', role: 'document' });
  const header = el('div', { class: 'ui-dialog-head' });
  header.append(
    el('h2', { class: 'ui-dialog-title' }, `Attack ${toName}`),
    el('p', { class: 'ui-dialog-sub' }, `Marching from ${fromName} · ${terrainLabel(baseOrder.terrain)}`)
  );

  // Troop count selector inside chooser so both previews update live
  const countRow = el('div', { class: 'ui-chooser-count' });
  const minusBtn = el('button', {
    type: 'button',
    class: 'ui-step-btn',
    'data-chooser-minus': '1',
    'aria-label': 'Decrease attacking troops',
  }, '−');
  const countOut = el('output', { class: 'ui-step-out', 'data-chooser-count': '1' }, String(currentCount));
  const plusBtn = el('button', {
    type: 'button',
    class: 'ui-step-btn',
    'data-chooser-plus': '1',
    'aria-label': 'Increase attacking troops',
  }, '+');
  const countHint = el('span', { class: 'ui-muted' }, `of ${maxTroops} available`);
  countRow.append(
    el('span', { class: 'ui-count-label' }, 'Send troops'),
    minusBtn,
    countOut,
    plusBtn,
    countHint
  );

  const forecastBar = el('div', { class: 'ui-forecast-bar', 'data-chooser-forecast': '1' });

  // Paired live previews side by side
  const previews = el('div', { class: 'ui-previews' });

  // Left: Auto-resolve live preview
  const autoPreview = el('section', { class: 'ui-preview-card ui-preview-auto' });
  const autoHead = el('div', { class: 'ui-preview-title' }, 'Auto-resolve');
  const oddsRow = el('div', { class: 'ui-odds-row' });
  const oddsLabel = el('span', { class: 'ui-odds-pct' });
  const oddsVerdict = el('span', { class: 'ui-odds-verdict' });
  oddsRow.append(oddsLabel, oddsVerdict);
  const oddsTrack = el('div', { class: 'ui-odds-track' });
  const oddsFill = el('div', { class: 'ui-odds-fill' });
  oddsTrack.append(oddsFill);
  const autoLoss = el('div', { class: 'ui-preview-stat' });
  const autoStrength = el('div', { class: 'ui-preview-stat' });
  const autoTerrain = el('div', { class: 'ui-preview-note' }, terrainLabel(baseOrder.terrain));
  autoPreview.append(autoHead, oddsRow, oddsTrack, autoLoss, autoStrength, autoTerrain);

  // Right: Card Battle live preview
  const battlePreview = el('section', { class: 'ui-preview-card ui-preview-battle' });
  const battleHead = el('div', { class: 'ui-preview-title' }, 'Card Battle');
  const battleSummary = el('div', { class: 'ui-preview-stat' });
  const thumbHost = el('div', { class: 'ui-thumb-host' });
  const matchupNote = el('div', { class: 'ui-preview-note' }, 'Spear > Cav > Arch > Spear (+30%) · Flank +25%');
  battlePreview.append(battleHead, battleSummary, thumbHost, matchupNote);

  previews.append(autoPreview, battlePreview);

  // Action buttons stating exact effects
  const actions = el('div', { class: 'ui-dialog-actions' });
  const autoBtn = el('button', {
    type: 'button',
    class: 'ui-btn ui-btn-primary',
    id: 'autoBtn',
    'data-action': 'auto',
  });
  const battleBtn = el('button', {
    type: 'button',
    class: 'ui-btn ui-btn-gold',
    id: 'cardBattleBtn',
    'data-action': 'battle',
  });
  const cancelBtn = el('button', {
    type: 'button',
    class: 'ui-btn',
    id: 'cancelChooserBtn',
    'data-action': 'cancel',
  }, 'Cancel — return to map');
  actions.append(autoBtn, battleBtn, cancelBtn);

  function currentOrder() {
    return { ...baseOrder, n: currentCount };
  }

  function sync() {
    const o = currentOrder();
    const fc = forecast(o);
    const str = strength(o);
    const pct = Math.round(fc.odds * 100);
    const atkRegs = army(o.n);
    const defRegs = army(o.d);

    countOut.textContent = String(currentCount);
    minusBtn.disabled = currentCount <= 1;
    plusBtn.disabled = currentCount >= maxTroops;

    forecastBar.textContent = `Attack ${toName} — you ${o.n} vs them ${o.d} (${terrainLabel(o.terrain)}) → ${fc.text}`;

    oddsLabel.textContent = `${pct}% win odds`;
    oddsVerdict.textContent = pct >= 60 ? 'Likely win' : (pct >= 45 ? 'Even fight' : 'Risky');
    oddsFill.style.width = `${pct}%`;
    oddsFill.style.backgroundColor = pct >= 60 ? '#287a94' : (pct >= 45 ? '#e5b64f' : '#c65c49');
    autoLoss.textContent = `Expected casualties: ${fc.minLoss}–${fc.maxLoss} troops`;
    autoStrength.textContent = `Effective strength: ${str.attack} atk vs ${str.defense} def`;

    battleSummary.textContent = `Play it out yourself — ${atkRegs.length} regiment${atkRegs.length === 1 ? '' : 's'} vs ${defRegs.length}`;
    thumbnail(thumbHost, o);

    autoBtn.textContent = `Auto-resolve — expected ${fc.minLoss}–${fc.maxLoss} lost`;
    battleBtn.textContent = `Card Battle — ${atkRegs.length} vs ${defRegs.length} regiments`;
  }

  minusBtn.addEventListener('click', () => {
    if (currentCount <= 1) return;
    currentCount -= 1;
    sync();
    send('intent', { action: 'count', id: baseOrder.from, n: currentCount });
  });

  plusBtn.addEventListener('click', () => {
    if (currentCount >= maxTroops) return;
    currentCount += 1;
    sync();
    send('intent', { action: 'count', id: baseOrder.from, n: currentCount });
  });

  autoBtn.addEventListener('click', () => {
    send('intent', { action: 'auto', order: currentOrder(), n: currentCount });
  });

  battleBtn.addEventListener('click', () => {
    send('intent', { action: 'battle', order: currentOrder(), n: currentCount });
  });

  cancelBtn.addEventListener('click', () => {
    send('intent', { action: 'cancel' });
  });

  card.append(header, countRow, forecastBar, previews, actions);
  root.replaceChildren(card);
  sync();
}

function renderResult(root, data) {
  const r = data?.result || data;
  if (!r || !r.order) {
    root.replaceChildren();
    return;
  }
  const o = r.order;
  const s = data?.s || data?.state || null;
  const isPreview = Boolean(data?.isPreview || r.mode === 'preview');
  const fromName = data?.fromName || regionName(s, o.from, 'Origin');
  const toName = data?.toName || regionName(s, o.to, 'Target');
  const atkLabel = sideLabel(o.side);
  const defLabel = sideLabel(o.against);
  const ownerAfter = sideLabel(r.newOwner || (r.won ? o.side : o.against));
  const modeLabel = r.mode === 'battle' || r.mode === 'preview' ? 'Card Battle' : 'Auto-resolve';

  const card = el('div', { class: 'ui-dialog ui-result', role: 'document' });
  const titleText = r.won ? `Victory — ${toName} captured` : `Repelled — ${toName} holds`;
  card.append(
    el('h2', { class: 'ui-dialog-title' }, titleText),
    el('p', { class: 'ui-dialog-sub' }, `${fromName} → ${toName} · ${modeLabel}`)
  );

  // Itemized both armies
  const armies = el('div', { class: 'ui-result-armies' });

  const atkBox = el('div', { class: `ui-army-box is-${o.side || 'player'}` });
  atkBox.append(
    el('div', { class: 'ui-army-head' }, `${atkLabel} (Attacker)`),
    el('div', { class: 'ui-army-row' }, `Starting troops: ${o.n}`),
    el('div', { class: 'ui-army-row' }, `Casualties: −${r.aLost}`),
    el('div', { class: 'ui-army-row ui-army-strong' }, `Survivors: ${r.aLeft}`)
  );
  if (Array.isArray(r.unitsLost) && r.unitsLost.length) {
    atkBox.append(el('div', { class: 'ui-army-lost' }, `Regiments hit: ${r.unitsLost.join(', ')}`));
  }

  const defBox = el('div', { class: `ui-army-box is-${o.against || 'enemy'}` });
  defBox.append(
    el('div', { class: 'ui-army-head' }, `${defLabel} (Defender)`),
    el('div', { class: 'ui-army-row' }, `Starting troops: ${o.d}`),
    el('div', { class: 'ui-army-row' }, `Casualties: −${r.dLost}`),
    el('div', { class: 'ui-army-row ui-army-strong' }, `Survivors: ${r.dLeft}`)
  );

  armies.append(atkBox, defBox);

  const ownership = el('div', { class: 'ui-result-owner', id: 'ownerResult' });
  if (isPreview) {
    ownership.textContent = `Ownership: Battle preview only — campaign save is untouched.`;
  } else if (r.won) {
    ownership.textContent = `Ownership: ${toName} will belong to ${ownerAfter} (${r.aLeft} garrison) when you press Continue.`;
  } else {
    ownership.textContent = `Ownership: ${toName} remains held by ${defLabel} (${r.dLeft} garrison); ${r.aLeft} survivor${r.aLeft === 1 ? '' : 's'} return to ${fromName}.`;
  }

  const okBtn = el('button', {
    type: 'button',
    class: 'ui-btn ui-btn-primary ui-btn-continue',
    id: 'okResult',
    'data-action': 'continue',
  }, isPreview ? 'Back to menu' : 'OK / Continue — update map');

  okBtn.addEventListener('click', () => {
    send('intent', { action: 'continue', result: r });
  });

  card.append(armies, ownership, okBtn);
  root.replaceChildren(card);
}

function renderRules(root) {
  const card = el('div', { class: 'ui-dialog ui-rules', role: 'document' });
  card.append(
    el('h2', { class: 'ui-dialog-title' }, 'Rules & terrain guide'),
    el('p', { class: 'ui-dialog-sub' }, 'Claim every rival capital to win. Lose if your last region falls.')
  );

  const list = el('div', { class: 'ui-rules-list' });
  const sections = [
    ['Economy', 'Collect regional income minus upkeep (ceil(troops/4) per region + 2 command cost). Recruit costs 3 gold for 2 troops.'],
    ['Marching', 'Tap a region to select it, or drag its troop token to a neighbour. You must leave at least 1 troop behind.'],
    ['Card Battle', 'Drag regiment cards to fight in real time. Spears > Cavalry > Archers > Spears (+30%). Opposite flank deals +25%.'],
  ];
  for (const [heading, copy] of sections) {
    const row = el('div', { class: 'ui-rules-item' });
    row.append(el('strong', {}, heading), el('span', {}, copy));
    list.append(row);
  }

  const terrainBox = el('div', { class: 'ui-rules-terrains' });
  for (const [key, info] of Object.entries(TERRAIN)) {
    const name = key.charAt(0).toUpperCase() + key.slice(1);
    terrainBox.append(el('div', { class: 'ui-rules-terrain' }, `${info.icon} ${name} — ${info.text}`));
  }

  const closeBtn = el('button', {
    type: 'button',
    class: 'ui-btn ui-btn-primary',
    'data-action': 'closeDialog',
  }, 'Close rules');
  closeBtn.addEventListener('click', () => send('intent', { action: 'closeDialog' }));

  card.append(list, terrainBox, closeBtn);
  root.replaceChildren(card);
}

function renderEnding(root, data) {
  const outcome = data?.outcome === 'win' ? 'win' : 'lose';
  const s = data?.s || data?.state || null;
  const held = s?.regions ? s.regions.filter((r) => r.owner === 'player').length : 0;

  const card = el('div', { class: 'ui-dialog ui-ending', role: 'document' });
  card.append(
    el('h2', { class: 'ui-dialog-title' }, outcome === 'win' ? 'Victory — Saltwind Reach held' : 'Defeat — Banners fallen'),
    el('p', { class: 'ui-dialog-sub' }, `Turn ${s?.turn || 1} · ${held} region${held === 1 ? '' : 's'} held.`)
  );

  const againBtn = el('button', {
    type: 'button',
    class: 'ui-btn ui-btn-primary ui-btn-continue',
    id: 'playAgainBtn',
    'data-action': 'restart',
  }, 'Play again — new campaign');
  againBtn.addEventListener('click', () => send('intent', { action: 'restart' }));

  card.append(againBtn);
  root.replaceChildren(card);
}

/**
 * Render a modal dialog into `root` for chooser, result, rules, or campaign ending.
 */
function dialog(root, kind, data = {}) {
  if (!root) return;
  if (!kind || kind === 'none' || kind === 'close') {
    root.replaceChildren();
    return;
  }
  if (kind === 'chooser') {
    renderChooser(root, data);
    return;
  }
  if (kind === 'result') {
    renderResult(root, data);
    return;
  }
  if (kind === 'rules') {
    renderRules(root);
    return;
  }
  if (kind === 'ending') {
    renderEnding(root, data);
    return;
  }
  root.replaceChildren();
}

export { dialog };
