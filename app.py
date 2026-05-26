"""
app.py — Flask backend for the Expense Tracker.

All user input is:
  1. Type-checked / coerced before use
  2. Validated against strict allow-lists / ranges
  3. Stripped with bleach before storage
  4. Never interpolated into raw SQL (Supabase client handles parameterisation)

Routes:
  GET    /api/expenses          — list (with filters)
  POST   /api/expenses          — create
  GET    /api/expenses/<id>     — single record
  PUT    /api/expenses/<id>     — update
  DELETE /api/expenses/<id>     — delete
  GET    /api/summary           — period summary (daily / weekly / monthly / yearly)
"""

import os
import re
import uuid
from calendar import monthrange
from collections import defaultdict
from datetime import date, datetime, timedelta

import bleach
from dotenv import load_dotenv
from flask import Flask, jsonify, request, abort, render_template
from flask_cors import CORS

from supabase_client import supabase

load_dotenv()

# ── App setup ─────────────────────────────────────────────────────────────────
app = Flask(__name__)
app.secret_key = os.environ.get("FLASK_SECRET_KEY", "dev-insecure-key")

# Allow the same origin only; tighten origins in production.
CORS(app, resources={r"/api/*": {"origins": "*"}})

# ── Constants ─────────────────────────────────────────────────────────────────
VALID_CATEGORIES = {"Food", "Transport", "Shopping", "Bills", "Entertainment", "Other"}
MAX_TITLE_LEN = 200
MAX_NOTE_LEN  = 1000
MAX_AMOUNT    = 9_999_999.99
TABLE         = "expenses"
SUMMARY_PERIODS = {"daily", "weekly", "monthly", "yearly"}
PERIOD_TITLES = {
    "daily":   "Last 30 days",
    "weekly":  "Last 12 weeks",
    "monthly": "Last 12 months",
    "yearly":  "Last 6 years",
}

# ── Sanitisation helpers ───────────────────────────────────────────────────────

def _clean(value: str, max_len: int) -> str:
    """Strip HTML/JS, collapse whitespace, truncate."""
    cleaned = bleach.clean(str(value), tags=[], strip=True).strip()
    cleaned = re.sub(r"\s+", " ", cleaned)
    return cleaned[:max_len]


def _is_valid_uuid(value: str) -> bool:
    try:
        uuid.UUID(str(value))
        return True
    except ValueError:
        return False


def _is_valid_date(value: str) -> bool:
    try:
        datetime.strptime(value, "%Y-%m-%d")
        return True
    except (ValueError, TypeError):
        return False


# ── Validation ────────────────────────────────────────────────────────────────

def _validate_expense_payload(data: dict, *, require_all: bool = True) -> dict:
    """
    Parse and validate incoming expense fields.
    Returns a clean dict ready for Supabase.
    Raises ValueError with a human-readable message on bad input.
    """
    out = {}

    # Title
    if "title" in data:
        title = _clean(data["title"], MAX_TITLE_LEN)
        if not title:
            raise ValueError("Title cannot be empty.")
        out["title"] = title
    elif require_all:
        raise ValueError("Field 'title' is required.")

    # Amount
    if "amount" in data:
        try:
            amount = float(data["amount"])
        except (TypeError, ValueError):
            raise ValueError("Amount must be a number.")
        if amount <= 0:
            raise ValueError("Amount must be greater than zero.")
        if amount > MAX_AMOUNT:
            raise ValueError(f"Amount cannot exceed {MAX_AMOUNT:,.2f}.")
        out["amount"] = round(amount, 2)
    elif require_all:
        raise ValueError("Field 'amount' is required.")

    # Category
    if "category" in data:
        cat = _clean(data["category"], 50)
        if cat not in VALID_CATEGORIES:
            raise ValueError(f"Category must be one of: {', '.join(sorted(VALID_CATEGORIES))}.")
        out["category"] = cat
    elif require_all:
        raise ValueError("Field 'category' is required.")

    # Date
    if "date" in data:
        d = str(data["date"]).strip()
        if not _is_valid_date(d):
            raise ValueError("Date must be in YYYY-MM-DD format.")
        # Reject suspiciously old or far-future dates
        parsed = datetime.strptime(d, "%Y-%m-%d").date()
        if parsed.year < 2000 or parsed.year > 2100:
            raise ValueError("Date year must be between 2000 and 2100.")
        out["date"] = d
    elif require_all:
        out["date"] = date.today().isoformat()

    # Note (optional)
    if "note" in data:
        raw_note = data["note"]
        if raw_note is None or str(raw_note).strip() == "":
            out["note"] = None
        else:
            out["note"] = _clean(raw_note, MAX_NOTE_LEN) or None

    return out


# ── Error handlers ────────────────────────────────────────────────────────────

