# Cloud Video Vault (Zero Phone Storage Workflow)

The **Cloud Video Vault** lets you archive videos directly to private cloud object storage instead of filling up your phone's local storage, prevent duplicate downloads forever, and hand off one video at a time directly to TikTok (or any mobile app) using the native mobile Share Sheet.

---

## Why This Exists

- **Zero gallery bloat:** Bulk selections upload server-side straight to cloud storage. Your phone only ever holds lightweight thumbnails and metadata until you tap **Prepare & Share** on one clip.
- **Permanent deduplication:** Every saved video is indexed by both source ID (`platform:item_id`) and file content hash (`SHA-256`). Even after you delete a posted video file to free cloud space, its record stays as a tombstone so it is never downloaded twice.
- **Native mobile handoff:** Using a two-step **Prepare & Share → Share to TikTok** flow satisfies mobile browser gesture rules (`navigator.share({ files })`), passing the real `.mp4` file straight into TikTok without saving it to Camera Roll first.

---

## Architecture Overview

```text
Instagram / TikTok / YouTube
            │
            ▼ (server-side resolve & download)
   Express Backend (server/cloudVault.ts)
     1. Check ID dedup (platform:item_id)
     2. Stream to temp workspace (mute-by-default unless audio kept)
     3. Compute SHA-256 hash & check content dedup
     4. Upload to active storage provider:
          • Primary:  Cloudflare R2 (REST API, 10 GB free, $0 egress)
          • Fallback: Private Supabase Storage bucket ("mba-cloud-vault")
     5. Record metadata + object key + hash in Supabase `mba.cloud_assets`
            │
            ▼ (on phone: lightweight grid + thumbnails only)
   CloudVaultView UI (/api/v1/vault/assets)
     • Step 1: Tap "Prepare & Share" -> downloads 1 video into memory (Blob/File)
     • Step 2: Tap "Share to TikTok" -> opens OS Share Sheet with the real MP4
     • Mark "Posted + Free Space" -> deletes cloud file, keeps dedup tombstone
```

---

## Dual-Provider Storage Setup

All credentials live **server-side only** in `.env` (gitignored) or your hosting provider's Secrets UI. Never expose tokens in frontend code or commit `.env`.

### Environment Variables (`.env.example`)

```env
# Required for metadata index & fallback private storage bucket
SUPABASE_URL=
SUPABASE_SERVICE_ROLE_KEY=
SUPABASE_SCHEMA=mba

# Optional primary cloud storage (recommended: 10 GB free, $0 egress)
CLOUDFLARE_ACCOUNT_ID=
CLOUDFLARE_API_TOKEN=
CLOUDFLARE_R2_BUCKET=mba-cloud-vault

# Optional S3-compatible R2 keys (not required when using CLOUDFLARE_API_TOKEN)
R2_ACCESS_KEY_ID=
R2_SECRET_ACCESS_KEY=
```

### Enabling Cloudflare R2 (Primary)

1. Open the **Cloudflare Dashboard → R2 Object Storage** and click **Enable R2** once on your account.
2. Create an API token with **R2 Read & Write** permission (or connect it from **Settings → Cloud Video Vault → Configure R2**).
3. If your token is valid but R2 has not yet been activated in the dashboard, Cloudflare returns `HTTP 403` (`code 10042`). MediaBulkArchiver automatically detects this, displays a banner in **Cloud Vault** and **Settings**, and seamlessly uses your private Supabase Storage bucket (`mba-cloud-vault`) until R2 is enabled.

### Private Supabase Storage (Fallback)

- When `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY` are configured, the backend automatically creates/verifies the isolated **private** bucket `mba-cloud-vault` (`public: false`).
- No existing buckets or non-`mba` tables are touched.
- Apply `supabase/mba_schema.sql` to create the `mba.cloud_assets` table (RLS enabled, `service_role` access only).

---

## Database Schema (`mba.cloud_assets`)

Defined in [`supabase/mba_schema.sql`](../supabase/mba_schema.sql):

