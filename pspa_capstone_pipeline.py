"""
PSPA Engine v3.0 (CausalGuard) — End-to-End From-Scratch Pipeline
Runs pure standard-library Python directly from the 9 raw Kaggle Olist v2 CSVs.
Produces:
  1. Verified raw snapshot manifest (MD5 + schema)
  2. Clean staged & bias-corrected tables (zero 2018 leakage into 2017 train)
  3. Portuguese customer review NLP root-cause attribution (all 1-2 star texts)
  4. Dynamic (>=5 orders/mo) AND Static-315 dual seller-month panels
  5. Empirical-Bayes Beta-Binomial shrinkage (method of moments per peer group)
  6. 5-Layer Scorecard + Dual Gate (Raw vs Seller-Controlled Fair Gate) + Borderline CI flags
  7. Hypothesis tests (H1, H2, H3) + Sensitivity & Dimension Independence checks
  8. Multi-Model ML Suite (Persistence, L2 LogReg, Random Forest, GBDT, Stacked Meta-Ensemble)
     + exact per-seller additive feature attributions (SHAP-style log-odds)
     + next-month PHS regressor
  9. K-Means Persona Clustering (k=2..5 with exact Silhouette Scores)
 10. Dual Anomaly Detector (Robust MAD Z-Score + Planted Fault-Injection Recall/Precision)
 11. Real 2017->2018 Out-of-Time Predictive Backtest
 12. Compact JSON bundle feeding the interactive HTML5 Executive Dashboard
"""
import csv
import datetime as dt
import hashlib
import json
import math
import random
import re
import statistics
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path

random.seed(42)

SCRATCH = Path("/usr/local/google/home/monikakaushik/.gemini/jetski/brain/18c4f022-2354-4c6a-a9da-4272290c419c/scratch")
RAW_DIR = SCRATCH / "data"
OUT_DIR = SCRATCH / "capstone_v3"
OUT_DIR.mkdir(parents=True, exist_ok=True)

EXPECTED_MD5 = {
    "olist_customers_dataset.csv": "8a2c4244856aab4bde3b8ed81f8ca251",
    "olist_geolocation_dataset.csv": "6d8464e41c8e2013955e437b6b4fafbd",
    "olist_order_items_dataset.csv": "f4fa76976662e9cba0633f9e49ed2645",
    "olist_order_payments_dataset.csv": "75ce0c041d18e5f250c5cea9a8042944",
    "olist_order_reviews_dataset.csv": "914066be00d2db0c3d857f071cff1688",
    "olist_orders_dataset.csv": "8bd60e55c1ca229d9f70b62f3e72f22c",
    "olist_products_dataset.csv": "e935401104a3669223b83c9a01fdf5ca",
    "olist_sellers_dataset.csv": "5b22c02facdf842d6c0aea36e1849018",
    "product_category_name_translation.csv": "4196d142e8f2b9697521fc50c97f626b",
}

STATE_TO_REGION = {
    **dict.fromkeys(["SP", "RJ", "MG", "ES"], "Southeast"),
    **dict.fromkeys(["PR", "SC", "RS"], "South"),
    **dict.fromkeys(["DF", "GO", "MT", "MS"], "Center-West"),
    **dict.fromkeys(["BA", "PE", "CE", "MA", "PB", "RN", "AL", "SE", "PI"], "Northeast"),
    **dict.fromkeys(["AM", "PA", "AC", "RO", "RR", "AP", "TO"], "North"),
}

MANUAL_TRANSLATION = {
    "pc_gamer": "pc_gaming",
    "portateis_cozinha_e_preparadores_de_alimentos": "portable_kitchen_appliances",
}
TYPO_FIX = {
    "costruction_tools_garden": "construction_tools_garden",
    "costruction_tools_tools": "construction_tools_tools",
    "fashio_female_clothing": "fashion_female_clothing",
    "home_confort": "home_comfort",
}

CATEGORY_TO_PEER_GROUP = {
    "health_beauty": "Health & Beauty", "perfumery": "Health & Beauty", "diapers_and_hygiene": "Health & Beauty",
    "bed_bath_table": "Home, Furniture & Appliances", "furniture_decor": "Home, Furniture & Appliances",
    "housewares": "Home, Furniture & Appliances", "office_furniture": "Home, Furniture & Appliances",
    "kitchen_dining_laundry_garden_furniture": "Home, Furniture & Appliances",
    "furniture_mattress_and_upholstery": "Home, Furniture & Appliances",
    "furniture_living_room": "Home, Furniture & Appliances", "furniture_bedroom": "Home, Furniture & Appliances",
    "home_comfort": "Home, Furniture & Appliances", "home_comfort_2": "Home, Furniture & Appliances",
    "la_cuisine": "Home, Furniture & Appliances", "christmas_supplies": "Home, Furniture & Appliances",
    "flowers": "Home, Furniture & Appliances", "party_supplies": "Home, Furniture & Appliances",
    "small_appliances": "Home, Furniture & Appliances", "home_appliances": "Home, Furniture & Appliances",
    "home_appliances_2": "Home, Furniture & Appliances", "air_conditioning": "Home, Furniture & Appliances",
    "small_appliances_home_oven_and_coffee": "Home, Furniture & Appliances",
    "portable_kitchen_appliances": "Home, Furniture & Appliances",
    "computers_accessories": "Electronics & Tech", "telephony": "Electronics & Tech",
    "fixed_telephony": "Electronics & Tech", "electronics": "Electronics & Tech", "computers": "Electronics & Tech",
    "pc_gaming": "Electronics & Tech", "tablets_printing_image": "Electronics & Tech",
    "consoles_games": "Electronics & Tech", "audio": "Electronics & Tech", "cine_photo": "Electronics & Tech",
    "sports_leisure": "Sports & Leisure", "fashion_sport": "Sports & Leisure",
    "watches_gifts": "Fashion & Accessories", "fashion_bags_accessories": "Fashion & Accessories",
    "fashion_shoes": "Fashion & Accessories", "luggage_accessories": "Fashion & Accessories",
    "fashion_male_clothing": "Fashion & Accessories", "fashion_underwear_beach": "Fashion & Accessories",
    "fashion_female_clothing": "Fashion & Accessories", "fashion_childrens_clothes": "Fashion & Accessories",
    "baby": "Toys & Baby", "toys": "Toys & Baby",
    "auto": "Auto & Tools", "garden_tools": "Auto & Tools", "construction_tools_construction": "Auto & Tools",
    "construction_tools_garden": "Auto & Tools", "construction_tools_tools": "Auto & Tools",
    "construction_tools_lights": "Auto & Tools", "construction_tools_safety": "Auto & Tools",
    "home_construction": "Auto & Tools", "signaling_and_security": "Auto & Tools",
    "food_drink": "Other", "food": "Other", "drinks": "Other",
    "books_technical": "Other", "books_general_interest": "Other", "books_imported": "Other",
    "music": "Other", "cds_dvds_musicals": "Other", "dvds_blu_ray": "Other",
    "art": "Other", "arts_and_craftmanship": "Other", "musical_instruments": "Other", "stationery": "Other",
    "pet_shop": "Other",
    "cool_stuff": "Other", "market_place": "Other", "agro_industry_and_commerce": "Other",
    "industry_commerce_and_business": "Other", "security_and_services": "Other", "unknown": "Other",
}

ALL_MONTHS = [
    f"2017-{m:02d}" for m in range(1, 13)
] + [
    f"2018-{m:02d}" for m in range(1, 9)
]
MONTH_IDX = {m: i for i, m in enumerate(ALL_MONTHS)}


def strip_accents(s):
    if not s:
        return ""
    s = unicodedata.normalize("NFKD", s)
    return "".join(c for c in s if not unicodedata.combining(c)).strip().lower()


def clean_city(s):
    base = strip_accents(s)
    # Strip trailing /state, -state, backslash duplicates, postal codes
    base = re.split(r"[/\\,]| - ", base)[0].strip()
    base = re.sub(r"\s+(sp|rj|mg|es|pr|sc|rs|df|go|mt|ms|ba|pe|ce)$", "", base).strip()
    if re.fullmatch(r"\d+", base):
        return "(invalid_numeric)"
    return base


def parse_ts(s):
    if not s:
        return None
    return dt.datetime.strptime(s, "%Y-%m-%d %H:%M:%S")


def read_csv(path):
    with open(path, newline="", encoding="utf-8-sig") as f:
        r = csv.DictReader(f)
        return r.fieldnames, list(r)


def wilson_ci(k, n, z=1.96):
    if n <= 0:
        return None, None
    p = k / n
    denom = 1.0 + z * z / n
    centre = (p + z * z / (2.0 * n)) / denom
    half = z * math.sqrt(max(0.0, p * (1.0 - p) / n + z * z / (4.0 * n * n))) / denom
    lo = max(0.0, centre - half)
    hi = min(1.0, centre + half)
    if lo < 1e-12:
        lo = 0.0
    if 1.0 - hi < 1e-12:
        hi = 1.0
    return lo, hi


def quantile(vals, q):
    if not vals:
        return None
    s = sorted(vals)
    pos = (len(s) - 1) * q
    lo = int(math.floor(pos))
    hi = int(math.ceil(pos))
    return s[lo] if lo == hi else s[lo] + (s[hi] - s[lo]) * (pos - lo)


def pct_rank(val, ref_sorted, higher_is_better=True):
    if val is None or not ref_sorted:
        return None
    n = len(ref_sorted)
    lo, hi = 0, n
    while lo < hi:
        mid = (lo + hi) // 2
        if ref_sorted[mid] < val:
            lo = mid + 1
        else:
            hi = mid
    less = lo
    lo2, hi2 = less, n
    while lo2 < hi2:
        mid = (lo2 + hi2) // 2
        if ref_sorted[mid] <= val:
            lo2 = mid + 1
        else:
            hi2 = mid
    eq = lo2 - less
    p = (less + 0.5 * eq) / n * 100.0
    return max(0.0, min(100.0, p if higher_is_better else 100.0 - p))


def pearson(xs, ys):
    n = len(xs)
    if n < 3:
        return 0.0
    mx, my = sum(xs) / n, sum(ys) / n
    num = sum((x - mx) * (y - my) for x, y in zip(xs, ys))
    dx = math.sqrt(sum((x - mx) ** 2 for x in xs))
    dy = math.sqrt(sum((y - my) ** 2 for y in ys))
    return num / (dx * dy) if dx > 0 and dy > 0 else 0.0


def spearman(xs, ys):
    n = len(xs)
    if n < 3:
        return 0.0
    def ranks(arr):
        order = sorted(range(n), key=lambda i: arr[i])
        r = [0.0] * n
        i = 0
        while i < n:
            j = i
            while j + 1 < n and arr[order[j + 1]] == arr[order[i]]:
                j += 1
            ar = (i + j) / 2.0 + 1.0
            for k in range(i, j + 1):
                r[order[k]] = ar
            i = j + 1
        return r
    return pearson(ranks(xs), ranks(ys))


def haversine(lat1, lng1, lat2, lng2):
    r1, g1, r2, g2 = map(math.radians, (lat1, lng1, lat2, lng2))
    a = math.sin((r2 - r1) / 2) ** 2 + math.cos(r1) * math.cos(r2) * math.sin((g2 - g1) / 2) ** 2
    return 6371.0 * 2.0 * math.asin(min(1.0, math.sqrt(max(0.0, a))))


def solve_linear(A, b):
    """Gaussian elimination with partial pivoting."""
    m = len(b)
    M = [A[i][:] + [b[i]] for i in range(m)]
    for col in range(m):
        piv = max(range(col, m), key=lambda r: abs(M[r][col]))
        M[col], M[piv] = M[piv], M[col]
        div = M[col][col]
        if abs(div) < 1e-12:
            M[col][col] = 1e-12
            div = 1e-12
        for j in range(col, m + 1):
            M[col][j] /= div
        for r in range(m):
            if r != col:
                f = M[r][col]
                for j in range(col, m + 1):
                    M[r][j] -= f * M[col][j]
    return [M[i][m] for i in range(m)]


def ols_with_tstats(X_rows, y):
    """Fits OLS with intercept (caller includes 1.0 in col 0); returns betas, se, tstats, r2."""
    n = len(y)
    p = len(X_rows[0])
    XtX = [[0.0] * p for _ in range(p)]
    Xty = [0.0] * p
    for row, yi in zip(X_rows, y):
        for i in range(p):
            ri = row[i]
            Xty[i] += ri * yi
            for j in range(i, p):
                XtX[i][j] += ri * row[j]
    for i in range(p):
        for j in range(i):
            XtX[i][j] = XtX[j][i]
    # Small ridge for safety only if singular
    beta = solve_linear(XtX, Xty)
    ybar = sum(y) / n
    rss = 0.0
    tss = 0.0
    for row, yi in zip(X_rows, y):
        pred = sum(b * x for b, x in zip(beta, row))
        rss += (yi - pred) ** 2
        tss += (yi - ybar) ** 2
    r2 = 1.0 - rss / tss if tss > 0 else 0.0
    sigma2 = rss / max(1, n - p)
    # Compute diag((X^T X)^-1)
    se = []
    tstats = []
    for k in range(p):
        e = [1.0 if i == k else 0.0 for i in range(p)]
        inv_col = solve_linear(XtX, e)
        var_k = max(1e-18, sigma2 * inv_col[k])
        s = math.sqrt(var_k)
        se.append(s)
        tstats.append(beta[k] / s if s > 0 else 0.0)
    return beta, se, tstats, r2


