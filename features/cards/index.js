import { CARDS, REGIONS } from '../../shared/constants.js';
import { send } from '../../shared/events.js';

const HAND_LIMIT = 5;
const DRAW_POOL = Object.keys(CARDS);
const GOLD_LIMIT = 999999;
const TROOP_LIMIT = 9999;

function handFor(s, side) {
  if (side === 'player') return Array.isArray(s.cards) ? s.cards : (s.cards = []);
  if (side === 'enemy') return Array.isArray(s.enemyCards) ? s.enemyCards : (s.enemyCards = []);
  return null;
}

function draw(s, side = 'player') {
  const hand = handFor(s, side);
  if (!hand || hand.length >= HAND_LIMIT) return null;
  const name = DRAW_POOL[Math.floor(Math.random() * DRAW_POOL.length)];
  hand.push(name);
  return name;
}

function sideName(side) {
  return side === 'enemy' ? 'Rival' : 'You';
}

function regionAt(s, id) {
  if (id === null || id === undefined || id === '') return null;
  return Number.isInteger(Number(id)) ? s.regions.find((region) => region.id === Number(id)) : null;
}

function targetError(s, name, side, id) {
  const target = regionAt(s, id);
  if (name === 'Conscript' || name === 'Rally') {
    if (!target) return 'Choose a region first.';
    if (target.owner !== side) return `Choose a region held by ${sideName(side).toLowerCase()}.`;
  }
  if (name === 'Sabotage') {
    if (!target) return 'Choose a rival or neutral region first.';
    if (target.owner === side) return 'Sabotage can target only rival or neutral regions.';
  }
  return null;
}

function battleError(b, side) {
  if (!b) return 'This card needs an active battle.';
  if (b.result) return 'This battle has already ended.';
  if (side !== b.order?.side && side !== b.order?.against) return 'That side is not part of this battle.';
  return null;
}

function battleDelta(name, b, side) {
  const attacker = side === b.order.side;
  const role = attacker ? 'attack' : 'defense';
  const mods = b.mods || (b.mods = { attack: 0, defense: 0, ignoreTerrain: false });
  if (name === 'War Cry') return { key: role, amount: 2, phrase: `${sideName(side)} gain +2 ${role} strength` };
  if (name === 'Stone Guard') return { key: role, amount: 2, phrase: `${sideName(side)} gain +2 ${role} strength` };
  if (name === 'Flank Signal') return { key: role, amount: 2, phrase: `${sideName(side)} gain +2 ${role} strength` };
  if (name === 'Ambush') {
    const defenderRole = attacker ? 'defense' : 'attack';
    return { key: defenderRole, amount: -2, phrase: `Forest defenders lose 2 ${defenderRole} strength` };
  }
  if (name === 'Ford Map' || name === 'High Pass') {
    return { key: 'ignoreTerrain', amount: 1, phrase: `${name === 'Ford Map' ? 'River penalty' : 'Mountain defence'} is bypassed` };
  }
  return null;
}

