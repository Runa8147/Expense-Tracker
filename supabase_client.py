"""
supabase_client.py — initialises the Supabase client once and exposes it.
Uses the SERVICE ROLE key so we bypass RLS (single-user local app).
"""
import os
from supabase import create_client, Client
from dotenv import load_dotenv

load_dotenv()

_url: str = os.environ.get("SUPABASE_URL", "").strip()
_key: str = os.environ.get("SUPABASE_KEY", "").strip()

if not _url or not _key:
    raise RuntimeError(
        "SUPABASE_URL and SUPABASE_KEY must be set in your .env file."
    )


supabase: Client = create_client(
    os.environ.get("SUPABASE_URL"),
    os.environ.get("SUPABASE_KEY")
)
