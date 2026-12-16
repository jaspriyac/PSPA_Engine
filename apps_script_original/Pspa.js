// ====== PSPA DATA LAYER (Pspa.js) ====== //
//
// Reads the engine_* tabs written by PSPA_Engine_End_to_End.ipynb (plus the
// ETL tab marketplace_month) LIVE from the bound spreadsheet and shapes one
// payload per selected month for the dashboard.
//
// Read-only: this app never writes to the sheet, so no LockService is needed.
// Every tab is resolved by name through getTab(), which throws on a miss.
// Results are cached for DATA_CONFIG.CACHE_TTL_SECONDS (chunked cache in Db.js).

var PSPA_CONFIG = {
  TABS: {
    scorecard: 'engine_scorecard',
    exec: 'engine_exec_monthly',
    watch: 'engine_watchlist',
    summary: 'engine_summary',
    insights: 'engine_insights',
    backtest: 'engine_backtest',
    btTests: 'engine_backtest_tests',
    baseline: 'engine_baseline_comparison',
    hyp: 'engine_hypotheses',
    hypGroup: 'engine_hypotheses_by_group',
    ew: 'engine_early_warning',
    drivers: 'engine_risk_drivers',
    anom: 'engine_anomaly_summary',
    personas: 'engine_persona_summary',
    silhouette: 'engine_silhouette',
    stability: 'engine_stability',
    sensitivity: 'engine_weight_sensitivity',
    market: 'marketplace_month'
  },
  CACHE_PREFIX: 'pspa_v1_',
  SELLERS_PER_MONTH: 45,
  WATCH_ROWS: 60,
  DIMS: ['dim_cx', 'dim_fulfillment', 'dim_speed', 'dim_price', 'dim_consistency'],
  ACTIONS: ['Promote / Protect', 'Grow', 'Coach', 'Coach Urgently', 'Review / Offboard']
};

/** Normalise one cell: Dates -> 'yyyy-MM', '' -> null, 'TRUE'/'FALSE' -> booleans. */
function pspaCell_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'UTC', 'yyyy-MM');
  if (v === '' || v === null || v === undefined) return null;
  if (v === 'TRUE') return true;
  if (v === 'FALSE') return false;
  return v;
}

function pspaNum_(v) {
  if (typeof v === 'number') return v;
  var n = parseFloat(v);
  return isNaN(n) ? null : n;
}

function pspaBool_(v) {
  return v === true || String(v).toUpperCase() === 'TRUE';
}

function pspaMonth_(v) {
  return v === null || v === undefined ? '' : String(v).substring(0, 7);
}

/** Read a whole tab once (single getValues call) into an array of row objects, cached. */
function pspaReadTab_(tabName) {
  var key = PSPA_CONFIG.CACHE_PREFIX + tabName;
  var hit = cacheGet(key);
  if (hit) return hit;
  var values = getTab(getDataDb(), tabName).getDataRange().getValues();
  var headers = values.length ? values[0].map(String) : [];
  var rows = values.slice(1).map(function(r) {
    var o = {};
    headers.forEach(function(h, j) { o[h] = pspaCell_(r[j]); });
    return o;
  });
  cachePut(key, rows);
  return rows;
}

/** Clears every cached PSPA tab (used by the Refresh button). */
function pspaClearCache() {
  Object.keys(PSPA_CONFIG.TABS).forEach(function(k) {
    cacheClear(PSPA_CONFIG.CACHE_PREFIX + PSPA_CONFIG.TABS[k]);
  });
  return true;
}

function pspaMean_(rows, field) {
  var vals = rows.map(function(r) { return pspaNum_(r[field]); }).filter(function(v) { return v !== null; });
  return vals.length ? vals.reduce(function(a, b) { return a + b; }, 0) / vals.length : null;
}

function pspaSum_(rows, field) {
  return rows.reduce(function(a, r) { return a + (pspaNum_(r[field]) || 0); }, 0);
}

function pspaGroup_(rows, field) {
  var out = {};
  rows.forEach(function(r) {
    var k = r[field];
    (out[k] = out[k] || []).push(r);
  });
  return out;
}

