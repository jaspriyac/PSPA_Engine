/*
  PSPA data layer (browser port of the Apps Script Pspa.js).

  Loads every tab (from data/pspa.json or live from the Google Sheet), then
  shapes one payload per selected month -- the same object the Apps Script
  getPspaDashboard(month) RPC returned, so the rendering code is unchanged.
*/
(function() {
  var CFG = window.PSPA_CONFIG;
  var ACTIONS = ['Promote / Protect', 'Grow', 'Coach', 'Coach Urgently', 'Review / Offboard'];
  var DIMS = ['dim_cx', 'dim_fulfillment', 'dim_speed', 'dim_price', 'dim_consistency'];

  /* ---------------------------------------------------------- helpers ---- */
  function num(v) {
    if (typeof v === 'number') return v;
    if (v === null || v === undefined || v === '') return null;
    var n = parseFloat(v);
    return isNaN(n) ? null : n;
  }
  function bool(v) { return v === true || String(v).toUpperCase() === 'TRUE'; }
  function month(v) { return v === null || v === undefined ? '' : String(v).substring(0, 7); }
  /** First non-empty value among several possible column names. */
  function pick(row) {
    for (var i = 1; i < arguments.length; i++) {
      var v = row[arguments[i]];
      if (v !== undefined && v !== null && v !== '') return v;
    }
    return null;
  }
  function pct(v) { v = num(v); return v === null ? null : v * 100; }
  function mean(rows, f) {
    var vals = rows.map(function(r) { return num(r[f]); }).filter(function(v) { return v !== null; });
    return vals.length ? vals.reduce(function(a, b) { return a + b; }, 0) / vals.length : null;
  }
  function sum(rows, f) { return rows.reduce(function(a, r) { return a + (num(r[f]) || 0); }, 0); }
  function median(vals) {
    vals = vals.filter(function(v) { return v !== null; }).sort(function(a, b) { return a - b; });
    if (!vals.length) return null;
    var m = Math.floor(vals.length / 2);
    return vals.length % 2 ? vals[m] : (vals[m - 1] + vals[m]) / 2;
  }
  function group(rows, keyFn) {
    var out = {};
    rows.forEach(function(r) { var k = keyFn(r); (out[k] = out[k] || []).push(r); });
    return out;
  }
  /** Maps e.g. 'Coach Urgently (Sales at Risk)' onto the canonical 'Coach Urgently'. */
  function canonAction(a) {
    a = String(a || '');
    for (var i = ACTIONS.length - 1; i >= 0; i--) if (a.indexOf(ACTIONS[i]) === 0) return ACTIONS[i];
    return a;
  }
  /** Lower-cases keys so 'Model'/'ROC_AUC' and 'model'/'roc_auc' both work. */
  function lowerKeys(rows) {
    return rows.map(function(r) {
      var o = {};
      Object.keys(r).forEach(function(k) { o[k] = r[k]; o[k.toLowerCase()] = r[k]; });
      return o;
    });
  }

  /* ---------------------------------------------------------- loading ---- */
  function parseCsv(text) {
    var rows = [], row = [], field = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += ch;
      } else if (ch === '"') q = true;
      else if (ch === ',') { row.push(field); field = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(field); rows.push(row); row = []; field = '';
      } else field += ch;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    if (!rows.length) return [];
    var h = rows[0];
    return rows.slice(1).filter(function(r) { return r.some(function(c) { return c !== ''; }); }).map(function(r) {
      var o = {};
      h.forEach(function(k, j) { if (k) o[k] = r[j] === '' ? null : r[j]; });
      return o;
    });
  }

  async function loadFromSheet() {
    var tabs = {}, names = [];
    Object.keys(CFG.TABS).forEach(function(k) { names = names.concat(CFG.TABS[k]); });
    await Promise.all(names.map(async function(name) {
      var url = 'https://docs.google.com/spreadsheets/d/' + CFG.SHEET_ID +
          '/gviz/tq?tqx=out:csv&headers=1&sheet=' + encodeURIComponent(name);
      try {
        var res = await fetch(url);
        if (!res.ok) return;
        var text = await res.text();
        if (/^\s*</.test(text)) return;  // HTML = login page or missing tab
        tabs[name] = parseCsv(text);
      } catch (e) { /* missing tab or not public: ignore, fall back below */ }
    }));
    if (!Object.keys(tabs).length) {
      throw new Error('Could not read the Google Sheet without signing in. Publish it to the web, ' +
          'or set DATA_SOURCE to "local" in assets/config.js.');
    }
    return { generatedAt: new Date().toISOString(), source: 'Google Sheet (live)', tabs: tabs };
  }

  async function loadFromJson() {
    var res = await fetch(CFG.LOCAL_JSON + '?v=' + Date.now());
    if (!res.ok) throw new Error('Could not load ' + CFG.LOCAL_JSON + ' (HTTP ' + res.status + ')');
    return res.json();
  }

  var RAW = null;
  async function loadAll(force) {
    if (RAW && !force) return RAW;
    var src = new URLSearchParams(location.search).get('source') || CFG.DATA_SOURCE;
    RAW = src === 'sheet' ? await loadFromSheet() : await loadFromJson();
    return RAW;
  }

  function tab(key) {
    var names = CFG.TABS[key] || [];
    for (var i = 0; i < names.length; i++) if (RAW.tabs[names[i]]) return RAW.tabs[names[i]];
    return [];
  }

  /* ---------------------------------------------------------- shaping ---- */
  function sellerCard(row, history, watchById) {
    var w = watchById[row.seller_id];
    return {
      id: String(row.seller_id).substring(0, 8),
      peer: row.peer_group, month: month(row.month), conf: row.confidence,
      phs: num(row.phs), phs3: num(row.phs_3m),
      dims: DIMS.map(function(d) { return num(row[d]); }),
      action: canonAction(row.recommended_action), trend: pick(row, 'trend_label', 'trend'),
      passes: bool(row.passes_standards), confirmed: bool(row.confirmed_breach),
      breaches: row.breach_list || '', gmv3: num(row.gmv_3m),
      odr: pct(row.order_defect_rate), ld: pct(row.late_dispatch_rate),
      neg: pct(row.negative_review_rate), rev: num(row.avg_review_score),
      disp: num(row.dispatch_days_median), freight: pct(row.freight_share),
      borderline: row.borderline_metrics || '',
      risk: w ? pct(pick(w, 'pred_overall_risk_prob', 'breach_prob_next_month')) : null,
      hist: history.map(function(h) { return [month(h.month), num(h.phs), num(h.phs_3m)]; }),
      anom: history.filter(function(h) { return bool(h.anomaly_flag); }).map(function(h) { return month(h.month); })
    };
  }

  function watchRow(r, fromModel) {
    return {
      id: String(r.seller_id).substring(0, 8), peer: r.peer_group, conf: r.confidence,
      phs3: num(r.phs_3m), trend: pick(r, 'trend_label', 'trend'), passes: bool(r.passes_standards),
      confirmed: bool(r.confirmed_breach), breaches: r.breach_list || '',
      risk: fromModel ? pct(pick(r, 'pred_overall_risk_prob', 'breach_prob_next_month')) : null,
      gmv3: num(r.gmv_3m),
      egar: fromModel ? num(pick(r, 'expected_gmv_at_risk_brl', 'expected_sales_at_risk_brl')) : null,
      action: canonAction(r.recommended_action), anom: bool(r.anomaly_flag)
    };
  }

  function getDashboard(m) {
    var sc = tab('scorecard'), ex = tab('exec'), wl = tab('watch'), mkt = tab('market');

    // Month picker = months that have seller-level scores.
    var months = Object.keys(group(sc, function(r) { return month(r.month); })).filter(String).sort();
    if (!months.length) months = ex.map(function(r) { return month(r.month); }).filter(String).sort();
    var latest = months[months.length - 1];
    m = (m && months.indexOf(m) !== -1) ? m : latest;
    var watchMonth = wl.length ? month(wl[0].month) : latest;
    var isLatest = (m === latest) && (!wl.length || watchMonth === m);

    var rowsM = sc.filter(function(r) { return month(r.month) === m; });
    var exm = ex.filter(function(r) { return month(r.month) === m; })[0] || {};
    var split = exm.split || (rowsM[0] && rowsM[0].split) || (m < '2018-01' ? 'train' : 'test');

    // --- monthly series (all months) ---
    var mktBy = {};
    mkt.forEach(function(r) { mktBy[month(r.month)] = r; });
    var scByMonth = group(sc, function(r) { return month(r.month); });
    var monthly = ex.map(function(r) {
      var mm = month(r.month), mk = mktBy[mm] || {}, rs = scByMonth[mm] || [];
      var flagged = rs.filter(function(x) { return bool(x.anomaly_flag); }).length;
      return {
        month: mm, healthy: num(r.healthy_sales_share_pct), pass: num(r.pass_rate_pct),
        at_risk: num(r.sales_at_risk_brl), odr: num(r.defect_rate_pct), phs: num(r.avg_phs),
        late_disp: pct(mk.late_dispatch_rate), late_deliv: pct(r.late_delivery_rate),
        neg_rev: pct(mk.negative_review_rate),
        anom: rs.length ? flagged / rs.length * 100 : null, sellers: num(r.scored_sellers)
      };
    }).sort(function(a, b) { return a.month < b.month ? -1 : 1; });

    // --- month snapshot ---
    var actionMix = {}, actionGmv = {};
    ACTIONS.forEach(function(a) {
      var rs = rowsM.filter(function(r) { return canonAction(r.recommended_action) === a; });
      actionMix[a] = rs.length;
      actionGmv[a] = sum(rs, 'gmv_3m');
    });

    // Health x Value grid. Uses health_tier/value_tier if the sheet has them,
    // otherwise Health = 3-month PHS >= 50, Value = 3-month sales >= peer median.
    var peerMedian = {};
    var byPeerM = group(rowsM, function(r) { return r.peer_group; });
    Object.keys(byPeerM).forEach(function(pg) {
      peerMedian[pg] = median(byPeerM[pg].map(function(r) { return num(r.gmv_3m); }));
    });
    var quad = {};
    rowsM.forEach(function(r) {
      var h = r.health_tier ? String(r.health_tier).charAt(0) : ((num(r.phs_3m) || 0) >= 50 ? 'H' : 'L');
      var v = r.value_tier ? String(r.value_tier).charAt(0) :
          ((num(r.gmv_3m) || 0) >= (peerMedian[r.peer_group] || 0) ? 'H' : 'L');
      quad[h + v] = (quad[h + v] || 0) + 1;
    });

    var peer = Object.keys(byPeerM).map(function(pg) {
      var rs = byPeerM[pg];
      return {
        peer_group: pg, sellers: rs.length,
        pass_pct: rs.filter(function(r) { return bool(r.passes_standards); }).length / rs.length * 100,
        phs: mean(rs, 'phs_3m'), gmv: sum(rs, 'gmv_3m')
      };
    });
    var peerDims = {};
    var bySplitPeer = group(sc, function(r) { return r.peer_group; });
    Object.keys(bySplitPeer).forEach(function(pg) {
      var o = {};
      DIMS.forEach(function(d) { o[d] = mean(bySplitPeer[pg], d); });
      peerDims[pg] = o;
    });

    // --- sellers (as of month m) ---
    var watchById = {};
    if (isLatest) wl.forEach(function(w) { watchById[w.seller_id] = w; });
    var bySeller = group(sc, function(r) { return r.seller_id; });
    var rowsSorted = rowsM.slice().sort(function(a, b) { return (num(b.gmv_3m) || 0) - (num(a.gmv_3m) || 0); });
    var ids = [];
    if (isLatest) wl.slice(0, 15).forEach(function(w) { if (ids.indexOf(w.seller_id) === -1) ids.push(w.seller_id); });
    rowsSorted.forEach(function(r) {
      if (ids.length < CFG.SELLERS_PER_MONTH && ids.indexOf(r.seller_id) === -1) ids.push(r.seller_id);
    });
    var rowById = {};
    rowsM.forEach(function(r) { rowById[r.seller_id] = r; });
    var sellers = ids.filter(function(id) { return rowById[id]; }).map(function(id) {
      var hist = (bySeller[id] || []).filter(function(h) { return month(h.month) <= m; })
          .sort(function(a, b) { return month(a.month) < month(b.month) ? -1 : 1; });
      return sellerCard(rowById[id], hist, watchById);
    });

    // --- action list ---
    var watch;
    if (isLatest && wl.length) {
      watch = wl.slice().sort(function(a, b) {
        return (num(pick(b, 'expected_gmv_at_risk_brl', 'expected_sales_at_risk_brl')) || 0) -
               (num(pick(a, 'expected_gmv_at_risk_brl', 'expected_sales_at_risk_brl')) || 0);
      }).slice(0, CFG.WATCH_ROWS).map(function(r) { return watchRow(r, true); });
    } else {
      watch = rowsM.slice().sort(function(a, b) {
        var pa = bool(a.passes_standards) ? 1 : 0, pb = bool(b.passes_standards) ? 1 : 0;
        return pa - pb || (num(b.gmv_3m) || 0) - (num(a.gmv_3m) || 0);
      }).slice(0, CFG.WATCH_ROWS).map(function(r) { return watchRow(r, false); });
    }

    var anomRows = tab('anom');
    return {
      months: months, month: m, latest: latest, isLatest: isLatest, split: split,
      kpi: {
        sellers: num(exm.scored_sellers) || rowsM.length, healthy: num(exm.healthy_sales_share_pct),
        at_risk: num(exm.sales_at_risk_brl), pass: num(exm.pass_rate_pct), odr: num(exm.defect_rate_pct),
        phs: mean(rowsM, 'phs_3m'),
        egar: isLatest ? wl.reduce(function(a, r) {
          return a + (num(pick(r, 'expected_gmv_at_risk_brl', 'expected_sales_at_risk_brl')) || 0);
        }, 0) : null,
        confirmed: rowsM.filter(function(r) { return bool(r.confirmed_breach); }).length,
        uncertain: rowsM.filter(function(r) { return bool(r.uncertain_breach); }).length
      },
      monthly: monthly, action_mix: actionMix, action_gmv: actionGmv, quad: quad, peer: peer, peer_dims: peerDims,
      sellers: sellers, watch: watch,
      summary: tab('summary'), insights: tab('insights'),
      backtest: tab('backtest'), bt_tests: tab('btTests'), baseline: tab('baseline'),
      hyp: tab('hyp'), hyp_group: tab('hypGroup'),
      ew: lowerKeys(tab('ew')), ew_dispatch: lowerKeys(tab('ewDispatch')),
      drivers: tab('drivers'), anom: anomRows.length ? anomRows[0] : {},
      personas: tab('personas'), silhouette: tab('silhouette'),
      stability: tab('stability'), sensitivity: tab('sensitivity'),
      generatedAt: RAW.generatedAt, source: RAW.source
    };
  }

  window.PSPA_DATA = { loadAll: loadAll, getDashboard: getDashboard, ACTIONS: ACTIONS, num: num, pick: pick };
})();
