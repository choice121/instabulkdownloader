# MediaBulkArchiver (Instagram + YouTube + TikTok Bulk Downloader, Cloud Vault & Auto-Publisher)

Full-stack **Instagram, YouTube & TikTok** bulk downloader, FFmpeg video preparation studio, Cloud Video Vault, and **Multi-Account TikTok Auto-Publisher** built with **React 19 + Vite + Tailwind CSS v4** and an **Express (`server.ts`)** backend:

- **TikTok (No-Watermark):** Clean watermark-free MP4 videos, photo-mode slideshows, profile archives, reposts, `#hashtags`, topic search, original MP3 sounds, cover JPGs, and subtitles.
- **YouTube:** Single Videos, Shorts, Full Channels, Playlists, and Search Queries — with muxed **MP4/WebM (360p–2160p 4K)**, **MP3/M4A** audio extraction, **HD thumbnails**, and **`.srt` subtitles**.
- **Instagram:** Bulk Profiles, Posts, Reels, Stories, Highlights, Carousels, HD Profile Pictures, and CSV/JSON metadata scraping.
- **Adaptive Post-Download Video Processing Engine:**
  - **Pro Remaster (`remaster`):** Adaptive exposure/noise/loudness analysis, lossless H.264 stream-copy when clean, two-pass EBU R128 loudness normalization, sharpening, and exact FPS preservation.
  - **Creative Edit (`creative`):** Genuine scene boundary detection, `xfade`/`acrossfade` transitions, color looks, SRT subtitle burning, and injection-safe `textfile=` overlays.
  - **Social Ready (`social`):** `9:16`, `16:9`, `1:1`, and `4:5` reframing, H.264 / H.265 / VP9 encoding, BT.709 color tags, and automated QA validation (`SSIM`, `PSNR`, A/V sync).
- **Cloud Video Vault (Zero Phone Storage):** Server-side upload to private **Supabase Storage** (`mba-cloud-vault`) or **Cloudflare R2** with ID + SHA-256 deduplication, Range video streaming, status workflow (`ready` / `shared` / `posted`), 7-day cleanup, and mobile **Prepare & Share to TikTok**.
- **Property Post Studio (Reach v2) + Multi-Account Auto-Publishing:**
  - **Reach v2 Engine & Compliance Validator:** 26 city markets, `A/B/C/D` copy rotation, 48h CTA cooldown, 6-post hashtag gap, isolated Pinned Comments, and **1080×1920 FFmpeg Video Prep** (metadata strip + centered safe-zone overlays).
  - **Buffer Auto-Publishing (Free 3-Channel Support):** GraphQL + `tus` resumable video uploads straight from Cloud Vault to up to 3 connected TikTok channels on automatic schedules (no TikTok Business account verification needed).
  - **TikTok Direct-to-Inbox (`video.upload`):** Multi-account OAuth + chunked inbox upload + 60s background schedule dispatcher + live publish status polling for manual GPS location-pin workflow.

---

## Zero-Hassle Auto-Configuration (GitHub Imports & Cross-Platform Hosts)

> Full step-by-step instructions from TikTok Developer Portal down to cloud hosting live in **[`docs/COMPLETE_SETUP_GUIDE.md`](./docs/COMPLETE_SETUP_GUIDE.md)**.

When this repository is pushed to GitHub and imported into a new **Google AI Studio** project or any Node host (**Render, Railway, Cloud Run, Fly.io, VPS**):

1. **Install & Auto-Bootstrap (`npm install`):**
   - `postinstall` automatically runs `node scripts/bootstrap.mjs --quiet` to verify Node.js, resolve FFmpeg/FFprobe (prefers system binaries, automatically falls back to bundled `ffmpeg-static`/`ffprobe-static`), and detect fonts/config.
   - Run `npm run setup` to also pre-cache `yt-dlp` into `os.tmpdir()/mba-bin/`.
