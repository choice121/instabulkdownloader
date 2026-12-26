# MediaBulkArchiver (Instagram + YouTube + TikTok Bulk Downloader & Video Processing Studio)

Full-stack **Instagram, YouTube & TikTok** bulk downloader and adaptive post-download video processing engine built with **React 19 + Vite + Tailwind CSS v4** and an **Express (`server.ts`)** backend:

- **TikTok (No-Watermark):** Clean watermark-free MP4 videos, photo-mode slideshows, profile archives, reposts, `#hashtags`, topic search, original MP3 sounds, cover JPGs, and subtitles.
- **YouTube:** Single Videos, Shorts, Full Channels, Playlists, and Search Queries — with muxed **MP4/WebM (360p–2160p 4K)**, **MP3/M4A** audio extraction, **HD thumbnails**, and **`.srt` subtitles**.
- **Instagram:** Bulk Profiles, Posts, Reels, Stories, Highlights, Carousels, HD Profile Pictures, and CSV/JSON metadata scraping.
- **Adaptive Post-Download Video Processing Engine:**
  - **Pro Remaster (`remaster`):** Adaptive exposure/noise/loudness analysis, lossless H.264 video stream-copy when source is already clean, two-pass EBU R128 (`-14 LUFS`, `-1.5 dBTP`) loudness normalization with peak limiting, Contrast Adaptive Sharpening (`cas`), and exact fractional FPS preservation.
  - **Creative Edit (`creative`):** Genuine scene boundary detection (preserving original chronology by default), optional `xfade`/`acrossfade` transitions, color looks (`vivid`, `warm`, `cool`, `noir`), SRT subtitle burning, and injection-safe `textfile=` brand watermarks/CTAs.
  - **Social Ready (`social`):** `9:16`, `16:9`, `1:1`, and `4:5` ambient blur-pad or center-crop reframing, **H.264 / H.265 (`hvc1`) / VP9** encoding, BT.709 color tags, and automated QA validation (`SSIM`, `PSNR`, black/freeze detection, A/V sync drift, loudness & clipping checks).
- **Cloud Video Vault (Zero Phone Storage):** Server-side upload to **Cloudflare R2** (primary) or private **Supabase Storage** (`mba-cloud-vault` fallback) with permanent ID + SHA-256 deduplication, Range-capable video streaming, status workflow (`ready` / `shared` / `posted`), 7-day posted-file cleanup, and two-step mobile **Prepare & Share to TikTok** handoff.

---

## Automated Setup Instructions (For Google AI Studio / Fresh Environments)

When this repository is imported into a new Google AI Studio project or Node.js environment, run these steps automatically:

1. **Install Dependencies & Auto-Bootstrap Media Binaries:**
   Run `npm install`.
   - This installs runtime/dev dependencies (`tsx`, `typescript`, `vite`, `express`, `archiver`, etc.) **plus** bundled fallback binaries (`ffmpeg-static` and `ffprobe-static`).
   - `postinstall` automatically runs `node scripts/bootstrap.mjs --quiet` to verify Node.js, FFmpeg/FFprobe (prefers full system binaries when installed, otherwise falls back to `ffmpeg-static`/`ffprobe-static`), overlay fonts, and env configuration.
   - To also pre-download `yt-dlp` into `os.tmpdir()/mba-bin/`, run `npm run setup`.
2. **Supabase Cloud Sync & Automatic Credentials (Fresh Imports / Cross-Device):**
   - Provide server-side environment variables via your host's **Secrets / Environment Variables** UI or a local gitignored `.env` (`SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_SCHEMA=mba`, optional `SUPABASE_PROJECT_NAME`, or encrypted Gist vault `APIFY_VAULT_GIST_ID` + `VAULT_PASSPHRASE`).
   - Once configured, the server automatically:
     - Hydrates the shared **Apify token pool** (`mba.credentials` or encrypted vault) with zero manual token entry on subsequent imports.
     - Restores **saved profile & channel snapshots** (`mba.fetched_profiles`) so already-loaded profiles never need to be re-scraped across devices or new environments (use **Refresh Live** when you want fresh posts).
     - Enforces **server-side duplicate skipping** (`mba.downloaded`) and logs finished background ZIP downloads directly to Supabase even if the browser is closed.
   - Optional overrides: `APIFY_API_TOKENS`, `FFMPEG_PATH`, `FFPROBE_PATH`, `OVERLAY_FONT_PATH`.
   - **Never** hardcode or commit API keys, service role keys, or personal access tokens into tracked source files.
3. **Audio Policy (Muted by Default):**
   - All video downloads across **ZIP Archives**, **Direct Folder Save**, **Direct Browser Download**, and **Single-File Mastering** strip audio (`audioMode: 'mute'`) by default. Audio is only kept when the user explicitly selects original audio (`audioMode: 'original'` / `keepAudio=1`).
4. **Verify Types, Build & Test Suites:**
   - Run `npm run lint` (`tsc --noEmit`).
   - Run `npm run build` (`vite build`).
   - Run `npm run test:downloads` to verify URL canonicalization, MP4 `moov` validation, ZIP EOCD/bounds verification, `Content-Range` parsing, and mute-by-default enforcement.
   - Optionally run `npm run test:processing` to execute the 10-case automated FFmpeg & QA test suite.
5. **Run Full-Stack Server on Port `3000`:**
   - Start/restart with `npm run dev` (`tsx server.ts` listening on `0.0.0.0:3000`).
   - `vite.config.ts` includes `allowedHosts: true` so cloud preview proxy hostnames work out of the box.