| Column | Type | Purpose |
| :--- | :--- | :--- |
| `id` | `text PK` | Canonical dedup key (`platform:item_id`) |
| `platform` | `text` | `instagram` \| `tiktok` \| `youtube` |
| `item_id` | `text` | Source platform post/video ID |
| `owner` | `text` | Creator handle / channel name |
| `title` / `caption` | `text` | Post title & caption (for 1-tap **Copy Caption**) |
| `thumbnail_url` | `text` | Lightweight preview thumbnail URL |
| `sha256_hash` | `text` | Content fingerprint to catch re-uploads |
| `storage_provider` | `text` | `r2` \| `supabase` |
| `storage_bucket` | `text` | Target bucket (`mba-cloud-vault`) |
| `object_key` | `text` | Safe relative key inside the bucket |
| `mime_type` / `file_size` | `text` / `bigint` | Media MIME type and byte size |
| `file_available` | `boolean` | `false` once cloud file is deleted (keeps dedup record) |
| `status` | `text` | `ready` \| `shared` \| `posted` |
| `posted_at` / `shared_at` | `timestamptz` | Workflow timestamps for 7-day cleanup |

---

## Mobile Workflow: Prepare & Share to TikTok

iOS Safari and Android Chrome require `navigator.share({ files })` to run directly inside a tap gesture. If a network download happens inside the same click handler, mobile browsers can lose the gesture and block the share sheet.

To make sharing reliable on phones:

1. Open **Cloud Vault** from the top bar, sidebar, or after clicking **Save to Cloud**.
2. Tap **Prepare & Share** on one video — the browser fetches that single MP4 from `/api/v1/vault/assets/:id/stream` into temporary RAM.
3. Tap **Share to TikTok** — this executes `navigator.share({ files: [mp4File] })` cleanly on the fresh user gesture.
4. Pick **TikTok** from the OS Share Sheet, optionally tap **Copy Caption** first, and post.
5. Tap **Posted + Free Space** to mark the clip `posted` and remove the MP4 from cloud storage while preserving its duplicate-protection record forever.

> **Fallback:** On desktop browsers where file sharing is not supported, **Download** saves the single MP4 directly.

---

## Two-Stage Deduplication

When saving items with `skipDuplicates: true`:

1. **ID check (`platform:item_id`):** Skips immediately before downloading if the record already exists in `mba.cloud_assets` (even if `file_available` is `false`).
2. **SHA-256 content check:** After downloading into a private temp workspace, computes the file's SHA-256 digest and skips upload if an identical file hash already exists in the vault.

---

## REST API Reference

| Endpoint | Method | Description |
| :--- | :--- | :--- |
| `/api/v1/vault/status` | `GET` | Returns active storage provider (`r2` / `supabase`), R2 activation flag, bucket info, and asset counts/bytes |
| `/api/v1/vault/connect-cloudflare` | `POST` | Validates and stores Cloudflare R2 token server-side (`{ apiToken, accountId?, bucket? }`) |
| `/api/v1/vault/assets` | `GET` | Lists vault assets (filters: `status`, `platform`, `owner`, `search`, `includeDeletedFiles`) |
| `/api/v1/vault/save` | `POST` | Starts async server-side download → hash → cloud upload job (`{ items, skipDuplicates?, ytQuality?, ytFormat?, mastering? }`) |
| `/api/v1/vault/jobs` | `GET` | Lists active and recent Cloud Vault upload jobs |
| `/api/v1/vault/jobs/:jobId` | `GET` | Polls live progress for a single upload job |
| `/api/v1/vault/assets/:id/stream` | `GET` | Streams video through Express with HTTP `Range` (`206 Partial Content`) support and `X-Content-Type-Options: nosniff` |
| `/api/v1/vault/assets/:id/status` | `PATCH` | Updates status (`ready` \| `shared` \| `posted`); pass `deleteFile: true` to free cloud storage simultaneously |
| `/api/v1/vault/assets/:id/file` | `DELETE` | Removes the stored video file while keeping its metadata & SHA-256 tombstone |
| `/api/v1/vault/cleanup` | `POST` | Deletes cloud files for `posted` assets older than `olderThanDays` (default `7`) |