2. **Add 1 Master Secret (Auto-Restores Every Key Everywhere):**
   Set **either** of these in your host's **Secrets / Environment Variables** (or local gitignored `.env`):
   - **1-Key Automatic:** `SUPABASE_ACCESS_TOKEN` (`sbp_...`, plus optional `SUPABASE_PROJECT_NAME`) — server startup (`autoBootstrapCloudEnv()`) auto-discovers your project, fetches `service_role`, applies `supabase/mba_schema.sql` (`mba` isolated schema), exposes `mba` in PostgREST, and writes `.env`.
   - **OR Direct 2-Key:** `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY` (+ `SUPABASE_SCHEMA=mba`).
   Once connected, `server.ts` **automatically hydrates and bi-directionally syncs**:
   - **Buffer API Key** (`mba.credentials` → `buffer_api`)
   - **Apify Scraping Token Pool** (`mba.credentials` → `apify_tokens`, or encrypted Gist vault)
   - **TikTok OAuth Client Key/Secret & Connected Accounts** (`mba.credentials` → `tiktok_oauth` + `mba.tiktok_accounts`)
   - **Optional Cloudflare R2** (`mba.credentials` → `cloudflare_r2`)
   - **All Cloud Vault Clips, Saved Profiles, Bookmarks, Rotation History & Dedup Logs**
   - **Never** commit raw API keys, `.env`, or tokens to GitHub.
3. **One-Time UI Fallback:** Even without host Secrets, opening **Settings → Cross-Device Cloud Sync (Supabase)** and connecting once auto-hydrates Apify, Buffer, TikTok, and Cloud Vault together.
4. **TikTok OAuth Redirect Note (Inbox Mode Only):** Buffer needs zero domain changes. For TikTok Login Kit popup OAuth on a brand-new host domain, copy the **Active Callback URL** shown in **Settings → TikTok Accounts** (`https://<host>/api/v1/tiktok/oauth/callback`) and add it to TikTok Developer Portal → Login Kit → Redirect URIs.
5. **Verify & Start on Port `3000`:**
   - `npm run lint` (`tsc --noEmit`)
   - `npm run build` (`vite build`)
   - `npm run test:downloads` / `npm run test:processing`
   - `npm run dev` (`tsx server.ts` on `0.0.0.0:3000`) or `NODE_ENV=production npm start`

---

## Documentation

- **[`AGENTS.md`](./AGENTS.md)** — **Start here for any AI agent**: non-negotiable guardrails, active channels, video quality rules, compliance rules, and verification checklist.
- **[`docs/AI_OPERATIONS_PLAYBOOK.md`](./docs/AI_OPERATIONS_PLAYBOOK.md)** — **Complete AI & Operator Training Manual**: step-by-step daily workflow, 3+2 intent split & geo-pods, 5-slot hashtag rotation, property spec parsing & pricing formula, oldest-vs-newest video editing & safety shield, high-quality encoding spec (`1080×1920`, Lanczos, CRF 18, `medium`, BT.709, `48 kHz 192k` AAC), auto-delete cleanup, and Buffer GraphQL recipes.
- **[`docs/COMPLETE_SETUP_GUIDE.md`](./docs/COMPLETE_SETUP_GUIDE.md)** — **Master setup handbook**: permanent GitHub/host auto-sync architecture, Supabase setup, Buffer API & 3-channel auto-posting, TikTok Developer Portal & legal pages walkthrough, Apify encrypted vault, and portable deployment.
- **[`docs/CLOUD_VAULT.md`](./docs/CLOUD_VAULT.md)** — Zero-phone-storage Cloud Video Vault setup, deduplication, mobile Share Sheet handoff, and TikTok Inbox API details.
- **[`docs/DOWNLOAD_SYSTEM.md`](./docs/DOWNLOAD_SYSTEM.md)** — End-to-end download pipeline engineering reference (extraction, mute-by-default policy, hardlink caching, ZIP splitting, Range streaming, and tests).
- **[`docs/SUPABASE_SYNC.md`](./docs/SUPABASE_SYNC.md)** — Isolated `mba` PostgreSQL schema, RLS guarantees, and cross-device cloud sync setup.

---

## Architecture Overview

