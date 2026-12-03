-- 007_app_settings.sql — small key → JSON settings the admin panel changes
-- (today: the site-wide announcement bar). Run once in the Supabase SQL Editor.
-- Without it the banner still works, but is kept on the server's disk only and
-- is lost on the next deploy.

CREATE TABLE IF NOT EXISTS public.app_settings (
  key         text        PRIMARY KEY,
  value       jsonb,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Backend only (service role): RLS on and no policies, so the anon and
-- authenticated keys can neither read nor write it.
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