---

## Security Safeguards

- **Private storage & RLS:** `mba.cloud_assets` has Row Level Security enabled with zero public policies (`service_role` only), and the `mba-cloud-vault` bucket is private (`public: false`).
- **Server-side secrets only:** Cloudflare, Supabase, and Apify tokens are loaded solely on the Express backend from `.env`/environment secrets and never sent to the browser.
- **Safe streaming & keys:** All object keys are validated to block path traversal (`..`, leading `/`, `//`), outbound source URLs are checked against allowed media hosts, and streamed responses include `X-Content-Type-Options: nosniff` with sanitized `Content-Disposition` filenames.

---

## Multi-Account TikTok Direct-to-Drafts (`video.upload`)

MediaBulkArchiver supports connecting multiple TikTok accounts (up to ~10 in TikTok Sandbox without App Review) and sending clips from the Cloud Vault straight to each account's TikTok Drafts/Inbox via server-to-server chunked `FILE_UPLOAD`:

1. **Create 1 TikTok Developer app** (`Other`) with a **Sandbox** environment containing:
   - **Login Kit (Web)** with redirect URI `<YOUR_APP_URL>/api/v1/tiktok/oauth/callback` (add up to 10 URIs as you deploy to new hosts).
   - **Content Posting API** (Inbox Upload / `video.upload` enabled; keep Direct Post off until audited).
   - **Scopes:** `user.info.basic` and `video.upload`.
   - **Target Users:** Add each of your TikTok accounts (up to 10 in Sandbox).
2. **Add Sandbox keys server-side** (in `.env` or **Settings → TikTok Accounts**):
   - `TIKTOK_CLIENT_KEY`
   - `TIKTOK_CLIENT_SECRET`
   - Optional `PUBLIC_APP_URL` / `APP_URL` (overrides auto-detected runtime URL on any host).
   - Keys saved from Settings are stored in `.env` and `mba.credentials` (`service_role` only).
3. **Connect multiple accounts:** Open **Settings → TikTok Accounts → Connect TikTok Account** once per account. Each account stores its own OAuth tokens in `mba.tiktok_accounts` with automatic token refresh and a daily soft-limit tracker (`5 drafts/day`).
4. **Route & send cleanly:** Inside **Cloud Vault**, filter by account, assign each video to a target account, and tap **Send to `<Account>` Drafts**. A unique-account check blocks accidentally sending the same clip to multiple accounts.

### TikTok Drafts API Endpoints

| Endpoint | Method | Description |
| :--- | :--- | :--- |
| `/api/v1/tiktok/oauth/status` | `GET` | Config state, masked client key, active callback URL, and connected accounts (no tokens) |
| `/api/v1/tiktok/oauth/config` | `POST` | Saves Sandbox `clientKey` / `clientSecret` server-side |
| `/api/v1/tiktok/oauth/url` | `GET` | Generates TikTok v2 authorize URL with browser-bound CSRF `state` cookie |
| `/api/v1/tiktok/oauth/callback` | `GET` | Validates CSRF `state`, exchanges code, stores tokens in `mba.tiktok_accounts`, posts `TIKTOK_OAUTH_SUCCESS` |
| `/api/v1/tiktok/accounts/:openId` | `DELETE` | Disconnects a TikTok account |
| `/api/v1/vault/assets/:id/assign` | `PATCH` | Assigns a Cloud Vault clip to a target TikTok account |
| `/api/v1/vault/assets/:id/send-tiktok-draft` | `POST` | Uploads a stored Cloud Vault clip straight to the selected TikTok account's Inbox/Drafts |

### Static Legal Pages & App Icon (`legal-site/`)

A standalone static site containing **Home**, **Terms of Service** (`/terms/`), **Privacy Policy** (`/privacy/`), and a **1024×1024 PNG app icon** (`/app-icon.png`) is included in `legal-site/` (deployed on Cloudflare Pages) with security headers in `legal-site/_headers`. Express also serves `/terms` and `/privacy` directly from `server/legalPages.ts` for self-hosted deployments.