- **`server.ts`** — Express entry point on port `3000` with Vite middleware in dev and `dist/` serving in production; auto-bootstraps cloud env & credentials on start.
- **`server/supabaseSync.ts`** — Isolated `mba` persistence, `SUPABASE_ACCESS_TOKEN` auto-discovery + schema/PostgREST setup, bidirectional credential sync, and workspace bootstrap.
- **`server/postComposer.ts` & `server/videoPrep.ts`** — Reach v2 property copy engine, anti-spam cooldown tracker, compliance validator, and 1080×1920 FFmpeg overlay/fingerprint renderer.
- **`server/bufferService.ts` & `server/tiktokDrafts.ts`** — Buffer GraphQL + `tus` scheduled publisher (up to 3 free channels) and multi-account TikTok OAuth + Inbox dispatcher + status poller.
- **`server/cloudVault.ts`** — Cloud Video Vault storage engine (Supabase Storage private bucket / optional Cloudflare R2) with SHA-256 deduplication and Range streaming.
- **`server/mediaAnalyzer.ts`, `server/mediaMaster.ts`, `server/masterCache.ts`, `server/processingJobs.ts`** — Adaptive FFmpeg probing, two-pass loudness, lossless stream copy, hardlink master cache, and QA validator.
- **`server/apifyPool.ts`, `server/tokenVault.ts`, `server/instagramService.ts`, `server/tiktokService.ts`, `server/youtubeService.ts`, `server/ytdlpEngine.ts`, `server/zipWorker.ts`** — Multi-platform downloader, failover token pool, AES-256-GCM vault, and ZIP builder/splitter.
- **`legal-site/`** — Standalone static privacy policy, terms of service, and 1024×1024 PNG icon for OAuth app verification (`/terms` and `/privacy` are also served directly by Express).
- **`src/`** — React 19 + Tailwind CSS v4 SPA (`PostStudioModal.tsx`, `CloudVaultView.tsx`, `SettingsView.tsx`, `MasteringControls.tsx`, `ExportDrawer.tsx`, `QueueView.tsx`).

---

## Key API Endpoints

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/api/v1/system/status` | `GET` | Health, FFmpeg/yt-dlp/processing capabilities, Supabase & Apify pool count |
| `/api/v1/system/connect-supabase` | `POST` | Connect Supabase via `sbp_` token or URL/key and auto-hydrate Apify, Buffer & TikTok |
| `/api/v1/buffer/status` / `config` | `GET` / `POST` / `DELETE` | Verify Buffer API key, list connected channels, or clear key |
| `/api/v1/tiktok/oauth/status` / `config` / `url` / `callback` | `GET` / `POST` | Configure TikTok Sandbox keys and connect multiple TikTok accounts |
| `/api/v1/studio/markets` | `GET` | List curated city markets for Reach v2 composer |
| `/api/v1/vault/assets/:id/generate-plan` / `plan` | `POST` / `PATCH` | Generate, customize, and validate Reach v2 post plans & spaced slots |
| `/api/v1/vault/assets/:id/prepare-video` | `POST` | Render 1080×1920 clean MP4 with stripped metadata & burned overlays |
| `/api/v1/vault/assets/:id/schedule` | `POST` | Schedule clip to Buffer (auto-post) or TikTok Inbox dispatcher |
| `/api/v1/vault/assets/:id/send-tiktok-draft` / `check-tiktok-status` | `POST` | Immediate send to TikTok Inbox & live publish status polling |
| `/api/v1/vault/status` / `save` / `assets` / `cleanup` | `GET` / `POST` | Cloud Vault storage status, async upload, listing & 7-day cleanup |
| `/api/v1/inspect/start` / `:jobId` / `:jobId/events` | `POST` / `GET` | Non-blocking streaming inspect jobs + SSE updates (IG/YT/TikTok) |
| `/api/v1/media/analyze` / `master` / `processing/jobs` | `POST` / `GET` | Adaptive FFmpeg analysis, mastering, and background processing jobs |
| `/api/v1/instagram/download` / `/download/:jobId/*` | `POST` / `GET` | Background ZIP archives, O(N) parts, staged streaming & verification |
| `/terms` & `/privacy` | `GET` | Public Terms of Service & Privacy Policy pages for OAuth apps |
