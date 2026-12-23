// Carte interactive (Leaflet + fond Natural Earth 1:110m servi localement : aucun appel externe).
// Chaque cercle est placé au CENTROÏDE du pays déduit : ce n'est pas la localisation
// de la victime. Taille ∝ √(revendications) — une seule teinte (magnitude).
import { h, num } from './ui.js';

/* global L, topojson */
let current = null;
let geoCache = null;
const CAMEROON_NUMERIC = '120'; // ISO 3166-1 numérique

export function destroyMap() { if (current) { current.remove(); current = null; } }

/** Évite les traits horizontaux des pays traversant l'antiméridien (Russie, Fidji). */
function unwrapRing(ring) {
  for (let i = 1; i < ring.length; i += 1) {
    const d = ring[i][0] - ring[i - 1][0];
    if (Math.abs(d) > 180) ring[i] = [ring[i][0] - 360 * Math.sign(d), ring[i][1]];
  }
}

async function worldGeometry() {
  if (geoCache) return geoCache;
  const topo = await (await fetch('/vendor/world-atlas/countries-110m.json', { credentials: 'same-origin' })).json();
  geoCache = topojson.feature(topo, topo.objects.countries);
  geoCache.features = geoCache.features.filter((f) => String(f.id) !== '010'); // Antarctique : anneau passant par le pôle
  for (const { geometry: g } of geoCache.features) {
    (g.type === 'Polygon' ? [g.coordinates] : g.coordinates).forEach((poly) => poly.forEach(unwrapRing));
  }
  return geoCache;
}

export async function worldMap(container, items, { onSelect, highlight = ['CM'] } = {}) {
  destroyMap();
  if (!window.L || !window.topojson) { container.append(h('div.empty', 'Bibliothèque cartographique indisponible')); return null; }
  const map = L.map(container, {
    worldCopyJump: false, minZoom: 1, maxZoom: 6, zoomSnap: 0.25, scrollWheelZoom: false, attributionControl: true,
    maxBounds: [[-75, -200], [88, 200]], maxBoundsViscosity: 0.8,
  }).setView([18, 12], 1.75);
  current = map;
  map.attributionControl.setPrefix(false).addAttribution('Fond : Natural Earth · centroïdes : mledoze/countries (ODbL)');
  map.on('focus', () => map.scrollWheelZoom.enable());
  map.on('blur', () => map.scrollWheelZoom.disable());

  try {
    const geo = await worldGeometry();
    if (current !== map) return null;
    L.geoJSON(geo, {
      interactive: false,
      style: (f) => (String(f.id) === CAMEROON_NUMERIC
        ? { color: '#00FF9C', weight: 1.5, fillColor: '#0f3a2c', fillOpacity: 1 }
        : { color: '#2A364C', weight: 0.7, fillColor: '#1B2537', fillOpacity: 1 }),
    }).addTo(map);
  } catch { /* fond indisponible : cercles seuls */ }

  const max = Math.max(1, ...items.map((i) => i.count));
  const sorted = [...items].filter((i) => i.lat !== null && i.lng !== null).sort((a, b) => b.count - a.count); // petits cercles au-dessus
  for (const it of sorted) {
    const hl = highlight.includes(it.code);
    const r = 4 + 24 * Math.sqrt(it.count / max);
    const m = L.circleMarker([it.lat, it.lng], {
      radius: r, color: hl ? '#00FF9C' : '#0B111C', weight: hl ? 2.5 : 1.2,
      fillColor: hl ? '#00FF9C' : '#00B8FF', fillOpacity: hl ? 0.6 : 0.5,
    }).addTo(map);
    const tip = document.createElement('div');
    tip.append(h('b', it.name), h('br'), `${num(it.count)} revendication${it.count > 1 ? 's' : ''}`, h('br'), h('span', { style: { color: '#8492A6' } }, `${num(it.groups)} groupe${it.groups > 1 ? 's' : ''} · pays déduit`));
    m.bindTooltip(tip, { className: 'akira-tip', direction: 'top', sticky: true });
    if (onSelect) m.on('click', () => onSelect(it));
  }
  setTimeout(() => { if (current === map) map.invalidateSize(); }, 60);
  return map;
}
