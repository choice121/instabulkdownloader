# MediaBulkArchiver — Complete Setup, Portability & Operations Guide

Welcome to the master handbook for **MediaBulkArchiver**. This guide explains every integration from top to bottom—**GitHub Import & Auto-Configuration**, **Supabase Cloud Hub**, **Buffer Auto-Publishing**, **TikTok Developer Portal & Inbox Drafts**, **Apify Token Pool**, **Property Post Studio (Reach v2)**, and **FFmpeg Video Editing**—so you can run or move this project anywhere on the web with zero hassle.

---

## 1. How Permanent Cross-Platform Sync Works (Zero-Hassle Architecture)

Because temporary cloud sandboxes (and fresh GitHub clones) reset local `.env` files, **never rely on a local `.env` file as your only copy**, and **never push raw API keys to GitHub** (GitHub Secret Scanning blocks pushes and leaks credentials).

Instead, MediaBulkArchiver uses **Supabase (`mba` schema) as your permanent Encrypted Master Hub**:

```text
           [ YOUR HOST SECRETS (1–2 Master Keys added ONCE) ]
             • Option A (Easiest): SUPABASE_ACCESS_TOKEN (sbp_...)
             • Option B: SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY
                                  │
                     (Automatic on server boot)
                                  ▼
           [ SUPABASE ISOLATED `mba` SCHEMA (Always Persistent) ]
             ├── mba.credentials
             │     ├── buffer_api        (Buffer GraphQL/tus API key)
             │     ├── apify_tokens      (All rotating Apify tokens)
             │     ├── tiktok_oauth      (TikTok Sandbox Client Key/Secret)
             │     └── cloudflare_r2     (Optional Cloudflare R2 keys)
             ├── mba.tiktok_accounts     (Connected TikTok OAuth tokens)
             ├── mba.cloud_assets        (Cloud Vault videos, captions, plans)
             ├── mba.post_rotation_state (City/CTA/hashtag cooldown memory)
             ├── mba.fetched_profiles    (Saved IG/TT/YT profile snapshots)
             ├── mba.bookmarks           (Saved creators)
             └── mba.downloaded          (Permanent duplicate protection log)
```

### What Happens Automatically on ANY Fresh GitHub Import
1. **`npm install` (`postinstall`)** runs `node scripts/bootstrap.mjs --quiet`: verifies Node.js, locates system `ffmpeg`/`ffprobe` or bundled `ffmpeg-static`/`ffprobe-static`, checks overlay fonts, and validates environment setup.
2. **Server Startup (`autoBootstrapCloudEnv()` in `server.ts`)**:
   - Reads your platform **Secrets / Environment Variables**.
   - If only `SUPABASE_ACCESS_TOKEN` (plus optional `SUPABASE_PROJECT_NAME`) is set, it automatically looks up your Supabase project, retrieves `service_role`, applies `supabase/mba_schema.sql` cleanly (`IF NOT EXISTS`), ensures the `mba` schema is exposed in PostgREST, and writes a local gitignored `.env`.
   - Bi-directionally syncs `mba.credentials` (`Buffer`, `TikTok OAuth`, `Apify Pool`, optional `Cloudflare R2`) into memory & `.env`.
   - Starts the **60-second background TikTok Inbox dispatcher**.
3. **One-Click Fallback in Browser:** Even if you import to a brand-new platform *without* adding platform Secrets first, just open **Settings → Cross-Device Cloud Sync (Supabase)**, paste your `sbp_...` token (or URL + Service Role Key) **once**, and clicking **Connect & Auto-Hydrate** immediately restores **Supabase + Apify + Buffer + TikTok + Cloud Vault** together.

---

## 2. Step-by-Step Setup: Every Integration

### Step A — Master Cloud Hub (Supabase)
MediaBulkArchiver keeps all data strictly inside the dedicated **`mba`** PostgreSQL schema and private **`mba-cloud-vault`** storage bucket (`public: false`). It never touches `public`, `auth`, or any sibling project's schema.

