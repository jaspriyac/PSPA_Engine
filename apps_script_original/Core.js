// ====== CAAT CORE RUNTIME (Core.js) ====== //
//
// ALWAYS SHIPPED. Every capability may depend on this file; this file depends
// on no capability.
//
// WHAT LIVES HERE
// ---------------
// Only the two things literally every app needs regardless of shape:
//   1. A handle to the control spreadsheet  (getControlDb, getMasterSheetUrl)
//   2. Telemetry                            (logActivity, logError)
//
// WHY IT EXISTS AS A SEPARATE FILE
// --------------------------------
// This used to be the top of ControlPlane.js, which also held the roles and
// permissions model. Because Router.js called getUserRole() unconditionally,
// ControlPlane.js had to ship unconditionally -- and so every app CAAT
// generated got a governance surface, including the ones whose author
// explicitly asked for the simple version. The dependency ran the wrong way:
// the core required governance instead of governance extending the core.
//
// Splitting the file inverts it. Core.js is mandatory and knows nothing about
// roles. ControlPlane.js is the 'rbac' capability, is optional, and may call
// into Core.js freely. Router.js reaches for roles through a typeof guard, so
// their absence is a supported configuration rather than a ReferenceError.
//
// RULE: nothing in this file may reference a symbol defined in a capability.

var CORE_CONFIG = {
  // ID of the control spreadsheet. Empty = use the container/active sheet.
  MASTER_SHEET_ID: '1hkLewSeUJhqZS3c7zV9OhGbEA283nPorZx9OXQUQxZY',

  // Pages this app serves, in nav order. Entries are capability-gated: the
  // scaffolder deletes the ones whose capability was not selected, so this list
  // can never advertise a page whose view file was never copied.
  //
  // Capabilities may also contribute pages of their own -- 'rbac' adds 'admin'
  // via allGrantablePages_() in ControlPlane.js.
  //
  // Phase 1 replaces this with a generated Routes.js manifest so the router and
  // the navbar stop hardcoding their branches. Until then this list is the
  // single source of truth for "what pages exist".
  PAGES: [
    'dashboard',
  ],

  // Auto-create telemetry tabs on first write. Without this, logError()
  // silently discarded every error while the error page told the user
  // "Logged to Error_Log in the Master Control Sheet" -- which was false.
  AUTO_CREATE_LOG_TABS: true
};

// ====== CONTROL SHEET ====== //

function getControlDb() {
  if (CORE_CONFIG.MASTER_SHEET_ID &&
      CORE_CONFIG.MASTER_SHEET_ID.trim() !== '') {
    return SpreadsheetApp.openById(CORE_CONFIG.MASTER_SHEET_ID.trim());
  }
  const active = SpreadsheetApp.getActiveSpreadsheet();
  if (!active) throw new Error('Control spreadsheet not configured.');
  return active;
}

function getMasterSheetUrl() {
  try {
    return getControlDb().getUrl();
  } catch (e) {
    return '#';
  }
}

// ====== TELEMETRY ====== //

/**
 * Fetch a log tab, creating it with headers if absent.
 * Returns null if creation is disabled or fails -- logging must never be able
 * to break the request it is trying to describe.
 */
function getOrCreateLogTab_(ss, name, headers) {
  try {
    let sheet = ss.getSheetByName(name);
    if (sheet) return sheet;
    if (!CORE_CONFIG.AUTO_CREATE_LOG_TABS) return null;

    sheet = ss.insertSheet(name);
    sheet.appendRow(headers);
    sheet.getRange(1, 1, 1, headers.length).setFontWeight('bold');
    sheet.setFrozenRows(1);
    return sheet;
  } catch (e) {
    return null;
  }
}

function logActivity(actionType, moduleName, details) {
  try {
    const sheet = getOrCreateLogTab_(
        getControlDb(), 'Activity_Log',
        ['Timestamp', 'User', 'Action', 'Module', 'Details']);
    if (!sheet) return;

    let userEmail = '';
    try {
      userEmail = Session.getActiveUser().getEmail() || 'anonymous';
    } catch (e) {
      userEmail = 'anonymous';
    }

    sheet.appendRow([
      new Date(), userEmail.split('@')[0], actionType, moduleName,
      typeof details === 'object' ? JSON.stringify(details) : String(details)
    ]);
  } catch (e) {
    console.error('Activity log error:', e);
  }
}

