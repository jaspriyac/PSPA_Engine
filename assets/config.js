/*
  PSPA Partner Health Dashboard -- configuration.
  This is the ONLY file you normally need to edit.
*/
window.PSPA_CONFIG = {
  // Where the dashboard reads its data from:
  //   'local' -> data/pspa.json committed in this repo (default, always works).
  //   'sheet' -> live from the Google Sheet below. Only works if the sheet can
  //              be read WITHOUT signing in (File > Share > Publish to web, or
  //              "Anyone with the link"). Corp google.com sheets usually block
  //              this, so keep 'local' unless you know the sheet is public.
  DATA_SOURCE: 'local',

  LOCAL_JSON: 'data/pspa.json',

  // pspa_analysis_data_fixed_output
  SHEET_ID: '1-xWG_6NcNnFkipPniEop7fxQpXmnH46Mcnh8Xgt8KTQ',

  // Tab names in the sheet. Each entry lists accepted names in priority order,
  // so the dashboard works with both the new pspa_* tabs and the older engine_*
  // tabs that the original Apps Script read.
  TABS: {
    scorecard:   ['pspa_scorecard_2018', 'engine_scorecard'],
    exec:        ['pspa_exec_monthly', 'engine_exec_monthly'],
    watch:       ['pspa_live_watchlist', 'engine_watchlist'],
    summary:     ['pspa_summary', 'engine_summary'],
    insights:    ['pspa_insights', 'engine_insights'],
    backtest:    ['pspa_backtest_2017_2018', 'engine_backtest'],
    btTests:     ['pspa_backtest_tests', 'engine_backtest_tests'],
    baseline:    ['pspa_baseline_comparison', 'engine_baseline_comparison'],
    hyp:         ['pspa_hypothesis_results', 'engine_hypotheses'],
    hypGroup:    ['pspa_hypotheses_by_group', 'engine_hypotheses_by_group'],
    ew:          ['pspa_early_warning_overall', 'engine_early_warning'],
    ewDispatch:  ['pspa_early_warning_dispatch'],
    drivers:     ['pspa_risk_drivers', 'engine_risk_drivers'],
    anom:        ['pspa_anomaly_summary', 'engine_anomaly_summary'],
    personas:    ['pspa_persona_summary', 'engine_persona_summary'],
    silhouette:  ['pspa_kmeans_silhouette', 'engine_silhouette'],
    stability:   ['pspa_stability_summary', 'engine_stability'],
    sensitivity: ['pspa_weight_sensitivity', 'engine_weight_sensitivity'],
    market:      ['marketplace_month']  // optional; trends degrade gracefully
  },

  SELLERS_PER_MONTH: 45,
  WATCH_ROWS: 60
};
