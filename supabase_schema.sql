-- ============================================================
-- Expense Tracker — Supabase Schema
-- Run this in your Supabase SQL Editor (Dashboard → SQL Editor)
-- ============================================================

-- 1. Create the expenses table
CREATE TABLE IF NOT EXISTS public.expenses (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    title       TEXT NOT NULL CHECK (char_length(trim(title)) BETWEEN 1 AND 200),
    amount      NUMERIC(12, 2) NOT NULL CHECK (amount > 0 AND amount < 10000000),
    category    TEXT NOT NULL CHECK (category IN ('Food', 'Transport', 'Shopping', 'Bills', 'Entertainment', 'Other')),
    date        DATE NOT NULL DEFAULT CURRENT_DATE,
    note        TEXT CHECK (char_length(note) <= 1000),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. Auto-update updated_at on row changes
CREATE OR REPLACE FUNCTION public.set_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER expenses_updated_at
    BEFORE UPDATE ON public.expenses
    FOR EACH ROW
    EXECUTE FUNCTION public.set_updated_at();

-- 3. Indexes for common query patterns
CREATE INDEX IF NOT EXISTS idx_expenses_date      ON public.expenses (date DESC);
CREATE INDEX IF NOT EXISTS idx_expenses_category  ON public.expenses (category);
CREATE INDEX IF NOT EXISTS idx_expenses_title_trgm ON public.expenses USING gin (title gin_trgm_ops);

-- Enable pg_trgm for partial-text search on title
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- 4. Row Level Security
--    Since this is a single-user local app with no auth, we disable RLS
--    but leave the policy structure ready if you add auth later.
ALTER TABLE public.expenses DISABLE ROW LEVEL SECURITY;

-- ============================================================
-- Optional: seed some sample data to test with
-- ============================================================
-- INSERT INTO public.expenses (title, amount, category, date, note) VALUES
--     ('Coffee at Starbucks',    350,   'Food',          CURRENT_DATE,       'Morning ritual'),
--     ('Metro monthly pass',    1500,   'Transport',     CURRENT_DATE - 2,   NULL),
--     ('Electricity bill',      2800,   'Bills',         CURRENT_DATE - 5,   'May bill'),
--     ('Dinner with friends',   1200,   'Food',          CURRENT_DATE - 7,   'Italian place'),
--     ('Amazon order',          4599,   'Shopping',      CURRENT_DATE - 10,  'Books');
