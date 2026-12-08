// Launch Radar dashboard — renders window.RADAR (written by main.ts into ../data.js).
// No framework, no network: every number on screen comes from the sealed snapshot.
'use strict';

const R = window.RADAR;
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function money(n) {
  if (n === null || n === undefined) return '—';
  if (Math.abs(n) >= 1e9) return '$' + (n / 1e9).toFixed(2) + 'B';
  if (Math.abs(n) >= 1e6) return '$' + (n / 1e6).toFixed(1) + 'M';
  if (Math.abs(n) >= 1e3) return '$' + (n / 1e3).toFixed(1) + 'K';
  return '$' + n;
}
function pct(n) {
  if (n === null || n === undefined) return '<span class="flat">—</span>';
  const cls = n > 0.05 ? 'up' : n < -0.05 ? 'down' : 'flat';
  return `<span class="${cls}">${n >= 0 ? '+' : ''}${n.toFixed(1)}%</span>`;
}
function ageLabel(days) {
  if (days === null) return 'age unknown';
  if (days < 30) return days + ' days old';
  if (days < 365) return Math.round(days / 30.4) + ' months old';
  return (days / 365).toFixed(1) + ' years old';
}

const state = { q: '', cat: '', chain: '', sort: 'rank', watchOnly: false, selected: R.rows[0] ? R.rows[0].slug : null };
const bySlug = new Map(R.rows.map((r) => [r.slug, r]));
const maxImplied = Math.max(...R.rows.map((r) => r.implied_value_usd));

// ---- header + stats -------------------------------------------------------
$('meta').innerHTML =
  `Snapshot <strong>${esc(R.as_of)}</strong> · model <strong>${esc(R.model_version)}</strong><br>` +
  `Watchlist floor <strong>${money(R.floor_usd)} TVL</strong>`;
$('source').textContent = 'Data: ' + R.source + ' — frozen snapshot, read as-is.';

const topRow = R.rows[0];
const totalImplied = R.rows.reduce((a, r) => a + r.implied_value_usd, 0);
const hot = R.rows.filter((r) => r.change_7d !== null && r.change_7d >= 15).length;
$('stats').innerHTML = [
  [R.board_size, 'protocols ranked', `${R.watchlist_size} watchlist + ${R.early_size} early finds`],
  [money(totalImplied), 'combined implied value', 'if every one launched today'],
  [esc(topRow.name), 'top of the radar', `${money(topRow.implied_value_usd)} implied on ${money(topRow.tvl_usd)} TVL`],
  [hot, 'running hot', 'up 15%+ TVL this week'],
  ['×' + R.global_median_ratio.toFixed(2), 'market price of TVL', 'global median mcap ÷ TVL'],
].map(([v, k, s]) => `<div class="stat"><div class="v">${v}</div><div class="k">${k}</div><div class="s">${s}</div></div>`).join('');

// ---- controls -------------------------------------------------------------
const cats = [...new Set(R.rows.map((r) => r.category || 'Other'))].sort();
$('cat').innerHTML = '<option value="">All categories</option>' + cats.map((c) => `<option>${esc(c)}</option>`).join('');
const chains = [...new Set(R.rows.flatMap((r) => r.chains))].sort();
$('chain').innerHTML = '<option value="">All chains</option>' + chains.map((c) => `<option>${esc(c)}</option>`).join('');

function filtered() {
  const q = state.q.trim().toLowerCase();
  let rows = R.rows.filter((r) => {
    if (state.watchOnly && !r.on_watchlist) return false;
    if (state.cat && (r.category || 'Other') !== state.cat) return false;
    if (state.chain && !r.chains.includes(state.chain)) return false;
    if (q && !(r.name + ' ' + (r.category || '') + ' ' + r.chains.join(' ') + ' ' + r.slug).toLowerCase().includes(q)) return false;
    return true;
  });
  const key = {
    rank: (a, b) => a.rank - b.rank,
    tvl: (a, b) => b.tvl_usd - a.tvl_usd,
    growth: (a, b) => (b.change_7d ?? -999) - (a.change_7d ?? -999),
    age: (a, b) => (b.age_days ?? -1) - (a.age_days ?? -1),
    ratio: (a, b) => b.model.comp_ratio - a.model.comp_ratio,
  }[state.sort];
  return rows.sort(key);
}

function chip(s) {
  return `<span class="tagchip${s === 'Hot momentum' ? ' hot' : ''}">${esc(s)}</span>`;
}

function renderBoard() {
  const rows = filtered();
  $('count').textContent = rows.length + ' of ' + R.board_size + ' protocols';
  $('empty').hidden = rows.length > 0;
  $('rows').innerHTML = rows.map((r) => `
    <tr data-slug="${esc(r.slug)}" class="${r.slug === state.selected ? 'sel' : ''}">
      <td class="num rank">${r.rank}</td>
      <td><span class="pname">${esc(r.name)}${r.on_watchlist ? '<span class="watch" title="On the watchlist">★</span>' : ''}</span>
          <div class="chains">${esc(r.chains.slice(0, 3).join(' · '))}${r.chains.length > 3 ? ' +' + (r.chains.length - 3) : ''}</div></td>
      <td>${esc(r.category || 'Other')}</td>
      <td class="num">${money(r.tvl_usd)}</td>
      <td class="num">${pct(r.change_7d)}</td>
      <td class="num"><span class="val">${money(r.implied_value_usd)}</span>
          <div class="bar"><i style="width:${Math.max(2, (r.implied_value_usd / maxImplied) * 100).toFixed(1)}%"></i></div></td>
      <td class="num">×${r.model.comp_ratio.toFixed(2)}</td>
      <td>${r.signals.map(chip).join('')}</td>
    </tr>`).join('');
  for (const tr of document.querySelectorAll('#rows tr')) {
    tr.addEventListener('click', () => { state.selected = tr.dataset.slug; renderBoard(); renderDetail(); });
  }
}

