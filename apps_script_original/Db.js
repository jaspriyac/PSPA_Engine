// ====== CAAT DATA ENGINE (Db.js) ====== //
//
// Hardened against the five ways an Apps Script data layer actually breaks:
//   1. CacheService 100KB/key quota  -> chunked read/write
//   2. Concurrent writes lost        -> LockService around every mutation
//   3. 6-minute execution limit      -> batched setValues(), never per-cell
//   4. Silent wrong-tab fallback     -> explicit error instead of
//   getSheets()[0]
//   5. Stale row indices             -> always resolve rows by ID, never by
//   cache

const DATA_CONFIG = {
  DATA_SPREADSHEET_ID: '1hkLewSeUJhqZS3c7zV9OhGbEA283nPorZx9OXQUQxZY',  // set if data lives in a separate sheet

  // The tab the app opens on. Setting this switches on server-side hydration:
  // doGet() embeds the first payload in the page, so the app paints with data
  // instead of painting a spinner and then making a round trip for it.
  // Leave empty to keep the fetch-on-load behaviour.
  PRIMARY_TAB: '',

  // 60s, not 600s. The long TTL is right for a tab with thousands of rows
  // where a re-read is genuinely expensive. Most tabs these apps open are a
  // registry or a config list of a few dozen rows costing ~200ms, and there
  // the cache saved almost nothing while making a sheet edit appear not to
  // register for ten minutes -- which users reasonably read as a broken app.
  // Raise it deliberately for a large, rarely-edited tab.
  CACHE_TTL_SECONDS: 60,
  CACHE_CHUNK_BYTES: 90 * 1024,  // stay under the hard 100KB/key quota
  MAX_CACHE_CHUNKS: 100,         // ~9MB ceiling; refuse to cache beyond this
  LOCK_TIMEOUT_MS: 20000
};

function getDataDb() {
  if (DATA_CONFIG.DATA_SPREADSHEET_ID &&
      DATA_CONFIG.DATA_SPREADSHEET_ID.trim() !== '') {
    return SpreadsheetApp.openById(DATA_CONFIG.DATA_SPREADSHEET_ID.trim());
  }
  return getControlDb();
}

/**
 * Resolve a tab by name. FAILS LOUDLY on a miss.
 * Never silently fall back to getSheets()[0] -- that reads or writes the wrong
 * table and corrupts data while appearing to succeed.
 */
function getTab(ss, tabName) {
  var sheet = ss.getSheetByName(tabName);
  if (!sheet) {
    var available = ss.getSheets().map(function(s) {
      return s.getName();
    });
    throw new Error(
        'Tab "' + tabName + '" not found. Available: ' + available.join(', '));
  }
  return sheet;
}

// ---------- Column resolution (survives people editing the sheet) ----------
//
// Columns were previously located with headers.indexOf(field), i.e. exact
// string equality. That makes every app one spreadsheet edit away from
// breaking: renaming "Owner" to "Assignee", capitalising it differently, or
// leaving a trailing space from a paste all silently stop matching. In
// updateRecord() a non-matching field is skipped, so the write reports
// success and changes nothing -- the worst possible failure mode.
//
// Resolution order: exact -> normalized -> alias. Normalization folds case,
// whitespace and punctuation, so "Target Date", "target_date" and "TargetDate"
// are the same column.

function normalizeHeader_(h) {
  return String(h === null || h === undefined ? '' : h)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
}

/**
 * Alternative spellings for the same concept. Extend this for your domain
 * rather than renaming columns in the sheet, which breaks everyone's filters.
 */
const HEADER_ALIASES = {
  assignee: ['assignee', 'owner', 'assignedto', 'lead', 'dri', 'responsible'],
  status: ['status', 'state', 'stage', 'progress'],
  priority: ['priority', 'prio', 'severity', 'p'],
  targetdate: ['targetdate', 'duedate', 'deadline', 'eta', 'target'],
  notes: ['notes', 'note', 'comments', 'comment', 'details'],
  name: ['name', 'title', 'project', 'item', 'summary']
};

/**
 * Index of `field` within `headers`, or -1.
 *
 * Returns an index rather than throwing so callers can decide: a missing
 * column is fatal for an ID field and merely skippable for an optional one.
 */
function resolveColumn_(headers, field) {
  var exact = headers.indexOf(field);
  if (exact !== -1) return exact;

  var wanted = normalizeHeader_(field);
  var normalized = headers.map(normalizeHeader_);

  var hit = normalized.indexOf(wanted);
  if (hit !== -1) return hit;

  // Alias groups are bidirectional: the caller may use any spelling in the
  // group, and so may the sheet.
  for (var key in HEADER_ALIASES) {
    if (!Object.prototype.hasOwnProperty.call(HEADER_ALIASES, key)) continue;
    var group = HEADER_ALIASES[key];
    if (group.indexOf(wanted) === -1) continue;
    for (var i = 0; i < group.length; i++) {
      var alt = normalized.indexOf(group[i]);
      if (alt !== -1) return alt;
    }
  }
  return -1;
}

