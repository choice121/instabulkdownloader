-- MediaBulkArchiver isolated Supabase schema
-- Safe to run on an existing Supabase project:
--   * Uses a dedicated `mba` schema (never touches `public`, `pipeline`, `auth`, or `storage`).
--   * Strictly additive (`IF NOT EXISTS` only).
--   * Enables Row Level Security with no public policies so only server-side
--     requests using SUPABASE_SERVICE_ROLE_KEY can read or write these tables.

CREATE SCHEMA IF NOT EXISTS mba;

CREATE TABLE IF NOT EXISTS mba.fetched_profiles (
  cache_key text PRIMARY KEY,
  platform text NOT NULL,
  query text NOT NULL,
  tab text NOT NULL,
  username text,
  full_name text,
  avatar_url text,
  profile_json jsonb,
  items_json jsonb NOT NULL DEFAULT '[]'::jsonb,
  has_more boolean NOT NULL DEFAULT false,
  item_count integer NOT NULL DEFAULT 0,
  fetched_at bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mba_fetched_profiles_fetched_at_idx
  ON mba.fetched_profiles (fetched_at DESC);

CREATE TABLE IF NOT EXISTS mba.bookmarks (
  id text PRIMARY KEY,
  platform text NOT NULL,
  query text NOT NULL,
  username text NOT NULL,
  full_name text NOT NULL DEFAULT '',
  avatar_url text,
  followers_count bigint,
  pinned_at bigint NOT NULL
);

CREATE INDEX IF NOT EXISTS mba_bookmarks_pinned_at_idx
  ON mba.bookmarks (pinned_at DESC);

CREATE TABLE IF NOT EXISTS mba.downloaded (
  key text PRIMARY KEY,
  platform text NOT NULL,
  item_id text NOT NULL,
  shortcode text NOT NULL,
  owner text NOT NULL,
  title text NOT NULL,
  type text NOT NULL,
  url text NOT NULL,
  slides_downloaded jsonb,
  downloaded_at bigint NOT NULL,
  destination text NOT NULL
);

CREATE INDEX IF NOT EXISTS mba_downloaded_downloaded_at_idx
  ON mba.downloaded (downloaded_at DESC);

CREATE TABLE IF NOT EXISTS mba.studio_state (
  id text PRIMARY KEY,
  settings_json jsonb,
  workspace_meta_json jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS mba.credentials (
  key text PRIMARY KEY,
  value_json jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE mba.fetched_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE mba.bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE mba.downloaded ENABLE ROW LEVEL SECURITY;
ALTER TABLE mba.studio_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE mba.credentials ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA mba TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA mba TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA mba GRANT ALL ON TABLES TO service_role;
