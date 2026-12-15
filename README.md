# PSPA Partner Health Dashboard — GitHub Pages version

This is a static website version of the **PSPA Partner Health Dashboard**
Apps Script web app. It shows the same six tabs (Executive Overview,
Seller Comparison, Trends & Anomalies, Action List, Proof & Methods,
Insights & Personas). The data comes from the
`pspa_analysis_data_fixed_output` Google Sheet.

It does not need a server, a build step, or Apps Script. GitHub Pages
serves the files as they are.

```
index.html                  page layout (the 6 tabs)
assets/config.js            settings: data source, sheet ID, tab names  <- edit this
assets/data.js              loads the sheet data and does the calculations (was Pspa.js)
assets/app.js               charts and tables (was PspaJs.html + PspaProofJs.html)
assets/styles.css           styling
data/pspa.json              data snapshot exported from the Google Sheet
scripts/xlsx_to_json.py     turns a downloaded .xlsx of the sheet into data/pspa.json
apps_script_original/       backup of the original Apps Script code (not used by the site)
.nojekyll                   tells GitHub Pages to serve files as-is
```

---

## Part 1 — Put the files in your GitHub repo (one time)

### Option A: GitHub website (no git needed)

1. Open your repo on github.com.
2. Click **Add file → Upload files**.
3. Drag in **everything inside** the `pspa-dashboard/` folder: `index.html`,
   `.nojekyll`, and the `assets/`, `data/`, `scripts/` folders.
   * `index.html` needs to be at the **top level of the repo**, or at the top
     level of a `docs/` folder (see step 6 below).
   * Your file manager may hide `.nojekyll`. If it's missing after upload, click
     **Add file → Create new file**, name it `.nojekyll`, leave it empty, and
     commit.
4. Click **Commit changes**.

### Option B: git command line

```bash
git clone https://github.com/<you>/<your-repo>.git
cd <your-repo>
# copy the contents of pspa-dashboard/ here (or into a docs/ folder)
cp -r /path/to/pspa-dashboard/. .
git add .
git commit -m "Add PSPA dashboard (GitHub Pages)"
git push
```

## Part 2 — Turn on GitHub Pages (one time)

5. In the repo, go to **Settings → Pages**.
6. Under **Build and deployment**:
   * **Source:** `Deploy from a branch`
   * **Branch:** `main`, folder `/ (root)`. If you put the files in `docs/`,
     pick `/docs` instead.
   * Click **Save**.
7. Wait about 1–2 minutes and refresh the page. GitHub shows
   **"Your site is live at `https://<you>.github.io/<your-repo>/`"**.
8. Open that link. The dashboard loads with the latest month selected.

You can link to a tab directly, for example
`https://<you>.github.io/<your-repo>/#actions`.

## Part 3 — Update the data when the sheet changes

The site reads `data/pspa.json`, which is a snapshot of the sheet. To refresh it:

1. Open the sheet and choose **File → Download → Microsoft Excel (.xlsx)**.
2. Run this from the repo folder (needs Python 3, no packages to install):

   ```bash
   python3 scripts/xlsx_to_json.py ~/Downloads/pspa_analysis_data_fixed_output.xlsx
   ```

   It prints one line per tab and writes `data/pspa.json`.
3. Commit and push `data/pspa.json`. On the website, use **Add file → Upload
   files** and upload the new `data/pspa.json` into the `data` folder. Pages
   redeploys within a minute or two.

> If you don't have Python, give the `.xlsx` to anyone who does, or run the
> script in Cloud Shell or Colab. It uses only the Python standard library.

## Optional — Read the Google Sheet live

In `assets/config.js`, set `DATA_SOURCE: 'sheet'`, or add `?source=sheet` to
the URL. The page then fetches each tab straight from the sheet with the
`gviz` CSV endpoint.

This only works if **people who aren't signed in can read the sheet**: either
File → Share → Publish to web, or "Anyone with the link". Corporate google.com
sheets normally block this. If the sheet can't be read, the page shows an
error, and you should go back to `'local'`.

## Running it on your own computer

```bash
cd pspa-dashboard
python3 -m http.server 8000
# open http://localhost:8000
```

Opening `index.html` directly with `file://` won't work, because browsers block
`fetch()` of `data/pspa.json` from local files.

## Differences from the Apps Script version

The new sheet uses `pspa_*` tabs. The original script read `engine_*` tabs.
The site accepts **both** sets of names (see `TABS` in `assets/config.js`), and
it handles these column differences:

| Original (`engine_*`) | New sheet (`pspa_*`) | What the site does |
|---|---|---|
| `trend` | `trend_label` | reads either |
| `breach_prob_next_month`, `expected_sales_at_risk_brl` | `pred_overall_risk_prob`, `expected_gmv_at_risk_brl` | reads either |
| `health_tier` / `value_tier` | not present | computes them: Health = 3-mo PHS ≥ 50, Value = 3-mo sales ≥ peer median for that month |
| per-seller `order_defect_rate`, `late_dispatch_rate`, `negative_review_rate`, `avg_review_score`, `dispatch_days_median`, `freight_share` | not present | Seller tab shows pass/breach/borderline status instead of rate bars; review and dispatch time show "—" |
| `marketplace_month` tab (late dispatch / negative review trend lines) | not present | Trends chart shows defect rate and late delivery only |
| `engine_early_warning` | `pspa_early_warning_overall` + `pspa_early_warning_dispatch` | shows both tables |
| action `Coach Urgently` | `Coach Urgently (Sales at Risk)` | treated as the same action |

The month picker lists the months that have seller-level scores
(2018-01 … 2018-08). The trend charts still show every month in
`pspa_exec_monthly` (2017-01 onwards).
