// Graphiques (Chart.js, servi localement). Règles appliquées :
//  - une seule échelle Y par graphique (jamais de double axe) ;
//  - palette catégorielle validée (8 teintes, ordre fixe, jamais recyclée) sur fond #151D2B ;
//  - la couleur suit l'entité (groupe), pas son rang ;
//  - traits fins, grille discrète, info-bulle au survol, légende dès 2 séries, vue tableau.
import { h, num, append, clear } from './ui.js';
import { icon } from './icons.js';

/* global Chart */
export const CATEGORICAL = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
export const SINGLE = '#00B8FF';
export const NEUTRAL = '#5B6678';
const GRID = '#1E2839';
const TICK = '#8492A6';

let configured = false;
function configure() {
  if (configured || !window.Chart) return;
  configured = true;
  Chart.defaults.color = TICK;
  Chart.defaults.font.family = '"Inter", "Segoe UI", system-ui, sans-serif';
  Chart.defaults.font.size = 11;
  Chart.defaults.borderColor = GRID;
  Chart.defaults.animation.duration = 350;
  Chart.defaults.maintainAspectRatio = false;
  Chart.defaults.plugins.legend.display = false; // légende HTML dédiée
  Object.assign(Chart.defaults.plugins.tooltip, {
    backgroundColor: '#1B2537', borderColor: '#2D3A52', borderWidth: 1, titleColor: '#E6EDF7', bodyColor: '#E6EDF7',
    padding: 10, cornerRadius: 6, boxPadding: 4, titleFont: { family: '"JetBrains Mono", ui-monospace, monospace', size: 11, weight: '600' },
  });
}

/** Attribution stable des couleurs : une entité garde sa teinte tant qu'elle reste affichée. */
export class ColorAssigner {
  constructor(palette = CATEGORICAL) { this.palette = palette; this.map = new Map(); }
  assign(names) {
    const keep = new Set(names);
    for (const k of [...this.map.keys()]) if (!keep.has(k)) this.map.delete(k);
    for (const n of names) {
      if (this.map.has(n)) continue;
      const used = new Set(this.map.values());
      const free = this.palette.find((c) => !used.has(c));
      if (free) this.map.set(n, free);
    }
    return names.map((n) => this.map.get(n) || NEUTRAL);
  }
}

const registry = new Set();
export function destroyCharts() { for (const c of registry) c.destroy(); registry.clear(); }

function make(canvas, config) {
  configure();
  if (!window.Chart) { canvas.replaceWith(h('div.empty', 'Bibliothèque graphique indisponible')); return null; }
  const chart = new Chart(canvas, config);
  registry.add(chart);
  return chart;
}

const scaleY = (extra = {}) => ({
  beginAtZero: true, border: { display: false }, grid: { color: GRID, drawTicks: false }, ticks: { padding: 8, precision: 0, callback: (v) => num(v) }, ...extra,
});
const scaleX = (extra = {}) => ({ grid: { display: false }, border: { color: '#2A364C' }, ticks: { maxRotation: 0, autoSkipPadding: 14 }, ...extra });

/** Séries temporelles (1 à 8 séries, même unité). */
export function lineChart(canvas, { labels, series, area = series.length === 1, onClickIndex, stepped }) {
  return make(canvas, {
    type: 'line',
    data: {
      labels,
      datasets: series.map((s) => ({
        label: s.name, data: s.data, borderColor: s.color, backgroundColor: area ? hexA(s.color, 0.14) : s.color,
        fill: area ? 'origin' : false, borderWidth: 2, cubicInterpolationMode: 'monotone', pointRadius: 0, pointHoverRadius: 4,
        pointHoverBorderWidth: 2, pointHoverBackgroundColor: '#151D2B', stepped: stepped || false,
        segment: s.partial ? { borderDash: (ctx) => ((ctx.p0DataIndex === 0 && s.partial[0]) || s.partial[ctx.p1DataIndex] ? [4, 4] : undefined) } : undefined,
      })),
    },
    options: {
      interaction: { mode: 'index', intersect: false },
      scales: { x: scaleX(), y: scaleY() },
      plugins: {
        tooltip: { callbacks: { label: (ctx) => ` ${series.length > 1 ? `${ctx.dataset.label} : ` : ''}${num(ctx.parsed.y)} revendication${ctx.parsed.y > 1 ? 's' : ''}` } },
        crosshair: true,
      },
      onClick: onClickIndex ? (_e, els) => { if (els[0]) onClickIndex(els[0].index); } : undefined,
    },
    plugins: [crosshairPlugin],
  });
}

