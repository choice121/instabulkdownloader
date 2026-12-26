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

### Reach v2 Caption, Geo-Pods & 3+2 Safe Second-Chance Engine (`server/postComposer.ts`)
- **Per-Account Geo-Pods (Non-Overlapping Regions):**
  - `choiceproperties0` → **`tx_okc`** (Dallas, Houston, San Antonio, Fort Worth, OKC)
  - `rentagainwithchoi` → **`ok_kc`** (Oklahoma City weighted 3×, Edmond, Norman, Tulsa, Yukon, Broken Arrow, Kansas City)
  - `choicerentalsolutions1` → **`sunbelt_se`** (Charlotte, Raleigh, Wilmington, Atlanta, Savannah, Phoenix)
  - Northern winter cities (`Cleveland`, `Columbus`, `Cincinnati`, etc.) are excluded from automatic rotation (`manualOnly: true`) so exterior Central Valley greenery always matches target climate.
- **3+2 Daily Intent Mix (`auto_3_plus_2`):** Keeps 0–3s visual hooks pure for high FYP retention; allocates 3 daily **Discovery** posts (`9:30 AM`, `12:30 PM`, `3:30 PM` US Central) + 2 evening/night **Second-Chance** posts (`6:30 PM`, `9:30 PM` US Central) using safe, search-indexed flexible-screening language and hashtags (`#SecondChanceRentals`, `#FlexibleRentals`).
- **Layout Rotation (`A`, `B`, `C`, `D`):** Varies opening hook, bridge phrase, service paragraph, and trust signal across consecutive uploads.
- **Cooldown & US Central Spacing (`mba.post_rotation_state`):**
  - **48-Hour CTA Cooldown:** Avoids repeating the same call-to-action on an account within 48 hours.
  - **6-Post Hashtag Gap:** Prevents repeating hashtag sets back-to-back.
  - **Pinned Comment Isolation:** Moves eviction/credit/second-chance acceptance language out of the main caption into an isolated **Pinned Comment** field with 1-tap copy (`Copy Pinned Comment`), keeping main captions compliant and clean.
  - **US Central (`America/Chicago`) Staggered Daily Guardrail:** Caps each account at **5 posts/day** across `[9:30 AM, 12:30 PM, 3:30 PM, 6:30 PM, 9:30 PM]` US Central, automatically staggered by `+0m`, `+20m`, and `+40m` across the 3 channels so accounts never collide.

### Hands-Off Video Safety Shield & Originality Prep (`server/videoGuard.ts` + `server/videoPrep.ts`)
Before rendering any video (and again after rendering before upload), every source clip is inspected automatically:
- **Realtor Outro Auto-Trim:** Detects frozen solid-black business card outros in the tail window (such as Erik's DRE/phone end card) using FFmpeg `blackdetect` + `freezedetect` + optional Gemini Vision frame check (`gemini-helium`) and hard-cuts before the outro starts.
- **Opening Burned-Text Shield:** Detects stamped location/phone text (e.g., `FRESNO CA 93728`) in the opening exterior frames and either trims past the intro card or covers the lower-third zone cleanly with an opaque plate.
- **Speech & Duration Guardrail:** Automatically mutes narration if realtor intro/outro voiceovers are flagged and quarantines clips that shrink below `11.5s` clean walkthrough footage instead of publishing a realtor's contact info.
- **Adaptive High-Quality Originality Shield:** Scales every stage with `flags=lanczos` into `1080×1920`, applies gentle `hqdn3d` + `cas=0.30` restoration for older/lower-bitrate clips (or clean `cas=0.16` without denoise on crisp 1080p clips), encodes `libx264` High L4.1/4.2 (`-preset fast -threads 0 -crf 18`, `10/12 Mbps` VBV cap, 2s GOP, BT.709 SDR tags, `+faststart`), remixes/normalizes stereo audio at `48 kHz / 192k AAC` (`-14 LUFS`), strips metadata (`-map_metadata -1`), and burns 2-block high-contrast safe overlays (`textfile=`). See [`AGENTS.md`](../AGENTS.md) and [`AI_OPERATIONS_PLAYBOOK.md`](./AI_OPERATIONS_PLAYBOOK.md) for full AI operating rules.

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

## 5. Recommended Daily Workflow (Oldest → Newest, 3 Accounts × 5 Posts/Day = 15/Day)

1. **Discover & Mark Any Known Old Posts (`@erikvazquezrealestate` Default):** Load up to `300` items sorted **Oldest First** (the default). If you spot clips you already uploaded manually before using this app, select them and click **Mark Used** in the bottom dock (`POST /api/v1/vault/mark-legacy-used`) to tombstone them without downloading files.
2. **Grab 15 Oldest New Clips:** Click **Select 15 Oldest New** → **Save to Cloud** (stores directly in Cloud Vault with 0 MB on your phone).
3. **Run One-Click Batch Autopilot (Cloud Vault):**
   - Pick **Batch Size** (`15` for 1 full day across 3 accounts, or `30` for 2 days), **Order = Oldest Source First**, **Intent Strategy = 3+2 Discovery + Second-Chance**, **Destination = Buffer Auto-Post** (or **TikTok Inbox**), and **Audio = Unique Audio Remix** (or **Mute** for native trending sounds).
   - Click **Run Batch Prep & Schedule** → automatically runs the **Safety Shield** (auto-cuts realtor outro cards & covers burned CA text), generates geo-pod localized plans (`PostComposer`), renders each clip cleanly through **FFmpeg Originality Shield**, verifies post-render safety, and queues them across your 3 accounts at staggered **US Central (`America/Chicago`)** times (`9:30 AM` – `9:30 PM`, `+20m` offset per account).
   - *Note:* Buffer Free caps each channel at 10 queued posts (2 full days ahead at 5/day/account).
4. **Automatic Post-Publish Cleanup (Zero Manual Work):** Every 60 seconds, the server checks due **Buffer** (`status === 'sent'`) and **TikTok Inbox** (`PUBLISH_COMPLETE`) posts and automatically deletes both the raw and prepared MP4 blobs from cloud storage while preserving permanent deduplication tombstones forever. Manual **Posted + Free Space** / **Clean Posted (7d+)** buttons remain available anytime as a backup.

