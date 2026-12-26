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

CREATE TABLE IF NOT EXISTS mba.cloud_assets (
  id text PRIMARY KEY,
  platform text NOT NULL,
  item_id text NOT NULL,
  shortcode text NOT NULL,
  owner text NOT NULL,
  title text NOT NULL DEFAULT '',
  caption text NOT NULL DEFAULT '',
  source_url text NOT NULL DEFAULT '',
  thumbnail_url text NOT NULL DEFAULT '',
  storage_provider text NOT NULL DEFAULT 'supabase',
  storage_bucket text NOT NULL,
  object_key text NOT NULL,
  mime_type text NOT NULL DEFAULT 'video/mp4',
  file_size_bytes bigint NOT NULL DEFAULT 0,
  sha256_hash text,
  status text NOT NULL DEFAULT 'ready',
  original_posted_at bigint,
  archived_at bigint NOT NULL,
  shared_at bigint,
  posted_at bigint,
  file_deleted_at bigint,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mba_cloud_assets_status_idx
  ON mba.cloud_assets (status, archived_at DESC);

CREATE INDEX IF NOT EXISTS mba_cloud_assets_sha256_idx
  ON mba.cloud_assets (sha256_hash)
  WHERE sha256_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS mba_cloud_assets_owner_idx
  ON mba.cloud_assets (owner, archived_at DESC);

ALTER TABLE mba.cloud_assets
  ADD COLUMN IF NOT EXISTS target_account_id text,
  ADD COLUMN IF NOT EXISTS target_account_label text,
  ADD COLUMN IF NOT EXISTS tiktok_publish_id text,
  ADD COLUMN IF NOT EXISTS tiktok_sent_at bigint,
  ADD COLUMN IF NOT EXISTS tiktok_send_status text,
  ADD COLUMN IF NOT EXISTS tiktok_last_error text,
  ADD COLUMN IF NOT EXISTS post_plan_json jsonb,
  ADD COLUMN IF NOT EXISTS scheduled_for bigint,
  ADD COLUMN IF NOT EXISTS publish_channel text,
  ADD COLUMN IF NOT EXISTS buffer_post_id text,
  ADD COLUMN IF NOT EXISTS buffer_channel_id text,
  ADD COLUMN IF NOT EXISTS buffer_status text,
  ADD COLUMN IF NOT EXISTS buffer_error text,
  ADD COLUMN IF NOT EXISTS prepared_object_key text,
  ADD COLUMN IF NOT EXISTS prepared_at bigint;

CREATE INDEX IF NOT EXISTS mba_cloud_assets_target_account_idx
  ON mba.cloud_assets (target_account_id, status);

CREATE INDEX IF NOT EXISTS mba_cloud_assets_scheduled_idx
  ON mba.cloud_assets (publish_channel, scheduled_for)
  WHERE scheduled_for IS NOT NULL;

CREATE TABLE IF NOT EXISTS mba.tiktok_accounts (
  open_id text PRIMARY KEY,
  username text NOT NULL DEFAULT '',
  display_name text NOT NULL DEFAULT '',
  avatar_url text NOT NULL DEFAULT '',
  access_token text NOT NULL,
  refresh_token text NOT NULL DEFAULT '',
  scope text NOT NULL DEFAULT '',
  access_expires_at bigint NOT NULL DEFAULT 0,
  refresh_expires_at bigint NOT NULL DEFAULT 0,
  daily_sent_count integer NOT NULL DEFAULT 0,
  daily_sent_date text NOT NULL DEFAULT '',
  connected_at bigint NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mba_tiktok_accounts_connected_at_idx
  ON mba.tiktok_accounts (connected_at ASC);

CREATE TABLE IF NOT EXISTS mba.post_rotation_state (
  account_key text PRIMARY KEY,
  last_city text,
  last_layout text,
  last_bridge text,
  last_cta text,
  last_cta_at bigint,
  last_pinned_comment text,
  last_service_paragraph text,
  last_trust_signal text,
  recent_cta_history jsonb NOT NULL DEFAULT '[]'::jsonb,
  recent_hashtag_sets jsonb NOT NULL DEFAULT '[]'::jsonb,
  recent_cities jsonb NOT NULL DEFAULT '[]'::jsonb,
  okc_counter integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE mba.fetched_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE mba.bookmarks ENABLE ROW LEVEL SECURITY;
ALTER TABLE mba.downloaded ENABLE ROW LEVEL SECURITY;
ALTER TABLE mba.studio_state ENABLE ROW LEVEL SECURITY;
ALTER TABLE mba.credentials ENABLE ROW LEVEL SECURITY;
ALTER TABLE mba.cloud_assets ENABLE ROW LEVEL SECURITY;
ALTER TABLE mba.tiktok_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE mba.post_rotation_state ENABLE ROW LEVEL SECURITY;

GRANT USAGE ON SCHEMA mba TO service_role;
GRANT ALL ON ALL TABLES IN SCHEMA mba TO service_role;
ALTER DEFAULT PRIVILEGES IN SCHEMA mba GRANT ALL ON TABLES TO service_role;