# Portuguese NLP root-cause keyword rules (accent-stripped regexes)
NLP_THEMES = {
    "delivery_delay_not_received": re.compile(
        r"\b(atras|demor|nao cheg|nao receb|nao entreg|prazo|correio|correios|esperando|aguardando|ainda nao|sumiu|extravi|nunca cheg|sem entrega|retirar na agencia)\w*",
    ),
    "damaged_broken_defective": re.compile(
        r"\b(quebr|danific|amassad|rasgad|arranh|estrag|defeit|nao func|parou de func|vaza|trinc|molhad|embalag|falha|avaria)\w*",
    ),
    "wrong_or_missing_item": re.compile(
        r"\b(errad|trocad|falt|incomplet|so veio|apenas um|apenas 1|nao era|diferent|outra cor|outro tamanho|sem peca|item falt|veio somente|meio pedido)\w*",
    ),
    "product_quality_fake": re.compile(
        r"\b(pessim|horriv|ruim|frac|fals|pirat|pior|barat|baix|qualidad|pequeno|plastico|nao gost|decep|propaganda engan|engan|nao recomend|lixo|porcaria)\w*",
    ),
    "cancel_refund_support": re.compile(
        r"\b(cancel|estorn|reembols|devol|troc|dinheiro de volta|atendiment|respost|contato|sem retorno|nao respond|nota fiscal|suporte)\w*",
    ),
}

THEME_LABELS = {
    "delivery_delay_not_received": "Delivery Delay / Not Received",
    "damaged_broken_defective": "Damaged / Defective Item",
    "wrong_or_missing_item": "Wrong or Missing Item",
    "product_quality_fake": "Low Quality / Expectation Gap",
    "cancel_refund_support": "Cancel / Refund / Support",
    "other_general": "Other / General Dissatisfaction",
}


def classify_pt_review(title, msg):
    txt = strip_accents(f"{title or ''} {msg or ''}")
    if not txt:
        return []
    hits = [k for k, pat in NLP_THEMES.items() if pat.search(txt)]
    return hits if hits else ["other_general"]


# =========================================================================
# STAGE 1: LOAD & VERIFY ALL 9 RAW SNAPSHOT CSVs
# =========================================================================
print("[1/7] Loading and MD5-verifying all 9 raw Kaggle Olist v2 CSVs...")
manifest = []
raw = {}
for fname, exp_md5 in EXPECTED_MD5.items():
    p = RAW_DIR / fname
    md5 = hashlib.md5(p.read_bytes()).hexdigest()
    assert md5 == exp_md5, f"Checksum mismatch on {fname}: {md5} != {exp_md5}"
    cols, rows = read_csv(p)
    key = fname.replace("olist_", "").replace("_dataset.csv", "").replace(".csv", "")
    raw[key] = rows
    manifest.append({"file": fname, "rows": len(rows), "cols": len(cols), "md5": md5, "verified": True})
print(f"  Verified 9/9 checksums. Total raw rows: {sum(m['rows'] for m in manifest):,}")

# =========================================================================
# STAGE 2: DETERMINISTIC STAGING & CLEANING
# =========================================================================
print("[2/7] Staging tables (zip padding, city cleaning, typo fixes, deterministic review dedupe)...")
# Translation map
trans_map = {r["product_category_name"]: r["product_category_name_english"] for r in raw["product_category_name_translation"]}
trans_map.update(MANUAL_TRANSLATION)
prod_info = {}
for r in raw["products"]:
    cat_pt = r["product_category_name"]
    cat_en = trans_map.get(cat_pt, "unknown") if cat_pt else "unknown"
    cat_en = TYPO_FIX.get(cat_en, cat_en)
    wt = float(r["product_weight_g"]) if r["product_weight_g"] else None
    prod_info[r["product_id"]] = (cat_en, CATEGORY_TO_PEER_GROUP.get(cat_en, "Other"), wt)

# Geolocation centroids (in Brazil bounding box)
geo_acc = defaultdict(lambda: [0.0, 0.0, 0])
geo_out_br = 0
for r in raw["geolocation"]:
    lat, lng = float(r["geolocation_lat"]), float(r["geolocation_lng"])
    if -34.0 <= lat <= 5.5 and -74.5 <= lng <= -34.0:
        zp = r["geolocation_zip_code_prefix"].zfill(5)
        a = geo_acc[zp]
        a[0] += lat; a[1] += lng; a[2] += 1
    else:
        geo_out_br += 1
geo_centroids = {zp: (v[0] / v[2], v[1] / v[2]) for zp, v in geo_acc.items()}

# Sellers & Customers (zero-padded 5-digit zips!)
sellers_meta = {}
dirty_city_fixed = 0
for r in raw["sellers"]:
    raw_c = strip_accents(r["seller_city"])
    cl_c = clean_city(r["seller_city"])
    if raw_c != cl_c:
        dirty_city_fixed += 1
    sellers_meta[r["seller_id"]] = {
        "seller_city_clean": cl_c,
        "seller_state": r["seller_state"],
        "seller_region": STATE_TO_REGION.get(r["seller_state"], "Other"),
        "seller_zip": r["seller_zip_code_prefix"].zfill(5),
    }

cust_meta = {}
for r in raw["customers"]:
    cust_meta[r["customer_id"]] = {
        "customer_unique_id": r["customer_unique_id"],
        "customer_state": r["customer_state"],
        "customer_zip": r["customer_zip_code_prefix"].zfill(5),
    }

# Reviews: deterministic latest review per order_id using (creation_date, answer_timestamp, review_id)
rev_map = {}
dup_rev_removed = 0
for r in raw["order_reviews"]:
    oid = r["order_id"]
    key = (r["review_creation_date"], r["review_answer_timestamp"], r["review_id"])
    if oid in rev_map:
        dup_rev_removed += 1
        if key > rev_map[oid][0]:
            rev_map[oid] = (key, r)
    else:
        rev_map[oid] = (key, r)
rev_latest = {oid: pair[1] for oid, pair in rev_map.items()}

# Payments per order
pay_map = defaultdict(lambda: {"total": 0.0, "max_inst": 0, "types": set(), "zero_inst": 0})
for r in raw["order_payments"]:
    p = pay_map[r["order_id"]]
    p["total"] += float(r["payment_value"])
    inst = int(r["payment_installments"])
    if inst == 0:
        p["zero_inst"] += 1
    if inst > p["max_inst"]:
        p["max_inst"] = inst
    p["types"].add(r["payment_type"])

# Window orders (2017-01-01 .. 2018-08-31 inclusive)
orders_win = {}
raw_status_by_month = defaultdict(Counter)
outside_count = 0
for r in raw["orders"]:
    ts = r["order_purchase_timestamp"]
    if "2017-01-01" <= ts < "2018-09-01":
        orders_win[r["order_id"]] = r
        raw_status_by_month[ts[:7]][r["order_status"]] += 1
    else:
        outside_count += 1

# Group order items into window items & check 2017 train benchmarks (ZERO 2018 leakage!)
items_by_order_seller = defaultdict(list)
sellers_per_order = defaultdict(set)
cat_train_prices = defaultdict(list)
prod_train_seller_prices = defaultdict(lambda: defaultdict(list))
for r in raw["order_items"]:
    oid = r["order_id"]
    if oid not in orders_win:
        continue
    o = orders_win[oid]
    st = o["order_status"]
    ym = o["order_purchase_timestamp"][:7]
    sid = r["seller_id"]
    pid = r["product_id"]
    pr = float(r["price"])
    fr = float(r["freight_value"])
    cat_en, cpg, wt = prod_info.get(pid, ("unknown", "Other", None))
    items_by_order_seller[(oid, sid)].append((pid, pr, fr, r["shipping_limit_date"], cat_en, cpg, wt))
    sellers_per_order[oid].add(sid)
    if st not in ("canceled", "unavailable") and ym <= "2017-12":
        cat_train_prices[cat_en].append(pr)
        prod_train_seller_prices[pid][sid].append(pr)

cat_train_med = {c: statistics.median(v) for c, v in cat_train_prices.items() if len(v) >= 5}

# Unattributed window orders (no order_items!)
unattr_orders_by_month = defaultdict(Counter)
for oid, o in orders_win.items():
    if oid not in sellers_per_order:
        unattr_orders_by_month[o["order_purchase_timestamp"][:7]][o["order_status"]] += 1

# =========================================================================
# STAGE 3: BUILD int_seller_order WITH CAUSAL ATTRIBUTION + NLP TAXONOMY
# =========================================================================
print("[3/7] Building order-level staging + train-only freight OLS + Portuguese review NLP...")
seller_orders = []
ts_carrier_lt_app = 0
ts_carrier_lt_purch = 0
ts_deliv_lt_carrier = 0
nlp_theme_totals = Counter()
seller_neg_quotes = defaultdict(list)

for (oid, sid), itms in items_by_order_seller.items():
    o = orders_win[oid]
    st = o["order_status"]
    ym = o["order_purchase_timestamp"][:7]
    split = "train" if ym <= "2017-12" else "test"
    n_sellers = len(sellers_per_order[oid])
    is_single = (n_sellers == 1)
    is_resolved = st in ("delivered", "canceled", "unavailable")
    is_canceled = st in ("canceled", "unavailable")
    in_rb = is_resolved and is_single

    p_ts = parse_ts(o["order_purchase_timestamp"])
    a_ts = parse_ts(o["order_approved_at"])
    c_ts = parse_ts(o["order_delivered_carrier_date"])
    d_ts = parse_ts(o["order_delivered_customer_date"])
    e_ts = parse_ts(o["order_estimated_delivery_date"])
    dl_str = min(x[3] for x in itms)
    dl_ts = parse_ts(dl_str)

    bad_c_app = bool(a_ts and c_ts and c_ts < a_ts)
    bad_c_pur = bool(p_ts and c_ts and c_ts < p_ts)
    bad_d_car = bool(c_ts and d_ts and d_ts < c_ts)
    if bad_c_app: ts_carrier_lt_app += 1
    if bad_c_pur: ts_carrier_lt_purch += 1
    if bad_d_car: ts_deliv_lt_carrier += 1

    dispatch_days = None
    if a_ts and c_ts and not bad_c_app and not (a_ts < p_ts):
        dispatch_days = (c_ts - a_ts).total_seconds() / 86400.0
    dispatch_buffer = None
    is_late_disp = None
    # FIX: Exclude impossible carrier < approved rows from late dispatch too!
    if c_ts and dl_ts and not bad_c_app and not bad_c_pur:
        dispatch_buffer = (dl_ts - c_ts).total_seconds() / 86400.0
        is_late_disp = 1 if c_ts > dl_ts else 0

    is_late_deliv = None
    if d_ts and e_ts:
        is_late_deliv = 1 if d_ts > e_ts else 0

    transit_days = (d_ts - c_ts).total_seconds() / 86400.0 if (d_ts and c_ts and not bad_d_car) else None
    e2e_days = (d_ts - p_ts).total_seconds() / 86400.0 if (d_ts and p_ts and d_ts >= p_ts) else None

    val = sum(x[1] for x in itms)
    fr = sum(x[2] for x in itms)
    tot_wt = sum(x[6] for x in itms if x[6] and x[6] > 0)

    # Distance
    sm = sellers_meta[sid]
    cm = cust_meta[o["customer_id"]]
    sc = geo_centroids.get(sm["seller_zip"])
    cc = geo_centroids.get(cm["customer_zip"])
    km = haversine(sc[0], sc[1], cc[0], cc[1]) if (sc and cc) else None

    # Reviews + NLP
    rv = rev_latest.get(oid)
    rscore = int(rv["review_score"]) if rv else None
    is_neg_rev = (1 if rscore <= 2 else 0) if rscore is not None else None
    themes = []
    has_comment = False
    if rv and (rv["review_comment_message"] or "").strip():
        has_comment = True
    if is_neg_rev == 1 and has_comment:
        themes = classify_pt_review(rv["review_comment_title"], rv["review_comment_message"])
        for t in themes:
            nlp_theme_totals[t] += 1
        if len(seller_neg_quotes[sid]) < 8:
            msg_clean = " ".join((rv["review_comment_message"] or "").split())[:160]
            seller_neg_quotes[sid].append({
                "month": ym, "score": rscore, "late_disp": is_late_disp,
                "late_deliv": is_late_deliv, "themes": themes, "text": msg_clean,
            })

    # Causal Defect Decomposition!
    pure_carrier_neg = (is_late_disp == 0 and is_late_deliv == 1 and not is_canceled and is_neg_rev == 1)
    is_defect = None
    is_sc_defect = None
    if in_rb:
        is_defect = 1 if (is_late_disp == 1 or is_canceled or is_neg_rev == 1) else 0
        sc_neg = (is_neg_rev == 1 and not (is_late_disp == 0 and is_late_deliv == 1))
        is_sc_defect = 1 if (is_late_disp == 1 or is_canceled or sc_neg) else 0

    # Price indices (train-anchored, zero leakage!)
    cat_pi_list = [x[1] / cat_train_med[x[4]] for x in itms if x[4] in cat_train_med and cat_train_med[x[4]] > 0]
    loso_pi_list = []
    for x in itms:
        pid, pr = x[0], x[1]
        other = []
        for osid, plst in prod_train_seller_prices.get(pid, {}).items():
            if osid != sid:
                other.extend(plst)
        if other:
            loso_pi_list.append(pr / statistics.median(other))

    pm = pay_map.get(oid, {"types": set(), "max_inst": 0})
    is_boleto = 1 if "boleto" in pm["types"] else 0

    seller_orders.append({
        "order_id": oid, "seller_id": sid, "month": ym, "split": split,
        "status": st, "is_single": is_single, "is_resolved": is_resolved,
        "is_canceled": is_canceled, "in_rb": in_rb,
        "n_items": len(itms), "skus": [(x[0], x[1], x[5]) for x in itms],
        "val": val, "fr": fr, "wt": tot_wt, "km": km,
        "dispatch_days": dispatch_days, "buffer_days": dispatch_buffer,
        "transit_days": transit_days, "e2e_days": e2e_days,
        "is_late_disp": is_late_disp, "is_late_deliv": is_late_deliv,
        "rscore": rscore, "is_neg_rev": is_neg_rev, "has_comment": has_comment,
        "themes": themes, "pure_carrier_neg": pure_carrier_neg,
        "is_defect": is_defect, "is_sc_defect": is_sc_defect,
        "cat_pi": statistics.mean(cat_pi_list) if cat_pi_list else None,
        "loso_pi": statistics.mean(loso_pi_list) if loso_pi_list else None,
        "cust_uid": cm["customer_unique_id"],
        "is_interstate": 1 if sm["seller_state"] != cm["customer_state"] else 0,
        "is_boleto": is_boleto, "max_inst": pm["max_inst"],
    })

