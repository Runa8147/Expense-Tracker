# Spendlog — Expense Tracker

Personal expense tracker: **Flask** + **Supabase (PostgreSQL)** + vanilla **HTML/CSS/JS**. Responsive on phone and laptop. Currency: **₹**.

---

## Stack

- **Backend:** Python 3, Flask 3 — REST API, validation, sanitisation (`bleach`)
- **Database:** Supabase (managed Postgres) via Python SDK — no raw SQL, no local DB install
- **Frontend:** HTML, CSS, JS — no build step; canvas line chart for summary

**Why Supabase:** Free Postgres + dashboard + client library; minimal DevOps for a small app. Tradeoff: needs network and correct API keys on localhost.

---

## File structure

```
expense-tracker/
├── app.py                 # Flask app, REST API, validation
├── supabase_client.py     # Supabase client (reads .env)
├── supabase_schema.sql    # DB setup — run in Supabase SQL Editor
├── requirements.txt       # Python dependencies
├── templates/
│   └── index.html         # Expenses + Summary UI
├── static/
│   ├── app.js             # Fetch API, form, filters, line chart
│   └── style.css          # Styles + responsive breakpoints
└── .env                   # SUPABASE_URL, SUPABASE_KEY, etc. (local only)
```

---

## Run locally

```bash
cd expense-tracker
python -m venv venv
venv\Scripts\activate          # Windows
# source venv/bin/activate     # macOS/Linux
pip install -r requirements.txt
python app.py
```

Open **http://127.0.0.1:5000**

Create a `.env` in the project root:

```
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_KEY=your-service-role-secret
FLASK_SECRET_KEY=random-secret-string
FLASK_ENV=development
```

`SUPABASE_KEY` must be the **service_role** secret from Supabase Dashboard → Settings → API (not the anon/publishable key). The app uses it server-side only to talk to Postgres and bypass RLS for this single-user local setup.

**Supabase setup:** Create a project at [supabase.com](https://supabase.com), then in **SQL Editor** run the full `supabase_schema.sql` (creates `expenses` table, indexes, disables RLS).

---

## Features

- Add, list, edit, delete expenses (title, amount, category, date, optional note)
- Filter by category, date range, title search
- Summary tab: **Daily / Weekly / Monthly / Yearly** — one period drives line chart, total spent, and category breakdown
- Responsive layout (phone, tablet, laptop)
- Client + server validation; empty states for no data and API errors

**Skipped:** auth, pagination UI, offline mode, tests, multi-currency, rate limiting.

---

## Summary tab

Period buttons switch the whole view: line chart (spending trend), total + count, category bars. All from `GET /api/summary?period=daily|weekly|monthly|yearly`.

---

## API

- `GET /api/expenses` — list/filter (`category`, `date_from`, `date_to`, `title`, `limit`, `offset`)
- `POST /api/expenses` — create
- `GET /api/expenses/<uuid>` — one row
- `PUT /api/expenses/<uuid>` — update
- `DELETE /api/expenses/<uuid>` — delete
- `GET /api/summary?period=` — chart points, total, breakdown

Errors: JSON `{ "error": "..." }` with 400 / 404 / 500.

---

## Validation

Three layers: browser checks before submit → Flask (`bleach`, allow-lists, amount/date rules) → Postgres CHECK constraints in `supabase_schema.sql`. UI escapes user text via `escHtml()`.

---

## Problems faced

- **Supabase API / RLS:** Inserts returned 500 (`row-level security policy`) when RLS was on or the wrong key was used. Fixed by running `supabase_schema.sql` (disables RLS) and setting `SUPABASE_KEY` to the **service_role** secret.
- **Summary:** Replaced month-by-month picker with period-based summary (`daily|weekly|monthly|yearly`) so the line chart and totals stay in sync.

---

## Security

Keep `SUPABASE_KEY` (service role) in `.env` only — never commit or expose to the browser. No auth; fine for localhost only.

---

## Customisation

- **Currency:** `₹` in `static/app.js` and `templates/index.html`
- **Categories:** `VALID_CATEGORIES` in `app.py`, selects in `index.html`, CHECK in `supabase_schema.sql`
