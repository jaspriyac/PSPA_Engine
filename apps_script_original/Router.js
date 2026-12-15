// ====== CAAT ULTRA-MODULAR ROUTER (Router.js / Code.js) ====== //
//
// BULLETPROOF CONTEXT PATTERN
// ---------------------------
// Apps Script resolves template scriptlet variables at RENDER time. A bare
// reference to a variable that wasn't assigned throws:
//     ReferenceError: <name> is not defined
// ...and the user sees a blank error page.
//
// To make that class of bug STRUCTURALLY IMPOSSIBLE, CAAT passes exactly
// ONE object -- `ctx` -- to every template. Because `ctx` is guaranteed to be
// defined, `ctx.anything` yields `undefined` instead of throwing. A missing
// field degrades to an empty string; it never white-screens the app.
//
// RULES:
//   1. Templates MUST read state as `ctx.field`, NEVER as a bare `field`.
//   2. Every include MUST be `include('Name', ctx)`.
//   3. New state MUST be added to buildContext() so defaults always exist.

/**
 * Builds the complete render context. Every key this app's templates can read
 * is declared here with a safe default, so no field is ever missing.
 */
function buildContext(e) {
  var params = (e && e.parameter) ? e.parameter : {};

  var userEmail = '';
  try {
    userEmail = Session.getActiveUser().getEmail() || '';
  } catch (err) {
    userEmail = '';
  }

  // SOFT DEPENDENCY ON THE 'rbac' CAPABILITY.
  //
  // `typeof x === 'function'` on an *undeclared* identifier is legal JavaScript
  // and does not throw -- unlike `x`, which is a ReferenceError. That asymmetry
  // is the entire mechanism that lets a capability be genuinely optional.
  //
  // Calling getUserRole() unguarded is what forced ControlPlane.js to ship in
  // every project, which is why apps built by people who asked for the simple
  // version still came with a Control Tower. Gate 0 now fails the build on an
  // unguarded call from core to a capability symbol. Do not remove the guard.
  var hasRbac =
      (typeof getUserRole === 'function' &&
       typeof getRolePermissions === 'function');

  var userRole = hasRbac ? 'VIEWER' : 'OWNER';
  var allowedPages = ['dashboard'];
  try {
    allowedPages = CORE_CONFIG.PAGES.slice();
  } catch (err) {
    allowedPages = ['dashboard'];
  }

  if (hasRbac) {
    try {
      userRole = getUserRole(userEmail);
      allowedPages = getRolePermissions(userRole);
    } catch (err) {
      logError('buildContext/rbac', err);
      userRole = 'VIEWER';
      allowedPages = ['dashboard'];  // fail closed when governance is ON
    }
  }

  var masterSheetUrl = '#';
  try {
    masterSheetUrl = getMasterSheetUrl();
  } catch (err) {
    logError('buildContext/masterSheetUrl', err);
  }

  var scriptUrl = '';
  try {
    scriptUrl = ScriptApp.getService().getUrl() || '';
  } catch (err) {
    scriptUrl = '';
  }

  // Pre-serialized first-paint payload. Always a valid JS literal, even on
  // failure, because it is interpolated directly into a <script> block.
  var initialDataJson = 'null';
  try {
    initialDataJson = buildInitialDataJson_();
  } catch (err) {
    logError('buildInitialDataJson_', err);
    initialDataJson = 'null';
  }

  return {
    // --- routing ---
    page: (params.page || 'dashboard').toLowerCase(),
    recordId: params.id || '',
    activeTab: params.tab || '',
    scriptUrl: scriptUrl,

    // --- identity ---
    userEmail: userEmail,
    userName: userEmail ? userEmail.split('@')[0] : 'guest',
    userRole: userRole,
    allowedPages: allowedPages,

    // True only when the 'rbac' capability is installed. Templates use this to
    // hide role chrome (the role badge, the Control Tower link) rather than
    // rendering "OWNER" next to a name in an app that has no roles.
    hasRbac: hasRbac,

    // --- resources ---
    masterSheetUrl: masterSheetUrl,

    // --- first paint ---
    initialDataJson: initialDataJson,

    // --- app metadata ---
    appName: 'PSPA Partner Health Scorecard',

    // Shell layout. 'top' or 'side'.
    //
    // This is the ONE layout decision the framework holds, and it is held as
    // DATA precisely so it stays a decision. Change it here and the rail, the
    // footer and the content column rearrange themselves; no markup moves.
    //
    // Rough guide, not a rule: 'top' suits two or three pages and a wide
    // table; 'side' suits four or more pages, or a persistent filter rail.
    // Everything BELOW the shell -- what is actually on the page -- is the
    // view's business and is deliberately not configured anywhere.
    navMode: 'top',

    buildTime: new Date().toISOString()
  };
}