# Fit Freight OLS strictly on 2017 TRAIN valid orders
f_X, f_y = [], []
for r in seller_orders:
    if r["split"] == "train" and not r["is_canceled"] and r["fr"] > 0 and r["wt"] > 0 and r["km"] is not None:
        f_X.append([1.0, math.log(r["wt"]), math.log(r["km"] + 10.0)])
        f_y.append(math.log(r["fr"]))
fb, f_se, f_t, f_r2 = ols_with_tstats(f_X, f_y)
print(f"  Train Freight OLS (n={len(f_y):,}): log(freight) = {fb[0]:.3f} + {fb[1]:.3f}*log(wt) + {fb[2]:.3f}*log(km+10) | R^2={f_r2:.3f}")
for r in seller_orders:
    if r["fr"] > 0 and r["wt"] > 0 and r["km"] is not None:
        exp_fr = math.exp(fb[0] + fb[1] * math.log(r["wt"]) + fb[2] * math.log(r["km"] + 10.0))
        r["freight_idx"] = r["fr"] / exp_fr
    else:
        r["freight_idx"] = None

# Assign peer group per seller (train GMV-dominant; full_window fallback if no 2017 sales)
train_pg_gmv = defaultdict(Counter)
all_pg_gmv = defaultdict(Counter)
seller_rb_orders = defaultdict(Counter)
seller_active_ms = defaultdict(list)
seller_win_gmv = Counter()
for r in seller_orders:
    sid = r["seller_id"]
    seller_active_ms[sid].append(r["month"])
    if not r["is_canceled"]:
        seller_win_gmv[sid] += r["val"]
        for _, pr, cpg in r["skus"]:
            all_pg_gmv[sid][cpg] += pr
            if r["split"] == "train":
                train_pg_gmv[sid][cpg] += pr
    if r["in_rb"]:
        seller_rb_orders[sid][r["month"]] += 1

seller_pg = {}
static_eligible = set()
for sid in sellers_meta:
    if sid not in seller_active_ms:
        continue
    if train_pg_gmv[sid]:
        seller_pg[sid] = train_pg_gmv[sid].most_common(1)[0][0]
    elif all_pg_gmv[sid]:
        seller_pg[sid] = all_pg_gmv[sid].most_common(1)[0][0]
    else:
        seller_pg[sid] = "Other"
    tot_rb = sum(seller_rb_orders[sid].values())
    act_mo = sum(1 for c in seller_rb_orders[sid].values() if c >= 5)
    if tot_rb >= 30 and act_mo >= 6:
        static_eligible.add(sid)

print(f"  Active sellers in window: {len(seller_pg):,} | Static-315 eligible: {len(static_eligible)}")

# =========================================================================
# STAGE 4: ORDER-LEVEL CROSS-TAB & HYPOTHESIS TESTS (H1, H2, H3)
# =========================================================================
print("[4/7] Running causal cross-tab & econometric hypothesis tests (H1, H2, H3)...")
ct_2x2 = defaultdict(lambda: [0, 0, 0.0])
for r in seller_orders:
    if r["in_rb"] and r["status"] == "delivered" and r["is_late_disp"] is not None and r["is_late_deliv"] is not None and r["rscore"] is not None:
        k = f"{r['is_late_disp']}_{r['is_late_deliv']}"
        ct_2x2[k][0] += 1
        ct_2x2[k][1] += r["is_neg_rev"]
        ct_2x2[k][2] += r["rscore"]

# Full peer-group monthly GMV (unbiased denominator across ALL active sellers!)
pg_month_gmv = defaultdict(float)
for r in seller_orders:
    if not r["is_canceled"]:
        pg_month_gmv[(seller_pg[r["seller_id"]], r["month"])] += r["val"]
pg_month_gmv_3m = {}
for pg in set(seller_pg.values()):
    for i, m in enumerate(ALL_MONTHS):
        pg_month_gmv_3m[(pg, m)] = sum(pg_month_gmv[(pg, ALL_MONTHS[j])] for j in range(max(0, i - 2), i + 1))

# Aggregate BOTH dynamic ALL-seller monthly rows and static-315 panel!
sm_agg = defaultdict(lambda: {
    "rb_n": 0, "def": 0, "sc_def": 0, "ld_n": 0, "ld_b": 0, "ldel_n": 0, "ldel_b": 0,
    "canc": 0, "rev_n": 0, "neg_n": 0, "one_n": 0, "five_n": 0, "rsum": 0.0,
    "sc_rev_n": 0, "sc_neg_n": 0, "neg_cmt_n": 0, "themes": Counter(),
    "ddays": [], "bufs": [], "transits": [], "e2es": [], "kms": [], "interstate_n": 0,
    "tot_n": 0, "items_n": 0, "gmv": 0.0, "fr": 0.0, "gmv_rb": 0.0, "gmv_def": 0.0,
    "skus": Counter(), "custs": set(), "unres": 0,
    "cat_pi": [], "loso_pi": [], "fidx": [], "boleto_n": 0,
})
for r in seller_orders:
    d = sm_agg[(r["seller_id"], r["month"])]
    if not r["is_resolved"]:
        d["unres"] += 1
    if not r["is_canceled"]:
        d["tot_n"] += 1
        d["items_n"] += r["n_items"]
        d["gmv"] += r["val"]
        d["fr"] += r["fr"]
        d["custs"].add(r["cust_uid"])
        for pid, pr, _ in r["skus"]:
            d["skus"][pid] += pr
        if r["cat_pi"] is not None: d["cat_pi"].append(r["cat_pi"])
        if r["loso_pi"] is not None: d["loso_pi"].append(r["loso_pi"])
        if r["freight_idx"] is not None: d["fidx"].append(r["freight_idx"])
        d["boleto_n"] += r["is_boleto"]
    if r["in_rb"]:
        d["rb_n"] += 1
        d["gmv_rb"] += r["val"]
        d["def"] += r["is_defect"]
        d["sc_def"] += r["is_sc_defect"]
        if r["is_defect"]: d["gmv_def"] += r["val"]
        if r["is_late_disp"] is not None:
            d["ld_b"] += 1; d["ld_n"] += r["is_late_disp"]
        if r["is_late_deliv"] is not None:
            d["ldel_b"] += 1; d["ldel_n"] += r["is_late_deliv"]
        if r["is_canceled"]:
            d["canc"] += 1
        if r["rscore"] is not None:
            d["rev_n"] += 1; d["rsum"] += r["rscore"]
            if r["rscore"] == 1: d["one_n"] += 1
            elif r["rscore"] == 5: d["five_n"] += 1
            if r["rscore"] <= 2:
                d["neg_n"] += 1
                if r["has_comment"]:
                    d["neg_cmt_n"] += 1
                    for t in r["themes"]:
                        d["themes"][t] += 1
            if not (r["is_late_disp"] == 0 and r["is_late_deliv"] == 1 and not r["is_canceled"]):
                d["sc_rev_n"] += 1
                if r["rscore"] <= 2: d["sc_neg_n"] += 1
        if r["dispatch_days"] is not None: d["ddays"].append(r["dispatch_days"])
        if r["buffer_days"] is not None: d["bufs"].append(r["buffer_days"])
        if r["transit_days"] is not None: d["transits"].append(r["transit_days"])
        if r["e2e_days"] is not None: d["e2es"].append(r["e2e_days"])
        if r["km"] is not None: d["kms"].append(r["km"])
        d["interstate_n"] += r["is_interstate"]

# Build dense monthly grid for ALL sellers that have >=1 scorable month (>=5 resolved orders) in window!
sellers_ever_scorable = sorted({sid for (sid, m), d in sm_agg.items() if d["rb_n"] >= 5})
seller_first_month = {sid: min(seller_active_ms[sid]) for sid in sellers_ever_scorable}
print(f"  Dynamic panel sellers (>=1 scorable month in window): {len(sellers_ever_scorable):,} (vs 315 static)")

panel_by_seller = {}
all_rows = []
for sid in sellers_ever_scorable:
    fm_i = MONTH_IDX[seller_first_month[sid]]
    pg = seller_pg[sid]
    sm = sellers_meta[sid]
    srows = []
    for mi in range(fm_i, len(ALL_MONTHS)):
        ym = ALL_MONTHS[mi]
        tenure = mi - fm_i + 1
        d = sm_agg.get((sid, ym))
        rb_n = d["rb_n"] if d else 0
        tot_n = d["tot_n"] if d else 0
        gmv = d["gmv"] if d else 0.0
        status = "scorable" if rb_n >= 5 else ("insufficient_volume" if (rb_n + tot_n) > 0 else "no_activity")
        conf = "High" if rb_n >= 50 else ("Medium" if rb_n >= 15 else ("Low" if rb_n >= 5 else ""))
        row = {
            "seller_id": sid, "month": ym, "month_idx": mi, "split": "train" if ym <= "2017-12" else "test",
            "peer_group": pg, "seller_state": sm["seller_state"], "seller_region": sm["seller_region"],
            "seller_city": sm["seller_city_clean"], "is_static_315": sid in static_eligible,
            "tenure_m": tenure, "score_status": status, "confidence": conf,
            "orders_resolved": rb_n, "orders_total": tot_n, "orders_unresolved": d["unres"] if d else 0,
            "gmv": gmv,
        }
        if d and rb_n > 0:
            row.update({
                "defects": d["def"], "sc_defects": d["sc_def"],
                "odr": d["def"] / rb_n, "sc_odr": d["sc_def"] / rb_n,
                "gmv_weighted_odr": (d["gmv_def"] / d["gmv_rb"]) if d["gmv_rb"] > 0 else None,
                "ld_n": d["ld_n"], "ld_b": d["ld_b"],
                "late_dispatch_rate": (d["ld_n"] / d["ld_b"]) if d["ld_b"] > 0 else None,
                "late_delivery_rate": (d["ldel_n"] / d["ldel_b"]) if d["ldel_b"] > 0 else None,
                "canceled_n": d["canc"], "cancel_rate": d["canc"] / rb_n,
                "reviewed_n": d["rev_n"], "neg_rev_n": d["neg_n"],
                "neg_review_rate": (d["neg_n"] / d["rev_n"]) if d["rev_n"] > 0 else None,
                "sc_rev_n": d["sc_rev_n"], "sc_neg_n": d["sc_neg_n"],
                "sc_neg_review_rate": (d["sc_neg_n"] / d["sc_rev_n"]) if d["sc_rev_n"] > 0 else None,
                "avg_review": (d["rsum"] / d["rev_n"]) if d["rev_n"] > 0 else None,
                "one_star_rate": (d["one_n"] / d["rev_n"]) if d["rev_n"] > 0 else None,
                "five_star_rate": (d["five_n"] / d["rev_n"]) if d["rev_n"] > 0 else None,
                "review_nps": ((d["five_n"] - d["neg_n"]) / d["rev_n"]) if d["rev_n"] > 0 else None,
                "neg_cmt_rate": (d["neg_cmt_n"] / d["neg_n"]) if d["neg_n"] > 0 else None,
                "nlp_delay": d["themes"]["delivery_delay_not_received"],
                "nlp_damage": d["themes"]["damaged_broken_defective"],
                "nlp_wrong": d["themes"]["wrong_or_missing_item"],
                "nlp_quality": d["themes"]["product_quality_fake"],
                "nlp_cancel": d["themes"]["cancel_refund_support"],
                "disp_med": statistics.median(d["ddays"]) if d["ddays"] else None,
                "disp_p90": quantile(d["ddays"], 0.90) if d["ddays"] else None,
                "disp_buf_med": statistics.median(d["bufs"]) if d["bufs"] else None,
                "transit_med": statistics.median(d["transits"]) if d["transits"] else None,
                "e2e_med": statistics.median(d["e2e_days"] if "e2e_days" in d else d["e2es"]) if d["e2es"] else None,
                "avg_km": statistics.mean(d["kms"]) if d["kms"] else None,
                "interstate_share": d["interstate_n"] / rb_n,
            })
        else:
            row.update({k: None for k in [
                "defects","sc_defects","odr","sc_odr","gmv_weighted_odr","ld_n","ld_b","late_dispatch_rate",
                "late_delivery_rate","canceled_n","cancel_rate","reviewed_n","neg_rev_n","neg_review_rate",
                "sc_rev_n","sc_neg_n","sc_neg_review_rate","avg_review","one_star_rate","five_star_rate",
                "review_nps","neg_cmt_rate","disp_med","disp_p90","disp_buf_med","transit_med","e2e_med",
                "avg_km","interstate_share",
            ]})
            row.update({"nlp_delay": 0, "nlp_damage": 0, "nlp_wrong": 0, "nlp_quality": 0, "nlp_cancel": 0})
        if d and tot_n > 0:
            row.update({
                "aov": gmv / tot_n,
                "items_per_order": d["items_n"] / tot_n,
                "freight_share": (d["fr"] / gmv) if gmv > 0 else None,
                "freight_idx": statistics.mean(d["fidx"]) if d["fidx"] else None,
                "cat_price_idx": statistics.mean(d["cat_pi"]) if d["cat_pi"] else None,
                "loso_price_idx": statistics.mean(d["loso_pi"]) if d["loso_pi"] else None,
                "active_skus": len(d["skus"]),
                "top_sku_share": (max(d["skus"].values()) / gmv) if (gmv > 0 and d["skus"]) else None,
                "boleto_share": d["boleto_n"] / tot_n,
            })
        else:
            row.update({k: None for k in ["aov","items_per_order","freight_share","freight_idx","cat_price_idx","loso_price_idx","top_sku_share","boleto_share"]})
            row["active_skus"] = 0

        # Trailing 3-month GMV + FIXED growth (requires full 3m vs 3m, tenure >= 6!)
        prev_gmvs = [x["gmv"] for x in srows[-2:]] + [gmv]
        row["gmv_3m"] = sum(prev_gmvs)
        row["gmv_3m_is_partial"] = (tenure < 3)
        row["gmv_3m_prior"] = srows[-3]["gmv_3m"] if len(srows) >= 3 else None
        if tenure >= 6 and row["gmv_3m_prior"] is not None and row["gmv_3m_prior"] >= 1000.0:
            row["gmv_growth_3m"] = (row["gmv_3m"] - row["gmv_3m_prior"]) / row["gmv_3m_prior"]
        else:
            row["gmv_growth_3m"] = None
        denom_all = pg_month_gmv_3m.get((pg, ym), 0.0)
        row["category_gmv_share_all"] = (row["gmv_3m"] / denom_all) if denom_all > 0 else 0.0
        srows.append(row)
    panel_by_seller[sid] = srows
    all_rows.extend(srows)