// ---------- Chunked cache (bypasses the 100KB/key quota) ----------

function cachePut(key, obj) {
  try {
    var cache = CacheService.getScriptCache();
    var json = JSON.stringify(obj);
    var size = DATA_CONFIG.CACHE_CHUNK_BYTES;
    var n = Math.ceil(json.length / size);

    if (n > DATA_CONFIG.MAX_CACHE_CHUNKS) {
      return false;  // too large to cache; callers fall through to a live read
    }

    var payload = {};
    payload[key + '__n'] = String(n);
    for (var i = 0; i < n; i++) {
      payload[key + '__' + i] = json.substring(i * size, (i + 1) * size);
    }
    cache.putAll(payload, DATA_CONFIG.CACHE_TTL_SECONDS);
    return true;
  } catch (e) {
    return false;  // cache is an optimization; never fail the request over it
  }
}

function cacheGet(key) {
  try {
    var cache = CacheService.getScriptCache();
    var nStr = cache.get(key + '__n');
    if (!nStr) return null;

    var n = parseInt(nStr, 10);
    var keys = [];
    for (var i = 0; i < n; i++) keys.push(key + '__' + i);

    var chunks = cache.getAll(keys);
    var json = '';
    for (var j = 0; j < n; j++) {
      var part = chunks[key + '__' + j];
      if (part === undefined || part === null) return null;  // partial expiry
      json += part;
    }
    return JSON.parse(json);
  } catch (e) {
    return null;
  }
}

function cacheClear(key) {
  try {
    var cache = CacheService.getScriptCache();
    var nStr = cache.get(key + '__n');
    var keys = [key + '__n'];
    if (nStr) {
      var n = parseInt(nStr, 10);
      for (var i = 0; i < n; i++) keys.push(key + '__' + i);
    }
    cache.removeAll(keys);
  } catch (e) { /* non-fatal */
  }
}

// ---------- Reads ----------

/**
 * Read a tab into { headers, records, tab }.
 *
 * @param {string}  tabName    Tab to read.
 * @param {boolean} bustCache  Skip the cache and re-read the sheet. Pass this
 *   whenever the user EXPLICITLY asked for fresh data. A Refresh control that
 *   is answered from cache is worse than no Refresh control: the user presses
 *   the thing labelled Refresh, nothing changes, and correctly concludes the
 *   app is broken.
 */
function fetchRecords(tabName, bustCache) {
  try {
    var cacheKey = 'DATA_' + tabName;
    if (bustCache) {
      cacheClear(cacheKey);
    } else {
      var cached = cacheGet(cacheKey);
      // Stamp the tab on the cache-hit path too. A payload whose provenance
      // depends on whether it came from cache is a payload you cannot trust
      // when diagnosing "which tab am I actually looking at?".
      if (cached) {
        cached.tab = tabName;
        return cached;
      }
    }

    var sheet = getTab(getDataDb(), tabName);
    var values = sheet.getDataRange().getDisplayValues();
    if (values.length < 1) return {headers: [], records: [], tab: tabName};

    var headers = values[0].filter(function(h) {
      return String(h).trim() !== '';
    });
    var records = [];
    for (var r = 1; r < values.length; r++) {
      var row = values[r];
      var blank = true;
      for (var c = 0; c < row.length; c++) {
        if (row[c] !== '') {
          blank = false;
          break;
        }
      }
      if (blank) continue;

      var rec = {_rowIdx: r + 1};
      for (var i = 0; i < headers.length; i++) {
        rec[headers[i]] = row[i] !== undefined ? row[i] : '';
      }
      records.push(rec);
    }

    var payload = {headers: headers, records: records, tab: tabName};
    cachePut(cacheKey, payload);
    return payload;
  } catch (err) {
    logError('fetchRecords', err);
    return {error: err.message || String(err), headers: [], records: []};
  }
}

// ---------- Writes (locked + batched) ----------

/**
 * Update one record. Serialized via LockService so concurrent editors cannot
 * clobber each other. Rows are resolved by ID at write time, never from a
 * cached index (which goes stale the moment anyone sorts or inserts).
 */