@app.errorhandler(400)
def bad_request(e):
    return jsonify({"error": str(e.description)}), 400

@app.errorhandler(404)
def not_found(e):
    return jsonify({"error": "Resource not found."}), 404

@app.errorhandler(405)
def method_not_allowed(e):
    return jsonify({"error": "Method not allowed."}), 405

@app.errorhandler(500)
def internal_error(e):
    return jsonify({"error": "An internal server error occurred."}), 500


# ── Frontend ──────────────────────────────────────────────────────────────────

@app.route("/")
def index():
    return render_template("index.html")


# ── API: List / Filter expenses ───────────────────────────────────────────────

@app.route("/api/expenses", methods=["GET"])
def list_expenses():
    query = supabase.table(TABLE).select("*")

    # Filter: category
    category = request.args.get("category", "").strip()
    if category:
        if category not in VALID_CATEGORIES:
            abort(400, f"Invalid category. Choose from: {', '.join(sorted(VALID_CATEGORIES))}")
        query = query.eq("category", category)

    # Filter: date range
    date_from = request.args.get("date_from", "").strip()
    date_to   = request.args.get("date_to",   "").strip()
    if date_from:
        if not _is_valid_date(date_from):
            abort(400, "date_from must be YYYY-MM-DD.")
        query = query.gte("date", date_from)
    if date_to:
        if not _is_valid_date(date_to):
            abort(400, "date_to must be YYYY-MM-DD.")
        query = query.lte("date", date_to)
    if date_from and date_to and date_from > date_to:
        abort(400, "date_from cannot be after date_to.")

    # Filter: title partial match
    title_q = request.args.get("title", "").strip()
    if title_q:
        safe_title = _clean(title_q, 200)
        if safe_title:
            query = query.ilike("title", f"%{safe_title}%")

    # Pagination
    try:
        limit  = min(int(request.args.get("limit", 200)), 500)
        offset = max(int(request.args.get("offset", 0)), 0)
    except ValueError:
        abort(400, "limit and offset must be integers.")

    query = query.order("date", desc=True).order("created_at", desc=True)
    query = query.range(offset, offset + limit - 1)

    try:
        resp = query.execute()
    except Exception as exc:
        app.logger.error("Supabase list error: %s", exc)
        abort(500)

    return jsonify({"data": resp.data, "count": len(resp.data)}), 200


# ── API: Create expense ───────────────────────────────────────────────────────

@app.route("/api/expenses", methods=["POST"])
def create_expense():
    body = request.get_json(silent=True)
    if not body or not isinstance(body, dict):
        abort(400, "Request body must be JSON.")

    try:
        payload = _validate_expense_payload(body, require_all=True)
    except ValueError as exc:
        abort(400, str(exc))

    try:
        resp = supabase.table(TABLE).insert(payload).execute()
    except Exception as exc:
        app.logger.error("Supabase insert error: %s", exc)
        abort(500)

    if not resp.data:
        abort(500)

    return jsonify({"data": resp.data[0]}), 201


# ── API: Get single expense ───────────────────────────────────────────────────

@app.route("/api/expenses/<expense_id>", methods=["GET"])
def get_expense(expense_id):
    if not _is_valid_uuid(expense_id):
        abort(400, "Invalid expense ID.")
    try:
        resp = supabase.table(TABLE).select("*").eq("id", expense_id).execute()
    except Exception as exc:
        app.logger.error("Supabase get error: %s", exc)
        abort(500)

    if not resp.data:
        abort(404)

    return jsonify({"data": resp.data[0]}), 200


# ── API: Update expense ───────────────────────────────────────────────────────

@app.route("/api/expenses/<expense_id>", methods=["PUT"])
def update_expense(expense_id):
    if not _is_valid_uuid(expense_id):
        abort(400, "Invalid expense ID.")

    body = request.get_json(silent=True)
    if not body or not isinstance(body, dict):
        abort(400, "Request body must be JSON.")

    try:
        payload = _validate_expense_payload(body, require_all=False)
    except ValueError as exc:
        abort(400, str(exc))

    if not payload:
        abort(400, "No valid fields provided for update.")

    # Confirm record exists first
    try:
        existing = supabase.table(TABLE).select("id").eq("id", expense_id).execute()
    except Exception as exc:
        app.logger.error("Supabase check error: %s", exc)
        abort(500)
    if not existing.data:
        abort(404)

    try:
        resp = supabase.table(TABLE).update(payload).eq("id", expense_id).execute()
    except Exception as exc:
        app.logger.error("Supabase update error: %s", exc)
        abort(500)

    return jsonify({"data": resp.data[0]}), 200


# ── API: Delete expense ───────────────────────────────────────────────────────