1. In [Supabase](https://supabase.com), create (or pick) a project.
2. **Option 1 (1-Key Automatic):** Go to **Supabase Account Preferences → Access Tokens**, generate a Personal Access Token (`sbp_...`), and save it as `SUPABASE_ACCESS_TOKEN` in your host's Secrets (add `SUPABASE_PROJECT_NAME` if your account has multiple Supabase projects). Schema + keys configure automatically on boot!
3. **Option 2 (Manual URL + Service Key):**
   - Run [`supabase/mba_schema.sql`](../supabase/mba_schema.sql) once in Supabase **SQL Editor**.
   - Ensure `mba` is listed under **Project Settings → API → Exposed schemas**.
   - Copy **Project URL** (`SUPABASE_URL`) and **`service_role` secret** (`SUPABASE_SERVICE_ROLE_KEY`) into your host's Secrets (or Settings UI).

---

### Step B — Buffer Auto-Publishing (Up to 3 Free TikTok Accounts, Personal or Business)
Buffer works across **every web domain** (`localhost`, Google AI Studio previews, Render, Railway, Cloud Run, VPS) without updating callback URLs, and schedules & publishes automatically without requiring TikTok business verification banners or paid API review.

1. Create or log into your free account at **[buffer.com](https://buffer.com)**.
2. Click **Channels → Connect a Channel** and connect up to **3 TikTok accounts** (e.g., `@choiceproperties0`, `@choicerentalsolutions1`, `@rentagainwithchoi`). Personal TikTok accounts work fine.
3. Generate your API Key at **[publish.buffer.com/settings/api](https://publish.buffer.com/settings/api)** → **Personal Access** → **+ New Key**:
   - Name: `MediaBulkArchiver` (or anything recognizable).
   - Enable scopes: **`channels:read`**, **`posts:write`**, and **`assets:write`**.
   - Copy the key immediately.
4. Connect it once inside MediaBulkArchiver:
   - Open **Settings → Buffer Auto-Publishing** → paste key → **Verify & Save Key** (or set `BUFFER_API_KEY` in Secrets).
   - Once Supabase is connected, your Buffer API key syncs into `mba.credentials` automatically for every future host!

#### How Buffer Publishing Works Behind the Scenes
- When you schedule a clip to Buffer inside **Post Studio**, the server:
  1. Streams your prepared MP4 directly from your Cloud Vault.
  2. Uploads it via Buffer's `tus` endpoint (`https://uploads.buffer.com/uploads`, `Creation-With-Upload`).
  3. Calls Buffer GraphQL (`https://api.buffer.com`) `createPost` with `schedulingType: "automatic"`, `mode: "customScheduled"`, your edited caption/hashtags, `dueAt` timestamp, and cover frame (`thumbnailOffset`).
- **Location Strategy Note:** Buffer auto-posts your **strong local SEO signals** (City & State on-screen video text + geo-location hashtags + descriptive localized copy) completely hands-free! If you ever want TikTok's manual clickable GPS map pin *in addition*, schedule to **TikTok Inbox (Phone Notification)** instead.

---

### Step C — TikTok Developer Portal Setup (For Direct-to-Inbox Drafts & Manual GPS Location Pins)
Use **TikTok Inbox** whenever you want a post delivered as an interactive draft inside your TikTok app inbox so you can add a clickable TikTok **Location Pin**, trending commercial/viral sound, or final tweak before tapping **Post**.

#### 1. Configure Static Legal Pages & App Icon
TikTok requires real HTTPS **Terms of Service**, **Privacy Policy**, and **App Icon** URLs:
- Express serves `/terms` and `/privacy` out of the box on your running server (`server/legalPages.ts`).
- A standalone static site (`legal-site/` with `/terms/`, `/privacy/`, `/app-icon.png`) is also included for Cloudflare Pages hosting.

#### 2. Create Your TikTok Developer App
1. Sign in at **[developers.tiktok.com](https://developers.tiktok.com)** → **Manage apps → Connect an app**.
2. Set App Category to **`Other`**, upload the 1024×1024 PNG icon (`legal-site/app-icon.png`), and fill in your **Terms** + **Privacy** URLs.
3. Open your app's **Sandbox** (or Production once reviewed) tab:
   - Add product **Login Kit (Web)**.
     - **Important when moving hosts:** In Login Kit → **Redirect URI**, add the exact callback URL shown in MediaBulkArchiver's **Settings → TikTok Accounts → Active Callback URL**:
       ```text
       https://<YOUR-ACTIVE-DOMAIN>/api/v1/tiktok/oauth/callback
       ```
       TikTok allows multiple Redirect URIs per app (keep `http://localhost:3000/api/v1/tiktok/oauth/callback`, your Render/Cloud Run URL, etc. listed).
   - Add product **Content Posting API** (enable **Inbox Upload** — *do not* request Direct Post unless you intend to undergo full TikTok video audit).
   - Request scopes: **`user.info.basic`** and **`video.upload`**.
   - Under **Sandbox → Target Users**, add each TikTok handle you plan to connect (up to 10 in Sandbox).
4. Copy **Client Key** (`TIKTOK_CLIENT_KEY`) and **Client Secret** (`TIKTOK_CLIENT_SECRET`):
   - Paste once in **Settings → TikTok Accounts → Add Sandbox Keys** (or put in host Secrets). They sync straight into `mba.credentials`.
5. Click **Connect TikTok Account** once per TikTok profile. Connected OAuth tokens (`access_token`, `refresh_token`) live permanently in `mba.tiktok_accounts` inside Supabase and auto-refresh cleanly.
6. **Verify Status:** Inside **Cloud Vault**, click **Check TikTok Status** on any sent Inbox item to query `/v2/post/publish/status/fetch/` live (`PUBLISH_COMPLETE` automatically marks the vault asset as `posted`).

---

### Step D — Apify Scraping Token Pool & Optional Encrypted Gist Vault
For Instagram/TikTok/YouTube profile scraping:
- **Direct in UI:** Paste one or more Apify API tokens in **Settings → Apify Token Pool**. They automatically save into `mba.credentials` (`apify_tokens`) and sync everywhere Supabase is connected.
- **Standalone Encrypted GitHub Gist Vault (Zero DB option):**
  Run `npm run vault:create` (`scripts/vault-cli.ts`) to encrypt your Apify tokens using AES-256-GCM + scrypt into a Secret GitHub Gist, then set:
  ```env
  APIFY_VAULT_GIST_ID=<gist_id>
  GITHUB_GIST_TOKEN=<github_pat_with_gist_scope>
  VAULT_PASSPHRASE=<12+_char_passphrase>
  ```
- Note: **YouTube (`yt-dlp`)** and single **TikTok video resolution** also run directly without Apify!

---

## 3. Property Post Studio (Reach v2 Engine & Video Prep)

Inside **Cloud Vault**, click **Open Post Studio** on any saved video to prepare and schedule it:

### Reach v2 Caption & Anti-Spam Strategy (`server/postComposer.ts`)
- **26 Curated City Markets:** Includes state/metro neighborhood variations and `#region` SEO tags.
- **Layout Rotation (`A`, `B`, `C`, `D`):** Varies opening hook, bridge phrase, service paragraph, and trust signal across consecutive uploads.
- **Cooldown & Spacing Guardrails (`mba.post_rotation_state`):**
  - **48-Hour CTA Cooldown:** Avoids repeating the same call-to-action on an account within 48 hours.
  - **6-Post Hashtag Gap:** Prevents repeating hashtag sets back-to-back.
  - **Pinned Comment Isolation:** Moves eviction/credit/second-chance acceptance language out of the main caption into an isolated **Pinned Comment** field with 1-tap copy (`Copy Pinned Comment`), keeping main captions compliant and clean.
  - **Daily Account Cap Guardrail:** Enforces spacing (1–2 posts/day/account, prime evening windows 6–10 PM) when auto-slotting via `computeNextSpacedSlot()`.

### FFmpeg Video Prep (`server/videoPrep.ts`)
Clicking **Render Clean Video (FFmpeg)** creates a freshly fingerprinted, vertical TikTok-ready MP4 in the Cloud Vault (`prepared/` prefix):
- **Metadata Strip (`-map_metadata -1`)** and fast-start web optimization (`-movflags +faststart`).
- **1080×1920 H.264/AAC** normalization (`yuv420p`, BT.709 color tags, clean scaling/padding).
- **Audio Options:** Strip audio (`mute`) or normalize original audio (`loudnorm -14 LUFS`).
- **Head Trim & Fingerprint Refresh:** Optional micro-trim / subtle visual reset to ensure crisp opening frames.
- **2-Block Centered Safe-Zone Overlay:** Burns top-safe headline & subtitle lines using UTF-8 `textfile=` filter scripts (compatible with FFmpeg 4.x/5.x/6.x/7.x).

---

## 4. Portable Deployment Checklists (Anywhere on the Web)

### A. Moving Between Google AI Studio Projects (via GitHub)
1. Push your repo to GitHub (**verify `git status` shows no `.env` file**; `.gitignore` blocks `.env`).
2. Import the GitHub repo into the new Google AI Studio project.
3. Open AI Studio **Settings → Secrets** and add **only**:
   - `SUPABASE_ACCESS_TOKEN` = your `sbp_...` token *(OR set `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`)*
   - *(Optional)* `SUPABASE_PROJECT_NAME` = your project name if you own >1 Supabase project.
4. Start the app — **Supabase, Apify, Buffer, TikTok OAuth keys, Cloud Vault clips, and Rotation Memory restore automatically.**
5. **Only if using TikTok Inbox popup OAuth on this new URL:** copy the URL from **Settings → Active Callback URL** and add it once to TikTok Developer Portal → Login Kit → Redirect URIs. *(Buffer needs zero changes.)*

### B. Deploying to Render, Railway, Cloud Run, Fly.io, or VPS
1. **Build Command:** `npm install && npm run build`
2. **Start Command:** `NODE_ENV=production npm start` (runs `tsx server.ts` on `0.0.0.0:${PORT:-3000}`)
3. **Host Environment Variables:**
   ```env
   NODE_ENV=production
   PORT=3000
   PUBLIC_APP_URL=https://your-custom-domain.com
   SUPABASE_ACCESS_TOKEN=sbp_...
   # Optional if using separate Supabase URL/Key instead of Access Token:
   # SUPABASE_URL=https://<ref>.supabase.co
   # SUPABASE_SERVICE_ROLE_KEY=...
   SUPABASE_SCHEMA=mba
   ```
4. **System Packages (VPS / Docker):** Install `ffmpeg`, `python3`, and a bold TTF font such as `fonts-liberation` (the app also bundles `ffmpeg-static`/`ffprobe-static` automatically if system binaries aren't present).
5. **Smoke-Test Health After Boot:**
   - `GET /api/v1/system/status` → verify `"ok": true`, `"supabase": { "connected": true }`, `"ffmpeg": { "available": true }`
   - `GET /api/v1/buffer/status` → verify `"configured": true` and all connected channels appear.

---

## 5. Recommended Daily Workflow (3 Accounts)

1. **Discover & Archive:** Paste an Instagram, TikTok, or YouTube URL in the top search bar, select clips, and click **Save to Cloud** (zero phone storage used).
2. **Open Cloud Vault → Post Studio:** Click **Auto-Generate Reach v2 Plan**, pick the target City Market & account, adjust/edit headline or caption if desired, check the **Compliance** badge, and click **Render Clean Video (FFmpeg)**.
3. **Choose Publishing Path:**
   - **Buffer (Hands-Free Auto-Post):** Pick one of your 3 Buffer TikTok channels + click **Schedule via Buffer** → automatically posts at your prime 6–10 PM slot with localized caption & SEO hashtags.
   - **TikTok Inbox (GPS Pin / Trending Sound):** Pick your TikTok Inbox account + schedule or click **Send Direct to Drafts** → opens on your phone notification to attach TikTok's GPS Location Pin & trending sound before hitting Post.
   - Copy **Pinned Comment** with 1 tap right after posting if your clip uses second-chance/eviction messaging.
4. **Clean Up Space:** Click **Posted + Free Space** (or run 7-day cleanup in Settings) — deletes the MP4 blob while keeping the SHA-256 duplicate tombstone forever.