function updateRecord(tabName, idField, idValue, updates) {
  var lock = LockService.getScriptLock();
  try {
    if (!lock.tryLock(DATA_CONFIG.LOCK_TIMEOUT_MS)) {
      return {success: false, error: 'Sheet is busy; please retry.'};
    }

    var sheet = getTab(getDataDb(), tabName);
    var values = sheet.getDataRange().getValues();
    var headers = values[0];
    var idCol = resolveColumn_(headers, idField);
    if (idCol === -1) {
      throw new Error(
          'ID field not found: ' + idField +
          '. Available columns: ' + headers.join(', '));
    }

    var targetRow = -1;
    for (var i = 1; i < values.length; i++) {
      if (String(values[i][idCol]) === String(idValue)) {
        targetRow = i;
        break;
      }
    }
    if (targetRow === -1) throw new Error('Record not found: ' + idValue);

    // Mutate the row in memory, then write it back in ONE setValues() call.
    var row = values[targetRow].slice();
    var applied = {};
    var unresolved = [];
    Object.keys(updates).forEach(function(field) {
      var c = resolveColumn_(headers, field);
      if (c === -1) {
        unresolved.push(field);
        return;
      }
      row[c] = updates[field];
      applied[field] = updates[field];
    });

    // Report what could not be placed. Silently dropping a field means the
    // caller is told the write succeeded while their edit vanished.
    if (unresolved.length && !Object.keys(applied).length) {
      throw new Error(
          'No column matched any updated field: ' + unresolved.join(', ') +
          '. Available columns: ' + headers.join(', '));
    }

    sheet.getRange(targetRow + 1, 1, 1, row.length).setValues([row]);

    cacheClear('DATA_' + tabName);
    logActivity(
        'UPDATE_RECORD', tabName,
        {id: idValue, updates: applied, unresolved: unresolved});
    return {
      success: true,
      id: idValue,
      applied: applied,
      unresolved: unresolved
    };
  } catch (err) {
    logError('updateRecord', err);
    return {success: false, error: err.message || String(err)};
  } finally {
    // FLUSH BEFORE RELEASING. Apps Script buffers spreadsheet writes and
    // commits them lazily. Releasing the lock first lets the next waiter in
    // while this transaction's setValues() is still pending -- it reads stale
    // rows, computes from them, and writes back over us. The lock looks like
    // it is working and is silently doing nothing.
    try {
      SpreadsheetApp.flush();
    } catch (e) { /* nothing recoverable here */
    }
    try {
      lock.releaseLock();
    } catch (e) {
    }
  }
}

/**
 * Batch update. Writes the entire affected range in a SINGLE setValues() call.
 * The naive per-cell setValue() loop is O(rows x cols) API round-trips and
 * blows the 6-minute execution limit well before 1,000 rows.
 */
function bulkUpdate(tabName, idField, updateBatch) {
  var lock = LockService.getScriptLock();
  try {
    if (!lock.tryLock(DATA_CONFIG.LOCK_TIMEOUT_MS)) {
      return {success: false, error: 'Sheet is busy; please retry.'};
    }

    var sheet = getTab(getDataDb(), tabName);
    var range = sheet.getDataRange();
    var values = range.getValues();
    var headers = values[0];
    var idCol = resolveColumn_(headers, idField);
    if (idCol === -1) {
      throw new Error(
          'ID field not found: ' + idField +
          '. Available columns: ' + headers.join(', '));
    }

    var rowOf = {};
    for (var i = 1; i < values.length; i++) rowOf[String(values[i][idCol])] = i;

    // Resolve each field ONCE. Doing it inside the row loop would repeat the
    // alias search for every row in the batch.
    var colOf = {};
    var resolveOnce = function(f) {
      if (!Object.prototype.hasOwnProperty.call(colOf, f)) {
        colOf[f] = resolveColumn_(headers, f);
      }
      return colOf[f];
    };

    var applied = 0;
    var missed = [];
    for (var b = 0; b < updateBatch.length; b++) {
      var item = updateBatch[b];
      var r = rowOf[String(item.id)];
      if (r === undefined) {
        missed.push(item.id);
        continue;
      }
      var fields = item.fields || {};
      Object.keys(fields).forEach(function(f) {
        var c = resolveOnce(f);
        if (c !== -1) values[r][c] = fields[f];
      });
      applied++;
    }

    // ONE write for the whole grid.
    range.setValues(values);

    cacheClear('DATA_' + tabName);
    logActivity(
        'BULK_UPDATE', tabName, {applied: applied, missed: missed.length});
    return {success: true, applied: applied, missed: missed};
  } catch (err) {
    logError('bulkUpdate', err);
    return {success: false, error: err.message || String(err)};
  } finally {
    // FLUSH BEFORE RELEASING. Apps Script buffers spreadsheet writes and
    // commits them lazily. Releasing the lock first lets the next waiter in
    // while this transaction's setValues() is still pending -- it reads stale
    // rows, computes from them, and writes back over us. The lock looks like
    // it is working and is silently doing nothing.
    try {
      SpreadsheetApp.flush();
    } catch (e) { /* nothing recoverable here */
    }
    try {
      lock.releaseLock();
    } catch (e) {
    }
  }
}

function clearDataCache(tabName) {
  if (tabName) {
    cacheClear('DATA_' + tabName);
  } else {
    try {
      var ss = getDataDb();
      ss.getSheets().forEach(function(s) {
        cacheClear('DATA_' + s.getName());
      });
    } catch (e) { /* non-fatal */
    }
  }
  return {success: true};
}