/** Shapes one seller card (as of the selected month) from the scorecard. */
function pspaSellerCard_(row, history, watchById) {
  var w = watchById[row.seller_id];
  return {
    id: String(row.seller_id).substring(0, 8),
    peer: row.peer_group, month: pspaMonth_(row.month), conf: row.confidence,
    phs: pspaNum_(row.phs), phs3: pspaNum_(row.phs_3m),
    dims: PSPA_CONFIG.DIMS.map(function(d) { return pspaNum_(row[d]); }),
    action: row.recommended_action, trend: row.trend,
    passes: pspaBool_(row.passes_standards), confirmed: pspaBool_(row.confirmed_breach),
    breaches: row.breach_list || '', gmv3: pspaNum_(row.gmv_3m),
    odr: pspaNum_(row.order_defect_rate) * 100, ld: pspaNum_(row.late_dispatch_rate) * 100,
    neg: pspaNum_(row.negative_review_rate) * 100, rev: pspaNum_(row.avg_review_score),
    disp: pspaNum_(row.dispatch_days_median), freight: pspaNum_(row.freight_share) * 100,
    risk: w ? pspaNum_(w.breach_prob_next_month) * 100 : null,
    hist: history.map(function(h) { return [pspaMonth_(h.month), pspaNum_(h.phs), pspaNum_(h.phs_3m)]; }),
    anom: history.filter(function(h) { return pspaBool_(h.anomaly_flag); }).map(function(h) { return pspaMonth_(h.month); })
  };
}

/**
 * Main RPC: returns everything the dashboard needs for one month.
 * @param {string} month 'yyyy-MM' (optional; defaults to the latest month)
 */