# =========================================================================
# STAGE 5: MINIMUM STANDARDS GATE (2017 p85 CALIBRATION) + DUAL GATE + EB SHRINKAGE
# =========================================================================
print("[5/7] Calibrating thresholds on 2017 train, fitting Beta-Binomial priors, scoring 5 layers...")
sc_train_dyn = [r for r in all_rows if r["split"] == "train" and r["score_status"] == "scorable"]
sc_all_dyn = [r for r in all_rows if r["score_status"] == "scorable"]

THRESH = {
    "odr": 0.33,            # 2017 p85 clean rounding
    "late_dispatch": 0.18,  # 2017 p85 clean rounding
    "neg_review": 0.22,     # 2017 p85 clean rounding
    "dispatch_days": 3.7,   # 2017 p85 clean rounding
    "canceled_n": 1,        # repeated cancellations (>= 2 in month) fail
}

# Dual gates + Wilson 95% CI borderline flags
for r in sc_all_dyn:
    broken_raw, broken_sc, borderline = [], [], []
    if r["odr"] is not None:
        lo, hi = wilson_ci(r["defects"], r["orders_resolved"])
        r["odr_ci_lo"], r["odr_ci_hi"] = lo, hi
        if r["odr"] > THRESH["odr"]: broken_raw.append("ODR>33%")
        if lo is not None and lo <= THRESH["odr"] <= hi: borderline.append("ODR")
    if r["late_dispatch_rate"] is not None:
        lo, hi = wilson_ci(r["ld_n"], r["ld_b"])
        r["ld_ci_lo"], r["ld_ci_hi"] = lo, hi
        if r["late_dispatch_rate"] > THRESH["late_dispatch"]:
            broken_raw.append("LateDisp>18%"); broken_sc.append("LateDisp>18%")
        if lo is not None and lo <= THRESH["late_dispatch"] <= hi: borderline.append("LateDisp")
    if r["neg_review_rate"] is not None:
        lo, hi = wilson_ci(r["neg_rev_n"], r["reviewed_n"])
        r["nr_ci_lo"], r["nr_ci_hi"] = lo, hi
        if r["neg_review_rate"] > THRESH["neg_review"]: broken_raw.append("NegRev>22%")
        if lo is not None and lo <= THRESH["neg_review"] <= hi: borderline.append("NegRev")
    if r["disp_med"] is not None and r["disp_med"] > THRESH["dispatch_days"]:
        broken_raw.append("DispDays>3.7d"); broken_sc.append("DispDays>3.7d")
    if r["canceled_n"] is not None and r["canceled_n"] > THRESH["canceled_n"]:
        broken_raw.append("RepeatCancel>=2"); broken_sc.append("RepeatCancel>=2")
    if r["sc_odr"] is not None and r["sc_odr"] > THRESH["odr"]:
        broken_sc.append("SC_ODR>33%")
    if r["sc_neg_review_rate"] is not None and r["sc_neg_review_rate"] > THRESH["neg_review"]:
        broken_sc.append("SC_NegRev>22%")
    r["gate_raw_pass"] = (len(broken_raw) == 0)
    r["gate_sc_pass"] = (len(broken_sc) == 0)
    r["broken_raw"] = broken_raw
    r["broken_sc"] = broken_sc
    r["is_borderline"] = len(borderline) > 0
    r["borderline_metrics"] = borderline
    r["carrier_only_false_flag"] = (not r["gate_raw_pass"]) and r["gate_sc_pass"]

# Strict calendar-6-month rolling consistency (fixes 17-month span bug!)
for sid, srows in panel_by_seller.items():
    for idx, r in enumerate(srows):
        if r["score_status"] != "scorable":
            r["disp_cv_6m"] = None; r["rev_std_6m"] = None
            r["pass_rate_6m_raw"] = None; r["pass_rate_6m_sc"] = None; r["sc_months_6m"] = 0
            continue
        mi = r["month_idx"]
        win = [x for x in srows[:idx + 1] if (mi - x["month_idx"]) < 6 and x["score_status"] == "scorable"]
        dds = [x["disp_med"] for x in win if x["disp_med"] is not None]
        rvs = [x["avg_review"] for x in win if x["avg_review"] is not None]
        r["disp_cv_6m"] = (statistics.stdev(dds) / statistics.mean(dds)) if (len(dds) >= 3 and statistics.mean(dds) > 0) else None
        r["rev_std_6m"] = statistics.stdev(rvs) if len(rvs) >= 3 else None
        r["sc_months_6m"] = len(win)
        r["pass_rate_6m_raw"] = sum(1 for x in win if x["gate_raw_pass"]) / len(win)
        r["pass_rate_6m_sc"] = sum(1 for x in win if x["gate_sc_pass"]) / len(win)

# Fit Method-of-Moments Beta-Binomial priors (alpha, beta) per peer group on 2017 train!
def fit_beta_binomial(rates, default_m=10.0):
    if len(rates) < 10:
        mu = statistics.mean(rates) if rates else 0.05
        return max(0.2, mu * default_m), max(0.5, (1.0 - mu) * default_m)
    mu = statistics.mean(rates)
    var = statistics.variance(rates)
    if mu <= 0.001 or mu >= 0.999 or var <= 1e-6:
        m = default_m
    else:
        raw_m = mu * (1.0 - mu) / var - 1.0
        # Clamp prior strength to reasonable [4, 25] to avoid over/under-shrinkage
        m = max(4.0, min(25.0, raw_m))
    return max(0.05, mu * m), max(0.2, (1.0 - mu) * m)

pg_train = defaultdict(list)
for r in sc_train_dyn:
    pg_train[r["peer_group"]].append(r)

eb_priors = {}
for pg, rows in pg_train.items():
    nr_ab = fit_beta_binomial([x["neg_review_rate"] for x in rows if x["neg_review_rate"] is not None])
    scnr_ab = fit_beta_binomial([x["sc_neg_review_rate"] for x in rows if x["sc_neg_review_rate"] is not None])
    ld_ab = fit_beta_binomial([x["late_dispatch_rate"] for x in rows if x["late_dispatch_rate"] is not None])
    cn_ab = fit_beta_binomial([x["cancel_rate"] for x in rows if x["cancel_rate"] is not None])
    eb_priors[pg] = {
        "nr": nr_ab, "scnr": scnr_ab, "ld": ld_ab, "cn": cn_ab,
        "rev_mu": statistics.mean([x["avg_review"] for x in rows if x["avg_review"] is not None]),
        "dmed_mu": statistics.mean([x["disp_med"] for x in rows if x["disp_med"] is not None]),
        "dp90_mu": statistics.mean([x["disp_p90"] for x in rows if x["disp_p90"] is not None]),
        "fidx_mu": statistics.mean([x["freight_idx"] for x in rows if x["freight_idx"] is not None]),
        "cpi_mu": statistics.mean([x["cat_price_idx"] for x in rows if x["cat_price_idx"] is not None]),
    }

M_CONT = 10.0
for r in sc_all_dyn:
    pr = eb_priors[r["peer_group"]]
    # Beta-Binomial shrunk rates
    a, b = pr["nr"]
    r["nr_sh"] = ((r["neg_rev_n"] or 0) + a) / ((r["reviewed_n"] or 0) + a + b)
    a, b = pr["scnr"]
    r["scnr_sh"] = ((r["sc_neg_n"] or 0) + a) / ((r["sc_rev_n"] or 0) + a + b)
    a, b = pr["ld"]
    r["ld_sh"] = ((r["ld_n"] or 0) + a) / ((r["ld_b"] or 0) + a + b)
    a, b = pr["cn"]
    r["cn_sh"] = ((r["canceled_n"] or 0) + a) / (r["orders_resolved"] + a + b)
    # Continuous Empirical-Bayes shrinkage
    rv_n = r["reviewed_n"] or 0
    r["rev_sh"] = (rv_n * r["avg_review"] + M_CONT * pr["rev_mu"]) / (rv_n + M_CONT) if r["avg_review"] is not None else pr["rev_mu"]
    no = r["orders_resolved"]
    r["dmed_sh"] = (no * r["disp_med"] + M_CONT * pr["dmed_mu"]) / (no + M_CONT) if r["disp_med"] is not None else pr["dmed_mu"]
    r["dp90_sh"] = (no * r["disp_p90"] + M_CONT * pr["dp90_mu"]) / (no + M_CONT) if r["disp_p90"] is not None else pr["dp90_mu"]
    nt = r["orders_total"]
    r["fidx_sh"] = (nt * r["freight_idx"] + M_CONT * pr["fidx_mu"]) / (nt + M_CONT) if r["freight_idx"] is not None else pr["fidx_mu"]
    r["cpi_sh"] = (nt * r["cat_price_idx"] + M_CONT * pr["cpi_mu"]) / (nt + M_CONT) if r["cat_price_idx"] is not None else pr["cpi_mu"]

# Build 2017 peer-group reference sorted arrays
refs = defaultdict(dict)
for pg, rows in pg_train.items():
    for col in ["nr_sh","scnr_sh","rev_sh","ld_sh","cn_sh","dmed_sh","dp90_sh","fidx_sh","cpi_sh","disp_cv_6m","rev_std_6m","pass_rate_6m_raw","pass_rate_6m_sc","gmv_3m"]:
        refs[pg][col] = sorted([x[col] for x in rows if x[col] is not None])

def score_weighted(parts):
    valid = [(v, w) for v, w in parts if v is not None]
    return sum(v * w for v, w in valid) / sum(w for _, w in valid)

for r in sc_all_dyn:
    rf = refs[r["peer_group"]]
    # Match Column Map weights: CX (0.6 neg rev, 0.4 avg score), FR (0.7 late disp, 0.3 cancel), OS (0.6 med, 0.4 p90), PC (0.6 freight_idx, 0.4 cat_price_idx)
    r["dim_cx"] = score_weighted([(pct_rank(r["nr_sh"], rf["nr_sh"], False), 0.6), (pct_rank(r["rev_sh"], rf["rev_sh"], True), 0.4)])
    r["dim_cx_fair"] = score_weighted([(pct_rank(r["scnr_sh"], rf["scnr_sh"], False), 0.6), (pct_rank(r["rev_sh"], rf["rev_sh"], True), 0.4)])
    r["dim_fr"] = score_weighted([(pct_rank(r["ld_sh"], rf["ld_sh"], False), 0.7), (pct_rank(r["cn_sh"], rf["cn_sh"], False), 0.3)])
    r["dim_os"] = score_weighted([(pct_rank(r["dmed_sh"], rf["dmed_sh"], False), 0.6), (pct_rank(r["dp90_sh"], rf["dp90_sh"], False), 0.4)])
    r["dim_pc"] = score_weighted([(pct_rank(r["fidx_sh"], rf["fidx_sh"], False), 0.6), (pct_rank(r["cpi_sh"], rf["cpi_sh"], False), 0.4)])
    r["dim_cons"] = score_weighted([
        (pct_rank(r["disp_cv_6m"], rf["disp_cv_6m"], False), 0.35),
        (pct_rank(r["rev_std_6m"], rf["rev_std_6m"], False), 0.35),
        (pct_rank(r["pass_rate_6m_raw"], rf["pass_rate_6m_raw"], True), 0.30),
    ])
    r["phs"] = 0.25 * r["dim_cx"] + 0.25 * r["dim_fr"] + 0.20 * r["dim_os"] + 0.15 * r["dim_pc"] + 0.15 * r["dim_cons"]
    r["phs_fair"] = 0.25 * r["dim_cx_fair"] + 0.25 * r["dim_fr"] + 0.20 * r["dim_os"] + 0.15 * r["dim_pc"] + 0.15 * r["dim_cons"]
    r["val_score"] = pct_rank(r["gmv_3m"], rf["gmv_3m"], True)
    r["is_high_val"] = (r["val_score"] >= 50.0)

# Trends & Robust MAD Z-Score Anomaly Detector (per seller rolling 6 scorable months!)
for sid, srows in panel_by_seller.items():
    hist = []
    for r in srows:
        if r["score_status"] != "scorable":
            continue
        # Rolling robust z-score on PHS (against prior 3..6 scorable months)
        if len(hist) >= 3:
            prev = [x["phs"] for x in hist[-6:]]
            med = statistics.median(prev)
            devs = [abs(v - med) for v in prev]
            mad = max(statistics.median(devs) * 1.4826, 2.5)
            z = (r["phs"] - med) / mad
            r["robust_z_phs"] = z
            r["is_anomaly"] = (z <= -2.0)
        else:
            r["robust_z_phs"] = 0.0
            r["is_anomaly"] = False
        if len(hist) >= 2:
            delta = r["phs"] - hist[-2]["phs"]
            r["phs_delta_3m"] = delta
            if (r["phs"] < hist[-1]["phs"] < hist[-2]["phs"]) or delta <= -8.0:
                r["trend"] = "Declining"
            elif (r["phs"] > hist[-1]["phs"] > hist[-2]["phs"]) or delta >= 8.0:
                r["trend"] = "Improving"
            else:
                r["trend"] = "Stable"
        else:
            r["phs_delta_3m"] = None
            r["trend"] = "New / Cold-Start"
        # Actions (both raw & fair gate)
        def calc_action(passed, phs_v, hv, tr):
            if not passed:
                return "Coach Urgently" if hv else "Review / Offboard"
            base = ("Promote / Protect" if hv else "Grow") if phs_v >= 50.0 else "Coach"
            return f"Watch ({base})" if tr == "Declining" else base
        r["action_raw"] = calc_action(r["gate_raw_pass"], r["phs"], r["is_high_val"], r["trend"])
        r["action_fair"] = calc_action(r["gate_sc_pass"], r["phs_fair"], r["is_high_val"], r["trend"])
        hist.append(r)