/**
 * Serialize the first-paint payload for embedding directly in the page.
 *
 * Returns a STRING of JavaScript, not an object, and always returns something
 * syntactically valid -- it is interpolated raw into a <script> block, so
 * returning undefined would produce a syntax error and kill every script on
 * the page.
 *
 * SECURITY -- why the escaping is not optional:
 * JSON.stringify does not escape '<'. A sheet cell containing the text
 * "</script>" therefore closes the script element, and everything after it is
 * parsed as HTML. That is stored XSS requiring no sophistication whatsoever --
 * just somebody typing into a spreadsheet the app already trusts. Escaping
 * '<', '>' and '&' to their \\u form is the standard mitigation and is
 * completely transparent to JSON.parse. U+2028/2029 are escaped because they
 * terminate lines in older JS parsers despite being legal inside JSON strings.
 */
function buildInitialDataJson_() {
  var tab = '';
  try {
    tab = (DATA_CONFIG && DATA_CONFIG.PRIMARY_TAB) ?
        String(DATA_CONFIG.PRIMARY_TAB).trim() :
        '';
  } catch (err) {
    return 'null';  // Db.js absent; hydration is an optimization, not a need
  }
  if (!tab) return 'null';

  return JSON.stringify(fetchRecords(tab))
      .replace(/</g, '\\u003c')
      .replace(/>/g, '\\u003e')
      .replace(/&/g, '\\u0026')
      .replace(/\u2028/g, '\\u2028')
      .replace(/\u2029/g, '\\u2029');
}

function doGet(e) {
  var params = (e && e.parameter) ? e.parameter : {};

  // HEALTH ENDPOINT -- must come first.
  // Deliberately BEFORE buildContext(): the self-test has to stay reachable
  // even when context construction is what's broken. That is precisely the
  // case you most need to diagnose.
  if (params.selftest) {
    return renderSelfTestPage();
  }

  // buildContext() is fallible (it touches the control sheet and the session).
  // It used to be called outside any try block, so a throw here bypassed the
  // handler below and surfaced Apps Script's generic, unactionable error page.
  var ctx;
  try {
    ctx = buildContext(e);
  } catch (err) {
    return renderFatal_('buildContext', err);
  }

  if (ctx.allowedPages.indexOf(ctx.page) === -1 && ctx.page !== 'dashboard') {
    logActivity('ACCESS_DENIED', ctx.page, {user: ctx.userEmail});
    return HtmlService.createHtmlOutput(
        '<div style="font-family:sans-serif;padding:40px;text-align:center">' +
        '<h2>Access Denied</h2><p>You do not have permission to view this page.</p></div>');
  }

  try {
    var template = HtmlService.createTemplateFromFile('Index');
    template.ctx = ctx;
    return template.evaluate()
        .setTitle(ctx.appName + ' - ' + ctx.page.toUpperCase())
        .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL)
        .addMetaTag('viewport', 'width=device-width, initial-scale=1');
  } catch (err) {
    // Never white-screen. Surface a readable, logged diagnostic instead.
    return renderFatal_('doGet', err);
  }
}

/**
 * Last-resort error page. Logs, then renders something a human can act on.
 * Kept separate so both failure paths in doGet() render identically.
 */
function renderFatal_(where, err) {
  try {
    logError(where, err);
  } catch (e) { /* logging must not mask the error */
  }
  return HtmlService.createHtmlOutput(
      '<div style="font-family:monospace;padding:32px">' +
      '<h2 style="color:#EA4335">Render Error</h2>' +
      '<p><b>' + escapeHtmlServer_(String((err && err.message) || err)) +
      '</b></p>' +
      '<pre style="background:#f8fafc;padding:12px;border-radius:8px;overflow:auto">' +
      escapeHtmlServer_(String((err && err.stack) || '')) + '</pre>' +
      '<p style="color:#64748b">Origin: ' + escapeHtmlServer_(where) +
      '. Logged to Error_Log in the Master Control Sheet.</p>' +
      '</div>');
}

/**
 * Escape for the error page. An exception message can contain attacker- or
 * data-controlled text (a sheet tab name, a URL parameter), so interpolating
 * it raw would make the error handler itself an injection sink.
 */