function getPspaDashboard(month) {
  var T = PSPA_CONFIG.TABS;
  var sc = pspaReadTab_(T.scorecard);
  var ex = pspaReadTab_(T.exec);
  var wl = pspaReadTab_(T.watch);
  var mkt = pspaReadTab_(T.market);

  var months = ex.map(function(r) { return pspaMonth_(r.month); }).filter(String).sort();
  var latest = months[months.length - 1];
  var m = (month && months.indexOf(month) !== -1) ? month : latest;
  var isLatest = (m === latest);

  var rowsM = sc.filter(function(r) { return pspaMonth_(r.month) === m; });
  var exm = ex.filter(function(r) { return pspaMonth_(r.month) === m; })[0] || {};
  var split = rowsM.length ? rowsM[0].split : 'test';

  // --- monthly series (all months) ---
  var mktBy = {};
  mkt.forEach(function(r) { mktBy[pspaMonth_(r.month)] = r; });
  var scByMonth = pspaGroup_(sc.map(function(r) { r.__m = pspaMonth_(r.month); return r; }), '__m');
  var monthly = ex.map(function(r) {
    var mm = pspaMonth_(r.month), mk = mktBy[mm] || {}, rs = scByMonth[mm] || [];
    var flagged = rs.filter(function(x) { return pspaBool_(x.anomaly_flag); }).length;
    return {
      month: mm, healthy: pspaNum_(r.healthy_sales_share_pct), pass: pspaNum_(r.pass_rate_pct),
      at_risk: pspaNum_(r.sales_at_risk_brl), odr: pspaNum_(r.defect_rate_pct), phs: pspaNum_(r.avg_phs),
      late_disp: (pspaNum_(mk.late_dispatch_rate) || 0) * 100, late_deliv: (pspaNum_(r.late_delivery_rate) || 0) * 100,
      neg_rev: (pspaNum_(mk.negative_review_rate) || 0) * 100,
      anom: rs.length ? flagged / rs.length * 100 : null, sellers: pspaNum_(r.scored_sellers)
    };
  }).sort(function(a, b) { return a.month < b.month ? -1 : 1; });

  // --- month snapshot ---
  var actionMix = {}, actionGmv = {};
  PSPA_CONFIG.ACTIONS.forEach(function(a) {
    var rs = rowsM.filter(function(r) { return r.recommended_action === a; });
    actionMix[a] = rs.length;
    actionGmv[a] = pspaSum_(rs, 'gmv_3m');
  });
  var quad = {};
  rowsM.forEach(function(r) {
    var k = String(r.health_tier || 'L').charAt(0) + String(r.value_tier || 'L').charAt(0);
    quad[k] = (quad[k] || 0) + 1;
  });
  var byPeer = pspaGroup_(rowsM, 'peer_group');
  var peer = Object.keys(byPeer).map(function(pg) {
    var rs = byPeer[pg];
    return {
      peer_group: pg, sellers: rs.length,
      pass_pct: rs.filter(function(r) { return pspaBool_(r.passes_standards); }).length / rs.length * 100,
      phs: pspaMean_(rs, 'phs_3m'), gmv: pspaSum_(rs, 'gmv_3m')
    };
  });
  var splitRows = sc.filter(function(r) { return r.split === split; });
  var peerDims = {};
  var bySplitPeer = pspaGroup_(splitRows, 'peer_group');
  Object.keys(bySplitPeer).forEach(function(pg) {
    var o = {};
    PSPA_CONFIG.DIMS.forEach(function(d) { o[d] = pspaMean_(bySplitPeer[pg], d); });
    peerDims[pg] = o;
  });

  // --- sellers (as of month m) ---
  var watchById = {};
  if (isLatest) wl.forEach(function(w) { watchById[w.seller_id] = w; });
  var bySeller = pspaGroup_(sc, 'seller_id');
  var rowsSorted = rowsM.slice().sort(function(a, b) { return (pspaNum_(b.gmv_3m) || 0) - (pspaNum_(a.gmv_3m) || 0); });
  var ids = [];
  if (isLatest) wl.slice(0, 15).forEach(function(w) { if (ids.indexOf(w.seller_id) === -1) ids.push(w.seller_id); });
  rowsSorted.forEach(function(r) {
    if (ids.length < PSPA_CONFIG.SELLERS_PER_MONTH && ids.indexOf(r.seller_id) === -1) ids.push(r.seller_id);
  });
  var rowById = {};
  rowsM.forEach(function(r) { rowById[r.seller_id] = r; });
  var sellers = ids.filter(function(id) { return rowById[id]; }).map(function(id) {
    var hist = (bySeller[id] || []).filter(function(h) { return pspaMonth_(h.month) <= m; })
        .sort(function(a, b) { return pspaMonth_(a.month) < pspaMonth_(b.month) ? -1 : 1; });
    return pspaSellerCard_(rowById[id], hist, watchById);
  });

  // --- action list: model watchlist for the latest month, rule-based list otherwise ---
  var watch;
  if (isLatest) {
    watch = wl.slice(0, PSPA_CONFIG.WATCH_ROWS).map(function(r) {
      return {
        id: String(r.seller_id).substring(0, 8), peer: r.peer_group, conf: r.confidence,
        phs3: pspaNum_(r.phs_3m), trend: r.trend, passes: pspaBool_(r.passes_standards),
        confirmed: pspaBool_(r.confirmed_breach), breaches: r.breach_list || '',
        risk: pspaNum_(r.breach_prob_next_month) * 100, gmv3: pspaNum_(r.gmv_3m),
        egar: pspaNum_(r.expected_sales_at_risk_brl), action: r.recommended_action, anom: pspaBool_(r.anomaly_flag)
      };
    });
  } else {
    watch = rowsM.slice().sort(function(a, b) {
      var pa = pspaBool_(a.passes_standards) ? 1 : 0, pb = pspaBool_(b.passes_standards) ? 1 : 0;
      return pa - pb || (pspaNum_(b.gmv_3m) || 0) - (pspaNum_(a.gmv_3m) || 0);
    }).slice(0, PSPA_CONFIG.WATCH_ROWS).map(function(r) {
      return {
        id: String(r.seller_id).substring(0, 8), peer: r.peer_group, conf: r.confidence,
        phs3: pspaNum_(r.phs_3m), trend: r.trend, passes: pspaBool_(r.passes_standards),
        confirmed: pspaBool_(r.confirmed_breach), breaches: r.breach_list || '',
        risk: null, gmv3: pspaNum_(r.gmv_3m), egar: null, action: r.recommended_action, anom: pspaBool_(r.anomaly_flag)
      };
    });
  }

  var confirmed = rowsM.filter(function(r) { return pspaBool_(r.confirmed_breach); }).length;
  var uncertain = rowsM.filter(function(r) { return pspaBool_(r.uncertain_breach); }).length;
  var anomRows = pspaReadTab_(T.anom);

  return {
    months: months, month: m, latest: latest, isLatest: isLatest, split: split,
    kpi: {
      sellers: pspaNum_(exm.scored_sellers), healthy: pspaNum_(exm.healthy_sales_share_pct),
      at_risk: pspaNum_(exm.sales_at_risk_brl), pass: pspaNum_(exm.pass_rate_pct), odr: pspaNum_(exm.defect_rate_pct),
      phs: pspaMean_(rowsM, 'phs_3m'), egar: isLatest ? pspaSum_(wl, 'expected_sales_at_risk_brl') : null,
      confirmed: confirmed, uncertain: uncertain
    },
    monthly: monthly, action_mix: actionMix, action_gmv: actionGmv, quad: quad, peer: peer, peer_dims: peerDims,
    sellers: sellers, watch: watch,
    summary: pspaReadTab_(T.summary), insights: pspaReadTab_(T.insights),
    backtest: pspaReadTab_(T.backtest), bt_tests: pspaReadTab_(T.btTests), baseline: pspaReadTab_(T.baseline),
    hyp: pspaReadTab_(T.hyp), hyp_group: pspaReadTab_(T.hypGroup), ew: pspaReadTab_(T.ew),
    drivers: pspaReadTab_(T.drivers), anom: anomRows.length ? anomRows[0] : {},
    personas: pspaReadTab_(T.personas), silhouette: pspaReadTab_(T.silhouette),
    stability: pspaReadTab_(T.stability), sensitivity: pspaReadTab_(T.sensitivity),
    generatedAt: new Date().toISOString()
  };
}