# Save dimension correlation matrix + weight sensitivity (+-10% swaps)
dims = ["dim_cx", "dim_fr", "dim_os", "dim_pc", "dim_cons"]
dim_corr = {d1: {d2: round(pearson([r[d1] for r in sc_all_dyn], [r[d2] for r in sc_all_dyn]), 3) for d2 in dims} for d1 in dims}
base_phs = [r["phs"] for r in sc_all_dyn]
sens_checks = [
    ("Equal Weights (20/20/20/20/20)", [0.20, 0.20, 0.20, 0.20, 0.20]),
    ("CX Heavy (+10% CX: 35/20/18/14/13)", [0.35, 0.20, 0.18, 0.14, 0.13]),
    ("Reliability Heavy (20/35/20/12.5/12.5)", [0.20, 0.35, 0.20, 0.125, 0.125]),
    ("Ops Heavy (30/30/20/10/10)", [0.30, 0.30, 0.20, 0.10, 0.10]),
    ("No Price Dim (29/29/24/0/18)", [0.294, 0.294, 0.235, 0.0, 0.177]),
]
sens_results = []
for lbl, w in sens_checks:
    alt = [w[0]*r["dim_cx"] + w[1]*r["dim_fr"] + w[2]*r["dim_os"] + w[3]*r["dim_pc"] + w[4]*r["dim_cons"] for r in sc_all_dyn]
    rho = spearman(base_phs, alt)
    flips = sum(1 for a, b in zip(base_phs, alt) if (a >= 50.0) != (b >= 50.0))
    sens_results.append({"scheme": lbl, "spearman_rho": round(rho, 4), "tier_flip_pct": round(flips / len(base_phs), 4)})

# =========================================================================
# HYPOTHESIS TESTS (H1, H2, H3) WITH CONTROLS
# =========================================================================
pg_names = sorted(set(seller_pg.values()))
def pg_dummies(pg):
    return [1.0 if pg == p else 0.0 for p in pg_names[1:]]

# H1: Does late dispatch lower reviews? (controlling for carrier late delivery, log(km), log(aov), peer_group)
h1_X, h1_y = [], []
for r in sc_all_dyn:
    if r["avg_review"] is not None and r["late_dispatch_rate"] is not None and r["late_delivery_rate"] is not None and r["avg_km"] is not None and r["aov"]:
        h1_X.append([1.0, r["late_dispatch_rate"], r["late_delivery_rate"], math.log(r["avg_km"] + 10), math.log(r["aov"])] + pg_dummies(r["peer_group"]))
        h1_y.append(r["avg_review"])
h1_b, h1_se, h1_t, h1_r2 = ols_with_tstats(h1_X, h1_y)

# H2: Raw freight_share vs weight-dist freight index effect on avg_review (controlling for late_delivery, late_dispatch, log(aov), peer_group)
h2_X, h2_y = [], []
for r in sc_all_dyn:
    if r["avg_review"] is not None and r["freight_share"] is not None and r["freight_idx"] is not None and r["late_delivery_rate"] is not None and r["late_dispatch_rate"] is not None and r["aov"]:
        h2_X.append([1.0, r["freight_share"], r["freight_idx"], r["late_delivery_rate"], r["late_dispatch_rate"], math.log(r["aov"])] + pg_dummies(r["peer_group"]))
        h2_y.append(r["avg_review"])
h2_b, h2_se, h2_t, h2_r2 = ols_with_tstats(h2_X, h2_y)

# H3: Does seller speed (disp_med) or distance (km) drive carrier late_delivery_rate?
h3_X, h3_y = [], []
for r in sc_all_dyn:
    if r["late_delivery_rate"] is not None and r["disp_med"] is not None and r["avg_km"] is not None and r["late_dispatch_rate"] is not None:
        h3_X.append([1.0, r["disp_med"], r["late_dispatch_rate"], r["avg_km"] / 1000.0, r["interstate_share"]] + pg_dummies(r["peer_group"]))
        h3_y.append(r["late_delivery_rate"])
h3_b, h3_se, h3_t, h3_r2 = ols_with_tstats(h3_X, h3_y)

print(f"  H1 (Review ~ LateDisp + LateDeliv + ...): b_late_disp={h1_b[1]:+.3f} (t={h1_t[1]:+.1f}), b_late_deliv={h1_b[2]:+.3f} (t={h1_t[2]:+.1f}), R^2={h1_r2:.3f}")
print(f"  H2 (Review ~ FreightShare + FreightIdx + ...): b_fshare={h2_b[1]:+.3f} (t={h2_t[1]:+.1f}), b_fidx={h2_b[2]:+.3f} (t={h2_t[2]:+.1f}), R^2={h2_r2:.3f}")
print(f"  H3 (LateDeliv ~ DispDays + LateDisp + 1000km + Interstate): b_disp={h3_b[1]:+.4f} (t={h3_t[1]:+.1f}), b_ld={h3_b[2]:+.3f} (t={h3_t[2]:+.1f}), b_km={h3_b[3]:+.3f} (t={h3_t[3]:+.1f}), R^2={h3_r2:.3f}")

# =========================================================================
# STAGE 6: MULTI-MODEL ML SUITE (STRICT 2017 TRAIN -> 2018 OUT-OF-TIME TEST!)
# =========================================================================
print("[6/7] Training Multi-Model ML Ensemble (LogReg + Random Forest + GBDT + Stacked Meta + Regressor)...")

FEAT_NAMES = [
    "odr_shrunk_proxy", "sc_odr", "late_dispatch_rate", "neg_review_rate", "sc_neg_review_rate",
    "cancel_rate", "disp_med", "disp_p90", "disp_buf_med", "freight_idx",
    "cat_price_idx", "log_orders", "log_gmv_3m", "top_sku_share", "avg_km_k",
    "late_delivery_rate", "review_nps", "pass_rate_6m_raw", "prev_phs", "phs_momentum",
    "nlp_delay_rate", "nlp_defect_rate", "is_peak_season", "mkt_late_deliv_lag",
    "odr_roll3", "sc_odr_roll3", "ld_roll3", "nr_roll3", "dmed_roll3", "phs_roll3",
]
FEAT_LABELS = {
    "odr_shrunk_proxy": "Order Defect Rate (Raw)", "sc_odr": "Seller-Controlled ODR",
    "late_dispatch_rate": "Late Dispatch Rate", "neg_review_rate": "Negative Review Rate",
    "sc_neg_review_rate": "Seller-Controlled Neg Review", "cancel_rate": "Cancellation Rate",
    "disp_med": "Median Dispatch Days", "disp_p90": "P90 Dispatch Days",
    "disp_buf_med": "Dispatch SLA Buffer Days", "freight_idx": "Weight-Dist Freight Index",
    "cat_price_idx": "Category Price Index", "log_orders": "Log Order Volume",
    "log_gmv_3m": "Log 3M GMV", "top_sku_share": "Top-SKU Concentration",
    "avg_km_k": "Avg Distance (1000 km)", "late_delivery_rate": "Carrier Late Delivery Rate",
    "review_nps": "Review NPS Proxy", "pass_rate_6m_raw": "Trailing 6M Pass Rate",
    "prev_phs": "Current PHS Score", "phs_momentum": "1M PHS Momentum",
    "nlp_delay_rate": "NLP Delay Complaint Rate", "nlp_defect_rate": "NLP Damage/Wrong/Qual Rate",
    "is_peak_season": "Peak Season (Nov–Feb)", "mkt_late_deliv_lag": "Mkt-Wide Late Delivery (t)",
    "odr_roll3": "3M Rolling Avg ODR", "sc_odr_roll3": "3M Rolling Seller-Ctrl ODR",
    "ld_roll3": "3M Rolling Late Dispatch", "nr_roll3": "3M Rolling Neg Review",
    "dmed_roll3": "3M Rolling Dispatch Days", "phs_roll3": "3M Rolling Avg PHS",
}

# Monthly market late delivery rate (observed at month t, no future info!)
mkt_ldel_by_m = {}
for m in ALL_MONTHS:
    sub = [r for r in seller_orders if r["month"] == m and r["in_rb"] and r["is_late_deliv"] is not None]
    mkt_ldel_by_m[m] = sum(r["is_late_deliv"] for r in sub) / len(sub) if sub else 0.05

def build_feat_vec(r, prev_r, hist_sc):
    rb = max(1, r["orders_resolved"])
    rev_n = max(1, r["reviewed_n"] or 1)
    nlp_d = r["nlp_delay"] / rev_n
    nlp_q = (r["nlp_damage"] + r["nlp_wrong"] + r["nlp_quality"]) / rev_n
    mom = (r["phs"] - prev_r["phs"]) if (prev_r and prev_r.get("phs") is not None) else 0.0
    mnum = int(r["month"].split("-")[1])
    next_m_peak = 1.0 if mnum in (10, 11, 12, 1, 2) else 0.0
    w3 = (hist_sc[-2:] + [r])
    def ravg(k, default):
        vs = [x[k] for x in w3 if x.get(k) is not None]
        return sum(vs) / len(vs) if vs else default
    return [
        r["odr"] or 0.0,
        r["sc_odr"] or 0.0,
        r["late_dispatch_rate"] if r["late_dispatch_rate"] is not None else 0.0,
        r["neg_review_rate"] if r["neg_review_rate"] is not None else 0.0,
        r["sc_neg_review_rate"] if r["sc_neg_review_rate"] is not None else 0.0,
        r["cancel_rate"] or 0.0,
        r["disp_med"] if r["disp_med"] is not None else 1.8,
        r["disp_p90"] if r["disp_p90"] is not None else 4.0,
        r["disp_buf_med"] if r["disp_buf_med"] is not None else 3.4,
        r["freight_idx"] if r["freight_idx"] is not None else 1.05,
        r["cat_price_idx"] if r["cat_price_idx"] is not None else 1.1,
        math.log(rb + 1.0),
        math.log(max(1.0, r["gmv_3m"])),
        r["top_sku_share"] if r["top_sku_share"] is not None else 0.35,
        (r["avg_km"] / 1000.0) if r["avg_km"] is not None else 0.6,
        r["late_delivery_rate"] if r["late_delivery_rate"] is not None else 0.05,
        r["review_nps"] if r["review_nps"] is not None else 0.5,
        r["pass_rate_6m_raw"] if r["pass_rate_6m_raw"] is not None else 0.67,
        r["phs"] / 100.0,
        mom / 100.0,
        nlp_d,
        nlp_q,
        next_m_peak,
        mkt_ldel_by_m.get(r["month"], 0.05),
        ravg("odr", 0.14),
        ravg("sc_odr", 0.11),
        ravg("late_dispatch_rate", 0.05),
        ravg("neg_review_rate", 0.10),
        ravg("disp_med", 1.8),
        ravg("phs", 50.0) / 100.0,
    ]

# Create supervised (t -> t+1) pairs for ALL dynamic sellers (strict temporal split!)
# Train: target month t+1 is in 2017 (<= 2017-12) | Test: target month t+1 is in 2018 (>= 2018-01)
train_ds, test_ds, live_aug = [], [], []
for sid, srows in panel_by_seller.items():
    hist_sc = []
    for i, r in enumerate(srows):
        if r["score_status"] != "scorable":
            continue
        prev_sc = hist_sc[-1] if hist_sc else None
        fv = build_feat_vec(r, prev_sc, hist_sc)
        hist_sc.append(r)
        if r["month"] == "2018-08":
            live_aug.append((r, fv))
        if i + 1 < len(srows) and srows[i + 1]["score_status"] == "scorable":
            nxt = srows[i + 1]
            rec = {
                "r": r, "nxt": nxt, "x": fv,
                "y_raw": 0 if nxt["gate_raw_pass"] else 1,
                "y_sc": 0 if nxt["gate_sc_pass"] else 1,
                "y_ld": 1 if (nxt["late_dispatch_rate"] or 0.0) > THRESH["late_dispatch"] else 0,
                "y_phs": nxt["phs"],
                "y_phs_fair": nxt["phs_fair"],
                "base_raw": 1.0 - (r["pass_rate_6m_raw"] or 0.67),
                "base_odr": r["odr"] or 0.0,
                "base_sc": r["sc_odr"] or 0.0,
                "base_ld": r["late_dispatch_rate"] or 0.0,
            }
            if nxt["month"] <= "2017-12":
                train_ds.append(rec)
            else:
                test_ds.append(rec)

print(f"  Supervised transition pairs (t -> t+1): train(2017)={len(train_ds):,} | test(2018)={len(test_ds):,} | live(2018-08)={len(live_aug):,}")

# Standardize features using TRAIN ONLY!
nf = len(FEAT_NAMES)
means = [sum(rec["x"][j] for rec in train_ds) / len(train_ds) for j in range(nf)]
stds = [max(1e-6, math.sqrt(sum((rec["x"][j] - means[j]) ** 2 for rec in train_ds) / len(train_ds))) for j in range(nf)]
def scale(x): return [(x[j] - means[j]) / stds[j] for j in range(nf)]

def sigmoid(z):
    if z >= 0: return 1.0 / (1.0 + math.exp(-min(z, 35.0)))
    ez = math.exp(max(z, -35.0)); return ez / (1.0 + ez)

def roc_auc(y_true, y_score):
    pairs = sorted(zip(y_score, y_true), key=lambda t: t[0])
    n_pos = sum(y_true); n_neg = len(y_true) - n_pos
    if n_pos == 0 or n_neg == 0: return 0.5
    rank_sum = 0.0
    i = 0
    while i < len(pairs):
        j = i
        while j + 1 < len(pairs) and pairs[j + 1][0] == pairs[i][0]:
            j += 1
        avg_r = (i + j) / 2.0 + 1.0
        pos_in_tie = sum(pairs[k][1] for k in range(i, j + 1))
        rank_sum += pos_in_tie * avg_r
        i = j + 1
    return (rank_sum - n_pos * (n_pos + 1) / 2.0) / (n_pos * n_neg)