function logError(functionName, error) {
  // Always emit to Cloud Logging first. The sheet write is best-effort and can
  // itself fail (quota, permissions, deleted tab); the console never does.
  try {
    console.error(
        '[' + functionName + '] ' + ((error && error.message) || error));
  } catch (e) { /* nothing left to do */
  }

  try {
    const sheet = getOrCreateLogTab_(
        getControlDb(), 'Error_Log',
        ['Timestamp', 'User', 'Function', 'Message', 'Stack']);
    if (!sheet) return;

    let userEmail = '';
    try {
      userEmail = Session.getActiveUser().getEmail() || 'anonymous';
    } catch (e) {
      userEmail = 'anonymous';
    }

    sheet.appendRow([
      new Date(), userEmail.split('@')[0], functionName,
      (error && error.message) || String(error), (error && error.stack) || 'N/A'
    ]);
  } catch (e) {
    console.error('Error log error:', e);
  }
}

// ====== LIVE DIAGNOSTICS ====== //

/**
 * Everything the in-app Debug Console needs to answer "why is it not working?"
 *
 * Called from the client via callServer('getDebugInfo'). Must never throw: a
 * diagnostic that dies when the app is broken reports nothing about the one
 * situation it exists for. Every section is individually guarded and degrades
 * to an error string.
 *
 * RETURNS SHAPE, NEVER CONTENTS.
 * Header names, row counts and tab names -- no cell values. The console is
 * meant to be screenshotted into a bug report or pasted into chat, so it has to
 * be safe to share with someone who is not entitled to the data itself.
 */
function getDebugInfo() {
  var info = {generatedAt: new Date().toISOString()};

  // --- binding: is the app even pointed at the right sheet? ---
  info.binding = {};
  try {
    var dataId = '';
    try {
      dataId = (typeof DATA_CONFIG !== 'undefined' &&
                DATA_CONFIG.DATA_SPREADSHEET_ID) ?
          String(DATA_CONFIG.DATA_SPREADSHEET_ID) :
          '';
    } catch (e) {
      dataId = '';
    }

    var ss = dataId ? SpreadsheetApp.openById(dataId) : getControlDb();
    info.binding.spreadsheetName = ss.getName();
    info.binding.spreadsheetId = ss.getId();
    info.binding.spreadsheetUrl = ss.getUrl();
    info.binding.source =
        dataId ? 'DATA_CONFIG.DATA_SPREADSHEET_ID' : 'control sheet';
    info.binding.tabs = ss.getSheets().map(function(s) {
      return s.getName();
    });
  } catch (err) {
    info.binding.error = (err && err.message) || String(err);
  }

  // --- primary tab: the single most common misconfiguration ---
  info.primary = {};
  try {
    var tab = (typeof DATA_CONFIG !== 'undefined' && DATA_CONFIG.PRIMARY_TAB) ?
        String(DATA_CONFIG.PRIMARY_TAB).trim() :
        '';
    info.primary.configured = tab || '(not set)';
    if (tab) {
      info.primary.found = (info.binding.tabs || []).indexOf(tab) !== -1;
      var payload = JSON.parse(buildInitialDataJson_());
      info.primary.headers = (payload && payload.headers) || [];
      info.primary.rowCount = ((payload && payload.records) || []).length;
      info.primary.hydrating = info.primary.rowCount > 0;
    } else {
      info.primary.note = 'client fetches on load; no server-side hydration';
    }
  } catch (err) {
    info.primary.error = (err && err.message) || String(err);
  }

  // --- identity: "why can't I see that page?" ---
  info.identity = {};
  try {
    var ctx = buildContext({parameter: {}});
    info.identity.activeUser = ctx.userEmail || '(empty)';
    info.identity.role = ctx.userRole;
    info.identity.allowedPages = ctx.allowedPages;
    info.identity.hasRbac = ctx.hasRbac;
  } catch (err) {
    info.identity.error = (err && err.message) || String(err);
  }
  try {
    info.identity.effectiveUser = Session.getEffectiveUser().getEmail();
  } catch (err) {
    info.identity.effectiveUser = '(unavailable)';
  }

  // --- build: "am I looking at the version I just deployed?" ---
  info.build = {};
  try {
    info.build.scriptUrl = ScriptApp.getService().getUrl();
    info.build.scriptId = ScriptApp.getScriptId();
    info.build.timeZone = Session.getScriptTimeZone();
  } catch (err) {
    info.build.error = (err && err.message) || String(err);
  }

  // --- recent server errors, newest first ---
  info.recentErrors = [];
  try {
    var logTab = getControlDb().getSheetByName('Error_Log');
    if (logTab && logTab.getLastRow() > 1) {
      var last = logTab.getLastRow();
      var first = Math.max(2, last - 9);
      var rows = logTab.getRange(first, 1, last - first + 1, 4).getValues();
      info.recentErrors = rows.reverse().map(function(r) {
        return {
          when: r[0] ? String(r[0]) : '',
          fn: String(r[2] || ''),
          message: String(r[3] || '')
        };
      });
    }
  } catch (err) {
    info.recentErrors = [{
      when: '',
      fn: 'Error_Log',
      message: 'unreadable: ' + ((err && err.message) || String(err))
    }];
  }

  return info;
}
