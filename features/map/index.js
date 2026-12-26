import { POS, EDGES, TERRAIN } from '../../shared/constants.js';
import { send } from '../../shared/events.js';

const COLORS = { player: '#287a94', enemy: '#c65c49', neutral: '#9c9b8c' };
const SHAPES = [
  [[0,-37],[25,-31],[36,-11],[29,14],[16,34],[-9,36],[-31,22],[-34,-3],[-23,-28]],
  [[-31,-25],[-7,-35],[22,-29],[34,-8],[27,19],[8,34],[-20,31],[-36,12],[-35,-10]],
  [[-32,-27],[-8,-34],[20,-26],[35,-4],[29,22],[7,35],[-20,29],[-36,9],[-34,-12]],
  [[-35,-23],[-12,-35],[15,-29],[34,-13],[35,13],[15,34],[-12,35],[-34,17],[-31,-8]],
  [[-31,-24],[-6,-35],[21,-27],[34,-5],[29,21],[8,35],[-21,29],[-35,8],[-34,-12]],
  [[-32,-27],[-10,-35],[18,-29],[35,-9],[31,17],[12,35],[-15,33],[-35,15],[-34,-10]],
  [[-34,-24],[-14,-35],[15,-31],[34,-12],[35,14],[16,34],[-13,35],[-34,17],[-32,-9]],
  [[-30,-26],[-7,-35],[20,-27],[35,-7],[30,20],[8,34],[-20,30],[-35,9],[-33,-12]],
  [[-33,-25],[-9,-35],[18,-29],[35,-8],[32,19],[11,35],[-17,32],[-35,13],[-33,-10]],
  [[-34,-23],[-12,-35],[15,-31],[34,-13],[35,13],[15,34],[-14,35],[-35,16],[-32,-9]],
  [[-31,-24],[-8,-35],[20,-28],[34,-7],[30,20],[9,35],[-20,30],[-35,8],[-33,-12]],
];
const SVG_NS = 'http://www.w3.org/2000/svg';
const point = (event, svg) => {
  const matrix = svg.getScreenCTM();
  if (!matrix) return { x: 0, y: 0 };
  const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
  return { x: p.x, y: p.y };
};
const polygonPath = (cx, cy, offsets) => offsets.map(([x, y], i) => `${i ? 'L' : 'M'}${cx + x},${cy + y}`).join(' ') + ' Z';
const inside = (p, vertices) => {
  let hit = false;
  for (let i = 0, j = vertices.length - 1; i < vertices.length; j = i++) {
    const [xi, yi] = vertices[i], [xj, yj] = vertices[j];
    if (((yi > p.y) !== (yj > p.y)) && p.x < ((xj - xi) * (p.y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
};

function render(root, state) {
  root.__mapCleanup?.();
  root.innerHTML = '';
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.id = 'map'; svg.setAttribute('viewBox', '0 0 360 550');
  svg.setAttribute('role', 'group'); svg.setAttribute('aria-label', 'Saltwind campaign map');
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  svg.innerHTML = `<defs>
    <pattern id="saltwater" width="26" height="18" patternUnits="userSpaceOnUse"><rect width="26" height="18" fill="#b9d5d2"/><path d="M2 5q5-4 10 0t10 0M-8 14q5-4 10 0t10 0" fill="none" stroke="#9dbfbe" stroke-width="1" opacity=".55"/></pattern>
    <filter id="lift" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="2" stdDeviation="2" flood-color="#17272b" flood-opacity=".22"/></filter>
  </defs>
  <rect width="360" height="550" rx="20" fill="url(#saltwater)"/>
  <path d="M0 0h360v39q-32 14-50 38-23 31-4 51 18 21 5 45-18 25-8 48 9 23 0 43-12 25 3 48 14 24 0 44-15 24-3 49 12 22-4 46-9 13-7 49H0Z" fill="#e6dfc9" opacity=".75"/>
  <text x="12" y="24" class="map-sea-label">SALTWIND SEA</text>
  <path d="M28 466q24-9 46-3t44-1m154-354q25-9 49-3" fill="none" stroke="#fffdf6" stroke-width="2" stroke-dasharray="3 7" opacity=".8"/>`;
  const regions = state.regions || [];
  const byId = new Map(regions.map((r) => [r.id, r]));
  const groups = new Map();
  const shapes = new Map();
  for (const [a, b] of EDGES) {
    const [x1, y1] = POS[a], [x2, y2] = POS[b];
    const line = document.createElementNS(SVG_NS, 'path');
    line.setAttribute('d', `M${x1} ${y1}L${x2} ${y2}`); line.setAttribute('class', 'map-road');
    line.dataset.edge = `${a}-${b}`;
    svg.append(line);
  }
  regions.forEach((region, index) => {
    const [cx, cy] = POS[region.id]; const vertices = SHAPES[index] || SHAPES[0];
    const group = document.createElementNS(SVG_NS, 'g');
    group.dataset.region = String(region.id); group.setAttribute('class', 'province');
    group.setAttribute('role', 'button'); group.setAttribute('tabindex', '0');
    group.setAttribute('aria-label', `${region.name}, ${region.owner}, ${region.troops} troops. ${TERRAIN[region.terrain]?.text || region.terrain}. Income ${region.income}.`);
    const shape = document.createElementNS(SVG_NS, 'path');
    shape.setAttribute('d', polygonPath(cx, cy, vertices)); shape.setAttribute('class', `province-shape owner-${region.owner}`);
    const selected = region.id === state.selected;
    if (selected) shape.classList.add('is-selected');
    shape.dataset.region = String(region.id); shape.dataset.vertices = JSON.stringify(vertices.map(([x,y])=>[x+cx,y+cy]));
    const title = document.createElementNS(SVG_NS, 'title');
    title.textContent = `${region.name} · ${region.income} gold income · ${TERRAIN[region.terrain]?.text || region.terrain}`;
    shape.append(title); group.append(shape); shapes.set(region.id, { shape, vertices: vertices.map(([x,y])=>({x:x+cx,y:y+cy})) });
    const terrainText = document.createElementNS(SVG_NS, 'text');
    terrainText.setAttribute('x', cx); terrainText.setAttribute('y', cy - 11); terrainText.setAttribute('class', 'terrain-mark');
    terrainText.setAttribute('text-anchor', 'middle'); terrainText.textContent = TERRAIN[region.terrain]?.icon || '·'; group.append(terrainText);
    const label = document.createElementNS(SVG_NS, 'text');
    label.setAttribute('x', cx); label.setAttribute('y', cy + 3); label.setAttribute('class', 'province-label');
    label.setAttribute('text-anchor', 'middle'); label.textContent = region.name; group.append(label);
    if (region.capital) {
      const crown = document.createElementNS(SVG_NS, 'text'); crown.setAttribute('x', cx + 24); crown.setAttribute('y', cy - 19);
      crown.setAttribute('class', 'capital-crown'); crown.setAttribute('text-anchor', 'middle'); crown.textContent = '♛'; group.append(crown);
    }
    const income = document.createElementNS(SVG_NS, 'text');
    income.setAttribute('x', cx); income.setAttribute('y', cy + 20); income.setAttribute('class', 'income-label');
    income.setAttribute('text-anchor', 'middle'); income.textContent = `+${region.income} gold`; group.append(income);
    svg.append(group); groups.set(region.id, group);
  });
  const tokenLayer = document.createElementNS(SVG_NS, 'g'); tokenLayer.setAttribute('class', 'token-layer');
  regions.forEach((region) => {
    const [cx, cy] = POS[region.id];
    const token = document.createElementNS(SVG_NS, 'g');
    token.dataset.token = String(region.id); token.dataset.region = String(region.id); token.setAttribute('class', 'army-token');
    token.setAttribute('role', 'button'); token.setAttribute('tabindex', '0');
    token.setAttribute('aria-label', `${region.troops} troops in ${region.name}`);
    token.innerHTML = `<circle class="token-halo" cx="${cx+23}" cy="${cy+24}" r="19"/><circle class="token-disc owner-${region.owner}" cx="${cx+23}" cy="${cy+24}" r="15"/><text x="${cx+23}" y="${cy+28}" class="token-count" text-anchor="middle">${region.troops}</text>`;
    tokenLayer.append(token);
  });
  svg.append(tokenLayer);
  const ghost = document.createElementNS(SVG_NS, 'g'); ghost.setAttribute('class', 'drag-ghost'); ghost.style.display = 'none';
  ghost.innerHTML = '<circle r="18"/><text y="5" text-anchor="middle"></text>'; svg.append(ghost);
  root.append(svg);
  let drag = null, suppressClick = false;
  const adjacent = (from, to) => EDGES.some(([a,b]) => (a===from&&b===to)||(a===to&&b===from));
  const select = (id) => send('select', { id });
  const announceReason = (text) => send('reason', { text });
  const down = (event) => {
    const token = event.target.closest?.('[data-token]');
    if (!token) return;
    const from = Number(token.dataset.token), source = byId.get(from);
    if (!source || source.owner !== 'player' || source.troops < 1) return;
    event.preventDefault();
    drag = { from, pointer: event.pointerId, moved: false };
    token.setPointerCapture?.(event.pointerId);
    token.classList.add('is-dragging');
    groups.get(from)?.classList.add('is-origin');
    for (const [a,b] of EDGES) if (a===from||b===from) {
      groups.get(a===from?b:a)?.classList.add('is-legal');
      svg.querySelector(`[data-edge=\"${a}-${b}\"]`)?.classList.add('is-route');
    }
    ghost.style.display = '';
    ghost.querySelector('text').textContent = String(source.troops);
    const p = point(event, svg); ghost.setAttribute('transform', `translate(${p.x} ${p.y})`);
  };
  const move = (event) => {
    if (!drag || drag.pointer !== event.pointerId) return;
    const p = point(event, svg); ghost.setAttribute('transform', `translate(${p.x} ${p.y})`);
    if (Math.hypot(p.x-POS[drag.from][0], p.y-POS[drag.from][1]) > 8) drag.moved = true;
  };
  const clearDrag = () => {
    svg.querySelectorAll('.is-origin,.is-legal,.is-route').forEach((el) => el.classList.remove('is-origin','is-legal','is-route'));
    svg.querySelector('[data-token].is-dragging')?.classList.remove('is-dragging');
    ghost.style.display = 'none';
  };
  const up = (event, cancelled = false) => {
    if (!drag || drag.pointer !== event.pointerId) return;
    const current = drag; drag = null; clearDrag();
    if (!current.moved) { suppressClick = true; setTimeout(() => { suppressClick = false; }, 0); select(current.from); return; }
    suppressClick = true; setTimeout(() => { suppressClick = false; }, 0);
    if (cancelled) { announceReason('March cancelled; troops stayed in place.'); return; }
    const p = point(event, svg);
    const hit = [...shapes.entries()].find(([, item]) => inside(p, item.vertices));
    if (!hit) { announceReason('Release on a neighbouring region.'); return; }
    const to = hit[0];
    if (!adjacent(current.from, to)) { announceReason(to === current.from ? 'Choose a neighbouring region.' : 'Not a neighbour.'); return; }
    send('target', { from: current.from, to });
  };
  const click = (event) => {
    if (suppressClick) { event.preventDefault(); event.stopPropagation(); return; }
    const region = event.target.closest?.('[data-region]'); if (region) select(Number(region.dataset.region));
  };
  const keydown = (event) => {
    const region = event.target.closest?.('[data-region]');
    if (!region || !['Enter',' '].includes(event.key)) return;
    event.preventDefault(); select(Number(region.dataset.region));
  };
  svg.addEventListener('pointerdown', down); svg.addEventListener('pointermove', move);
  svg.addEventListener('pointerup', up); svg.addEventListener('pointercancel', (event) => up(event, true));
  svg.addEventListener('click', click); svg.addEventListener('keydown', keydown);
  root.__mapCleanup = () => { svg.removeEventListener('pointerdown', down); svg.removeEventListener('pointermove', move); svg.removeEventListener('pointerup', up); svg.removeEventListener('click', click); svg.removeEventListener('keydown', keydown); };
  return root.__mapCleanup;
}

export { render };