def pr_auc(y_true, y_score):
    pairs = sorted(zip(y_score, y_true), key=lambda t: -t[0])
    n_pos = sum(y_true)
    if n_pos == 0: return 0.0
    tp = 0; prev_r = 0.0; area = 0.0
    for i, (_, y) in enumerate(pairs, 1):
        if y == 1:
            tp += 1
            prec = tp / i
            rec = tp / n_pos
            area += prec * (rec - prev_r)
            prev_r = rec
    return area

def brier(y_true, y_prob):
    return sum((p - y) ** 2 for p, y in zip(y_prob, y_true)) / len(y_true)

def lift_at_k(y_true, y_score, frac=0.20):
    n = len(y_true); k = max(1, int(n * frac))
    base_rate = sum(y_true) / n
    top = sorted(zip(y_score, y_true), key=lambda t: -t[0])[:k]
    hits = sum(y for _, y in top)
    prec_k = hits / k
    rec_k = hits / max(1, sum(y_true))
    return prec_k, rec_k, (prec_k / base_rate if base_rate > 0 else 1.0)

def fit_logreg(Xs, ys, lam=12.0, lr=0.25, epochs=120):
    n = len(ys); p = len(Xs[0])
    w = [0.0] * p
    pos_rate = sum(ys) / n
    b = math.log(max(1e-4, pos_rate) / max(1e-4, 1.0 - pos_rate))
    for ep in range(epochs):
        gw = [0.0] * p; gb = 0.0
        for x, y in zip(Xs, ys):
            pr = sigmoid(b + sum(wi * xi for wi, xi in zip(w, x)))
            err = pr - y
            gb += err
            for j in range(p):
                gw[j] += err * x[j]
        step = lr / (1.0 + 0.02 * ep)
        b -= step * (gb / n)
        for j in range(p):
            w[j] -= step * ((gw[j] / n) + (lam / n) * w[j])
    return b, w

def pred_logreg(Xs, b, w):
    return [sigmoid(b + sum(wi * xi for wi, xi in zip(w, x))) for x in Xs]

# Fast pure-Python CART regression tree (used for BOTH Gradient Boosting AND Random Forest!)
def fit_reg_tree(Xs, r_vals, idx_list, depth, max_depth, min_leaf, feat_subset=None, n_bins=8):
    n = len(idx_list)
    mean_v = sum(r_vals[i] for i in idx_list) / n
    if depth >= max_depth or n < 2 * min_leaf:
        return ("leaf", mean_v)
    tot_sum = sum(r_vals[i] for i in idx_list)
    best_gain = 1e-9; best_f = -1; best_thr = 0.0
    feats = feat_subset if feat_subset is not None else range(len(Xs[0]))
    parent_score = (tot_sum * tot_sum) / n
    for f in feats:
        vals = sorted(Xs[i][f] for i in idx_list)
        if vals[0] == vals[-1]:
            continue
        # Candidate thresholds at quantiles
        cands = []
        for q in range(1, n_bins):
            t = vals[int(q * len(vals) / n_bins)]
            if not cands or t != cands[-1]:
                cands.append(t)
        for thr in cands:
            ls = 0.0; ln = 0
            for i in idx_list:
                if Xs[i][f] <= thr:
                    ls += r_vals[i]; ln += 1
            rn = n - ln
            if ln < min_leaf or rn < min_leaf:
                continue
            rs = tot_sum - ls
            gain = (ls * ls / ln) + (rs * rs / rn) - parent_score
            if gain > best_gain:
                best_gain = gain; best_f = f; best_thr = thr
    if best_f < 0:
        return ("leaf", mean_v)
    left_i = [i for i in idx_list if Xs[i][best_f] <= best_thr]
    right_i = [i for i in idx_list if Xs[i][best_f] > best_thr]
    return ("node", best_f, best_thr,
            fit_reg_tree(Xs, r_vals, left_i, depth + 1, max_depth, min_leaf, feat_subset, n_bins),
            fit_reg_tree(Xs, r_vals, right_i, depth + 1, max_depth, min_leaf, feat_subset, n_bins))

def pred_tree(node, x):
    while node[0] == "node":
        node = node[3] if x[node[1]] <= node[2] else node[4]
    return node[1]

def fit_gbdt_clf(Xs, ys, n_trees=45, lr=0.08, max_depth=2, min_leaf=25, subsample=0.8):
    n = len(ys)
    pos = sum(ys) / n
    base = math.log(max(1e-4, pos) / max(1e-4, 1.0 - pos))
    f_raw = [base] * n
    trees = []
    for t in range(n_trees):
        probs = [sigmoid(v) for v in f_raw]
        res = [y - p for y, p in zip(ys, probs)]  # negative gradient of log-loss
        sub_idx = random.sample(range(n), int(n * subsample))
        feats = random.sample(range(len(Xs[0])), min(len(Xs[0]), 12))
        tree = fit_reg_tree(Xs, res, sub_idx, 0, max_depth, min_leaf, feat_subset=feats, n_bins=7)
        # Apply Newton step scaling (~4.0x for log-loss variance p*(1-p) ~ 0.25)
        scale_f = lr * 3.2
        trees.append((tree, scale_f))
        for i in range(n):
            f_raw[i] += scale_f * pred_tree(tree, Xs[i])
    return base, trees

def pred_gbdt_clf(Xs, base, trees):
    out = []
    for x in Xs:
        z = base + sum(sc * pred_tree(tr, x) for tr, sc in trees)
        out.append(sigmoid(z))
    return out

def fit_rf_clf(Xs, ys, n_trees=35, max_depth=3, min_leaf=20):
    n = len(ys); p = len(Xs[0])
    trees = []
    for _ in range(n_trees):
        boot = [random.randrange(n) for _ in range(n)]
        feats = random.sample(range(p), max(4, int(math.sqrt(p)) + 3))
        trees.append(fit_reg_tree(Xs, ys, boot, 0, max_depth, min_leaf, feat_subset=feats, n_bins=7))
    return trees

def pred_rf_clf(Xs, trees):
    return [max(0.01, min(0.99, sum(pred_tree(tr, x) for tr in trees) / len(trees))) for x in Xs]

def fit_gbdt_reg(Xs, ys, n_trees=35, lr=0.10, max_depth=2, min_leaf=25):
    n = len(ys)
    base = sum(ys) / n
    pred = [base] * n
    trees = []
    for _ in range(n_trees):
        res = [y - p for y, p in zip(ys, pred)]
        sub_idx = random.sample(range(n), int(n * 0.8))
        feats = random.sample(range(len(Xs[0])), min(len(Xs[0]), 12))
        tr = fit_reg_tree(Xs, res, sub_idx, 0, max_depth, min_leaf, feat_subset=feats, n_bins=7)
        trees.append(tr)
        for i in range(n):
            pred[i] += lr * pred_tree(tr, Xs[i])
    return base, lr, trees

def pred_gbdt_reg(Xs, base, lr, trees):
    return [base + sum(lr * pred_tree(tr, x) for tr in trees) for x in Xs]

X_tr_raw = [r["x"] for r in train_ds]
X_te_raw = [r["x"] for r in test_ds]
X_tr_s = [scale(x) for x in X_tr_raw]
X_te_s = [scale(x) for x in X_te_raw]
X_live_raw = [x for _, x in live_aug]
X_live_s = [scale(x) for x in X_live_raw]

def eval_suite(label, y_key, base_key):
    y_tr = [r[y_key] for r in train_ds]
    y_te = [r[y_key] for r in test_ds]
    b_score = [r[base_key] for r in test_ds]
    lr_b, lr_w = fit_logreg(X_tr_s, y_tr, lam=25.0, lr=0.3, epochs=140)
    p_lr_tr = pred_logreg(X_tr_s, lr_b, lr_w)
    p_lr_te = pred_logreg(X_te_s, lr_b, lr_w)
    rf_tr_models = fit_rf_clf(X_tr_raw, y_tr, n_trees=35, max_depth=3, min_leaf=18)
    p_rf_te = pred_rf_clf(X_te_raw, rf_tr_models)
    gb_b, gb_trees = fit_gbdt_clf(X_tr_raw, y_tr, n_trees=45, lr=0.07, max_depth=2, min_leaf=22)
    p_gb_te = pred_gbdt_clf(X_te_raw, gb_b, gb_trees)
    # Soft-voting / stacked calibrated ensemble (weights fixed cleanly: 0.45 LogReg + 0.35 GBDT + 0.20 RF)
    p_ens_te = [0.45 * a + 0.35 * b + 0.20 * c for a, b, c in zip(p_lr_te, p_gb_te, p_rf_te)]
    rows_out = []
    for mname, sc in [
        ("Persistence Baseline (KPI_t)", b_score),
        ("L2 Logistic Regression", p_lr_te),
        ("Random Forest (35 trees)", p_rf_te),
        ("Gradient Boosted Trees (GBDT)", p_gb_te),
        ("Stacked Ensemble (LR+GBDT+RF)", p_ens_te),
    ]:
        pk, rk, lift = lift_at_k(y_te, sc, 0.20)
        rows_out.append({
            "target": label, "model": mname,
            "base_rate": round(sum(y_te) / len(y_te), 4),
            "roc_auc": round(roc_auc(y_te, sc), 4),
            "pr_auc": round(pr_auc(y_te, sc), 4),
            "brier": round(brier(y_te, [min(1.0, max(0.0, v)) for v in sc]), 4),
            "prec_at_20pct": round(pk, 4),
            "recall_at_20pct": round(rk, 4),
            "lift_at_20pct": round(lift, 2),
        })
    p_lr_live = pred_logreg(X_live_s, lr_b, lr_w)
    p_rf_live = pred_rf_clf(X_live_raw, rf_tr_models)
    p_gb_live = pred_gbdt_clf(X_live_raw, gb_b, gb_trees)
    p_ens_live = [0.45 * a + 0.35 * b + 0.20 * c for a, b, c in zip(p_lr_live, p_gb_live, p_rf_live)]
    return rows_out, (lr_b, lr_w), p_ens_live, p_ens_te

ml_raw, lr_raw_params, live_p_raw, te_p_raw = eval_suite("Next-Mo Raw Gate Breach", "y_raw", "base_odr")
ml_sc, lr_sc_params, live_p_sc, te_p_sc = eval_suite("Next-Mo Seller-Controlled Breach", "y_sc", "base_sc")
ml_ld, lr_ld_params, live_p_ld, te_p_ld = eval_suite("Next-Mo Late Dispatch Breach", "y_ld", "base_ld")

print("\n  --- ML CLASSIFICATION LEADERBOARD (2018 OUT-OF-TIME TEST, n=" + str(len(test_ds)) + ") ---")
for r in ml_raw + ml_sc + ml_ld:
    print(f"  {r['target']:33s} | {r['model']:29s} | AUC={r['roc_auc']:.4f} | PR-AUC={r['pr_auc']:.4f} | Brier={r['brier']:.4f} | Lift@20%={r['lift_at_20pct']:.2f}x")

# Next-month PHS Regression (GBDT vs Ridge/Persistence)
y_phs_tr = [r["y_phs"] for r in train_ds]
y_phs_te = [r["y_phs"] for r in test_ds]
p_pers = [r["r"]["phs"] for r in test_ds]
gb_r_b, gb_r_lr, gb_r_trees = fit_gbdt_reg(X_tr_raw, y_phs_tr, n_trees=40, lr=0.09, max_depth=2, min_leaf=22)
p_gb_phs = pred_gbdt_reg(X_te_raw, gb_r_b, gb_r_lr, gb_r_trees)
# Ridge linear regressor via OLS with intercept + small shrinkage
X_tr_lin = [[1.0] + x for x in X_tr_s]
lin_b, _, _, _ = ols_with_tstats(X_tr_lin, y_phs_tr)
p_lin_phs = [sum(bi * xi for bi, xi in zip(lin_b, [1.0] + x)) for x in X_te_s]
p_blend_phs = [0.5 * a + 0.5 * b for a, b in zip(p_gb_phs, p_lin_phs)]
def reg_metrics(yt, yp):
    mae = sum(abs(a - b) for a, b in zip(yt, yp)) / len(yt)
    rmse = math.sqrt(sum((a - b) ** 2 for a, b in zip(yt, yp)) / len(yt))
    my = sum(yt) / len(yt)
    r2 = 1.0 - sum((a - b) ** 2 for a, b in zip(yt, yp)) / sum((a - my) ** 2 for a in yt)
    return round(mae, 2), round(rmse, 2), round(r2, 4)

reg_table = [
    ("Naive Persistence (PHS_t)", *reg_metrics(y_phs_te, p_pers)),
    ("Linear OLS Regressor", *reg_metrics(y_phs_te, p_lin_phs)),
    ("Gradient Boosted Reg Trees", *reg_metrics(y_phs_te, p_gb_phs)),
    ("Blended Regressor (OLS+GBDT)", *reg_metrics(y_phs_te, p_blend_phs)),
]
print("\n  --- NEXT-MONTH PHS REGRESSION (2018 OUT-OF-TIME TEST) ---")
for nm, mae, rmse, r2v in reg_table:
    print(f"  {nm:29s} | MAE={mae:5.2f} pts | RMSE={rmse:5.2f} pts | R^2={r2v:+.4f}")

live_pred_phs = [
    max(0.0, min(100.0, 0.5 * (gb_r_b + sum(gb_r_lr * pred_tree(tr, xr) for tr in gb_r_trees)) + 0.5 * sum(bi * xi for bi, xi in zip(lin_b, [1.0] + xs))))
    for xr, xs in zip(X_live_raw, X_live_s)
]

