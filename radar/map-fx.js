// Efeitos visuais do mapa do Radar: terreno 3D com céu, brilho no eixo, pulsos nas frentes críticas,
// colunas 3D de efetivo e modo apresentação. Tudo usa só o MapLibre já carregado.
import { RISK, STATUS, formatKm, mapReady } from './shared.js?v=20261216-2';

const DEM_TILES = ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'];
const HOT = ['any', ['==', ['get', 'risk'], 'critical'], ['==', ['get', 'status'], 'stopped']];
const DASHES = [[0, 4, 3], [0.5, 4, 2.5], [1, 4, 2], [1.5, 4, 1.5], [2, 4, 1], [2.5, 4, 0.5], [3, 4, 0], [0, 0.5, 3, 3.5], [0, 1, 3, 3], [0, 1.5, 3, 2.5], [0, 2, 3, 2], [0, 2.5, 3, 1.5], [0, 3, 3, 1], [0, 3.5, 3, 0.5]];
const KEY = 'radarFx.v1';

const CSS = `
.mapfx{position:absolute;top:3.6rem;right:.75rem;z-index:3;display:flex;flex-direction:column;gap:6px;align-items:flex-end}
.mapfx button{min-width:6.6rem;font-family:inherit;font-weight:700;font-size:.75rem;line-height:1;letter-spacing:.06em;padding:.6rem .75rem;min-height:2.25rem;border:0;border-radius:8px;cursor:pointer;color:#073554;background:rgba(255,255,255,.94);box-shadow:0 2px 8px rgba(6,28,45,.28)}
.mapfx button[aria-pressed="true"]{background:#073554;color:#fff}
.mapfx button:focus-visible{outline:3px solid #45c3d3;outline-offset:2px}
.mapfx-card{position:absolute;left:50%;bottom:1.1rem;transform:translateX(-50%);z-index:4;max-width:min(560px,92%);padding:.9rem 1.2rem;border-radius:12px;background:rgba(6,28,45,.88);color:#fff;box-shadow:0 8px 30px rgba(0,0,0,.4);backdrop-filter:blur(6px);display:grid;gap:.2rem;pointer-events:none}
.mapfx-card small{font-size:.75rem;letter-spacing:.14em;color:#45c3d3;font-weight:700}
.mapfx-card strong{font-size:1.2rem;line-height:1.2}
.mapfx-card span{font-size:.9rem;opacity:.92}
.mapfx-card i{display:inline-block;width:.7rem;height:.7rem;border-radius:50%;margin-right:.4rem}
@media (max-width:700px){.mapfx{top:auto;bottom:6.4rem;left:.6rem;right:auto;align-items:flex-start}.mapfx button{padding:.55rem .6rem;min-width:5.6rem}}
@media (prefers-reduced-motion:reduce){.mapfx-card{transition:none}}
`;

