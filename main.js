import { fresh, load, save, economy, ending } from './shared/state.js';
import { order, move, recruit, apply, beginTurn, nextAI, forecast, auto } from './features/campaign/index.js';
import { render as renderMap } from './features/map/index.js';
import { draw as drawCard, play, hand } from './features/cards/index.js';
import { create, mount, step } from './features/battle/index.js';
import { show, dialog, coach } from './features/ui/index.js';
import { on } from './shared/events.js';
import { cue, isMuted, setMuted } from './features/audio/index.js';

const $ = (selector) => document.querySelector(selector);
const el = (id) => document.getElementById(id);
let state = null;
let battle = null;
let battleCleanup = null;
let previewMode = false;
let pendingResult = null;
let selectedTarget = null;
let chooserOrder = null;
let aiTimer = 0;
let raf = 0;
let lastFrame = 0;
let gameGeneration = 0;
const unsubscribers = [];

function campaignSave() { if (state && !previewMode) save(state); }
function log(message) {
  if (!state) return;
  const stamp = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  state.log.unshift(`${stamp} · ${message}`);
  state.log = state.log.slice(0, 30);
}
function cleanupBattle() {
  if (battleCleanup) battleCleanup();
  battleCleanup = null;
  if (raf) cancelAnimationFrame(raf);
  raf = 0; lastFrame = 0;
  el('field').hidden = true;
  el('field').replaceChildren();
}
function resetRuntime() {
  gameGeneration += 1;
  clearTimeout(aiTimer);
  cleanupBattle();
  battle = null; pendingResult = null; chooserOrder = null;
}
function updateMenu() {
  el('continue').hidden = !localStorage.getItem('bannerMarchSave');
  el('mute').textContent = isMuted() ? '♫̸' : '♫';
  el('mute').setAttribute('aria-label', isMuted() ? 'Turn sound on' : 'Mute sound');
}
function paint() {
  if (!state) return;
  renderMap(el('mapHost'), state);
  const econ = economy(state);
  el('hud').innerHTML = `<span class="pill">Turn ${state.turn}</span><span class="pill">Gold ${state.gold} · ${econ.net >= 0 ? '+' : ''}${econ.net}/turn net</span><button class="sound btn" id="mute" aria-label="${isMuted() ? 'Turn sound on' : 'Mute sound'}">${isMuted() ? '♫̸' : '♫'}</button>`;
  el('mute').onclick = () => { setMuted(!isMuted()); cue('tap'); paint(); };
  el('stickyTurn').textContent = `Your command · Turn ${state.turn}`;
  el('briefing').textContent = state.lastBrief || `Income +${econ.income}, upkeep −${econ.upkeep}, net ${econ.net >= 0 ? '+' : ''}${econ.net} gold.`;
  el('log').replaceChildren(...state.log.map((line) => { const row = document.createElement('div'); row.textContent = line; return row; }));
  hand(el('hand'), state, null, 'player', state.selected);
  show(el('ui'), state, battle, pendingResult);
  el('continue').hidden = !localStorage.getItem('bannerMarchSave');
}
function startCampaign(continueCampaign = false) {
  resetRuntime();
  previewMode = false;
  state = continueCampaign ? load() : fresh();
  if (!state.cards.length) drawCard(state, 'player');
  if (!state.enemyCards.length) drawCard(state, 'enemy');
  state.phase = 'map';
  el('menu').classList.add('off'); el('game').classList.add('on');
  campaignSave(); paint(); cue('select');
  if (!continueCampaign && state.coach < 3) { state.coach = 1; campaignSave(); coach(el('coach'), 1); }
  else el('coach').hidden = true;
}
function beginOrder(from, to, count, mode = null) {
  if (!state || previewMode) return;
  const result = order(state, from, to, count);
  if (typeof result === 'string') { dialog(el('modal'), 'notice', { text: result }); return; }
  chooserOrder = result; selectedTarget = to;
  if (mode === 'auto') resolveAuto();
  else if (mode === 'battle') startBattle('campaign', result);
  else dialog(el('modal'), 'attack', { state, order: result, forecast: forecast(result) });
}
function resolveAuto() {
  if (!chooserOrder) return;
  pendingResult = auto(chooserOrder);
  pendingResult.preview = previewMode;
  state.phase = 'result';
  dialog(el('modal'), 'result', { result: pendingResult, preview: previewMode });
}
function startBattle(kind = 'campaign', givenOrder = null) {
  const isPreview = kind === 'preview' || kind === 'card';
  previewMode = isPreview;
  let o = givenOrder;
  if (isPreview) {
    state = fresh();
    o = { from: 0, to: 4, n: 5, d: 3, terrain: 'river', side: 'player', against: 'enemy' };
    el('menu').classList.add('off'); el('game').classList.remove('on');
    logPreviewSetup();
  }
  if (!o) return;
  resetBattleOnly();
  battle = create(o);
  state.phase = 'battle';
  chooserOrder = o;
  el('field').hidden = false;
  battleCleanup = mount(el('field'), battle);
  const generation = gameGeneration;
  const frame = (time) => {
    if (generation !== gameGeneration || !battle) return;
    const dt = lastFrame ? Math.min(.12, (time - lastFrame) / 1000) : 0;
    lastFrame = time;
    step(battle, dt);
    if (battle.result && !pendingResult) {
      pendingResult = { ...battle.result, preview: previewMode };
      state.phase = 'result';
      cleanupBattle();
      dialog(el('modal'), 'result', { result: pendingResult, preview: previewMode });
    } else raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  cue('battle');
}
function resetBattleOnly() { cleanupBattle(); battle = null; pendingResult = null; }
function logPreviewSetup() { state.log = ['Battle preview · two small forces meet on the river line.']; }
function acknowledgeResult() {
  if (!pendingResult) return;
  if (!pendingResult.preview && state && pendingResult.order) {
    const error = apply(state, pendingResult);
    if (error) log(error);
    else log(pendingResult.won ? `The march took ${state.regions[pendingResult.order.to].name}.` : 'The attack was repelled; survivors returned.');
    const end = ending(state);
    if (end) { state.phase = 'ended'; campaignSave(); pendingResult = null; paint(); dialog(el('modal'), 'ending', { ending: end }); return; }
    state.phase = 'map'; campaignSave();
  }
  const wasPreview = Boolean(pendingResult.preview);
  pendingResult = null;
  if (wasPreview) { resetRuntime(); previewMode = false; state = null; el('game').classList.remove('on'); el('menu').classList.remove('off'); el('modal').hidden = true; updateMenu(); }
  else { el('modal').hidden = true; paint(); }
}
function runAI(generation) {
  if (generation !== gameGeneration || !state) return;
  const action = nextAI(state);
  if (action.type === 'done') {
    const error = beginTurn(state);
    if (error) log(error);
    drawCard(state, 'player'); drawCard(state, 'enemy');
    state.phase = ending(state) ? 'ended' : 'map';
    log(`Rival orders complete. ${state.lastBrief}`);
    campaignSave(); paint();
    const end = ending(state);
    if (end) dialog(el('modal'), 'ending', { ending: end });
    return;
  }
  if (action.type === 'card') {
    const outcome = play(state, null, 'enemy', action.name, action.id);
    log(outcome || `Rival played ${action.name}.`);
  } else if (action.type === 'recruit') {
    const error = recruit(state, action.id, 'enemy'); log(error || `Rival recruited at ${state.regions.find((r) => r.id === action.id)?.name}.`);
  } else if (action.type === 'move') {
    const error = move(state, action.order); log(error || `Rival marched toward ${state.regions.find((r) => r.id === action.order.to)?.name}.`);
  } else if (action.type === 'attack') {
    const forecastData = forecast(action.order);
    if (action.mode === 'battle') startBattle('campaign', action.order);
    else { const result = auto(action.order); apply(state, result); log(`Rival attacked ${state.regions.find((r) => r.id === action.order.to)?.name}: ${result.won ? 'captured' : 'repelled'} (${forecastData.text}).`); }
  }
  campaignSave(); paint();
  if (action.type === 'attack' && action.mode === 'battle') return;
  aiTimer = setTimeout(() => runAI(generation), 380);
}
function endTurn() {
  if (!state || previewMode || state.phase !== 'map') return;
  state.phase = 'ai'; state.aiStep = 0; log('Your orders are in. The rival marshal is moving.');
  campaignSave(); paint(); cue('march');
  const generation = gameGeneration;
  aiTimer = setTimeout(() => runAI(generation), 180);
}
function replayCoach() { if (!state) startCampaign(false); else { state.coach = 1; coach(el('coach'), 1); } }

unsubscribers.push(on('select', ({ id }) => { if (!state) return; state.selected = id; campaignSave(); paint(); cue('select'); }));
unsubscribers.push(on('target', ({ from, to }) => {
  if (!state) return;
  const source = state.regions.find((region) => region.id === from);
  const target = state.regions.find((region) => region.id === to);
  if (!source || !target) return;
  if (target.owner === source.owner) { const result = order(state, from, to, Math.min(source.troops - 1, Math.max(1, source.troops - 1))); if (typeof result !== 'string') { const error = move(state, result); log(error || `Marched into ${target.name}.`); campaignSave(); paint(); } }
  else beginOrder(from, to, Math.max(1, source.troops - 1));
}));
unsubscribers.push(on('intent', ({ action, id, n, from, to, mode }) => {
  if (action === 'attack' || action === 'move') beginOrder(from ?? state?.selected, to ?? selectedTarget, n ?? 1, mode);
  else if (action === 'recruit' && state) { const error = recruit(state, id ?? state.selected); log(error || `Recruit — 3 gold for 2 troops at ${state.regions.find((r) => r.id === (id ?? state.selected))?.name}.`); campaignSave(); paint(); cue('recruit'); }
  else if (action === 'continue') acknowledgeResult();
  else if (action === 'close') { el('modal').hidden = true; }
}));
unsubscribers.push(on('play', ({ name, id, side = 'player' }) => { if (!state || previewMode) return; log(`${side === 'enemy' ? 'Rival' : 'You'} played ${name}${id == null ? '' : ` at ${state.regions.find((region) => region.id === id)?.name || 'the field'}`}.`); campaignSave(); paint(); cue('tap'); }));
unsubscribers.push(on('reason', ({ text }) => { el('statusLine').textContent = text; }));

el('newGame').onclick = () => startCampaign(false);
el('continue').onclick = () => startCampaign(true);
el('showRules').onclick = replayCoach;
el('preview').onclick = () => startBattle('preview');
el('endTurn').onclick = endTurn;
el('how').onclick = () => dialog(el('modal'), 'rules', { state });
el('howStrip').onclick = (event) => { if (event.target.closest('button')) return; dialog(el('modal'), 'rules', { state }); };
el('modal').addEventListener('click', (event) => { if (event.target === el('modal')) el('modal').hidden = true; });
updateMenu();

window.__GAME__ = Object.freeze({
  getState: () => state ? structuredClone(state) : null,
  getBattle: () => battle ? structuredClone(battle) : null,
  startBattle: (kind = 'preview') => startBattle(kind === 'auto' ? 'campaign' : kind),
  getEndings: () => state ? ending(state) : null,
});

export { acknowledgeResult, beginOrder, endTurn, startBattle };