/** Barres horizontales triées (classements). */
export function barChart(canvas, { labels, data, colors, onClick, valueSuffix = 'revendication' }) {
  return make(canvas, {
    type: 'bar',
    data: { labels, datasets: [{ data, backgroundColor: colors || SINGLE, borderRadius: { topRight: 4, bottomRight: 4 }, borderSkipped: 'start', barPercentage: 0.72, categoryPercentage: 0.9, maxBarThickness: 22 }] },
    options: {
      indexAxis: 'y',
      layout: { padding: { right: 44 } },
      scales: {
        x: scaleY({ grid: { color: GRID, drawTicks: false } }),
        y: { grid: { display: false }, border: { color: '#2A364C' }, ticks: { color: '#C9D3E1', autoSkip: false, callback(v) { const l = this.getLabelForValue(v); return l.length > 26 ? `${l.slice(0, 25)}…` : l; } } },
      },
      plugins: { tooltip: { callbacks: { label: (ctx) => ` ${num(ctx.parsed.x)} ${valueSuffix}${ctx.parsed.x > 1 ? 's' : ''}` } } },
      onClick: onClick ? (_e, els) => { if (els[0]) onClick(els[0].index); } : undefined,
      onHover: onClick ? (e, els) => { e.native.target.style.cursor = els.length ? 'pointer' : 'default'; } : undefined,
    },
    plugins: [valueLabels],
  });
}

/** Barres verticales (série mensuelle d'un groupe). */
export function columnChart(canvas, { labels, data, color = SINGLE }) {
  return make(canvas, {
    type: 'bar',
    data: { labels, datasets: [{ data, backgroundColor: color, borderRadius: { topLeft: 3, topRight: 3 }, borderSkipped: 'start', barPercentage: 0.85, categoryPercentage: 0.9 }] },
    options: {
      scales: { x: scaleX(), y: scaleY() },
      plugins: { tooltip: { callbacks: { label: (ctx) => ` ${num(ctx.parsed.y)} revendication${ctx.parsed.y > 1 ? 's' : ''}` } } },
    },
  });
}

// Ligne verticale suivant le survol (séries temporelles)
const crosshairPlugin = {
  id: 'crosshair',
  afterDraw(chart) {
    const act = chart.tooltip && chart.tooltip.getActiveElements();
    if (!act || !act.length) return;
    const { ctx, chartArea } = chart; const x = act[0].element.x;
    ctx.save(); ctx.strokeStyle = 'rgba(230,237,247,.25)'; ctx.lineWidth = 1; ctx.setLineDash([3, 3]);
    ctx.beginPath(); ctx.moveTo(x, chartArea.top); ctx.lineTo(x, chartArea.bottom); ctx.stroke(); ctx.restore();
  },
};

// Valeur en bout de barre (étiquetage direct, sobre)
const valueLabels = {
  id: 'valueLabels',
  afterDatasetsDraw(chart) {
    const { ctx } = chart; const meta = chart.getDatasetMeta(0);
    ctx.save(); ctx.fillStyle = '#C9D3E1'; ctx.font = '600 11px "JetBrains Mono", ui-monospace, monospace'; ctx.textBaseline = 'middle';
    meta.data.forEach((bar, i) => {
      const v = chart.data.datasets[0].data[i];
      ctx.fillText(num(v), bar.x + 6, bar.y);
    });
    ctx.restore();
  },
};

function hexA(hex, a) {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
}

/** Légende HTML (identité jamais portée par la couleur seule : nom écrit à côté du repère). */
export function legend(items) {
  return h('div.chart-legend', { role: 'list' }, items.map((it) => h('span', { role: 'listitem' }, h('i', { style: { background: it.color } }), it.name, it.value !== undefined ? h('span.muted', ` ${num(it.value)}`) : null)));
}

/**
 * Bloc graphique avec bascule graphique ⇄ tableau (accessibilité, lecture exacte).
 * build(canvas) dessine le graphique ; table = { columns: [...], rows: [[...]] }.
 */
export function chartBlock({ build, table, height = 'normal', before }) {
  const canvas = h('canvas', { role: 'img', 'aria-label': table ? `Graphique — ${table.caption || ''}` : 'Graphique' });
  const box = h(`div.chart-box${height === 'tall' ? '.tall' : height === 'short' ? '.short' : ''}`, canvas);
  const tableBox = h('div.table-wrap.hidden', { style: { maxHeight: height === 'tall' ? '360px' : '280px', overflowY: 'auto' } });
  const wrap = h('div', before || null, box, tableBox);
  let built = false;
  const show = () => { if (!built) { built = true; requestAnimationFrame(() => build(canvas)); } };
  const toggle = h('button.icon-btn', { type: 'button', title: 'Afficher en tableau', 'aria-label': 'Basculer graphique / tableau', on: { click: () => {
    const toTable = tableBox.classList.contains('hidden');
    box.classList.toggle('hidden', toTable); tableBox.classList.toggle('hidden', !toTable);
    clear(toggle).append(icon(toTable ? 'chart' : 'table'));
    toggle.title = toTable ? 'Afficher le graphique' : 'Afficher en tableau';
    if (toTable && !tableBox.firstChild && table) append(tableBox, [renderTable(table)]);
  } } }, icon('table'));
  show();
  return { el: wrap, toggle };
}

function renderTable({ columns, rows, caption }) {
  return h('table.data', caption ? h('caption.sr-only', caption) : null,
    h('thead', h('tr', columns.map((c, i) => h(`th${i > 0 ? '.num' : ''}`, { scope: 'col' }, c)))),
    h('tbody', rows.map((r) => h('tr', r.map((v, i) => h(`td${i > 0 ? '.num' : ''}`, typeof v === 'number' ? num(v) : v))))));
}