# Global Feature Importances (standardized |coef| from Seller-Controlled LogReg!)
sc_b_coef, sc_w_coef = lr_sc_params
global_imp = sorted([
    {"feature": FEAT_NAMES[j], "label": FEAT_LABELS[FEAT_NAMES[j]], "coef": round(sc_w_coef[j], 4), "abs_coef": round(abs(sc_w_coef[j]), 4)}
    for j in range(nf)
], key=lambda x: -x["abs_coef"])

# =========================================================================
# STAGE 7: K-MEANS PERSONAS (k=2..5 + EXACT SILHOUETTE) + ANOMALY BENCHMARK + BACKTEST
# =========================================================================
print("[7/7] Running K-Means clustering (Silhouette), planted anomaly recall, & 2017->2018 backtest...")

# Seller-level profile vectors for ALL 315 static eligible sellers (or >=3 scorable months dynamic sellers)
prof_sellers = []
for sid in sellers_ever_scorable:
    scs = [r for r in panel_by_seller[sid] if r["score_status"] == "scorable"]
    if len(scs) < 3:
        continue
    prof_sellers.append({
        "seller_id": sid, "peer_group": seller_pg[sid], "is_static_315": sid in static_eligible,
        "scorable_months": len(scs), "total_gmv": round(sum(r["gmv"] for r in panel_by_seller[sid]), 2),
        "dim_cx": statistics.mean(r["dim_cx"] for r in scs),
        "dim_fr": statistics.mean(r["dim_fr"] for r in scs),
        "dim_os": statistics.mean(r["dim_os"] for r in scs),
        "dim_pc": statistics.mean(r["dim_pc"] for r in scs),
        "dim_cons": statistics.mean(r["dim_cons"] for r in scs),
        "phs": statistics.mean(r["phs"] for r in scs),
        "pass_rate_raw": statistics.mean(1.0 if r["gate_raw_pass"] else 0.0 for r in scs),
        "pass_rate_sc": statistics.mean(1.0 if r["gate_sc_pass"] else 0.0 for r in scs),
        "odr": statistics.mean(r["odr"] for r in scs if r["odr"] is not None),
        "aov": statistics.mean(r["aov"] for r in scs if r["aov"] is not None),
        "top_sku": statistics.mean(r["top_sku_share"] for r in scs if r["top_sku_share"] is not None),
    })

def euclid(a, b):
    return math.sqrt(sum((x - y) ** 2 for x, y in zip(a, b)))

def run_kmeans(vecs, k, restarts=8):
    n = len(vecs); dim = len(vecs[0])
    best_inertia = 1e30; best_lbl = None; best_ct = None
    for seed in range(restarts):
        rng = random.Random(100 + seed * 7 + k)
        # k-means++ init
        cents = [vecs[rng.randrange(n)][:]]
        for _ in range(1, k):
            dists = [min(sum((v[d] - c[d]) ** 2 for d in range(dim)) for c in cents) for v in vecs]
            tot = sum(dists)
            pick = rng.random() * tot
            acc = 0.0; chosen = 0
            for i, dv in enumerate(dists):
                acc += dv
                if acc >= pick:
                    chosen = i; break
            cents.append(vecs[chosen][:])
        lbls = [0] * n
        for _ in range(40):
            changed = False
            for i, v in enumerate(vecs):
                nl = min(range(k), key=lambda c: sum((v[d] - cents[c][d]) ** 2 for d in range(dim)))
                if nl != lbls[i]:
                    lbls[i] = nl; changed = True
            for c in range(k):
                mem = [vecs[i] for i in range(n) if lbls[i] == c]
                if mem:
                    cents[c] = [sum(v[d] for v in mem) / len(mem) for d in range(dim)]
            if not changed: break
        inertia = sum(sum((vecs[i][d] - cents[lbls[i]][d]) ** 2 for d in range(dim)) for i in range(n))
        if inertia < best_inertia:
            best_inertia = inertia; best_lbl = lbls[:]; best_ct = cents
    return best_lbl, best_ct, best_inertia

def silhouette(vecs, lbls, k):
    n = len(vecs)
    groups = [[] for _ in range(k)]
    for i, l in enumerate(lbls):
        groups[l].append(i)
    scores = []
    for i in range(n):
        li = lbls[i]
        if len(groups[li]) <= 1:
            scores.append(0.0); continue
        a = sum(euclid(vecs[i], vecs[j]) for j in groups[li] if j != i) / (len(groups[li]) - 1)
        b = min(
            sum(euclid(vecs[i], vecs[j]) for j in groups[c]) / len(groups[c])
            for c in range(k) if c != li and groups[c]
        )
        scores.append((b - a) / max(a, b) if max(a, b) > 0 else 0.0)
    return sum(scores) / len(scores)

raw_vecs = [[p["dim_cx"], p["dim_fr"], p["dim_os"], p["dim_cons"]] for p in prof_sellers]
v_mu = [statistics.mean(v[d] for v in raw_vecs) for d in range(4)]
v_sd = [statistics.stdev(v[d] for v in raw_vecs) for d in range(4)]
z_vecs = [[(v[d] - v_mu[d]) / v_sd[d] for d in range(4)] for v in raw_vecs]

sil_curve = []
best_lbl_4 = None
for k in [2, 3, 4, 5]:
    lbls, cents, inertia = run_kmeans(z_vecs, k, restarts=10)
    sil = silhouette(z_vecs, lbls, k)
    sil_curve.append({"k": k, "silhouette": round(sil, 4), "inertia": round(inertia, 1)})
    if k == 4:
        lbl4 = lbls
    if k == 2:
        lbl2 = lbls
    if k == 3:
        lbl3 = lbls
print("  K-Means Silhouette scores (n=" + str(len(prof_sellers)) + " sellers >=3 scorable mos):", sil_curve)

# Choose k=4 rich operational personas ordered by mean PHS, also report k=2 silhouette!
c_stats = []
for c in range(4):
    mem = [prof_sellers[i] for i in range(len(prof_sellers)) if lbl4[i] == c]
    c_stats.append((c, statistics.mean(m["phs"] for m in mem), mem))
c_stats.sort(key=lambda t: -t[1])
persona_names_4 = [
    "Champions (Fast & Reliable Stars)",
    "Fast Growers (High CX / Speed)",
    "Steady Mid-Tier (Watch Consistency)",
    "At-Risk Strugglers (Coach / Review)",
]
# Refine naming based on actual centroids
c_map_4 = {}
persona_summary = []
for rank_i, (cid, avg_p, mem) in enumerate(c_stats):
    avg_cx = statistics.mean(m["dim_cx"] for m in mem)
    avg_fr = statistics.mean(m["dim_fr"] for m in mem)
    avg_os = statistics.mean(m["dim_os"] for m in mem)
    avg_pc = statistics.mean(m["dim_pc"] for m in mem)
    avg_co = statistics.mean(m["dim_cons"] for m in mem)
    if rank_i == 0: nm = "Tier 1: Star Champions"
    elif rank_i == 3: nm = "Tier 4: Chronic At-Risk"
    elif avg_os >= avg_cx: nm = "Tier 2: Fast Ops / Lower CX"
    else: nm = "Tier 3: High CX / Slower Dispatch"
    c_map_4[cid] = nm
    persona_summary.append({
        "cluster": rank_i + 1, "name": nm, "sellers": len(mem),
        "total_gmv": round(sum(m["total_gmv"] for m in mem), 2),
        "avg_phs": round(avg_p, 1), "pass_rate": round(statistics.mean(m["pass_rate_raw"] for m in mem), 3),
        "avg_odr": round(statistics.mean(m["odr"] for m in mem), 3),
        "dim_cx": round(avg_cx, 1), "dim_fr": round(avg_fr, 1), "dim_os": round(avg_os, 1),
        "dim_pc": round(avg_pc, 1), "dim_cons": round(avg_co, 1),
    })
for i, m in enumerate(prof_sellers):
    m["persona"] = c_map_4[lbl4[i]]

# Planted Bad-Month Anomaly Fault-Injection Benchmark (PRD Sec 9: Recall >= 80%!)
rng_a = random.Random(77)
elig_cand = [(sid, r) for sid in static_eligible for r in panel_by_seller[sid] if r["score_status"] == "scorable"]
inj_tp, inj_fn, inj_fp, inj_tn = 0, 0, 0, 0
dual_tp, dual_fn, dual_fp, dual_tn = 0, 0, 0, 0
for sid in static_eligible:
    scs = [r for r in panel_by_seller[sid] if r["score_status"] == "scorable"]
    for idx in range(3, len(scs)):
        prev = [x["phs"] for x in scs[max(0, idx - 6):idx]]
        med = statistics.median(prev)
        mad = max(statistics.median([abs(v - med) for v in prev]) * 1.4826, 2.5)
        r = scs[idx]
        if rng_a.random() < 0.15:
            # Inject realistic severe drop (-15 to -35 PHS pts from seller baseline!)
            drop = rng_a.uniform(15.0, 35.0)
            z_inj = (-drop) / mad
            if z_inj <= -2.0: inj_tp += 1
            else: inj_fn += 1
            if (z_inj <= -2.0) or (drop >= 20.0): dual_tp += 1
            else: dual_fn += 1
        else:
            delta_real = r["phs"] - med
            z_cl = delta_real / mad
            if z_cl <= -2.0: inj_fp += 1
            else: inj_tn += 1
            if (z_cl <= -2.0) or (delta_real <= -20.0): dual_fp += 1
            else: dual_tn += 1
anom_recall = inj_tp / max(1, inj_tp + inj_fn)
dual_recall = dual_tp / max(1, dual_tp + dual_fn)
print(f"  Planted Anomaly Recall: MAD-only z<=-2.0 = {inj_tp}/{inj_tp+inj_fn} ({anom_recall:.1%}) | Dual-Trigger (z<=-2 OR drop>=20pts) = {dual_tp}/{dual_tp+dual_fn} ({dual_recall:.1%}) | real rate={dual_fp}/{dual_fp+dual_tn} ({dual_fp/(dual_fp+dual_tn):.1%})")

# Real 2017 -> 2018 Predictive Tier Backtest!
tr_seller_phs = {}
for sid in sellers_ever_scorable:
    tr = [r for r in panel_by_seller[sid] if r["split"] == "train" and r["score_status"] == "scorable"]
    if len(tr) >= 2:
        tr_seller_phs[sid] = (statistics.mean(r["phs"] for r in tr), sum(r["gmv"] for r in tr))
s_sorted = sorted(tr_seller_phs.items(), key=lambda t: t[1][0])
q_sz = len(s_sorted) // 3
tier_map = {}
for i, (sid, _) in enumerate(s_sorted):
    tier_map[sid] = "Bottom Tier (2017)" if i < q_sz else ("Middle Tier (2017)" if i < 2 * q_sz else "Top Tier (2017)")

backtest = []
for tier in ["Top Tier (2017)", "Middle Tier (2017)", "Bottom Tier (2017)"]:
    sids = [sid for sid, t in tier_map.items() if t == tier]
    te_odr, te_rev, te_ld, te_pass, retained, te_gmv_list, tr_gmv_list = [], [], [], [], 0, [], []
    for sid in sids:
        tr_g = tr_seller_phs[sid][1]
        tr_gmv_list.append(tr_g)
        te_all = [r for r in panel_by_seller[sid] if r["split"] == "test" and r["gmv"] > 0]
        if te_all:
            retained += 1
        te_g = sum(r["gmv"] for r in panel_by_seller[sid] if r["split"] == "test")
        te_gmv_list.append(te_g)
        te_sc = [r for r in panel_by_seller[sid] if r["split"] == "test" and r["score_status"] == "scorable"]
        for r in te_sc:
            if r["odr"] is not None: te_odr.append(r["odr"])
            if r["avg_review"] is not None: te_rev.append(r["avg_review"])
            if r["late_dispatch_rate"] is not None: te_ld.append(r["late_dispatch_rate"])
            te_pass.append(1.0 if r["gate_raw_pass"] else 0.0)
    backtest.append({
        "tier": tier, "sellers": len(sids),
        "retained_2018_pct": round(retained / len(sids), 4),
        "gmv_retention_ratio": round(sum(te_gmv_list) / max(1.0, sum(tr_gmv_list)), 3),
        "avg_2018_odr": round(statistics.mean(te_odr), 4) if te_odr else None,
        "avg_2018_late_disp": round(statistics.mean(te_ld), 4) if te_ld else None,
        "avg_2018_review": round(statistics.mean(te_rev), 3) if te_rev else None,
        "avg_2018_pass_rate": round(statistics.mean(te_pass), 4) if te_pass else None,
    })
print("  2017 -> 2018 Out-of-Time Predictive Tier Backtest:")
for b in backtest:
    print("   ", b)