// ---- detail ---------------------------------------------------------------
function wrow(label, value, note) {
  // bar centred on 1.00x: left of centre is a discount, right is a premium
  const pctPos = Math.min(100, Math.max(0, ((value - 0.5) / 1.0) * 100));
  const mid = 50;
  const left = Math.min(mid, pctPos);
  const width = Math.abs(pctPos - mid);
  const cls = value > 1.001 ? 'pos' : value < 0.999 ? 'neg' : '';
  return `<div class="wrow"><span class="wl">${label}</span>
    <span class="wtrack"><b style="left:${mid}%"></b><i class="${cls}" style="left:${left}%;width:${width}%"></i></span>
    <span class="wv">×${value.toFixed(2)}</span></div>
    ${note ? `<div class="wrow"><span></span><span class="chains">${note}</span><span></span></div>` : ''}`;
}

function renderDetail() {
  const r = bySlug.get(state.selected) || R.rows[0];
  if (!r) return;
  const m = r.model;
  const base = r.tvl_usd * m.comp_ratio;
  const steps = r.farm_steps.map((s) => {
    const cut = s.indexOf(' Cost:');
    const main = cut > 0 ? s.slice(0, cut) : s;
    const meta = cut > 0 ? s.slice(cut + 1) : '';
    return `<li>${esc(main)}<div class="meta2">${esc(meta)}</div></li>`;
  }).join('');
  $('detail').innerHTML = `
    <div class="kicker">Rank #${r.rank}${r.on_watchlist ? ' · watchlist' : ' · early find'}</div>
    <h2>${esc(r.name)}</h2>
    <div class="sub">${esc(r.category || 'Other')} · ${esc(r.chains.join(', ') || 'chain unlisted')} · ${ageLabel(r.age_days)}${r.listed_at ? ' (tracked since ' + esc(r.listed_at) + ')' : ''}</div>
    <div class="bigval">${money(r.implied_value_usd)} <small>implied launch value</small></div>
    <div class="sub">${r.signals.map(chip).join('')}</div>
    <div class="kv">
      <div><div class="k">TVL</div><div class="v">${money(r.tvl_usd)}</div></div>
      <div><div class="k">7-day change</div><div class="v">${pct(r.change_7d)}</div></div>
      <div><div class="k">Category rate</div><div class="v">×${m.comp_ratio.toFixed(2)} TVL</div></div>
      <div><div class="k">Priced from</div><div class="v">${m.comp_peers} live peer${m.comp_peers === 1 ? '' : 's'}</div></div>
    </div>
    <div class="water">
      <h3>How the price is built</h3>
      ${wrow('Base at category rate', 1, `${money(r.tvl_usd)} TVL × ${m.comp_ratio.toFixed(2)} = ${money(Math.round(base))} before adjustments`)}
      ${wrow('Momentum', m.momentum, r.change_7d === null ? 'no 7-day figure reported' : `7-day TVL ${r.change_7d >= 0 ? '+' : ''}${r.change_7d.toFixed(1)}%`)}
      ${wrow('Maturity', m.maturity, ageLabel(r.age_days) + ' — launch readiness')}
      ${wrow('Chain breadth', m.breadth, r.chains.length + (r.chains.length === 1 ? ' chain' : ' chains'))}
    </div>
    <div class="farm">
      <h3>Farm plan</h3>
      <ol>${steps}</ol>
    </div>
    <div class="risk">Read the plan as positioning, not a promise: ${esc(r.name)} may never issue a token, points may never convert, and capital in any protocol can be lost. Size positions so a zero is survivable.</div>`;
}

// ---- panels ---------------------------------------------------------------
$('globalRatio').textContent = '×' + R.global_median_ratio.toFixed(2);
const maxComp = Math.max(...R.comps.map((c) => c.ratio_used));
$('comps').innerHTML = [...R.comps].sort((a, b) => b.ratio_used - a.ratio_used).slice(0, 12).map((c) => `
  <div class="crow"><span class="cn">${esc(c.category)} <small>· ${c.peers} live</small></span>
    <span class="cbar"><i style="width:${((c.ratio_used / maxComp) * 100).toFixed(1)}%"></i></span>
    <span class="cv">×${c.ratio_used.toFixed(2)}</span></div>`).join('');

$('live').innerHTML = R.live.slice(0, 10).map((p) => `
  <div class="crow"><span class="cn">${esc(p.name)} <small>· ${esc(p.category || 'Other')}</small></span>
    <span class="cbar"><i style="width:${Math.min(100, ((p.ratio || 0) / 2) * 100).toFixed(1)}%"></i></span>
    <span class="cv">${p.ratio === null ? '—' : '×' + p.ratio.toFixed(2)}</span></div>`).join('') +
  '<p class="note" style="margin-top:10px">These already trade. Their market caps are the yardsticks — the board above is priced from them, never mixed with them.</p>';

// ---- wiring ---------------------------------------------------------------
$('q').addEventListener('input', (e) => { state.q = e.target.value; renderBoard(); });
$('cat').addEventListener('change', (e) => { state.cat = e.target.value; renderBoard(); });
$('chain').addEventListener('change', (e) => { state.chain = e.target.value; renderBoard(); });
$('sort').addEventListener('change', (e) => { state.sort = e.target.value; renderBoard(); });
$('watchOnly').addEventListener('change', (e) => { state.watchOnly = e.target.checked; renderBoard(); });

renderBoard();
renderDetail();