function inspect(s, b, side, name, id) {
  if (!CARDS[name]) return { text: '', error: 'That card is not in the catalog.' };
  const hand = handFor(s, side);
  if (!hand || !hand.includes(name)) return { text: '', error: `${sideName(side)} do not have ${name}.` };
  const card = CARDS[name];
  const battleCard = card.scope === 'battle';
  if (battleCard) {
    const error = battleError(b, side);
    if (error) return { text: '', error };
    if (name === 'Ford Map' && b.order.terrain !== 'river') return { text: '', error: 'Ford Map needs a river battle.' };
    if (name === 'High Pass' && b.order.terrain !== 'mountain') return { text: '', error: 'High Pass needs a mountain battle.' };
    if (name === 'Ambush' && b.order.terrain !== 'forest') return { text: '', error: 'Ambush needs a forest battle.' };
    const delta = battleDelta(name, b, side);
    if (delta.key === 'ignoreTerrain' && b.mods?.ignoreTerrain) return { text: '', error: 'Terrain is already bypassed in this battle.' };
    if (delta.key !== 'ignoreTerrain' && (Number(b.mods?.[delta.key]) || 0) + delta.amount === (Number(b.mods?.[delta.key]) || 0)) {
      return { text: '', error: 'This card would not change the battle.' };
    }
    return { text: `${card.effect} ${delta.phrase}.`, error: null };
  }

  const error = targetError(s, name, side, id);
  if (error) return { text: '', error };
  const target = regionAt(s, id);
  const wallet = side === 'enemy' ? 'enemyGold' : 'gold';
  if (name === 'Sabotage') {
    const actual = Math.min(3, target.troops);
    return { text: `${target.name}: ${actual ? `remove ${actual} troop${actual === 1 ? '' : 's'}` : 'no troop change (already empty)'}.`, error: null };
  }
  if (name === 'Conscript' || name === 'Rally') {
    const actual = Math.min(2, TROOP_LIMIT - target.troops);
    return { text: `${target.name}: add ${actual} troop${actual === 1 ? '' : 's'}${actual < 2 ? ` (cap: ${TROOP_LIMIT})` : ''}.`, error: null };
  }
  if (name === 'Spoils') {
    const rivalWallet = side === 'enemy' ? 'gold' : 'enemyGold';
    const actual = Math.min(3, Math.max(0, s[rivalWallet] || 0), GOLD_LIMIT - (s[wallet] || 0));
    return { text: `Transfer ${actual} gold from the rival${actual < 3 ? ' (limited by available gold or the gold cap)' : ''}.`, error: null };
  }
  if (name === 'Supply Cache') {
    const actual = Math.min(4, GOLD_LIMIT - (s[wallet] || 0));
    return { text: `Gain ${actual} gold${actual < 4 ? ` (gold cap ${GOLD_LIMIT})` : ''}.`, error: null };
  }
  if (name === 'Scouts') {
    const roomAfterPlay = Math.max(0, HAND_LIMIT - (hand.length - 1));
    return { text: roomAfterPlay ? 'Draw 1 surprise card after playing this card.' : 'Draw 0 cards (hand limit reached).', error: null };
  }
  return { text: card.effect, error: null };
}

function play(s, b, side, name, id) {
  const preview = inspect(s, b, side, name, id);
  if (preview.error) return preview.error;
  const hand = handFor(s, side);
  const card = CARDS[name];
  let delta = preview.text;

  if (card.scope === 'battle') {
    const mod = battleDelta(name, b, side);
    b.mods ||= { attack: 0, defense: 0, ignoreTerrain: false };
    if (mod.key === 'ignoreTerrain') b.mods.ignoreTerrain = true;
    else b.mods[mod.key] = (Number(b.mods[mod.key]) || 0) + mod.amount;
    b.log?.push?.(`${sideName(side)} played ${name}: ${mod.phrase}.`);
  } else {
    const target = regionAt(s, id);
    const wallet = side === 'enemy' ? 'enemyGold' : 'gold';
    if (name === 'Sabotage') {
      const before = target.troops;
      target.troops = Math.max(0, target.troops - 3);
      delta = `${target.name}: −${before - target.troops} troops`;
    } else if (name === 'Conscript' || name === 'Rally') {
      const before = target.troops;
      target.troops = Math.min(TROOP_LIMIT, target.troops + 2);
      delta = `${target.name}: +${target.troops - before} troops`;
    } else if (name === 'Spoils') {
      const rivalWallet = side === 'enemy' ? 'gold' : 'enemyGold';
      const amount = Math.min(3, Math.max(0, s[rivalWallet] || 0), GOLD_LIMIT - (s[wallet] || 0));
      s[wallet] = (s[wallet] || 0) + amount;
      s[rivalWallet] = Math.max(0, (s[rivalWallet] || 0) - amount);
      delta = `+${amount} gold transferred from rival`;
    } else if (name === 'Supply Cache') {
      const before = s[wallet] || 0;
      s[wallet] = Math.min(GOLD_LIMIT, before + 4);
      delta = `+${s[wallet] - before} gold`;
    }
  }

  const index = hand.indexOf(name);
  if (index >= 0) hand.splice(index, 1);
  let extra = '';
  if (name === 'Scouts') {
    const drawn = draw(s, side);
    extra = drawn ? ` · drew ${drawn}` : ' · hand full, drew no card';
  }
  const line = `${sideName(side)} played ${name} · ${delta}${extra}`;
  s.log ||= [];
  s.log.unshift(line);
  if (b && card.scope === 'battle') b.log?.push?.(line);
  send('play', { name, id, side, delta: `${delta}${extra}` });
  return null;
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
}