function escapeHtmlServer_(s) {
  return String(s === null || s === undefined ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
}

/**
 * Universal template include. ALWAYS pass ctx: include('Navbar', ctx).
 * If ctx is omitted it defaults to {} so partials degrade gracefully rather
 * than throwing ReferenceError.
 */
function include(filename, ctx) {
  var template = HtmlService.createTemplateFromFile(filename);
  template.ctx = ctx || {};
  return template.evaluate().getContent();
}

/**
 * SELF-TEST HOOK.
 * Renders every page variant server-side and reports failures without needing
 * a browser. Reachable three ways: the ?selftest=1 health endpoint, the Apps
 * Script editor, or `clasp run __quickliSelfTest`.
 *
 * MUST NOT THROW. A health check that dies when the app is broken reports
 * nothing about the one situation it exists for. Every step is individually
 * guarded and contributes a pass/fail row instead.
 */
function __caatSelfTest() {
  return runCaatSelfTest_();
}

function __quickliSelfTest() {
  return runCaatSelfTest_();
}

function runCaatSelfTest_() {
  var results = [];

  // 1. Context construction. Previously called unguarded, so a failure here
  //    took the whole health endpoint down with it.
  var ctx = null;
  try {
    ctx = buildContext({parameter: {}});
    results.push({test: 'context:build', pass: true});
  } catch (err) {
    results.push({
      test: 'context:build',
      pass: false,
      error: (err && err.message) || String(err),
      stack: (err && err.stack) || ''
    });
  }

  // 2. Context completeness -- catches fields the templates expect but that
  //    buildContext() forgot to define.
  if (ctx) {
    var required = [
      'page', 'userEmail', 'userName', 'userRole', 'allowedPages', 'hasRbac',
      'masterSheetUrl', 'scriptUrl', 'initialDataJson'
    ];
    for (var i = 0; i < required.length; i++) {
      var present = ctx[required[i]] !== undefined;
      results.push({
        test: 'context.' + required[i],
        pass: present,
        error: present ? undefined : 'missing from buildContext()'
      });
    }
  }

  // 3. Render every route the app exposes.
  var pages = (ctx && ctx.allowedPages) ? ctx.allowedPages.slice() : [];
  if (pages.indexOf('dashboard') === -1) pages.push('dashboard');
  for (var j = 0; j < pages.length; j++) {
    try {
      var pageCtx = buildContext({parameter: {page: pages[j]}});
      var t = HtmlService.createTemplateFromFile('Index');
      t.ctx = pageCtx;
      t.evaluate().getContent();
      results.push({test: 'render:' + pages[j], pass: true});
    } catch (err) {
      results.push({
        test: 'render:' + pages[j],
        pass: false,
        error: (err && err.message) || String(err),
        stack: (err && err.stack) || ''
      });
    }
  }

  // 4. Data layer reachability.
  try {
    getControlDb();
    results.push({test: 'db:connect', pass: true});
  } catch (err) {
    results.push({
      test: 'db:connect',
      pass: false,
      error: (err && err.message) || String(err)
    });
  }

  // 5. THE PAYLOAD ACTUALLY HAS DATA IN IT.
  //
  // This check exists because its absence shipped a broken app. A dashboard
  // that rendered a correct, empty table reported "14/14 checks passed": every
  // page rendered, the control sheet connected, no exception was thrown. The
  // suite proved the app RAN. Nobody had asked it to prove the app had
  // anything to show.
  //
  // Only meaningful once DATA_CONFIG.PRIMARY_TAB is set -- when it is unset the
  // app fetches client-side by design, so this reports as skipped rather than
  // inventing a failure.
  try {
    var tabName =
        (typeof DATA_CONFIG !== 'undefined' && DATA_CONFIG.PRIMARY_TAB) ?
        String(DATA_CONFIG.PRIMARY_TAB).trim() :
        '';
    if (!tabName) {
      results.push({
        test: 'data:hydration',
        pass: true,
        note: 'skipped: DATA_CONFIG.PRIMARY_TAB not set'
      });
    } else {
      var payload = JSON.parse(buildInitialDataJson_());
      var headers = (payload && payload.headers) || [];
      var records = (payload && payload.records) || [];
      results.push({
        test: 'data:hydration',
        pass: headers.length > 0 && records.length > 0,
        note: tabName + ': ' + headers.length + ' cols, ' + records.length +
            ' rows',
        error: (headers.length > 0 && records.length > 0) ?
            undefined :
            'tab "' + tabName + '" yielded ' + headers.length +
                ' headers and ' + records.length + ' rows -- the app will ' +
                'render an empty table'
      });
    }
  } catch (err) {
    results.push({
      test: 'data:hydration',
      pass: false,
      error: (err && err.message) || String(err),
      stack: (err && err.stack) || ''
    });
  }

  var failed = results.filter(function(r) {
    return !r.pass;
  });
  return {
    caat: 'selftest',
    quickli: 'selftest',  // stable marker the smoke test anchors on
    ok: failed.length === 0,
    passed: results.length - failed.length,
    failed: failed.length,
    results: results
  };
}

/**
 * Health endpoint: append ?selftest=1 to the web app URL.
 *
 * Emits JSON, not HTML. The ship pipeline used to grep rendered HTML for error
 * signatures, which is guesswork -- "TypeError" appears in healthy pages via
 * Google's own polyfills. A parsed {ok, passed, failed} verdict is not a
 * heuristic.
 *
 * Wrapped so that even a catastrophic failure returns valid JSON: a health
 * endpoint that returns an Apps Script error page is indistinguishable from
 * the app being down, which defeats the purpose.
 */
function renderSelfTestPage() {
  var payload;
  try {
    payload = __caatSelfTest();
  } catch (err) {
    payload = {
      caat: 'selftest',
      quickli: 'selftest',
      ok: false,
      passed: 0,
      failed: 1,
      results: [{
        test: 'selftest:harness',
        pass: false,
        error: (err && err.message) || String(err),
        stack: (err && err.stack) || ''
      }]
    };
  }
  return ContentService.createTextOutput(JSON.stringify(payload, null, 2))
      .setMimeType(ContentService.MimeType.JSON);
}