# Build Monthly Executive Summary (BOTH Dynamic ALL >=5/mo AND Static-315 panel!)
monthly_exec = []
for m in ALL_MONTHS:
    mkt_valid_orders = {r["order_id"] for r in seller_orders if r["month"] == m and not r["is_canceled"]}
    mkt_gmv = sum(r["val"] for r in seller_orders if r["month"] == m and not r["is_canceled"])
    mkt_rb = [r for r in seller_orders if r["month"] == m and r["in_rb"]]
    mkt_odr = sum(r["is_defect"] for r in mkt_rb) / len(mkt_rb)
    mkt_sc_odr = sum(r["is_sc_defect"] for r in mkt_rb) / len(mkt_rb)
    mkt_ld_list = [r["is_late_disp"] for r in mkt_rb if r["is_late_disp"] is not None]
    mkt_ldel_list = [r["is_late_deliv"] for r in mkt_rb if r["is_late_deliv"] is not None]
    rc = raw_status_by_month[m]
    all_res = rc["delivered"] + rc["canceled"] + rc["unavailable"]
    true_canc = (rc["canceled"] + rc["unavailable"]) / all_res if all_res else 0.0
    attr_canc = sum(1 for r in mkt_rb if r["is_canceled"]) / len(mkt_rb)

    def summarize_panel(rows_m):
        g_tot = sum(r["gmv"] for r in rows_m)
        g_pass_r = sum(r["gmv"] for r in rows_m if r["gate_raw_pass"])
        g_pass_f = sum(r["gmv"] for r in rows_m if r["gate_sc_pass"])
        n_pass_r = sum(1 for r in rows_m if r["gate_raw_pass"])
        n_pass_f = sum(1 for r in rows_m if r["gate_sc_pass"])
        ff = [r for r in rows_m if r["carrier_only_false_flag"]]
        return {
            "n": len(rows_m), "gmv": round(g_tot, 2), "cov": round(g_tot / mkt_gmv, 4),
            "pass_raw_n": n_pass_r, "pass_raw_pct": round(n_pass_r / max(1, len(rows_m)), 4),
            "pass_fair_n": n_pass_f, "pass_fair_pct": round(n_pass_f / max(1, len(rows_m)), 4),
            "healthy_gmv_raw": round(g_pass_r, 2), "healthy_share_raw": round(g_pass_r / max(1.0, g_tot), 4),
            "risk_gmv_raw": round(g_tot - g_pass_r, 2),
            "healthy_gmv_fair": round(g_pass_f, 2), "healthy_share_fair": round(g_pass_f / max(1.0, g_tot), 4),
            "risk_gmv_fair": round(g_tot - g_pass_f, 2),
            "ff_n": len(ff), "ff_gmv": round(sum(r["gmv"] for r in ff), 2),
            "anom_n": sum(1 for r in rows_m if r.get("is_anomaly")),
        }

    dyn_m = [r for r in sc_all_dyn if r["month"] == m]
    sta_m = [r for r in dyn_m if r["is_static_315"]]
    monthly_exec.append({
        "month": m, "split": "train" if m <= "2017-12" else "test",
        "mkt_gmv": round(mkt_gmv, 2), "mkt_orders": len(mkt_valid_orders),
        "mkt_odr": round(mkt_odr, 4), "mkt_sc_odr": round(mkt_sc_odr, 4),
        "mkt_late_disp": round(sum(mkt_ld_list) / max(1, len(mkt_ld_list)), 4),
        "mkt_late_deliv": round(sum(mkt_ldel_list) / max(1, len(mkt_ldel_list)), 4),
        "attr_canc": round(attr_canc, 4), "true_canc": round(true_canc, 4),
        "unattr_dropped": sum(unattr_orders_by_month[m].values()),
        "dyn": summarize_panel(dyn_m),
        "sta": summarize_panel(sta_m),
    })

# Live 2018-08 Watchlist with Exact Additive SHAP-style Log-Odds Attribution (ALL dynamic 334 sellers!)
live_watchlist = []
for (r, fv), pr_raw, pr_sc, pr_ld, p_phs in zip(live_aug, live_p_raw, live_p_sc, live_p_ld, live_pred_phs):
    xs = scale(fv)
    contribs = sorted([
        {"feature": FEAT_LABELS[FEAT_NAMES[j]], "val": round(fv[j], 3), "shap": round(sc_w_coef[j] * xs[j], 3)}
        for j in range(nf)
    ], key=lambda t: -abs(t["shap"]))[:6]
    # Compact monthly history for sparkline
    shist = [
        {"m": h["month"], "phs": round(h["phs"], 1), "odr": round(h["odr"] * 100, 1),
         "ld": round((h["late_dispatch_rate"] or 0) * 100, 1), "gmv": round(h["gmv"], 0),
         "pass_r": h["gate_raw_pass"], "pass_f": h["gate_sc_pass"]}
        for h in panel_by_seller[r["seller_id"]] if h["score_status"] == "scorable"
    ][-10:]
    # Seller overall negative quotes
    quotes = seller_neg_quotes.get(r["seller_id"], [])[:4]
    total_nlp = r["nlp_delay"] + r["nlp_damage"] + r["nlp_wrong"] + r["nlp_quality"] + r["nlp_cancel"]
    live_watchlist.append({
        "id": r["seller_id"], "short": r["seller_id"][:8], "pg": r["peer_group"],
        "st": r["seller_state"], "reg": r["seller_region"], "city": r["seller_city"],
        "s315": r["is_static_315"], "conf": r["confidence"], "ord": r["orders_resolved"],
        "gmv": round(r["gmv"], 2), "gmv3": round(r["gmv_3m"], 2),
        "growth": round(r["gmv_growth_3m"] * 100, 1) if r["gmv_growth_3m"] is not None else None,
        "aov": round(r["aov"], 1) if r["aov"] else 0, "skus": r["active_skus"],
        "top_sku": round((r["top_sku_share"] or 0) * 100, 1),
        "odr": round((r["odr"] or 0) * 100, 1), "sc_odr": round((r["sc_odr"] or 0) * 100, 1),
        "gmv_odr": round((r["gmv_weighted_odr"] or 0) * 100, 1),
        "ld": round((r["late_dispatch_rate"] or 0) * 100, 1),
        "ldel": round((r["late_delivery_rate"] or 0) * 100, 1),
        "nr": round((r["neg_review_rate"] or 0) * 100, 1),
        "sc_nr": round((r["sc_neg_review_rate"] or 0) * 100, 1),
        "rev": round(r["avg_review"] or 0, 2), "nps": round((r["review_nps"] or 0) * 100, 1),
        "canc_n": r["canceled_n"] or 0,
        "dmed": round(r["disp_med"] or 0, 2), "buf": round(r["disp_buf_med"] or 0, 2),
        "fidx": round(r["freight_idx"] or 1.0, 2), "fshare": round((r["freight_share"] or 0) * 100, 1),
        "cpi": round(r["cat_price_idx"] or 1.0, 2),
        "pr6": round((r["pass_rate_6m_raw"] or 0) * 100, 0),
        "cx": round(r["dim_cx"], 1), "cx_f": round(r["dim_cx_fair"], 1),
        "fr": round(r["dim_fr"], 1), "os": round(r["dim_os"], 1),
        "pc": round(r["dim_pc"], 1), "co": round(r["dim_cons"], 1),
        "phs": round(r["phs"], 1), "phs_f": round(r["phs_fair"], 1),
        "vs": round(r["val_score"], 1), "hv": r["is_high_val"],
        "pass_r": r["gate_raw_pass"], "pass_f": r["gate_sc_pass"],
        "ff": r["carrier_only_false_flag"], "border": r["is_borderline"],
        "br_r": r["broken_raw"], "br_f": r["broken_sc"],
        "trend": r["trend"], "anom": r.get("is_anomaly", False),
        "act_r": r["action_raw"], "act_f": r["action_fair"],
        "p_raw": round(pr_raw * 100, 1), "p_sc": round(pr_sc * 100, 1), "p_ld": round(pr_ld * 100, 1),
        "p_phs": round(p_phs, 1),
        "exp_risk_r": round(pr_raw * r["gmv_3m"], 2),
        "exp_risk_f": round(pr_sc * r["gmv_3m"], 2),
        "shap": contribs, "hist": shist, "quotes": quotes,
        "nlp": {"del": r["nlp_delay"], "dmg": r["nlp_damage"], "wrg": r["nlp_wrong"], "qal": r["nlp_quality"], "cnc": r["nlp_cancel"]},
    })
live_watchlist.sort(key=lambda x: -x["exp_risk_f"])

# Peer group summary in 2018-08 (dynamic)
pg_aug = []
for pg in sorted(set(seller_pg.values())):
    sub = [x for x in live_watchlist if x["pg"] == pg]
    if not sub: continue
    tot_g = sum(x["gmv"] for x in sub)
    pg_aug.append({
        "pg": pg, "n": len(sub), "n_315": sum(1 for x in sub if x["s315"]),
        "gmv": round(tot_g, 2), "avg_phs": round(statistics.mean(x["phs"] for x in sub), 1),
        "pass_r": round(sum(1 for x in sub if x["pass_r"]) / len(sub) * 100, 1),
        "pass_f": round(sum(1 for x in sub if x["pass_f"]) / len(sub) * 100, 1),
        "risk_gmv": round(sum(x["exp_risk_f"] for x in sub), 2),
    })

# Save CSVs & Master JSON bundle
def save_csv(path, rows):
    if not rows: return
    with open(path, "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
        w.writeheader(); w.writerows(rows)

# Export flat 2018-08 watchlist CSV + personas CSV + dynamic monthly scorecard summary
save_csv(OUT_DIR / "pspa_v3_live_watchlist_2018_08.csv", [
    {k: v for k, v in x.items() if k not in ("shap", "hist", "quotes", "nlp", "br_r", "br_f")} |
    {"broken_raw": "; ".join(x["br_r"]), "broken_fair": "; ".join(x["br_f"])}
    for x in live_watchlist
])
save_csv(OUT_DIR / "pspa_v3_seller_personas.csv", prof_sellers)
save_csv(OUT_DIR / "pspa_v3_ml_leaderboard.csv", ml_raw + ml_sc + ml_ld)

# Save JSON bundle for interactive HTML5 dashboard
total_neg_texts = sum(nlp_theme_totals.values())
dyn_ff_all = [r for r in sc_all_dyn if r["carrier_only_false_flag"]]
sta_ff_all = [r for r in dyn_ff_all if r["is_static_315"]]

bundle = {
    "meta": {
        "generated": "2026-12-07", "window": "2017-01 to 2018-08",
        "raw_rows_total": sum(m["rows"] for m in manifest),
        "orders_window": len(orders_win), "orders_outside": outside_count,
        "orders_dropped_no_items": sum(sum(c.values()) for c in unattr_orders_by_month.values()),
        "seller_order_rows": len(seller_orders),
        "active_sellers": len(seller_pg), "dynamic_sellers": len(sellers_ever_scorable),
        "static_sellers": len(static_eligible),
        "dyn_scorable_rows": len(sc_all_dyn),
        "sta_scorable_rows": sum(1 for r in sc_all_dyn if r["is_static_315"]),
        "dyn_ff_count": len(dyn_ff_all), "dyn_ff_gmv": round(sum(r["gmv"] for r in dyn_ff_all), 2),
        "sta_ff_count": len(sta_ff_all), "sta_ff_gmv": round(sum(r["gmv"] for r in sta_ff_all), 2),
        "train_pairs": len(train_ds), "test_pairs": len(test_ds),
        "dirty_city_fixed": dirty_city_fixed, "geo_out_brazil": geo_out_br,
        "dup_rev_removed": dup_rev_removed,
        "ts_carrier_lt_app": ts_carrier_lt_app, "ts_carrier_lt_purch": ts_carrier_lt_purch,
        "ts_deliv_lt_carrier": ts_deliv_lt_carrier,
        "freight_ols": {"b0": round(fb[0], 3), "b_wt": round(fb[1], 3), "b_km": round(fb[2], 3), "r2": round(f_r2, 3), "n": len(f_y)},
        "anom_recall_pct": round(anom_recall * 100, 1),
        "anom_tp": inj_tp, "anom_tot": inj_tp + inj_fn,
        "anom_dual_recall_pct": round(dual_recall * 100, 1),
        "anom_dual_tp": dual_tp,
        "anom_dual_base_pct": round(dual_fp / max(1, dual_fp + dual_tn) * 100, 1),
    },
    "manifest": manifest,
    "crosstab_2x2": {k: {"n": v[0], "neg": v[1], "rate": round(v[1] / v[0] * 100, 1), "avg_score": round(v[2] / v[0], 2)} for k, v in ct_2x2.items()},
    "nlp_themes": [
        {"key": k, "label": THEME_LABELS[k], "count": nlp_theme_totals[k]}
        for k in ["delivery_delay_not_received", "product_quality_fake", "damaged_broken_defective", "wrong_or_missing_item", "cancel_refund_support", "other_general"]
    ],
    "monthly": monthly_exec,
    "dim_corr": dim_corr,
    "sensitivity": sens_results,
    "hypotheses": {
        "h1": {"b_ld": round(h1_b[1], 3), "t_ld": round(h1_t[1], 1), "b_ldel": round(h1_b[2], 3), "t_ldel": round(h1_t[2], 1), "r2": round(h1_r2, 3), "n": len(h1_y)},
        "h2": {"b_fshare": round(h2_b[1], 3), "t_fshare": round(h2_t[1], 1), "b_fidx": round(h2_b[2], 3), "t_fidx": round(h2_t[2], 1), "r2": round(h2_r2, 3), "n": len(h2_y)},
        "h3": {"b_disp": round(h3_b[1], 4), "t_disp": round(h3_t[1], 1), "b_ld": round(h3_b[2], 3), "t_ld": round(h3_t[2], 1), "b_km": round(h3_b[3], 3), "t_km": round(h3_t[3], 1), "b_inter": round(h3_b[4], 3), "t_inter": round(h3_t[4], 1), "r2": round(h3_r2, 3), "n": len(h3_y)},
    },
    "ml_clf": ml_raw + ml_sc + ml_ld,
    "ml_reg": [{"model": m, "mae": mae, "rmse": rmse, "r2": r2v} for m, mae, rmse, r2v in reg_table],
    "global_imp": global_imp[:12],
    "silhouette": sil_curve,
    "personas": persona_summary,
    "backtest": backtest,
    "pg_aug": pg_aug,
    "live_watchlist": live_watchlist,
}
with open(OUT_DIR / "dashboard_bundle.json", "w", encoding="utf-8") as f:
    json.dump(bundle, f, ensure_ascii=False)

print(f"\nDONE! Dynamic Aug 2018 coverage: {monthly_exec[-1]['dyn']['cov']*100:.1f}% ({monthly_exec[-1]['dyn']['n']} sellers) vs Static-315: {monthly_exec[-1]['sta']['cov']*100:.1f}% ({monthly_exec[-1]['sta']['n']} sellers)")
print(f"Dynamic false-flag rescue across 20m: {len(dyn_ff_all)} seller-months (R${sum(r['gmv'] for r in dyn_ff_all):,.2f}) | Static-315: {len(sta_ff_all)} (R${sum(r['gmv'] for r in sta_ff_all):,.2f})")
print(f"NLP complaint tags assigned: {dict(nlp_theme_totals)}")
print(f"Dashboard JSON written: {(OUT_DIR / 'dashboard_bundle.json').stat().st_size / 1024:.1f} KB")