function hand(root, s, b, side = 'player', id = s.selected) {
  if (!root) return () => {};
  const cards = handFor(s, side) || [];
  let chosen = null;
  let targetId = id;
  let closed = false;
  const render = () => {
    if (closed) return;
    const options = REGIONS.map((base) => s.regions.find((region) => region.id === base.id)).filter(Boolean);
    root.innerHTML = `<div class="surprise-hand" aria-label="${sideName(side)} surprise cards">
      <div class="surprise-heading"><strong>${sideName(side)}’s surprise hand</strong><span>${cards.length}/${HAND_LIMIT} cards</span></div>
      <div class="surprise-cards">${cards.length ? cards.map((name, index) => {
        const def = CARDS[name];
        return `<button class="surprise-card${chosen === name ? ' is-selected' : ''}" type="button" data-card-index="${index}" aria-pressed="${chosen === name}"><span class="surprise-icon">${escapeHtml(def?.icon || '✦')}</span><span class="surprise-name">${escapeHtml(name)}</span><span class="surprise-scope">${escapeHtml(def?.scope || 'card')}</span></button>`;
      }).join('') : '<p class="surprise-empty">No cards in hand. Draw at the start of your turn.</p>'}</div>
      ${chosen ? `<section class="surprise-detail" aria-live="polite"><div class="surprise-detail-title">${escapeHtml(chosen)}</div><p>${escapeHtml(CARDS[chosen].effect)}</p>
        ${['Conscript', 'Rally', 'Sabotage'].includes(chosen) ? `<label class="surprise-target-label" for="surprise-target">Choose a target</label><select id="surprise-target" class="surprise-target"><option value="">Choose a region…</option>${options.map((region) => `<option value="${region.id}"${Number(targetId) === region.id ? ' selected' : ''}>${escapeHtml(region.name)} · ${region.troops} troops · ${escapeHtml(region.owner)}</option>`).join('')}</select>` : ''}
        <p class="surprise-preview" data-card-preview></p><p class="surprise-error" data-card-error role="alert"></p>
        <div class="surprise-actions"><button class="surprise-confirm" type="button" data-card-confirm>Confirm play</button><button class="surprise-cancel" type="button" data-card-cancel>Cancel</button></div></section>` : ''}
    </div>`;
    root.querySelectorAll('[data-card-index]').forEach((button) => button.addEventListener('click', () => {
      const name = cards[Number(button.dataset.cardIndex)];
      chosen = chosen === name ? null : name;
      targetId = id;
      render();
    }));
    const select = root.querySelector('#surprise-target');
    if (select) select.addEventListener('change', () => { targetId = select.value === '' ? null : Number(select.value); updatePreview(); });
    else if (!['Conscript', 'Rally', 'Sabotage'].includes(chosen)) targetId = null;
    const cancel = root.querySelector('[data-card-cancel]');
    if (cancel) cancel.addEventListener('click', () => { chosen = null; render(); });
    const confirm = root.querySelector('[data-card-confirm]');
    if (confirm) confirm.addEventListener('click', () => {
      const error = play(s, b, side, chosen, targetId);
      if (error) { root.querySelector('[data-card-error]').textContent = error; return; }
      chosen = null;
      render();
    });
    updatePreview();
  };
  const updatePreview = () => {
    if (!chosen || closed) return;
    const result = inspect(s, b, side, chosen, targetId);
    const preview = root.querySelector('[data-card-preview]');
    const error = root.querySelector('[data-card-error]');
    const confirm = root.querySelector('[data-card-confirm]');
    if (preview) preview.textContent = result.error ? '' : `Before you confirm: ${result.text}`;
    if (error) error.textContent = result.error || '';
    if (confirm) confirm.disabled = Boolean(result.error);
  };
  render();
  return () => { closed = true; root.innerHTML = ''; };
}

export { draw, inspect, play, hand };