6. **Smoke-Test Health:**
   - Verify `GET /api/v1/system/status` returns `{"ok":true,"unlimited":true,...}` including `ffmpeg.available: true`, `ytdlp.available: true`, `supabase.connected: true`, and `processing.ffmpegAvailable: true`.
   - Verify `GET /api/v1/processing/capabilities` returns live compiled encoder/filter availability and worker pool limits.

---

## Documentation

- **[`docs/CLOUD_VAULT.md`](./docs/CLOUD_VAULT.md)** — Zero-phone-storage Cloud Video Vault setup (Cloudflare R2 + private Supabase Storage fallback), SHA-256 deduplication, mobile Share Sheet flow, API reference, and security model.
- **[`docs/DOWNLOAD_SYSTEM.md`](./docs/DOWNLOAD_SYSTEM.md)** — Full end-to-end download pipeline engineering guide (extraction, mute-by-default policy, hardlink caching, ZIP integrity, mobile saving, automated setup, and tests).
- **[`docs/SUPABASE_SYNC.md`](./docs/SUPABASE_SYNC.md)** — Isolated `mba` PostgreSQL schema, RLS guarantees, and cross-device cloud sync setup.

---

## Architecture Overview

- **`server.ts`** — Express entry point on port `3000` with Vite middleware in development and `dist/` static serving in production.
- **`server/mediaAnalyzer.ts`** — Dynamic FFmpeg/FFprobe/font resolver, exact FPS probing, adaptive exposure/noise/loudness/crop/scene analysis, capability detection, and automated QA validator (`SSIM`, `PSNR`, `ebur128`, `blackdetect`, `freezedetect`, A/V drift).
- **`server/mediaMaster.ts`** — Post-download processing engine supporting `passthrough`, `sanitize`, `remaster`, `creative`, and `social` profiles, lossless stream copy when clean, two-pass EBU R128 loudness, bounded worker queue, private `0o700` temp workspaces, and safe `textfile=` overlays.
- **`server/masterCache.ts`** — Canonicalized SHA-256 media/master cache with hardlink-first (`linkOrCopyFile`) deduplication that survives rotating signed CDN tokens.
- **`server/processingJobs.ts`** — Async background processing job manager with cancellation, TTL cleanup, and Range-enabled output streaming.
- **`server/apifyPool.ts`**, **`server/instagramService.ts`**, **`server/tiktokService.ts`**, **`server/youtubeService.ts`**, **`server/ytdlpEngine.ts`**, **`server/zipWorker.ts`** — Multi-platform downloader, failover token pool, queued ZIP STORE builder, and O(N) ZIP part splitter.
- **`scripts/bootstrap.mjs`** — Self-bootstrapping environment check & setup helper.
- **`scripts/test-downloads.ts`** — Automated unit tests for cache canonicalization, MP4 `moov` checks, ZIP EOCD validation, `Content-Range` parsing, and mute-by-default rules.
- **`scripts/test-processing.ts`** — Automated 10-test verification suite for the processing and QA engine.
- **`src/`** — React 19 + Tailwind CSS v4 SPA with responsive mobile/desktop controls (`MasteringControls.tsx`, `ExportDrawer.tsx`, `SettingsView.tsx`, `QueueView.tsx`, `src/lib/folderSaver.ts`).

---

## Key API Endpoints

| Endpoint | Method | Purpose |
| :--- | :--- | :--- |
| `/api/v1/system/status` | `GET` | Health, FFmpeg/yt-dlp/processing capabilities & Apify pool count |
| `/api/v1/processing/capabilities` | `GET` | Live encoder, filter, hardware acceleration & worker pool summary |
| `/api/v1/media/analyze` | `POST` | Adaptive pre-processing analysis (exposure, noise, loudness, scenes) |
| `/api/v1/media/master` | `POST` | Processes & streams a single media file with QA response headers |
| `/api/v1/media/master-download` | `GET` | 1-click professional remaster download endpoint |
| `/api/v1/processing/jobs` | `GET` / `POST` | List or enqueue background processing jobs with full QA reports |
| `/api/v1/processing/jobs/:jobId` | `GET` | Poll job stage, progress, analysis & QA report |
| `/api/v1/processing/jobs/:jobId/output` | `GET` | Stream/download completed output (supports HTTP `Range` preview) |
| `/api/v1/processing/jobs/:jobId/cancel` | `POST` | Cancel an active/queued job and clean up workspace files |
| `/api/v1/instagram/inspect/start` | `POST` | Starts non-blocking streaming inspect job (IG/YT/TikTok) |
| `/api/v1/instagram/inspect/:jobId` | `GET` | Polls live inspect progress & streamed items |
| `/api/v1/tiktok/resolve` | `POST` | Resolves a watermark-free TikTok MP4 stream |
| `/api/v1/youtube/resolve` | `POST` | Resolves a YouTube video/Short MP4/WebM/MP3/M4A stream |
| `/api/v1/instagram/download` | `POST` | Starts background ZIP / JSON / CSV archive job |
| `/api/v1/vault/status` | `GET` | Cloud Video Vault provider status, R2 activation flag & storage stats |
| `/api/v1/vault/save` | `POST` | Uploads selected items to Cloud Vault with ID + SHA-256 deduplication |
| `/api/v1/vault/assets` | `GET` | Lists Cloud Vault items filtered by status, platform, owner, or search |
| `/api/v1/vault/assets/:id/stream` | `GET` | Streams a stored video with HTTP `Range` (`206`) & `nosniff` headers |
| `/api/v1/vault/assets/:id/status` | `PATCH` | Updates status (`ready`/`shared`/`posted`) and optionally frees cloud space |
| `/api/v1/vault/cleanup` | `POST` | Deletes cloud files for `posted` items older than N days (keeps dedup history) |
| `/api/v1/image_proxy` | `GET` | Allowlisted CDN media proxy |