@app.route("/api/expenses/<expense_id>", methods=["DELETE"])
def delete_expense(expense_id):
    if not _is_valid_uuid(expense_id):
        abort(400, "Invalid expense ID.")

    try:
        existing = supabase.table(TABLE).select("id").eq("id", expense_id).execute()
    except Exception as exc:
        app.logger.error("Supabase check error: %s", exc)
        abort(500)
    if not existing.data:
        abort(404)

    try:
        supabase.table(TABLE).delete().eq("id", expense_id).execute()
    except Exception as exc:
        app.logger.error("Supabase delete error: %s", exc)
        abort(500)

    return jsonify({"message": "Expense deleted successfully."}), 200


# ── API: Period summary (chart + totals + category split) ─────────────────────

def _week_start(d: date) -> date:
    return d - timedelta(days=d.weekday())


def _shift_month(year: int, month: int, delta: int) -> tuple[int, int]:
    month += delta
    while month < 1:
        month += 12
        year -= 1
    while month > 12:
        month -= 12
        year += 1
    return year, month


def _summary_buckets(period: str, today: date) -> list[tuple[str, str, date, date]]:
    """(bucket_key, chart_label, range_start, range_end) for each point."""
    buckets: list[tuple[str, str, date, date]] = []

    if period == "daily":
        start = today - timedelta(days=29)
        for i in range(30):
            d = start + timedelta(days=i)
            buckets.append((d.isoformat(), d.strftime("%d %b"), d, d))
        return buckets

    if period == "weekly":
        end_monday = _week_start(today)
        for i in range(11, -1, -1):
            ws = end_monday - timedelta(weeks=i)
            we = ws + timedelta(days=6)
            buckets.append((ws.isoformat(), ws.strftime("%d %b"), ws, we))
        return buckets

    if period == "monthly":
        y, m = today.year, today.month
        months: list[tuple[int, int]] = []
        for _ in range(12):
            months.append((y, m))
            y, m = _shift_month(y, m, -1)
        months.reverse()
        for y, m in months:
            _, last = monthrange(y, m)
            ms = date(y, m, 1)
            me = date(y, m, last)
            buckets.append((f"{y:04d}-{m:02d}", ms.strftime("%b %y"), ms, me))
        return buckets

    for y in range(today.year - 5, today.year + 1):
        ys = date(y, 1, 1)
        ye = date(y, 12, 31)
        buckets.append((str(y), str(y), ys, ye))
    return buckets


def _expense_bucket_key(expense_date: date, period: str) -> str:
    if period == "daily":
        return expense_date.isoformat()
    if period == "weekly":
        return _week_start(expense_date).isoformat()
    if period == "monthly":
        return f"{expense_date.year:04d}-{expense_date.month:02d}"
    return str(expense_date.year)


@app.route("/api/summary", methods=["GET"])
def period_summary():
    period = request.args.get("period", "monthly").strip().lower()
    if period not in SUMMARY_PERIODS:
        abort(400, f"period must be one of: {', '.join(sorted(SUMMARY_PERIODS))}")

    today = date.today()
    buckets = _summary_buckets(period, today)
    date_from = buckets[0][2].isoformat()
    date_to = buckets[-1][3].isoformat()

    try:
        resp = (
            supabase.table(TABLE)
            .select("date, category, amount")
            .gte("date", date_from)
            .lte("date", date_to)
            .execute()
        )
    except Exception as exc:
        app.logger.error("Supabase summary error: %s", exc)
        abort(500)

    bucket_totals: dict[str, float] = defaultdict(float)
    breakdown: dict[str, float] = defaultdict(float)
    count = 0

    for row in resp.data or []:
        raw = row.get("date")
        if not raw:
            continue
        expense_date = date.fromisoformat(str(raw)[:10])
        amount = float(row["amount"])
        bucket_totals[_expense_bucket_key(expense_date, period)] += amount
        cat = row["category"]
        breakdown[cat] = breakdown.get(cat, 0.0) + amount
        count += 1

    points = [
        {"key": key, "label": label, "total": round(bucket_totals.get(key, 0.0), 2)}
        for key, label, _, _ in buckets
    ]
    total = round(sum(p["total"] for p in points), 2)
    breakdown_out = {k: round(v, 2) for k, v in breakdown.items()}

    return jsonify({
        "period":      period,
        "title":       PERIOD_TITLES[period],
        "date_from":   date_from,
        "date_to":     date_to,
        "total":       total,
        "count":       count,
        "points":      points,
        "breakdown":   breakdown_out,
    }), 200


# ── Run ───────────────────────────────────────────────────────────────────────

if __name__ == "__main__":
    debug = os.environ.get("FLASK_ENV", "development") == "development"
    app.run(host="127.0.0.1", port=5000, debug=debug)
