-- 008_admin_tools.sql — tables for the admin panel's Accounting, Email,
-- Newsletter and Feedback sections. Run once in the Supabase SQL Editor,
-- after setup_new_project.sql. Safe to run again.
--
-- Until it is run: expenses, feedback and the email history cannot be saved
-- (the panel says so), and the newsletter keeps working as before (everyone
-- in the table counts as subscribed, no unsubscribe from emails).

-- ── Newsletter: status, double opt-in, unsubscribe ─────────────────────────
-- Rows that exist today subscribed through the site's form: they stay 'active'.
ALTER TABLE public.newsletter_subscribers
  ADD COLUMN IF NOT EXISTS status          text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS confirmed_at    timestamptz,
  ADD COLUMN IF NOT EXISTS unsubscribed_at timestamptz,
  ADD COLUMN IF NOT EXISTS source          text;

DO $$ BEGIN
  ALTER TABLE public.newsletter_subscribers
    ADD CONSTRAINT newsletter_subscribers_status_check CHECK (status IN ('pending', 'active', 'unsubscribed'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- ── Emails sent from the panel (one row per send) ──────────────────────────
CREATE TABLE IF NOT EXISTS public.email_campaigns (
  id           bigserial   PRIMARY KEY,
  created_at   timestamptz NOT NULL DEFAULT now(),
  finished_at  timestamptz,
  kind         text        NOT NULL,                 -- users | newsletter | direct
  audience     text,                                 -- segment id, or 'custom'
  subject      text        NOT NULL,
  body         text        NOT NULL,
  recipients   integer     NOT NULL DEFAULT 0,
  sent         integer     NOT NULL DEFAULT 0,
  failed       integer     NOT NULL DEFAULT 0,
  status       text        NOT NULL DEFAULT 'sending', -- sending | sent | partial | failed
  error        text,
  created_by   text
);
CREATE INDEX IF NOT EXISTS email_campaigns_created_idx ON public.email_campaigns (created_at DESC);

-- Addresses that asked for no more announcements (the newsletter has its own status)
CREATE TABLE IF NOT EXISTS public.email_suppressions (
  email       text        PRIMARY KEY,
  reason      text        NOT NULL DEFAULT 'unsubscribed',
  created_at  timestamptz NOT NULL DEFAULT now()
);

-- ── Feedback sent from the live map ────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.feedback (
  id          bigserial   PRIMARY KEY,
  created_at  timestamptz NOT NULL DEFAULT now(),
  user_id     uuid,
  email       text,
  kind        text        NOT NULL DEFAULT 'other',  -- bug | idea | praise | other
  rating      smallint    CHECK (rating BETWEEN 1 AND 5),
  message     text        NOT NULL,
  page        text,
  user_agent  text,
  status      text        NOT NULL DEFAULT 'new',    -- new | in_progress | done | archived
  admin_note  text,
  replied_at  timestamptz
);
CREATE INDEX IF NOT EXISTS feedback_created_idx ON public.feedback (created_at DESC);

-- ── Expenses entered by hand (Accounting) ──────────────────────────────────
CREATE TABLE IF NOT EXISTS public.expenses (
  id           bigserial     PRIMARY KEY,
  created_at   timestamptz   NOT NULL DEFAULT now(),
  date         date          NOT NULL,
  vendor       text          NOT NULL,
  category     text          NOT NULL DEFAULT 'other',
  description  text,
  amount       numeric(12,2) NOT NULL CHECK (amount > 0),
  currency     text          NOT NULL DEFAULT 'eur',
  recurring    text          NOT NULL DEFAULT 'once',  -- once | monthly | yearly
  ends_on      date
);
CREATE INDEX IF NOT EXISTS expenses_date_idx ON public.expenses (date);

-- Backend only (service role): RLS on and no policies, so the anon and
-- authenticated keys can neither read nor write these tables.
ALTER TABLE public.email_campaigns    ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_suppressions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.feedback           ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses           ENABLE ROW LEVEL SECURITY;
