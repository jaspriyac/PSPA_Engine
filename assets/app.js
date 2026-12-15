/*
  PSPA dashboard client (static-site port of PspaJs.html + PspaProofJs.html).
  Every sheet-derived string goes through e() (HTML escape) before innerHTML.
*/
var PSPA = { data: null, tab: 'exec', rendered: {}, loading: false };
var PSPA_ACTIONS = ['Promote / Protect', 'Grow', 'Coach', 'Coach Urgently', 'Review / Offboard'];
var PSPA_DIMN = ['Customer Experience', 'Fulfillment Reliability', 'Operational Speed', 'Price Competitiveness', 'Consistency'];
var PSPA_SHORT = ['Experience', 'Reliability', 'Speed', 'Price', 'Consistency'];
var PSPA_DIMK = ['dim_cx', 'dim_fulfillment', 'dim_speed', 'dim_price', 'dim_consistency'];
var PSPA_EVENTS = [{ m: '2017-11', label: 'Black Friday' }, { m: '2018-02', label: 'Delivery disruption', dy: 14 }];

/* ------------------------------------------------------------ utilities --- */
function e(v) {
  return String(v == null ? '' : v).replace(/[&<>"']/g, function(c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function el(id) { return document.getElementById(id); }
function pick(o) { for (var i = 1; i < arguments.length; i++) { var v = o[arguments[i]]; if (v !== undefined && v !== null && v !== '') return v; } return null; }
function pspaCss(n) { return getComputedStyle(document.querySelector('.pspa-root')).getPropertyValue(n).trim() || '#888'; }
function pspaC() {
  return { c1: pspaCss('--chart-1'), c2: pspaCss('--chart-2'), c3: pspaCss('--chart-3'), c4: pspaCss('--chart-4'), c5: pspaCss('--chart-5'),
    ok: pspaCss('--success'), warn: pspaCss('--warning'), err: pspaCss('--error'), grid: pspaCss('--border'), fg: pspaCss('--text'),
    mut: pspaCss('--text-soft'), prim: pspaCss('--primary') };
}
function fmtBRL(v) { return v == null ? '—' : 'R$' + Math.round(v).toLocaleString('en-US'); }
function fmtK(v) { v = v || 0; return v >= 1e6 ? 'R$' + (v / 1e6).toFixed(2) + 'M' : v >= 1e3 ? 'R$' + (v / 1e3).toFixed(0) + 'k' : 'R$' + Math.round(v); }
function f1(v) { return v == null || v === '' || isNaN(v) ? '—' : (+v).toFixed(1); }
function fx(v, d) { return v == null || v === '' || isNaN(v) ? '—' : (+v).toFixed(d); }
function fp(p) { return p == null || p === '' ? '—' : (+p < 1e-4 ? '< 0.0001' : (+p).toFixed(4)); }
function isTrue(v) { return v === true || String(v).toUpperCase() === 'TRUE'; }
function actColor(a) { var c = pspaC(); return ({ 'Promote / Protect': c.ok, 'Grow': c.c1, 'Coach': c.warn, 'Coach Urgently': c.c4, 'Review / Offboard': c.err })[a] || c.mut; }
function actChip(a) { var col = actColor(a); return '<span class="chip" style="border-color:' + col + ';color:' + col + '">' + e(a) + '</span>'; }

/* ----------------------------------------------------------------- data --- */
async function pspaLoad(month, force) {
  if (PSPA.loading) return;
  PSPA.loading = true;
  el('pspaStatus').textContent = 'Loading ' + (month || 'latest month') + '…';
  try {
    await PSPA_DATA.loadAll(force);
    var d = PSPA_DATA.getDashboard(month || '');
    PSPA.data = d;
    PSPA.rendered = {};
    el('pspaMonth').innerHTML = d.months.slice().reverse().map(function(m) {
      return '<option value="' + e(m) + '"' + (m === d.month ? ' selected' : '') + '>' + e(m) + (m === d.latest ? ' (latest)' : '') + '</option>';
    }).join('');
    el('pspaHdrMonth').textContent = d.month;
    el('pspaHdrNote').textContent = (d.split === 'train' ? '2017 (train / calibration year)' : '2018 (test year)') +
      ' · ' + (d.kpi.sellers || 0) + ' scored sellers · decisions use the 3-month PHS and 3-month standards' +
      (d.isLatest ? '' : ' · next-month predictions exist only for the latest month');
    el('pspaStatus').textContent = 'Source: ' + (d.source || 'data/pspa.json') + ' · data snapshot ' +
      (d.generatedAt ? new Date(d.generatedAt).toLocaleString() : '—');
    pspaShow(PSPA.tab);
  } catch (err) {
    el('pspaStatus').textContent = 'Could not load data: ' + (err && err.message ? err.message : err);
  } finally {
    PSPA.loading = false;
  }
}

function pspaBoot() {
  document.querySelectorAll('.pspa-root .tab-btn').forEach(function(b) {
    b.addEventListener('click', function() { pspaShow(b.dataset.tab); });
  });
  el('pspaMonth').addEventListener('change', function() { pspaLoad(el('pspaMonth').value); });
  el('pspaLatestBtn').addEventListener('click', function() { pspaLoad(''); });
  el('pspaRefreshBtn').addEventListener('click', function() { pspaLoad(PSPA.data ? PSPA.data.month : '', true); });
  el('fAction').addEventListener('change', renderWatch);
  el('fPeer').addEventListener('change', renderWatch);
  el('sellerSel').addEventListener('change', function() { renderSeller(+el('sellerSel').value); });
  var hashTab = location.hash.replace('#', '');
  if (hashTab && el('tab-' + hashTab)) PSPA.tab = hashTab;
  pspaLoad('');
}

function pspaShow(tab) {
  PSPA.tab = tab;
  if (history.replaceState) history.replaceState(null, '', '#' + tab);
  document.querySelectorAll('.pspa-root .tab-btn').forEach(function(b) { b.setAttribute('aria-selected', b.dataset.tab === tab); });
  document.querySelectorAll('.pspa-root section[id^="tab-"]').forEach(function(s) { s.classList.toggle('hidden', s.id !== 'tab-' + tab); });
  if (!PSPA.data) return;
  if (!PSPA.rendered[tab]) {
    ({ exec: renderExec, seller: initSeller, trends: renderTrends, actions: initWatch, proof: renderProof, insights: renderInsights })[tab]();
    PSPA.rendered[tab] = true;
  }
}

/* --------------------------------------------------------------- charts --- */
function lineChart(node, months, series, opts) {
  opts = opts || {};
  var c = pspaC(), W = Math.max(640, node.clientWidth || 640), H = opts.h || 240, P = { l: 44, r: 16, t: 16, b: 36 };
  var all = [];
  series.forEach(function(s) { s.values.forEach(function(v) { if (v != null) all.push(v); }); });
  var ymin = opts.ymin != null ? opts.ymin : Math.min.apply(null, [0].concat(all));
  var ymax = opts.ymax != null ? opts.ymax : Math.ceil(Math.max.apply(null, all.concat([1])) / 10) * 10;
  var x = function(i) { return P.l + i * (W - P.l - P.r) / Math.max(1, months.length - 1); };
  var y = function(v) { return H - P.b - (v - ymin) / (ymax - ymin) * (H - P.t - P.b); };
  var s = '<svg width="' + W + '" height="' + H + '" viewBox="0 0 ' + W + ' ' + H + '">';
  var ti = months.indexOf('2018-01');
  if (ti > 0) { var hw = (x(1) - x(0)) / 2; s += '<rect x="' + (x(ti) - hw) + '" y="' + P.t + '" width="' + (W - P.r - x(ti) + hw) + '" height="' + (H - P.t - P.b) + '" fill="' + c.prim + '" opacity="0.07"/>'; }
  for (var k = 0; k <= 4; k++) { var v = ymin + k * (ymax - ymin) / 4; s += '<line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + y(v) + '" y2="' + y(v) + '" stroke="' + c.grid + '"/><text x="' + (P.l - 6) + '" y="' + (y(v) + 4) + '" text-anchor="end">' + Math.round(v) + (opts.unit || '') + '</text>'; }
  months.forEach(function(m, i) { if (i % 2 === 0 || i === months.length - 1) s += '<text x="' + x(i) + '" y="' + (H - P.b + 16) + '" text-anchor="middle">' + e(m.slice(2)) + '</text>'; });
  (opts.events || []).forEach(function(ev) { var i = months.indexOf(ev.m); if (i >= 0) s += '<line x1="' + x(i) + '" x2="' + x(i) + '" y1="' + P.t + '" y2="' + (H - P.b) + '" stroke="' + c.err + '" stroke-dasharray="3 3" opacity="0.7"/><text x="' + (x(i) + 3) + '" y="' + (P.t + 12 + (ev.dy || 0)) + '" style="fill:' + c.err + '">' + e(ev.label) + '</text>'; });
  if (opts.mark) { var mi = months.indexOf(opts.mark); if (mi >= 0) s += '<line x1="' + x(mi) + '" x2="' + x(mi) + '" y1="' + P.t + '" y2="' + (H - P.b) + '" stroke="' + c.fg + '" stroke-width="2" opacity="0.6"/>'; }
  if (opts.hline != null) s += '<line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + y(opts.hline) + '" y2="' + y(opts.hline) + '" stroke="' + c.mut + '" stroke-dasharray="5 4"/>';
  series.forEach(function(se) {
    var pts = [];
    se.values.forEach(function(v, i) { if (v != null) pts.push(x(i) + ',' + y(v)); });
    s += '<polyline fill="none" stroke="' + se.color + '" stroke-width="' + (se.w || 2.2) + '"' + (se.dash ? ' stroke-dasharray="6 4"' : '') + ' opacity="' + (se.op || 1) + '" points="' + pts.join(' ') + '"/>';
    se.values.forEach(function(v, i) {
      if (v == null) return;
      var big = se.dots && se.dots.indexOf(months[i]) !== -1;
      s += '<circle cx="' + x(i) + '" cy="' + y(v) + '" r="' + (big ? 5 : 2.5) + '" fill="' + (big ? c.err : se.color) + '"><title>' + e(months[i]) + ': ' + f1(v) + (opts.unit || '') + ' (' + e(se.name) + ')</title></circle>';
    });
  });
  node.innerHTML = s + '</svg>';
}

/* ------------------------------------------------------------ executive --- */
function renderExec() {
  var d = PSPA.data, k = d.kpi, c = pspaC();
  var cards = [
    ['Healthy sales share', f1(k.healthy) + '%', 'Sales from sellers passing all 3-month standards (north star)', c.ok],
    ['Sales at risk (month)', fmtBRL(k.at_risk), 'Monthly sales from sellers breaking a standard', c.err],
    ['Expected next-month risk', k.egar == null ? '—' : fmtBRL(k.egar), k.egar == null ? 'Model predictions exist for the latest month only' : 'Σ 3-mo sales × predicted breach probability', c.warn],
    ['Sellers meeting standards', f1(k.pass) + '%', k.confirmed + ' confirmed · ' + k.uncertain + ' uncertain breaches', c.c1],
    ['Marketplace defect rate', f1(k.odr) + '%', 'Late dispatch OR cancel OR 1–2 star review', c.c4],
    ['Avg Partner Health Score', f1(k.phs), '3-month PHS, peer-normalized 0–100', c.c2]
  ];
  el('kpis').innerHTML = cards.map(function(cd) {
    return '<div class="card" style="border-top:3px solid ' + cd[3] + '"><div class="text-xs muted">' + e(cd[0]) + '</div>' +
      '<div class="text-2xl font-semibold tabular-nums mt-1">' + e(cd[1]) + '</div><div class="text-xs muted mt-1">' + e(cd[2]) + '</div></div>';
  }).join('');
  var months = d.monthly.map(function(m) { return m.month; });
  lineChart(el('chartHealthy'), months, [
    { name: 'Healthy sales share', values: d.monthly.map(function(m) { return m.healthy; }), color: c.ok },
    { name: 'Sellers meeting standards', values: d.monthly.map(function(m) { return m.pass; }), color: c.c1, dash: true }
  ], { ymin: 40, ymax: 100, unit: '%', events: PSPA_EVENTS, mark: d.month });
  var q = d.quad;
  var cell = function(key, title, act, col) {
    return '<div class="rounded-md p-3 border" style="border-color:' + col + ';background:color-mix(in srgb, ' + col + ' 10%, transparent)">' +
      '<div class="text-xs muted">' + e(title) + '</div><div class="text-2xl font-semibold tabular-nums">' + (q[key] || 0) + '</div>' +
      '<div class="text-xs" style="color:' + col + '">' + e(act) + '</div></div>';
  };
  el('quad').innerHTML = '<div class="grid gap-2 items-stretch text-xs" style="grid-template-columns:auto 1fr 1fr">' +
    '<div></div><div class="text-center muted">Low value</div><div class="text-center muted">High value</div>' +
    '<div class="flex items-center muted">High<br>health</div>' + cell('HL', 'PHS ≥ 50', 'Grow', c.c1) + cell('HH', 'PHS ≥ 50', 'Promote / Protect', c.ok) +
    '<div class="flex items-center muted">Low<br>health</div>' + cell('LL', 'PHS < 50', 'Coach / Review', c.err) + cell('LH', 'PHS < 50', 'Coach urgently', c.c4) +
    '</div><div class="text-xs muted mt-2">Sellers breaking a standard go to Coach Urgently / Review regardless of PHS.</div>';
  var maxN = Math.max.apply(null, PSPA_ACTIONS.map(function(a) { return d.action_mix[a] || 0; }).concat([1]));
  el('actionMix').innerHTML = PSPA_ACTIONS.map(function(a) {
    var n = d.action_mix[a] || 0, g = d.action_gmv[a] || 0;
    return '<div class="flex items-center gap-2 py-1.5"><div class="w-36 shrink-0 text-sm truncate">' + e(a) + '</div>' +
      '<div class="flex-1 min-w-0 h-5 rounded overflow-hidden" style="background:var(--border)"><div class="h-full" style="width:' + (n / maxN * 100) + '%;background:' + actColor(a) + '"></div></div>' +
      '<div class="w-10 text-right tabular-nums text-sm">' + n + '</div><div class="w-16 text-right tabular-nums text-xs muted">' + e(fmtK(g)) + '</div></div>';
  }).join('');
  var peers = d.peer.slice().sort(function(a, b) { return b.gmv - a.gmv; });
  el('peerTbl').innerHTML = '<thead><tr><th>Peer group</th><th class="text-right">Sellers</th><th class="text-right">Pass %</th><th class="text-right">Avg 3-mo PHS</th><th class="text-right">3-mo sales</th></tr></thead><tbody>' +
    peers.map(function(p) {
      var col = p.pass_pct < 75 ? c.err : p.pass_pct >= 90 ? c.ok : c.fg;
      return '<tr><td>' + e(p.peer_group) + '</td><td class="text-right tabular-nums">' + p.sellers + '</td><td class="text-right tabular-nums" style="color:' + col + '">' + f1(p.pass_pct) + '%</td>' +
        '<td class="text-right tabular-nums">' + f1(p.phs) + '</td><td class="text-right tabular-nums">' + e(fmtK(p.gmv)) + '</td></tr>';
    }).join('') + '</tbody>';
  el('execSoWhat').innerHTML = '<div class="font-semibold mb-1">So what? (engine insights, whole period)</div><ul class="list-disc pl-5 space-y-1 muted">' +
    d.insights.slice(0, 3).map(function(i) { return '<li><b class="strong">' + e(i.finding) + ':</b> ' + e(i.evidence) + ' <i>→ ' + e(i.action) + '</i></li>'; }).join('') + '</ul>';
}

/* --------------------------------------------------------------- seller --- */
function radar(node, vals, peer) {
  var c = pspaC(), S = 280, R = 100, cx = S / 2, cy = S / 2 + 6, n = 5;
  var pt = function(i, v) { var a = -Math.PI / 2 + i * 2 * Math.PI / n; return [cx + Math.cos(a) * R * (v || 0) / 100, cy + Math.sin(a) * R * (v || 0) / 100]; };
  var poly = function(arr) { return arr.map(function(v, i) { return pt(i, v).join(','); }).join(' '); };
  var s = '<svg width="' + S + '" height="' + S + '" viewBox="0 0 ' + S + ' ' + S + '">';
  [25, 50, 75, 100].forEach(function(r) { s += '<polygon points="' + poly([r, r, r, r, r]) + '" fill="none" stroke="' + c.grid + '"/>'; });
  for (var i = 0; i < n; i++) { var p = pt(i, 100), l = pt(i, 122); s += '<line x1="' + cx + '" y1="' + cy + '" x2="' + p[0] + '" y2="' + p[1] + '" stroke="' + c.grid + '"/><text x="' + l[0] + '" y="' + (l[1] + 4) + '" text-anchor="middle">' + PSPA_SHORT[i] + '</text>'; }
  s += '<polygon points="' + poly(peer) + '" fill="none" stroke="' + c.mut + '" stroke-dasharray="5 4" stroke-width="1.6"/>';
  s += '<polygon points="' + poly(vals) + '" fill="' + c.c1 + '" fill-opacity="0.22" stroke="' + c.c1 + '" stroke-width="2"/>';
  node.innerHTML = s + '</svg>';
}
function initSeller() {
  var d = PSPA.data;
  el('sellerSel').innerHTML = d.sellers.map(function(s, i) { return '<option value="' + i + '">' + e(s.id) + ' · ' + e(s.peer) + ' · PHS ' + f1(s.phs3) + '</option>'; }).join('');
  if (d.sellers.length) renderSeller(0); else el('sellerCard').textContent = 'No scorable sellers this month.';
}
function renderSeller(idx) {
  var d = PSPA.data, s = d.sellers[idx], c = pspaC();
  if (!s) return;
  var pd = d.peer_dims[s.peer] || {};
  var peer = PSPA_DIMK.map(function(k) { return pd[k] == null ? 50 : pd[k]; });
  var weakest = s.dims.map(function(v, i) { return [v == null ? 999 : v, i]; }).sort(function(a, b) { return a[0] - b[0]; })[0][1];
  var col = s.phs3 >= 50 ? c.ok : c.err;
  var gate = s.passes ? '<span class="chip">Passes 3-month standards</span>' :
    '<span class="chip" style="color:' + c.err + ';border-color:' + c.err + '">' + (s.confirmed ? 'Confirmed' : 'Uncertain') + ' breach: ' + e(s.breaches) + '</span>';
  el('sellerCard').innerHTML =
    '<div class="flex items-start justify-between gap-2"><div><div class="text-xs muted">Seller</div><div class="font-mono font-semibold">' + e(s.id) + '…</div>' +
    '<div class="text-xs muted">' + e(s.peer) + '</div></div><div class="text-right"><div class="text-xs muted">3-month PHS (' + e(s.month) + ')</div>' +
    '<div class="text-3xl font-semibold tabular-nums" style="color:' + col + '">' + f1(s.phs3) + '</div><div class="text-xs muted">monthly ' + f1(s.phs) + '</div></div></div>' +
    '<div class="flex flex-wrap gap-2">' + actChip(s.action) + ' ' + gate + '<span class="chip">Trend: ' + e(s.trend || '—') + '</span><span class="chip">' + e(s.conf) + ' confidence</span></div>' +
    '<div class="grid grid-cols-2 gap-2 text-sm">' +
    '<div><div class="text-xs muted">3-month sales</div><div class="tabular-nums">' + e(fmtBRL(s.gmv3)) + '</div></div>' +
    '<div><div class="text-xs muted">Next-month breach risk</div><div class="tabular-nums">' + (s.risk != null ? f1(s.risk) + '%' : '—') + '</div></div>' +
    '<div><div class="text-xs muted">Avg review</div><div class="tabular-nums">' + (s.rev != null ? (+s.rev).toFixed(2) + ' stars' : '—') + '</div></div>' +
    '<div><div class="text-xs muted">Dispatch time</div><div class="tabular-nums">' + (s.disp != null ? (+s.disp).toFixed(2) + ' days' : '—') + '</div></div></div>' +
    '<div class="rounded-md p-2 text-sm" style="background:color-mix(in srgb, ' + c.warn + ' 12%, transparent)"><b>Coach on:</b> ' + PSPA_DIMN[weakest] +
    ' (score ' + f1(s.dims[weakest]) + ' vs. peer ' + f1(peer[weakest]) + ')</div>';
  radar(el('radar'), s.dims, peer);
  var std = [['Order defect rate', s.odr, 33], ['Late dispatch rate', s.ld, 18], ['Negative review rate', s.neg, 22]];
  var hasRates = std.some(function(r) { return r[1] != null; });
  if (hasRates) {
    el('stdCheck').innerHTML = std.map(function(r) {
      var bad = r[1] != null && r[1] > r[2], cl = bad ? c.err : c.ok, w = Math.min(100, (r[1] || 0) / 60 * 100);
      return '<div><div class="flex justify-between text-sm"><span>' + r[0] + '</span><span class="tabular-nums" style="color:' + cl + '">' + f1(r[1]) + '% ' + (bad ? 'over' : 'ok') + '</span></div>' +
        '<div class="relative h-3 rounded mt-1" style="background:var(--border)"><div class="h-full rounded" style="width:' + w + '%;background:' + cl + '"></div>' +
        '<div class="absolute h-[18px] w-[2px]" style="top:-3px;left:' + (r[2] / 60 * 100) + '%;background:' + c.fg + '"></div></div><div class="text-xs muted">Limit ' + r[2] + '%</div></div>';
    }).join('') + (s.freight != null ? '<div class="text-xs muted">Freight share: ' + f1(s.freight) + '% (scored in Price, not a standard)</div>' : '');
  } else {
    var tag = function(label, on, colr) { return '<div class="flex justify-between text-sm"><span>' + label + '</span><span class="chip" style="color:' + colr + ';border-color:' + colr + '">' + on + '</span></div>'; };
    el('stdCheck').innerHTML =
      tag('Passes 3-month standards', s.passes ? 'Yes' : 'No', s.passes ? c.ok : c.err) +
      tag('Breached standards', s.breaches ? e(s.breaches) : 'None', s.breaches ? c.err : c.ok) +
      tag('Close to a limit (borderline)', s.borderline ? e(s.borderline) : 'None', s.borderline ? c.warn : c.ok) +
      '<div class="text-xs muted">Limits: defect rate 33% · late dispatch 18% · negative reviews 22%. ' +
      'Per-seller monthly rates are not in this sheet, so the gate result is shown instead.</div>';
  }
  var hm = s.hist.map(function(h) { return h[0]; });
  if (hm.length > 1) {
    lineChart(el('sellerHist'), hm, [
      { name: 'Monthly PHS', values: s.hist.map(function(h) { return h[1]; }), color: c.mut, w: 1.4, op: 0.8, dots: s.anom },
      { name: '3-month PHS', values: s.hist.map(function(h) { return h[2]; }), color: c.c1, w: 3 }
    ], { ymin: 0, ymax: 100, hline: 50, h: 210 });
  } else {
    el('sellerHist').textContent = 'Only one scorable month so far.';
  }
}

/* --------------------------------------------------------------- trends --- */
function renderTrends() {
  var d = PSPA.data, c = pspaC(), months = d.monthly.map(function(m) { return m.month; });
  var series = [
    { name: 'Order defect rate', values: d.monthly.map(function(m) { return m.odr; }), color: c.c4 },
    { name: 'Late dispatch (seller)', values: d.monthly.map(function(m) { return m.late_disp; }), color: c.c1 },
    { name: 'Late delivery (carrier)', values: d.monthly.map(function(m) { return m.late_deliv; }), color: c.c3, dash: true },
    { name: 'Negative reviews', values: d.monthly.map(function(m) { return m.neg_rev; }), color: c.c5 }
  ].filter(function(s) { return s.values.some(function(v) { return v != null; }); });
  el('trendLegend').innerHTML = series.map(function(s) { return '<span class="flex items-center gap-1"><span class="inline-block w-4 h-[3px]" style="background:' + s.color + '"></span>' + e(s.name) + '</span>'; }).join('');
  lineChart(el('chartTrends'), months, series, { ymin: 0, unit: '%', h: 260, events: PSPA_EVENTS, mark: d.month });
  var node = el('chartAnom'), W = Math.max(520, node.clientWidth || 520), H = 200, P = { l: 36, r: 10, t: 12, b: 32 };
  var ms = d.monthly.filter(function(m) { return m.anom != null; });
  var maxA = Math.max.apply(null, ms.map(function(m) { return m.anom || 0; }).concat([1]));
  var bw = (W - P.l - P.r) / Math.max(1, ms.length), s = '<svg width="' + W + '" height="' + H + '">';
  for (var k = 0; k <= 2; k++) { var v = maxA * k / 2, yy = H - P.b - (v / maxA) * (H - P.t - P.b); s += '<line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + yy + '" y2="' + yy + '" stroke="' + c.grid + '"/><text x="' + (P.l - 6) + '" y="' + (yy + 4) + '" text-anchor="end">' + v.toFixed(0) + '%</text>'; }
  ms.forEach(function(m, i) {
    var h = ((m.anom || 0) / maxA) * (H - P.t - P.b), x0 = P.l + i * bw + 3, ev = (m.month === '2017-11' || m.month === '2018-02'), sel = m.month === d.month;
    s += '<rect x="' + x0 + '" y="' + (H - P.b - h) + '" width="' + (bw - 6) + '" height="' + h + '" fill="' + (ev ? c.err : c.mut) + '" rx="2"' + (sel ? ' stroke="' + c.fg + '" stroke-width="2"' : '') + '><title>' + e(m.month) + ': ' + f1(m.anom) + '% flagged</title></rect>';
    s += '<text x="' + (x0 + (bw - 6) / 2) + '" y="' + (H - P.b + 16) + '" text-anchor="middle">' + e(m.month.slice(2)) + '</text>';
  });
  node.innerHTML = s + '</svg>';
  var a = d.anom || {}, st = d.stability || [];
  var alertRate = pick(a, 'binom_test_alert_rate_pct') != null ? +a.binom_test_alert_rate_pct : (+a.test_alert_rate_real || 0) * 100;
  var recMod = pick(a, 'binom_recall_moderate_pct') != null ? +a.binom_recall_moderate_pct : (+a.test_recall_planted || 0) * 100;
  var recSev = pick(a, 'binom_recall_severe_pct') != null ? +a.binom_recall_severe_pct : (+a.test_recall_severe || 0) * 100;
  var cur = d.monthly.filter(function(m) { return m.month === d.month; })[0] || {};
  el('trendNotes').innerHTML = '<div class="font-semibold">How to read this</div><ul class="list-disc pl-5 space-y-1 muted">' +
    '<li><b class="strong">' + e(d.month) + '</b>: defect rate ' + f1(cur.odr) + '%, ' + (cur.late_disp != null ? 'late dispatch ' + f1(cur.late_disp) + '%, ' : '') + 'late delivery ' + f1(cur.late_deliv) + '%, ' + f1(cur.anom) + '% of sellers flagged.</li>' +
    '<li><b class="strong">Black Friday (Nov 2017)</b>: late dispatch and defects rose with volume — a seller capacity issue.</li>' +
    '<li><b class="strong">Feb–Mar 2018</b>: late <i>delivery</i> spiked while dispatch stayed normal — a carrier issue.</li>' +
    '<li>Detector flags ' + f1(alertRate) + '% of 2018 seller-months; catches ' + f1(recMod) + '% of moderate and ' + f1(recSev) + '% of severe planted drops.</li>' +
    (st.length > 1 ? '<li>Monthly PHS moves ~' + f1(st[0].mean_abs_change_pts) + ' pts; the 3-month PHS ~' + f1(st[1].mean_abs_change_pts) + ' pts.</li>' : '') + '</ul>';
}

/* -------------------------------------------------------------- actions --- */
function initWatch() {
  var d = PSPA.data, fA = el('fAction'), fP = el('fPeer');
  var acts = [], peers = [];
  d.watch.forEach(function(w) { if (acts.indexOf(w.action) === -1) acts.push(w.action); if (peers.indexOf(w.peer) === -1) peers.push(w.peer); });
  fA.innerHTML = '<option value="">All</option>' + acts.map(function(a) { return '<option value="' + e(a) + '">' + e(a) + '</option>'; }).join('');
  fP.innerHTML = '<option value="">All</option>' + peers.sort().map(function(p) { return '<option value="' + e(p) + '">' + e(p) + '</option>'; }).join('');
  el('watchTitle').textContent = d.isLatest ? 'Next-month watchlist (ranked by expected sales at risk)' : 'Action list for ' + d.month + ' (breaching sellers first, then by 3-month sales)';
  el('watchNote').textContent = d.isLatest ? 'Expected sales at risk = 3-month sales × predicted probability of a breach next month.' :
    'Model predictions are produced for the latest month only; earlier months show the scorecard actions.';
  renderWatch();
}
function renderWatch() {
  var d = PSPA.data, c = pspaC(), fa = el('fAction').value, fpg = el('fPeer').value;
  var rows = d.watch.filter(function(w) { return (!fa || w.action === fa) && (!fpg || w.peer === fpg); });
  var total = rows.reduce(function(a, w) { return a + (w.egar || 0); }, 0);
  el('fCount').textContent = rows.length + ' sellers' + (d.isLatest ? ' · expected risk ' + fmtBRL(total) : '');
  var maxE = Math.max.apply(null, d.watch.map(function(w) { return w.egar || 0; }).concat([1]));
  el('watchTbl').innerHTML = '<thead><tr><th>#</th><th>Seller</th><th>Peer group</th><th class="text-right">3-mo PHS</th><th>Trend</th><th>Standards</th><th class="text-right">Breach risk</th><th>Expected sales at risk</th><th class="text-right">3-mo sales</th><th>Action</th><th>Flags</th></tr></thead><tbody>' +
    rows.map(function(w, i) {
      var std = w.passes ? '<span class="chip">Pass</span>' : '<span class="chip" style="color:' + c.err + ';border-color:' + c.err + '">' + (w.confirmed ? 'Confirmed' : 'Uncertain') + ': ' + e(w.breaches) + '</span>';
      var rcol = w.risk == null ? c.fg : w.risk >= 60 ? c.err : w.risk >= 35 ? c.warn : c.fg;
      var bar = w.egar == null ? '—' : '<div class="flex items-center gap-2"><div class="w-24 h-2 rounded" style="background:var(--border)"><div class="h-full rounded" style="width:' + (w.egar / maxE * 100) + '%;background:' + c.c4 + '"></div></div><span class="tabular-nums">' + e(fmtBRL(w.egar)) + '</span></div>';
      return '<tr><td class="tabular-nums muted">' + (i + 1) + '</td><td class="font-mono">' + e(w.id) + '</td><td>' + e(w.peer) + '</td>' +
        '<td class="text-right tabular-nums" style="color:' + (w.phs3 >= 50 ? c.ok : c.err) + '">' + f1(w.phs3) + '</td><td>' + e(w.trend || '—') + '</td><td>' + std + '</td>' +
        '<td class="text-right tabular-nums" style="color:' + rcol + '">' + (w.risk == null ? '—' : f1(w.risk) + '%') + '</td><td>' + bar + '</td>' +
        '<td class="text-right tabular-nums">' + e(fmtK(w.gmv3)) + '</td><td>' + actChip(w.action) + '</td>' +
        '<td>' + (w.conf === 'Low' ? '<span class="chip">Low conf.</span> ' : '') + (w.anom ? '<span class="chip" style="color:' + c.err + ';border-color:' + c.err + '">Anomaly</span>' : '') + '</td></tr>';
    }).join('') + '</tbody>';
}

/* ---------------------------------------------------------------- proof --- */
function ewTable(rows) {
  return '<thead><tr><th>Model</th><th class="text-right">AUC</th><th class="text-right">PR-AUC</th><th class="text-right">Lift @20%</th></tr></thead><tbody>' +
    rows.map(function(m) {
      return '<tr><td class="wrap">' + e(m.model) + '</td><td class="text-right tabular-nums">' + fx(m.roc_auc, 3) + '</td><td class="text-right tabular-nums">' + fx(m.pr_auc, 3) + '</td><td class="text-right tabular-nums">' + fx(m.lift_top20pct, 2) + 'x</td></tr>';
    }).join('') + '</tbody>';
}
function renderProof() {
  var d = PSPA.data, c = pspaC();
  el('summaryTbl').innerHTML = '<thead><tr><th>Check</th><th>Result</th><th>Status</th></tr></thead><tbody>' +
    d.summary.map(function(r) {
      var col = r.status === 'PASS' ? c.ok : c.warn;
      return '<tr><td class="wrap">' + e(r.check) + '</td><td class="wrap tabular-nums">' + e(r.result) + '</td><td><span class="chip" style="color:' + col + ';border-color:' + col + '">' + e(r.status) + '</span></td></tr>';
    }).join('') + '</tbody>';
  var bt = d.backtest, tierCol = [c.err, c.warn, c.ok];
  var metrics = [['2018 defect rate', ['odr_2018_pct'], true], ['2018 late dispatch', ['late_disp_2018_pct', 'late_dispatch_2018_pct'], true],
    ['2018 negative reviews', ['neg_rev_2018_pct', 'neg_review_2018_pct'], true], ['2018 pass rate', ['pass_rate_2018_pct'], false]];
  var val = function(b, keys) { return +pick.apply(null, [b].concat(keys)) || 0; };
  el('chartBacktest').innerHTML = '<div class="flex flex-wrap gap-3 text-xs mb-2">' + bt.map(function(b, i) {
    return '<span class="flex items-center gap-1"><span class="inline-block w-3 h-3 rounded-sm" style="background:' + tierCol[i] + '"></span>' + e(b.tier_2017) + ' (n=' + e(pick(b, 'sellers_2017', 'sellers')) + ', 2017 PHS ' + f1(pick(b, 'mean_phs_2017', 'phs_2017')) + ')</span>';
  }).join('') + '</div>' + metrics.map(function(mt) {
    var mx = Math.max.apply(null, bt.map(function(b) { return val(b, mt[1]); }).concat([1]));
    return '<div class="py-1"><div class="text-sm mb-1">' + mt[0] + ' <span class="text-xs muted">(' + (mt[2] ? 'lower' : 'higher') + ' is better)</span></div>' +
      bt.map(function(b, i) {
        return '<div class="flex items-center gap-2 my-0.5"><div class="flex-1 h-3.5 rounded overflow-hidden" style="background:var(--border)"><div class="h-full" style="width:' + (val(b, mt[1]) / mx * 100) + '%;background:' + tierCol[i] + '"></div></div><div class="w-14 text-right tabular-nums text-xs">' + f1(val(b, mt[1])) + '%</div></div>';
      }).join('') + '</div>';
  }).join('');
  el('btTestsTbl').innerHTML = '<thead><tr><th>Test (Top vs Bottom)</th><th class="text-right">Top</th><th class="text-right">Bottom</th><th>95% CI of diff</th><th class="text-right">p</th></tr></thead><tbody>' +
    d.bt_tests.map(function(t) {
      var ci = (t.diff_ci95_low == null || t.diff_ci95_low === '') ? '—' : '[' + (+t.diff_ci95_low).toFixed(3) + ', ' + (+t.diff_ci95_high).toFixed(3) + ']';
      return '<tr><td class="wrap">' + e(t.test) + '</td><td class="text-right tabular-nums">' + fx(t.top_mean, 3) + '</td><td class="text-right tabular-nums">' + fx(t.bottom_mean, 3) + '</td>' +
        '<td class="tabular-nums">' + ci + '</td><td class="text-right tabular-nums" style="color:' + (+t.p_value < 0.05 ? c.ok : c.mut) + '">' + fp(t.p_value) + '</td></tr>';
    }).join('') + '</tbody>';
  el('baseTbl').innerHTML = '<thead><tr><th>2018 outcome</th><th class="text-right">PHS 2017</th><th class="text-right">Defect rate 2017</th><th>Better</th></tr></thead><tbody>' +
    d.baseline.map(function(b) {
      return '<tr><td>' + e(pick(b, '2018_outcome', '2018 outcome')) + '</td><td class="text-right tabular-nums">' + fx(b.rho_PHS_2017, 3) + '</td><td class="text-right tabular-nums">' + fx(b.rho_ODR_only_2017, 3) + '</td><td>' + e(b.better_predictor) + '</td></tr>';
    }).join('') + '</tbody>';
  el('ewTbl').innerHTML = ewTable(d.ew);
  if (d.ew_dispatch && d.ew_dispatch.length) {
    el('ewDispatchWrap').classList.remove('hidden');
    el('ewDispatchTbl').innerHTML = ewTable(d.ew_dispatch);
  }
  el('drivers').innerHTML = '<b>Top risk drivers:</b> ' + d.drivers.slice(0, 6).map(function(r) {
    return e(r.feature) + ' (' + (+r.std_coefficient > 0 ? '+' : '') + fx(r.std_coefficient, 2) + ')';
  }).join(' · ');
  el('hypTbl').innerHTML = '<thead><tr><th>Hypothesis</th><th>Effect</th><th class="text-right">t</th><th class="text-right">p</th><th>Result</th></tr></thead><tbody>' +
    d.hyp.map(function(h) {
      var ok = String(h.result) === 'Supported';
      return '<tr><td class="wrap" style="min-width:220px">' + e(h.hypothesis) + '</td><td class="tabular-nums">' + e(h.effect_plain) + '</td><td class="text-right tabular-nums">' + fx(pick(h, 't_stat', 't'), 1) + '</td>' +
        '<td class="text-right tabular-nums">' + fp(h.p_value) + '</td><td><span class="chip" style="color:' + (ok ? c.ok : c.mut) + ';border-color:' + (ok ? c.ok : c.grid) + '">' + e(h.result) + '</span></td></tr>';
    }).join('') + '</tbody>';
  var sigN = d.hyp_group.filter(function(g) { return isTrue(g.significant); }).length;
  el('hypGroup').innerHTML = 'H1a (late dispatch → reviews) is significant in <b>' + sigN + ' of ' + d.hyp_group.length + '</b> peer groups: ' +
    d.hyp_group.map(function(g) { return e(g.peer_group) + ' ' + fx(g.beta_late_dispatch_total, 2) + (isTrue(g.significant) ? '*' : ''); }).join(' · ') + ' (* p < 0.05)';
  el('stabTbl').innerHTML = '<thead><tr><th>Score</th><th class="text-right">Month-to-month rho</th><th class="text-right">Avg change</th><th class="text-right">Action flips</th></tr></thead><tbody>' +
    d.stability.map(function(s) {
      return '<tr><td>' + e(s.score) + '</td><td class="text-right tabular-nums">' + fx(s.lag1_spearman, 3) + '</td><td class="text-right tabular-nums">' + f1(s.mean_abs_change_pts) + ' pts</td><td class="text-right tabular-nums">' + f1(s.action_flip_rate_pct) + '%</td></tr>';
    }).join('') + '</tbody>';
  el('sensTbl').innerHTML = '<thead><tr><th>Weight scenario</th><th class="text-right">Spearman vs base</th><th class="text-right">Actions changed</th></tr></thead><tbody>' +
    d.sensitivity.map(function(s) {
      return '<tr><td class="wrap">' + e(s.scenario) + '</td><td class="text-right tabular-nums">' + fx(s.spearman_vs_base, 3) + '</td><td class="text-right tabular-nums">' + f1(s.actions_changed_pct) + '%</td></tr>';
    }).join('') + '</tbody>';
}

/* ------------------------------------------------------------- insights --- */
function renderInsights() {
  var d = PSPA.data, c = pspaC();
  el('insightCards').innerHTML = d.insights.map(function(i, n) {
    return '<div class="card"><div class="flex items-start gap-2"><span class="chip" style="color:' + c.prim + ';border-color:' + c.prim + '">' + (n + 1) + '</span><div class="font-semibold">' + e(i.finding) + '</div></div>' +
      '<div class="text-sm muted mt-2"><b class="strong">Evidence:</b> ' + e(i.evidence) + '</div><div class="text-sm mt-1"><b>Action:</b> ' + e(i.action) + '</div></div>';
  }).join('');
  var sel = d.silhouette.filter(function(s) { return isTrue(s.selected); })[0] || d.silhouette[0] || {};
  el('silNote').textContent = 'k = ' + (sel.k != null ? +sel.k : '—') + ' selected · silhouette ' + fx(pick(sel, 'silhouette_5dim', 'silhouette'), 3) + ' (profiles overlap, so treat personas as descriptive)';
  el('personas').innerHTML = d.personas.map(function(p) {
    return '<div class="rounded-md border p-3" style="border-color:var(--border-strong)"><div class="font-semibold text-sm">' + e(pick(p, 'persona_tier', 'persona')) + '</div>' +
      '<div class="text-xs muted mb-2">' + e(+p.sellers) + ' sellers · PHS ' + f1(p.avg_phs) + ' · pass ' + f1(p.pass_rate_pct) + '% · ' + f1(p.gmv_share_pct) + '% of sales</div>' +
      PSPA_DIMK.map(function(k, i) {
        var v = +p[k] || 0, col = v >= 55 ? c.ok : v < 40 ? c.err : c.c1;
        return '<div class="flex items-center gap-2 text-xs my-0.5"><div class="w-20 shrink-0">' + PSPA_SHORT[i] + '</div><div class="flex-1 h-2 rounded" style="background:var(--border)"><div class="h-full rounded" style="width:' + v + '%;background:' + col + '"></div></div><div class="w-8 text-right tabular-nums">' + f1(v) + '</div></div>';
      }).join('') +
      '<div class="text-xs mt-2 rounded p-1.5" style="background:color-mix(in srgb, ' + c.warn + ' 12%, transparent)"><b>Playbook:</b> ' + e(p.playbook) + '</div></div>';
  }).join('');
}

window.addEventListener('DOMContentLoaded', pspaBoot);