function load() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }
function store(v) { try { localStorage.setItem(KEY, JSON.stringify(v)); } catch { /* sem storage */ } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function initMapFx(map, { getTools, getFronts }) {
  if (!map || map._fx) return;
  map._fx = true;
  const container = map.getContainer(), reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const small = innerWidth < 700 || (navigator.hardwareConcurrency || 8) <= 4;
  const saved = load();
  const st = { terrain: saved.terrain ?? !small, motion: reduced ? false : (saved.motion ?? true), cols: saved.cols ?? false, tour: false, token: 0 };
  const persist = () => store({ terrain: st.terrain, motion: st.motion, cols: st.cols });

  if (!document.getElementById('mapfx-css')) { const s = document.createElement('style'); s.id = 'mapfx-css'; s.textContent = CSS; document.head.append(s); }
  const bar = document.createElement('div'); bar.className = 'mapfx'; bar.setAttribute('role', 'group'); bar.setAttribute('aria-label', 'Efeitos do mapa');
  const mk = (label, title) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = label; b.title = title; b.setAttribute('aria-pressed', 'false'); bar.append(b); return b; };
  const bTerrain = mk('3D', 'Relevo em 3D com céu e neblina');
  const bMotion = mk('EFEITOS', 'Brilho no eixo e pulso nas frentes críticas');
  const bCols = mk('COLUNAS', 'Colunas 3D proporcionais ao efetivo de cada frente');
  const bTour = mk('APRESENTAR', 'Voo automático pelas frentes (Esc para parar)');
  container.append(bar);
  const card = document.createElement('div'); card.className = 'mapfx-card'; card.hidden = true; container.append(card);
  const sync = () => { bTerrain.setAttribute('aria-pressed', String(st.terrain)); bMotion.setAttribute('aria-pressed', String(st.motion)); bCols.setAttribute('aria-pressed', String(st.cols)); bTour.setAttribute('aria-pressed', String(st.tour)); bTour.textContent = st.tour ? 'PARAR' : 'APRESENTAR'; };

  // ---------- relevo + céu ----------
  function applyTerrain() {
    if (st.terrain) {
      if (!map.getLayer('fx-bg') && map.getStyle()?.layers?.length) map.addLayer({ id: 'fx-bg', type: 'background', paint: { 'background-color': '#34443c' } }, map.getStyle().layers[0].id);
      if (!map.getSource('fx-dem')) map.addSource('fx-dem', { type: 'raster-dem', tiles: DEM_TILES, encoding: 'terrarium', tileSize: 256, maxzoom: 14, attribution: 'Relevo: Mapzen / AWS Open Data' });
      if (!map.getSource('fx-hill-dem')) map.addSource('fx-hill-dem', { type: 'raster-dem', tiles: DEM_TILES, encoding: 'terrarium', tileSize: 256, maxzoom: 14 });
      if (!map.getLayer('fx-hillshade')) map.addLayer({ id: 'fx-hillshade', type: 'hillshade', source: 'fx-hill-dem', paint: { 'hillshade-exaggeration': 0.55, 'hillshade-shadow-color': '#1d2f3d', 'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#3d5a6c' } }, map.getLayer('radar-rail-shadow') ? 'radar-rail-shadow' : undefined);
      map.setTerrain({ source: 'fx-dem', exaggeration: 1.8 });
      map.setSky({ 'sky-color': '#79b5e8', 'horizon-color': '#e8f2fa', 'fog-color': '#f3f7fa', 'sky-horizon-blend': 0.55, 'horizon-fog-blend': 0.6, 'fog-ground-blend': 0.35, 'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 1, 10, 1, 12, 0] });
      if (map.getPitch() < 20 && !st.tour) map.easeTo({ pitch: 52, duration: 1400 });
    } else {
      map.setTerrain(null);
      if (map.getLayer('fx-hillshade')) map.removeLayer('fx-hillshade');
      if (map.getLayer('fx-bg')) map.removeLayer('fx-bg');
      if (!st.tour) map.easeTo({ pitch: 0, bearing: 0, duration: 900 });
    }
    sync();
  }

  // ---------- colunas 3D de efetivo ----------
  let colsSig = '';
  function applyCols() {
    const tools = getTools?.(), fronts = (getFronts?.() || []).filter((f) => !['closed', 'cancelled'].includes(f.effectiveStatus) && f.segments?.length);
    if (!st.cols || !tools) { if (map.getLayer('fx-cols')) map.setLayoutProperty('fx-cols', 'visibility', 'none'); colsSig = ''; return; }
    const sig = fronts.map((f) => `${f.id}:${f.workforce_count}:${f.effectiveStatus}:${f.risk_level}`).join('|');
    if (map.getLayer('fx-cols') && sig === colsSig) { map.setLayoutProperty('fx-cols', 'visibility', 'visible'); return; }
    colsSig = sig;
    const half = 250, features = [];
    for (const f of fronts) {
      const w = Number(f.workforce_count ?? f.workforce ?? 0), s = f.segments[0]; if (!w || !s) continue;
      const c = tools.pointAt((Number(s.kmStart) + Number(s.kmEnd)) / 2); if (!c) continue;
      const dLat = half / 111320, dLon = half / (111320 * Math.cos(c[1] * Math.PI / 180));
      features.push({ type: 'Feature', properties: { id: f.id, w, color: RISK[f.risk_level]?.color || '#667' }, geometry: { type: 'Polygon', coordinates: [[[c[0] - dLon, c[1] - dLat], [c[0] + dLon, c[1] - dLat], [c[0] + dLon, c[1] + dLat], [c[0] - dLon, c[1] + dLat], [c[0] - dLon, c[1] - dLat]]] } });
    }
    const data = { type: 'FeatureCollection', features };
    if (map.getSource('fx-cols')) map.getSource('fx-cols').setData(data);
    else map.addSource('fx-cols', { type: 'geojson', data });
    if (!map.getLayer('fx-cols')) map.addLayer({ id: 'fx-cols', type: 'fill-extrusion', source: 'fx-cols', minzoom: 8, paint: { 'fill-extrusion-color': ['get', 'color'], 'fill-extrusion-opacity': 0.88, 'fill-extrusion-vertical-gradient': true, 'fill-extrusion-height': ['interpolate', ['linear'], ['zoom'], 8, ['*', ['get', 'w'], 220], 11, ['*', ['get', 'w'], 95], 14, ['*', ['get', 'w'], 32]] } });
    else map.setLayoutProperty('fx-cols', 'visibility', 'visible');
  }

  // ---------- animações (eixo + pulsos) ----------
  let lastT = 0, lastStep = -1;
  function ensureMotionLayers() {
    if (map.getSource('radar-rail-axis') && !map.getLayer('fx-flow')) map.addLayer({ id: 'fx-flow', type: 'line', source: 'radar-rail-axis', layout: { 'line-cap': 'butt' }, paint: { 'line-color': '#bff4ff', 'line-width': 2.4, 'line-opacity': 0.95, 'line-dasharray': DASHES[0] } }, map.getLayer('radar-rail-center') ? undefined : undefined);
    if (map.getSource('fronts') && !map.getLayer('fx-glow')) map.addLayer({ id: 'fx-glow', type: 'line', source: 'fronts', filter: HOT, paint: { 'line-color': ['get', 'color'], 'line-width': 18, 'line-blur': 9, 'line-opacity': 0.4 } }, map.getLayer('fronts-shadow') ? 'fronts-shadow' : undefined);
    if (map.getSource('fronts-pts') && !map.getLayer('fx-pulse')) map.addLayer({ id: 'fx-pulse', type: 'circle', source: 'fronts-pts', filter: HOT, paint: { 'circle-color': ['get', 'color'], 'circle-radius': 12, 'circle-opacity': 0.5, 'circle-blur': 0.5 } }, map.getLayer('fronts-pts-shadow') ? 'fronts-pts-shadow' : undefined);
  }
  function frame(t) {
    requestAnimationFrame(frame);
    if (t - lastT < 80 || document.hidden) return;
    lastT = t;
    if (!mapReady(map)) return;
    const on = st.motion;
    ensureMotionLayers();
    const vis = on ? 'visible' : 'none';
    for (const id of ['fx-flow', 'fx-glow', 'fx-pulse']) if (map.getLayer(id) && map.getLayoutProperty(id, 'visibility') !== vis) map.setLayoutProperty(id, 'visibility', vis);
    if (!on) return;
    const step = Math.floor(t / 85) % DASHES.length;
    if (map.getLayer('fx-flow') && step !== lastStep) { lastStep = step; map.setPaintProperty('fx-flow', 'line-dasharray', DASHES[step]); }
    const k = (Math.sin(t / 420) + 1) / 2;
    if (map.getLayer('fx-glow')) map.setPaintProperty('fx-glow', 'line-opacity', 0.15 + 0.5 * k);
    if (map.getLayer('fx-pulse')) { const p = (t % 1600) / 1600; map.setPaintProperty('fx-pulse', 'circle-radius', 10 + 20 * p); map.setPaintProperty('fx-pulse', 'circle-opacity', 0.55 * (1 - p)); }
  }

  // ---------- modo apresentação ----------
  function bearingAt(tools, km) { const a = tools.pointAt(Math.max(0, km - 400)), b = tools.pointAt(km + 400); if (!a || !b) return 0; const y = Math.sin((b[0] - a[0]) * Math.PI / 180) * Math.cos(b[1] * Math.PI / 180), x = Math.cos(a[1] * Math.PI / 180) * Math.sin(b[1] * Math.PI / 180) - Math.sin(a[1] * Math.PI / 180) * Math.cos(b[1] * Math.PI / 180) * Math.cos((b[0] - a[0]) * Math.PI / 180); return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360; }
  function showCard(f) {
    card.replaceChildren();
    const kmA = Number(f.segments[0].kmStart), kmB = Number(f.segments.at(-1).kmEnd);
    const small = document.createElement('small'); small.textContent = `KM ${formatKm(kmA)} → ${formatKm(kmB)}`;
    const strong = document.createElement('strong'); strong.textContent = f.activity_name || 'Frente de serviço';
    const span = document.createElement('span'); const dot = document.createElement('i'); dot.style.background = RISK[f.risk_level]?.color || '#667';
    span.append(dot, `${f.company_name || ''} · ${STATUS[f.effectiveStatus] || ''} · risco ${RISK[f.risk_level]?.label || '-'}${f.workforce_count ? ` · ${f.workforce_count} pessoas` : ''}`);
    card.append(small, strong, span); card.hidden = false;
  }
  function stopTour() { if (!st.tour) return; st.tour = false; st.token++; card.hidden = true; sync(); }
  async function startTour() {
    const tools = getTools?.(); if (!tools) return;
    const my = ++st.token; st.tour = true; sync();
    if (!st.terrain) { st.terrain = true; applyTerrain(); }
    while (st.tour && st.token === my) {
      const fronts = (getFronts?.() || []).filter((f) => f.segments?.length && ['active', 'stopped', 'paused', 'scheduled'].includes(f.effectiveStatus)).sort((a, b) => (['critical', 'high', 'moderate', 'low'].indexOf(a.risk_level) - ['critical', 'high', 'moderate', 'low'].indexOf(b.risk_level)) || Number(a.segments[0].kmStart) - Number(b.segments[0].kmStart)).slice(0, 12);
      card.hidden = true;
      const mid = tools.pointAt(60000) || map.getCenter();
      map.flyTo({ center: mid, zoom: 8.2, pitch: 58, bearing: bearingAt(tools, 60000), duration: 3500, essential: true });
      await sleep(4200); if (!st.tour || st.token !== my) return;
      for (const f of fronts) {
        const km = (Number(f.segments[0].kmStart) + Number(f.segments[0].kmEnd)) / 2, c = tools.pointAt(km); if (!c) continue;
        showCard(f);
        map.flyTo({ center: c, zoom: 13, pitch: 64, bearing: (bearingAt(tools, km) + 25) % 360, duration: 5200, curve: 1.5, essential: true });
        await sleep(9000); if (!st.tour || st.token !== my) return;
      }
      if (!fronts.length) await sleep(5000);
    }
  }
  map.on('movestart', (e) => { if (e.originalEvent && st.tour) stopTour(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') stopTour(); });

  bTerrain.onclick = () => { st.terrain = !st.terrain; persist(); applyTerrain(); };
  bMotion.onclick = () => { st.motion = !st.motion; persist(); sync(); };
  bCols.onclick = () => { st.cols = !st.cols; persist(); applyCols(); sync(); };
  bTour.onclick = () => { st.tour ? stopTour() : startTour(); };

  const boot = () => { if (st.terrain) applyTerrain(); else sync(); setInterval(() => { if (mapReady(map)) applyCols(); }, 1500); requestAnimationFrame(frame); if (new URLSearchParams(location.search).get('apresentar') === '1') setTimeout(startTour, 6000); };
  if (mapReady(map) && map.loaded()) boot(); else map.once('load', boot);
  window.__mapFx = { st, map, applyCols, startTour, stopTour };
}
